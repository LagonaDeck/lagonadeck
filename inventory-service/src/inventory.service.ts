import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  PrismaClient,
  type InventoryItem,
  type Product,
} from './generated/prisma/client';
import { ProductType } from './generated/prisma/enums';
import { INVENTORY_MANAGE, IdentityService } from './identity.service';
import {
  AddInventoryItemDto,
  AddInventoryItemsDto,
  InventoryItemDto,
  InventoryItemPriceDto,
  InventorySummaryDto,
  ListInventoryDto,
  RemoveInventoryItemsDto,
} from './inventory.dto';
import {
  ProductService,
  ProductWithCardmarket,
  searchCondition,
  searchRows,
  toProductDto,
} from './product.service';

const isPrismaError = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

// Une carte à l'unité est brute, avec son état, ou gradée, avec une société et
// une note qui remplacent l'état. Un produit scellé ne se grade pas ici.
function checkCardState(product: Product, dto: AddInventoryItemDto): void {
  const graded = dto.gradingCompany !== undefined || dto.grade !== undefined;
  const single = product.productType === ProductType.SINGLE;
  if (graded && !single) {
    throw new BadRequestException('Seule une carte à l’unité peut être gradée');
  }
  if (graded && (dto.gradingCompany === undefined || dto.grade === undefined)) {
    throw new BadRequestException(
      'Une carte gradée demande une société et une note',
    );
  }
  if (graded && dto.condition !== undefined) {
    throw new BadRequestException(
      'Une carte gradée n’a pas d’état : sa note le remplace',
    );
  }
  if (single && !graded && dto.condition === undefined) {
    throw new BadRequestException(
      'Précisez l’état de la carte, ou sa société et sa note si elle est gradée',
    );
  }
  if (dto.reverse && (!single || product.hasReverse === false)) {
    throw new BadRequestException('Ce produit n’existe pas en reverse');
  }
}

// Cardmarket donne le prix de la reverse dans le produit de la carte, 0 sans
// vente. Le Price Trend vaut pour une carte brute : une gradée n'a pas de prix.
function unitPrice(item: InventoryItem & { product: ProductWithCardmarket }) {
  const cardmarket = item.product.cardmarketProduct;
  if (!cardmarket || item.gradingCompany !== null) return null;
  const price = item.reverse ? cardmarket.trendHolo : cardmarket.trend;
  return price?.greaterThan(0) ? price.toFixed(2) : null;
}

// Deux filtres d'ids facultatifs : sans l'un, l'autre s'applique seul.
const intersect = (a?: string[], b?: string[]) =>
  a && b ? a.filter((id) => b.includes(id)) : (a ?? b);

// Même règle que unitPrice.
const stockWithPrice = (organizationId: string) => Prisma.sql`
  FROM "InventoryItem" i
  JOIN "Product" p ON p."id" = i."productId"
  LEFT JOIN "CardmarketProduct" c ON c."id" = p."cardmarketId"
  CROSS JOIN LATERAL (
    SELECT CASE WHEN i."gradingCompany" IS NULL
      THEN nullif(CASE WHEN i."reverse" THEN c."trendHolo" ELSE c."trend" END, 0)
    END AS "price"
  ) l
  WHERE i."organizationId" = ${organizationId}::uuid`;

const WITH_PRODUCT = { product: { include: { cardmarketProduct: true } } };

const toDto = (
  item: InventoryItem & { product: ProductWithCardmarket },
): InventoryItemDto => ({
  id: item.id,
  condition: item.condition,
  language: item.language,
  gradingCompany: item.gradingCompany,
  grade: item.grade?.toNumber() ?? null,
  reverse: item.reverse,
  price: unitPrice(item),
  product: toProductDto(item.product),
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

// Chaque requête filtre sur `organizationId` : une organisation ne voit ni ne
// modifie jamais le stock d'une autre, même avec l'id d'une de ses lignes.
@Injectable()
export class InventoryService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly identity: IdentityService,
    private readonly productService: ProductService,
  ) {}

  async list(
    userId: string,
    organizationId: string,
    query: ListInventoryDto,
  ): Promise<InventoryItemDto[]> {
    await this.identity.getPermissions(userId, organizationId);
    const matches = query.search
      ? await searchRows<{ id: string }>(
          this.prisma,
          Prisma.sql`
            SELECT i."id" FROM "InventoryItem" i
            JOIN "Product" p ON p."id" = i."productId"
            WHERE i."organizationId" = ${organizationId}::uuid
              AND ${searchCondition(query.search)}`,
        )
      : undefined;
    const ids = intersect(
      matches?.map(({ id }) => id),
      query.ids,
    );
    const items = await this.prisma.inventoryItem.findMany({
      where: { organizationId, id: ids && { in: ids } },
      include: WITH_PRODUCT,
      orderBy: [
        { createdAt: query.sort === 'oldest' ? 'asc' : 'desc' },
        { id: 'asc' },
      ],
      take: query.take,
      skip: query.skip,
    });
    return items.map(toDto);
  }

  async get(
    userId: string,
    organizationId: string,
    id: string,
  ): Promise<InventoryItemDto> {
    await this.identity.getPermissions(userId, organizationId);
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id, organizationId },
      include: WITH_PRODUCT,
    });
    if (!item) throw new NotFoundException('Ligne d’inventaire introuvable');
    return toDto(item);
  }

  // Calculé en base : la liste est paginée, un total côté client serait faux.
  async summary(
    userId: string,
    organizationId: string,
  ): Promise<InventorySummaryDto> {
    await this.identity.getPermissions(userId, organizationId);
    return this.totals(organizationId);
  }

  // Sans utilisateur ni permission : réservé aux autres services.
  async totals(organizationId: string): Promise<InventorySummaryDto> {
    const [summary] = await this.prisma.$queryRaw<
      { itemCount: number; value: Prisma.Decimal; unpricedItemCount: number }[]
    >`
      SELECT
        count(*)::int AS "itemCount",
        coalesce(sum(l."price"), 0) AS "value",
        (count(*) FILTER (WHERE l."price" IS NULL))::int AS "unpricedItemCount"
      ${stockWithPrice(organizationId)}`;
    return { ...summary, value: summary.value.toFixed(2) };
  }

  async prices(
    userId: string,
    organizationId: string,
  ): Promise<InventoryItemPriceDto[]> {
    await this.identity.getPermissions(userId, organizationId);
    const rows = await this.prisma.$queryRaw<
      { id: string; price: Prisma.Decimal | null }[]
    >`SELECT i."id", l."price" ${stockWithPrice(organizationId)}`;
    return rows.map(({ id, price }) => ({
      id,
      price: price?.toFixed(2) ?? null,
    }));
  }

  async add(
    userId: string,
    organizationId: string,
    dto: AddInventoryItemDto,
  ): Promise<InventoryItemDto> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      INVENTORY_MANAGE,
    );
    const product = await this.productService.getOrThrow(dto.productId);
    checkCardState(product, dto);
    const item = await this.prisma.inventoryItem.create({
      data: {
        organizationId,
        productId: product.id,
        condition: dto.condition,
        language: dto.language,
        gradingCompany: dto.gradingCompany,
        grade: dto.grade,
        reverse: dto.reverse,
      },
    });
    return toDto({ ...item, product });
  }

  // Une seule requête, tout ou rien : un exemplaire refusé n'en laisse aucun.
  async addMany(
    userId: string,
    organizationId: string,
    dto: AddInventoryItemsDto,
  ): Promise<InventoryItemDto[]> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      INVENTORY_MANAGE,
    );
    const products = await this.productService.getManyOrThrow(
      dto.items.map(({ productId }) => productId),
    );
    dto.items.forEach((item) =>
      checkCardState(products.get(item.productId)!, item),
    );
    try {
      const items = await this.prisma.inventoryItem.createManyAndReturn({
        data: dto.items.map((item) => ({
          id: item.id,
          organizationId,
          productId: item.productId,
          condition: item.condition,
          language: item.language,
          gradingCompany: item.gradingCompany,
          grade: item.grade,
          reverse: item.reverse,
        })),
      });
      return items.map((item) =>
        toDto({ ...item, product: products.get(item.productId)! }),
      );
    } catch (error) {
      if (isPrismaError(error, 'P2002')) {
        throw new ConflictException('Exemplaire déjà existant');
      }
      throw error;
    }
  }

  // Un exemplaire déjà retiré est ignoré : on peut rejouer le retrait.
  async removeMany(
    userId: string,
    organizationId: string,
    dto: RemoveInventoryItemsDto,
  ): Promise<void> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      INVENTORY_MANAGE,
    );
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.inventoryItem.deleteMany({
        where: { organizationId, id: { in: dto.ids } },
      });
      if (dto.requireAll && count < dto.ids.length) {
        throw new ConflictException('Exemplaire déjà sorti du stock');
      }
    });
  }

  async remove(
    userId: string,
    organizationId: string,
    id: string,
  ): Promise<void> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      INVENTORY_MANAGE,
    );
    try {
      await this.prisma.inventoryItem.delete({ where: { id, organizationId } });
    } catch (error) {
      if (isPrismaError(error, 'P2025')) {
        throw new NotFoundException('Ligne d’inventaire introuvable');
      }
      throw error;
    }
  }
}

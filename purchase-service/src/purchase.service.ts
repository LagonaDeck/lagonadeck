import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { allocateCosts, checkFixedCosts } from './allocation';
import {
  Prisma,
  PrismaClient,
  type Purchase,
  type PurchaseLine,
} from './generated/prisma/client';
import { IdentityService, PURCHASE_MANAGE } from './identity.service';
import { InventoryService } from './inventory.service';
import {
  CreatePurchaseDto,
  ListPurchasedItemsDto,
  ListPurchasesDto,
  PurchaseDetailDto,
  PurchaseDto,
  PurchaseLineDto,
  PurchaseLineInputDto,
  PurchasedItemDto,
  PurchasesSummaryDto,
  PurchasesSummaryQueryDto,
  StockSummaryDto,
} from './purchase.dto';
import { READ_REPLICA } from './read-replica';

// Le lot entre au stock en une seule requête à inventory, limitée à 100.
export const MAX_ITEMS = 100;

const toCents = (amount: number | string): bigint =>
  BigInt(new Prisma.Decimal(amount).times(100).toFixed(0));

const fromCents = (cents: bigint) =>
  new Prisma.Decimal(cents.toString()).div(100);

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

interface Totals {
  itemCount: number;
  marketValue: Prisma.Decimal;
}

const toDto = (purchase: Purchase, totals: Totals): PurchaseDto => ({
  id: purchase.id,
  supplier: purchase.supplier,
  purchasedAt: isoDate(purchase.purchasedAt),
  price: purchase.price.toFixed(2),
  fees: purchase.fees.toFixed(2),
  totalCost: purchase.price.plus(purchase.fees).toFixed(2),
  marketValue: totals.marketValue.toFixed(2),
  itemCount: totals.itemCount,
  notes: purchase.notes,
  createdAt: purchase.createdAt,
});

const toLineDto = (
  line: PurchaseLine,
  inStock: Set<string>,
): PurchaseLineDto => ({
  id: line.id,
  inventoryItemId: line.inventoryItemId,
  inStock: inStock.has(line.inventoryItemId),
  productId: line.productId,
  productName: line.productName,
  productType: line.productType,
  setCode: line.setCode,
  setName: line.setName,
  cardNumber: line.cardNumber,
  imageUrl: line.imageUrl,
  condition: line.condition,
  language: line.language,
  gradingCompany: line.gradingCompany,
  grade: line.grade?.toNumber() ?? null,
  reverse: line.reverse,
  marketPrice: line.marketPrice?.toFixed(2) ?? null,
  cost: line.cost.toFixed(2),
});

const toDetailDto = (
  purchase: Purchase & { lines: PurchaseLine[] },
  inStock: Set<string>,
): PurchaseDetailDto => ({
  ...toDto(purchase, {
    itemCount: purchase.lines.length,
    marketValue: purchase.lines.reduce(
      (total, line) => total.plus(line.marketPrice ?? 0),
      new Prisma.Decimal(0),
    ),
  }),
  lines: purchase.lines.map((line) => toLineDto(line, inStock)),
});

// Un refus d'inventory (4xx) vaut pour tout le lot : rien n'est entré au stock.
const rejectedByInventory = (error: unknown) =>
  error instanceof HttpException && error.getStatus() < 500;

const WITH_LINES = { lines: { orderBy: { position: 'asc' } } } as const;

const toPurchasedItemDto = (
  line: PurchaseLine & { purchase: Purchase },
): PurchasedItemDto => ({
  inventoryItemId: line.inventoryItemId,
  purchaseId: line.purchaseId,
  supplier: line.purchase.supplier,
  purchasedAt: isoDate(line.purchase.purchasedAt),
  cost: line.cost.toFixed(2),
});

// Une ligne saisie de N unités devient N exemplaires, chacun avec son coût.
const expandUnits = (lines: PurchaseLineInputDto[]) =>
  lines.flatMap(({ quantity, unitCost, ...item }) =>
    Array.from({ length: quantity }, () => ({
      item,
      cost: unitCost === undefined ? undefined : toCents(unitCost),
    })),
  );

// Chaque requête filtre sur `organizationId` : une organisation ne voit ni ne
// modifie jamais les achats d'une autre, même avec l'id d'un de ses achats.
@Injectable()
export class PurchaseService {
  private readonly logger = new Logger(PurchaseService.name);

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(READ_REPLICA) private readonly replica: PrismaClient,
    private readonly identity: IdentityService,
    private readonly inventory: InventoryService,
  ) {}

  async list(
    userId: string,
    organizationId: string,
    query: ListPurchasesDto,
  ): Promise<PurchaseDto[]> {
    await this.identity.getPermissions(userId, organizationId);
    const purchases = await this.prisma.purchase.findMany({
      where: { organizationId },
      orderBy: [{ purchasedAt: 'desc' }, { createdAt: 'desc' }],
      take: query.take,
      skip: query.skip,
    });
    const totals = await this.prisma.purchaseLine.groupBy({
      by: ['purchaseId'],
      where: { purchaseId: { in: purchases.map(({ id }) => id) } },
      _count: { _all: true },
      _sum: { marketPrice: true },
    });
    return purchases.map((purchase) => {
      const total = totals.find(({ purchaseId }) => purchaseId === purchase.id);
      return toDto(purchase, {
        itemCount: total?._count._all ?? 0,
        marketValue: total?._sum.marketPrice ?? new Prisma.Decimal(0),
      });
    });
  }

  // Calculé en base : la liste est paginée, un total côté client serait faux.
  async summary(
    userId: string,
    organizationId: string,
    query: PurchasesSummaryQueryDto,
  ): Promise<PurchasesSummaryDto> {
    await this.identity.getPermissions(userId, organizationId);
    return this.totals(organizationId, query);
  }

  // Sans utilisateur ni permission : réservé aux autres services.
  async totals(
    organizationId: string,
    { from, to }: PurchasesSummaryQueryDto,
  ): Promise<PurchasesSummaryDto> {
    const where = {
      organizationId,
      purchasedAt:
        from || to
          ? {
              gte: from ? new Date(from) : undefined,
              lte: to ? new Date(to) : undefined,
            }
          : undefined,
    };
    const [purchases, itemCount] = await Promise.all([
      this.prisma.purchase.aggregate({
        where,
        _count: { _all: true },
        _sum: { price: true, fees: true },
      }),
      this.prisma.purchaseLine.count({ where: { purchase: where } }),
    ]);
    const { price, fees } = purchases._sum;
    return {
      purchaseCount: purchases._count._all,
      itemCount,
      totalCost: (price ?? new Prisma.Decimal(0)).plus(fees ?? 0).toFixed(2),
    };
  }

  // Les coûts vivent ici et le stock dans inventory : le croisement se fait
  // ici, sur tout le stock, car un total sur une page serait faux.
  async stockSummary(
    userId: string,
    organizationId: string,
  ): Promise<StockSummaryDto> {
    await this.identity.getPermissions(userId, organizationId);
    // Seules les lignes du stock actuel : l'historique des achats n'y sert pas.
    const stock = await this.inventory.findPrices(userId, organizationId);
    const lines = await this.prisma.purchaseLine.findMany({
      where: {
        purchase: { organizationId },
        inventoryItemId: { in: stock.map(({ id }) => id) },
      },
      select: { inventoryItemId: true, cost: true },
    });
    const costs = new Map(
      lines.map(({ inventoryItemId, cost }) => [inventoryItemId, cost]),
    );
    let immobilizedCapital = new Prisma.Decimal(0);
    let potentialProfit = new Prisma.Decimal(0);
    let unpricedItemCount = 0;
    let uncostedItemCount = 0;
    for (const { id, price } of stock) {
      const cost = costs.get(id);
      if (!cost) {
        uncostedItemCount++;
        continue;
      }
      immobilizedCapital = immobilizedCapital.plus(cost);
      if (price === null) unpricedItemCount++;
      else potentialProfit = potentialProfit.plus(price).minus(cost);
    }
    return {
      immobilizedCapital: immobilizedCapital.toFixed(2),
      potentialProfit: potentialProfit.toFixed(2),
      unpricedItemCount,
      uncostedItemCount,
    };
  }

  async get(
    userId: string,
    organizationId: string,
    id: string,
  ): Promise<PurchaseDetailDto> {
    await this.identity.getPermissions(userId, organizationId);
    const purchase = await this.findOrThrow(organizationId, id);
    const inStock = await this.inventory.findItems(
      userId,
      organizationId,
      purchase.lines.map(({ inventoryItemId }) => inventoryItemId),
    );
    return toDetailDto(purchase, new Set(inStock.map(({ id }) => id)));
  }

  async getItem(
    userId: string,
    organizationId: string,
    inventoryItemId: string,
  ): Promise<PurchasedItemDto> {
    await this.identity.getPermissions(userId, organizationId);
    const line = await this.replicaFirst((client) =>
      client.purchaseLine.findFirst({
        where: { inventoryItemId, purchase: { organizationId } },
        include: { purchase: true },
      }),
    );
    if (!line) throw new NotFoundException('Exemplaire sans achat');
    return toPurchasedItemDto(line);
  }

  /** Ceux des exemplaires demandés qui viennent d'un achat. */
  async findItems(
    userId: string,
    organizationId: string,
    query: ListPurchasedItemsDto,
  ): Promise<PurchasedItemDto[]> {
    await this.identity.getPermissions(userId, organizationId);
    const lines = await this.prisma.purchaseLine.findMany({
      where: {
        inventoryItemId: { in: query.ids },
        purchase: { organizationId },
      },
      include: { purchase: true },
    });
    return lines.map(toPurchasedItemDto);
  }

  // Les exemplaires entrent au stock d'abord : leur Price Trend fixe la
  // répartition. Leurs ids sont choisis ici, pour retirer le lot si l'achat
  // échoue, même quand inventory n'a pas répondu.
  async create(
    userId: string,
    organizationId: string,
    dto: CreatePurchaseDto,
  ): Promise<PurchaseDetailDto> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      PURCHASE_MANAGE,
    );
    const units = expandUnits(dto.lines);
    if (units.length > MAX_ITEMS) {
      throw new BadRequestException(
        `Un achat compte ${MAX_ITEMS} exemplaires au plus`,
      );
    }
    const total = toCents(dto.price) + toCents(dto.fees);
    checkFixedCosts(
      total,
      units.map(({ cost }) => cost),
    );

    const ids = units.map(() => randomUUID());
    try {
      const items = await this.inventory.addItems(
        userId,
        organizationId,
        units.map(({ item }, index) => ({ id: ids[index], ...item })),
      );
      const byId = new Map(items.map((item) => [item.id, item]));
      const ordered = ids.map((id) => byId.get(id)!);
      const costs = allocateCosts(
        total,
        units.map(({ cost }, index) => {
          const { price } = ordered[index];
          return { cost, marketPrice: price ? toCents(price) : null };
        }),
      );
      const purchase = await this.prisma.purchase.create({
        data: {
          organizationId,
          supplier: dto.supplier,
          purchasedAt: new Date(dto.purchasedAt),
          price: dto.price,
          fees: dto.fees,
          notes: dto.notes || null,
          lines: {
            create: ordered.map((item, position) => ({
              position,
              inventoryItemId: item.id,
              productId: item.product.id,
              productName: item.product.name,
              productType: item.product.productType,
              setCode: item.product.setCode,
              setName: item.product.setName,
              cardNumber: item.product.cardNumber,
              imageUrl: item.product.imageUrl,
              condition: item.condition,
              language: item.language,
              gradingCompany: item.gradingCompany,
              grade: item.grade,
              reverse: item.reverse,
              marketPrice: item.price,
              cost: fromCents(costs[position]),
            })),
          },
        },
        include: WITH_LINES,
      });
      return toDetailDto(purchase, new Set(ids));
    } catch (error) {
      if (!rejectedByInventory(error)) {
        await this.removeFromStock(userId, organizationId, ids);
      }
      throw error;
    }
  }

  // Supprimer un achat le retire du stock : c'est corriger une saisie. Un
  // échec en cours de route laisse l'achat, qu'on peut supprimer de nouveau.
  async remove(
    userId: string,
    organizationId: string,
    id: string,
  ): Promise<void> {
    await this.identity.requirePermission(
      userId,
      organizationId,
      PURCHASE_MANAGE,
    );
    const purchase = await this.findOrThrow(organizationId, id);
    await this.inventory.removeItems(
      userId,
      organizationId,
      purchase.lines.map(({ inventoryItemId }) => inventoryItemId),
    );
    await this.prisma.purchase.deleteMany({ where: { id, organizationId } });
  }

  // Un échec ici laisse au stock des exemplaires sans achat : le log garde
  // leurs ids pour les retirer à la main.
  private async removeFromStock(
    userId: string,
    organizationId: string,
    ids: string[],
  ): Promise<void> {
    try {
      await this.inventory.removeItems(userId, organizationId, ids);
    } catch (error) {
      this.logger.error(
        `Exemplaires restés au stock sans achat (organisation ${organizationId}) : ${ids.join(', ')}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async findOrThrow(organizationId: string, id: string) {
    const purchase = await this.replicaFirst((client) =>
      client.purchase.findFirst({
        where: { id, organizationId },
        include: WITH_LINES,
      }),
    );
    if (!purchase) throw new NotFoundException('Achat introuvable');
    return purchase;
  }

  // Un achat ne change plus après sa création : la replica suffit, et le master
  // répond pour un achat qu'elle n'a pas encore reçu.
  private async replicaFirst<T>(
    read: (client: PrismaClient) => Promise<T | null>,
  ): Promise<T | null> {
    return (await read(this.replica)) ?? (await read(this.prisma));
  }
}

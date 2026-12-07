import { Inject, Injectable, Logger } from '@nestjs/common';
import { ClientRMQ } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from './generated/prisma/client';

// Comme le widget « Stock dormant » du tableau de bord : plus de 90 jours
// entiers au stock.
const DORMANT_DAYS = 90;
// Price Trend d'au moins 20 % et 2 € au-dessus de la moyenne Cardmarket sur
// 30 jours : sans le minimum en euros, une carte à 50 centimes alerterait.
const RISE_RATIO = 1.2;
const MIN_RISE_EUROS = 2;
const PRICE_ALERT_DAYS = 7;
const NAMED_PRODUCTS = 3;

interface DormantStock {
  organizationId: string;
  count: number;
  products: string[];
}

interface RisingPrices {
  organizationId: string;
  count: number;
  products: { name: string; trend: number; avg30: number }[];
}

@Injectable()
export class AlertService {
  private readonly logger = new Logger(AlertService.name);
  private readonly notifications = new ClientRMQ({
    urls: [process.env.RABBITMQ_URL ?? ''],
    queue: 'notification-service',
    queueOptions: { durable: true },
    persistent: true,
  });

  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  // Marquer et lire en une requête : deux instances qui vérifient en même
  // temps ne signalent pas deux fois le même exemplaire.
  async checkDormantStock(): Promise<void> {
    const organizations = await this.prisma.$queryRaw<DormantStock[]>`
      WITH alerted AS (
        UPDATE "InventoryItem" SET "dormantAlertedAt" = now()
        WHERE "dormantAlertedAt" IS NULL
          AND "createdAt" <= now() - make_interval(days => ${DORMANT_DAYS + 1}::int)
        RETURNING "organizationId", "productId"
      )
      SELECT a."organizationId", count(*)::int AS "count",
        (array_agg(DISTINCT p."name" ORDER BY p."name"))[1:${NAMED_PRODUCTS}::int] AS "products"
      FROM alerted a JOIN "Product" p ON p."id" = a."productId"
      GROUP BY a."organizationId"`;
    for (const stock of organizations) {
      this.publish('stock.dormant', stock);
    }
  }

  // Une alerte par semaine au plus pour un même produit : l'upsert ne renvoie
  // que les produits pas encore signalés ou signalés il y a plus de 7 jours.
  async checkRisingPrices(): Promise<void> {
    const organizations = await this.prisma.$queryRaw<RisingPrices[]>`
      WITH rising AS (
        SELECT DISTINCT i."organizationId", i."productId"
        FROM "InventoryItem" i
        JOIN "Product" p ON p."id" = i."productId"
        JOIN "CardmarketProduct" c ON c."id" = p."cardmarketId"
        WHERE c."avg30" > 0
          AND c."trend" >= c."avg30" * ${RISE_RATIO}::numeric
          AND c."trend" - c."avg30" >= ${MIN_RISE_EUROS}::numeric
      ), alerted AS (
        INSERT INTO "PriceAlert" ("organizationId", "productId", "alertedAt")
        SELECT "organizationId", "productId", now() FROM rising
        ON CONFLICT ("organizationId", "productId") DO UPDATE SET "alertedAt" = now()
        WHERE "PriceAlert"."alertedAt" <= now() - make_interval(days => ${PRICE_ALERT_DAYS}::int)
        RETURNING "organizationId", "productId"
      ), ranked AS (
        SELECT a."organizationId", p."name", c."trend"::float8 AS "trend",
          c."avg30"::float8 AS "avg30",
          row_number() OVER (PARTITION BY a."organizationId"
            ORDER BY c."trend" / c."avg30" DESC) AS "rank"
        FROM alerted a
        JOIN "Product" p ON p."id" = a."productId"
        JOIN "CardmarketProduct" c ON c."id" = p."cardmarketId"
      )
      SELECT "organizationId", count(*)::int AS "count",
        json_agg(json_build_object('name', "name", 'trend', "trend", 'avg30', "avg30")
          ORDER BY "rank") FILTER (WHERE "rank" <= ${NAMED_PRODUCTS}) AS "products"
      FROM ranked
      GROUP BY "organizationId"`;
    for (const prices of organizations) {
      this.publish('price.rising', prices);
    }
  }

  // Sans attendre : les exemplaires sont déjà marqués, un échec est loggé.
  private publish(pattern: string, data: object): void {
    this.notifications
      .emit(pattern, { eventId: randomUUID(), ...data })
      .subscribe({
        error: (error) =>
          this.logger.error(`Échec de la publication de ${pattern} : ${error}`),
      });
  }
}

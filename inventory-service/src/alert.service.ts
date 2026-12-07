import { Inject, Injectable, Logger } from '@nestjs/common';
import { ClientRMQ } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from './generated/prisma/client';

// Comme le widget « Stock dormant » du tableau de bord : plus de 90 jours
// entiers au stock.
const DORMANT_DAYS = 90;
const NAMED_PRODUCTS = 3;

interface DormantStock {
  organizationId: string;
  count: number;
  products: string[];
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

import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { NotificationType } from './generated/prisma/enums';
import { IdentityService } from './identity.service';
import { NotificationService } from './notification.service';

interface Summaries {
  purchases: { purchaseCount: number; totalCost: string };
  sales: { saleCount: number; revenue: string; margin: string };
  stock: { itemCount: number; value: string };
}

// Le même mois d'une organisation donne toujours le même eventId : un
// report.monthly redonné ou republié n'envoie pas un deuxième résumé.
export const reportEventId = (organizationId: string, month: string): string =>
  createHash('sha256')
    .update(`${organizationId}:${month}`)
    .digest('hex')
    .slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

async function getInternal<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { 'x-internal-token': process.env.INTERNAL_TOKEN! },
    signal: AbortSignal.timeout(5000),
  });
  const payload = (await response.json()) as T;
  if (!response.ok) {
    throw new HttpException(payload as object, response.status);
  }
  return payload;
}

@Injectable()
export class ReportService {
  constructor(
    private readonly identity: IdentityService,
    private readonly notificationService: NotificationService,
  ) {}

  // ponytail: organisations résumées une à une ; un événement par organisation
  // si leur nombre grandit.
  async sendMonthly(month: string): Promise<void> {
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0));
    const period = `from=${month}-01&to=${lastDay.toISOString().slice(0, 10)}`;
    for (const organizationId of await this.identity.allOrganizationIds()) {
      const { purchases, sales, stock } = await this.summaries(
        organizationId,
        period,
      );
      // Rien à résumer : pas d'e-mail vide.
      if (purchases.purchaseCount + sales.saleCount + stock.itemCount === 0) {
        continue;
      }
      await this.notificationService.create(NotificationType.MONTHLY_REPORT, {
        eventId: reportEventId(organizationId, month),
        organizationId,
        month,
        saleCount: sales.saleCount,
        revenue: sales.revenue,
        margin: sales.margin,
        purchaseCount: purchases.purchaseCount,
        purchaseTotal: purchases.totalCost,
        stockCount: stock.itemCount,
        stockValue: stock.value,
      });
    }
  }

  private async summaries(
    organizationId: string,
    period: string,
  ): Promise<Summaries> {
    const path = `/api/internal/organizations/${organizationId}`;
    const [purchases, sales, stock] = await Promise.all([
      getInternal<Summaries['purchases']>(
        `${process.env.PURCHASE_SERVICE_URL}${path}/purchases/summary?${period}`,
      ),
      getInternal<Summaries['sales']>(
        `${process.env.SALES_SERVICE_URL}${path}/sales/summary?${period}`,
      ),
      getInternal<Summaries['stock']>(
        `${process.env.INVENTORY_SERVICE_URL}${path}/inventory/summary`,
      ),
    ]);
    return { purchases, sales, stock };
  }
}

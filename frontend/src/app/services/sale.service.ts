import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  MonthlySales,
  Sale,
  SaleDetail,
  SaleDraftLine,
  SalesSummary,
  SoldItem,
} from '../models/sale';
import { OrganizationService } from './organization.service';

// Maximum accepté par l'API pour une page.
const PAGE_SIZE = 100;

const period = (from: string | undefined): Record<string, string> =>
  from ? { from } : {};

const nextMonth = (month: string): string => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
};

/**
 * Ventes de l'organisation courante. Les méthodes qui renvoient une ressource
 * s'appellent à la construction du component, qui la détruit avec lui.
 */
@Injectable({ providedIn: 'root' })
export class SaleService {
  private readonly http = inject(HttpClient);
  private readonly organizations = inject(OrganizationService);
  // Même maximum que l'API : les exemplaires sortent du stock en une requête.
  readonly maxItems = 100;

  private readonly base = this.organizations.currentUrl('sales');

  canManage() {
    return this.organizations.can('SALE_MANAGE');
  }

  list(page: () => number) {
    return httpResource<Sale[]>(() => {
      const base = this.base();
      return base
        ? {
            url: base,
            params: { take: PAGE_SIZE, skip: page() * PAGE_SIZE },
          }
        : undefined;
    });
  }

  hasNextPage(sales: Sale[]): boolean {
    return sales.length === PAGE_SIZE;
  }

  summary(from: () => string | undefined = () => undefined) {
    return httpResource<SalesSummary>(() => {
      const base = this.base();
      return base
        ? { url: `${base}/summary`, params: period(from()) }
        : undefined;
    });
  }

  monthly(from: () => string | undefined) {
    return httpResource<MonthlySales[]>(() => {
      const base = this.base();
      return base
        ? { url: `${base}/monthly`, params: period(from()) }
        : undefined;
    });
  }

  soldItems(
    sort: 'recent' | 'best' | 'worst',
    take: number,
    from: () => string | undefined,
  ) {
    return httpResource<SoldItem[]>(() => {
      const base = this.base();
      return base
        ? { url: `${base}/items`, params: { sort, take, ...period(from()) } }
        : undefined;
    });
  }

  detail(saleId: () => string) {
    return httpResource<SaleDetail>(() => {
      const base = this.base();
      return base ? `${base}/${saleId()}` : undefined;
    });
  }

  create(
    form: Record<string, string>,
    lines: SaleDraftLine[],
  ): Observable<SaleDetail> {
    const base = this.base();
    if (!base) return this.organizations.noCurrent();
    const { buyer, soldAt, price, fees, notes } = form;
    return this.http.post<SaleDetail>(base, {
      buyer,
      soldAt,
      price: Number(price),
      fees: Number(fees || 0),
      ...(notes && { notes }),
      lines: lines.map(({ item, unitPrice }) => ({
        inventoryItemId: item.id,
        ...(unitPrice !== null && { unitPrice }),
      })),
    });
  }

  delete(saleId: string): Observable<void> {
    const base = this.base();
    if (!base) return this.organizations.noCurrent();
    return this.http.delete<void>(`${base}/${saleId}`);
  }

  // L'API omet les mois sans vente : le graphique les montre à zéro, du début
  // de la période (sinon de la première vente) au mois en cours.
  withEmptyMonths(
    sales: MonthlySales[],
    from: string | undefined,
    now = Date.now(),
  ): MonthlySales[] {
    if (!sales.length) return [];
    const current = new Date(now).toISOString().slice(0, 7);
    const latest = sales[sales.length - 1].month;
    const end = latest > current ? latest : current;
    const months: MonthlySales[] = [];
    for (
      let month = from?.slice(0, 7) ?? sales[0].month;
      month <= end;
      month = nextMonth(month)
    ) {
      months.push(
        sales.find((sale) => sale.month === month) ?? {
          month,
          revenue: '0',
          margin: '0',
        },
      );
    }
    return months;
  }

  // Coût et marge ne comptent que les exemplaires au coût connu : leur somme
  // est ce que ces exemplaires ont rapporté, frais déduits.
  marginRate({ margin, cost }: SalesSummary): number | null {
    const revenue = Number(margin) + Number(cost);
    return revenue > 0 ? Number(margin) / revenue : null;
  }

  roi({ margin, cost }: SalesSummary): number | null {
    return Number(cost) > 0 ? Number(margin) / Number(cost) : null;
  }

  // Le prix du stock vaut déjà celui de la reverse, et aucun pour une gradée.
  marketValue(lines: SaleDraftLine[]): number {
    return lines.reduce(
      (total, { item }) => total + Number(item.price ?? 0),
      0,
    );
  }
}

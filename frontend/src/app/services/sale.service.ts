import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Sale, SaleDetail, SaleDraftLine, SalesSummary } from '../models/sale';
import { OrganizationService } from './organization.service';

// Maximum accepté par l'API pour une page.
const PAGE_SIZE = 100;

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

  summary() {
    return httpResource<SalesSummary>(() => {
      const base = this.base();
      return base ? `${base}/summary` : undefined;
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

  // Le prix du stock vaut déjà celui de la reverse, et aucun pour une gradée.
  marketValue(lines: SaleDraftLine[]): number {
    return lines.reduce(
      (total, { item }) => total + Number(item.price ?? 0),
      0,
    );
  }
}

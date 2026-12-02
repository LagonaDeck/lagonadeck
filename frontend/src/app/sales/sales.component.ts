import { Component, computed, effect, inject, signal } from '@angular/core';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideEye,
  LucidePlus,
} from '@lucide/angular';
import { RouterLink } from '@angular/router';
import { formatCount, formatDate, formatPrice } from '../utils/format.util';
import { OrganizationService } from '../services/organization.service';
import { SaleService } from '../services/sale.service';

@Component({
  selector: 'app-sales',
  imports: [
    LucideChevronLeft,
    LucideChevronRight,
    LucideEye,
    LucidePlus,
    RouterLink,
  ],
  templateUrl: './sales.component.html',
  styleUrls: ['../styles/purchases.css', './sales.component.css'],
})
export class SalesComponent {
  private readonly saleService = inject(SaleService);
  readonly current = inject(OrganizationService).current;
  readonly formatPrice = formatPrice;
  readonly count = formatCount;
  readonly formatDate = formatDate;
  readonly page = signal(0);

  readonly canManage = this.saleService.canManage();
  readonly sales = this.saleService.list(this.page);
  readonly summary = this.saleService.summary();
  // En erreur, `value()` lève une exception : la liste reste alors vide.
  readonly list = computed(() =>
    this.sales.hasValue() ? this.sales.value() : [],
  );
  readonly hasNextPage = computed(() =>
    this.saleService.hasNextPage(this.list()),
  );
  // Sans total chargé, les cases restent visibles, à zéro.
  readonly totals = computed(() =>
    this.summary.hasValue()
      ? this.summary.value()
      : { saleCount: 0, revenue: '0', margin: '0', uncostedItemCount: 0 },
  );

  constructor() {
    // Changer d'organisation repart de la première page.
    effect(() => {
      this.current();
      this.page.set(0);
    });
  }

  isLoss(margin: string): boolean {
    return Number(margin) < 0;
  }
}

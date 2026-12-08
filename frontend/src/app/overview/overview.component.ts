import { HttpResourceRef } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import {
  DORMANT_DAYS,
  WIDGETS,
  Widget,
  WidgetPreference,
} from '../models/dashboard-widget';
import { InventoryItem } from '../models/inventory-item';
import { cardName, productDetails } from '../models/product';
import { lineDetails } from '../models/purchase';
import { SoldItem } from '../models/sale';
import { SalesChartComponent } from '../sales-chart/sales-chart.component';
import { DashboardService } from '../services/dashboard.service';
import { InventoryService } from '../services/inventory.service';
import { OrganizationService } from '../services/organization.service';
import { PurchaseService } from '../services/purchase.service';
import { SaleService } from '../services/sale.service';
import {
  formatCount,
  formatDate,
  formatPercent,
  formatPrice,
  formatTimestamp,
} from '../utils/format.util';

const LIST_SIZE = 5;

// Le capital investi suit la date d'achat, les listes la date d'entrée au
// stock : un achat saisi en retard n'apparaît pas au même endroit.
const LIST_HINTS: Record<string, string> = {
  recentlyAcquired: 'Par date d’entrée au stock, sur la période.',
  dormantStock: `Au stock depuis plus de ${DORMANT_DAYS} jours.`,
  recentlySold: 'Par date de vente, sur la période.',
  bestSales: 'Les plus gros bénéfices de la période.',
  worstSales: 'Les plus petits bénéfices de la période, pertes comprises.',
};

const EMPTY_TEXTS: Record<string, string> = {
  recentlyAcquired: 'Aucun produit acquis sur cette période.',
  dormantStock: `Aucun produit en stock depuis plus de ${DORMANT_DAYS} jours.`,
  recentlySold: 'Aucun produit vendu sur cette période.',
  bestSales: 'Aucun produit au coût connu vendu sur cette période.',
  worstSales: 'Aucun produit au coût connu vendu sur cette période.',
};

const PERIODS = [
  { days: 30, label: '30 derniers jours' },
  { days: 90, label: '90 derniers jours' },
  { days: 365, label: '12 derniers mois' },
  { days: 0, label: 'Depuis le début' },
];

// En erreur, `value()` lève une exception : le widget reste alors sans valeur.
const loaded = <T>(resource: HttpResourceRef<T | undefined>): T | undefined =>
  resource.hasValue() ? resource.value() : undefined;

const unpricedHint = (count: number): string =>
  count ? ` Hors ${formatCount(count)} sans prix.` : '';

const uncostedHint = (count: number): string =>
  count ? ` Hors ${formatCount(count)} sans coût connu.` : '';

interface Row {
  id: string;
  link: string[];
  name: string;
  details: string;
  value: string;
  loss: boolean;
  note: string;
}

const stockRow = (item: InventoryItem, note: string): Row => ({
  id: item.id,
  link: ['/app/inventory', item.id],
  name: cardName(item.product),
  details: productDetails(item.product),
  value: formatPrice(item.price),
  loss: false,
  note,
});

const soldRow = (item: SoldItem, value: string | null, note: string): Row => ({
  id: item.id,
  link: ['/app/sales', item.saleId],
  name: cardName({ ...item, name: item.productName }),
  details: lineDetails(item),
  value: formatPrice(value),
  loss: Number(value) < 0,
  note,
});

const recentSaleRow = (item: SoldItem): Row => {
  const profit =
    item.margin === null
      ? 'coût inconnu'
      : `bénéfice ${formatPrice(item.margin)}`;
  return soldRow(item, item.price, `${formatDate(item.soldAt)} · ${profit}`);
};

const profitRow = (item: SoldItem): Row =>
  soldRow(item, item.margin, `Vendu ${formatPrice(item.price)}`);

@Component({
  selector: 'app-overview',
  imports: [
    LucideArrowDown,
    LucideArrowUp,
    LucideSlidersHorizontal,
    RouterLink,
    SalesChartComponent,
  ],
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.css',
})
export class OverviewComponent {
  readonly organizations = inject(OrganizationService);
  private readonly dashboardService = inject(DashboardService);
  private readonly inventoryService = inject(InventoryService);
  private readonly purchaseService = inject(PurchaseService);
  private readonly saleService = inject(SaleService);
  readonly periods = PERIODS;
  readonly listHints = LIST_HINTS;
  readonly emptyTexts = EMPTY_TEXTS;
  readonly periodDays = signal(0);
  readonly customizing = signal(false);
  readonly saveError = signal('');

  private readonly savedPreferences = this.dashboardService.preferences();
  readonly preferences = computed(() =>
    this.savedPreferences.hasValue()
      ? this.savedPreferences.value()
      : this.dashboardService.defaultPreferences(),
  );

  readonly visibleWidgets = computed(() =>
    this.preferences()
      .filter(({ visible }) => visible)
      .map(({ id }) => this.widget(id)),
  );

  private readonly periodStart = computed(() =>
    this.dashboardService.periodStart(this.periodDays()),
  );

  private readonly inventorySummary = this.inventoryService.summary();
  private readonly stockSummary = this.purchaseService.stockSummary();
  private readonly purchasesSummary = this.purchaseService.summary(
    this.periodStart,
  );
  private readonly recentItems = this.inventoryService.byEntryDate(
    'recent',
    LIST_SIZE,
  );
  private readonly oldestItems = this.inventoryService.byEntryDate(
    'oldest',
    LIST_SIZE,
  );
  private readonly salesSummary = this.saleService.summary(this.periodStart);
  private readonly monthlySales = this.saleService.monthly(this.periodStart);
  private readonly recentSales = this.saleService.soldItems(
    'recent',
    LIST_SIZE,
    this.periodStart,
  );
  private readonly bestSales = this.saleService.soldItems(
    'best',
    LIST_SIZE,
    this.periodStart,
  );
  private readonly worstSales = this.saleService.soldItems(
    'worst',
    LIST_SIZE,
    this.periodStart,
  );

  readonly salesByMonth = computed(() =>
    this.saleService.withEmptyMonths(
      loaded(this.monthlySales) ?? [],
      this.periodStart(),
    ),
  );

  widget(id: string): Widget {
    return WIDGETS.find((widget) => widget.id === id)!;
  }

  stat({ id }: Widget): { value: string; hint: string } {
    const inventory = loaded(this.inventorySummary);
    const stock = loaded(this.stockSummary);
    const purchases = loaded(this.purchasesSummary);
    const sales = loaded(this.salesSummary);
    const uncostedSales = uncostedHint(sales?.uncostedItemCount ?? 0);
    switch (id) {
      case 'stockValue':
        return {
          value: formatPrice(inventory?.value ?? null),
          hint:
            'Au Price Trend Cardmarket.' +
            unpricedHint(inventory?.unpricedItemCount ?? 0),
        };
      case 'stockCount':
        return {
          value: inventory ? formatCount(inventory.itemCount) : '—',
          hint: 'Produits scellés compris.',
        };
      case 'investedCapital':
        return {
          value: formatPrice(purchases?.totalCost ?? null),
          hint: 'Achats datés de la période, frais compris.',
        };
      case 'immobilizedCapital':
        return {
          value: formatPrice(stock?.immobilizedCapital ?? null),
          hint:
            'Coût d’achat du stock actuel.' +
            uncostedHint(stock?.uncostedItemCount ?? 0),
        };
      case 'revenue':
        return {
          value: formatPrice(sales?.revenue ?? null),
          hint: 'Ventes de la période, frais déduits.',
        };
      case 'realizedProfit':
        return {
          value: formatPrice(sales?.margin ?? null),
          hint:
            'Ventes de la période, moins frais et coût d’achat.' +
            uncostedSales,
        };
      case 'averageMargin':
        return {
          value: formatPercent(
            sales ? this.saleService.marginRate(sales) : null,
          ),
          hint: 'Part de bénéfice dans l’argent encaissé.' + uncostedSales,
        };
      case 'averageRoi':
        return {
          value: formatPercent(sales ? this.saleService.roi(sales) : null),
          hint: 'Bénéfice par rapport au coût d’achat.' + uncostedSales,
        };
      case 'saleCount':
        return {
          value: sales ? formatCount(sales.saleCount) : '—',
          hint: `Sur la période. Produits vendus : ${sales ? formatCount(sales.itemCount) : '—'}.`,
        };
      default:
        return {
          value: formatPrice(stock?.potentialProfit ?? null),
          hint:
            'Price Trend moins coût d’achat.' +
            unpricedHint(stock?.unpricedItemCount ?? 0),
        };
    }
  }

  rows(id: string): Row[] {
    switch (id) {
      case 'dormantStock':
        return this.dormantRows();
      case 'recentlySold':
        return (loaded(this.recentSales) ?? []).map(recentSaleRow);
      case 'bestSales':
        return (loaded(this.bestSales) ?? []).map(profitRow);
      case 'worstSales':
        return (loaded(this.worstSales) ?? []).map(profitRow);
      default:
        return this.acquiredRows();
    }
  }

  // Les listes du stock sont triées par date : garder ce qui passe le filtre
  // de date revient à lire ce filtre sur tout le stock.
  private dormantRows(): Row[] {
    return (loaded(this.oldestItems) ?? [])
      .filter(({ createdAt }) => this.dashboardService.isDormant(createdAt))
      .map((item) =>
        stockRow(
          item,
          `Depuis ${this.dashboardService.daysInStock(item.createdAt)} jours`,
        ),
      );
  }

  private acquiredRows(): Row[] {
    const start = this.periodStart();
    return (loaded(this.recentItems) ?? [])
      .filter(({ createdAt }) =>
        this.dashboardService.enteredInPeriod(createdAt, start),
      )
      .map((item) => stockRow(item, formatTimestamp(item.createdAt)));
  }

  selectPeriod(event: Event): void {
    this.periodDays.set(Number((event.target as HTMLSelectElement).value));
  }

  selectOrganization(event: Event): void {
    this.organizations.select((event.target as HTMLSelectElement).value);
  }

  toggleWidget(id: string): void {
    this.savePreferences(
      this.preferences().map((preference) =>
        preference.id === id
          ? { ...preference, visible: !preference.visible }
          : preference,
      ),
    );
  }

  moveWidget(index: number, offset: -1 | 1): void {
    const preferences = [...this.preferences()];
    const [moved] = preferences.splice(index, 1);
    preferences.splice(index + offset, 0, moved);
    this.savePreferences(preferences);
  }

  resetWidgets(): void {
    this.savePreferences(this.dashboardService.defaultPreferences());
  }

  // L'écran suit le choix tout de suite ; seul l'enregistrement peut échouer.
  private savePreferences(preferences: WidgetPreference[]): void {
    this.savedPreferences.set(preferences);
    this.saveError.set('');
    this.dashboardService.savePreferences(preferences).subscribe({
      error: () =>
        this.saveError.set(
          'Vos choix n’ont pas pu être enregistrés : ils seront perdus au rechargement.',
        ),
    });
  }
}

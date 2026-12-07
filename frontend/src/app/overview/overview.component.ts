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
import { DashboardService } from '../services/dashboard.service';
import { InventoryService } from '../services/inventory.service';
import { OrganizationService } from '../services/organization.service';
import { PurchaseService } from '../services/purchase.service';
import {
  formatCount,
  formatPrice,
  formatTimestamp,
} from '../utils/format.util';

const LIST_SIZE = 5;

// Le capital investi suit la date d'achat, les listes la date d'entrée au
// stock : un achat saisi en retard n'apparaît pas au même endroit.
const LIST_HINTS: Record<string, string> = {
  recentlyAcquired: 'Par date d’entrée au stock, sur la période.',
  dormantStock: `Au stock depuis plus de ${DORMANT_DAYS} jours.`,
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

@Component({
  selector: 'app-overview',
  imports: [
    LucideArrowDown,
    LucideArrowUp,
    LucideSlidersHorizontal,
    RouterLink,
  ],
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.css',
})
export class OverviewComponent {
  readonly organizations = inject(OrganizationService);
  private readonly dashboardService = inject(DashboardService);
  private readonly inventoryService = inject(InventoryService);
  private readonly purchaseService = inject(PurchaseService);
  readonly periods = PERIODS;
  readonly listHints = LIST_HINTS;
  readonly cardName = cardName;
  readonly productDetails = productDetails;
  readonly formatPrice = formatPrice;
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

  widget(id: string): Widget {
    return WIDGETS.find((widget) => widget.id === id)!;
  }

  stat({ id }: Widget): { value: string; hint: string } {
    const inventory = loaded(this.inventorySummary);
    const stock = loaded(this.stockSummary);
    const purchases = loaded(this.purchasesSummary);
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
            (stock?.uncostedItemCount
              ? ` Hors ${formatCount(stock.uncostedItemCount)} sans coût connu.`
              : ''),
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

  // Les listes sont triées par date : garder ce qui passe le filtre de date
  // revient à lire ce filtre sur tout le stock.
  rows(id: string): { item: InventoryItem; detail: string }[] {
    if (id === 'dormantStock') {
      return (loaded(this.oldestItems) ?? [])
        .filter(({ createdAt }) => this.dashboardService.isDormant(createdAt))
        .map((item) => ({
          item,
          detail: `Depuis ${this.dashboardService.daysInStock(item.createdAt)} jours`,
        }));
    }
    const start = this.periodStart();
    return (loaded(this.recentItems) ?? [])
      .filter(({ createdAt }) =>
        this.dashboardService.enteredInPeriod(createdAt, start),
      )
      .map((item) => ({ item, detail: formatTimestamp(item.createdAt) }));
  }

  emptyText(id: string): string {
    return id === 'dormantStock'
      ? `Aucun produit en stock depuis plus de ${DORMANT_DAYS} jours.`
      : 'Aucun produit acquis sur cette période.';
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

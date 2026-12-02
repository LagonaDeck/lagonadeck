import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucidePlus,
  LucideSearch,
  LucideTrash2,
} from '@lucide/angular';
import { errorMessage, formValues } from '../utils/form.util';
import {
  InventoryItem,
  LANGUAGES,
  LANGUAGE_FLAGS,
} from '../models/inventory-item';
import { cardName, productDetails } from '../models/product';
import { SaleDraftLine } from '../models/sale';
import { formatPrice, hideBrokenImage } from '../utils/format.util';
import { ChipComponent } from '../chip/chip.component';
import { ItemStateComponent } from '../item-state/item-state.component';
import { InventoryService } from '../services/inventory.service';
import { OrganizationService } from '../services/organization.service';
import { SaleService } from '../services/sale.service';

const SEARCH_DELAY_MS = 250;

// La date locale au format de l'API (AAAA-MM-JJ), qui est celui de la Suède.
const today = () => new Date().toLocaleDateString('sv');

@Component({
  selector: 'app-sale-new',
  imports: [
    ChipComponent,
    ItemStateComponent,
    LucideArrowLeft,
    LucidePlus,
    LucideSearch,
    LucideTrash2,
    RouterLink,
  ],
  templateUrl: './sale-new.component.html',
  styleUrls: ['../styles/purchases.css', './sale-new.component.css'],
})
export class SaleNewComponent {
  readonly saleService = inject(SaleService);
  private readonly inventoryService = inject(InventoryService);
  private readonly router = inject(Router);
  readonly current = inject(OrganizationService).current;
  readonly cardName = cardName;
  readonly productDetails = productDetails;
  readonly formatPrice = formatPrice;
  readonly hideBrokenImage = hideBrokenImage;
  readonly flags = LANGUAGE_FLAGS;
  readonly languages = LANGUAGES;
  readonly today = today();
  readonly query = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  readonly price = signal(0);
  readonly fees = signal(0);
  readonly lines = signal<SaleDraftLine[]>([]);

  readonly stock = this.inventoryService.list(() => 0, this.query);
  // Un exemplaire déjà dans la vente ne se propose plus.
  readonly available = computed(() => {
    const picked = new Set(this.lines().map((line) => line.item.id));
    return this.stock.hasValue()
      ? this.stock.value().filter((item) => !picked.has(item.id))
      : [];
  });
  readonly hasMoreStock = computed(
    () =>
      this.stock.hasValue() &&
      this.inventoryService.hasNextPage(this.stock.value()),
  );
  readonly marketValue = computed(() =>
    this.saleService.marketValue(this.lines()),
  );
  readonly revenue = computed(() => this.price() - this.fees());

  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Les exemplaires choisis appartiennent au stock de l'organisation quittée.
    effect(() => {
      this.current();
      this.lines.set([]);
    });
  }

  // Attend une courte pause dans la saisie avant d'interroger le serveur.
  search(value: string): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(
      () => this.query.set(value.trim()),
      SEARCH_DELAY_MS,
    );
  }

  addLine(item: InventoryItem): void {
    this.lines.update((lines) => [...lines, { item, unitPrice: null }]);
  }

  removeLine(removed: SaleDraftLine): void {
    this.lines.update((lines) => lines.filter((line) => line !== removed));
  }

  // Le champ suit la saisie et le signal le suit, jamais l'inverse : « 1. »
  // est vide pour un input number, le réécrire effacerait la frappe.
  setUnitPrice(changed: SaleDraftLine, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const unitPrice = value === '' ? null : Number(value);
    this.lines.update((lines) =>
      lines.map((line) => (line === changed ? { ...line, unitPrice } : line)),
    );
  }

  save(event: SubmitEvent): void {
    const form = formValues(event) as Record<string, string>;
    if (!this.current()) return;
    this.error.set('');
    this.saving.set(true);
    this.saleService.create(form, this.lines()).subscribe({
      next: (sale) => void this.router.navigate(['/app/sales', sale.id]),
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.error.set(errorMessage(error));
      },
    });
  }
}

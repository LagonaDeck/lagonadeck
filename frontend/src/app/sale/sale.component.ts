import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideTrash2 } from '@lucide/angular';
import { errorMessage } from '../utils/form.util';
import { LANGUAGES, LANGUAGE_FLAGS } from '../models/inventory-item';
import { cardName } from '../models/product';
import { lineDetails } from '../models/purchase';
import { SaleDetail, SaleLine } from '../models/sale';
import { formatDate, formatPrice, hideBrokenImage } from '../utils/format.util';
import { ChipComponent } from '../chip/chip.component';
import { ItemStateComponent } from '../item-state/item-state.component';
import { SaleService } from '../services/sale.service';

@Component({
  selector: 'app-sale',
  imports: [
    ChipComponent,
    ItemStateComponent,
    LucideArrowLeft,
    LucideTrash2,
    RouterLink,
  ],
  templateUrl: './sale.component.html',
  styleUrls: ['../styles/purchases.css', './sale.component.css'],
})
export class SaleComponent {
  private readonly saleService = inject(SaleService);
  private readonly router = inject(Router);
  readonly saleId = input.required<string>();
  readonly formatPrice = formatPrice;
  readonly formatDate = formatDate;
  readonly lineDetails = lineDetails;
  readonly hideBrokenImage = hideBrokenImage;
  readonly flags = LANGUAGE_FLAGS;
  readonly languages = LANGUAGES;
  readonly error = signal('');
  readonly deleting = signal(false);

  readonly canManage = this.saleService.canManage();
  readonly detail = this.saleService.detail(this.saleId);

  name(line: SaleLine): string {
    return cardName({ ...line, name: line.productName });
  }

  isLoss(margin: string | null): boolean {
    return Number(margin) < 0;
  }

  remove(sale: SaleDetail): void {
    const count = sale.itemCount;
    if (
      !confirm(
        `Supprimer cette vente et remettre ${count > 1 ? `ses ${count} exemplaires` : 'son exemplaire'} au stock ?`,
      )
    ) {
      return;
    }
    this.deleting.set(true);
    this.error.set('');
    this.saleService.delete(sale.id).subscribe({
      next: () => void this.router.navigate(['/app/sales']),
      error: (error: HttpErrorResponse) => {
        this.deleting.set(false);
        this.error.set(errorMessage(error));
      },
    });
  }
}

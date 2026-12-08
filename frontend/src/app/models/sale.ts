import { InventoryItem } from './inventory-item';

export interface Sale {
  id: string;
  buyer: string;
  soldAt: string;
  price: string;
  fees: string;
  /** Prix moins frais : ce que la vente rapporte. */
  revenue: string;
  /** Somme des coûts d'achat connus. */
  cost: string;
  /** Marge des exemplaires dont le coût d'achat est connu. */
  margin: string;
  itemCount: number;
  /** Exemplaires entrés au stock hors achat : sans coût, hors marge. */
  uncostedItemCount: number;
  notes: string | null;
  createdAt: string;
}

/** Un exemplaire vendu, copié depuis le stock au moment de la vente. */
export interface SaleLine {
  id: string;
  inventoryItemId: string;
  productId: string;
  productName: string;
  productType: string;
  setCode: string | null;
  setName: string | null;
  cardNumber: string | null;
  imageUrl: string | null;
  condition: string | null;
  language: string | null;
  gradingCompany: string | null;
  grade: number | null;
  reverse: boolean;
  marketPrice: string | null;
  price: string;
  fees: string;
  cost: string | null;
  margin: string | null;
}

export interface SaleDetail extends Sale {
  lines: SaleLine[];
}

/** Un exemplaire vendu, hors du détail de sa vente. */
export interface SoldItem extends SaleLine {
  saleId: string;
  soldAt: string;
}

export interface MonthlySales {
  /** « 2026-11 ». */
  month: string;
  revenue: string;
  margin: string;
}

export interface SalesSummary {
  saleCount: number;
  itemCount: number;
  revenue: string;
  cost: string;
  margin: string;
  uncostedItemCount: number;
}

/** Ligne d'une vente en cours de saisie. */
export interface SaleDraftLine {
  item: InventoryItem;
  /** `null` : l'API répartit le reste du prix au prorata du Price Trend. */
  unitPrice: number | null;
}

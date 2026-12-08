export interface Widget {
  id: string;
  label: string;
  kind: 'stat' | 'chart' | 'list';
}

export interface WidgetPreference {
  id: string;
  visible: boolean;
}

export const DORMANT_DAYS = 90;

export const WIDGETS: Widget[] = [
  { id: 'stockValue', label: 'Valeur du stock', kind: 'stat' },
  { id: 'stockCount', label: 'Nombre de produits en stock', kind: 'stat' },
  { id: 'investedCapital', label: 'Capital investi', kind: 'stat' },
  { id: 'immobilizedCapital', label: 'Capital immobilisé', kind: 'stat' },
  { id: 'potentialProfit', label: 'Bénéfice potentiel', kind: 'stat' },
  { id: 'revenue', label: 'Chiffre d’affaires', kind: 'stat' },
  { id: 'realizedProfit', label: 'Bénéfice réalisé', kind: 'stat' },
  { id: 'averageMargin', label: 'Marge moyenne', kind: 'stat' },
  { id: 'averageRoi', label: 'ROI moyen', kind: 'stat' },
  { id: 'saleCount', label: 'Nombre de ventes', kind: 'stat' },
  { id: 'salesEvolution', label: 'Évolution des ventes', kind: 'chart' },
  { id: 'recentlyAcquired', label: 'Produits récemment acquis', kind: 'list' },
  { id: 'dormantStock', label: 'Stock dormant', kind: 'list' },
  { id: 'recentlySold', label: 'Produits récemment vendus', kind: 'list' },
  { id: 'bestSales', label: 'Meilleures ventes', kind: 'list' },
  { id: 'worstSales', label: 'Pires ventes', kind: 'list' },
];

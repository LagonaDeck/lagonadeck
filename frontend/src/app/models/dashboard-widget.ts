export interface Widget {
  id: string;
  label: string;
  kind: 'stat' | 'list';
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
  { id: 'recentlyAcquired', label: 'Produits récemment acquis', kind: 'list' },
  { id: 'dormantStock', label: 'Stock dormant', kind: 'list' },
];

import { formatCount, formatPrice } from '../utils/format.util';
import { DORMANT_DAYS } from './dashboard-widget';

export type NotificationType =
  'STOCK_DORMANT' | 'PRICE_RISING' | 'MONTHLY_REPORT';

interface RisingPrice {
  name: string;
  trend: number;
  avg30: number;
}

// Le mois `month` (AAAA-MM) qui vient de finir, et la valeur du stock à sa fin.
interface MonthlyReport {
  month: string;
  saleCount: number;
  revenue: string;
  margin: string;
  purchaseCount: number;
  purchaseTotal: string;
  stockCount: number;
  stockValue: string;
}

// `count` exemplaires (stock inactif) ou produits (hausse), dont 3 au plus
// sont nommés dans `products`.
export type AppNotification = {
  id: string;
  organizationId: string;
  createdAt: string;
  read: boolean;
} & (
  | { type: 'STOCK_DORMANT'; data: { count: number; products: string[] } }
  | { type: 'PRICE_RISING'; data: { count: number; products: RisingPrice[] } }
  | { type: 'MONTHLY_REPORT'; data: MonthlyReport }
);

export interface Notifications {
  unread: number;
  notifications: AppNotification[];
}

export const NOTIFICATION_TITLES: Record<NotificationType, string> = {
  STOCK_DORMANT: 'Stock inactif',
  PRICE_RISING: 'Hausse de prix',
  MONTHLY_REPORT: 'Résumé du mois',
};

// Le stock inactif se lit dans le widget « Stock dormant » du tableau de bord.
export const NOTIFICATION_LINKS: Record<NotificationType, string> = {
  STOCK_DORMANT: '/app',
  PRICE_RISING: '/app/inventory',
  MONTHLY_REPORT: '/app',
};

export function notificationText(notification: AppNotification): string {
  if (notification.type === 'MONTHLY_REPORT') {
    return reportText(notification.data);
  }
  const { count } = notification.data;
  const products = plural(count, 'produit');
  if (notification.type === 'PRICE_RISING') {
    const names = notification.data.products.map(
      ({ name, trend, avg30 }) =>
        `${name} ${formatPrice(trend)} (+${Math.round((trend / avg30 - 1) * 100)} %)`,
    );
    return `${products} au-dessus de leur moyenne sur 30 jours : ${list(names, count)}`;
  }
  return `${products} en stock depuis plus de ${DORMANT_DAYS} jours : ${list(notification.data.products, count)}`;
}

function reportText(report: MonthlyReport): string {
  const month = new Date(`${report.month}-01`).toLocaleDateString('fr-CH', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    `En ${month} : ${plural(report.saleCount, 'vente')}, ` +
    `${formatPrice(report.revenue)} de chiffre d'affaires et ${formatPrice(report.margin)} de marge ; ` +
    `${plural(report.purchaseCount, 'achat')} pour ${formatPrice(report.purchaseTotal)}. ` +
    `Valeur du stock : ${formatPrice(report.stockValue)} pour ${plural(report.stockCount, 'produit')}.`
  );
}

const plural = (count: number, word: string): string =>
  `${formatCount(count)} ${word}${count > 1 ? 's' : ''}`;

const list = (names: string[], count: number): string =>
  names.join(', ') + (count > names.length ? '…' : '');

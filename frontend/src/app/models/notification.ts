import { formatCount, formatPrice } from '../utils/format.util';
import { DORMANT_DAYS } from './dashboard-widget';

export type NotificationType = 'STOCK_DORMANT' | 'PRICE_RISING';

interface RisingPrice {
  name: string;
  trend: number;
  avg30: number;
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
);

export interface Notifications {
  unread: number;
  notifications: AppNotification[];
}

export const NOTIFICATION_TITLES: Record<NotificationType, string> = {
  STOCK_DORMANT: 'Stock inactif',
  PRICE_RISING: 'Hausse de prix',
};

// Le stock inactif se lit dans le widget « Stock dormant » du tableau de bord.
export const NOTIFICATION_LINKS: Record<NotificationType, string> = {
  STOCK_DORMANT: '/app',
  PRICE_RISING: '/app/inventory',
};

export function notificationText(notification: AppNotification): string {
  const { count } = notification.data;
  const products = `${formatCount(count)} produit${count > 1 ? 's' : ''}`;
  if (notification.type === 'PRICE_RISING') {
    const names = notification.data.products.map(
      ({ name, trend, avg30 }) =>
        `${name} ${formatPrice(trend)} (+${Math.round((trend / avg30 - 1) * 100)} %)`,
    );
    return `${products} au-dessus de leur moyenne sur 30 jours : ${list(names, count)}`;
  }
  return `${products} en stock depuis plus de ${DORMANT_DAYS} jours : ${list(notification.data.products, count)}`;
}

const list = (names: string[], count: number): string =>
  names.join(', ') + (count > names.length ? '…' : '');

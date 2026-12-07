import { formatCount } from '../utils/format.util';
import { DORMANT_DAYS } from './dashboard-widget';

export type NotificationType = 'STOCK_DORMANT';

export interface AppNotification {
  id: string;
  organizationId: string;
  type: NotificationType;
  // STOCK_DORMANT : `count` exemplaires, dont les produits `products` (3 au plus).
  data: { count: number; products: string[] };
  createdAt: string;
  read: boolean;
}

export interface Notifications {
  unread: number;
  notifications: AppNotification[];
}

export const NOTIFICATION_TITLES: Record<NotificationType, string> = {
  STOCK_DORMANT: 'Stock inactif',
};

export function notificationText({
  data: { count, products },
}: AppNotification): string {
  const names = products.join(', ') + (count > products.length ? '…' : '');
  const plural = count > 1 ? 's' : '';
  return `${formatCount(count)} produit${plural} en stock depuis plus de ${DORMANT_DAYS} jours : ${names}`;
}

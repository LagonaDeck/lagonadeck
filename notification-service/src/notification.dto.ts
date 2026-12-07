import { ApiProperty } from '@nestjs/swagger';
import { NotificationType } from './generated/prisma/enums';

export class NotificationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ enum: NotificationType })
  type!: NotificationType;

  @ApiProperty({
    type: Object,
    description:
      'Détail selon le type. STOCK_DORMANT : `count` exemplaires, `products` (3 noms au plus). PRICE_RISING : `count` produits, `products` (3 au plus : `name`, `trend`, `avg30`). MONTHLY_REPORT : `month` (AAAA-MM), `saleCount`, `revenue`, `margin`, `purchaseCount`, `purchaseTotal`, `stockCount`, `stockValue`.',
  })
  data!: unknown;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  read!: boolean;
}

export class NotificationsDto {
  @ApiProperty({ description: 'Notifications non lues de mes organisations.' })
  unread!: number;

  @ApiProperty({
    type: [NotificationDto],
    description: 'Les 20 plus récentes.',
  })
  notifications!: NotificationDto[];
}

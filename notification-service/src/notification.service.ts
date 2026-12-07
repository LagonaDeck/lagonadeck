import { Inject, Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from './generated/prisma/client';
import { NotificationType } from './generated/prisma/enums';
import { IdentityService } from './identity.service';
import { MailService, NotificationMail } from './mail.service';
import { NotificationsDto } from './notification.dto';

const LATEST = 20;

const MAIL_TEMPLATES: Record<NotificationType, NotificationMail['template']> = {
  STOCK_DORMANT: 'stock-dormant',
  PRICE_RISING: 'price-rising',
  MONTHLY_REPORT: 'monthly-report',
};

export type OrganizationEvent = { eventId: string; organizationId: string } & {
  [key: string]: Prisma.InputJsonValue;
};

@Injectable()
export class NotificationService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly identity: IdentityService,
    private readonly mail: MailService,
  ) {}

  // Un événement redonné par RabbitMQ (même eventId) ne crée pas de doublon,
  // ni de deuxième e-mail.
  async create(
    type: NotificationType,
    { eventId, organizationId, ...data }: OrganizationEvent,
  ): Promise<void> {
    // Avant d'enregistrer : si identity ne répond pas, l'événement revient
    // plus tard, e-mails compris.
    const organization = await this.identity.organization(organizationId);
    if (!organization) return;
    const { count } = await this.prisma.notification.createMany({
      data: [{ eventId, organizationId, type, data }],
      skipDuplicates: true,
    });
    if (count === 0) return;
    for (const { username, email } of organization.members) {
      this.mail.send({
        ...data,
        template: MAIL_TEMPLATES[type],
        to: email,
        username,
        organizationName: organization.name,
      });
    }
  }

  async list(userId: string): Promise<NotificationsDto> {
    const organizationIds = await this.identity.organizationIds(userId);
    const cursor = await this.prisma.readCursor.findUnique({
      where: { userId },
    });
    const readUntil = cursor?.readUntil ?? new Date(0);
    const where = { organizationId: { in: organizationIds } };
    const [notifications, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: LATEST,
      }),
      this.prisma.notification.count({
        where: { ...where, createdAt: { gt: readUntil } },
      }),
    ]);
    return {
      unread,
      notifications: notifications.map(
        ({ id, organizationId, type, data, createdAt }) => ({
          id,
          organizationId,
          type,
          data,
          createdAt,
          read: createdAt <= readUntil,
        }),
      ),
    };
  }

  async markAllRead(userId: string): Promise<void> {
    const readUntil = new Date();
    await this.prisma.readCursor.upsert({
      where: { userId },
      create: { userId, readUntil },
      update: { readUntil },
    });
  }
}

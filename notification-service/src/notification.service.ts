import { Inject, Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from './generated/prisma/client';
import { NotificationType } from './generated/prisma/enums';
import { IdentityService } from './identity.service';
import { NotificationsDto } from './notification.dto';

const LATEST = 20;

export type OrganizationEvent = { eventId: string; organizationId: string } & {
  [key: string]: Prisma.InputJsonValue;
};

@Injectable()
export class NotificationService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly identity: IdentityService,
  ) {}

  // Un événement redonné par RabbitMQ (même eventId) ne crée pas de doublon.
  async create(
    type: NotificationType,
    { eventId, organizationId, ...data }: OrganizationEvent,
  ): Promise<void> {
    await this.prisma.notification.createMany({
      data: [{ eventId, organizationId, type, data }],
      skipDuplicates: true,
    });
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

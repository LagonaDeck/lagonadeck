import { NotificationService } from './notification.service';

const ORGANIZATION = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const EVENT = '33333333-3333-4333-8333-333333333333';

describe('NotificationService', () => {
  let prisma: {
    notification: {
      createMany: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    readCursor: { findUnique: jest.Mock; upsert: jest.Mock };
  };
  let identity: { organizationIds: jest.Mock };
  let service: NotificationService;

  beforeEach(() => {
    prisma = {
      notification: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      readCursor: { findUnique: jest.fn(), upsert: jest.fn() },
    };
    identity = { organizationIds: jest.fn().mockResolvedValue([ORGANIZATION]) };
    service = new NotificationService(prisma as never, identity);
  });

  it("ne crée pas de doublon quand RabbitMQ redonne l'événement", async () => {
    await service.create('STOCK_DORMANT', {
      eventId: EVENT,
      organizationId: ORGANIZATION,
      count: 2,
      products: ['Pingoléon FB'],
    });

    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          eventId: EVENT,
          organizationId: ORGANIZATION,
          type: 'STOCK_DORMANT',
          data: { count: 2, products: ['Pingoléon FB'] },
        },
      ],
      skipDuplicates: true,
    });
  });

  it("ne montre que les notifications des organisations de l'utilisateur", async () => {
    await service.list(USER);

    expect(identity.organizationIds).toHaveBeenCalledWith(USER);
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: { in: [ORGANIZATION] } },
      }),
    );
  });

  it('marque lues les notifications antérieures à la dernière ouverture', async () => {
    const readUntil = new Date('2026-12-07T10:00:00Z');
    prisma.readCursor.findUnique.mockResolvedValue({ userId: USER, readUntil });
    prisma.notification.findMany.mockResolvedValue([
      { id: 'new', createdAt: new Date('2026-12-07T11:00:00Z') },
      { id: 'old', createdAt: new Date('2026-12-07T09:00:00Z') },
    ]);
    prisma.notification.count.mockResolvedValue(1);

    const { unread, notifications } = await service.list(USER);

    expect(unread).toBe(1);
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        organizationId: { in: [ORGANIZATION] },
        createdAt: { gt: readUntil },
      },
    });
    expect(notifications.map(({ id, read }) => [id, read])).toEqual([
      ['new', false],
      ['old', true],
    ]);
  });

  it("tout est non lu pour qui n'a jamais ouvert la cloche", async () => {
    prisma.notification.findMany.mockResolvedValue([
      { id: 'first', createdAt: new Date('2026-01-01T00:00:00Z') },
    ]);

    const { notifications } = await service.list(USER);

    expect(notifications[0].read).toBe(false);
  });
});

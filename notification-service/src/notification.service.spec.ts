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
  let identity: { organizationIds: jest.Mock; organization: jest.Mock };
  let mail: { send: jest.Mock };
  let service: NotificationService;

  beforeEach(() => {
    prisma = {
      notification: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      readCursor: { findUnique: jest.fn(), upsert: jest.fn() },
    };
    identity = {
      organizationIds: jest.fn().mockResolvedValue([ORGANIZATION]),
      organization: jest.fn().mockResolvedValue({
        name: 'Boutique de Jane',
        members: [
          { username: 'Jane', email: 'jane@example.com' },
          { username: 'John', email: 'john@example.com' },
        ],
      }),
    };
    mail = { send: jest.fn() };
    service = new NotificationService(
      prisma as never,
      identity as never,
      mail as never,
    );
  });

  const createDormant = () =>
    service.create('STOCK_DORMANT', {
      eventId: EVENT,
      organizationId: ORGANIZATION,
      count: 2,
      products: ['Pingoléon FB'],
    });

  it("ne crée pas de doublon quand RabbitMQ redonne l'événement", async () => {
    await createDormant();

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

  it('prévient chaque membre par e-mail', async () => {
    await createDormant();

    expect(mail.send.mock.calls).toEqual([
      [
        {
          template: 'stock-dormant',
          to: 'jane@example.com',
          username: 'Jane',
          organizationName: 'Boutique de Jane',
          count: 2,
          products: ['Pingoléon FB'],
        },
      ],
      [expect.objectContaining({ to: 'john@example.com', username: 'John' })],
    ]);
  });

  it("n'envoie pas de deuxième e-mail pour un événement redonné", async () => {
    prisma.notification.createMany.mockResolvedValue({ count: 0 });

    await createDormant();

    expect(mail.send).not.toHaveBeenCalled();
  });

  it("n'enregistre rien sans réponse d'identity : l'événement sera redonné", async () => {
    identity.organization.mockRejectedValue(new Error('identity injoignable'));

    await expect(createDormant()).rejects.toThrow('identity injoignable');
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("ignore l'alerte d'une organisation supprimée depuis", async () => {
    identity.organization.mockResolvedValue(null);

    await createDormant();

    expect(prisma.notification.createMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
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

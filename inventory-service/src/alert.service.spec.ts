import { ClientRMQ } from '@nestjs/microservices';
import { of } from 'rxjs';
import { AlertService } from './alert.service';

// Rien n'est envoyé à RabbitMQ : `emit` est remplacé dans chaque test.
jest.mock('amqp-connection-manager', () => ({}));

describe('AlertService', () => {
  let prisma: { $queryRaw: jest.Mock };
  let emit: jest.SpyInstance;
  let service: AlertService;

  beforeEach(() => {
    prisma = { $queryRaw: jest.fn() };
    emit = jest.spyOn(ClientRMQ.prototype, 'emit').mockReturnValue(of());
    service = new AlertService(prisma as never);
  });

  afterEach(() => emit.mockRestore());

  it('publie un stock.dormant par organisation qui a du stock inactif', async () => {
    prisma.$queryRaw.mockResolvedValue([
      { organizationId: 'org-a', count: 7, products: ['Booster', 'ETB'] },
      { organizationId: 'org-b', count: 1, products: ['Pingoléon FB'] },
    ]);

    await service.checkDormantStock();

    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenCalledWith('stock.dormant', {
      eventId: expect.any(String) as string,
      organizationId: 'org-a',
      count: 7,
      products: ['Booster', 'ETB'],
    });
  });

  it('publie un price.rising par organisation qui a un produit en hausse', async () => {
    const products = [{ name: 'Lugia-ex', trend: 9.82, avg30: 6.55 }];
    prisma.$queryRaw.mockResolvedValue([
      { organizationId: 'org-a', count: 1, products },
    ]);

    await service.checkRisingPrices();

    expect(emit).toHaveBeenCalledWith('price.rising', {
      eventId: expect.any(String) as string,
      organizationId: 'org-a',
      count: 1,
      products,
    });
  });

  it('ne publie rien quand aucun exemplaire ne passe le cap', async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    await service.checkDormantStock();

    expect(emit).not.toHaveBeenCalled();
  });
});

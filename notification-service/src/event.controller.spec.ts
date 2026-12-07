import { EventController } from './event.controller';

describe('EventController', () => {
  const message = { content: Buffer.from('{}') };
  const event = {
    eventId: '33333333-3333-4333-8333-333333333333',
    organizationId: '11111111-1111-4111-8111-111111111111',
    count: 1,
    products: [],
  };
  let channel: { ack: jest.Mock; nack: jest.Mock };
  let context: unknown;

  beforeEach(() => {
    channel = { ack: jest.fn(), nack: jest.fn() };
    context = { getChannelRef: () => channel, getMessage: () => message };
  });

  afterEach(() => jest.useRealTimers());

  it("n'acquitte stock.dormant qu'une fois la notification enregistrée", async () => {
    const create = jest.fn().mockResolvedValue(undefined);

    await new EventController({ create } as never, {} as never).stockDormant(
      event,
      context as never,
    );

    expect(create).toHaveBeenCalledWith('STOCK_DORMANT', event);
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('enregistre price.rising comme une hausse de prix', async () => {
    const create = jest.fn().mockResolvedValue(undefined);

    await new EventController({ create } as never, {} as never).priceRising(
      event,
      context as never,
    );

    expect(create).toHaveBeenCalledWith('PRICE_RISING', event);
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it("n'acquitte report.monthly qu'une fois le mois résumé", async () => {
    const sendMonthly = jest.fn().mockResolvedValue(undefined);

    await new EventController(
      {} as never,
      {
        sendMonthly,
      } as never,
    ).monthlyReport({ month: '2026-11' }, context as never);

    expect(sendMonthly).toHaveBeenCalledWith('2026-11');
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it("remet l'événement en file 5 s après un échec d'écriture", async () => {
    jest.useFakeTimers();
    const create = jest.fn().mockRejectedValue(new Error('base indisponible'));

    await new EventController({ create } as never, {} as never).stockDormant(
      event,
      context as never,
    );
    expect(channel.nack).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);

    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
  });
});

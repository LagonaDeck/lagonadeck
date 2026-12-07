import { CatalogSyncController } from './catalog-sync.controller';

describe('CatalogSyncController', () => {
  it("n'acquitte catalog.sync qu'une fois la synchro finie", async () => {
    const steps: string[] = [];
    const message = { content: Buffer.from('{}') };
    const channel = { ack: jest.fn(() => steps.push('ack')) };
    const catalogSync = {
      syncAll: jest.fn(() => {
        steps.push('sync');
        return Promise.resolve();
      }),
    };
    const context = {
      getChannelRef: () => channel,
      getMessage: () => message,
    };

    await new CatalogSyncController(catalogSync as never).sync(
      context as never,
    );

    expect(steps).toEqual(['sync', 'ack']);
    expect(channel.ack).toHaveBeenCalledWith(message);
  });
});

import { reportEventId, ReportService } from './report.service';

const ACTIVE = '11111111-1111-4111-8111-111111111111';
const EMPTY = '22222222-2222-4222-8222-222222222222';

const summaries: Record<string, Record<string, unknown>> = {
  [ACTIVE]: {
    purchases: { purchaseCount: 2, totalCost: '300.00' },
    sales: { saleCount: 3, revenue: '245.00', margin: '80.00' },
    inventory: { itemCount: 45, value: '1234.00' },
  },
  [EMPTY]: {
    purchases: { purchaseCount: 0, totalCost: '0.00' },
    sales: { saleCount: 0, revenue: '0.00', margin: '0.00' },
    inventory: { itemCount: 0, value: '0.00' },
  },
};

describe('ReportService', () => {
  let fetchMock: jest.SpyInstance;
  let create: jest.Mock;
  let service: ReportService;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation((url) => {
      const [, organizationId, resource] = (url as string).match(
        /organizations\/([^/]+)\/(\w+)\/summary/,
      )!;
      return Promise.resolve(
        Response.json(summaries[organizationId][resource]),
      );
    });
    create = jest.fn();
    const identity = {
      allOrganizationIds: jest.fn().mockResolvedValue([ACTIVE, EMPTY]),
    };
    service = new ReportService(identity as never, { create } as never);
  });

  afterEach(() => fetchMock.mockRestore());

  it('résume le mois de chaque organisation : ventes, achats et stock', async () => {
    await service.sendMonthly('2026-11');

    expect(create).toHaveBeenCalledWith('MONTHLY_REPORT', {
      eventId: reportEventId(ACTIVE, '2026-11'),
      organizationId: ACTIVE,
      month: '2026-11',
      saleCount: 3,
      revenue: '245.00',
      margin: '80.00',
      purchaseCount: 2,
      purchaseTotal: '300.00',
      stockCount: 45,
      stockValue: '1234.00',
    });
  });

  it('compte les achats et les ventes du premier au dernier jour du mois', async () => {
    await service.sendMonthly('2028-02');

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContainEqual(
      expect.stringContaining(
        '/purchases/summary?from=2028-02-01&to=2028-02-29',
      ),
    );
    expect(urls).toContainEqual(
      expect.stringContaining('/sales/summary?from=2028-02-01&to=2028-02-29'),
    );
  });

  it("n'envoie rien à une organisation sans achat, vente ni stock", async () => {
    await service.sendMonthly('2026-11');

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('donne un seul eventId par organisation et par mois : pas de deuxième résumé', () => {
    expect(reportEventId(ACTIVE, '2026-11')).toBe(
      reportEventId(ACTIVE, '2026-11'),
    );
    expect(reportEventId(ACTIVE, '2026-11')).not.toBe(
      reportEventId(ACTIVE, '2026-12'),
    );
    expect(reportEventId(ACTIVE, '2026-11')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
});

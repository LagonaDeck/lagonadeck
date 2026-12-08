import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { InventoryItem } from '../models/inventory-item';
import { Product } from '../models/product';
import { SaleDraftLine, SalesSummary } from '../models/sale';
import { OrganizationService } from './organization.service';
import { SaleService } from './sale.service';

const product: Product = {
  id: 'pr1',
  source: 'TCGDEX',
  productType: 'SINGLE',
  tcgdexId: null,
  name: 'Pingoléon',
  englishName: null,
  setCode: 'SV',
  setName: null,
  cardNumber: '27',
  rarity: null,
  imageUrl: null,
  hasReverse: true,
  moves: [],
  cardmarket: null,
  cardmarketLinkedByUser: false,
  price: '2.00',
  priceUpdatedAt: null,
};

const item = (values: Partial<InventoryItem>): InventoryItem => ({
  id: 'i1',
  condition: 'NEAR_MINT',
  language: 'FRENCH',
  gradingCompany: null,
  grade: null,
  reverse: false,
  price: '2.00',
  product,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...values,
});

const line = (values: Partial<SaleDraftLine>): SaleDraftLine => ({
  item: item({}),
  unitPrice: null,
  ...values,
});

describe('SaleService', () => {
  let service: SaleService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SaleService);
    http = TestBed.inject(HttpTestingController);
  });

  it('additionne le prix du stock des exemplaires, ceux sans prix à zéro', () => {
    const lines = [
      line({ item: item({ price: '2.00' }) }),
      line({ item: item({ id: 'i2', price: '5.50' }) }),
      line({ item: item({ id: 'i3', gradingCompany: 'PSA', price: null }) }),
    ];

    expect(service.marketValue(lines)).toBe(7.5);
  });

  describe('tableau de bord', () => {
    const summary = (cost: string, margin: string): SalesSummary => ({
      saleCount: 1,
      itemCount: 1,
      revenue: '0',
      cost,
      margin,
      uncostedItemCount: 0,
    });
    const month = (name: string, revenue: string, margin: string) => ({
      month: name,
      revenue,
      margin,
    });
    const now = Date.parse('2026-12-08T12:00:00.000Z');

    it('limite les ventes à la période, s’il y en a une', () => {
      TestBed.inject(OrganizationService).list.set([
        { id: 'o1', name: 'Test', plan: 'DISCOVERY', groups: [] },
      ]);
      const from = signal<string | undefined>('2026-11-06');
      TestBed.runInInjectionContext(() => {
        service.summary(from);
        service.monthly(from);
        service.soldItems('best', 5, from);
      });
      const base = '/api/organizations/o1/sales';

      TestBed.tick();
      http.expectOne(`${base}/summary?from=2026-11-06`);
      http.expectOne(`${base}/monthly?from=2026-11-06`);
      http.expectOne(`${base}/items?sort=best&take=5&from=2026-11-06`);

      from.set(undefined);
      TestBed.tick();
      http.expectOne(`${base}/summary`);
      http.expectOne(`${base}/monthly`);
      http.expectOne(`${base}/items?sort=best&take=5`);
    });

    it('rapporte le bénéfice à l’argent encaissé (marge) et au coût d’achat (ROI)', () => {
      expect(service.marginRate(summary('80', '20'))).toBe(0.2);
      expect(service.roi(summary('80', '20'))).toBe(0.25);
      expect(service.roi(summary('80', '-20'))).toBe(-0.25);
    });

    it('n’a ni marge ni ROI sans vente au coût connu', () => {
      expect(service.marginRate(summary('0', '0'))).toBeNull();
      expect(service.roi(summary('0', '0'))).toBeNull();
    });

    it('met à zéro les mois sans vente, du début de la période au mois en cours', () => {
      expect(
        service.withEmptyMonths(
          [month('2026-11', '54.00', '-11.00')],
          '2026-10-09',
          now,
        ),
      ).toEqual([
        month('2026-10', '0', '0'),
        month('2026-11', '54.00', '-11.00'),
        month('2026-12', '0', '0'),
      ]);
    });

    it('commence à la première vente « Depuis le début », en passant l’année', () => {
      const months = service.withEmptyMonths(
        [month('2025-11', '10.00', '2.00')],
        undefined,
        now,
      );

      expect(months).toHaveLength(14);
      expect(months[2].month).toBe('2026-01');
    });

    it('va jusqu’à une vente datée d’un mois futur', () => {
      expect(
        service
          .withEmptyMonths([month('2027-01', '10.00', '2.00')], undefined, now)
          .map((sales) => sales.month),
      ).toEqual(['2027-01']);
    });

    it('ne montre aucun mois sans vente sur la période', () => {
      expect(service.withEmptyMonths([], '2026-10-09', now)).toEqual([]);
    });
  });

  describe('create', () => {
    it('envoie les montants en nombres, sans les champs laissés vides', () => {
      TestBed.inject(OrganizationService).list.set([
        { id: 'o1', name: 'Test', plan: 'DISCOVERY', groups: [] },
      ]);

      service
        .create(
          {
            buyer: 'Cardmarket',
            soldAt: '2026-11-20',
            price: '12',
            fees: '',
            notes: '',
          },
          [line({}), line({ item: item({ id: 'i2' }), unitPrice: 4.5 })],
        )
        .subscribe();

      const request = http.expectOne('/api/organizations/o1/sales');
      expect(request.request.body).toEqual({
        buyer: 'Cardmarket',
        soldAt: '2026-11-20',
        price: 12,
        fees: 0,
        lines: [
          { inventoryItemId: 'i1' },
          { inventoryItemId: 'i2', unitPrice: 4.5 },
        ],
      });
    });

    it('échoue sans organisation courante, sans appeler l’API', () => {
      let error: Error | undefined;

      service
        .create({}, [line({})])
        .subscribe({ error: (e: Error) => (error = e) });

      expect(error?.message).toBe('Aucune organisation sélectionnée.');
      http.verify();
    });
  });
});

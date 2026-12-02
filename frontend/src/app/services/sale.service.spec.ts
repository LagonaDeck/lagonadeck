import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { InventoryItem } from '../models/inventory-item';
import { Product } from '../models/product';
import { SaleDraftLine } from '../models/sale';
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

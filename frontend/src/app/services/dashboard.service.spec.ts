import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WIDGETS } from '../models/dashboard-widget';
import { DashboardService } from './dashboard.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-06T12:00:00.000Z');
const daysAgo = (days: number) => new Date(now - days * DAY_MS).toISOString();

describe('DashboardService', () => {
  let service: DashboardService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DashboardService);
    http = TestBed.inject(HttpTestingController);
  });

  describe('mergePreferences', () => {
    const otherIds = WIDGETS.slice(2).map(({ id }) => id);

    it('garde l’ordre et la visibilité enregistrés', () => {
      const merged = service.mergePreferences([
        { id: 'stockCount', visible: false },
        { id: 'stockValue', visible: true },
      ]);

      expect(merged.slice(0, 2)).toEqual([
        { id: 'stockCount', visible: false },
        { id: 'stockValue', visible: true },
      ]);
    });

    it('ajoute à la fin, visibles, les widgets jamais enregistrés', () => {
      const merged = service.mergePreferences([
        { id: 'stockCount', visible: false },
      ]);

      expect(merged.map(({ id }) => id)).toEqual([
        'stockCount',
        'stockValue',
        ...otherIds,
      ]);
      expect(merged.slice(1).every(({ visible }) => visible)).toBe(true);
    });

    it('ignore un widget inconnu et ne garde que la première occurrence d’un doublon', () => {
      const merged = service.mergePreferences([
        { id: 'removedWidget', visible: true },
        { id: 'stockValue', visible: false },
        { id: 'stockValue', visible: true },
      ]);

      expect(merged).toHaveLength(WIDGETS.length);
      expect(merged[0]).toEqual({ id: 'stockValue', visible: false });
    });
  });

  it('charge les widgets du compte, complétés des nouveaux', async () => {
    const preferences = TestBed.runInInjectionContext(() =>
      service.preferences(),
    );
    expect(preferences.value()).toEqual(service.defaultPreferences());

    TestBed.tick();
    http
      .expectOne('/api/auth/me/dashboard-widgets')
      .flush({ widgets: [{ id: 'dormantStock', visible: false }] });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(preferences.value()[0]).toEqual({
      id: 'dormantStock',
      visible: false,
    });
    expect(preferences.value()).toHaveLength(WIDGETS.length);
  });

  it('enregistre les widgets sur le compte', () => {
    const widgets = [{ id: 'stockValue', visible: false }];

    service.savePreferences(widgets).subscribe();

    const request = http.expectOne('/api/auth/me/dashboard-widgets');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ widgets });
  });

  describe('stock dormant', () => {
    it('compte les exemplaires au stock depuis plus de 90 jours', () => {
      expect(service.isDormant(daysAgo(91), now)).toBe(true);
    });

    it('ne compte pas un exemplaire entré il y a exactement 90 jours', () => {
      expect(service.isDormant(daysAgo(90), now)).toBe(false);
    });
  });

  describe('période', () => {
    it('commence à minuit UTC, le format des dates d’achat', () => {
      expect(service.periodStart(30, now)).toBe('2026-11-06');
    });

    it('n’a pas de début pour « Depuis le début »', () => {
      expect(service.periodStart(0, now)).toBeUndefined();
      expect(service.enteredInPeriod(daysAgo(1000), undefined)).toBe(true);
    });

    it('compte une entrée au stock le jour même du début', () => {
      expect(
        service.enteredInPeriod('2026-11-06T00:30:00.000Z', '2026-11-06'),
      ).toBe(true);
      expect(
        service.enteredInPeriod('2026-11-05T23:59:00.000Z', '2026-11-06'),
      ).toBe(false);
    });
  });
});

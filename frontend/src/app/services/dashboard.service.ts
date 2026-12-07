import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  DORMANT_DAYS,
  WIDGETS,
  WidgetPreference,
} from '../models/dashboard-widget';

const PREFERENCES_URL = '/api/auth/me/dashboard-widgets';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Tableau de bord : widgets choisis par l'utilisateur, enregistrés sur son
 * compte pour le suivre d'un appareil à l'autre, et règles des widgets.
 */
@Injectable({ providedIn: 'root' })
export class DashboardService {
  private readonly http = inject(HttpClient);

  defaultPreferences(): WidgetPreference[] {
    return WIDGETS.map(({ id }) => ({ id, visible: true }));
  }

  // Modifiable avec `set()` : l'écran suit le choix sans attendre l'API.
  preferences() {
    return httpResource(() => PREFERENCES_URL, {
      parse: (body) =>
        this.mergePreferences(
          (body as { widgets: WidgetPreference[] }).widgets,
        ),
      defaultValue: this.defaultPreferences(),
    });
  }

  savePreferences(widgets: WidgetPreference[]): Observable<void> {
    return this.http.put<void>(PREFERENCES_URL, { widgets });
  }

  // Les ids enregistrés peuvent dater d'une autre version du frontend : un
  // widget retiré est ignoré, un widget ajouté arrive à la fin de la liste.
  mergePreferences(stored: WidgetPreference[]): WidgetPreference[] {
    const known = stored.filter(
      ({ id }, index) =>
        WIDGETS.some((widget) => widget.id === id) &&
        stored.findIndex((preference) => preference.id === id) === index,
    );
    return [
      ...known,
      ...this.defaultPreferences().filter(
        ({ id }) => !known.some((kept) => kept.id === id),
      ),
    ];
  }

  // À minuit UTC : le format des dates d'achat de l'API.
  periodStart(days: number, now = Date.now()): string | undefined {
    return days
      ? new Date(now - days * DAY_MS).toISOString().slice(0, 10)
      : undefined;
  }

  enteredInPeriod(createdAt: string, start: string | undefined): boolean {
    return !start || createdAt >= start;
  }

  daysInStock(createdAt: string, now = Date.now()): number {
    return Math.floor((now - new Date(createdAt).getTime()) / DAY_MS);
  }

  isDormant(createdAt: string, now = Date.now()): boolean {
    return this.daysInStock(createdAt, now) > DORMANT_DAYS;
  }
}

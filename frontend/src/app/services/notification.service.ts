import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Notifications } from '../models/notification';

/**
 * Notifications des organisations de l'utilisateur. La ressource s'appelle à la
 * construction du component, qui la détruit avec lui.
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);

  list() {
    return httpResource<Notifications>(() => '/api/notifications');
  }

  markAllRead() {
    return this.http.post<void>('/api/notifications/read', {});
  }
}

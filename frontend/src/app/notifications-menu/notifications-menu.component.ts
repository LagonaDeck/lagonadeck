import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LucideBell } from '@lucide/angular';
import { ReceivedInvitation } from '../models/invitation';
import {
  AppNotification,
  NOTIFICATION_TITLES,
  notificationText,
} from '../models/notification';
import { InvitationService } from '../services/invitation.service';
import { NotificationService } from '../services/notification.service';
import { OrganizationService } from '../services/organization.service';
import { formatTimestamp } from '../utils/format.util';
import { errorMessage } from '../utils/form.util';

// Les alertes arrivent sans action de l'utilisateur.
const REFRESH_MS = 60_000;

// Invitations et alertes sont rares : une cloche dans la barre du haut les
// signale sans occuper une entrée du menu.
@Component({
  selector: 'app-notifications-menu',
  imports: [LucideBell],
  templateUrl: './notifications-menu.component.html',
  styleUrl: './notifications-menu.component.css',
})
export class NotificationsMenuComponent {
  private readonly router = inject(Router);
  private readonly organizations = inject(OrganizationService);
  private readonly invitationService = inject(InvitationService);
  private readonly notificationService = inject(NotificationService);
  readonly error = signal('');
  readonly title = (notification: AppNotification) =>
    NOTIFICATION_TITLES[notification.type];
  readonly text = notificationText;
  readonly date = formatTimestamp;

  readonly invitations = this.invitationService.received();
  readonly notifications = this.notificationService.list();
  readonly invitationList = computed(() =>
    this.invitations.hasValue() ? this.invitations.value() : [],
  );
  readonly notificationList = computed(() =>
    this.notifications.hasValue()
      ? this.notifications.value().notifications
      : [],
  );
  readonly count = computed(
    () =>
      this.invitationList().length +
      (this.notifications.hasValue() ? this.notifications.value().unread : 0),
  );
  readonly label = computed(() => {
    const count = this.count();
    return count
      ? `Notifications (${count} nouvelle${count > 1 ? 's' : ''})`
      : 'Notifications';
  });

  constructor() {
    const timer = setInterval(() => this.notifications.reload(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // Ouvrir la cloche lit tout ; les notifications restent marquées jusqu'à sa
  // fermeture.
  toggled(menu: HTMLDetailsElement): void {
    if (!menu.open) {
      this.notifications.reload();
      return;
    }
    this.invitations.reload();
    if (this.notifications.hasValue() && this.notifications.value().unread) {
      this.notificationService.markAllRead().subscribe();
    }
  }

  organizationName({ organizationId }: AppNotification): string {
    return (
      this.organizations.list().find(({ id }) => id === organizationId)?.name ??
      ''
    );
  }

  // Le stock inactif se lit dans le widget « Stock dormant » du tableau de bord.
  open({ organizationId }: AppNotification, menu: HTMLDetailsElement): void {
    menu.open = false;
    this.organizations.select(organizationId);
    void this.router.navigate(['/app']);
  }

  accept({ organizationId }: ReceivedInvitation): void {
    this.error.set('');
    this.organizations.acceptInvitation(organizationId).subscribe({
      next: () => this.invitations.reload(),
      error: (error: HttpErrorResponse) => this.error.set(errorMessage(error)),
    });
  }

  decline({ organizationId }: ReceivedInvitation): void {
    this.error.set('');
    this.invitationService.decline(organizationId).subscribe({
      next: () => this.invitations.reload(),
      error: (error: HttpErrorResponse) => this.error.set(errorMessage(error)),
    });
  }
}

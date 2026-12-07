import { Injectable, Logger } from '@nestjs/common';
import { ClientRMQ } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';

// Avec le détail de la notification (`data`), vérifié par mail-service.
export type NotificationMail = {
  template: 'stock-dormant' | 'price-rising' | 'monthly-report';
  to: string;
  username: string;
  organizationName: string;
} & Record<string, unknown>;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly client = new ClientRMQ({
    urls: [process.env.RABBITMQ_URL ?? ''],
    queue: 'mail-service',
    queueOptions: { durable: true },
    persistent: true,
  });

  // Sans attendre l'envoi : la notification reste dans la cloche même si
  // l'e-mail n'est pas parti.
  send(mail: NotificationMail): void {
    this.client.emit('mail.send', { eventId: randomUUID(), mail }).subscribe({
      error: (error) =>
        this.logger.error(`Échec de l'envoi de ${mail.template} : ${error}`),
    });
  }
}

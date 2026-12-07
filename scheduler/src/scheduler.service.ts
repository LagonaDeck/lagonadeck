import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ClientRMQ } from '@nestjs/microservices';
import { Cron, CronExpression } from '@nestjs/schedule';

// Seul à publier les tâches planifiées : RabbitMQ donne chacune à une seule
// instance du service qui la traite, quel que soit son nombre d'instances.
@Injectable()
export class SchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulerService.name);
  private readonly inventory = new ClientRMQ({
    urls: [process.env.RABBITMQ_URL ?? ''],
    queue: 'inventory-service',
    queueOptions: { durable: true },
    persistent: true,
  });
  private readonly notification = new ClientRMQ({
    urls: [process.env.RABBITMQ_URL ?? ''],
    queue: 'notification-service',
    queueOptions: { durable: true },
    persistent: true,
  });

  // Aussi au démarrage : une base vide reçoit le catalogue sans attendre
  // l'heure suivante.
  onApplicationBootstrap(): void {
    this.syncCatalog();
    this.checkAlerts();
    this.reportLastMonth();
  }

  @Cron(CronExpression.EVERY_HOUR)
  syncCatalog(): void {
    this.publish(this.inventory, 'catalog.sync');
  }

  // Le matin, heure de Paris : les alertes arrivent avant la journée de vente.
  @Cron('0 8 * * *', { timeZone: 'Europe/Paris' })
  checkAlerts(): void {
    this.publish(this.inventory, 'alerts.check');
  }

  // Le 1er à 8 h, heure de Paris. Republié sans risque à chaque démarrage :
  // notification-service n'envoie qu'un résumé par mois et par organisation.
  @Cron('0 8 1 * *', { timeZone: 'Europe/Paris' })
  reportLastMonth(): void {
    const now = new Date();
    const lastMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1),
    );
    this.publish(this.notification, 'report.monthly', {
      month: lastMonth.toISOString().slice(0, 7),
    });
  }

  private publish(client: ClientRMQ, pattern: string, data = {}): void {
    client.emit(pattern, data).subscribe({
      complete: () => this.logger.log(`${pattern} publié`),
      error: (error) =>
        this.logger.error(`Échec de la publication de ${pattern} : ${error}`),
    });
  }
}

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

  // Aussi au démarrage : une base vide reçoit le catalogue sans attendre
  // l'heure suivante.
  onApplicationBootstrap(): void {
    this.syncCatalog();
    this.checkAlerts();
  }

  @Cron(CronExpression.EVERY_HOUR)
  syncCatalog(): void {
    this.publish('catalog.sync');
  }

  // Le matin, heure de Paris : les alertes arrivent avant la journée de vente.
  @Cron('0 8 * * *', { timeZone: 'Europe/Paris' })
  checkAlerts(): void {
    this.publish('alerts.check');
  }

  private publish(pattern: string): void {
    this.inventory.emit(pattern, {}).subscribe({
      complete: () => this.logger.log(`${pattern} publié`),
      error: (error) =>
        this.logger.error(`Échec de la publication de ${pattern} : ${error}`),
    });
  }
}

import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, RmqContext } from '@nestjs/microservices';
import type { Channel, Message } from 'amqplib';
import { CatalogSyncService } from './catalog-sync.service';

// Publié par le scheduler : RabbitMQ le donne à une seule instance, même
// quand inventory en a plusieurs.
@Controller()
export class CatalogSyncController {
  private readonly logger = new Logger(CatalogSyncController.name);

  constructor(private readonly catalogSync: CatalogSyncService) {}

  // Ack après la synchro : si l'instance s'arrête avant, RabbitMQ redonne
  // l'événement à une autre. syncAll ne lève pas, chaque fichier logge son échec.
  @EventPattern('catalog.sync')
  async sync(@Ctx() context: RmqContext): Promise<void> {
    this.logger.log('Synchronisation du catalogue demandée');
    await this.catalogSync.syncAll();
    const channel = context.getChannelRef() as Channel;
    channel.ack(context.getMessage() as Message);
  }
}

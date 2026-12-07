import { Controller } from '@nestjs/common';
import { Ctx, EventPattern, RmqContext } from '@nestjs/microservices';
import type { Channel, Message } from 'amqplib';
import { AlertService } from './alert.service';

// Publié chaque jour par le scheduler, reçu par une seule instance.
@Controller()
export class AlertController {
  constructor(private readonly alertService: AlertService) {}

  // Sans ack en cas d'échec : RabbitMQ redonne l'événement quand la connexion
  // de l'instance se ferme, et un exemplaire déjà signalé ne l'est plus.
  @EventPattern('alerts.check')
  async check(@Ctx() context: RmqContext): Promise<void> {
    await this.alertService.checkDormantStock();
    const channel = context.getChannelRef() as Channel;
    channel.ack(context.getMessage() as Message);
  }
}

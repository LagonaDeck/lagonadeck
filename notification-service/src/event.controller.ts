import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import type { Channel, Message } from 'amqplib';
import { NotificationType } from './generated/prisma/enums';
import {
  NotificationService,
  type OrganizationEvent,
} from './notification.service';
import { ReportService } from './report.service';

const RETRY_DELAY_MS = 5000;

// Événements publiés par les autres services, chacun devient une notification.
@Controller()
export class EventController {
  private readonly logger = new Logger(EventController.name);

  constructor(
    private readonly notificationService: NotificationService,
    private readonly reportService: ReportService,
  ) {}

  @EventPattern('stock.dormant')
  stockDormant(
    @Payload() event: OrganizationEvent,
    @Ctx() context: RmqContext,
  ): Promise<void> {
    return this.save(NotificationType.STOCK_DORMANT, event, context);
  }

  @EventPattern('price.rising')
  priceRising(
    @Payload() event: OrganizationEvent,
    @Ctx() context: RmqContext,
  ): Promise<void> {
    return this.save(NotificationType.PRICE_RISING, event, context);
  }

  // Publié par le scheduler : `month` (AAAA-MM) est le mois qui vient de finir.
  @EventPattern('report.monthly')
  monthlyReport(
    @Payload() { month }: { month: string },
    @Ctx() context: RmqContext,
  ): Promise<void> {
    return this.process(
      `report.monthly ${month}`,
      () => this.reportService.sendMonthly(month),
      context,
    );
  }

  private save(
    type: NotificationType,
    event: OrganizationEvent,
    context: RmqContext,
  ): Promise<void> {
    return this.process(
      type,
      () => this.notificationService.create(type, event),
      context,
    );
  }

  private async process(
    label: string,
    handle: () => Promise<void>,
    context: RmqContext,
  ): Promise<void> {
    const channel = context.getChannelRef() as Channel;
    const message = context.getMessage() as Message;
    try {
      await handle();
      channel.ack(message);
    } catch (error) {
      // Base ou service indisponible : l'événement revient plus tard au lieu
      // d'être perdu.
      this.logger.error(
        `${label} non traité, remis en file dans 5 s : ${String(error)}`,
      );
      setTimeout(() => channel.nack(message, false, true), RETRY_DELAY_MS);
    }
  }
}

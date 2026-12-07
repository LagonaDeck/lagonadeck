import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PrismaPg } from '@prisma/adapter-pg';
import { EventController } from './event.controller';
import { PrismaClient } from './generated/prisma/client';
import { IdentityService } from './identity.service';
import { InternalGuard } from './internal.guard';
import { MailService } from './mail.service';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { ReportService } from './report.service';

// Pas de replica : une notification tout juste lue ne doit pas réapparaître
// non lue.
@Module({
  controllers: [NotificationController, EventController],
  providers: [
    IdentityService,
    MailService,
    NotificationService,
    ReportService,
    {
      provide: PrismaClient,
      // Sans délai, une connexion ouverte pendant un redémarrage de la base
      // attend environ 2 minutes que le noyau abandonne.
      useFactory: () =>
        new PrismaClient({
          adapter: new PrismaPg({
            connectionString: process.env.DATABASE_URL,
            connectionTimeoutMillis: 5000,
          }),
        }),
    },
  ],
})
class AppModule {}

async function bootstrap() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  if (!process.env.INTERNAL_TOKEN) throw new Error('INTERNAL_TOKEN is not set');
  if (!process.env.IDENTITY_SERVICE_URL) {
    throw new Error('IDENTITY_SERVICE_URL is not set');
  }
  if (!process.env.INVENTORY_SERVICE_URL) {
    throw new Error('INVENTORY_SERVICE_URL is not set');
  }
  if (!process.env.PURCHASE_SERVICE_URL) {
    throw new Error('PURCHASE_SERVICE_URL is not set');
  }
  if (!process.env.SALES_SERVICE_URL) {
    throw new Error('SALES_SERVICE_URL is not set');
  }
  if (!process.env.RABBITMQ_URL) throw new Error('RABBITMQ_URL is not set');

  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.useGlobalGuards(new InternalGuard());
  const docs = new DocumentBuilder()
    .setTitle('Notification Service')
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'x-internal-token' },
      'internal',
    )
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-user-id' }, 'user')
    .addSecurityRequirements('internal')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, docs));
  await app.listen(process.env.PORT ?? 3005);
  // Après l'API : sans broker, les notifications restent lisibles, et la
  // connexion est retentée jusqu'à ce que RabbitMQ réponde.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL],
      queue: 'notification-service',
      queueOptions: { durable: true },
      noAck: false,
    },
  });
  await app.startAllMicroservices();
}

void bootstrap();

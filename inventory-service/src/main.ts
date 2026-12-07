import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PrismaPg } from '@prisma/adapter-pg';
import { AlertController } from './alert.controller';
import { AlertService } from './alert.service';
import { CatalogSyncController } from './catalog-sync.controller';
import { CatalogSyncService } from './catalog-sync.service';
import { PrismaClient } from './generated/prisma/client';
import { InternalController } from './internal.controller';
import { InternalGuard } from './internal.guard';
import { IdentityService } from './identity.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { ProductController } from './product.controller';
import { ProductService } from './product.service';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';
import { READ_REPLICA } from './read-replica';

// Sans délai, une connexion ouverte pendant un redémarrage de la base attend
// environ 2 minutes que le noyau abandonne.
const prismaClient = (connectionString?: string) =>
  new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }),
  });

@Module({
  controllers: [
    ReportController,
    ProductController,
    InventoryController,
    CatalogSyncController,
    AlertController,
    InternalController,
  ],
  providers: [
    IdentityService,
    ProductService,
    InventoryService,
    ReportService,
    CatalogSyncService,
    AlertService,
    {
      provide: PrismaClient,
      useFactory: () => prismaClient(process.env.DATABASE_URL),
    },
    {
      provide: READ_REPLICA,
      useFactory: () =>
        prismaClient(
          process.env.DATABASE_REPLICA_URL ?? process.env.DATABASE_URL,
        ),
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
  if (!process.env.RABBITMQ_URL) throw new Error('RABBITMQ_URL is not set');

  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.useGlobalGuards(new InternalGuard());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  const docs = new DocumentBuilder()
    .setTitle('Inventory Service')
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'x-internal-token' },
      'internal',
    )
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-user-id' }, 'user')
    .addSecurityRequirements('internal')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, docs));
  await app.listen(process.env.PORT ?? 3002);
  // Après l'API : sans broker, inventory répond quand même, et la connexion
  // est retentée jusqu'à ce que RabbitMQ réponde.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL],
      queue: 'inventory-service',
      queueOptions: { durable: true },
      noAck: false,
    },
  });
  await app.startAllMicroservices();
}

void bootstrap();

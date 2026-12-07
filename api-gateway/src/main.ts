import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IncomingMessage, ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { AuthController } from './auth.controller';
import { NotificationController } from './notification.controller';
import { OrganizationController } from './organization.controller';
import { ProductController } from './product.controller';

@Module({
  controllers: [
    AuthController,
    OrganizationController,
    ProductController,
    NotificationController,
  ],
})
class AppModule {}

async function bootstrap() {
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
  if (!process.env.NOTIFICATION_SERVICE_URL) {
    throw new Error('NOTIFICATION_SERVICE_URL is not set');
  }
  if (!process.env.INTERNAL_TOKEN) throw new Error('INTERNAL_TOKEN is not set');

  const app = await NestFactory.create(AppModule);
  // Montre quelle task a répondu : le load balancing de Swarm se voit avec
  // curl et dans les logs de chaque conteneur.
  const logger = new Logger('HTTP');
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('x-served-by', hostname());
    res.on('finish', () =>
      logger.log(`${req.method} ${req.url} ${res.statusCode}`),
    );
    next();
  });
  app.setGlobalPrefix('api');
  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();

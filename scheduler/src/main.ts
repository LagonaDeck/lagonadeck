import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [SchedulerService],
})
class AppModule {}

async function bootstrap() {
  if (!process.env.RABBITMQ_URL) throw new Error('RABBITMQ_URL is not set');
  // Sans API HTTP : il ne fait que publier des événements à heure fixe.
  await NestFactory.createApplicationContext(AppModule);
}

void bootstrap();

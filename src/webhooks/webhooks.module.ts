import { Global, Module } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';
import { WebhookDispatcherService } from './webhook-dispatcher.service';
import { WebhookDeliveryWorker } from './webhook-delivery.worker';
import { WebhooksController } from './webhooks.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [
    WebhooksService,
    WebhookDispatcherService,
    WebhookDeliveryWorker,
  ],
  controllers: [WebhooksController],
  exports: [WebhooksService, WebhookDispatcherService],
})
export class WebhooksModule {}

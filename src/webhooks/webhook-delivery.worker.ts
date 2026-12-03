import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createHmac } from 'crypto';
import { Job, Worker } from 'bullmq';
import IORedis from 'ioredis';
import {
  WEBHOOK_QUEUE_NAME,
  WebhookDeliveryJob,
} from './webhook-delivery.types';

/**
 * BullMQ worker that POSTs signed webhook payloads.
 * Only starts when REDIS_URL is configured.
 */
@Injectable()
export class WebhookDeliveryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDeliveryWorker.name);
  private worker: Worker<WebhookDeliveryJob> | null = null;
  private connection: IORedis | null = null;

  onModuleInit(): void {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) {
      this.logger.log(
        'REDIS_URL not set – webhook worker disabled (inline delivery only)',
      );
      return;
    }

    this.connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });

    this.worker = new Worker<WebhookDeliveryJob>(
      WEBHOOK_QUEUE_NAME,
      async (job) => this.process(job),
      {
        connection: this.connection,
        concurrency: 5,
      },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.warn(
        `Webhook job failed attempt=${job?.attemptsMade} delivery=${job?.data.deliveryId}: ${err.message}`,
      );
    });

    this.worker.on('completed', (job) => {
      this.logger.debug(
        `Webhook delivered delivery=${job.data.deliveryId} url=${job.data.url}`,
      );
    });

    this.logger.log('Webhook delivery worker started');
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.connection?.quit();
  }

  private async process(job: Job<WebhookDeliveryJob>): Promise<void> {
    const { url, secret, body, deliveryId } = job.data;
    const signature = createHmac('sha256', secret).update(body).digest('hex');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'ManagementApp-Webhooks/1.0',
          'X-Webhook-Signature': `sha256=${signature}`,
          'X-Webhook-Delivery': deliveryId,
          'X-Webhook-Attempt': String(job.attemptsMade + 1),
        },
        body,
        signal: controller.signal,
      });

      // 2xx = success; 410 = permanent removal, don't retry
      if (res.status === 410) {
        this.logger.warn(
          `Webhook endpoint gone (410) – not retrying delivery=${deliveryId}`,
        );
        return;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}

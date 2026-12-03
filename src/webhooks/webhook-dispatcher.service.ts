import { createHmac, randomUUID } from 'crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaService } from '../prisma/prisma.service';
import {
  WEBHOOK_QUEUE_NAME,
  WebhookDeliveryJob,
} from './webhook-delivery.types';

export type WebhookPayload = {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  projectId: string;
  actorId: string | null;
  metadata: unknown;
  createdAt: string;
};

/**
 * Resolves matching endpoints and either:
 *  - enqueues durable BullMQ jobs (when REDIS_URL is set), or
 *  - POSTs inline fire-and-forget (local / no Redis).
 */
@Injectable()
export class WebhookDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDispatcherService.name);
  private queue: Queue<WebhookDeliveryJob> | null = null;
  private connection: IORedis | null = null;

  constructor(private prisma: PrismaService) {}

  onModuleInit(): void {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) {
      this.logger.log(
        'REDIS_URL not set – webhooks use inline delivery (no retries)',
      );
      return;
    }

    this.connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });

    this.queue = new Queue<WebhookDeliveryJob>(WEBHOOK_QUEUE_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });

    this.logger.log('Webhook delivery queue connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    await this.connection?.quit();
  }

  dispatch(event: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    projectId: string;
    actorId?: string | null;
    metadata?: unknown;
  }): void {
    void this.enqueueOrDeliver(event).catch((err: Error) => {
      this.logger.warn(`Webhook dispatch failed: ${err.message}`, {
        projectId: event.projectId,
        action: event.action,
      });
    });
  }

  private async enqueueOrDeliver(event: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    projectId: string;
    actorId?: string | null;
    metadata?: unknown;
  }): Promise<void> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: {
        projectId: event.projectId,
        enabled: true,
      },
    });

    if (endpoints.length === 0) return;

    const matched = endpoints.filter(
      (ep) => ep.events.length === 0 || ep.events.includes(event.action),
    );
    if (matched.length === 0) return;

    const payload: WebhookPayload = {
      id: randomUUID(),
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId ?? null,
      projectId: event.projectId,
      actorId: event.actorId ?? null,
      metadata: event.metadata ?? null,
      createdAt: new Date().toISOString(),
    };

    const body = JSON.stringify(payload);

    if (this.queue) {
      await Promise.all(
        matched.map((ep) =>
          this.queue!.add(
            'deliver',
            {
              url: ep.url,
              secret: ep.secret,
              body,
              deliveryId: payload.id,
              projectId: event.projectId,
              action: event.action,
            },
            {
              // Distinct job id per endpoint so parallel endpoints don't collide
              jobId: `${payload.id}:${ep.id}`,
            },
          ),
        ),
      );
      return;
    }

    // Inline fallback (no Redis)
    await Promise.allSettled(
      matched.map((ep) => this.postInline(ep.url, ep.secret, body, payload.id)),
    );
  }

  private async postInline(
    url: string,
    secret: string,
    body: string,
    deliveryId: string,
  ): Promise<void> {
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
        },
        body,
        signal: controller.signal,
      });

      if (!res.ok) {
        this.logger.warn(
          `Webhook delivery non-2xx: ${res.status} ${url} delivery=${deliveryId}`,
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}

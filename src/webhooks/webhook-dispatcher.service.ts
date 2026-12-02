import { createHmac, randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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
 * Delivers signed webhook POSTs. Failures are logged and never thrown to callers.
 * No retry queue yet – add BullMQ later for durable delivery.
 */
@Injectable()
export class WebhookDispatcherService {
  private readonly logger = new Logger(WebhookDispatcherService.name);

  constructor(private prisma: PrismaService) {}

  dispatch(event: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    projectId: string;
    actorId?: string | null;
    metadata?: unknown;
  }): void {
    void this.deliver(event).catch((err: Error) => {
      this.logger.warn(`Webhook dispatch failed: ${err.message}`, {
        projectId: event.projectId,
        action: event.action,
      });
    });
  }

  private async deliver(event: {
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

    await Promise.allSettled(
      endpoints
        .filter(
          (ep) =>
            ep.events.length === 0 || ep.events.includes(event.action),
        )
        .map((ep) => this.post(ep.url, ep.secret, body, payload.id)),
    );
  }

  private async post(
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

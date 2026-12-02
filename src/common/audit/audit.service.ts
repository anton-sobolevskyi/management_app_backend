import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { WebhookDispatcherService } from '../../webhooks/webhook-dispatcher.service';

export type AuditLogInput = {
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  projectId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
  userAgent?: string | null;
};

/**
 * Fire-and-forget audit logger.
 *
 * Logging must never break the main request path. Errors are swallowed and
 * reported only via the application logger.
 *
 * When a projectId is present, matching webhook endpoints are notified.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly webhooks?: WebhookDispatcherService,
  ) {}

  /**
   * Persist an audit event. Safe to call without awaiting in request handlers.
   */
  log(input: AuditLogInput): void {
    void this.prisma.auditEvent
      .create({
        data: {
          actorId: input.actorId ?? null,
          action: input.action,
          resourceType: input.resourceType,
          resourceId: input.resourceId ?? null,
          projectId: input.projectId ?? null,
          metadata: input.metadata ?? undefined,
          ip: input.ip ?? null,
          userAgent: input.userAgent ?? null,
        },
      })
      .then(() => {
        if (input.projectId && this.webhooks) {
          this.webhooks.dispatch({
            action: input.action,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            projectId: input.projectId,
            actorId: input.actorId,
            metadata: input.metadata,
          });
        }
      })
      .catch((err: Error) => {
        this.logger.warn(`Failed to write audit event: ${err.message}`, {
          action: input.action,
          resourceType: input.resourceType,
        });
      });
  }

  /** Convenience: await the write (useful in tests or critical paths). */
  async logAsync(input: AuditLogInput): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorId: input.actorId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        projectId: input.projectId ?? null,
        metadata: input.metadata ?? undefined,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    });

    if (input.projectId && this.webhooks) {
      this.webhooks.dispatch({
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        projectId: input.projectId,
        actorId: input.actorId,
        metadata: input.metadata,
      });
    }
  }
}

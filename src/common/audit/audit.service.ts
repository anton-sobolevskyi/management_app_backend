import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';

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
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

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
  }
}

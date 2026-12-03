import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { TaskStatus } from '../generated/prisma/enums';

const HOUR_MS = 60 * 60 * 1000;
/** Don't re-remind the same task within this window (covers ~daily cadence). */
const REMINDER_COOLDOWN_MS = 20 * HOUR_MS;

function startOfUtcDay(d = new Date()): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

function addUtcDays(start: Date, days: number): Date {
  return new Date(start.getTime() + days * 86_400_000);
}

/**
 * Periodic reminders for assignees of open tasks that are due today or overdue.
 * Idempotent across instances via a cooldown check on existing notifications.
 */
@Injectable()
export class DueDateReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DueDateReminderService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private config: AppConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.backgroundJobsEnabled) return;

    // First run a few minutes after boot so startup is not delayed.
    const first = setTimeout(() => void this.run(), 3 * 60_000);
    first.unref();
    this.timer = setInterval(() => void this.run(), HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Exposed for tests / manual trigger. */
  async run(now = new Date()): Promise<{ reminded: number }> {
    try {
      const reminded = await this.remind(now);
      if (reminded > 0) {
        this.logger.log(`Sent ${reminded} due-date reminder(s)`);
      }
      return { reminded };
    } catch (err) {
      this.logger.warn(
        `Due-date reminder job failed: ${(err as Error).message}`,
      );
      return { reminded: 0 };
    }
  }

  private async remind(now: Date): Promise<number> {
    const todayStart = startOfUtcDay(now);
    const tomorrowStart = addUtcDays(todayStart, 1);
    const cooldownSince = new Date(now.getTime() - REMINDER_COOLDOWN_MS);

    const candidates = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        status: { not: TaskStatus.DONE },
        assignedToId: { not: null },
        dueDate: { not: null, lt: tomorrowStart },
        project: { deletedAt: null },
      },
      select: {
        id: true,
        title: true,
        dueDate: true,
        projectId: true,
        assignedToId: true,
      },
      take: 500,
    });

    if (candidates.length === 0) return 0;

    // Tasks that already got a due reminder recently
    const recent = await this.prisma.notification.findMany({
      where: {
        type: { in: ['task.due_today', 'task.overdue'] },
        resourceType: 'task',
        resourceId: { in: candidates.map((t) => t.id) },
        createdAt: { gte: cooldownSince },
      },
      select: { resourceId: true },
    });
    const alreadySent = new Set(
      recent.map((n) => n.resourceId).filter(Boolean) as string[],
    );

    let count = 0;
    for (const task of candidates) {
      if (!task.assignedToId || !task.dueDate) continue;
      if (alreadySent.has(task.id)) continue;

      const overdue = task.dueDate < todayStart;
      const type = overdue ? 'task.overdue' : 'task.due_today';
      const title = overdue
        ? `Overdue: “${task.title}”`
        : `Due today: “${task.title}”`;

      this.notifications.notify({
        userId: task.assignedToId,
        type,
        title,
        body: `Due ${task.dueDate.toISOString().slice(0, 10)}`,
        resourceType: 'task',
        resourceId: task.id,
        projectId: task.projectId,
      });
      count += 1;
    }

    return count;
  }
}

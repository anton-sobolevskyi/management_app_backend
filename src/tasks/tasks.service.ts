import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { AuditService } from '../common/audit/audit.service';
import { AuditActions } from '../common/audit/audit.actions';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ServerEvents } from '../realtime/realtime.events';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { TaskResponseDto } from './dto/task-response.dto';
import { MyTasksDueFilter } from './dto/my-tasks-query.dto';
import { MyTasksSummaryDto } from './dto/my-tasks-summary.dto';
import { TaskStatus } from '../generated/prisma/enums';
import type { Prisma } from '../generated/prisma/client';
import { ATTACHMENT_PUBLIC_SELECT } from '../attachments/attachments.constants';
import {
  PaginatedResponseDto,
  PaginationQueryDto,
  paginate,
  paginationArgs,
} from '../common/dto/pagination.dto';

export type TaskListFilters = {
  status?: TaskStatus;
  assignedToId?: string;
  q?: string;
  dueBefore?: string;
  dueAfter?: string;
  labelIds?: string[];
};

export type MyWorkFilters = {
  includeDone?: boolean;
  dueFilter?: MyTasksDueFilter;
  status?: TaskStatus;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string, field: string): Date {
  const date = new Date(value);
  // Some ISO 8601 forms (week/ordinal dates) pass validation but not Date().
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid ISO 8601 date`);
  }
  return date;
}

/** undefined = leave unchanged, null = clear, string = set. */
function toDueDate(value: string | null | undefined): Date | null | undefined {
  return typeof value === 'string' ? parseDate(value, 'dueDate') : value;
}

/** UTC start of today (00:00:00.000Z). */
function startOfUtcDay(d = new Date()): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

/** Exclusive end of a UTC day range: start + n days. */
function addUtcDays(start: Date, days: number): Date {
  return new Date(start.getTime() + days * 86_400_000);
}

const TASK_DETAIL_COMMENT_LIMIT = 100;

const LABEL_SELECT = {
  id: true,
  projectId: true,
  name: true,
  color: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService,
    private attachmentsService: AttachmentsService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private realtime: RealtimeService,
  ) {}

  private async assertAssigneeIsMember(
    projectId: string,
    assignedToId?: string | null,
  ) {
    if (!assignedToId) return;

    const membership = await this.prisma.projectMember.findUnique({
      where: {
        userId_projectId: { userId: assignedToId, projectId },
      },
    });

    if (!membership) {
      throw new BadRequestException('Assignee must be a member of the project');
    }
  }

  private notifyAssignee(opts: {
    assigneeId: string | null | undefined;
    actorId?: string;
    taskId: string;
    projectId: string;
    title: string;
  }) {
    const { assigneeId, actorId, taskId, projectId, title } = opts;
    if (!assigneeId) return;
    // Don't notify yourself
    if (actorId && assigneeId === actorId) return;

    this.notifications.notify({
      userId: assigneeId,
      type: 'task.assigned',
      title: 'Task assigned to you',
      body: title,
      resourceType: 'task',
      resourceId: taskId,
      projectId,
    });
  }

  private baseMyWorkWhere(userId: string): Prisma.TaskWhereInput {
    return {
      assignedToId: userId,
      deletedAt: null,
      project: { deletedAt: null, members: { some: { userId } } },
    };
  }

  private applyDueFilter(
    where: Prisma.TaskWhereInput,
    dueFilter?: MyTasksDueFilter,
  ): void {
    if (!dueFilter) return;

    const todayStart = startOfUtcDay();
    const tomorrowStart = addUtcDays(todayStart, 1);
    const weekEnd = addUtcDays(todayStart, 7);

    switch (dueFilter) {
      case MyTasksDueFilter.OVERDUE:
        where.dueDate = { lt: todayStart, not: null };
        break;
      case MyTasksDueFilter.TODAY:
        where.dueDate = { gte: todayStart, lt: tomorrowStart };
        break;
      case MyTasksDueFilter.WEEK:
        where.dueDate = { gte: todayStart, lt: weekEnd };
        break;
    }
  }

  async create(
    projectId: string,
    dto: CreateTaskDto,
    createdById: string,
  ): Promise<TaskResponseDto> {
    await this.assertAssigneeIsMember(projectId, dto.assignedToId);

    const task = await this.prisma.task.create({
      data: {
        ...dto,
        dueDate: toDueDate(dto.dueDate),
        projectId,
        createdById,
      },
    });

    this.audit.log({
      actorId: createdById,
      action: AuditActions.TASK_CREATED,
      resourceType: 'task',
      resourceId: task.id,
      projectId,
      metadata: {
        title: task.title,
        status: task.status,
        assignedToId: task.assignedToId,
      },
    });

    this.notifyAssignee({
      assigneeId: task.assignedToId,
      actorId: createdById,
      taskId: task.id,
      projectId,
      title: task.title,
    });

    // Creator watches by default so they hear about comments/status.
    void this.prisma.taskWatcher
      .create({ data: { taskId: task.id, userId: createdById } })
      .catch(() => undefined);

    this.realtime.emitToProject(projectId, ServerEvents.TASK_CREATED, task);

    return task;
  }

  async findAll(
    projectId: string,
    filters: TaskListFilters = {},
    query: PaginationQueryDto = {},
  ): Promise<PaginatedResponseDto<TaskResponseDto>> {
    const { page, limit, skip } = paginationArgs(query);

    const where: Prisma.TaskWhereInput = {
      projectId,
      deletedAt: null,
    };

    if (filters.status) {
      where.status = filters.status;
    }
    if (filters.assignedToId) {
      where.assignedToId = filters.assignedToId;
    }
    if (filters.q?.trim()) {
      where.OR = [
        { title: { contains: filters.q.trim(), mode: 'insensitive' } },
        { description: { contains: filters.q.trim(), mode: 'insensitive' } },
      ];
    }
    if (filters.dueBefore || filters.dueAfter) {
      const dueDate: Prisma.DateTimeNullableFilter = {};
      if (filters.dueAfter) {
        dueDate.gte = parseDate(filters.dueAfter, 'dueAfter');
      }
      if (filters.dueBefore) {
        // "2026-10-31" should include tasks due any time on the 31st
        dueDate.lte = parseDate(
          DATE_ONLY.test(filters.dueBefore)
            ? `${filters.dueBefore}T23:59:59.999Z`
            : filters.dueBefore,
          'dueBefore',
        );
      }
      where.dueDate = dueDate;
    }

    // AND semantics: task must have every requested label
    if (filters.labelIds?.length) {
      where.AND = filters.labelIds.map((labelId) => ({
        labels: { some: { labelId } },
      }));
    }

    const [total, rows] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: {
          labels: { include: { label: { select: LABEL_SELECT } } },
        },
        // id breaks ties so pages never repeat or skip rows
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    const data = rows.map(({ labels, ...task }) => ({
      ...task,
      labels: labels.map((tl) => tl.label),
    }));

    return paginate(data, total, page, limit);
  }

  /** "My work": open tasks assigned to the user, across projects they still belong to. */
  async findAssignedTo(
    userId: string,
    filters: MyWorkFilters = {},
    query: PaginationQueryDto = {},
  ): Promise<PaginatedResponseDto<TaskResponseDto>> {
    const { page, limit, skip } = paginationArgs(query);

    const where: Prisma.TaskWhereInput = this.baseMyWorkWhere(userId);

    if (filters.status) {
      where.status = filters.status;
    } else if (!filters.includeDone) {
      where.status = { not: TaskStatus.DONE };
    }

    this.applyDueFilter(where, filters.dueFilter);

    const [total, data] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: { project: { select: { id: true, name: true } } },
        orderBy: [
          { dueDate: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        skip,
        take: limit,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  /** Dashboard counts for the My Work view. */
  async myWorkSummary(userId: string): Promise<MyTasksSummaryDto> {
    const base = this.baseMyWorkWhere(userId);
    const openBase: Prisma.TaskWhereInput = {
      ...base,
      status: { not: TaskStatus.DONE },
    };

    const todayStart = startOfUtcDay();
    const tomorrowStart = addUtcDays(todayStart, 1);
    const weekEnd = addUtcDays(todayStart, 7);

    const [overdue, dueToday, dueThisWeek, open] = await Promise.all([
      this.prisma.task.count({
        where: { ...openBase, dueDate: { lt: todayStart, not: null } },
      }),
      this.prisma.task.count({
        where: {
          ...openBase,
          dueDate: { gte: todayStart, lt: tomorrowStart },
        },
      }),
      this.prisma.task.count({
        where: {
          ...openBase,
          dueDate: { gte: todayStart, lt: weekEnd },
        },
      }),
      this.prisma.task.count({ where: openBase }),
    ]);

    return { overdue, dueToday, dueThisWeek, open };
  }

  async findOne(id: string): Promise<TaskResponseDto> {
    const task = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
      include: {
        // soft-deleted comments must not leak through the task detail
        // capped: GET /tasks/:id/comments pages through the rest
        comments: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: TASK_DETAIL_COMMENT_LIMIT,
        },
        attachments: { select: ATTACHMENT_PUBLIC_SELECT },
        labels: { include: { label: { select: LABEL_SELECT } } },
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    const { labels, ...rest } = task;
    return {
      ...rest,
      labels: labels.map((tl) => tl.label),
    };
  }

  async update(
    id: string,
    dto: UpdateTaskDto,
    actorUserId?: string,
  ): Promise<TaskResponseDto> {
    const existing = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException('Task not found');
    }

    if (dto.assignedToId !== undefined) {
      await this.assertAssigneeIsMember(existing.projectId, dto.assignedToId);
    }

    const task = await this.prisma.task.update({
      where: { id },
      data: {
        ...dto,
        dueDate: toDueDate(dto.dueDate),
      },
    });

    const changes: Record<string, unknown> = {};
    if (dto.status !== undefined && dto.status !== existing.status) {
      changes.status = { from: existing.status, to: dto.status };
    }
    if (
      dto.assignedToId !== undefined &&
      dto.assignedToId !== existing.assignedToId
    ) {
      changes.assignedToId = {
        from: existing.assignedToId,
        to: dto.assignedToId,
      };
    }
    if (dto.title !== undefined && dto.title !== existing.title) {
      changes.title = { from: existing.title, to: dto.title };
    }

    if (Object.keys(changes).length > 0) {
      let action: string = AuditActions.TASK_UPDATED;
      if (changes.status && Object.keys(changes).length === 1) {
        action = AuditActions.TASK_STATUS_CHANGED;
      } else if (changes.assignedToId && Object.keys(changes).length === 1) {
        action = AuditActions.TASK_ASSIGNED;
      }

      this.audit.log({
        actorId: actorUserId ?? null,
        action,
        resourceType: 'task',
        resourceId: task.id,
        projectId: task.projectId,
        metadata: { title: task.title, ...changes },
      });
    }

    if (
      dto.assignedToId !== undefined &&
      dto.assignedToId !== existing.assignedToId
    ) {
      this.notifyAssignee({
        assigneeId: dto.assignedToId,
        actorId: actorUserId,
        taskId: task.id,
        projectId: task.projectId,
        title: task.title,
      });

      // New assignee starts watching
      if (dto.assignedToId) {
        void this.prisma.taskWatcher
          .upsert({
            where: {
              taskId_userId: { taskId: task.id, userId: dto.assignedToId },
            },
            create: { taskId: task.id, userId: dto.assignedToId },
            update: {},
          })
          .catch(() => undefined);
      }
    }

    if (dto.status !== undefined && dto.status !== existing.status) {
      this.notifyWatchersStatusChange({
        taskId: task.id,
        projectId: task.projectId,
        title: task.title,
        from: existing.status,
        to: dto.status,
        actorId: actorUserId,
        createdById: existing.createdById,
        assignedToId: task.assignedToId,
      });
    }

    this.realtime.emitToProject(task.projectId, ServerEvents.TASK_UPDATED, task);

    return task;
  }

  async softDelete(id: string, actorUserId?: string): Promise<TaskResponseDto> {
    const exists = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, projectId: true, title: true },
    });

    if (!exists) {
      throw new NotFoundException('Task not found');
    }

    const now = new Date();

    // All-or-nothing in the database; files are removed only after commit
    const { task, stored } = await this.prisma.$transaction(async (tx) => {
      const comments = await tx.comment.findMany({
        where: { taskId: id, deletedAt: null },
        select: { id: true },
      });

      const stored = await this.attachmentsService.detachFor(tx, {
        taskIds: [id],
        commentIds: comments.map((c) => c.id),
      });

      await tx.comment.updateMany({
        where: { taskId: id, deletedAt: null },
        data: { deletedAt: now },
      });

      const task = await tx.task.update({
        where: { id },
        data: { deletedAt: now },
      });

      return { task, stored };
    });

    await this.attachmentsService.purgeObjects(stored);

    this.audit.log({
      actorId: actorUserId ?? null,
      action: AuditActions.TASK_DELETED,
      resourceType: 'task',
      resourceId: id,
      projectId: exists.projectId,
      metadata: { title: exists.title },
    });

    this.realtime.emitToProject(exists.projectId, ServerEvents.TASK_DELETED, {
      id,
      projectId: exists.projectId,
    });

    return task;
  }

  async watch(taskId: string, userId: string): Promise<void> {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { id: true },
    });
    if (!task) {
      throw new NotFoundException('Task not found');
    }

    await this.prisma.taskWatcher.upsert({
      where: { taskId_userId: { taskId, userId } },
      create: { taskId, userId },
      update: {},
    });
  }

  async unwatch(taskId: string, userId: string): Promise<void> {
    await this.prisma.taskWatcher.deleteMany({
      where: { taskId, userId },
    });
  }

  async isWatching(
    taskId: string,
    userId: string,
  ): Promise<{ watching: boolean }> {
    const row = await this.prisma.taskWatcher.findUnique({
      where: { taskId_userId: { taskId, userId } },
      select: { userId: true },
    });
    return { watching: !!row };
  }

  private notifyWatchersStatusChange(opts: {
    taskId: string;
    projectId: string;
    title: string;
    from: string;
    to: string;
    actorId?: string;
    createdById: string;
    assignedToId: string | null;
  }): void {
    const {
      taskId,
      projectId,
      title,
      from,
      to,
      actorId,
      createdById,
      assignedToId,
    } = opts;

    void this.prisma.taskWatcher
      .findMany({
        where: { taskId },
        select: { userId: true },
      })
      .then((watchers) => {
        const recipients = new Set<string>();
        for (const w of watchers) {
          recipients.add(w.userId);
        }
        recipients.add(createdById);
        if (assignedToId) recipients.add(assignedToId);
        if (actorId) recipients.delete(actorId);

        for (const userId of recipients) {
          this.notifications.notify({
            userId,
            type: 'task.status_changed',
            title: `“${title}” moved to ${to}`,
            body: `Status: ${from} → ${to}`,
            resourceType: 'task',
            resourceId: taskId,
            projectId,
          });
        }
      })
      .catch(() => undefined);
  }
}

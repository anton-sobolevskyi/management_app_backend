import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  AttachmentsService,
  StoredObject,
} from '../attachments/attachments.service';
import type { Prisma } from '../generated/prisma/client';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { ProjectResponseDto } from './dto/project-response.dto';
import { ProjectExportEnvelopeDto } from './dto/project-export.dto';
import { ImportProjectDto } from './dto/import-project.dto';
import { Priority, Role, TaskStatus } from '../generated/prisma/enums';
import {
  PaginatedResponseDto,
  PaginationQueryDto,
  paginate,
  paginationArgs,
} from '../common/dto/pagination.dto';
import { USER_PUBLIC_SELECT } from '../users/user-select';
import { normalizeEmail } from '../common/utils/email';

const MEMBER_PREVIEW_LIMIT = 20;
const MEMBER_DETAIL_LIMIT = 100;
const TX_TIMEOUT_MS = 20_000;
const EXPORT_VERSION = 1;
const IMPORT_TX_TIMEOUT_MS = 60_000;

const STATUS_SET = new Set(Object.values(TaskStatus));
const PRIORITY_SET = new Set(Object.values(Priority));

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private attachmentsService: AttachmentsService,
  ) {}

  async create(
    dto: CreateProjectDto,
    ownerId: string,
  ): Promise<ProjectResponseDto> {
    return this.prisma.project.create({
      data: {
        name: dto.name,
        description: dto.description,
        members: {
          create: { userId: ownerId, role: Role.OWNER },
        },
      },
      include: { members: true },
    });
  }

  async findAll(
    userId: string,
    query: PaginationQueryDto = {},
  ): Promise<PaginatedResponseDto<ProjectResponseDto>> {
    const { page, limit, skip } = paginationArgs(query);
    const where = {
      deletedAt: null,
      members: { some: { userId } },
    };

    const [total, data] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({
        where,
        include: {
          // A list view doesn't need every member of every project
          members: { orderBy: { joinedAt: 'asc' }, take: MEMBER_PREVIEW_LIMIT },
          _count: { select: { members: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    // One grouped query for the whole page: total and finished tasks per project
    const grouped = await this.prisma.task.groupBy({
      by: ['projectId', 'status'],
      where: { projectId: { in: data.map((p) => p.id) }, deletedAt: null },
      _count: { _all: true },
    });
    const counts = new Map<string, { total: number; done: number }>();
    for (const row of grouped) {
      const entry = counts.get(row.projectId) ?? { total: 0, done: 0 };
      entry.total += row._count._all;
      if (row.status === 'DONE') {
        entry.done += row._count._all;
      }
      counts.set(row.projectId, entry);
    }

    return paginate(
      data.map(({ _count, ...project }) => ({
        ...project,
        memberCount: _count.members,
        taskCount: counts.get(project.id)?.total ?? 0,
        doneTaskCount: counts.get(project.id)?.done ?? 0,
      })),
      total,
      page,
      limit,
    );
  }

  async findOne(id: string): Promise<ProjectResponseDto> {
    const project = await this.prisma.project.findFirst({
      where: { id, deletedAt: null },
      include: {
        // Capped like the list view; GET /projects/:id/members pages through all
        members: {
          orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
          take: MEMBER_DETAIL_LIMIT,
          include: {
            user: { select: USER_PUBLIC_SELECT },
          },
        },
        _count: { select: { members: true } },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const { _count, ...rest } = project;
    return { ...rest, memberCount: _count.members };
  }

  /**
   * Full project snapshot for backup / migration.
   * Does not include binary attachment content or secrets.
   */
  async export(id: string): Promise<ProjectExportEnvelopeDto> {
    const project = await this.prisma.project.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const [members, labels, tasks, attachments] = await Promise.all([
      this.prisma.projectMember.findMany({
        where: { projectId: id },
        select: {
          role: true,
          joinedAt: true,
          user: { select: { id: true, email: true, name: true } },
        },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.label.findMany({
        where: { projectId: id },
        select: {
          id: true,
          name: true,
          color: true,
          createdAt: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.task.findMany({
        where: { projectId: id, deletedAt: null },
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          dueDate: true,
          createdById: true,
          assignedToId: true,
          createdAt: true,
          updatedAt: true,
          labels: {
            select: { label: { select: { id: true, name: true } } },
          },
          comments: {
            where: { deletedAt: null },
            select: {
              id: true,
              content: true,
              authorId: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.attachment.findMany({
        where: {
          OR: [
            { task: { projectId: id, deletedAt: null } },
            { comment: { task: { projectId: id, deletedAt: null } } },
          ],
        },
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          type: true,
          taskId: true,
          commentId: true,
          uploadedById: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      project,
      members: members.map((m) => ({
        role: m.role,
        joinedAt: m.joinedAt,
        user: m.user,
      })),
      labels,
      tasks: tasks.map(({ labels: tls, ...task }) => ({
        ...task,
        labels: tls.map((tl) => tl.label),
      })),
      attachments,
    };
  }

  /**
   * Create a new project from an export snapshot.
   * Importer becomes OWNER. Foreign members are not auto-added.
   * Assignees are matched by email when a local user exists.
   */
  async importFromExport(
    dto: ImportProjectDto,
    ownerId: string,
  ): Promise<ProjectResponseDto & { imported: { labels: number; tasks: number; comments: number } }> {
    if (dto.version !== 1) {
      throw new BadRequestException('Unsupported export version');
    }

    const name =
      dto.name?.trim() ||
      dto.project?.name?.trim() ||
      'Imported project';
    const description =
      dto.project?.description !== undefined
        ? dto.project.description
        : null;

    const labelInputs = dto.labels ?? [];
    const taskInputs = dto.tasks ?? [];

    // Resolve possible assignees by email in one query
    const emails = new Set<string>();
    for (const t of taskInputs) {
      if (t.assigneeEmail) {
        emails.add(normalizeEmail(t.assigneeEmail));
      }
    }
    const usersByEmail = new Map<string, string>();
    if (emails.size > 0) {
      const found = await this.prisma.user.findMany({
        where: {
          email: { in: [...emails] },
          deletedAt: null,
        },
        select: { id: true, email: true },
      });
      for (const u of found) {
        usersByEmail.set(u.email, u.id);
      }
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.create({
          data: {
            name,
            description,
            members: {
              create: { userId: ownerId, role: Role.OWNER },
            },
          },
        });

        // Labels: map old id/name → new id
        const labelIdByOldKey = new Map<string, string>();
        let labelsCreated = 0;
        for (const lbl of labelInputs) {
          const created = await tx.label.create({
            data: {
              projectId: project.id,
              name: lbl.name.trim(),
              color: lbl.color ?? null,
            },
          });
          labelsCreated += 1;
          if (lbl.id) labelIdByOldKey.set(lbl.id, created.id);
          labelIdByOldKey.set(`name:${lbl.name.trim().toLowerCase()}`, created.id);
        }

        let tasksCreated = 0;
        let commentsCreated = 0;

        for (const t of taskInputs) {
          const status =
            t.status && STATUS_SET.has(t.status as TaskStatus)
              ? (t.status as TaskStatus)
              : TaskStatus.TODO;
          const priority =
            t.priority && PRIORITY_SET.has(t.priority as Priority)
              ? (t.priority as Priority)
              : Priority.MEDIUM;

          let dueDate: Date | null = null;
          if (t.dueDate) {
            const d = new Date(t.dueDate);
            if (!Number.isNaN(d.getTime())) dueDate = d;
          }

          let assignedToId: string | null = null;
          if (t.assigneeEmail) {
            assignedToId =
              usersByEmail.get(normalizeEmail(t.assigneeEmail)) ?? null;
          }

          const task = await tx.task.create({
            data: {
              title: t.title.trim(),
              description: t.description ?? null,
              status,
              priority,
              dueDate,
              projectId: project.id,
              createdById: ownerId,
              assignedToId,
            },
          });
          tasksCreated += 1;

          // Label links
          const linked = new Set<string>();
          for (const tl of t.labels ?? []) {
            let newLabelId: string | undefined;
            if (tl.id) newLabelId = labelIdByOldKey.get(tl.id);
            if (!newLabelId && tl.name) {
              newLabelId = labelIdByOldKey.get(
                `name:${tl.name.trim().toLowerCase()}`,
              );
            }
            if (newLabelId && !linked.has(newLabelId)) {
              linked.add(newLabelId);
              await tx.taskLabel.create({
                data: { taskId: task.id, labelId: newLabelId },
              });
            }
          }

          for (const c of t.comments ?? []) {
            await tx.comment.create({
              data: {
                content: c.content,
                taskId: task.id,
                authorId: ownerId,
              },
            });
            commentsCreated += 1;
          }
        }

        return {
          projectId: project.id,
          labelsCreated,
          tasksCreated,
          commentsCreated,
        };
      },
      { timeout: IMPORT_TX_TIMEOUT_MS },
    );

    const project = await this.findOne(result.projectId);
    return {
      ...project,
      imported: {
        labels: result.labelsCreated,
        tasks: result.tasksCreated,
        comments: result.commentsCreated,
      },
    };
  }

  /** Cheap existence check; the guard already proved membership. */
  private async assertExists(id: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }
  }

  async update(id: string, dto: UpdateProjectDto): Promise<ProjectResponseDto> {
    await this.assertExists(id);

    return this.prisma.project.update({
      where: { id },
      data: dto,
      include: { members: true },
    });
  }

  async softDelete(id: string): Promise<ProjectResponseDto> {
    await this.assertExists(id);

    // All-or-nothing in the database; files are removed only after commit
    const { project, stored } = await this.prisma.$transaction(
      (tx) => this.softDeleteInTx(tx, id),
      { timeout: TX_TIMEOUT_MS },
    );

    await this.attachmentsService.purgeObjects(stored);

    return project;
  }

  /**
   * Soft-delete a project (with its tasks, comments and attachment rows)
   * inside the caller's transaction. The caller must purge the returned
   * `stored` objects from S3 after the transaction commits.
   *
   * Uses relation filters instead of loading ids, so cost doesn't grow with
   * the size of `IN (...)` lists.
   */
  async softDeleteInTx(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<{ project: ProjectResponseDto; stored: StoredObject[] }> {
    const now = new Date();

    // Attachments of already-deleted tasks were removed when those were deleted
    const stored = await this.attachmentsService.detachFor(tx, {
      projectId: id,
    });

    await tx.comment.updateMany({
      where: { deletedAt: null, task: { projectId: id } },
      data: { deletedAt: now },
    });

    await tx.task.updateMany({
      where: { projectId: id, deletedAt: null },
      data: { deletedAt: now },
    });

    const project = await tx.project.update({
      where: { id },
      data: { deletedAt: now },
      include: { members: true },
    });

    return { project, stored };
  }
}

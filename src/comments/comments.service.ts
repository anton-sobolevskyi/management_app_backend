import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthorizationService } from '../common/authorization/authorization.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ServerEvents } from '../realtime/realtime.events';
import { CreateCommentDto } from './dto/create-comment.dto';
import { ATTACHMENT_PUBLIC_SELECT } from '../attachments/attachments.constants';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { CommentResponseDto } from './dto/comment-response.dto';
import {
  PaginatedResponseDto,
  PaginationQueryDto,
  paginate,
  paginationArgs,
} from '../common/dto/pagination.dto';
import { USER_PUBLIC_SELECT } from '../users/user-select';
import type { Prisma } from '../generated/prisma/client';

/** Every comment response carries its author and files, so clients never lose them on edit. */
const COMMENT_INCLUDE = {
  author: { select: USER_PUBLIC_SELECT },
  attachments: {
    select: ATTACHMENT_PUBLIC_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.CommentInclude;

@Injectable()
export class CommentsService {
  constructor(
    private prisma: PrismaService,
    private authz: AuthorizationService,
    private attachmentsService: AttachmentsService,
    private notifications: NotificationsService,
    private realtime: RealtimeService,
  ) {}

  async create(
    taskId: string,
    dto: CreateCommentDto,
    authorId: string,
  ): Promise<CommentResponseDto> {
    const comment = await this.prisma.comment.create({
      data: { content: dto.content, taskId, authorId },
      include: COMMENT_INCLUDE,
    });

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: {
        id: true,
        title: true,
        projectId: true,
        createdById: true,
        assignedToId: true,
        watchers: { select: { userId: true } },
      },
    });

    if (task) {
      this.realtime.emitToProject(
        task.projectId,
        ServerEvents.COMMENT_CREATED,
        comment,
      );

      this.notifyCommentParticipants({
        task,
        authorId,
        commentId: comment.id,
        authorName: comment.author?.name ?? 'Someone',
        preview: dto.content,
      });
    }

    return comment;
  }

  async findAll(
    taskId: string,
    query: PaginationQueryDto = {},
  ): Promise<PaginatedResponseDto<CommentResponseDto>> {
    const { page, limit, skip } = paginationArgs(query);
    const where = { taskId, deletedAt: null };

    const [total, data] = await Promise.all([
      this.prisma.comment.count({ where }),
      this.prisma.comment.findMany({
        where,
        include: COMMENT_INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: string): Promise<CommentResponseDto> {
    const comment = await this.prisma.comment.findFirst({
      where: { id, deletedAt: null },
      include: COMMENT_INCLUDE,
    });

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    return comment;
  }

  async update(
    id: string,
    dto: UpdateCommentDto,
    userId: string,
  ): Promise<CommentResponseDto> {
    // One query: access check and caller role; no extra membership lookup
    const access = await this.authz.assertCommentAccess(userId, id);
    await this.authz.assertCommentAuthorOrAdmin(userId, access);

    const comment = await this.prisma.comment.update({
      where: { id },
      data: dto,
      include: COMMENT_INCLUDE,
    });

    this.realtime.emitToProject(
      access.task.projectId,
      ServerEvents.COMMENT_UPDATED,
      comment,
    );

    return comment;
  }

  async softDelete(id: string, userId: string): Promise<CommentResponseDto> {
    // One query: access check and caller role; no extra membership lookup
    const access = await this.authz.assertCommentAccess(userId, id);
    await this.authz.assertCommentAuthorOrAdmin(userId, access);

    const { updated, stored } = await this.prisma.$transaction(async (tx) => {
      const stored = await this.attachmentsService.detachFor(tx, {
        commentIds: [id],
      });
      const updated = await tx.comment.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      return { updated, stored };
    });

    await this.attachmentsService.purgeObjects(stored);

    this.realtime.emitToProject(
      access.task.projectId,
      ServerEvents.COMMENT_DELETED,
      { id, taskId: updated.taskId, projectId: access.task.projectId },
    );

    return updated;
  }

  /** Notify assignee, creator, and watchers (not the author). */
  private notifyCommentParticipants(opts: {
    task: {
      id: string;
      title: string;
      projectId: string;
      createdById: string;
      assignedToId: string | null;
      watchers: { userId: string }[];
    };
    authorId: string;
    commentId: string;
    authorName: string;
    preview: string;
  }): void {
    const { task, authorId, commentId, authorName, preview } = opts;

    const recipients = new Set<string>();
    if (task.createdById && task.createdById !== authorId) {
      recipients.add(task.createdById);
    }
    if (task.assignedToId && task.assignedToId !== authorId) {
      recipients.add(task.assignedToId);
    }
    for (const w of task.watchers) {
      if (w.userId !== authorId) {
        recipients.add(w.userId);
      }
    }

    const body =
      preview.length > 120 ? `${preview.slice(0, 117)}…` : preview;

    for (const userId of recipients) {
      this.notifications.notify({
        userId,
        type: 'comment.created',
        title: `${authorName} commented on “${task.title}”`,
        body,
        resourceType: 'comment',
        resourceId: commentId,
        projectId: task.projectId,
      });
    }
  }
}

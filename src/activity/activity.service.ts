import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  PaginatedResponseDto,
  PaginationQueryDto,
  paginate,
  paginationArgs,
} from '../common/dto/pagination.dto';
import { PROJECT_FEED_ACTIONS } from '../common/audit/audit.actions';
import { USER_PUBLIC_SELECT } from '../users/user-select';
import { ActivityResponseDto } from './dto/activity-response.dto';

@Injectable()
export class ActivityService {
  constructor(private prisma: PrismaService) {}

  /**
   * Project activity stream: membership + task events, newest first.
   */
  async findByProject(
    projectId: string,
    query: PaginationQueryDto = {},
  ): Promise<PaginatedResponseDto<ActivityResponseDto>> {
    const { page, limit, skip } = paginationArgs(query);

    const where = {
      projectId,
      action: { in: [...PROJECT_FEED_ACTIONS] },
    };

    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        include: {
          actor: { select: USER_PUBLIC_SELECT },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    const data: ActivityResponseDto[] = rows.map((row) => ({
      id: row.id,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      projectId: row.projectId,
      metadata: row.metadata,
      createdAt: row.createdAt,
      actor: row.actor
        ? {
            id: row.actor.id,
            name: row.actor.name,
            email: row.actor.email,
            avatarId: row.actor.avatarId,
          }
        : null,
    }));

    return paginate(data, total, page, limit);
  }
}

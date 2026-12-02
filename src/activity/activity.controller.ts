import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProjectMemberGuard } from '../common/authorization/project-member.guard';
import { ProjectScope } from '../common/decorators/project-scope.decorator';
import {
  PaginatedResponseDto,
  PaginationQueryDto,
} from '../common/dto/pagination.dto';
import { ActivityService } from './activity.service';
import { ActivityResponseDto } from './dto/activity-response.dto';

export class PaginatedActivityResponseDto extends PaginatedResponseDto<ActivityResponseDto> {
  @ApiProperty({ type: () => ActivityResponseDto, isArray: true })
  declare data: ActivityResponseDto[];
}

@ApiTags('activity')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ProjectMemberGuard)
@ProjectScope('project', 'projectId')
@Controller('projects/:projectId/activity')
export class ActivityController {
  constructor(private activity: ActivityService) {}

  @ApiOperation({
    summary: 'Project activity feed',
    description:
      'Membership and task events for this project, newest first. Paginated.',
  })
  @ApiOkResponse({ type: PaginatedActivityResponseDto })
  @Get()
  findAll(
    @Param('projectId') projectId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.activity.findByProject(projectId, query);
  }
}

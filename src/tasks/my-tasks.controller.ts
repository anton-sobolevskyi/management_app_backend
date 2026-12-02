import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { MyTasksQueryDto } from './dto/my-tasks-query.dto';
import { MyTasksSummaryDto } from './dto/my-tasks-summary.dto';
import { PaginatedTaskResponseDto } from './project-tasks.controller';
import { TasksService } from './tasks.service';

@ApiTags('my tasks')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('access-token')
@Controller('users/me/tasks')
export class MyTasksController {
  constructor(private tasksService: TasksService) {}

  @ApiOperation({
    summary: 'Tasks assigned to me across all my projects',
    description:
      'Excludes finished tasks unless includeDone=true. Supports dueFilter (overdue|today|week) and status. Soonest due date first; tasks without a due date last. Each task carries its project (id, name).',
  })
  @ApiOkResponse({ type: PaginatedTaskResponseDto })
  @Get()
  findMine(
    @CurrentUser('userId') userId: string,
    @Query() query: MyTasksQueryDto,
  ) {
    const { includeDone, dueFilter, status, ...pagination } = query;
    return this.tasksService.findAssignedTo(
      userId,
      {
        includeDone: includeDone === true,
        dueFilter,
        status,
      },
      pagination,
    );
  }

  @ApiOperation({
    summary: 'My Work summary counts',
    description:
      'Counts of open tasks assigned to me: overdue, due today, due this week, and total open.',
  })
  @ApiOkResponse({ type: MyTasksSummaryDto })
  @Get('summary')
  summary(@CurrentUser('userId') userId: string) {
    return this.tasksService.myWorkSummary(userId);
  }
}

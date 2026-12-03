import {
  Body,
  Controller,
  Get,
  Param,
  UseGuards,
  Patch,
  Delete,
  Post,
  HttpCode,
} from '@nestjs/common';
import { TasksService } from './tasks.service';
import { UpdateTaskDto } from './dto/update-task.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProjectMemberGuard } from '../common/authorization/project-member.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { ProjectScope } from '../common/decorators/project-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../generated/prisma/enums';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { TaskResponseDto } from './dto/task-response.dto';

@ApiTags('tasks')
@UseGuards(JwtAuthGuard, ProjectMemberGuard)
@ApiBearerAuth('access-token')
@ProjectScope('task', 'id')
@Controller('tasks')
export class TasksController {
  constructor(private tasksService: TasksService) {}

  @ApiOperation({ summary: 'Get a task by ID' })
  @ApiResponse({ status: 200, type: TaskResponseDto })
  @ApiResponse({ status: 404, description: 'Task not found' })
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.tasksService.findOne(id);
  }

  @ApiOperation({ summary: 'Update a task' })
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @CurrentUser('userId') userId: string,
  ) {
    return this.tasksService.update(id, dto, userId);
  }

  @ApiOperation({ summary: 'Soft delete a task' })
  @ApiResponse({ status: 200, type: TaskResponseDto })
  @Roles(Role.OWNER, Role.ADMIN)
  @Delete(':id')
  softDelete(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    return this.tasksService.softDelete(id, userId);
  }

  @ApiOperation({
    summary: 'Watch a task',
    description:
      'Subscribe to comments and status changes. Idempotent if already watching.',
  })
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @Post(':id/watch')
  async watch(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ): Promise<void> {
    await this.tasksService.watch(id, userId);
  }

  @ApiOperation({ summary: 'Stop watching a task' })
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @Delete(':id/watch')
  async unwatch(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ): Promise<void> {
    await this.tasksService.unwatch(id, userId);
  }

  @ApiOperation({ summary: 'Whether the current user is watching this task' })
  @ApiResponse({ status: 200 })
  @Get(':id/watch')
  isWatching(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ): Promise<{ watching: boolean }> {
    return this.tasksService.isWatching(id, userId);
  }
}

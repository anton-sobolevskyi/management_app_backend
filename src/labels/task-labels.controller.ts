import {
  Controller,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IsArray, IsUUID, ArrayMaxSize } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProjectMemberGuard } from '../common/authorization/project-member.guard';
import { ProjectScope } from '../common/decorators/project-scope.decorator';
import { LabelsService } from './labels.service';
import { LabelResponseDto } from './dto/label-response.dto';

class AttachLabelsDto {
  @ApiProperty({ type: [String], example: ['uuid-1', 'uuid-2'] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  labelIds!: string[];
}

@ApiTags('task labels')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ProjectMemberGuard)
@ProjectScope('task', 'taskId')
@Controller('tasks/:taskId')
export class TaskLabelsController {
  constructor(private labels: LabelsService) {}

  @ApiOperation({
    summary: 'Attach one or more labels to a task',
    description:
      'Labels must belong to the same project as the task. Duplicates are ignored.',
  })
  @ApiResponse({ status: 200, type: [LabelResponseDto] })
  @Post('labels')
  async attach(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: AttachLabelsDto,
  ): Promise<LabelResponseDto[]> {
    // projectId is resolved via the task in the service path through the guard;
    // we still need it for the label ownership check – load from the task.
    const task = await this.labels['prisma'].task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { projectId: true },
    });
    // Guard already 404s non-members; this is a safety net.
    if (!task) return [];
    return this.labels.attachToTask(task.projectId, taskId, dto.labelIds);
  }

  @ApiOperation({ summary: 'Detach a label from a task' })
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @Delete('labels/:labelId')
  async detach(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Param('labelId', ParseUUIDPipe) labelId: string,
  ): Promise<void> {
    const task = await this.labels['prisma'].task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { projectId: true },
    });
    if (!task) return;
    await this.labels.detachFromTask(task.projectId, taskId, labelId);
  }
}

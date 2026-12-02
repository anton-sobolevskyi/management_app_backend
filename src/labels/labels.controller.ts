import {
  Controller,
  Get,
  Post,
  Patch,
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
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProjectMemberGuard } from '../common/authorization/project-member.guard';
import { ProjectScope } from '../common/decorators/project-scope.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../generated/prisma/enums';
import { LabelsService } from './labels.service';
import { CreateLabelDto } from './dto/create-label.dto';
import { UpdateLabelDto } from './dto/update-label.dto';
import { LabelResponseDto } from './dto/label-response.dto';

@ApiTags('labels')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ProjectMemberGuard)
@ProjectScope('project', 'projectId')
@Controller('projects/:projectId/labels')
export class LabelsController {
  constructor(private labels: LabelsService) {}

  @ApiOperation({ summary: 'List labels in a project' })
  @ApiResponse({ status: 200, type: [LabelResponseDto] })
  @Get()
  findAll(
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<LabelResponseDto[]> {
    return this.labels.findAll(projectId);
  }

  @ApiOperation({ summary: 'Create a label (OWNER / ADMIN)' })
  @ApiResponse({ status: 201, type: LabelResponseDto })
  @ApiResponse({ status: 409, description: 'Name already exists' })
  @Roles(Role.OWNER, Role.ADMIN)
  @Post()
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateLabelDto,
  ): Promise<LabelResponseDto> {
    return this.labels.create(projectId, dto);
  }

  @ApiOperation({ summary: 'Update a label (OWNER / ADMIN)' })
  @ApiResponse({ status: 200, type: LabelResponseDto })
  @Roles(Role.OWNER, Role.ADMIN)
  @Patch(':labelId')
  update(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('labelId', ParseUUIDPipe) labelId: string,
    @Body() dto: UpdateLabelDto,
  ): Promise<LabelResponseDto> {
    return this.labels.update(projectId, labelId, dto);
  }

  @ApiOperation({ summary: 'Delete a label (OWNER / ADMIN)' })
  @ApiResponse({ status: 204 })
  @Roles(Role.OWNER, Role.ADMIN)
  @HttpCode(204)
  @Delete(':labelId')
  async remove(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('labelId', ParseUUIDPipe) labelId: string,
  ): Promise<void> {
    await this.labels.remove(projectId, labelId);
  }
}

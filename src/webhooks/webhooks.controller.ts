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
import { WebhooksService } from './webhooks.service';
import { CreateWebhookDto } from './dto/create-webhook.dto';
import { UpdateWebhookDto } from './dto/update-webhook.dto';
import { WebhookResponseDto } from './dto/webhook-response.dto';

@ApiTags('webhooks')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ProjectMemberGuard)
@ProjectScope('project', 'projectId')
@Roles(Role.OWNER, Role.ADMIN)
@Controller('projects/:projectId/webhooks')
export class WebhooksController {
  constructor(private webhooks: WebhooksService) {}

  @ApiOperation({ summary: 'List webhook endpoints for a project' })
  @ApiResponse({ status: 200, type: [WebhookResponseDto] })
  @Get()
  findAll(
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<WebhookResponseDto[]> {
    return this.webhooks.findAll(projectId);
  }

  @ApiOperation({
    summary: 'Create a webhook endpoint',
    description:
      'Returns the signing secret once. Store it securely; it is never shown again.',
  })
  @ApiResponse({ status: 201, type: WebhookResponseDto })
  @Post()
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateWebhookDto,
  ): Promise<WebhookResponseDto> {
    return this.webhooks.create(projectId, dto);
  }

  @ApiOperation({ summary: 'Update a webhook endpoint' })
  @ApiResponse({ status: 200, type: WebhookResponseDto })
  @Patch(':webhookId')
  update(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
    @Body() dto: UpdateWebhookDto,
  ): Promise<WebhookResponseDto> {
    return this.webhooks.update(projectId, webhookId, dto);
  }

  @ApiOperation({ summary: 'Delete a webhook endpoint' })
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @Delete(':webhookId')
  async remove(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
  ): Promise<void> {
    await this.webhooks.remove(projectId, webhookId);
  }
}

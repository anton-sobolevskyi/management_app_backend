import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateWebhookDto } from './dto/create-webhook.dto';
import { UpdateWebhookDto } from './dto/update-webhook.dto';
import { WebhookResponseDto } from './dto/webhook-response.dto';

const PUBLIC_SELECT = {
  id: true,
  projectId: true,
  url: true,
  events: true,
  enabled: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class WebhooksService {
  constructor(private prisma: PrismaService) {}

  async create(
    projectId: string,
    dto: CreateWebhookDto,
  ): Promise<WebhookResponseDto> {
    this.assertHttpsInProduction(dto.url);

    const secret = randomBytes(32).toString('base64url');

    const row = await this.prisma.webhookEndpoint.create({
      data: {
        projectId,
        url: dto.url,
        secret,
        events: dto.events ?? [],
      },
    });

    return {
      id: row.id,
      projectId: row.projectId,
      url: row.url,
      events: row.events,
      enabled: row.enabled,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      secret, // only on create
    };
  }

  async findAll(projectId: string): Promise<WebhookResponseDto[]> {
    return this.prisma.webhookEndpoint.findMany({
      where: { projectId },
      select: PUBLIC_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async update(
    projectId: string,
    webhookId: string,
    dto: UpdateWebhookDto,
  ): Promise<WebhookResponseDto> {
    if (dto.url) {
      this.assertHttpsInProduction(dto.url);
    }

    const existing = await this.prisma.webhookEndpoint.findFirst({
      where: { id: webhookId, projectId },
    });
    if (!existing) {
      throw new NotFoundException('Webhook not found');
    }

    return this.prisma.webhookEndpoint.update({
      where: { id: webhookId },
      data: {
        ...(dto.url !== undefined ? { url: dto.url } : {}),
        ...(dto.events !== undefined ? { events: dto.events } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      },
      select: PUBLIC_SELECT,
    });
  }

  async remove(projectId: string, webhookId: string): Promise<void> {
    const { count } = await this.prisma.webhookEndpoint.deleteMany({
      where: { id: webhookId, projectId },
    });
    if (count === 0) {
      throw new NotFoundException('Webhook not found');
    }
  }

  private assertHttpsInProduction(url: string): void {
    if (
      process.env.NODE_ENV === 'production' &&
      !url.startsWith('https://')
    ) {
      throw new BadRequestException(
        'Webhook URL must use HTTPS in production',
      );
    }
  }
}

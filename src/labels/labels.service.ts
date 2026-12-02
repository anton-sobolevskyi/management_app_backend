import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateLabelDto } from './dto/create-label.dto';
import { UpdateLabelDto } from './dto/update-label.dto';
import { LabelResponseDto } from './dto/label-response.dto';

@Injectable()
export class LabelsService {
  constructor(private prisma: PrismaService) {}

  async create(
    projectId: string,
    dto: CreateLabelDto,
  ): Promise<LabelResponseDto> {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('name must not be empty');
    }

    try {
      return await this.prisma.label.create({
        data: {
          projectId,
          name,
          color: dto.color ?? null,
        },
      });
    } catch (err: unknown) {
      // Unique (projectId, name)
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code: string }).code === 'P2002'
      ) {
        throw new ConflictException('A label with this name already exists');
      }
      throw err;
    }
  }

  async findAll(projectId: string): Promise<LabelResponseDto[]> {
    return this.prisma.label.findMany({
      where: { projectId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async update(
    projectId: string,
    labelId: string,
    dto: UpdateLabelDto,
  ): Promise<LabelResponseDto> {
    const existing = await this.prisma.label.findFirst({
      where: { id: labelId, projectId },
    });
    if (!existing) {
      throw new NotFoundException('Label not found');
    }

    const data: { name?: string; color?: string | null } = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('name must not be empty');
      data.name = name;
    }
    if (dto.color !== undefined) {
      data.color = dto.color;
    }

    try {
      return await this.prisma.label.update({
        where: { id: labelId },
        data,
      });
    } catch (err: unknown) {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code: string }).code === 'P2002'
      ) {
        throw new ConflictException('A label with this name already exists');
      }
      throw err;
    }
  }

  async remove(projectId: string, labelId: string): Promise<void> {
    const { count } = await this.prisma.label.deleteMany({
      where: { id: labelId, projectId },
    });
    if (count === 0) {
      throw new NotFoundException('Label not found');
    }
  }

  /** Attach labels to a task. Labels must belong to the same project. */
  async attachToTask(
    projectId: string,
    taskId: string,
    labelIds: string[],
  ): Promise<LabelResponseDto[]> {
    if (labelIds.length === 0) return [];

    const uniqueIds = [...new Set(labelIds)];

    const labels = await this.prisma.label.findMany({
      where: { projectId, id: { in: uniqueIds } },
    });

    if (labels.length !== uniqueIds.length) {
      throw new BadRequestException(
        'One or more labels do not belong to this project',
      );
    }

    await this.prisma.taskLabel.createMany({
      data: uniqueIds.map((labelId) => ({ taskId, labelId })),
      skipDuplicates: true,
    });

    return this.prisma.label.findMany({
      where: { tasks: { some: { taskId } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async detachFromTask(
    projectId: string,
    taskId: string,
    labelId: string,
  ): Promise<void> {
    // Ensure the label belongs to the project (avoids cross-project leaks)
    const label = await this.prisma.label.findFirst({
      where: { id: labelId, projectId },
      select: { id: true },
    });
    if (!label) {
      throw new NotFoundException('Label not found');
    }

    const { count } = await this.prisma.taskLabel.deleteMany({
      where: { taskId, labelId },
    });
    if (count === 0) {
      throw new NotFoundException('Label is not attached to this task');
    }
  }
}

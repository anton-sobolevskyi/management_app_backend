import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ProjectExportEnvelopeDto {
  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty()
  exportedAt!: string;

  @ApiProperty()
  project!: Record<string, unknown>;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  members!: Record<string, unknown>[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  labels!: Record<string, unknown>[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  tasks!: Record<string, unknown>[];

  @ApiPropertyOptional({
    description: 'Attachment metadata only – binary content is not exported',
  })
  attachments?: Record<string, unknown>[];
}

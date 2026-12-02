import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WebhookResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  projectId!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({
    type: [String],
    description: 'Empty = subscribed to all project events',
  })
  events!: string[];

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiPropertyOptional({
    description:
      'Plaintext signing secret. Only present on the create response – store it now.',
  })
  secret?: string;
}

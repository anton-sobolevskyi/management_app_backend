import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export class CreateWebhookDto {
  @ApiProperty({
    example: 'https://example.com/hooks/management-app',
    description: 'HTTPS endpoint that will receive POST deliveries',
  })
  @IsUrl({ require_protocol: true, protocols: ['https', 'http'] })
  @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['task.created', 'task.assigned'],
    description:
      'Event names to subscribe to. Empty or omitted = all project events.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  events?: string[];
}

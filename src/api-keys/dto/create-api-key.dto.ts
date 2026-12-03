import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'CI pipeline', maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({
    example: '2027-01-01T00:00:00Z',
    description: 'Optional expiry. Omit for a non-expiring key.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  expiresAt?: string;
}

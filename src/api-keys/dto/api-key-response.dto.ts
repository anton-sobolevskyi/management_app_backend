import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApiKeyResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'CI pipeline' })
  name!: string;

  @ApiProperty({
    example: 'mgmt_a1b2c3d4',
    description: 'Display prefix of the key (not enough to authenticate)',
  })
  prefix!: string;

  @ApiPropertyOptional({ nullable: true })
  lastUsedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  expiresAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  revokedAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiPropertyOptional({
    description:
      'Full key including prefix. Only returned once on create – store it securely.',
    example: 'mgmt_a1b2c3d4e5f6…',
  })
  key?: string;
}

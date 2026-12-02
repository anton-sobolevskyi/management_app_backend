import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LabelResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  projectId!: string;

  @ApiProperty({ example: 'bug' })
  name!: string;

  @ApiPropertyOptional({ example: '#EF4444', nullable: true })
  color!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

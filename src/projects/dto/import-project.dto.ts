import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

class ImportProjectMetaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}

class ImportMemberUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;
}

class ImportMemberDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({ type: ImportMemberUserDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ImportMemberUserDto)
  user?: ImportMemberUserDto;
}

class ImportLabelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string | null;
}

class ImportCommentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  content!: string;
}

class ImportTaskLabelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;
}

class ImportTaskDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dueDate?: string | null;

  @ApiPropertyOptional({
    description: 'Original assignee user id from export – resolved via members',
  })
  @IsOptional()
  @IsString()
  assignedToId?: string | null;

  @ApiPropertyOptional({
    description: 'Explicit assignee email (overrides id lookup)',
  })
  @IsOptional()
  @IsString()
  assigneeEmail?: string;

  @ApiPropertyOptional({ type: [ImportTaskLabelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportTaskLabelDto)
  labels?: ImportTaskLabelDto[];

  @ApiPropertyOptional({ type: [ImportCommentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ImportCommentDto)
  comments?: ImportCommentDto[];
}

/**
 * Body for POST /projects/import – same shape as export (version 1),
 * with optional name override.
 */
export class ImportProjectDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @IsIn([1])
  version!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  exportedAt?: string;

  @ApiPropertyOptional({ type: ImportProjectMetaDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ImportProjectMetaDto)
  project?: ImportProjectMetaDto;

  /** Optional display name override for the new project. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ type: [ImportMemberDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ImportMemberDto)
  members?: ImportMemberDto[];

  @ApiPropertyOptional({ type: [ImportLabelDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ImportLabelDto)
  labels?: ImportLabelDto[];

  @ApiPropertyOptional({ type: [ImportTaskDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ImportTaskDto)
  tasks?: ImportTaskDto[];
}

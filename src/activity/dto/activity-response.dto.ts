import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ActivityActorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  email!: string;

  @ApiPropertyOptional({ nullable: true })
  avatarId!: string | null;
}

export class ActivityResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'task.created' })
  action!: string;

  @ApiProperty({ example: 'task' })
  resourceType!: string;

  @ApiPropertyOptional({ nullable: true })
  resourceId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  projectId!: string | null;

  @ApiPropertyOptional({
    description: 'Small JSON payload (status before/after, title, etc.)',
    nullable: true,
  })
  metadata!: unknown;

  @ApiProperty()
  createdAt!: Date;

  @ApiPropertyOptional({
    type: () => ActivityActorDto,
    nullable: true,
    description:
      'Null when the actor was deleted or the event is system-generated',
  })
  actor!: ActivityActorDto | null;
}

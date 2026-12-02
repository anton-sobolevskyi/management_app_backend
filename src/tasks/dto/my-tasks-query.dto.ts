import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { TaskStatus } from '../../generated/prisma/enums';

export enum MyTasksDueFilter {
  OVERDUE = 'overdue',
  TODAY = 'today',
  WEEK = 'week',
}

export class MyTasksQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    default: false,
    description: 'Also return tasks in status DONE',
  })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  includeDone?: boolean;

  @ApiPropertyOptional({
    enum: MyTasksDueFilter,
    description:
      'Due-date preset (UTC). overdue = dueDate < start of today; today = due today; week = due within the next 7 days (including today).',
  })
  @IsOptional()
  @IsEnum(MyTasksDueFilter)
  dueFilter?: MyTasksDueFilter;

  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;
}

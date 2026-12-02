import { ApiProperty } from '@nestjs/swagger';

export class MyTasksSummaryDto {
  @ApiProperty({
    description: 'Open tasks with dueDate before start of today (UTC)',
  })
  overdue!: number;

  @ApiProperty({ description: 'Open tasks due today (UTC)' })
  dueToday!: number;

  @ApiProperty({
    description: 'Open tasks due within the next 7 days including today (UTC)',
  })
  dueThisWeek!: number;

  @ApiProperty({ description: 'All open (non-DONE) tasks assigned to me' })
  open!: number;
}

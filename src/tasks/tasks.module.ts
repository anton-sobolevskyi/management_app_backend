import { Module } from '@nestjs/common';
import { TasksService } from './tasks.service';
import { DueDateReminderService } from './due-date-reminder.service';
import { ProjectTasksController } from './project-tasks.controller';
import { TasksController } from './tasks.controller';
import { MyTasksController } from './my-tasks.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({
  imports: [PrismaModule, AttachmentsModule],
  providers: [TasksService, DueDateReminderService],
  controllers: [ProjectTasksController, TasksController, MyTasksController],
  exports: [TasksService],
})
export class TasksModule {}

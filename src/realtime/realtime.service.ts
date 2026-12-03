import { Injectable, Logger } from '@nestjs/common';
import { Server } from 'socket.io';
import { projectRoom } from './realtime.events';

/**
 * Thin broadcaster used by domain services.
 * The gateway registers the Socket.IO server instance on init.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  setServer(server: Server): void {
    this.server = server;
  }

  emitToProject(projectId: string, event: string, payload: unknown): void {
    if (!this.server) {
      this.logger.debug(`Realtime server not ready – skipped ${event}`);
      return;
    }
    this.server.to(projectRoom(projectId)).emit(event, payload);
  }
}

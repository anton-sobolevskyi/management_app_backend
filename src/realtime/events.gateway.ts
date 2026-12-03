import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { getAllowedOrigins } from '../config/cors.config';
import { RealtimeService } from './realtime.service';
import {
  ClientEvents,
  ServerEvents,
  projectRoom,
} from './realtime.events';

type SocketUser = { userId: string; email: string };

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: getAllowedOrigins(),
    credentials: true,
  },
})
export class EventsGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(EventsGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private jwt: JwtService,
    private config: AppConfigService,
    private prisma: PrismaService,
    private realtime: RealtimeService,
  ) {}

  afterInit(server: Server): void {
    this.realtime.setServer(server);
    this.logger.log('Realtime gateway ready (namespace /realtime)');
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const user = await this.authenticate(client);
      client.data.user = user;
      this.logger.debug(`WS connected user=${user.userId} id=${client.id}`);
    } catch (err) {
      this.logger.debug(
        `WS auth failed id=${client.id}: ${(err as Error).message}`,
      );
      client.emit(ServerEvents.ERROR, { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage(ClientEvents.JOIN_PROJECT)
  async onJoinProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { projectId?: string },
  ): Promise<{ ok: boolean; projectId?: string; error?: string }> {
    const user = client.data.user as SocketUser | undefined;
    if (!user) {
      return { ok: false, error: 'Unauthorized' };
    }

    const projectId = body?.projectId;
    if (!projectId || typeof projectId !== 'string') {
      return { ok: false, error: 'projectId required' };
    }

    const membership = await this.prisma.projectMember.findFirst({
      where: {
        userId: user.userId,
        projectId,
        project: { deletedAt: null },
      },
      select: { id: true },
    });

    if (!membership) {
      return { ok: false, error: 'Project not found' };
    }

    await client.join(projectRoom(projectId));
    return { ok: true, projectId };
  }

  @SubscribeMessage(ClientEvents.LEAVE_PROJECT)
  async onLeaveProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { projectId?: string },
  ): Promise<{ ok: boolean }> {
    const projectId = body?.projectId;
    if (projectId && typeof projectId === 'string') {
      await client.leave(projectRoom(projectId));
    }
    return { ok: true };
  }

  private async authenticate(client: Socket): Promise<SocketUser> {
    const raw =
      (client.handshake.auth?.token as string | undefined) ??
      extractBearer(client.handshake.headers.authorization);

    if (!raw) {
      throw new Error('Missing token');
    }

    // API keys are not supported over WebSocket for now (short-lived JWT only).
    if (raw.startsWith('mgmt_')) {
      throw new Error('API keys are not accepted for WebSocket connections');
    }

    const payload = await this.jwt.verifyAsync<{
      sub: string;
      email: string;
      tv?: number;
    }>(raw, {
      secret: this.config.jwt.accessSecret,
      algorithms: ['HS256'],
    });

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null },
      select: { id: true, email: true, tokenVersion: true },
    });

    if (!user || (payload.tv ?? 0) !== user.tokenVersion) {
      throw new Error('Invalid token');
    }

    return { userId: user.id, email: user.email };
  }
}

function extractBearer(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  return header.slice(7).trim() || null;
}

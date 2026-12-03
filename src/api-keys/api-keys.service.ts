import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../common/utils/token-hash';
import { CreateApiKeyDto } from './dto/create-api-key.dto';
import { ApiKeyResponseDto } from './dto/api-key-response.dto';

const KEY_PREFIX = 'mgmt_';

const PUBLIC_SELECT = {
  id: true,
  name: true,
  prefix: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ApiKeysService {
  constructor(private prisma: PrismaService) {}

  async create(
    userId: string,
    dto: CreateApiKeyDto,
  ): Promise<ApiKeyResponseDto> {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('name must not be empty');
    }

    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
        throw new BadRequestException('expiresAt must be a future date');
      }
    }

    // mgmt_ + 32 bytes base64url ≈ 43 chars of entropy
    const rawSecret = randomBytes(32).toString('base64url');
    const rawKey = `${KEY_PREFIX}${rawSecret}`;
    const prefix = rawKey.slice(0, 12); // "mgmt_" + 7 chars

    const row = await this.prisma.apiKey.create({
      data: {
        userId,
        name,
        prefix,
        keyHash: hashToken(rawKey),
        expiresAt,
      },
      select: PUBLIC_SELECT,
    });

    return { ...row, key: rawKey };
  }

  async findAll(userId: string): Promise<ApiKeyResponseDto[]> {
    return this.prisma.apiKey.findMany({
      where: { userId, revokedAt: null },
      select: PUBLIC_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async revoke(userId: string, keyId: string): Promise<void> {
    const { count } = await this.prisma.apiKey.updateMany({
      where: { id: keyId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) {
      throw new NotFoundException('API key not found');
    }
  }

  /**
   * Resolve a raw Bearer token that looks like an API key.
   * Returns the same shape JwtStrategy puts on req.user, or null.
   */
  async authenticate(
    rawKey: string,
  ): Promise<{ userId: string; email: string } | null> {
    if (!rawKey.startsWith(KEY_PREFIX) || rawKey.length < 20) {
      return null;
    }

    const keyHash = hashToken(rawKey);
    const row = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      include: {
        user: {
          select: { id: true, email: true, deletedAt: true },
        },
      },
    });

    if (!row || row.revokedAt || row.user.deletedAt) {
      return null;
    }
    if (row.expiresAt && row.expiresAt <= new Date()) {
      return null;
    }

    // Best-effort last-used stamp; don't block the request on it.
    void this.prisma.apiKey
      .update({
        where: { id: row.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);

    return { userId: row.user.id, email: row.user.email };
  }
}

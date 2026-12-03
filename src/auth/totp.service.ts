import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { authenticator } from 'otplib';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { PasswordService } from './password.service';
import { AuthService, IssuedTokens } from './auth.service';
import { hashToken } from '../common/utils/token-hash';

authenticator.options = { window: 1 };

const TEMP_TOKEN_TTL_S = 5 * 60; // 5 minutes to finish 2FA
const ISSUER = 'ManagementApp';
const RECOVERY_CODE_COUNT = 10;

@Injectable()
export class TotpService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: AppConfigService,
    private passwords: PasswordService,
    private auth: AuthService,
  ) {}

  async status(userId: string): Promise<{
    enabled: boolean;
    enabledAt: Date | null;
    recoveryCodesRemaining: number;
  }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { totpEnabledAt: true },
    });
    if (!user) {
      throw new UnauthorizedException();
    }

    const recoveryCodesRemaining = user.totpEnabledAt
      ? await this.prisma.recoveryCode.count({
          where: { userId, usedAt: null },
        })
      : 0;

    return {
      enabled: user.totpEnabledAt !== null,
      enabledAt: user.totpEnabledAt,
      recoveryCodesRemaining,
    };
  }

  /**
   * Begin setup: store a pending secret (2FA not enabled until confirmed).
   * Overwrites any previous pending secret.
   */
  async setup(userId: string): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { email: true, totpEnabledAt: true },
    });
    if (!user) {
      throw new UnauthorizedException();
    }
    if (user.totpEnabledAt) {
      throw new BadRequestException('2FA is already enabled');
    }

    const secret = authenticator.generateSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpSecret: secret },
    });

    const otpauthUrl = authenticator.keyuri(user.email, ISSUER, secret);
    return { secret, otpauthUrl };
  }

  /**
   * Confirm the first valid code → enable 2FA and issue recovery codes.
   * Recovery codes are returned **once**.
   */
  async enable(
    userId: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { totpSecret: true, totpEnabledAt: true },
    });
    if (!user) {
      throw new UnauthorizedException();
    }
    if (user.totpEnabledAt) {
      throw new BadRequestException('2FA is already enabled');
    }
    if (!user.totpSecret) {
      throw new BadRequestException('Call /auth/2fa/setup first');
    }

    if (!authenticator.check(code, user.totpSecret)) {
      throw new UnauthorizedException('Invalid authenticator code');
    }

    const recoveryCodes = this.generateRecoveryCodes();

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { totpEnabledAt: new Date() },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: recoveryCodes.map((c) => ({
          userId,
          codeHash: hashToken(normalizeRecoveryCode(c)),
        })),
      }),
    ]);

    return { recoveryCodes };
  }

  async disable(
    userId: string,
    code: string,
    password: string,
  ): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { passwordHash: true, totpSecret: true, totpEnabledAt: true },
    });
    if (!user || !user.totpEnabledAt || !user.totpSecret) {
      throw new BadRequestException('2FA is not enabled');
    }

    const passwordOk = await this.passwords.verify(password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Invalid password');
    }
    if (!authenticator.check(code, user.totpSecret)) {
      throw new UnauthorizedException('Invalid authenticator code');
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { totpSecret: null, totpEnabledAt: null },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
    ]);
  }

  /**
   * Replace all recovery codes. Requires password + current TOTP.
   * New codes returned once.
   */
  async regenerateRecoveryCodes(
    userId: string,
    code: string,
    password: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { passwordHash: true, totpSecret: true, totpEnabledAt: true },
    });
    if (!user || !user.totpEnabledAt || !user.totpSecret) {
      throw new BadRequestException('2FA is not enabled');
    }

    const passwordOk = await this.passwords.verify(password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Invalid password');
    }
    if (!authenticator.check(code, user.totpSecret)) {
      throw new UnauthorizedException('Invalid authenticator code');
    }

    const recoveryCodes = this.generateRecoveryCodes();

    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: recoveryCodes.map((c) => ({
          userId,
          codeHash: hashToken(normalizeRecoveryCode(c)),
        })),
      }),
    ]);

    return { recoveryCodes };
  }

  /** After password login: either full tokens or a 2FA challenge. */
  async afterPasswordLogin(
    userId: string,
    email: string,
    tokenVersion: number,
  ): Promise<
    | IssuedTokens
    | { requires2fa: true; tempToken: string; expiresIn: number }
  > {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { totpEnabledAt: true },
    });

    if (!user?.totpEnabledAt) {
      return this.auth.login(userId, email, tokenVersion);
    }

    const tempToken = this.jwt.sign(
      { sub: userId, email, tv: tokenVersion, purpose: '2fa' },
      {
        secret: this.config.jwt.accessSecret,
        algorithm: 'HS256',
        expiresIn: TEMP_TOKEN_TTL_S,
      },
    );

    return {
      requires2fa: true,
      tempToken,
      expiresIn: TEMP_TOKEN_TTL_S,
    };
  }

  /**
   * Exchange temp token + TOTP **or** recovery code for a full session.
   * Recovery codes are single-use.
   */
  async verifyLogin(tempToken: string, code: string): Promise<IssuedTokens> {
    let payload: {
      sub: string;
      email: string;
      tv?: number;
      purpose?: string;
    };

    try {
      payload = await this.jwt.verifyAsync(tempToken, {
        secret: this.config.jwt.accessSecret,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired 2FA token');
    }

    if (payload.purpose !== '2fa') {
      throw new UnauthorizedException('Invalid or expired 2FA token');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null },
      select: {
        id: true,
        email: true,
        tokenVersion: true,
        totpSecret: true,
        totpEnabledAt: true,
      },
    });

    if (
      !user ||
      !user.totpEnabledAt ||
      !user.totpSecret ||
      (payload.tv ?? 0) !== user.tokenVersion
    ) {
      throw new UnauthorizedException('Invalid or expired 2FA token');
    }

    const trimmed = code.trim();
    const isTotp =
      /^\d{6}$/.test(trimmed) && authenticator.check(trimmed, user.totpSecret);

    if (!isTotp) {
      const used = await this.consumeRecoveryCode(user.id, trimmed);
      if (!used) {
        throw new UnauthorizedException('Invalid authenticator or recovery code');
      }
    }

    return this.auth.login(user.id, user.email, user.tokenVersion);
  }

  private generateRecoveryCodes(): string[] {
    const codes: string[] = [];
    for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
      // 8 bytes → 16 hex chars, formatted XXXX-XXXX-XXXX-XXXX style groups of 4
      const raw = randomBytes(8).toString('hex').toUpperCase();
      codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`);
    }
    return codes;
  }

  private async consumeRecoveryCode(
    userId: string,
    code: string,
  ): Promise<boolean> {
    const codeHash = hashToken(normalizeRecoveryCode(code));
    const { count } = await this.prisma.recoveryCode.updateMany({
      where: { userId, codeHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  }
}

function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

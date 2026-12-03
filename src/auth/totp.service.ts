import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { authenticator } from 'otplib';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { PasswordService } from './password.service';
import { AuthService, IssuedTokens } from './auth.service';

authenticator.options = { window: 1 };

const TEMP_TOKEN_TTL_S = 5 * 60; // 5 minutes to finish 2FA
const ISSUER = 'ManagementApp';

@Injectable()
export class TotpService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: AppConfigService,
    private passwords: PasswordService,
    private auth: AuthService,
  ) {}

  async status(userId: string): Promise<{ enabled: boolean; enabledAt: Date | null }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { totpEnabledAt: true },
    });
    if (!user) {
      throw new UnauthorizedException();
    }
    return {
      enabled: user.totpEnabledAt !== null,
      enabledAt: user.totpEnabledAt,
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

  /** Confirm the first valid code → enable 2FA. */
  async enable(userId: string, code: string): Promise<void> {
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

    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabledAt: new Date() },
    });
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

    await this.prisma.user.update({
      where: { id: userId },
      data: { totpSecret: null, totpEnabledAt: null },
    });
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

  /** Exchange temp token + TOTP code for a full session. */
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

    if (!authenticator.check(code, user.totpSecret)) {
      throw new UnauthorizedException('Invalid authenticator code');
    }

    return this.auth.login(user.id, user.email, user.tokenVersion);
  }
}

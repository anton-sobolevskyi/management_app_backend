import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { AppConfigService } from '../../config/app-config.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private prisma: PrismaService,
    config: AppConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.jwt.accessSecret,
      algorithms: ['HS256'],
    });
  }

  async validate(payload: {
    sub: string;
    email: string;
    tv?: number;
    purpose?: string;
  }) {
    // Short-lived 2FA challenge tokens must not unlock the API.
    if (payload.purpose === '2fa') {
      throw new UnauthorizedException('Complete 2FA verification first');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null },
      select: { id: true, email: true, tokenVersion: true },
    });

    if (!user) {
      throw new UnauthorizedException('User not found or deactivated');
    }

    // Tokens issued before versioning existed carry no `tv` (= version 0).
    if ((payload.tv ?? 0) !== user.tokenVersion) {
      throw new UnauthorizedException('Token is no longer valid');
    }

    return { userId: user.id, email: user.email };
  }
}

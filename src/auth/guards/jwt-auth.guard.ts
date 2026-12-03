import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { ApiKeysService } from '../../api-keys/api-keys.service';

/**
 * Accepts either a JWT access token or a personal API key in the
 * Authorization: Bearer header.
 *
 * API keys start with `mgmt_`. JWT validation is attempted first for anything
 * else; if Passport rejects it we try the API-key path before failing.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private apiKeys: ApiKeysService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.headers.authorization;

    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();

      if (token.startsWith('mgmt_')) {
        const user = await this.apiKeys.authenticate(token);
        if (!user) {
          throw new UnauthorizedException('Invalid or expired API key');
        }
        req.user = user;
        return true;
      }
    }

    // Fall through to passport-jwt
    return super.canActivate(context) as Promise<boolean>;
  }
}

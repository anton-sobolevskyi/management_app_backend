import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
  Response,
  HttpCode,
  UnauthorizedException,
  ParseUUIDPipe,
} from '@nestjs/common';
import type {
  Response as ExpressResponse,
  Request as ExpressRequest,
} from 'express';
import { Logger } from '@nestjs/common';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthService } from './auth.service';
import { TotpService } from './totp.service';
import { AccountRecoveryService } from './account-recovery.service';
import {
  ForgotPasswordDto,
  ResetPasswordDto,
  TokenDto,
} from './dto/account-recovery.dto';
import { RegisterDto } from './dto/register.dto';
import { LocalAuthGuard } from './guards/local-auth.guard';
import { ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { SessionResponseDto } from './dto/session-response.dto';
import {
  TotpCodeDto,
  TotpDisableDto,
  TotpVerifyLoginDto,
  TotpSetupResponseDto,
  TotpStatusResponseDto,
  TotpEnableResponseDto,
} from './dto/totp.dto';
import {
  SimpleThrottlerGuard,
  Throttle,
} from '../common/throttler/simple-throttler.guard';
import { TrustedOriginGuard } from '../common/guards/trusted-origin.guard';
import {
  REFRESH_COOKIE_NAME,
  getRefreshCookieOptions,
} from '../config/cookie.config';
import { AppConfigService } from '../config/app-config.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';

@Controller('auth')
@UseGuards(SimpleThrottlerGuard)
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private authService: AuthService,
    private recovery: AccountRecoveryService,
    private totp: TotpService,
    private config: AppConfigService,
  ) {}

  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, type: AuthResponseDto })
  @ApiResponse({ status: 409, description: 'Email already registered' })
  @Throttle({ limit: 5, windowMs: 60_000 })
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const { refreshToken, ...body } = await this.authService.register(dto);
    this.setRefreshCookie(res, refreshToken);
    // Best-effort and not awaited: a slow mail server must not slow sign-up
    void this.recovery.sendVerificationEmailTo(dto.email);
    return body;
  }

  @ApiOperation({
    summary: 'Request a password-reset e-mail',
    description:
      'Always answers 204, whether or not the address is registered, so it cannot be used to discover accounts.',
  })
  @ApiResponse({ status: 204 })
  @Throttle({
    limit: 5,
    windowMs: 60_000,
    perEmail: { limit: 3, windowMs: 60 * 60_000 },
  })
  @HttpCode(204)
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto): void {
    // Not awaited: the response time must not depend on whether the account
    // exists (a DB write and an SMTP round trip would give it away).
    void this.recovery.requestPasswordReset(dto.email).catch((err: Error) => {
      this.logger.warn(`Password reset e-mail failed: ${err.message}`);
    });
  }

  @ApiOperation({
    summary: 'Set a new password with the token from the reset e-mail',
    description:
      'Ends every session of the account (refresh tokens revoked, access tokens invalidated).',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  @Throttle({ limit: 10, windowMs: 60_000 })
  @HttpCode(204)
  @Post('reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.recovery.resetPassword(dto.token, dto.newPassword);
  }

  @ApiOperation({
    summary: 'Confirm the e-mail address with the e-mailed token',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  @Throttle({ limit: 10, windowMs: 60_000 })
  @HttpCode(204)
  @Post('verify-email')
  async verifyEmail(@Body() dto: TokenDto): Promise<void> {
    await this.recovery.verifyEmail(dto.token);
  }

  @ApiOperation({ summary: 'Send the verification e-mail again' })
  @ApiResponse({ status: 204 })
  @Throttle({ limit: 3, windowMs: 60 * 60_000 })
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Post('resend-verification')
  async resendVerification(@CurrentUser() user: AuthUser): Promise<void> {
    await this.recovery.sendVerificationEmail(user.userId);
  }

  @ApiOperation({
    summary: 'Login with email and password',
    description:
      'If 2FA is enabled, returns `{ requires2fa: true, tempToken }` instead of access tokens. Complete login via POST /auth/2fa/verify.',
  })
  @ApiResponse({ status: 200 })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @Throttle({
    limit: 10,
    windowMs: 60_000,
    perEmail: { limit: 20, windowMs: 15 * 60_000 },
  })
  @UseGuards(LocalAuthGuard)
  @HttpCode(200)
  @Post('login')
  async login(
    @Body() _body: LoginDto,
    @CurrentUser() user: AuthUser,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const result = await this.totp.afterPasswordLogin(
      user.userId,
      user.email,
      user.tokenVersion ?? 0,
    );

    if ('requires2fa' in result) {
      return result;
    }

    const { refreshToken, ...body } = result;
    this.setRefreshCookie(res, refreshToken);
    return body;
  }

  @ApiOperation({
    summary: 'Refresh access token using the refresh-token cookie',
    description:
      'Reads the HttpOnly `refreshToken` cookie (no Authorization header needed), rotates it and returns a new access token.',
  })
  @ApiResponse({ status: 200, type: AuthResponseDto })
  @ApiResponse({
    status: 401,
    description: 'Missing, invalid or reused refresh token',
  })
  @ApiResponse({ status: 403, description: 'Untrusted Origin' })
  @Throttle({ limit: 20, windowMs: 60_000 })
  @UseGuards(TrustedOriginGuard)
  @HttpCode(200)
  @Post('refresh')
  async refresh(
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

    if (!refreshToken) {
      throw new UnauthorizedException('No refresh token provided');
    }

    const { refreshToken: newRefreshToken, ...body } =
      await this.authService.refreshTokens(refreshToken);
    this.setRefreshCookie(res, newRefreshToken);
    return body;
  }

  @ApiOperation({ summary: 'Logout and clear refresh token' })
  @ApiResponse({ status: 201, description: 'Refresh cookie cleared' })
  @ApiResponse({ status: 403, description: 'Untrusted Origin' })
  @Throttle({ limit: 20, windowMs: 60_000 })
  @UseGuards(TrustedOriginGuard)
  @Post('logout')
  async logout(
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

    if (typeof refreshToken === 'string') {
      await this.authService.logout(refreshToken);
    }

    res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
    return { message: 'Logged out successfully' };
  }

  // ─────────────────────────────────────────────
  // Sessions
  // ─────────────────────────────────────────────

  @ApiOperation({
    summary: 'List active sessions',
    description:
      'Returns non-revoked, non-expired refresh-token rows for the current user. The token material is never exposed.',
  })
  @ApiResponse({ status: 200, type: [SessionResponseDto] })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  async listSessions(
    @CurrentUser() user: AuthUser,
    @Request() req: ExpressRequest,
  ): Promise<SessionResponseDto[]> {
    const currentRefresh =
      typeof req.cookies?.[REFRESH_COOKIE_NAME] === 'string'
        ? req.cookies[REFRESH_COOKIE_NAME]
        : undefined;
    return this.authService.listSessions(user.userId, currentRefresh);
  }

  @ApiOperation({
    summary: 'Revoke a single session',
    description:
      'Ends one device/session by its id. 404 if not found or not owned.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Delete('sessions/:id')
  async revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) sessionId: string,
  ): Promise<void> {
    await this.authService.revokeSession(user.userId, sessionId);
  }

  @ApiOperation({
    summary: 'Logout from every device',
    description:
      'Revokes all refresh tokens and bumps tokenVersion so existing access tokens become invalid immediately. Clears the current refresh cookie.',
  })
  @ApiResponse({ status: 204 })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Post('logout-all')
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<void> {
    await this.authService.logoutAll(user.userId);
    res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
  }

  // ─────────────────────────────────────────────
  // Two-factor authentication (TOTP)
  // ─────────────────────────────────────────────

  @ApiOperation({ summary: 'Whether 2FA is enabled for the current user' })
  @ApiResponse({ status: 200, type: TotpStatusResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('2fa/status')
  totpStatus(@CurrentUser() user: AuthUser) {
    return this.totp.status(user.userId);
  }

  @ApiOperation({
    summary: 'Start 2FA setup',
    description:
      'Returns a Base32 secret and otpauth URL. 2FA is not active until /auth/2fa/enable succeeds.',
  })
  @ApiResponse({ status: 200, type: TotpSetupResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('2fa/setup')
  totpSetup(@CurrentUser() user: AuthUser) {
    return this.totp.setup(user.userId);
  }

  @ApiOperation({
    summary: 'Enable 2FA',
    description:
      'Confirm a valid authenticator code. Returns 10 one-time recovery codes – store them securely.',
  })
  @ApiResponse({ status: 200, type: TotpEnableResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('2fa/enable')
  totpEnable(
    @CurrentUser() user: AuthUser,
    @Body() dto: TotpCodeDto,
  ): Promise<TotpEnableResponseDto> {
    return this.totp.enable(user.userId, dto.code);
  }

  @ApiOperation({
    summary: 'Disable 2FA',
    description: 'Requires current password and a valid authenticator code.',
  })
  @ApiResponse({ status: 204 })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Post('2fa/disable')
  async totpDisable(
    @CurrentUser() user: AuthUser,
    @Body() dto: TotpDisableDto,
  ): Promise<void> {
    await this.totp.disable(user.userId, dto.code, dto.password);
  }

  @ApiOperation({
    summary: 'Regenerate recovery codes',
    description:
      'Invalidates previous codes. Requires password + TOTP. New codes returned once.',
  })
  @ApiResponse({ status: 200, type: TotpEnableResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('2fa/recovery-codes')
  regenerateRecoveryCodes(
    @CurrentUser() user: AuthUser,
    @Body() dto: TotpDisableDto,
  ): Promise<TotpEnableResponseDto> {
    return this.totp.regenerateRecoveryCodes(
      user.userId,
      dto.code,
      dto.password,
    );
  }

  @ApiOperation({
    summary: 'Complete login with authenticator or recovery code',
    description:
      'Exchange the tempToken from POST /auth/login plus a TOTP code or recovery code for a full session.',
  })
  @ApiResponse({ status: 200, type: AuthResponseDto })
  @Throttle({ limit: 10, windowMs: 60_000 })
  @HttpCode(200)
  @Post('2fa/verify')
  async totpVerifyLogin(
    @Body() dto: TotpVerifyLoginDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<AuthResponseDto> {
    const { refreshToken, ...body } = await this.totp.verifyLogin(
      dto.tempToken,
      dto.code,
    );
    this.setRefreshCookie(res, refreshToken);
    return body;
  }

  private setRefreshCookie(res: ExpressResponse, token: string) {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      ...getRefreshCookieOptions(),
      maxAge: this.config.jwt.refreshTtlMs,
    });
  }
}

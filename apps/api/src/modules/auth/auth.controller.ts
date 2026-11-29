import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type MeResponse,
  meResponseSchema,
  passwordSignInSchema,
  pinSignInSchema,
  type SignInResponse,
  signInResponseSchema,
  type SignOutResponse,
  signOutResponseSchema,
} from '@ros/shared/schemas/auth';

import { parseBody } from '../../common/http/parse-body.js';
import {
  AuthService,
  type PasswordSignInInput,
  type PinSignInInput,
} from './auth.service.js';
import { type AuthUser } from './auth-user.js';
import { LOGIN_ATTEMPTS_PER_WINDOW, LOGIN_WINDOW_MS } from './limits.js';
import { LoginThrottlerGuard } from './login-throttler.guard.js';

/** What a sign-in or logout reads from the HTTP request. Keeps Express out. */
interface AuthRequest {
  ip?: string;
  headers: { 'user-agent'?: string | string[] };
}

function requestOf(request: AuthRequest): {
  ip: string | null;
  userAgent: string | null;
} {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip ?? null,
    userAgent: Array.isArray(userAgent)
      ? (userAgent[0] ?? null)
      : (userAgent ?? null),
  };
}

/**
 * The authentication routes. Sign-ins are public (they are how a session is
 * earned), guarded by the throttler per IP, and their bodies are parsed with
 * the shared schemas. `me` stays behind the global session guard: an expired
 * or missing session is a 401 in the one error shape. Logout is public so a
 * browser with a dead cookie can still end it cleanly.
 */
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Public()
  @Throttle({
    default: { limit: LOGIN_ATTEMPTS_PER_WINDOW, ttl: LOGIN_WINDOW_MS },
  })
  @UseGuards(LoginThrottlerGuard)
  @Post('pin')
  async signInByPin(
    @Body() body: unknown,
    @Req() request: AuthRequest,
  ): Promise<SignInResponse> {
    const input: PinSignInInput = parseBody(pinSignInSchema, body);
    const { ip, userAgent } = requestOf(request);
    return signInResponseSchema.parse(
      await this.auth.signInByPin({ ...input, ip, userAgent }),
    );
  }

  @Public()
  @Throttle({
    default: { limit: LOGIN_ATTEMPTS_PER_WINDOW, ttl: LOGIN_WINDOW_MS },
  })
  @UseGuards(LoginThrottlerGuard)
  @Post('password')
  async signInByPassword(
    @Body() body: unknown,
    @Req() request: AuthRequest,
  ): Promise<SignInResponse> {
    const input: PasswordSignInInput = parseBody(passwordSignInSchema, body);
    const { ip, userAgent } = requestOf(request);
    return signInResponseSchema.parse(
      await this.auth.signInByPassword({ ...input, ip, userAgent }),
    );
  }

  // @Can.Anyone() rather than a permission key: every signed-in user may know
  // who they are. The session guard has already required a session; the
  // authorization guard without a key would deny this route by default.
  @Can.Anyone()
  @Get('me')
  me(@CurrentUser() user: AuthUser): MeResponse {
    return meResponseSchema.parse({
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        branchId: user.branchId,
        // The till of the session (M3-6): the shift screens read it, and an
        // office sign-in answers null — the shift rules do not bind it.
        deviceId: user.deviceId,
        roles: user.roleKeys,
      },
    });
  }

  @Public()
  @Post('logout')
  async logout(): Promise<SignOutResponse> {
    return signOutResponseSchema.parse({ ended: await this.auth.signOut() });
  }
}

import {
  AuthenticationRegistry,
  SessionCookieProvider,
  type SessionRecord,
} from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';

import { type AuthUser } from './auth-user.js';

/**
 * Cookie-session authentication: the provider the global guard consults. The
 * store reads the user with the session, so validating a cookie costs one
 * query; a null here ends the session (revoked cookie, or a user who was
 * deactivated after signing in).
 */
@Injectable()
export class SessionAuth extends SessionCookieProvider<AuthUser> {
  constructor(
    @Inject(AuthenticationRegistry) registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected validate(session: SessionRecord): AuthUser | null {
    return session.extra ?? null;
  }
}

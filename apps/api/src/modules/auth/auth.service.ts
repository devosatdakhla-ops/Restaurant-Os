import { type IssuedSession, SignInService } from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';
import { devices, nodeSettings, sessions, users } from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { type CurrentUser } from '@ros/shared/schemas/auth';
import { and, eq, sql } from 'drizzle-orm';

import { DbContext } from '../../db/db-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  FIRST_LOCK_SECONDS,
  LOCK_THRESHOLD,
  MAX_LOCK_SECONDS,
  secondsRemaining,
} from './lockout.js';
import { pinLookupDigest, PinLookupKeyService } from './pin-lookup.js';
import { verifyPassword, verifyPin } from './secrets.js';

/** The part of the HTTP request sign-ins read. Keeps Express types out. */
export interface SignInRequest {
  ip?: string | null;
  userAgent?: string | null;
}

export interface PinSignInInput extends SignInRequest {
  pin: string;
  /** The till or screen the attempt came from: what wrong attempts lock (P5). */
  deviceId?: string;
}

export interface PasswordSignInInput extends SignInRequest {
  email: string;
  password: string;
}

/** Why a sign-in failed. Stable keys: the audit screen groups by them. */
type SignInFailure =
  | 'unknown_pin'
  | 'pin_mismatch'
  | 'device_locked'
  | 'unknown_email'
  | 'password_mismatch'
  | 'account_locked'
  | 'no_way_to_sign_in';

/**
 * Sign-in by PIN and by password, and the locks around them (plan §5.3):
 *
 * - password: the account locks itself after the 5th wrong attempt, 30 seconds,
 *   doubling to 15 minutes;
 * - PIN: a PIN alone names no account, so the wrong attempts count against the
 *   device the request came from (decision P5), with the same progression;
 * - every attempt, success or failure, writes one audit line;
 * - a verified identity becomes a session through the package's SignInService,
 *   which rotates the browser's old session and refuses foreign origins.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(SignInService) private readonly signInService: SignInService,
    @Inject(PinLookupKeyService) private readonly pinKeys: PinLookupKeyService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Signs a floor user in with a PIN alone. The cloud has no floor to sign: 404. */
  async signInByPin(input: PinSignInInput): Promise<{ user: CurrentUser }> {
    const node = await this.requireNode();
    const device =
      input.deviceId === undefined
        ? null
        : await this.introduceDevice(node.tenantId, input.deviceId);

    if (
      device !== null &&
      device.lockedUntil !== null &&
      device.lockedUntil > new Date()
    ) {
      await this.audit.log({
        tenantId: node.tenantId,
        action: AUDIT_ACTIONS.authSignInFailed,
        reason: 'device_locked',
        deviceId: device.id,
        ip: input.ip ?? null,
      });
      throw new AppError(
        ERROR_CODES.authDeviceLocked,
        'This device is locked for now',
        {
          details: { retryAfterSeconds: secondsRemaining(device.lockedUntil) },
        },
      );
    }

    const lookup = pinLookupDigest(input.pin, await this.pinKeys.get());
    const [user] = await this.db.db
      .select({
        id: users.id,
        branchId: users.branchId,
        displayName: users.displayName,
        email: users.email,
        pinHash: users.pinHash,
      })
      .from(users)
      .where(
        and(
          eq(users.tenantId, node.tenantId),
          eq(users.pinLookup, lookup),
          eq(users.isActive, true),
        ),
      )
      .limit(1);

    if (user === undefined || user.pinHash === null) {
      await this.recordPinFailure(
        node.tenantId,
        device,
        input,
        user === undefined ? 'unknown_pin' : 'no_way_to_sign_in',
      );
      throw invalidCredentials('Invalid PIN');
    }

    if (!(await verifyPin(user.pinHash, input.pin))) {
      await this.recordPinFailure(node.tenantId, device, input, 'pin_mismatch');
      throw invalidCredentials('Invalid PIN');
    }

    if (device !== null) {
      await this.db.db
        .update(devices)
        .set({
          failedPinAttempts: 0,
          lockedUntil: null,
          lastSeenAt: new Date(),
        })
        .where(eq(devices.id, device.id));
    }

    return this.issueSession(
      node.tenantId,
      user,
      'pin',
      input,
      device?.id ?? null,
    );
  }

  /** Signs a back-office user in with e-mail and password. */
  async signInByPassword(
    input: PasswordSignInInput,
  ): Promise<{ user: CurrentUser }> {
    const node = await this.requireNode();

    const [user] = await this.db.db
      .select({
        id: users.id,
        branchId: users.branchId,
        displayName: users.displayName,
        email: users.email,
        passwordHash: users.passwordHash,
        lockedUntil: users.lockedUntil,
      })
      .from(users)
      .where(
        and(
          eq(users.tenantId, node.tenantId),
          eq(users.email, input.email),
          eq(users.isActive, true),
        ),
      )
      .limit(1);

    // An unknown address and a wrong password answer the same, so no one can
    // map the accounts of a tenant from failed sign-ins.
    if (user === undefined || user.passwordHash === null) {
      await this.audit.log({
        tenantId: node.tenantId,
        action: AUDIT_ACTIONS.authSignInFailed,
        reason: user === undefined ? 'unknown_email' : 'no_way_to_sign_in',
        entityType: 'user',
        ip: input.ip ?? null,
      });
      throw invalidCredentials('Invalid e-mail or password');
    }

    if (user.lockedUntil !== null && user.lockedUntil > new Date()) {
      await this.audit.log({
        tenantId: node.tenantId,
        action: AUDIT_ACTIONS.authSignInFailed,
        actorUserId: user.id,
        reason: 'account_locked',
        entityType: 'user',
        entityId: user.id,
        ip: input.ip ?? null,
      });
      throw new AppError(
        ERROR_CODES.authAccountLocked,
        'This account is locked for now',
        {
          details: { retryAfterSeconds: secondsRemaining(user.lockedUntil) },
        },
      );
    }

    if (!(await verifyPassword(user.passwordHash, input.password))) {
      await this.recordPasswordFailure(
        node.tenantId,
        user.id,
        input,
        'password_mismatch',
      );
      throw invalidCredentials('Invalid e-mail or password');
    }

    await this.db.db
      .update(users)
      .set({
        failedPasswordAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return this.issueSession(node.tenantId, user, 'password', input, null);
  }

  /** Ends this browser's session. False when it had none: the cookie is cleared anyway. */
  async signOut(): Promise<boolean> {
    return this.signInService.signOut();
  }

  private async requireNode(): Promise<{
    tenantId: string;
    branchId: string | null;
  }> {
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);

    if (node?.tenantId === undefined || node.tenantId === null) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'The first-run setup has not been completed',
      );
    }
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  /**
   * The cloud's tenant of one e-mail (M4-1). The lookup crosses tenants, so
   * an address resolves to exactly one account or none: the users service of
   * a cloud refuses a second tenant holding the same address, and a second
   * row here — possible only through a path that bypassed it — is refused
   * like any other sign-in failure, never resolved silently. An address that
   * matches nobody is audited under no tenant (audit rows belong to one),
   * and the login throttler still caps the attempts.
   */
  private async tenantOfEmail(
    input: PasswordSignInInput,
  ): Promise<{ tenantId: string; branchId: null }> {
    const rows = await this.db.db
      .select({
        id: users.id,
        tenantId: users.tenantId,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(and(eq(users.email, input.email), eq(users.isActive, true)))
      .limit(2);

    const [first] = rows;
    if (
      rows.length !== 1 ||
      first === undefined ||
      first.passwordHash === null
    ) {
      // The audit row belongs to one tenant, so an unknown address has a line
      // only when a tenant exists to hold it; the login throttler caps the
      // attempts either way. Ambiguity (two rows) is refused, never resolved.
      const tenantId = first?.tenantId ?? (await this.firstTenantId());
      if (tenantId !== null) {
        await this.audit.log({
          tenantId,
          action: AUDIT_ACTIONS.authSignInFailed,
          reason: rows.length > 1 ? 'no_way_to_sign_in' : 'unknown_email',
          entityType: 'user',
          entityId: first?.id ?? null,
          ip: input.ip ?? null,
        });
      }
      throw invalidCredentials('Invalid e-mail or password');
    }
    return { tenantId: first.tenantId, branchId: null };
  }

  /** The tenant the setup bound first, for an audit line with nowhere else to go. */
  private async firstTenantId(): Promise<string | null> {
    const [row] = await this.db.db
      .select({ tenantId: nodeSettings.tenantId })
      .from(nodeSettings)
      .limit(1);
    return row?.tenantId ?? null;
  }

  /**
   * The device of a PIN sign-in, introduced by itself when unknown (a screen
   * that has not been named in settings yet). A device id of another tenant is
   * ignored, and the request goes on without a device to lock.
   */
  private async introduceDevice(
    tenantId: string,
    deviceId: string,
  ): Promise<Device | null> {
    await this.db.db
      .insert(devices)
      .values({ id: deviceId, tenantId })
      .onConflictDoNothing({ target: devices.id });
    const [device] = await this.db.db
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId), eq(devices.tenantId, tenantId)))
      .limit(1);
    return device ?? null;
  }

  /** Counts a wrong PIN against the device, and locks it when the count reaches the threshold. */
  private async recordPinFailure(
    tenantId: string,
    device: Device | null,
    input: SignInRequest,
    reason: SignInFailure,
  ): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      if (device !== null) {
        await tx
          .update(devices)
          .set({
            failedPinAttempts: sql`${devices.failedPinAttempts} + 1`,
            lockedUntil: sql`case
              when ${devices.failedPinAttempts} + 1 >= ${LOCK_THRESHOLD}
              then now() + make_interval(secs => least(
                ${FIRST_LOCK_SECONDS} * power(2, ${devices.failedPinAttempts} + 1 - ${LOCK_THRESHOLD}),
                ${MAX_LOCK_SECONDS}))
              else ${devices.lockedUntil} end`,
          })
          .where(eq(devices.id, device.id));
      }
      await this.audit.log(
        {
          tenantId,
          action: AUDIT_ACTIONS.authSignInFailed,
          reason,
          deviceId: device?.id ?? null,
          ip: input.ip ?? null,
        },
        tx,
      );
    });
  }

  /** Counts a wrong password against the account, and locks it when the count reaches the threshold. */
  private async recordPasswordFailure(
    tenantId: string,
    userId: string,
    input: SignInRequest,
    reason: SignInFailure,
  ): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          failedPasswordAttempts: sql`${users.failedPasswordAttempts} + 1`,
          lockedUntil: sql`case
            when ${users.failedPasswordAttempts} + 1 >= ${LOCK_THRESHOLD}
            then now() + make_interval(secs => least(
              ${FIRST_LOCK_SECONDS} * power(2, ${users.failedPasswordAttempts} + 1 - ${LOCK_THRESHOLD}),
              ${MAX_LOCK_SECONDS}))
            else ${users.lockedUntil} end`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
      await this.audit.log(
        {
          tenantId,
          action: AUDIT_ACTIONS.authSignInFailed,
          actorUserId: userId,
          reason,
          entityType: 'user',
          entityId: userId,
          ip: input.ip ?? null,
        },
        tx,
      );
    });
  }

  /** Turns the verified identity into a cookie session, and writes the success line. */
  private async issueSession(
    tenantId: string,
    user: {
      id: string;
      branchId: string | null;
      displayName: string;
      email: string | null;
    },
    method: 'pin' | 'password',
    input: SignInRequest,
    deviceId: string | null,
  ): Promise<{ user: CurrentUser }> {
    const issued: IssuedSession = await this.signInService.signIn(user.id, {
      method,
      metadata: {
        tenantId,
        branchId: user.branchId,
        kind: method,
        ...(deviceId === null ? {} : { deviceId }),
      },
    });

    const [row] = await this.db.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.tokenHash, issued.session.id))
      .limit(1);

    await this.audit.log({
      tenantId,
      actorUserId: user.id,
      action: AUDIT_ACTIONS.authSignedIn,
      entityType: 'user',
      entityId: user.id,
      sessionId: row?.id ?? null,
      deviceId,
      ip: input.ip ?? null,
    });

    return {
      user: {
        ...profileOf(user, deviceId),
        roles: await this.roleKeysOf(user.id),
      },
    };
  }

  private async roleKeysOf(userId: string): Promise<string[]> {
    const result = await this.db.db.execute(sql`
      select coalesce(array_agg(r.key order by r.key), '{}') as "roleKeys"
      from user_roles ur
      join roles r on r.id = ur.role_id
      where ur.user_id = ${userId}
    `);
    const row = result.rows[0] as { roleKeys: string[] } | undefined;
    return row?.roleKeys ?? [];
  }
}

/** A row of the `devices` table, as sign-in uses it. */
type Device = typeof devices.$inferSelect;

function invalidCredentials(message: string): AppError {
  return new AppError(ERROR_CODES.authInvalidCredentials, message);
}

function profileOf(
  user: {
    id: string;
    branchId: string | null;
    displayName: string;
    email: string | null;
  },
  deviceId: string | null,
): Omit<CurrentUser, 'roles'> {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    branchId: user.branchId,
    deviceId,
  };
}

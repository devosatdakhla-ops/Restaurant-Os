import { type SessionRecord, type SessionStore } from '@nestjs/authentication';
import { type Db, sessions } from '@ros/db';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { type AuthUser } from './auth-user.js';

/**
 * The session store over the `sessions` table, for both engines (PGlite in a
 * branch, PostgreSQL in the cloud). It implements the `SessionStore` contract
 * of `@nestjs/authentication`, whose rules shape the SQL:
 *
 * - every operation is one statement keyed by the token hash, so a touch never
 *   resurrects a deleted session and two deletes resolve `true` exactly once;
 * - `touchSession()` moves `last_seen_at` forward only, in a conditional write;
 * - the user is read in the same query (`extra`), so validating a cookie costs
 *   one read;
 * - `metadata` round-trips verbatim, and `mfa` has its own column.
 *
 * The store is a plain class, not an `@Injectable()`: the module provides it
 * through a factory, and the contract suite constructs it directly.
 */
export class DrizzleSessionStore implements SessionStore {
  constructor(private readonly db: Db) {}

  async getSession(id: string): Promise<SessionRecord | undefined> {
    // One read joins the user, the role keys and the permission keys: the
    // provider takes `extra` as it is. An inactive user leaves the JOIN empty,
    // which ends the session. The permission rows fan the result out (one row
    // per permission), so both aggregates dedupe with `distinct`.
    const result = await this.db.execute(sql`
      select
        s.token_hash as "tokenHash",
        s.user_id as "userId",
        -- Raw rows reach this method without the drivers' date parsing, so the
        -- engine difference (PGlite hands back text) is closed here: epoch
        -- milliseconds as text, rebuilt into Dates below.
        floor(extract(epoch from s.created_at) * 1000)::text as "createdAtMs",
        floor(extract(epoch from s.last_seen_at) * 1000)::text as "lastActiveAtMs",
        floor(extract(epoch from s.expires_at) * 1000)::text as "expiresAtMs",
        s.mfa as "mfa",
        s.metadata,
        u.tenant_id as "tenantId",
        u.branch_id as "branchId",
        u.display_name as "displayName",
        u.email,
        u.is_active as "isActive",
        coalesce(array_agg(distinct r.key) filter (where r.key is not null), '{}') as "roleKeys",
        coalesce(array_agg(distinct rp.permission) filter (where rp.permission is not null), '{}') as "permissionKeys"
      from sessions s
      join users u on u.id = s.user_id and u.is_active
      left join user_roles ur on ur.user_id = u.id
      left join roles r on r.id = ur.role_id
      left join role_permissions rp on rp.role_id = ur.role_id
      where s.token_hash = ${id} and s.revoked_at is null
      group by s.token_hash, s.user_id, s.created_at, s.last_seen_at, s.expires_at, s.mfa, s.metadata, u.id
    `);
    const row = result.rows[0] as RawRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  async createSession(record: SessionRecord): Promise<void> {
    const { tenantId, kind, deviceId } = sessionMetadataOf(record);
    await this.db.insert(sessions).values({
      id: uuidv7(),
      tenantId,
      userId: record.userId,
      deviceId,
      kind,
      tokenHash: record.id,
      mfa: record.mfa ?? null,
      metadata: record.metadata ?? {},
      createdAt: record.createdAt,
      lastSeenAt: record.lastActiveAt,
      expiresAt: record.expiresAt,
    });
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // One conditional write: forward only, and never on a revoked row.
    await this.db
      .update(sessions)
      .set({ lastSeenAt: lastActiveAt })
      .where(
        and(
          eq(sessions.tokenHash, id),
          lt(sessions.lastSeenAt, lastActiveAt),
          isNull(sessions.revokedAt),
        ),
      );
  }

  async deleteSession(id: string): Promise<boolean> {
    // One statement, and the row count: two concurrent deletes resolve `true`
    // exactly once, which is what keeps a rotation from outliving a revocation.
    // Raw SQL because the same call runs on two drivers with different builders.
    const result = await this.db.execute(
      sql`delete from sessions where token_hash = ${id} returning id`,
    );
    return result.rows.length > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.db
      .select({
        tokenHash: sessions.tokenHash,
        userId: sessions.userId,
        createdAt: sessions.createdAt,
        lastActiveAt: sessions.lastSeenAt,
        expiresAt: sessions.expiresAt,
        mfa: sessions.mfa,
        metadata: sessions.metadata,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

    return rows.map((row) => ({
      id: row.tokenHash,
      userId: row.userId,
      createdAt: row.createdAt,
      lastActiveAt: row.lastActiveAt,
      expiresAt: row.expiresAt,
      mfa: row.mfa ?? undefined,
      metadata: metadataOf(row.metadata),
    }));
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }
}

/** What a sign-in must carry in the session metadata for the row to be complete. */
interface SessionColumns {
  tenantId: string;
  kind: 'pin' | 'password';
  deviceId: string | null;
}

function sessionMetadataOf(record: SessionRecord): SessionColumns {
  const metadata = (record.metadata ?? {}) as Record<string, unknown>;
  const tenantId = metadata['tenantId'];
  if (typeof tenantId !== 'string') {
    throw new Error('A session cannot be created without metadata.tenantId');
  }
  const kind = metadata['kind'] === 'pin' ? 'pin' : 'password';
  const deviceId = metadata['deviceId'];
  return {
    tenantId,
    kind,
    deviceId: typeof deviceId === 'string' ? deviceId : null,
  };
}

interface RawRow {
  tokenHash: string;
  userId: string;
  createdAtMs: string;
  lastActiveAtMs: string;
  expiresAtMs: string;
  mfa: string | null;
  metadata: unknown;
  tenantId: string;
  branchId: string | null;
  displayName: string;
  email: string | null;
  isActive: boolean;
  roleKeys: string[];
  permissionKeys: string[];
}

/** Optional fields come back absent, never null: an empty bag is no bag. */
function metadataOf(metadata: unknown): Record<string, unknown> | undefined {
  if (
    metadata !== null &&
    typeof metadata === 'object' &&
    Object.keys(metadata).length === 0
  ) {
    return undefined;
  }
  return (metadata as Record<string, unknown> | null) ?? undefined;
}

/** Builds the record with its `extra`: the user the same query read. */
function toRecord(row: RawRow): SessionRecord {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>;
  const deviceId = metadata['deviceId'];
  const user: AuthUser = {
    id: row.userId,
    tenantId: row.tenantId,
    branchId: row.branchId,
    deviceId: typeof deviceId === 'string' ? deviceId : null,
    displayName: row.displayName,
    email: row.email,
    isActive: row.isActive,
    roleKeys: row.roleKeys,
    permissionKeys: row.permissionKeys,
  };
  return {
    id: row.tokenHash,
    userId: row.userId,
    createdAt: dateOf(row.createdAtMs),
    lastActiveAt: dateOf(row.lastActiveAtMs),
    expiresAt: dateOf(row.expiresAtMs),
    mfa: row.mfa === null ? undefined : (row.mfa as 'pending' | 'verified'),
    metadata: metadataOf(row.metadata),
    extra: user,
  };
}

/** Epoch milliseconds that crossed the wire as text, rebuilt into a Date. */
function dateOf(epochMs: string): Date {
  return new Date(Number(epochMs));
}

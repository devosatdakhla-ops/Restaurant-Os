import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  type Db,
  devices,
  nodeSettings,
  sessions,
  users,
} from '@ros/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  CASHIER_PIN,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const PIN_URL = '/api/v1/auth/pin';
const PASSWORD_URL = '/api/v1/auth/password';

/** The cookie of the last sign-in, and the database, shared by the ordered steps. */
let app: INestApplication;
let db: Db;
let fixtures: AuthFixtures;
let cookie: string;

function cookiesOf(response: { headers: Record<string, unknown> }): string[] {
  const raw = response.headers['set-cookie'] as unknown;
  if (Array.isArray(raw)) {
    return raw.map(String);
  }
  return raw === undefined ? [] : [String(raw)];
}

async function lastAuditReason(): Promise<string | null> {
  const [row] = await db
    .select({ reason: auditLogs.reason })
    .from(auditLogs)
    .where(eq(auditLogs.action, 'auth.sign_in_failed'))
    .orderBy(sql`${auditLogs.createdAt} desc`)
    .limit(1);
  return row?.reason ?? null;
}

describe('authentication and sessions', () => {
  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('guards every route: /auth/me without a session answers 401 in the error shape', async () => {
    const response = await api(app).get('/api/v1/auth/me').expect(401);

    expect(response.body).toEqual({
      error: { code: 'auth.unauthenticated', message: expect.any(String) },
    });
  });

  it('signs a cashier in by PIN alone, and the cookie is strict and HttpOnly', async () => {
    const response = await api(app)
      .post(PIN_URL)
      .send({ pin: CASHIER_PIN, deviceId: fixtures.deviceId })
      .expect(201);

    const cookies = cookiesOf(response);
    expect(cookies).toHaveLength(1);
    cookie = cookies[0]!;
    // Branch server on plain HTTP (plan §9.2): no `__Host-` prefix and no
    // Secure, but HttpOnly and SameSite=Strict as the plan requires.
    expect(cookie).toMatch(/^sid=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Secure');

    expect(response.body).toEqual({
      user: {
        id: fixtures.cashierId,
        displayName: 'هدى الكاشير',
        email: null,
        branchId: fixtures.branchId,
        deviceId: fixtures.deviceId,
        roles: ['cashier'],
      },
    });
  });

  it('answers /auth/me from the cookie, with the user read with the session', async () => {
    const me = await api(app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookie)
      .expect(200);

    expect(me.body.user).toMatchObject({
      id: fixtures.cashierId,
      roles: ['cashier'],
      // صندوقُ الجلسة يُقرأ مع الجلسة لا من نسخةٍ قديمة (M3-6).
      deviceId: fixtures.deviceId,
    });
  });

  it('stores the session row with its kind, device and request metadata', async () => {
    const [row] = await db
      .select({
        kind: sessions.kind,
        deviceId: sessions.deviceId,
        metadata: sessions.metadata,
      })
      .from(sessions)
      .orderBy(sql`${sessions.createdAt} desc`)
      .limit(1);

    expect(row).toMatchObject({
      kind: 'pin',
      deviceId: fixtures.deviceId,
      metadata: {
        tenantId: fixtures.tenantId,
        kind: 'pin',
        ip: expect.any(String),
      },
    });
  });

  it('writes one audit line for the successful sign-in', async () => {
    const [row] = await db
      .select({
        action: auditLogs.action,
        actorUserId: auditLogs.actorUserId,
        sessionId: auditLogs.sessionId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.action, 'auth.signed_in'))
      .orderBy(sql`${auditLogs.createdAt} desc`)
      .limit(1);

    expect(row).toMatchObject({ actorUserId: fixtures.cashierId });
    expect(row?.sessionId).not.toBeNull();
  });

  it('signs management in by e-mail and password, normalizing the address', async () => {
    const response = await api(app)
      .post(PASSWORD_URL)
      .send({ email: OWNER_EMAIL.toUpperCase(), password: OWNER_PASSWORD })
      .expect(201);

    expect(response.body.user).toMatchObject({
      id: fixtures.ownerId,
      email: OWNER_EMAIL,
      roles: ['owner'],
      // دخولُ المكتب بلا جهازٍ: الورديةُ لا تربطه (M3-6).
      deviceId: null,
    });
    cookie = cookiesOf(response)[0]!;
  });

  it('rejects a wrong PIN with the generic code, whatever the digits', async () => {
    const first = await api(app)
      .post(PIN_URL)
      .send({ pin: '9999' })
      .expect(401);
    const second = await api(app)
      .post(PIN_URL)
      .send({ pin: '0000' })
      .expect(401);

    // One code, one message, no details: a wrong PIN names no account (P5).
    expect(first.body.error.code).toBe('auth.invalid_credentials');
    expect(first.body).toEqual(second.body);
    expect(await lastAuditReason()).toBe('unknown_pin');
  });

  it('rejects a wrong password with the same generic code', async () => {
    const response = await api(app)
      .post(PASSWORD_URL)
      .send({ email: OWNER_EMAIL, password: 'not-the-password' })
      .expect(401);

    expect(response.body.error.code).toBe('auth.invalid_credentials');
    expect(await lastAuditReason()).toBe('password_mismatch');
  });

  it('locks the device after five wrong PINs, and even the right one waits', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await api(app)
        .post(PIN_URL)
        .send({ pin: '0000', deviceId: fixtures.deviceId })
        .expect(401);
    }

    // The lock belongs to the device (P5), so the cashier's own correct PIN is
    // refused from that device until the lock passes.
    const locked = await api(app)
      .post(PIN_URL)
      .send({ pin: CASHIER_PIN, deviceId: fixtures.deviceId })
      .expect(401);

    expect(locked.body.error.code).toBe('auth.device_locked');
    expect(locked.body.error.details).toEqual({
      retryAfterSeconds: expect.any(Number),
    });
    expect(locked.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(30);
    expect(await lastAuditReason()).toBe('device_locked');

    // The same wrong PIN from nowhere in particular (no device named) is not
    // locked: it is one more unknown PIN, counted by the throttler alone.
    await api(app).post(PIN_URL).send({ pin: '0000' }).expect(401);
    expect(await lastAuditReason()).toBe('unknown_pin');

    await db
      .update(devices)
      .set({ failedPinAttempts: 0, lockedUntil: null })
      .where(eq(devices.id, fixtures.deviceId));
  });

  it('locks the account after five wrong passwords, until the lock passes', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await api(app)
        .post(PASSWORD_URL)
        .send({ email: OWNER_EMAIL, password: 'not-the-password' })
        .expect(401);
    }

    const locked = await api(app)
      .post(PASSWORD_URL)
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(401);

    expect(locked.body.error.code).toBe('auth.account_locked');
    expect(locked.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(30);

    // A wrong address never says "locked": it says the generic words, so no
    // one can map the accounts of a tenant from failed sign-ins.
    await api(app)
      .post(PASSWORD_URL)
      .send({ email: 'stranger@test.local', password: 'whatever-it-is' })
      .expect(401);
    expect(await lastAuditReason()).toBe('unknown_email');

    await db
      .update(users)
      .set({ failedPasswordAttempts: 0, lockedUntil: null })
      .where(eq(users.id, fixtures.ownerId));
  });

  it('refuses a sign-in posted from a foreign origin, and accepts a trusted one', async () => {
    await api(app)
      .post(PIN_URL)
      .set('Origin', 'https://evil.example')
      .send({ pin: CASHIER_PIN })
      .expect(403);

    const trusted = await api(app)
      .post(PIN_URL)
      .set('Origin', 'http://localhost:5173')
      .send({ pin: CASHIER_PIN })
      .expect(201);
    cookie = cookiesOf(trusted)[0]!;
  });

  it('ends the session on logout, and the old cookie stops working', async () => {
    const signOut = await api(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .expect(201);

    expect(signOut.body).toEqual({ ended: true });
    await api(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(401);

    // Logging out again without a session still answers cleanly.
    const again = await api(app).post('/api/v1/auth/logout').expect(201);
    expect(again.body).toEqual({ ended: false });
  });

  it('answers 401 once the user is deactivated, ending the session', async () => {
    const signIn = await api(app)
      .post(PIN_URL)
      .send({ pin: CASHIER_PIN })
      .expect(201);
    const activeCookie = cookiesOf(signIn)[0]!;
    await api(app)
      .get('/api/v1/auth/me')
      .set('Cookie', activeCookie)
      .expect(200);

    await db
      .update(users)
      .set({ isActive: false })
      .where(eq(users.id, fixtures.cashierId));
    await api(app)
      .get('/api/v1/auth/me')
      .set('Cookie', activeCookie)
      .expect(401);

    await db
      .update(users)
      .set({ isActive: true })
      .where(eq(users.id, fixtures.cashierId));
  });

  it('answers setup.required before the first-run setup is done', async () => {
    await db.delete(nodeSettings);
    try {
      const response = await api(app)
        .post(PIN_URL)
        .send({ pin: CASHIER_PIN })
        .expect(409);
      expect(response.body.error.code).toBe('setup.required');
    } finally {
      await db.insert(nodeSettings).values({
        id: 1,
        tenantId: fixtures.tenantId,
        branchId: fixtures.branchId,
        mode: 'standalone',
      });
    }
  });
});

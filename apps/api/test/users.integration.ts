import type { INestApplication } from '@nestjs/common';
import { auditLogs, type Db } from '@ros/db';
import { BUILT_IN_ROLE_KEYS } from '@ros/shared/permissions';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const USERS_URL = '/api/v1/users';
const ROLES_URL = '/api/v1/roles';

/**
 * The people of the branch (M1-9): the list, the creation with one way to
 * sign in, the edit with its roles, the PIN reset — every route behind
 * `users.write`, every answer free of secrets, and every write with its
 * audit line that says the PIN changed, never what it became.
 */
describe('the users API', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let ownerCookie: string;
  let managerCookie: string;
  let cashierCookie: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  /** The cookie of the last sign-in. */
  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    return String(first);
  }

  async function signInByPassword(): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    return cookieOf(response);
  }

  async function signInByPin(pin: string): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin })
      .expect(201);
    return cookieOf(response);
  }

  /** The audit lines of one user, oldest first. */
  async function auditLinesOf(entityId: string): Promise<string[]> {
    const rows = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, entityId))
      .orderBy(asc(auditLogs.createdAt));
    return rows.map((row) => row.action);
  }

  it('keeps the floor and the branch manager out of the people', async () => {
    await api(app).get(USERS_URL).set('Cookie', cashierCookie).expect(403);
    await api(app).get(USERS_URL).set('Cookie', managerCookie).expect(403);
    await api(app).get(ROLES_URL).set('Cookie', cashierCookie).expect(403);
  });

  it('answers the owner with the people and their roles, and no secret', async () => {
    const response = await api(app)
      .get(USERS_URL)
      .set('Cookie', ownerCookie)
      .expect(200);

    // The fixtures seed one user for every built-in role.
    expect(response.body.length).toBe(BUILT_IN_ROLE_KEYS.length);
    const owner = response.body.find(
      (row: { email: string | null }) => row.email === OWNER_EMAIL,
    );
    expect(owner).toMatchObject({
      displayName: 'سليم المالك',
      isActive: true,
      roleKeys: ['owner'],
    });
    expect(JSON.stringify(response.body)).not.toContain('password');
    expect(JSON.stringify(response.body)).not.toContain('pinHash');
  });

  it('reads the built-in roles with their permission keys, for the display', async () => {
    const response = await api(app)
      .get(ROLES_URL)
      .set('Cookie', ownerCookie)
      .expect(200);

    expect(response.body.length).toBe(BUILT_IN_ROLE_KEYS.length);
    const cashier = response.body.find(
      (role: { key: string }) => role.key === 'cashier',
    );
    expect(cashier?.isSystem).toBe(true);
    expect(cashier?.permissions).toContain('orders.create');
    expect(cashier?.permissions).not.toContain('users.write');
  });

  it('creates a floor user with a PIN and writes the audit line', async () => {
    const response = await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'سعاد الكاشير الثانية',
        pin: '9988',
        roleKeys: ['cashier'],
      })
      .expect(201);

    expect(response.body).toMatchObject({
      displayName: 'سعاد الكاشير الثانية',
      email: null,
      isActive: true,
      roleKeys: ['cashier'],
    });
    expect(JSON.stringify(response.body)).not.toContain('9988');

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toEqual(['users.user_created']);
  });

  it('refuses a second e-mail, a second PIN, and a body with no way to sign in', async () => {
    await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'مكرر',
        email: OWNER_EMAIL,
        password: 'long-enough-1',
        roleKeys: ['owner'],
      })
      .expect(409);
    await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'مكرر بالرمز',
        pin: ROLE_PINS.cashier,
        roleKeys: ['cashier'],
      })
      .expect(409);
    await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({ displayName: 'بلا دخول', roleKeys: ['cashier'] })
      .expect(400);
  });

  it('edits the name and the roles with one PATCH, and deactivates', async () => {
    const created = await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({ displayName: 'عامل المطبخ', pin: '7788', roleKeys: ['kitchen'] })
      .expect(201);

    const edited = await api(app)
      .patch(`${USERS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'عامل المطبخ الأول',
        roleKeys: ['kitchen', 'cashier'],
      })
      .expect(200);
    expect(edited.body).toMatchObject({
      displayName: 'عامل المطبخ الأول',
      // The answer's roles are in the built-in order, not the request's.
      roleKeys: ['cashier', 'kitchen'],
    });

    const deactivated = await api(app)
      .patch(`${USERS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ isActive: false })
      .expect(200);
    expect(deactivated.body.isActive).toBe(false);

    // A deactivated user cannot sign in, whatever the right PIN.
    const signIn = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: '7788' })
      .expect(401);
    expect(signIn.body.error.code).toBe('auth.invalid_credentials');

    const lines = await auditLinesOf(created.body.id);
    expect(lines).toEqual([
      'users.user_created',
      'users.user_updated',
      'users.user_updated',
    ]);
  });

  it('resets a PIN: the old one stops working and the new one signs in', async () => {
    const created = await api(app)
      .post(USERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'كاشير الوردية الثانية',
        pin: '6655',
        roleKeys: ['cashier'],
      })
      .expect(201);

    // The first PIN signs in, until the reset.
    await api(app).post('/api/v1/auth/pin').send({ pin: '6655' }).expect(201);

    const reset = await api(app)
      .post(`${USERS_URL}/${created.body.id}/pin/reset`)
      .set('Cookie', ownerCookie)
      .send({ pin: '3344' })
      .expect(200);
    expect(JSON.stringify(reset.body)).not.toContain('3344');

    await api(app).post('/api/v1/auth/pin').send({ pin: '6655' }).expect(401);
    const freshSignIn = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: '3344' })
      .expect(201);
    expect(freshSignIn.body.user.displayName).toBe('كاشير الوردية الثانية');

    const lines = await auditLinesOf(created.body.id);
    // The two sign-ins ride the same entity: the old PIN's last stand, and
    // the new one's first. The reset line says the PIN changed, no values.
    expect(lines).toEqual([
      'users.user_created',
      'auth.signed_in',
      'users.pin_reset',
      'auth.signed_in',
    ]);
  });

  it('answers a foreign id like a missing one', async () => {
    const response = await api(app)
      .patch(`${USERS_URL}/01234567-89ab-cdef-0123-456789abcdef`)
      .set('Cookie', ownerCookie)
      .send({ isActive: false })
      .expect(404);
    expect(response.body.error.code).toBe('users.not_found');
  });
});

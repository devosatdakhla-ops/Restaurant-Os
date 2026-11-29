import type { INestApplication } from '@nestjs/common';
import { type Db, rolePermissions, roles, users } from '@ros/db';
import {
  BUILT_IN_ROLES,
  permissionsOfBuiltInRole,
  type RoleKey,
} from '@ros/shared/permissions';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { hashPassword } from '../src/modules/auth/secrets.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';
import { ProbeRoutesModule } from './helpers/probe-routes.module.js';

/**
 * The permission matrix end to end (M0-8): the roles the tenant got, the keys
 * the session read for a user of each role, and the guard's answers — allow,
 * 403 in the unified shape, 401 when anonymous, and no route without a check.
 */
describe('the permission matrix on real routes', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;

  beforeAll(async () => {
    app = await createTestApp([ProbeRoutesModule]);
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  /** Signs a role's user in and returns the session cookie. */
  async function signInAs(role: RoleKey): Promise<string> {
    const response =
      role === 'owner'
        ? await api(app)
            .post('/api/v1/auth/password')
            .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
        : await api(app)
            .post('/api/v1/auth/pin')
            .send({ pin: ROLE_PINS[role] });
    expect(response.status, role).toBe(201);
    const cookies = response.headers['set-cookie'];
    const raw = Array.isArray(cookies) ? cookies[0] : cookies;
    return String(raw);
  }

  it('gives a new tenant the five roles with the permissions of plan §5.4', async () => {
    const rows = await db
      .select({ key: roles.key, permission: rolePermissions.permission })
      .from(rolePermissions)
      .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
      .where(eq(roles.tenantId, fixtures.tenantId));

    const byRole = new Map<string, string[]>();
    for (const row of rows) {
      const list = byRole.get(row.key) ?? [];
      list.push(row.permission);
      byRole.set(row.key, list);
    }

    expect(byRole.size).toBe(BUILT_IN_ROLES.length);
    for (const role of BUILT_IN_ROLES) {
      expect([...(byRole.get(role.key) ?? [])].sort(), role.key).toEqual(
        [...role.permissions].sort(),
      );
    }
  });

  for (const role of BUILT_IN_ROLES) {
    it(`reads the session of a ${role.key} with exactly its role's keys`, async () => {
      const cookie = await signInAs(role.key);
      const response = await api(app)
        .get('/api/v1/probe/whoami')
        .set('Cookie', cookie)
        .expect(200);

      expect(response.body).toEqual({
        roleKeys: [role.key],
        permissionKeys: [...permissionsOfBuiltInRole(role.key)].sort(),
      });
    });
  }

  it('answers 401 in the unified shape when an anonymous caller asks a checked route', async () => {
    const response = await api(app)
      .get('/api/v1/probe/orders-void')
      .expect(401);

    expect(response.body).toEqual({
      error: { code: 'auth.unauthenticated', message: expect.any(String) },
    });
  });

  it('denies a signed-in cashier a manager permission with 403 in the unified shape', async () => {
    const cookie = await signInAs('cashier');
    const response = await api(app)
      .get('/api/v1/probe/orders-void')
      .set('Cookie', cookie)
      .expect(403);

    expect(response.body).toEqual({
      error: { code: 'http.forbidden', message: expect.any(String) },
    });
  });

  it('lets a branch manager through the route the cashier was denied', async () => {
    const cookie = await signInAs('branch_manager');
    await api(app)
      .get('/api/v1/probe/orders-void')
      .set('Cookie', cookie)
      .expect(200);
  });

  it('keeps sync.manage the owner alone: the global manager answers 403', async () => {
    const cookie = await signInAs('global_manager');
    await api(app)
      .get('/api/v1/probe/sync-manage')
      .set('Cookie', cookie)
      .expect(403);
  });

  it('lets the owner through the owner-only route', async () => {
    const cookie = await signInAs('owner');
    await api(app)
      .get('/api/v1/probe/sync-manage')
      .set('Cookie', cookie)
      .expect(200);
  });

  it('denies a route that declares no check, even signed in', async () => {
    const cookie = await signInAs('kitchen');
    const response = await api(app)
      .get('/api/v1/probe/no-check')
      .set('Cookie', cookie)
      .expect(403);

    expect(response.body.error.code).toBe('http.forbidden');
  });

  it('answers 401 on the unchecked route when anonymous', async () => {
    await api(app).get('/api/v1/probe/no-check').expect(401);
  });

  it('passes a public route with no session at all', async () => {
    await api(app).get('/api/v1/probe/open').expect(200);
  });

  it('holds nothing for a user without any role, and passes no checked route', async () => {
    // The guard's blind spot to close by test: a user the matrix never
    // reached. Their session must read empty bags, and every key denies them.
    const id = uuidv7();
    await db.insert(users).values({
      id,
      tenantId: fixtures.tenantId,
      branchId: null,
      displayName: 'بلا دور',
      email: 'roleless@test.local',
      passwordHash: await hashPassword('roleless-password-1'),
    });

    const signIn = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: 'roleless@test.local', password: 'roleless-password-1' })
      .expect(201);
    const cookies = signIn.headers['set-cookie'];
    const cookie = String(Array.isArray(cookies) ? cookies[0] : cookies);

    const who = await api(app)
      .get('/api/v1/probe/whoami')
      .set('Cookie', cookie)
      .expect(200);
    expect(who.body).toEqual({ roleKeys: [], permissionKeys: [] });

    await api(app)
      .get('/api/v1/probe/orders-void')
      .set('Cookie', cookie)
      .expect(403);
  });
});

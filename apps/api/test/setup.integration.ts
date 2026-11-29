import type { INestApplication } from '@nestjs/common';
import { roles } from '@ros/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const STATUS_URL = '/api/v1/setup/status';
const SETUP_URL = '/api/v1/setup';

const BODY = {
  restaurantName: 'مطعم الاختبار',
  branchName: 'الفرع الوحيد',
  branchCode: 'T1',
  owner: {
    displayName: 'مالك الاختبار',
    email: 'owner@setup.local',
    password: 'setup-owner-password',
  },
};

/**
 * The first-run setup (M0-11): the server binds to a restaurant once, and
 * the owner it creates can sign in by password right away.
 */
describe('the first-run setup', () => {
  let app: INestApplication | undefined;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('answers a fresh server as not completed', async () => {
    const response = await api(app).get(STATUS_URL).expect(200);

    expect(response.body).toEqual({ completed: false });
  });

  it('refuses to sign in before a restaurant exists', async () => {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: BODY.owner.email, password: BODY.owner.password })
      .expect(409);

    expect(response.body.error.code).toBe('setup.required');
  });

  it('creates the tenant, the branch, the built-in roles and the owner in one run', async () => {
    const response = await api(app).post(SETUP_URL).send(BODY).expect(201);

    expect(response.body).toEqual({
      tenantId: expect.any(String),
      branchId: expect.any(String),
      ownerId: expect.any(String),
    });

    const db = app!.get(DbContext, { strict: false }).db;
    const rows = await db
      .select({ key: roles.key })
      .from(roles)
      .where(eq(roles.isSystem, true));
    expect(rows.map((row) => row.key).sort()).toEqual([
      'accountant',
      'branch_manager',
      'cashier',
      'global_manager',
      'kitchen',
      'owner',
      'stockkeeper',
      'waiter',
    ]);
  });

  it('answers completed after the setup', async () => {
    const response = await api(app).get(STATUS_URL).expect(200);

    expect(response.body).toEqual({ completed: true });
  });

  it('refuses to run twice with 409 setup.completed, and adds no roles', async () => {
    const response = await api(app).post(SETUP_URL).send(BODY).expect(409);

    expect(response.body).toEqual({
      error: { code: 'setup.completed', message: expect.any(String) },
    });

    const db = app!.get(DbContext, { strict: false }).db;
    const rows = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.isSystem, true));
    expect(rows).toHaveLength(8);
  });

  it('lets the owner the setup created sign in by password', async () => {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: BODY.owner.email, password: BODY.owner.password })
      .expect(201);

    expect(response.body.user).toMatchObject({
      displayName: BODY.owner.displayName,
      roles: ['owner'],
    });
  });

  it('refuses a malformed body with the validation code', async () => {
    const response = await api(app)
      .post(SETUP_URL)
      .send({ ...BODY, branchCode: 'too long and wrong!' })
      .expect(400);

    expect(response.body.error.code).toBe('validation.failed');
  });
});

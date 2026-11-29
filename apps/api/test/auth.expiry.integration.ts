import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import { CASHIER_PIN, seedAuthFixtures } from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

/**
 * Session expiry, on short lifetimes this file sets for itself before the app
 * reads the environment: the idle timeout dies without activity, and the
 * absolute lifetime dies even with it (plan §5.3).
 */
process.env.SESSION_IDLE_TTL = '1s';
process.env.SESSION_ABSOLUTE_TTL = '2s';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('session expiry', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    const db = app.get(DbContext, { strict: false }).db;
    await seedAuthFixtures(db);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('ends a session that idles past its idle timeout', async () => {
    const signIn = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: CASHIER_PIN })
      .expect(201);
    const cookie = signIn.headers['set-cookie'] as unknown as string[];

    await api(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    await wait(1_200);
    const response = await api(app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookie)
      .expect(401);

    expect(response.body.error.code).toBe('auth.unauthenticated');
  });

  it('ends a session at its absolute lifetime even while it stays active', async () => {
    const signIn = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: CASHIER_PIN })
      .expect(201);
    const cookie = signIn.headers['set-cookie'] as unknown as string[];

    // Activity slides the idle deadline, but never the absolute one.
    await wait(500);
    await api(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    await wait(1_600);
    await api(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
  });
});

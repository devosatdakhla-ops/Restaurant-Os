import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { LOGIN_ATTEMPTS_PER_WINDOW } from '../src/modules/auth/limits.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  CASHIER_PIN,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

/**
 * The per-IP limit on the login routes (plan §5.3), in its own app so the
 * counter of the other files' requests stays out of the way. Wrong attempts
 * only: the throttle is the outer net around the lockouts, which do the
 * precise work per device and per account.
 */
describe('login routes answer 429 once one IP asks too often', () => {
  let app: INestApplication;
  let fixtures: AuthFixtures;

  beforeAll(async () => {
    app = await createTestApp();
    const db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('lets the first attempts pass, then refuses the IP for the rest of the window', async () => {
    for (let attempt = 0; attempt < LOGIN_ATTEMPTS_PER_WINDOW; attempt += 1) {
      await api(app).post('/api/v1/auth/pin').send({ pin: '0000' }).expect(401);
    }

    const refused = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: '0000' })
      .expect(429);
    expect(refused.body.error.code).toBe('rate_limited');

    // The limit is per route: the password route still answers normally.
    await api(app)
      .post('/api/v1/auth/password')
      .send({ email: 'nobody@test.local', password: 'whatever-it-is' })
      .expect(401);
  });

  it('answers 429 for the PIN route even with valid credentials, until the window passes', async () => {
    const refused = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: CASHIER_PIN, deviceId: fixtures.deviceId })
      .expect(429);
    expect(refused.body.error.code).toBe('rate_limited');
  });
});

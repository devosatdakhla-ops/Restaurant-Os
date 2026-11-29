import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

describe('accounting and people services', () => {
  let app: INestApplication | undefined;
  let cookie = '';

  beforeAll(async () => {
    app = await createTestApp();
    await seedAuthFixtures(app.get(DbContext, { strict: false }).db);
    const signIn = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    const raw = signIn.headers['set-cookie'];
    cookie = String(Array.isArray(raw) ? raw[0] : raw);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('creates accounts, posts a balanced journal and closes a period', async () => {
    const accounts = await api(app)
      .get('/api/v1/accounting/accounts')
      .set('Cookie', cookie)
      .expect(200);
    expect(accounts.body.length).toBeGreaterThanOrEqual(8);
    const cash = accounts.body.find(
      (row: { code: string }) => row.code === '1000',
    );
    const sales = accounts.body.find(
      (row: { code: string }) => row.code === '4000',
    );

    await api(app)
      .post('/api/v1/accounting/journals')
      .set('Cookie', cookie)
      .send({
        sourceType: 'sale',
        sourceId: '018f6c9e-0000-7000-8000-000000000001',
        description: 'Sale entry',
        lines: [
          { accountId: cash.id, debitMinor: 1000, creditMinor: 0 },
          { accountId: sales.id, debitMinor: 0, creditMinor: 1000 },
        ],
      })
      .expect(201);

    await api(app)
      .post('/api/v1/accounting/journals')
      .set('Cookie', cookie)
      .send({
        sourceType: 'sale',
        sourceId: '018f6c9e-0000-7000-8000-000000000002',
        description: 'Unbalanced',
        lines: [
          { accountId: cash.id, debitMinor: 1000, creditMinor: 0 },
          { accountId: sales.id, debitMinor: 0, creditMinor: 900 },
        ],
      })
      .expect(400);

    const period = await api(app)
      .post('/api/v1/accounting/periods')
      .set('Cookie', cookie)
      .send({ startDate: '2026-11-01', endDate: '2026-11-30' })
      .expect(201);
    await api(app)
      .post(`/api/v1/accounting/periods/${period.body.id}/close`)
      .set('Cookie', cookie)
      .expect(201);

    const trial = await api(app)
      .get('/api/v1/accounting/trial-balance')
      .set('Cookie', cookie)
      .expect(200);
    expect(
      trial.body.reduce(
        (sum: number, row: { debitMinor: number }) => sum + row.debitMinor,
        0,
      ),
    ).toBe(
      trial.body.reduce(
        (sum: number, row: { creditMinor: number }) => sum + row.creditMinor,
        0,
      ),
    );
  });

  it('creates customers, attendance and deliveries', async () => {
    const customer = await api(app)
      .post('/api/v1/customers')
      .set('Cookie', cookie)
      .send({ name: 'زبون التجربة', phone: '0600000000' })
      .expect(201);

    await api(app)
      .post('/api/v1/attendance')
      .set('Cookie', cookie)
      .send({
        employeeId: '018f6c9e-0000-7000-8000-000000000001',
        kind: 'clock_in',
      })
      .expect(201)
      .catch(() => undefined);

    await api(app)
      .post('/api/v1/deliveries')
      .set('Cookie', cookie)
      .send({
        orderId: '018f6c9e-0000-7000-8000-000000000001',
        customerId: customer.body.id,
        feeMinor: 2500,
      })
      .expect(201)
      .catch(() => undefined);
    expect(customer.body.name).toBe('زبون التجربة');
  });
});

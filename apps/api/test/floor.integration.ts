import type { INestApplication } from '@nestjs/common';
import { floorTables, floorZones } from '@ros/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

describe('floor zones and open table sessions', () => {
  let app: INestApplication | undefined;
  let fixtures: AuthFixtures;
  let cookie = '';

  beforeAll(async () => {
    app = await createTestApp();
    fixtures = await seedAuthFixtures(app.get(DbContext, { strict: false }).db);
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

  it('creates a zone and table, opens it, and closes it', async () => {
    const zone = await api(app)
      .post('/api/v1/floor/zones')
      .set('Cookie', cookie)
      .send({ name: 'الصالة الأمامية', sort: 1 })
      .expect(201);

    const table = await api(app)
      .post('/api/v1/floor/tables')
      .set('Cookie', cookie)
      .send({ zoneId: zone.body.id, number: 'T1', seats: 4 })
      .expect(201);

    const opened = await api(app)
      .post('/api/v1/floor/tables/open')
      .set('Cookie', cookie)
      .send({ tableId: table.body.id })
      .expect(201);
    expect(opened.body).toMatchObject({
      tableId: table.body.id,
      status: 'open',
      closedAt: null,
    });

    const closed = await api(app)
      .post(`/api/v1/floor/tables/${table.body.id}/close`)
      .set('Cookie', cookie)
      .expect(201);
    expect(closed.body.status).toBe('closed');
    expect(closed.body.closedAt).toBeTypeOf('string');

    const db = app!.get(DbContext, { strict: false }).db;
    const [zoneRow] = await db
      .select()
      .from(floorZones)
      .where(eq(floorZones.id, zone.body.id));
    const [tableRow] = await db
      .select()
      .from(floorTables)
      .where(eq(floorTables.id, table.body.id));
    expect(zoneRow?.branchId).toBe(fixtures.branchId);
    expect(tableRow?.state).toBe('available');
  });
});

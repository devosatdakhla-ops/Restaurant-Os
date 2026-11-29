import type { INestApplication } from '@nestjs/common';
import { inventoryBalances } from '@ros/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

describe('inventory receive, issue and weighted cost', () => {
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

  it('receives stock, computes weighted cost and rejects negative balance', async () => {
    const unit = await api(app)
      .post('/api/v1/inventory/units')
      .set('Cookie', cookie)
      .send({ code: 'kg', name: { ar: 'كيلوغرام' }, baseFactor: 1 })
      .expect(201);

    const material = await api(app)
      .post('/api/v1/inventory/materials')
      .set('Cookie', cookie)
      .send({ name: { ar: 'طماطم' }, unitId: unit.body.id, reorderLevel: 2 })
      .expect(201);

    await api(app)
      .post('/api/v1/inventory/receive')
      .set('Cookie', cookie)
      .send({ materialId: material.body.id, quantity: 10, unitCostMinor: 100 })
      .expect(201);
    await api(app)
      .post('/api/v1/inventory/receive')
      .set('Cookie', cookie)
      .send({ materialId: material.body.id, quantity: 10, unitCostMinor: 300 })
      .expect(201);

    const moved = await api(app)
      .post('/api/v1/inventory/move')
      .set('Cookie', cookie)
      .send({ materialId: material.body.id, kind: 'issue', quantity: 5 })
      .expect(201);
    expect(moved.body.quantity).toBe(15);

    await api(app)
      .post('/api/v1/inventory/move')
      .set('Cookie', cookie)
      .send({ materialId: material.body.id, kind: 'issue', quantity: 20 })
      .expect(400);

    const db = app!.get(DbContext, { strict: false }).db;
    const [row] = await db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.materialId, material.body.id));
    expect(row?.quantity).toBe('15.0000');
    expect(row?.averageCostMinor).toBe(200);

    const supplier = await api(app)
      .post('/api/v1/inventory/suppliers')
      .set('Cookie', cookie)
      .send({ name: 'مورد الخضار' })
      .expect(201);
    const purchase = await api(app)
      .post('/api/v1/inventory/purchase-orders')
      .set('Cookie', cookie)
      .send({
        supplierId: supplier.body.id,
        lines: [
          {
            materialId: material.body.id,
            quantity: 5,
            unitCostMinor: 400,
          },
        ],
      })
      .expect(201);
    await api(app)
      .post(`/api/v1/inventory/purchase-orders/${purchase.body.id}/receive`)
      .set('Cookie', cookie)
      .expect(201);
    const afterPurchase = await api(app)
      .get('/api/v1/inventory/materials')
      .set('Cookie', cookie)
      .expect(200);
    const received = afterPurchase.body.find(
      (row: { id: string }) => row.id === material.body.id,
    );
    expect(received.quantity).toBe(20);
    expect(received.averageCostMinor).toBe(250);
  });
});

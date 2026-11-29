import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';
import { DATABASE_KIND } from './helpers/test-database.js';

describe('GET /api/v1/health', () => {
  let app: INestApplication | undefined;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('answers ok and reports the database as up', async () => {
    const response = await api(app).get('/api/v1/health').expect(200);

    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body).toEqual({
      status: 'ok',
      database: { kind: DATABASE_KIND, status: 'up' },
      role: 'branch',
    });
  });

  // Runs last: it closes the database for the rest of this file.
  it('answers 503 and reports the database as down once it is unreachable', async () => {
    if (!app) {
      throw new Error('Test app was not started');
    }
    await app.get(DbContext, { strict: false }).close();

    const response = await api(app).get('/api/v1/health').expect(503);

    expect(response.body).toEqual({
      status: 'down',
      database: { kind: DATABASE_KIND, status: 'down' },
      role: 'branch',
    });
  });
});

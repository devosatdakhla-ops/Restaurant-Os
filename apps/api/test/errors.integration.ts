import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { api } from './helpers/api.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';
import { TestErrorsModule } from './helpers/test-errors.module.js';

describe('error responses', () => {
  let app: INestApplication | undefined;

  beforeAll(async () => {
    app = await createTestApp([TestErrorsModule]);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('turns an AppError into the stable error shape with its mapped status', async () => {
    const response = await api(app)
      .get('/api/v1/test-errors/app-error')
      .expect(400);

    expect(response.body).toEqual({
      error: {
        code: 'validation.failed',
        message: 'Invalid input',
        details: [{ path: 'qty' }],
      },
    });
  });

  it('hides an unmapped error code behind a generic 500', async () => {
    const response = await api(app)
      .get('/api/v1/test-errors/unmapped-code')
      .expect(500);

    expect(response.body).toEqual({
      error: { code: 'internal.unexpected', message: 'Internal error' },
    });
  });

  it('never leaks the message of an unexpected exception', async () => {
    const response = await api(app)
      .get('/api/v1/test-errors/generic')
      .expect(500);

    expect(response.body.error.code).toBe('internal.unexpected');
    expect(JSON.stringify(response.body)).not.toContain('database password');
  });

  it('gives an unknown route a stable code', async () => {
    const response = await api(app).get('/api/v1/does-not-exist').expect(404);

    expect(response.body.error.code).toBe('route.not_found');
  });

  it('gives a framework HttpException a stable code', async () => {
    const response = await api(app).get('/api/v1/test-errors/http').expect(403);

    expect(response.body).toEqual({
      error: { code: 'http.forbidden', message: 'Not allowed here' },
    });
  });
});

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/** HTTP client bound to a test app. Fails loudly if the app did not start. */
export function api(app: INestApplication | undefined) {
  if (!app) {
    throw new Error('Test app was not started');
  }
  return request(app.getHttpServer());
}

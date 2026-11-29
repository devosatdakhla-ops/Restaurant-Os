import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { auditLogs, type Db } from '@ros/db';
import { asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const UPLOADS_URL = '/api/v1/uploads';

/** A solid-colour PNG of the given size: small, and exactly what the editor sends. */
async function pngOf(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 80, b: 40 },
    },
  })
    .png()
    .toBuffer();
}

/**
 * An uncompressed PNG past the 2 MB the server accepts, but under the memory
 * guard the route holds: the server must answer `upload.too_large` in its own
 * code, not the memory guard's.
 */
async function oversizedPng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 1200,
      height: 1200,
      channels: 3,
      background: { r: 10, g: 10, b: 10 },
    },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();
}

/**
 * The uploads API (M1-5): the server checks the size and the kind itself,
 * stores every image as WebP under `DATA_DIR/uploads`, answers with the URL
 * the screens carry, and writes the audit line of the new asset — a stored
 * image with no line is a story the archive must never tell.
 */
describe('the uploads API', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let ownerCookie: string;
  let cashierCookie: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  /** The cookie of the last sign-in. */
  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    return String(first);
  }

  async function signInByPassword(): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    return cookieOf(response);
  }

  async function signInByPin(pin: string): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin })
      .expect(201);
    return cookieOf(response);
  }

  /** The path the server stores a file under, from its answer. */
  function storedPath(fileName: string): string {
    return join(process.env.DATA_DIR ?? './data', 'uploads', fileName);
  }

  it('stores a sent PNG as a WebP file, and answers its URL', async () => {
    const source = await pngOf(300, 200);
    const response = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', source, {
        filename: 'dish.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(response.body).toMatchObject({
      fileName: expect.stringMatching(/\.webp$/),
      url: expect.stringContaining('/api/v1/uploads/'),
      bytes: expect.any(Number),
      width: 300,
      height: 200,
    });
    expect(response.body.bytes).toBeGreaterThan(0);

    // The file is on the disk, and its bytes are a WebP container.
    const path = storedPath(response.body.fileName);
    expect(existsSync(path)).toBe(true);
    const stored = await readFile(path);
    expect(stored.subarray(0, 4).toString('latin1')).toBe('RIFF');
    expect(stored.subarray(8, 12).toString('latin1')).toBe('WEBP');

    // The write wrote its line, pointing at the file it stored.
    const [line] = await db
      .select({ action: auditLogs.action, diff: auditLogs.diff })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, response.body.fileName))
      .orderBy(asc(auditLogs.createdAt))
      .limit(1);
    expect(line?.action).toBe('settings.upload_created');
    expect(line?.diff).toMatchObject({
      after: { bytes: response.body.bytes, width: 300, height: 200 },
    });
  });

  it('scales a big image down to the bound the screens expect', async () => {
    const source = await pngOf(2000, 1500);
    const response = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', source, {
        filename: 'photo.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(response.body.width).toBeLessThanOrEqual(1024);
    expect(response.body.height).toBeLessThanOrEqual(1024);
    expect(response.body.width).toBe(1024);
    expect(response.body.height).toBe(768);
  });

  it('serves the stored image back as WebP', async () => {
    const source = await pngOf(64, 64);
    const created = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', source, {
        filename: 'small.png',
        contentType: 'image/png',
      })
      .expect(201);

    const response = await api(app)
      .get(created.body.url)
      .set('Cookie', cashierCookie)
      .expect(200);

    expect(response.headers['content-type']).toBe('image/webp');
    // The bytes on the answer are the bytes the server stored.
    const stored = await readFile(storedPath(created.body.fileName));
    expect(Buffer.compare(response.body, stored)).toBe(0);
  });

  it('refuses an image past the 2 MB the server accepts', async () => {
    const source = await oversizedPng();
    expect(source.length).toBeGreaterThan(2 * 1024 * 1024);

    const response = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', source, {
        filename: 'huge.png',
        contentType: 'image/png',
      })
      .expect(413);

    expect(response.body.error.code).toBe('upload.too_large');
  });

  it('refuses bytes that no image decoder accepts, whatever they claim to be', async () => {
    const response = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', Buffer.from('not an image at all'), {
        filename: 'fake.png',
        contentType: 'image/png',
      })
      .expect(400);

    expect(response.body.error.code).toBe('upload.invalid_image');
  });

  it('refuses a request with no file part', async () => {
    const response = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe('validation.failed');
  });

  it('keeps the cashier from uploading, but lets them read a stored image', async () => {
    await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', cashierCookie)
      .attach('file', await pngOf(16, 16), {
        filename: 'x.png',
        contentType: 'image/png',
      })
      .expect(403);

    const source = await pngOf(16, 16);
    const created = await api(app)
      .post(UPLOADS_URL)
      .set('Cookie', ownerCookie)
      .attach('file', source, { filename: 'x.png', contentType: 'image/png' })
      .expect(201);

    await api(app)
      .get(created.body.url)
      .set('Cookie', cashierCookie)
      .expect(200);
  });

  it('answers a missing image like a missing row, and never walks the disk', async () => {
    const missing = await api(app)
      .get(`${UPLOADS_URL}/${'01234567-89ab-cdef-0123-456789abcdef'}.webp`)
      .set('Cookie', ownerCookie)
      .expect(404);
    expect(missing.body.error.code).toBe('upload.not_found');

    // A name that is not a file name gets the same answer, and the same code,
    // whatever path it tries to carry.
    for (const hostile of [
      '..%2F..%2Fsecrets',
      'not-a-name',
      '../../../etc/passwd.webp',
    ]) {
      await api(app)
        .get(`${UPLOADS_URL}/${hostile}`)
        .set('Cookie', ownerCookie)
        .expect(404);
    }
  });
});

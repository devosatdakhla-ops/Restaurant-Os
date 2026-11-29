import 'reflect-metadata';

import {
  type INestApplication,
  Module,
  type ModuleMetadata,
  type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { createAppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { DbContext } from '../../src/db/db-context.js';
import { prepareTestDatabase } from './test-database.js';

const databaseCleanups = new WeakMap<INestApplication, () => Promise<void>>();

/**
 * Boots the app the same way main.ts does, so every test goes through the real
 * pipeline: global prefix, logger, exception filter, and a database with every
 * migration applied.
 *
 * `extraImports` adds test-only modules (for example routes that throw) next to
 * the real AppModule, without replacing it.
 *
 * Close the app with `closeTestApp`, not `app.close()`, so the test database is removed too.
 */
export async function createTestApp(
  extraImports: ModuleMetadata['imports'] = [],
): Promise<INestApplication> {
  // Tests must not print request logs; an explicit LOG_LEVEL still wins.
  process.env.LOG_LEVEL ??= 'silent';
  const cleanupDatabase = await prepareTestDatabase();

  // The role is read twice: the composition is built from the parameter, and
  // the environment the services read (the cloud's database guard, the
  // setup's shape) follows the same role for the lifetime of this app. The
  // role is set for both roles explicitly, so two apps of different roles —
  // a cloud and the branch pairing with it — booting in one process never
  // read each other's role.
  let app: INestApplication | undefined;
  try {
    const rootModule: Type<unknown> = createAppModule();
    if (extraImports.length > 0) {
      @Module({ imports: [rootModule, ...extraImports] })
      class TestRoot {}
      app = await NestFactory.create(TestRoot, {
        bufferLogs: true,
        logger: ['error', 'fatal'],
      });
    } else {
      app = await NestFactory.create(rootModule, {
        bufferLogs: true,
        logger: ['error', 'fatal'],
      });
    }
    configureApp(app);
    await app.init();
    await app.get(DbContext, { strict: false }).migrate();
    databaseCleanups.set(app, cleanupDatabase);
    return app;
  } catch (error) {
    // A failed boot must not leak the environment it set, nor the database.
    await cleanupDatabase();
    throw error;
  }
}

/** Closes a test app and removes the database it ran on. Safe to call more than once. */
export async function closeTestApp(
  app: INestApplication | undefined,
): Promise<void> {
  if (!app) {
    return;
  }
  const cleanupDatabase = databaseCleanups.get(app);
  databaseCleanups.delete(app);
  await app.close();
  await cleanupDatabase?.();
}

import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { createAppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { AppConfig } from './config/app-config.js';
import { parseEnv } from './config/env.js';
import { DbContext } from './db/db-context.js';
import { findWebDist, mountWebDist } from './modules/static/serve-web.js';

async function bootstrap(): Promise<void> {
  parseEnv(process.env);
  const app = await NestFactory.create(createAppModule(), {
    bufferLogs: true,
  });
  configureApp(app);
  app.enableShutdownHooks();

  const config = app.get(AppConfig);
  // Every role migrates its own database before it serves (docs/deployment.md §5
  // promised this for the cloud all along): a fresh cloud deployment had no
  // tables without an explicit `npm run db:migrate`, and a container update ran
  // new code against an old schema. `migrate()` is idempotent and, on
  // PostgreSQL, serialized by an advisory lock, so several replicas starting
  // at once are safe.
  await app.get(DbContext).migrate();

  // The branch LAN opens the screens from the server's own port (M2-21): the
  // built web bundle, when it sits beside this bundle, rides the same process.
  const webDist = findWebDist();
  if (webDist !== undefined) {
    mountWebDist(app, webDist);
    app.get(Logger).log(`Serving the web app from ${webDist}`);
  }

  // All interfaces: cashier, kitchen and order screens reach the server over the branch LAN.
  await app.listen(config.port, '0.0.0.0');
  app.get(Logger).log(`API listening on port ${config.port}`);
}

bootstrap().catch((err: unknown) => {
  // A startup failure must reach the operator before the process exits.
  console.error(err);
  process.exit(1);
});

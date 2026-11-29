import { type INestApplication } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

import { AppExceptionFilter } from './common/errors/app-exception.filter.js';
import { AppConfig } from './config/app-config.js';

/**
 * Applies the same pipeline to every app, in production and in tests: URL
 * prefix, logger, error shape, and cross-origin protection. The protection is
 * Fetch-Metadata based (NestJS core), and the trusted origins come from the
 * environment, so the web dev server on another port can call the API.
 */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1');
  app.useLogger(app.get(Logger));
  app.useGlobalFilters(new AppExceptionFilter());
  app.enableCsrfProtection({
    trustedOrigins: app.get(AppConfig).trustedOrigins,
  });
}

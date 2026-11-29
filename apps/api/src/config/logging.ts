import type { Options as PinoHttpOptions } from 'pino-http';

import type { Env } from './env.js';

/** Fields that must never reach a log line, whatever the log level. */
const REDACTED_REQUEST_FIELDS = [
  'req.headers.cookie',
  'req.headers.authorization',
];

export function pinoHttpOptions(level: Env['LOG_LEVEL']): PinoHttpOptions {
  return {
    level,
    redact: { paths: REDACTED_REQUEST_FIELDS, censor: '[redacted]' },
    autoLogging: {
      // Health checks are polled by every screen; logging them would bury real traffic.
      ignore: (req) =>
        req.url === '/api/v1/health' || req.url === '/api/v1/health/',
    },
  };
}

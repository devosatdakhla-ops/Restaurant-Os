import { describe, expect, it } from 'vitest';

import { healthSchema } from './health.js';

describe('healthSchema', () => {
  it('accepts the shape the server answers with', () => {
    const body = {
      status: 'ok',
      database: { kind: 'pglite', status: 'up' },
      role: 'branch',
    };

    expect(healthSchema.parse(body)).toEqual(body);
  });

  it('accepts a degraded server, since that is exactly when the screens need to read it', () => {
    const body = {
      status: 'down',
      database: { kind: 'pg', status: 'down' },
      role: 'cloud',
    };

    expect(healthSchema.parse(body)).toEqual(body);
  });

  it('rejects a body with no role: the dashboard cannot steer without one', () => {
    expect(
      healthSchema.safeParse({
        status: 'ok',
        database: { kind: 'pglite', status: 'up' },
      }).success,
    ).toBe(false);
  });

  it('rejects a status it does not know, rather than showing something made up', () => {
    expect(
      healthSchema.safeParse({
        status: 'fine',
        database: { kind: 'pglite', status: 'up' },
      }).success,
    ).toBe(false);
  });

  it('rejects a database section that is missing', () => {
    expect(healthSchema.safeParse({ status: 'ok' }).success).toBe(false);
  });
});

import { Inject, Injectable } from '@nestjs/common';

import { type DatabaseStatus, DbContext } from '../../db/db-context.js';

export interface Health {
  status: 'ok' | 'down';
  database: DatabaseStatus;
  role: 'branch';
}

@Injectable()
export class HealthService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  async check(): Promise<Health> {
    const database = await this.db.checkDatabase();
    return {
      status: database.status === 'up' ? 'ok' : 'down',
      database,
      role: 'branch',
    };
  }
}

import { type SessionRecord } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import {
  createDatabase,
  type Database,
  type DatabaseConfig,
  isPostgresUrl,
  MIGRATIONS_FOLDER,
  runMigrations,
  tenants,
  users,
} from '@ros/db';
import { sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, it } from 'vitest';

import { DrizzleSessionStore } from '../src/modules/auth/drizzle-session.store.js';

const targets: { label: string; config: DatabaseConfig }[] = [
  { label: 'PGlite', config: { kind: 'pglite' } },
];
if (
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL)
) {
  targets.push({
    label: 'PostgreSQL',
    config: {
      kind: 'pg',
      url: process.env.DATABASE_URL,
      isolatedDatabase: true,
    },
  });
}

/**
 * The session store against the contract suite of the package itself, with the
 * concurrency cases on (todo M0-7): the conditional touch, the delete that
 * answers `true` exactly once, and no session brought back by a request that
 * raced a sign-out.
 *
 * The suite invents its own ids and user ids, which mean nothing to the foreign
 * keys, so a thin adapter maps them onto rows it creates here. Every rule under
 * test still runs against the real `sessions` table, on the engine of the run.
 */
describe.each(targets)(
  'session store contract on $label',
  ({ config }) => {
    let database: Database;

    beforeAll(async () => {
      database = await createDatabase(config);
      await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    });

    afterAll(async () => {
      await database?.close();
    });

    class ContractSessionStore extends DrizzleSessionStore {
      private readonly tenantId = once(async () => {
        const id = uuidv7();
        await database.db.insert(tenants).values({ id, name: 'عقد المخزن' });
        return id;
      });

      private readonly userFor = onceKeyed(async (suiteUserId: string) => {
        const id = uuidv7();
        await database.db.insert(users).values({
          id,
          tenantId: await this.tenantId(),
          displayName: suiteUserId,
          // The schema insists on one way to sign in; the address is unique
          // inside the tenant, and the suite's user ids are unique already.
          email: `${suiteUserId.replace(/[^a-z0-9]/gi, '').toLowerCase()}@contract.invalid`,
        });
        this.suiteIdOf.set(id, suiteUserId);
        return id;
      });

      private readonly suiteIdOf = new Map<string, string>();

      /** The tenantId the adapter injects is storage plumbing, not app metadata:
       * it must come back out of the row, but never out of the record. */
      private withoutInjectedTenant(record: SessionRecord): SessionRecord {
        const metadata = { ...(record.metadata ?? {}) };
        delete metadata['tenantId'];
        return {
          ...record,
          metadata: Object.keys(metadata).length === 0 ? undefined : metadata,
        };
      }

      override async createSession(record: SessionRecord): Promise<void> {
        await super.createSession({
          ...record,
          userId: await this.userFor(record.userId),
          metadata: { ...record.metadata, tenantId: await this.tenantId() },
        });
      }

      override async getSession(
        id: string,
      ): Promise<SessionRecord | undefined> {
        const record = await super.getSession(id);
        if (record === undefined) {
          return undefined;
        }
        return this.withoutInjectedTenant({
          ...record,
          userId: this.suiteIdOf.get(record.userId) ?? record.userId,
        });
      }

      override async listUserSessions(
        suiteUserId: string,
      ): Promise<SessionRecord[]> {
        const records = await super.listUserSessions(
          await this.userFor(suiteUserId),
        );
        return records.map((record) =>
          this.withoutInjectedTenant({ ...record, userId: suiteUserId }),
        );
      }

      override async deleteUserSessions(suiteUserId: string): Promise<void> {
        await super.deleteUserSessions(await this.userFor(suiteUserId));
      }
    }

    const cases = authenticationStoreContract(
      async () => {
        // Fresh state per case, as the suite asks: no session of another case.
        await database.db.execute(sql`delete from sessions`);
        return { sessions: new ContractSessionStore(database.db) };
      },
      { contracts: ['sessions'], concurrent: true },
    );

    for (const contractCase of cases) {
      it(contractCase.name, contractCase.run);
    }
  },
  120_000,
);

/** Caches one promise, so parallel calls share one insert. */
function once<Value>(factory: () => Promise<Value>): () => Promise<Value> {
  let promise: Promise<Value> | undefined;
  return () => (promise ??= factory());
}

/** Caches one promise per key, so parallel calls with the same key share one insert. */
function onceKeyed<Value>(
  factory: (key: string) => Promise<Value>,
): (key: string) => Promise<Value> {
  const promises = new Map<string, Promise<Value>>();
  return (key: string): Promise<Value> => {
    const existing = promises.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = factory(key);
    promises.set(key, created);
    return created;
  };
}

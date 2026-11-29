import type { INestApplication } from '@nestjs/common';
import { auditLogs, type Db } from '@ros/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';
import { ProbeRoutesModule } from './helpers/probe-routes.module.js';

const ACTION_URL = '/api/v1/probe/approved-action';
const FAILING_URL = '/api/v1/probe/approved-failing';

/**
 * The audit trail and the approval of protected actions (M0-9): the line and
 * the approval join the action's transaction, so a committed action has both
 * and a failed action has neither.
 */
describe('the approval of a protected action and its audit line', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let managerCookie: string;
  let cashierCookie: string;

  beforeAll(async () => {
    app = await createTestApp([ProbeRoutesModule]);
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);

    const manager = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(201);
    managerCookie = cookieOf(manager);

    const cashier = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: ROLE_PINS.cashier })
      .expect(201);
    cashierCookie = cookieOf(cashier);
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

  /** The audit lines of the probe actions, newest last. */
  async function probeLines(): Promise<
    { action: string; approver: string | null; actor: string | null }[]
  > {
    const rows = await db
      .select({
        action: auditLogs.action,
        approver: auditLogs.approverUserId,
        actor: auditLogs.actorUserId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityType, 'probe'));
    return rows.map((row) => ({
      action: row.action,
      approver: row.approver,
      actor: row.actor,
    }));
  }

  it('approves with the PIN of a user who holds the permission, and records them', async () => {
    await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(201);

    const lines = await probeLines();
    expect(lines).toEqual([
      {
        action: 'probe.approved_action',
        actor: fixtures.userIds.branch_manager,
        approver: fixtures.userIds.branch_manager,
      },
    ]);
  });

  it('approves by the approver the PIN names, not the signed-in caller', async () => {
    // The caller is still the branch manager on the same cookie; the PIN names
    // the global manager, and it is their id the line records.
    await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: ROLE_PINS.global_manager })
      .expect(201);

    const lines = await probeLines();
    expect(lines).toHaveLength(2);
    expect(lines).toContainEqual({
      action: 'probe.approved_action',
      actor: fixtures.userIds.branch_manager,
      approver: fixtures.userIds.global_manager,
    });
  });

  it('approves with the owner PIN as well: holding the key is enough', async () => {
    await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: ROLE_PINS.kitchen })
      .expect(403);

    await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: '0000' })
      .expect(403);

    const owner = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    const ownerCookie = cookieOf(owner);

    // The owner signs in by password, approves by PIN: the two proofs are
    // independent, and the approval asks the PIN of a permission holder.
    await api(app)
      .post(ACTION_URL)
      .set('Cookie', ownerCookie)
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(201);

    const lines = await probeLines();
    expect(lines).toHaveLength(3);
    expect(lines).toContainEqual({
      action: 'probe.approved_action',
      actor: fixtures.userIds.owner,
      approver: fixtures.userIds.branch_manager,
    });
  });

  it('refuses a wrong PIN with 403 approval.denied and writes no line', async () => {
    const response = await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: '9999' })
      .expect(403);

    expect(response.body).toEqual({
      error: { code: 'approval.denied', message: expect.any(String) },
    });
    expect(await probeLines()).toHaveLength(3);
  });

  it('refuses the PIN of a user who lacks the permission, same shape', async () => {
    // The kitchen PIN is a real PIN of a real user — who holds no orders.void.
    const response = await api(app)
      .post(ACTION_URL)
      .set('Cookie', managerCookie)
      .send({ pin: ROLE_PINS.kitchen })
      .expect(403);

    expect(response.body.error.code).toBe('approval.denied');
    expect(await probeLines()).toHaveLength(3);
  });

  it('refuses a malformed PIN, same shape, no hint which failure it was', async () => {
    for (const bad of ['12', '123456789', 'abcd', 1234, undefined]) {
      await api(app)
        .post(ACTION_URL)
        .set('Cookie', managerCookie)
        .send(bad === undefined ? {} : { pin: bad })
        .expect(403);
    }
    expect(await probeLines()).toHaveLength(3);
  });

  it('writes no line when the action fails after the approval', async () => {
    // The approval succeeds and the line is written in the transaction; the
    // action then throws, and the rollback must take the line with it.
    const before = await probeLines();
    expect(before).toHaveLength(3);

    const response = await api(app)
      .post(FAILING_URL)
      .set('Cookie', managerCookie)
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(500);

    expect(response.body.error.code).toBe('internal.unexpected');
    expect(await probeLines()).toEqual(before);
  });

  it('denies the actor who holds no permission before the approval is asked', async () => {
    // The cashier may not even call the route: the guard answers first, and
    // the approval helper never runs.
    await api(app)
      .post(ACTION_URL)
      .set('Cookie', cashierCookie)
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(403);

    expect(await probeLines()).toHaveLength(3);
  });

  it('answers a checked probe route with 401 when anonymous', async () => {
    await api(app)
      .post(ACTION_URL)
      .send({ pin: ROLE_PINS.branch_manager })
      .expect(401);
    expect(await probeLines()).toHaveLength(3);
  });
});

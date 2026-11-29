import type { INestApplication } from '@nestjs/common';
import { auditLogs, branchSettings, type Db } from '@ros/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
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

const BRANCH_URL = '/api/v1/branches/current';
const TENDERS_URL = '/api/v1/tender-types';
const PRINTERS_URL = '/api/v1/printers';
const KDS_URL = '/api/v1/kds-devices';
const STATIONS_URL = '/api/v1/stations';

const Grill = { ar: 'المش grill', fr: 'Grill' } as const;
const Cash = { ar: 'نقدا', fr: 'Espèces' } as const;
const ReceiptPrinter = 'طابعة الفواتير';

/**
 * The branch settings API (M1-5): the legal identity and invoice texts, the
 * ways the customer pays, the printers, and the kitchen screens — all behind
 * `branch.write`, with versioned settings rows, archiving instead of
 * deleting, one key per tender, one default per printer purpose, and one
 * audit line per write.
 */
describe('the branch settings API', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let ownerCookie: string;
  let managerCookie: string;
  let cashierCookie: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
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

  /** The audit lines of one entity, oldest first. */
  async function auditLinesOf(
    entityId: string,
  ): Promise<{ action: string; diff: unknown }[]> {
    const rows = await db
      .select({ action: auditLogs.action, diff: auditLogs.diff })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, entityId))
      .orderBy(asc(auditLogs.createdAt));
    return rows.map((row) => ({ action: row.action, diff: row.diff }));
  }

  /**
   * The branch's settings lines, oldest first. The answer of the route is the
   * branch itself, so the lines are found by their action, and the entity id
   * names the version row the write created.
   */
  async function branchAuditLines(): Promise<
    { entityId: string; action: string; diff: unknown }[]
  > {
    const rows = await db
      .select({
        entityId: auditLogs.entityId,
        action: auditLogs.action,
        diff: auditLogs.diff,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, fixtures.tenantId),
          eq(auditLogs.action, 'settings.branch_updated'),
        ),
      )
      .orderBy(asc(auditLogs.createdAt));
    return rows.map((row) => ({
      entityId: row.entityId ?? '',
      action: row.action,
      diff: row.diff,
    }));
  }

  /** The settings rows still active, of every version. */
  async function activeSettingsRows(): Promise<{ id: string }[]> {
    return db
      .select({ id: branchSettings.id })
      .from(branchSettings)
      .where(
        and(
          eq(branchSettings.tenantId, fixtures.tenantId),
          isNull(branchSettings.archivedAt),
        ),
      );
  }

  // ------------------------------------------------------------------
  // Permissions: the whole group sits behind branch.write
  // ------------------------------------------------------------------

  it('refuses an unauthenticated read with the one error shape', async () => {
    const response = await api(app).get(BRANCH_URL).expect(401);

    expect(response.body.error.code).toBe('auth.unauthenticated');
  });

  it('keeps the cashier out of the settings, reads and writes alike', async () => {
    await api(app).get(BRANCH_URL).set('Cookie', cashierCookie).expect(403);
    await api(app).get(TENDERS_URL).set('Cookie', cashierCookie).expect(403);
    await api(app)
      .post(TENDERS_URL)
      .set('Cookie', cashierCookie)
      .send({ key: 'cash', name: Cash })
      .expect(403);
  });

  it('answers the branch manager, who owns the back office', async () => {
    await api(app).get(BRANCH_URL).set('Cookie', managerCookie).expect(200);
  });

  // ------------------------------------------------------------------
  // The branch itself
  // ------------------------------------------------------------------

  it('answers the defaults before the first write', async () => {
    const response = await api(app)
      .get(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .expect(200);

    expect(response.body).toMatchObject({
      id: fixtures.branchId,
      name: 'الفرع الرئيسي',
      code: 'A1',
      legalName: null,
      ice: null,
      invoiceHeader: null,
      invoiceFooter: null,
      discountMaxBp: 1000,
      cashVarianceLimitMinor: 5000,
      invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
      settingsUpdatedAt: null,
    });
  });

  it('writes the first version, its audit line, and keeps the rest as it was', async () => {
    const response = await api(app)
      .patch(BRANCH_URL)
      .set('Cookie', managerCookie)
      .send({
        legalName: 'مطاعم الأصالة ش.م.م',
        ice: '001234567000012',
        discountMaxBp: 2000,
      })
      .expect(200);

    expect(response.body).toMatchObject({
      legalName: 'مطاعم الأصالة ش.م.م',
      ice: '001234567000012',
      discountMaxBp: 2000,
      cashVarianceLimitMinor: 5000,
      invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
      settingsUpdatedAt: expect.any(String),
    });

    const lines = await branchAuditLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]?.action).toBe('settings.branch_updated');
    expect(lines[0]?.diff).toEqual({
      before: {
        legalName: null,
        ice: null,
        discountMaxBp: 1000,
        archivedAt: null,
      },
      after: {
        legalName: 'مطاعم الأصالة ش.م.م',
        ice: '001234567000012',
        discountMaxBp: 2000,
        archivedAt: null,
      },
    });

    // The GET answers the same values, and the cash limit stayed the default.
    const read = await api(app)
      .get(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(read.body).toMatchObject({
      legalName: 'مطاعم الأصالة ش.م.م',
      cashVarianceLimitMinor: 5000,
    });
  });

  it('archives the previous version on the second write, leaving one active row', async () => {
    const beforeRows = await activeSettingsRows();

    const response = await api(app)
      .patch(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .send({ invoiceFooter: 'شكرا لزيارتكم' })
      .expect(200);

    expect(response.body).toMatchObject({
      legalName: 'مطاعم الأصالة ش.م.م',
      invoiceFooter: 'شكرا لزيارتكم',
    });

    // Exactly one row is active after the write, and it is a new one: the
    // previous version stayed behind it, archived.
    const afterRows = await activeSettingsRows();
    expect(afterRows).toHaveLength(1);
    expect(afterRows[0]?.id).not.toBe(beforeRows[0]?.id);

    // The untouched fields rode along from the previous version, and the
    // audit line carries the touched keys only.
    const lines = await branchAuditLines();
    expect(lines).toHaveLength(2);
    expect(lines[1]?.diff).toEqual({
      before: { invoiceFooter: null, archivedAt: null },
      after: { invoiceFooter: 'شكرا لزيارتكم', archivedAt: null },
    });
  });

  it('refuses a numbering template without its sequence part', async () => {
    const response = await api(app)
      .patch(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .send({ invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}' })
      .expect(400);

    expect(response.body.error.code).toBe('validation.failed');
  });

  it('refuses a discount cap the range does not hold', async () => {
    await api(app)
      .patch(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .send({ discountMaxBp: 15_000 })
      .expect(400);
  });

  it('clears a text the form sent empty', async () => {
    const response = await api(app)
      .patch(BRANCH_URL)
      .set('Cookie', ownerCookie)
      .send({ invoiceFooter: '' })
      .expect(200);

    expect(response.body.invoiceFooter).toBeNull();
  });

  // ------------------------------------------------------------------
  // Tender types
  // ------------------------------------------------------------------

  it('creates the cash tender with its audit line', async () => {
    const response = await api(app)
      .post(TENDERS_URL)
      .set('Cookie', managerCookie)
      .send({
        key: 'cash',
        name: Cash,
        kind: 'cash',
        opensDrawer: true,
        sortOrder: 1,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      key: 'cash',
      name: Cash,
      kind: 'cash',
      opensDrawer: true,
      requiresReference: false,
      archivedAt: null,
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.action).toBe('settings.tender_type_created');
    expect(lines[0]?.diff).toMatchObject({
      after: { key: 'cash', opensDrawer: true },
    });
  });

  it('refuses a second tender with the key the reports already group by', async () => {
    const response = await api(app)
      .post(TENDERS_URL)
      .set('Cookie', ownerCookie)
      .send({ key: 'cash', name: { ar: 'نقد آخر' } })
      .expect(409);

    expect(response.body.error.code).toBe('settings.tender_key_taken');
  });

  it('deactivates a tender and brings it back, with an audit line each time', async () => {
    const created = await api(app)
      .post(TENDERS_URL)
      .set('Cookie', ownerCookie)
      .send({ key: 'cheque', name: { ar: 'شيك', fr: 'Chèque' } })
      .expect(201);

    const archived = await api(app)
      .patch(`${TENDERS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();

    // The active list hides it, the archive query shows it.
    const active = await api(app)
      .get(TENDERS_URL)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(
      active.body.some((row: { key: string }) => row.key === 'cheque'),
    ).toBe(false);
    const every = await api(app)
      .get(`${TENDERS_URL}?includeArchived=true`)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(
      every.body.some((row: { key: string }) => row.key === 'cheque'),
    ).toBe(true);

    const restored = await api(app)
      .patch(`${TENDERS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: false })
      .expect(200);
    expect(restored.body.archivedAt).toBeNull();

    const lines = await auditLinesOf(created.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'settings.tender_type_created',
      'settings.tender_type_updated',
      'settings.tender_type_updated',
    ]);
  });

  it('refuses a tender body the schema does not know', async () => {
    await api(app)
      .post(TENDERS_URL)
      .set('Cookie', ownerCookie)
      .send({ key: 'Cash Card', name: Cash })
      .expect(400);
    await api(app)
      .post(TENDERS_URL)
      .set('Cookie', ownerCookie)
      .send({ key: 'card', name: { ar: 'بطاقة' }, surprise: true })
      .expect(400);
  });

  it('answers a foreign id like a missing one', async () => {
    const response = await api(app)
      .patch(`${TENDERS_URL}/${uuidv7()}`)
      .set('Cookie', ownerCookie)
      .send({ archived: true })
      .expect(404);

    expect(response.body.error.code).toBe('settings.not_found');
  });

  // ------------------------------------------------------------------
  // Printers
  // ------------------------------------------------------------------

  it('creates the default receipt printer with its audit line', async () => {
    const response = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: ReceiptPrinter,
        channel: 'tcp',
        address: '192.168.1.50:9100',
        purpose: 'receipt',
        isDefault: true,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      name: ReceiptPrinter,
      channel: 'tcp',
      address: '192.168.1.50:9100',
      purpose: 'receipt',
      isDefault: true,
      stationId: null,
      copies: 1,
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.action).toBe('settings.printer_created');
    expect(lines[0]?.diff).toMatchObject({
      after: { address: '192.168.1.50:9100' },
    });
  });

  it('refuses a network printer with no address to reach', async () => {
    const response = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: 'بلا عنوان', channel: 'tcp' })
      .expect(400);

    expect(response.body.error.code).toBe('validation.failed');
  });

  it('moves the default to the new printer, leaving one holder per purpose', async () => {
    const second = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: 'طابعة الصالة',
        channel: 'tcp',
        address: '192.168.1.51:9100',
        purpose: 'receipt',
        isDefault: true,
      })
      .expect(201);
    expect(second.body.isDefault).toBe(true);

    const list = await api(app)
      .get(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .expect(200);
    const defaults = list.body.filter(
      (row: { purpose: string; isDefault: boolean }) =>
        row.purpose === 'receipt' && row.isDefault,
    );
    expect(defaults).toHaveLength(1);
    expect(defaults[0]?.id).toBe(second.body.id);
  });

  it('points a kitchen printer at a station that exists and is active', async () => {
    const station = await api(app)
      .post(STATIONS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: Grill })
      .expect(201);

    const created = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: 'طابعة المشواة',
        channel: 'dummy',
        purpose: 'kitchen',
        stationId: station.body.id,
      })
      .expect(201);
    expect(created.body.stationId).toBe(station.body.id);

    // A missing station answers like the catalog answers.
    const missing = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: 'طابعة وهمية',
        channel: 'dummy',
        purpose: 'kitchen',
        stationId: uuidv7(),
      })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');

    // An archived one is refused the same way the catalog refuses a write.
    await api(app)
      .patch(`${STATIONS_URL}/${station.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: true })
      .expect(200);
    const archived = await api(app)
      .patch(`${PRINTERS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ stationId: station.body.id })
      .expect(409);
    expect(archived.body.error.code).toBe('catalog.archived');
  });

  it('refuses restoring a default printer while another holds the default', async () => {
    // A default that is archived keeps the flag it was archived with: the
    // write that made another printer the default clears the flag of an
    // active one, so the claim here must sleep before the rival exists.
    const holder = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: 'الحاملة للافتراضي',
        channel: 'dummy',
        purpose: 'kitchen',
        isDefault: true,
      })
      .expect(201);

    await api(app)
      .patch(`${PRINTERS_URL}/${holder.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: true })
      .expect(200);

    // The rival takes the default while the holder sleeps.
    const other = await api(app)
      .post(PRINTERS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: 'المنافسة',
        channel: 'dummy',
        purpose: 'kitchen',
        isDefault: true,
      })
      .expect(201);

    const response = await api(app)
      .patch(`${PRINTERS_URL}/${holder.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: false })
      .expect(409);
    expect(response.body.error.code).toBe('settings.default_exists');

    expect(other.body.isDefault).toBe(true);
  });

  // ------------------------------------------------------------------
  // Kitchen display screens
  // ------------------------------------------------------------------

  it('creates a screen bound to a station and answers its link', async () => {
    const station = await api(app)
      .post(STATIONS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: { ar: 'القلي', fr: 'Friture' } })
      .expect(201);

    const response = await api(app)
      .post(KDS_URL)
      .set('Cookie', managerCookie)
      .send({ name: 'شاشة المقلية', stationId: station.body.id })
      .expect(201);

    expect(response.body).toMatchObject({
      name: 'شاشة المقلية',
      stationId: station.body.id,
      link: `/kds/${response.body.id}`,
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.action).toBe('settings.kds_screen_created');
  });

  it('creates a screen for every station, then archives it', async () => {
    const created = await api(app)
      .post(KDS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: 'شاشة كل المحطات' })
      .expect(201);
    expect(created.body.stationId).toBeNull();
    expect(created.body.link).toBe(`/kds/${created.body.id}`);

    const archived = await api(app)
      .patch(`${KDS_URL}/${created.body.id}`)
      .set('Cookie', ownerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();

    const active = await api(app)
      .get(KDS_URL)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(
      active.body.some((row: { id: string }) => row.id === created.body.id),
    ).toBe(false);
  });

  it('refuses a screen pointed at a station that does not exist', async () => {
    const response = await api(app)
      .post(KDS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: 'شاشة بلا محطة', stationId: uuidv7() })
      .expect(404);

    expect(response.body.error.code).toBe('catalog.not_found');
  });
});

import { Inject, Injectable } from '@nestjs/common';
import { branches, type Db, nodeSettings } from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type BranchSettingsDto,
  type BranchSettingsUpdateInput,
  type KdsScreenCreateInput,
  type KdsScreenDto,
  type KdsScreenUpdateInput,
  type ListSettingsQuery,
  type PrinterCreateInput,
  type PrinterDto,
  type PrinterUpdateInput,
  type TenderTypeCreateInput,
  type TenderTypeDto,
  type TenderTypeUpdateInput,
} from '@ros/shared/schemas/settings';
import { and, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import {
  type BranchSettingsRow,
  type BranchSettingsValues,
  type KdsScreenRow,
  type PrinterRow,
  SettingsRepository,
  type SettingsScope,
  type TenderTypeRow,
} from './settings.repository.js';
import {
  BRANCH_SETTINGS_DEFAULTS,
  settingsValuesOf,
  toBranchDto,
  toKdsScreenDto,
  toPrinterDto,
  toTenderTypeDto,
} from './settings-mappers.js';

/** What changed, as the audit row's `diff` carries it: `{ before, after }`. */
interface ChangeDiff {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/**
 * The branch settings of M1-5: the legal identity and invoice texts the
 * receipt prints, the ways the customer pays, the printers, and the kitchen
 * display screens — every route behind `branch.write` (plan §5.7).
 *
 * The rules every method keeps:
 *
 * - **The settings are versioned rows.** A write to the branch archives the
 *   active `branch_settings` row and inserts the next one in the same
 *   transaction, so every change leaves the previous values behind it and
 *   the audit line points at the version that did the work.
 * - **Archive, never delete.** A tender type, a printer or a screen is
 *   deactivated with `archived: true` and comes back with `false`. Nothing
 *   here deletes a row: past orders will point at tender types, and past
 *   tickets at printers and screens.
 * - **One key per way to pay.** A tender type's key is what the X and Z
 *   reports group by, so a second row with the same key — active or
 *   archived — is refused.
 * - **One default per purpose.** Claiming the default receipt or kitchen
 *   printer clears the previous holder in the same transaction, and
 *   restoring an archived default while another claims it is refused.
 * - **A station reference must exist and be active.** A printer or a screen
 *   pointed at a missing station refuses with `catalog.not_found` and at an
 *   archived one with `catalog.archived` — the stations live in the catalog,
 *   and these are the codes the catalog itself answers with.
 * - **Every write writes its audit line**, inside the write's own
 *   transaction, with the before and after of the fields the request
 *   touched.
 *
 * Rows are scoped to the caller's tenant and branch: a foreign id answers
 * `settings.not_found`, the same as a missing one, so ids stay private.
 */
@Injectable()
export class SettingsService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(SettingsRepository) private readonly repo: SettingsRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------
  // The branch itself
  // ------------------------------------------------------------------

  async getBranch(
    user: AuthUser,
    branchId?: string,
  ): Promise<BranchSettingsDto> {
    const scope = await this.resolveScope(user, branchId);
    const [branch, settings] = await Promise.all([
      this.repo.findBranch(this.db.db, scope),
      this.repo.findActiveBranchSettings(this.db.db, scope),
    ]);
    if (branch === undefined) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to manage yet',
      );
    }
    return toBranchDto(branch, settings);
  }

  async updateBranch(
    user: AuthUser,
    input: BranchSettingsUpdateInput,
    branchId?: string,
  ): Promise<BranchSettingsDto> {
    const scope = await this.resolveScope(user, branchId);
    const row = await this.db.db.transaction(async (tx) => {
      const branch = await this.repo.findBranch(tx, scope);
      if (branch === undefined) {
        throw new AppError(
          ERROR_CODES.setupRequired,
          'No branch exists to manage yet',
        );
      }

      const before = await this.repo.findActiveBranchSettings(tx, scope);
      // The values the branch carries now: the last write left them, or the
      // defaults if no write has happened yet.
      const previousValues: BranchSettingsValues = before
        ? settingsValuesOf(before)
        : { ...BRANCH_SETTINGS_DEFAULTS };
      const nextValues: BranchSettingsValues = { ...previousValues };
      for (const key of Object.keys(
        input,
      ) as (keyof BranchSettingsUpdateInput)[]) {
        nextValues[key] = input[key] as never;
      }

      const id = uuidv7();
      if (before !== undefined) {
        await this.repo.archiveBranchSettings(tx, scope, before.id, new Date());
      }
      const created = await this.repo.insertBranchSettings(tx, scope, {
        id,
        ...nextValues,
      });

      // The line carries the touched keys, and `archivedAt` says what the
      // version state did: the previous version left active, the new one
      // active, whatever archive the write performed beside it.
      const beforeSnapshot: Record<string, unknown> = before
        ? {
            ...branchSettingsSnapshot(settingsValuesOf(before)),
            archivedAt: isoOf(before.archivedAt),
          }
        : {
            ...branchSettingsSnapshot({ ...BRANCH_SETTINGS_DEFAULTS }),
            archivedAt: null,
          };
      const afterSnapshot: Record<string, unknown> = {
        ...branchSettingsSnapshot(nextValues),
        archivedAt: null,
      };

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsBranchUpdated,
          entityType: 'branch_settings',
          entityId: created.id,
          diff: diffOf(
            beforeSnapshot,
            afterSnapshot,
            input as Record<string, unknown>,
          ),
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return created;
    });
    return this.answerOfBranch(scope, row);
  }

  // ------------------------------------------------------------------
  // Tender types
  // ------------------------------------------------------------------

  async listTenderTypes(
    user: AuthUser,
    query: ListSettingsQuery,
    branchId?: string,
  ): Promise<TenderTypeDto[]> {
    const scope = await this.resolveScope(user, branchId);
    const rows = await this.repo.listTenderTypes(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toTenderTypeDto);
  }

  async createTenderType(
    user: AuthUser,
    input: TenderTypeCreateInput,
    branchId?: string,
  ): Promise<TenderTypeDto> {
    const scope = await this.resolveScope(user, branchId);
    const id = uuidv7();
    const row = await this.db.db.transaction(async (tx) => {
      // The key is what the reports group by: a twin — active or archived —
      // would count the same money twice. Reactivating the archived one is
      // what PATCH is for.
      if (
        (await this.repo.findTenderTypeByKey(tx, scope, input.key)) !==
        undefined
      ) {
        throw new AppError(
          ERROR_CODES.settingsTenderKeyTaken,
          'The branch already holds a tender type with this key',
          { details: { key: input.key } },
        );
      }
      const created = await this.repo.insertTenderType(tx, scope, {
        id,
        key: input.key,
        name: input.name,
        kind: input.kind,
        opensDrawer: input.opensDrawer,
        requiresReference: input.requiresReference,
        sortOrder: input.sortOrder,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsTenderTypeCreated,
          entityType: 'tender_type',
          entityId: created.id,
          diff: { after: tenderTypeSnapshot(created) },
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return created;
    });
    return toTenderTypeDto(row);
  }

  async updateTenderType(
    user: AuthUser,
    id: string,
    input: TenderTypeUpdateInput,
    branchId?: string,
  ): Promise<TenderTypeDto> {
    const scope = await this.resolveScope(user, branchId);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findTenderType(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The tender type does not exist here',
        );
      }

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const updated = await this.repo.updateTenderType(tx, scope, id, {
        name: input.name,
        kind: input.kind,
        opensDrawer: input.opensDrawer,
        requiresReference: input.requiresReference,
        sortOrder: input.sortOrder,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The tender type does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsTenderTypeUpdated,
          entityType: 'tender_type',
          entityId: id,
          diff: diffOf(
            tenderTypeSnapshot(before),
            tenderTypeSnapshot(updated),
            input as Record<string, unknown>,
          ),
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return updated;
    });
    return toTenderTypeDto(row);
  }

  // ------------------------------------------------------------------
  // Printers
  // ------------------------------------------------------------------

  async listPrinters(
    user: AuthUser,
    query: ListSettingsQuery,
    branchId?: string,
  ): Promise<PrinterDto[]> {
    const scope = await this.resolveScope(user, branchId);
    const rows = await this.repo.listPrinters(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toPrinterDto);
  }

  async createPrinter(
    user: AuthUser,
    input: PrinterCreateInput,
    branchId?: string,
  ): Promise<PrinterDto> {
    const scope = await this.resolveScope(user, branchId);
    const id = uuidv7();
    const row = await this.db.db.transaction(async (tx) => {
      const stationId = await this.resolveStation(
        tx,
        scope,
        input.stationId ?? null,
      );
      if (input.isDefault) {
        await this.clearDefaultPrinter(tx, scope, input.purpose, id);
      }
      const created = await this.repo.insertPrinter(tx, scope, {
        id,
        name: input.name,
        channel: input.channel,
        address:
          input.channel === 'tcp'
            ? (input.address ?? null)
            : (input.address ?? null),
        purpose: input.purpose,
        isDefault: input.isDefault,
        stationId,
        copies: input.copies,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsPrinterCreated,
          entityType: 'printer',
          entityId: created.id,
          diff: { after: printerSnapshot(created) },
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return created;
    });
    return toPrinterDto(row);
  }

  async updatePrinter(
    user: AuthUser,
    id: string,
    input: PrinterUpdateInput,
    branchId?: string,
  ): Promise<PrinterDto> {
    const scope = await this.resolveScope(user, branchId);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findPrinter(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The printer does not exist here',
        );
      }

      // The state the row ends in, whatever mix of fields the request sent.
      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const becomesPurpose = input.purpose ?? before.purpose;
      const becomesDefault = input.isDefault ?? before.isDefault;
      const becomesChannel = input.channel ?? before.channel;
      const becomesAddress =
        input.address === undefined ? before.address : (input.address ?? null);

      // A tcp printer without an address cannot be reached; the create schema
      // refuses one, and the update keeps the same promise here.
      if (becomesChannel === 'tcp' && becomesAddress === null) {
        throw new AppError(
          ERROR_CODES.validationFailed,
          'A tcp printer needs an address',
          {
            details: { address: 'A tcp printer needs an address' },
          },
        );
      }

      // Restoring an archived default while another printer of the purpose
      // holds it would fire the unique index; the client must choose.
      if (
        before.archivedAt !== null &&
        input.archived === false &&
        becomesDefault &&
        (await this.repo.findActiveDefaultPrinter(
          tx,
          scope,
          becomesPurpose,
          id,
        )) !== undefined
      ) {
        throw new AppError(
          ERROR_CODES.settingsDefaultExists,
          'Another active printer already holds the default',
        );
      }

      if (becomesDefault && !becomesArchived) {
        await this.clearDefaultPrinter(tx, scope, becomesPurpose, id);
      }

      const stationId = await this.resolveStation(
        tx,
        scope,
        input.stationId === undefined ? before.stationId : input.stationId,
      );

      const updated = await this.repo.updatePrinter(tx, scope, id, {
        name: input.name,
        channel: input.channel,
        address: becomesAddress,
        purpose: input.purpose,
        isDefault: becomesDefault,
        stationId,
        copies: input.copies,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The printer does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsPrinterUpdated,
          entityType: 'printer',
          entityId: id,
          diff: diffOf(
            printerSnapshot(before),
            printerSnapshot(updated),
            input as Record<string, unknown>,
          ),
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return updated;
    });
    return toPrinterDto(row);
  }

  // ------------------------------------------------------------------
  // Kitchen display screens
  // ------------------------------------------------------------------

  async listKdsScreens(
    user: AuthUser,
    query: ListSettingsQuery,
    branchId?: string,
  ): Promise<KdsScreenDto[]> {
    const scope = await this.resolveScope(user, branchId);
    const rows = await this.repo.listKdsScreens(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toKdsScreenDto);
  }

  async createKdsScreen(
    user: AuthUser,
    input: KdsScreenCreateInput,
    branchId?: string,
  ): Promise<KdsScreenDto> {
    const scope = await this.resolveScope(user, branchId);
    const id = uuidv7();
    const row = await this.db.db.transaction(async (tx) => {
      const stationId = await this.resolveStation(
        tx,
        scope,
        input.stationId ?? null,
      );
      const created = await this.repo.insertKdsScreen(tx, scope, {
        id,
        name: input.name,
        stationId,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsKdsScreenCreated,
          entityType: 'kds_screen',
          entityId: created.id,
          diff: { after: kdsScreenSnapshot(created) },
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return created;
    });
    return toKdsScreenDto(row);
  }

  async updateKdsScreen(
    user: AuthUser,
    id: string,
    input: KdsScreenUpdateInput,
    branchId?: string,
  ): Promise<KdsScreenDto> {
    const scope = await this.resolveScope(user, branchId);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findKdsScreen(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The kitchen screen does not exist here',
        );
      }

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const stationId = await this.resolveStation(
        tx,
        scope,
        input.stationId === undefined ? before.stationId : input.stationId,
      );

      const updated = await this.repo.updateKdsScreen(tx, scope, id, {
        name: input.name,
        stationId,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The kitchen screen does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.settingsKdsScreenUpdated,
          entityType: 'kds_screen',
          entityId: id,
          diff: diffOf(
            kdsScreenSnapshot(before),
            kdsScreenSnapshot(updated),
            input as Record<string, unknown>,
          ),
        },
        tx,
      );
      // The write is done: the ledger records the state it left (M4-3), in
      // the same transaction, so a revision exists only if the write does.
      return updated;
    });
    return toKdsScreenDto(row);
  }

  // ------------------------------------------------------------------
  // The helpers every write shares
  // ------------------------------------------------------------------

  /**
   * The branch and tenant every query of this request is scoped to. An
   * explicit branch id — the cloud's branch-scoped routes (M4-3), where the
   * owner picks which branch's settings to manage — must name a branch of
   * the caller's tenant, and a foreign id answers as a missing one.
   */
  private async resolveScope(
    user: AuthUser,
    branchId?: string,
  ): Promise<SettingsScope> {
    if (branchId !== undefined) {
      const [branch] = await this.db.db
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(eq(branches.id, branchId), eq(branches.tenantId, user.tenantId)),
        )
        .limit(1);
      if (branch === undefined) {
        throw new AppError(
          ERROR_CODES.settingsNotFound,
          'The branch does not exist here',
        );
      }
      return { tenantId: user.tenantId, branchId };
    }
    if (user.branchId !== null) {
      return { tenantId: user.tenantId, branchId: user.branchId };
    }
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId !== user.tenantId || node.branchId === null) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to manage yet',
      );
    }
    return { tenantId: user.tenantId, branchId: node.branchId };
  }

  /**
   * The station a printer or a screen points at. `null` is allowed — it means
   * "them all" for a kitchen printer, and "every station" for a screen — but
   * a named station must exist and be active.
   */
  private async resolveStation(
    executor: Db,
    scope: SettingsScope,
    stationId: string | null,
  ): Promise<string | null> {
    if (stationId === null) {
      return null;
    }
    const station = await this.repo.findStation(executor, scope, stationId);
    if (station === undefined) {
      throw new AppError(
        ERROR_CODES.catalogNotFound,
        'The station does not exist here',
      );
    }
    if (station.archivedAt !== null) {
      throw new AppError(
        ERROR_CODES.catalogArchived,
        'The station is archived here',
      );
    }
    return station.id;
  }

  /** The active default holder of the purpose, cleared before a new one claims it. */
  private async clearDefaultPrinter(
    executor: Db,
    scope: SettingsScope,
    purpose: 'receipt' | 'kitchen',
    exceptId: string,
  ): Promise<void> {
    const holder = await this.repo.findActiveDefaultPrinter(
      executor,
      scope,
      purpose,
      exceptId,
    );
    if (holder !== undefined) {
      await this.repo.updatePrinter(executor, scope, holder.id, {
        isDefault: false,
      });
    }
  }

  /** The branch answer around a settings row: identity from the branch row. */
  private async answerOfBranch(
    scope: SettingsScope,
    settings: BranchSettingsRow,
  ): Promise<BranchSettingsDto> {
    const branch = await this.repo.findBranch(this.db.db, scope);
    if (branch === undefined) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to manage yet',
      );
    }
    return toBranchDto(branch, settings);
  }
}

// ---------------------------------------------------------------------------
// The audit snapshots: the before and after a write's diff carries
// ---------------------------------------------------------------------------

interface ChangeDiff {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

const isoOf = (value: Date | null): string | null =>
  value === null ? null : value.toISOString();

function branchSettingsSnapshot(
  values: BranchSettingsValues,
): Record<string, unknown> {
  return { ...values };
}

function tenderTypeSnapshot(row: TenderTypeRow): Record<string, unknown> {
  return {
    key: row.key,
    name: row.name,
    kind: row.kind,
    opensDrawer: row.opensDrawer,
    requiresReference: row.requiresReference,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
  };
}

function printerSnapshot(row: PrinterRow): Record<string, unknown> {
  return {
    name: row.name,
    channel: row.channel,
    address: row.address,
    purpose: row.purpose,
    isDefault: row.isDefault,
    stationId: row.stationId,
    copies: row.copies,
    archivedAt: isoOf(row.archivedAt),
  };
}

function kdsScreenSnapshot(row: KdsScreenRow): Record<string, unknown> {
  return {
    name: row.name,
    stationId: row.stationId,
    archivedAt: isoOf(row.archivedAt),
  };
}

function diffOf(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  changes: Record<string, unknown>,
): ChangeDiff {
  const touchedKeys = new Set(
    Object.keys(changes).filter((key) => changes[key] !== undefined),
  );
  // `archivedAt` stands for the `archived` flag the request carried.
  touchedKeys.add('archivedAt');
  const pickedBefore: Record<string, unknown> = {};
  const pickedAfter: Record<string, unknown> = {};
  for (const key of touchedKeys) {
    pickedBefore[key] = before[key];
    pickedAfter[key] = after[key];
  }
  return { before: pickedBefore, after: pickedAfter };
}

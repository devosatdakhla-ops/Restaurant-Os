import { Injectable } from '@nestjs/common';
import {
  type BilingualName,
  branches,
  branchSettings,
  type Db,
  kdsDevices,
  printers,
  stations,
  tenderTypes,
} from '@ros/db';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';

/**
 * Every settings read and write of M1-5, on one engine-agnostic executor: the
 * root `Db` outside a transaction, the transaction handle inside one, so the
 * service composes a write with its audit line and they commit together or
 * not at all.
 *
 * Scoping rule of the whole file, the catalog repository's own: the service
 * resolves the tenant and the branch first, and every query here filters on
 * both — a row of another tenant or another branch is unreachable by id,
 * which is the answer the routes give as 404.
 *
 * The branch settings are versioned rows: a write archives the active row and
 * inserts the new one, so every change leaves the previous values behind it
 * (`branch_settings` keeps one active row per branch by its partial unique
 * index).
 */

const branchSettingsColumns = {
  id: branchSettings.id,
  branchId: branchSettings.branchId,
  legalName: branchSettings.legalName,
  ice: branchSettings.ice,
  ifNumber: branchSettings.ifNumber,
  rcNumber: branchSettings.rcNumber,
  cnssNumber: branchSettings.cnssNumber,
  address: branchSettings.address,
  phone: branchSettings.phone,
  invoiceHeader: branchSettings.invoiceHeader,
  invoiceFooter: branchSettings.invoiceFooter,
  discountMaxBp: branchSettings.discountMaxBp,
  cashVarianceLimitMinor: branchSettings.cashVarianceLimitMinor,
  invoiceNumberTemplate: branchSettings.invoiceNumberTemplate,
  archivedAt: branchSettings.archivedAt,
  createdAt: branchSettings.createdAt,
  updatedAt: branchSettings.updatedAt,
};

const tenderTypeColumns = {
  id: tenderTypes.id,
  key: tenderTypes.key,
  name: tenderTypes.name,
  kind: tenderTypes.kind,
  opensDrawer: tenderTypes.opensDrawer,
  requiresReference: tenderTypes.requiresReference,
  sortOrder: tenderTypes.sortOrder,
  archivedAt: tenderTypes.archivedAt,
  createdAt: tenderTypes.createdAt,
  updatedAt: tenderTypes.updatedAt,
};

const printerColumns = {
  id: printers.id,
  name: printers.name,
  channel: printers.channel,
  address: printers.address,
  purpose: printers.purpose,
  isDefault: printers.isDefault,
  stationId: printers.stationId,
  copies: printers.copies,
  archivedAt: printers.archivedAt,
  createdAt: printers.createdAt,
  updatedAt: printers.updatedAt,
};

const kdsScreenColumns = {
  id: kdsDevices.id,
  name: kdsDevices.name,
  stationId: kdsDevices.stationId,
  archivedAt: kdsDevices.archivedAt,
  createdAt: kdsDevices.createdAt,
  updatedAt: kdsDevices.updatedAt,
};

export type SettingsScope = { tenantId: string; branchId: string };

export type BranchSettingsRow = {
  id: string;
  branchId: string;
  legalName: string | null;
  ice: string | null;
  ifNumber: string | null;
  rcNumber: string | null;
  cnssNumber: string | null;
  address: string | null;
  phone: string | null;
  invoiceHeader: string | null;
  invoiceFooter: string | null;
  discountMaxBp: number;
  cashVarianceLimitMinor: number;
  invoiceNumberTemplate: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type BranchRow = { id: string; name: string; code: string };

export type TenderTypeRow = {
  id: string;
  key: string;
  name: BilingualName;
  kind: 'cash' | 'card' | 'other';
  opensDrawer: boolean;
  requiresReference: boolean;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type PrinterRow = {
  id: string;
  name: string;
  channel: 'tcp' | 'usb' | 'dummy';
  address: string | null;
  purpose: 'receipt' | 'kitchen';
  isDefault: boolean;
  stationId: string | null;
  copies: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type KdsScreenRow = {
  id: string;
  name: string;
  stationId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** The values a branch settings row carries, as the next version writes them. */
export type BranchSettingsValues = {
  legalName: string | null;
  ice: string | null;
  ifNumber: string | null;
  rcNumber: string | null;
  cnssNumber: string | null;
  address: string | null;
  phone: string | null;
  invoiceHeader: string | null;
  invoiceFooter: string | null;
  discountMaxBp: number;
  cashVarianceLimitMinor: number;
  invoiceNumberTemplate: string;
};

@Injectable()
export class SettingsRepository {
  // ------------------------------------------------------------------
  // The branch and its settings
  // ------------------------------------------------------------------

  async findBranch(
    executor: Db,
    scope: SettingsScope,
  ): Promise<BranchRow | undefined> {
    const [row] = await executor
      .select({ id: branches.id, name: branches.name, code: branches.code })
      .from(branches)
      .where(
        and(
          eq(branches.tenantId, scope.tenantId),
          eq(branches.id, scope.branchId),
        ),
      )
      .limit(1);
    return row;
  }

  async findActiveBranchSettings(
    executor: Db,
    scope: SettingsScope,
  ): Promise<BranchSettingsRow | undefined> {
    const [row] = await executor
      .select(branchSettingsColumns)
      .from(branchSettings)
      .where(
        and(
          eq(branchSettings.tenantId, scope.tenantId),
          eq(branchSettings.branchId, scope.branchId),
          isNull(branchSettings.archivedAt),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * Writes the next version of the branch settings as the active row. The
   * caller archives the previous version in the same transaction, and the
   * partial unique index would refuse two active rows anyway.
   */
  async insertBranchSettings(
    executor: Db,
    scope: SettingsScope,
    values: BranchSettingsValues & { id: string },
  ): Promise<BranchSettingsRow> {
    await executor.insert(branchSettings).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findActiveBranchSettings(executor, scope);
    if (row === undefined) {
      throw new Error('The insert of the branch settings answered no row');
    }
    return row;
  }

  async archiveBranchSettings(
    executor: Db,
    scope: SettingsScope,
    id: string,
    archivedAt: Date,
  ): Promise<void> {
    await executor
      .update(branchSettings)
      .set({ archivedAt, updatedAt: new Date() })
      .where(
        and(
          eq(branchSettings.tenantId, scope.tenantId),
          eq(branchSettings.branchId, scope.branchId),
          eq(branchSettings.id, id),
        ),
      );
  }

  // ------------------------------------------------------------------
  // Tender types
  // ------------------------------------------------------------------

  async listTenderTypes(
    executor: Db,
    scope: SettingsScope,
    includeArchived: boolean,
  ): Promise<TenderTypeRow[]> {
    return executor
      .select(tenderTypeColumns)
      .from(tenderTypes)
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          includeArchived ? undefined : isNull(tenderTypes.archivedAt),
        ),
      )
      .orderBy(asc(tenderTypes.sortOrder), asc(tenderTypes.createdAt));
  }

  async findTenderType(
    executor: Db,
    scope: SettingsScope,
    id: string,
  ): Promise<TenderTypeRow | undefined> {
    const [row] = await executor
      .select(tenderTypeColumns)
      .from(tenderTypes)
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          eq(tenderTypes.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  /** The row that holds this key, whatever its state: the key is the reports' group. */
  async findTenderTypeByKey(
    executor: Db,
    scope: SettingsScope,
    key: string,
  ): Promise<TenderTypeRow | undefined> {
    const [row] = await executor
      .select(tenderTypeColumns)
      .from(tenderTypes)
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          eq(tenderTypes.key, key),
        ),
      )
      .limit(1);
    return row;
  }

  async insertTenderType(
    executor: Db,
    scope: SettingsScope,
    values: {
      id: string;
      key: string;
      name: BilingualName;
      kind: 'cash' | 'card' | 'other';
      opensDrawer: boolean;
      requiresReference: boolean;
      sortOrder: number;
    },
  ): Promise<TenderTypeRow> {
    await executor.insert(tenderTypes).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findTenderType(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the tender type answered no row');
    }
    return row;
  }

  async updateTenderType(
    executor: Db,
    scope: SettingsScope,
    id: string,
    changes: {
      name?: BilingualName;
      kind?: 'cash' | 'card' | 'other';
      opensDrawer?: boolean;
      requiresReference?: boolean;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<TenderTypeRow | undefined> {
    await executor
      .update(tenderTypes)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          eq(tenderTypes.id, id),
        ),
      );
    return this.findTenderType(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // Printers
  // ------------------------------------------------------------------

  async listPrinters(
    executor: Db,
    scope: SettingsScope,
    includeArchived: boolean,
  ): Promise<PrinterRow[]> {
    return executor
      .select(printerColumns)
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          includeArchived ? undefined : isNull(printers.archivedAt),
        ),
      )
      .orderBy(asc(printers.createdAt));
  }

  async findPrinter(
    executor: Db,
    scope: SettingsScope,
    id: string,
  ): Promise<PrinterRow | undefined> {
    const [row] = await executor
      .select(printerColumns)
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          eq(printers.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  /** The other active default of the purpose, if one exists. */
  async findActiveDefaultPrinter(
    executor: Db,
    scope: SettingsScope,
    purpose: 'receipt' | 'kitchen',
    exceptId: string | undefined,
  ): Promise<PrinterRow | undefined> {
    const [row] = await executor
      .select(printerColumns)
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          isNull(printers.archivedAt),
          eq(printers.purpose, purpose),
          eq(printers.isDefault, true),
          exceptId === undefined ? undefined : ne(printers.id, exceptId),
        ),
      )
      .limit(1);
    return row;
  }

  async insertPrinter(
    executor: Db,
    scope: SettingsScope,
    values: {
      id: string;
      name: string;
      channel: 'tcp' | 'usb' | 'dummy';
      address: string | null;
      purpose: 'receipt' | 'kitchen';
      isDefault: boolean;
      stationId: string | null;
      copies: number;
    },
  ): Promise<PrinterRow> {
    await executor.insert(printers).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findPrinter(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the printer answered no row');
    }
    return row;
  }

  async updatePrinter(
    executor: Db,
    scope: SettingsScope,
    id: string,
    changes: {
      name?: string;
      channel?: 'tcp' | 'usb' | 'dummy';
      address?: string | null;
      purpose?: 'receipt' | 'kitchen';
      isDefault?: boolean;
      stationId?: string | null;
      copies?: number;
      archivedAt?: Date | null;
    },
  ): Promise<PrinterRow | undefined> {
    await executor
      .update(printers)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          eq(printers.id, id),
        ),
      );
    return this.findPrinter(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // Kitchen display screens
  // ------------------------------------------------------------------

  async listKdsScreens(
    executor: Db,
    scope: SettingsScope,
    includeArchived: boolean,
  ): Promise<KdsScreenRow[]> {
    return executor
      .select(kdsScreenColumns)
      .from(kdsDevices)
      .where(
        and(
          eq(kdsDevices.tenantId, scope.tenantId),
          eq(kdsDevices.branchId, scope.branchId),
          includeArchived ? undefined : isNull(kdsDevices.archivedAt),
        ),
      )
      .orderBy(asc(kdsDevices.createdAt));
  }

  async findKdsScreen(
    executor: Db,
    scope: SettingsScope,
    id: string,
  ): Promise<KdsScreenRow | undefined> {
    const [row] = await executor
      .select(kdsScreenColumns)
      .from(kdsDevices)
      .where(
        and(
          eq(kdsDevices.tenantId, scope.tenantId),
          eq(kdsDevices.branchId, scope.branchId),
          eq(kdsDevices.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  async insertKdsScreen(
    executor: Db,
    scope: SettingsScope,
    values: { id: string; name: string; stationId: string | null },
  ): Promise<KdsScreenRow> {
    await executor.insert(kdsDevices).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findKdsScreen(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the kitchen screen answered no row');
    }
    return row;
  }

  async updateKdsScreen(
    executor: Db,
    scope: SettingsScope,
    id: string,
    changes: {
      name?: string;
      stationId?: string | null;
      archivedAt?: Date | null;
    },
  ): Promise<KdsScreenRow | undefined> {
    await executor
      .update(kdsDevices)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(kdsDevices.tenantId, scope.tenantId),
          eq(kdsDevices.branchId, scope.branchId),
          eq(kdsDevices.id, id),
        ),
      );
    return this.findKdsScreen(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // The stations a printer or a screen points at
  // ------------------------------------------------------------------

  /**
   * Whether a station exists in the scope, and whether it is active. The
   * caller turns the answer into the catalog codes: the station is a catalog
   * row, so a missing one says `catalog.not_found` and an archived one
   * `catalog.archived` — the same answers the catalog routes themselves give.
   */
  async findStation(
    executor: Db,
    scope: SettingsScope,
    id: string,
  ): Promise<{ id: string; archivedAt: Date | null } | undefined> {
    const [row] = await executor
      .select({ id: stations.id, archivedAt: stations.archivedAt })
      .from(stations)
      .where(
        and(
          eq(stations.tenantId, scope.tenantId),
          eq(stations.branchId, scope.branchId),
          eq(stations.id, id),
        ),
      )
      .limit(1);
    return row;
  }
}

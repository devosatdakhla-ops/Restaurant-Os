import {
  type BranchSettingsDto,
  type KdsScreenDto,
  type PrinterDto,
  type TenderTypeDto,
} from '@ros/shared/schemas/settings';

import {
  type BranchRow,
  type BranchSettingsRow,
  type BranchSettingsValues,
  type KdsScreenRow,
  type PrinterRow,
  type TenderTypeRow,
} from './settings.repository.js';

/**
 * The one mapping from a settings row to the shape the routes and the sync
 * answer: the routes of M1-5, the cloud's branch-scoped routes (M4-3) and the
 * settings ledger build their answers through the same functions, so the two
 * ends of a sync can never disagree about what a settings row looks like.
 */

const isoOf = (value: Date | null): string | null =>
  value === null ? null : value.toISOString();

/**
 * The settings the branch answers before its first write, equal to the column
 * defaults of `branch_settings`: the legal identity starts empty, a manual
 * discount is capped at 10 %, a shift's cash variance is tolerated up to
 * 50.00 MAD, and the numbering template is the default shape.
 */
export const BRANCH_SETTINGS_DEFAULTS: BranchSettingsValues = {
  legalName: null,
  ice: null,
  ifNumber: null,
  rcNumber: null,
  cnssNumber: null,
  address: null,
  phone: null,
  invoiceHeader: null,
  invoiceFooter: null,
  discountMaxBp: 1000,
  cashVarianceLimitMinor: 5000,
  invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
};

export function settingsValuesOf(row: BranchSettingsRow): BranchSettingsValues {
  return {
    legalName: row.legalName,
    ice: row.ice,
    ifNumber: row.ifNumber,
    rcNumber: row.rcNumber,
    cnssNumber: row.cnssNumber,
    address: row.address,
    phone: row.phone,
    invoiceHeader: row.invoiceHeader,
    invoiceFooter: row.invoiceFooter,
    discountMaxBp: row.discountMaxBp,
    cashVarianceLimitMinor: row.cashVarianceLimitMinor,
    invoiceNumberTemplate: row.invoiceNumberTemplate,
  };
}

export function toBranchDto(
  branch: BranchRow,
  settings: BranchSettingsRow | undefined,
): BranchSettingsDto {
  // No write yet: the defaults are the answer, and `settingsUpdatedAt` says so.
  const values = settings
    ? settingsValuesOf(settings)
    : { ...BRANCH_SETTINGS_DEFAULTS };
  return {
    id: branch.id,
    name: branch.name,
    code: branch.code,
    ...values,
    settingsUpdatedAt: settings ? isoOf(settings.updatedAt) : null,
  };
}

export function toTenderTypeDto(row: TenderTypeRow): TenderTypeDto {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    kind: row.kind,
    opensDrawer: row.opensDrawer,
    requiresReference: row.requiresReference,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPrinterDto(row: PrinterRow): PrinterDto {
  return {
    id: row.id,
    name: row.name,
    channel: row.channel,
    address: row.address,
    purpose: row.purpose,
    isDefault: row.isDefault,
    stationId: row.stationId,
    copies: row.copies,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The screen answers with the link the browser opens, beside its fields. */
export function toKdsScreenDto(row: KdsScreenRow): KdsScreenDto {
  return {
    id: row.id,
    name: row.name,
    stationId: row.stationId,
    link: `/kds/${row.id}`,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

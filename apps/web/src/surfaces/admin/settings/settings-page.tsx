import type {
  BilingualNameDto,
  StationDto,
  TaxRateDto,
} from '@ros/shared/schemas/catalog';
import type {
  BranchSettingsDto,
  KdsScreenDto,
  PrinterDto,
  TenderTypeDto,
} from '@ros/shared/schemas/settings';
import {
  type CloudBranch,
  cloudBranchListSchema,
} from '@ros/shared/schemas/sync';
import { Button, Dialog, Input } from '@ros/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { fetchJson } from '../../../app/api-client.js';
import {
  useAdminStations,
  useAdminTaxRates,
} from '../../../features/catalog/catalog-data.js';
import { describeAdminErrorKey } from '../../../features/catalog/catalog-errors.js';
import {
  percentToRateBp,
  rateBpToPercent,
  useBranch,
  useCreateKdsScreen,
  useCreatePrinter,
  useCreateStation,
  useCreateTaxRate,
  useCreateTenderType,
  useKdsScreens,
  usePrinters,
  useTenderTypes,
  useTestPrinter,
  useUpdateBranch,
  useUpdateKdsScreen,
  useUpdatePrinter,
  useUpdateStation,
  useUpdateTaxRate,
  useUpdateTenderType,
} from '../../../features/settings/settings-data.js';

/** What the page says under the title after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/** A failed write says why, in the manager's language, under the page title. */
function describeFailure(error: unknown, t: (key: string) => string): string {
  return t(describeAdminErrorKey(error));
}

/** The Arabic name is what the branch works in; the French name rides beside it. */
function nameOf(name: BilingualNameDto): string {
  return name.fr === undefined || name.fr === ''
    ? name.ar
    : `${name.ar} (${name.fr})`;
}

/**
 * The settings of the branch (M1-10): the legal identity and the invoice
 * texts, the tax rates and the kitchen stations, the ways the customer pays,
 * the printers, and the kitchen display screens with their links. Every
 * section is a card, every write says what it did, and every failure says
 * why — the writes ride the `branch.write` routes of M1-5, and the server
 * writes their audit lines itself.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const [search] = useSearchParams();
  // The branch the branches screen picked (M4-7): present on the cloud, where
  // the settings routes are branch-scoped. Absent on the branch, whose routes
  // are its own.
  const branchId = search.get('branch') ?? undefined;
  const onCloud = branchId !== undefined;

  // The picker's list: a route only the cloud serves, so a failure here says
  // nothing and the page keeps its branch-server manners.
  const branches = useQuery({
    queryKey: ['settings', 'branch-picker'] as const,
    queryFn: () => fetchJson('/api/v1/branches', cloudBranchListSchema),
    staleTime: 30_000,
  });

  const branch = useBranch(branchId);
  const tenders = useTenderTypes(branchId);
  const printers = usePrinters(branchId);
  const screens = useKdsScreens(branchId);
  const taxRates = useAdminTaxRates();
  const stations = useAdminStations();

  const [status, setStatus] = useState<PageStatus | null>(null);

  // The two catalog sections are the branch's own menu facts: on the cloud
  // the menu flows by adoption (M4-6), so the page leaves them to the branch.
  const queries = onCloud
    ? [branch, tenders, printers, screens]
    : [branch, tenders, printers, screens, taxRates, stations];
  const loading = queries.some((query) => query.isPending);
  const failed = queries.find((query) => query.isError)?.error ?? undefined;

  if (failed !== undefined) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.settings.title')}
        </h1>
        <div
          role="alert"
          className="flex items-center gap-3 rounded-md bg-surface-raised p-4 text-fg"
        >
          <span>
            {t('admin.settings.loadFailed')} —{' '}
            {t(describeAdminErrorKey(failed))}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              for (const query of queries) {
                void query.refetch();
              }
            }}
          >
            {t('admin.settings.retry')}
          </Button>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.settings.title')}
        </h1>
        <p role="status" className="text-fg-muted">
          {t('admin.settings.loading')}
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-fg">
        {t('admin.settings.title')}
      </h1>

      {status !== null ? (
        <p
          role="status"
          className={`rounded-md p-3 ${
            status.tone === 'success'
              ? 'bg-surface-raised text-fg'
              : 'bg-surface-raised text-danger'
          }`}
        >
          {status.text}
        </p>
      ) : null}

      {onCloud ? <BranchPicker branches={branches.data ?? []} /> : null}

      {onCloud ? null : <DesktopMaintenanceSection onStatus={setStatus} />}

      {branch.data !== undefined ? (
        <BranchSection
          key={`branch-${branch.data.settingsUpdatedAt ?? 'initial'}`}
          row={branch.data}
          onStatus={setStatus}
        />
      ) : null}
      {onCloud ? null : (
        <>
          <TaxRatesSection
            rates={(taxRates.data ?? []) as TaxRateDto[]}
            onStatus={setStatus}
          />
          <StationsSection
            stations={(stations.data ?? []) as StationDto[]}
            onStatus={setStatus}
          />
        </>
      )}
      <TendersSection tenders={tenders.data ?? []} onStatus={setStatus} />
      <PrintersSection
        printers={printers.data ?? []}
        stations={(stations.data ?? []) as StationDto[]}
        onStatus={setStatus}
      />
      <KdsScreensSection
        screens={screens.data ?? []}
        stations={(onCloud ? [] : (stations.data ?? [])) as StationDto[]}
        onStatus={setStatus}
      />
    </section>
  );
}

/** The branches the cloud holds, each leading to its own settings. */
function BranchPicker({ branches }: { branches: CloudBranch[] }) {
  const { t } = useTranslation();
  if (branches.length === 0) {
    return null;
  }
  return (
    <nav
      aria-label={t('admin.settings.picker')}
      className="flex flex-wrap gap-2"
    >
      {branches.map((branch) => (
        <Link
          key={branch.id}
          to={`/admin/settings?branch=${branch.id}`}
          className="rounded-md border border-border bg-surface px-3 py-2 text-fg hover:bg-surface-sunken"
        >
          {branch.name}
        </Link>
      ))}
    </nav>
  );
}

function DesktopMaintenanceSection({ onStatus }: SectionProps) {
  const { t } = useTranslation();
  const desktop = window.desktop;
  const [kiosk, setKioskState] = useState(false);
  if (desktop === undefined) return null;

  const run = async (action: 'backup' | 'restore') => {
    try {
      const path = await desktop[action]();
      if (path !== undefined) {
        onStatus({
          tone: 'success',
          text:
            action === 'backup'
              ? t('admin.settings.desktop.backedUp', { path })
              : t('admin.settings.desktop.restored'),
        });
      }
    } catch {
      onStatus({
        tone: 'error',
        text: t('admin.settings.desktop.failed'),
      });
    }
  };

  return (
    <Card
      title={t('admin.settings.desktop.title')}
      hint={t('admin.settings.desktop.hint')}
      labelledBy="desktop-maintenance"
    >
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void run('backup')}
        >
          {t('admin.settings.desktop.backup')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void run('restore')}
        >
          {t('admin.settings.desktop.restore')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            try {
              const enabled = await desktop.setKiosk(!kiosk);
              setKioskState(enabled);
              onStatus({
                tone: 'success',
                text: enabled
                  ? t('admin.settings.desktop.kioskOn')
                  : t('admin.settings.desktop.kioskOff'),
              });
            } catch {
              onStatus({
                tone: 'error',
                text: t('admin.settings.desktop.failed'),
              });
            }
          }}
        >
          {kiosk
            ? t('admin.settings.desktop.kioskOff')
            : t('admin.settings.desktop.kioskOn')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            try {
              await desktop.setAutostart(true);
              onStatus({
                tone: 'success',
                text: t('admin.settings.desktop.autostartOn'),
              });
            } catch {
              onStatus({
                tone: 'error',
                text: t('admin.settings.desktop.failed'),
              });
            }
          }}
        >
          {t('admin.settings.desktop.autostartOn')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            try {
              const license = await desktop.importLicense();
              onStatus({
                tone: license === undefined ? 'error' : 'success',
                text:
                  license === undefined
                    ? t('admin.settings.desktop.failed')
                    : t('admin.settings.desktop.licenseImported'),
              });
            } catch {
              onStatus({
                tone: 'error',
                text: t('admin.settings.desktop.failed'),
              });
            }
          }}
        >
          {t('admin.settings.desktop.license')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            try {
              await desktop.installUpdate();
            } catch {
              onStatus({
                tone: 'error',
                text: t('admin.settings.desktop.updateFailed'),
              });
            }
          }}
        >
          {t('admin.settings.desktop.update')}
        </Button>
      </div>
    </Card>
  );
}

interface SectionProps {
  onStatus: (status: PageStatus) => void;
}

/** One card of the settings page: a heading and its rows. */
function Card({
  title,
  hint,
  action,
  children,
  labelledBy,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  labelledBy: string;
}) {
  return (
    <section
      aria-label={labelledBy}
      className="flex flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-fg">{title}</h2>
          {hint !== undefined ? (
            <p className="text-sm text-fg-muted">{hint}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A badge the rows carry: الافتراضية, مؤرشف, and the like. */
function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded bg-surface-sunken px-2 py-0.5 text-sm text-fg-muted">
      {children}
    </span>
  );
}

/** The two name fields of a bilingual row, shared by every create dialog. */
function BilingualNameFields({
  nameArLabel,
  nameFrLabel,
  nameAr,
  onNameAr,
  nameFr,
  onNameFr,
}: {
  nameArLabel: string;
  nameFrLabel: string;
  nameAr: string;
  onNameAr: (value: string) => void;
  nameFr: string;
  onNameFr: (value: string) => void;
}) {
  return (
    <>
      <Input
        label={nameArLabel}
        value={nameAr}
        onChange={(e) => onNameAr(e.target.value)}
      />
      <Input
        label={nameFrLabel}
        value={nameFr}
        onChange={(e) => onNameFr(e.target.value)}
      />
    </>
  );
}

/** Builds the bilingual name a row carries: Arabic required, French optional. */
function bilingualName(
  nameAr: string,
  nameFr: string,
): BilingualNameDto | null {
  const ar = nameAr.trim();
  if (ar.length === 0) {
    return null;
  }
  const fr = nameFr.trim();
  return fr.length === 0 ? { ar } : { ar, fr };
}

// ---------------------------------------------------------------------------
// The branch itself
// ---------------------------------------------------------------------------

function BranchSection({
  row,
  onStatus,
}: {
  /** Non-null: the shell renders this only after the branch answer landed. */
  row: BranchSettingsDto;
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdateBranch();

  // The fields initialize from the row, and the parent's `key` remounts this
  // form when a saved write comes back with a new `settingsUpdatedAt` — so a
  // refill never fights the field the manager is typing in.
  const [legalName, setLegalName] = useState(row.legalName ?? '');
  const [ice, setIce] = useState(row.ice ?? '');
  const [ifNumber, setIfNumber] = useState(row.ifNumber ?? '');
  const [rcNumber, setRcNumber] = useState(row.rcNumber ?? '');
  const [cnssNumber, setCnssNumber] = useState(row.cnssNumber ?? '');
  const [address, setAddress] = useState(row.address ?? '');
  const [phone, setPhone] = useState(row.phone ?? '');
  const [invoiceHeader, setInvoiceHeader] = useState(row.invoiceHeader ?? '');
  const [invoiceFooter, setInvoiceFooter] = useState(row.invoiceFooter ?? '');
  const [discountMax, setDiscountMax] = useState(
    String(row.discountMaxBp / 100),
  );
  const [cashVariance, setCashVariance] = useState(
    String(row.cashVarianceLimitMinor / 100),
  );
  const [template, setTemplate] = useState(row.invoiceNumberTemplate);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const save = (): void => {
    setFieldError(null);
    const discountBp = percentToRateBp(discountMax);
    if (discountBp === null) {
      setFieldError(t('admin.settings.branch.discountInvalid'));
      return;
    }
    const variance = Number(cashVariance);
    if (
      !/^\d{1,7}(\.\d{1,2})?$/.test(cashVariance) ||
      !Number.isFinite(variance)
    ) {
      setFieldError(t('admin.settings.branch.varianceInvalid'));
      return;
    }
    if (!template.includes('{SEQ')) {
      setFieldError(t('admin.settings.branch.templateInvalid'));
      return;
    }

    update.mutate(
      {
        legalName: legalName.trim() === '' ? null : legalName.trim(),
        ice: ice.trim() === '' ? null : ice.trim(),
        ifNumber: ifNumber.trim() === '' ? null : ifNumber.trim(),
        rcNumber: rcNumber.trim() === '' ? null : rcNumber.trim(),
        cnssNumber: cnssNumber.trim() === '' ? null : cnssNumber.trim(),
        address: address.trim() === '' ? null : address.trim(),
        phone: phone.trim() === '' ? null : phone.trim(),
        invoiceHeader:
          invoiceHeader.trim() === '' ? null : invoiceHeader.trim(),
        invoiceFooter:
          invoiceFooter.trim() === '' ? null : invoiceFooter.trim(),
        discountMaxBp: discountBp,
        cashVarianceLimitMinor: Math.round(variance * 100),
        invoiceNumberTemplate: template.trim(),
      },
      {
        onSuccess: () =>
          onStatus({ tone: 'success', text: t('admin.settings.branch.saved') }),
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  return (
    <Card
      labelledBy={t('admin.settings.branch.title')}
      title={t('admin.settings.branch.title')}
      hint={t('admin.settings.branch.hint', { name: row.name, code: row.code })}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label={t('admin.settings.branch.legalName')}
          value={legalName}
          onChange={(e) => setLegalName(e.target.value)}
        />
        <Input
          label={t('admin.settings.branch.phone')}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          inputMode="tel"
        />
        <Input
          label={t('admin.settings.branch.ice')}
          value={ice}
          onChange={(e) => setIce(e.target.value)}
          inputMode="numeric"
        />
        <Input
          label={t('admin.settings.branch.ifNumber')}
          value={ifNumber}
          onChange={(e) => setIfNumber(e.target.value)}
          inputMode="numeric"
        />
        <Input
          label={t('admin.settings.branch.rcNumber')}
          value={rcNumber}
          onChange={(e) => setRcNumber(e.target.value)}
          inputMode="numeric"
        />
        <Input
          label={t('admin.settings.branch.cnssNumber')}
          value={cnssNumber}
          onChange={(e) => setCnssNumber(e.target.value)}
          inputMode="numeric"
        />
      </div>
      <Input
        label={t('admin.settings.branch.address')}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label={t('admin.settings.branch.invoiceHeader')}
          value={invoiceHeader}
          onChange={(e) => setInvoiceHeader(e.target.value)}
        />
        <Input
          label={t('admin.settings.branch.invoiceFooter')}
          value={invoiceFooter}
          onChange={(e) => setInvoiceFooter(e.target.value)}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Input
          label={t('admin.settings.branch.discountMax')}
          value={discountMax}
          onChange={(e) => setDiscountMax(e.target.value)}
          inputMode="decimal"
        />
        <Input
          label={t('admin.settings.branch.cashVariance')}
          value={cashVariance}
          onChange={(e) => setCashVariance(e.target.value)}
          inputMode="decimal"
        />
        <Input
          label={t('admin.settings.branch.template')}
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
        />
      </div>
      {fieldError !== null ? (
        <p role="alert" className="text-sm text-danger">
          {fieldError}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button loading={update.isPending} onClick={save}>
          {t('admin.settings.branch.save')}
        </Button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Tax rates
// ---------------------------------------------------------------------------

function TaxRatesSection({
  rates,
  onStatus,
}: {
  rates: TaxRateDto[];
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdateTaxRate();
  const create = useCreateTaxRate();
  const [adding, setAdding] = useState(false);
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [percent, setPercent] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const closeDialog = (): void => {
    setNameAr('');
    setNameFr('');
    setPercent('');
    setIsDefault(false);
    setFieldError(null);
    setAdding(false);
  };

  const submit = (): void => {
    const name = bilingualName(nameAr, nameFr);
    const rateBp = percentToRateBp(percent);
    if (name === null) {
      setFieldError(t('admin.settings.taxes.nameRequired'));
      return;
    }
    if (rateBp === null) {
      setFieldError(t('admin.settings.taxes.percentInvalid'));
      return;
    }
    create.mutate(
      { name, rateBp, isDefault },
      {
        onSuccess: (rate) => {
          closeDialog();
          onStatus({
            tone: 'success',
            text: t('admin.settings.taxes.created', {
              name: nameOf(rate.name),
            }),
          });
        },
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  return (
    <Card
      labelledBy={t('admin.settings.taxes.title')}
      title={t('admin.settings.taxes.title')}
      hint={t('admin.settings.taxes.hint')}
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('admin.settings.taxes.add')}
        </Button>
      }
    >
      {rates.length === 0 ? (
        <p className="text-fg-muted">{t('admin.settings.taxes.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rates.map((rate) => (
            <li
              key={rate.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-raised p-3"
            >
              <p className="font-medium text-fg">
                {nameOf(rate.name)}
                <span className="ms-2 text-fg-muted">
                  {t('admin.settings.taxes.percent', {
                    percent: rateBpToPercent(rate.rateBp),
                  })}
                </span>
                {rate.isDefault ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.defaultBadge')}</Badge>
                  </span>
                ) : null}
                {rate.archivedAt !== null ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.archivedBadge')}</Badge>
                  </span>
                ) : null}
              </p>
              <div className="flex gap-2">
                {!rate.isDefault && rate.archivedAt === null ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      update.mutate(
                        { id: rate.id, input: { isDefault: true } },
                        {
                          onSuccess: (updated) =>
                            onStatus({
                              tone: 'success',
                              text: t('admin.settings.taxes.defaultSet', {
                                name: nameOf(updated.name),
                              }),
                            }),
                          onError: (error) =>
                            onStatus({
                              tone: 'error',
                              text: describeFailure(error, t),
                            }),
                        },
                      )
                    }
                  >
                    {t('admin.settings.setDefault')}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    update.mutate(
                      {
                        id: rate.id,
                        input: { archived: rate.archivedAt === null },
                      },
                      {
                        onSuccess: (updated) =>
                          onStatus({
                            tone: 'success',
                            text:
                              updated.archivedAt !== null
                                ? t('admin.settings.taxes.archived', {
                                    name: nameOf(updated.name),
                                  })
                                : t('admin.settings.taxes.restored', {
                                    name: nameOf(updated.name),
                                  }),
                          }),
                        onError: (error) =>
                          onStatus({
                            tone: 'error',
                            text: describeFailure(error, t),
                          }),
                      },
                    )
                  }
                >
                  {t(
                    rate.archivedAt === null
                      ? 'admin.settings.archive'
                      : 'admin.settings.restore',
                  )}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={t('admin.settings.taxes.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <BilingualNameFields
            nameArLabel={t('admin.settings.nameAr')}
            nameFrLabel={t('admin.settings.nameFr')}
            nameAr={nameAr}
            onNameAr={setNameAr}
            nameFr={nameFr}
            onNameFr={setNameFr}
          />
          <Input
            label={t('admin.settings.taxes.percentField')}
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            inputMode="decimal"
          />
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            {t('admin.settings.taxes.isDefault')}
          </label>
          {fieldError !== null ? (
            <p role="alert" className="text-sm text-danger">
              {fieldError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {t('admin.settings.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending} onClick={submit}>
              {t('admin.settings.create')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Stations
// ---------------------------------------------------------------------------

function StationsSection({
  stations,
  onStatus,
}: {
  stations: StationDto[];
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdateStation();
  const create = useCreateStation();
  const [adding, setAdding] = useState(false);
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const closeDialog = (): void => {
    setNameAr('');
    setNameFr('');
    setFieldError(null);
    setAdding(false);
  };

  const submit = (): void => {
    const name = bilingualName(nameAr, nameFr);
    if (name === null) {
      setFieldError(t('admin.settings.taxes.nameRequired'));
      return;
    }
    create.mutate(
      { name, sortOrder: (stations.at(-1)?.sortOrder ?? 0) + 10 },
      {
        onSuccess: (station) => {
          closeDialog();
          onStatus({
            tone: 'success',
            text: t('admin.settings.stations.created', {
              name: nameOf(station.name),
            }),
          });
        },
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  return (
    <Card
      labelledBy={t('admin.settings.stations.title')}
      title={t('admin.settings.stations.title')}
      hint={t('admin.settings.stations.hint')}
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('admin.settings.stations.add')}
        </Button>
      }
    >
      {stations.length === 0 ? (
        <p className="text-fg-muted">{t('admin.settings.stations.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {stations.map((station) => (
            <li
              key={station.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-raised p-3"
            >
              <p className="font-medium text-fg">
                {nameOf(station.name)}
                {station.archivedAt !== null ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.archivedBadge')}</Badge>
                  </span>
                ) : null}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  update.mutate(
                    {
                      id: station.id,
                      input: { archived: station.archivedAt === null },
                    },
                    {
                      onSuccess: (updated) =>
                        onStatus({
                          tone: 'success',
                          text:
                            updated.archivedAt !== null
                              ? t('admin.settings.stations.archived', {
                                  name: nameOf(updated.name),
                                })
                              : t('admin.settings.stations.restored', {
                                  name: nameOf(updated.name),
                                }),
                        }),
                      onError: (error) =>
                        onStatus({
                          tone: 'error',
                          text: describeFailure(error, t),
                        }),
                    },
                  )
                }
              >
                {t(
                  station.archivedAt === null
                    ? 'admin.settings.archive'
                    : 'admin.settings.restore',
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={t('admin.settings.stations.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <BilingualNameFields
            nameArLabel={t('admin.settings.nameAr')}
            nameFrLabel={t('admin.settings.nameFr')}
            nameAr={nameAr}
            onNameAr={setNameAr}
            nameFr={nameFr}
            onNameFr={setNameFr}
          />
          {fieldError !== null ? (
            <p role="alert" className="text-sm text-danger">
              {fieldError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {t('admin.settings.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending} onClick={submit}>
              {t('admin.settings.create')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Tender types — the ways the customer pays
// ---------------------------------------------------------------------------

function TendersSection({
  tenders,
  onStatus,
}: {
  tenders: TenderTypeDto[];
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdateTenderType();
  const create = useCreateTenderType();
  const [adding, setAdding] = useState(false);
  const [key, setKey] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [kind, setKind] = useState<'cash' | 'card' | 'other'>('other');
  const [opensDrawer, setOpensDrawer] = useState(false);
  const [requiresReference, setRequiresReference] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const closeDialog = (): void => {
    setKey('');
    setNameAr('');
    setNameFr('');
    setKind('other');
    setOpensDrawer(false);
    setRequiresReference(false);
    setFieldError(null);
    setAdding(false);
  };

  const submit = (): void => {
    const name = bilingualName(nameAr, nameFr);
    if (!/^[a-z][a-z0-9_]*$/.test(key.trim())) {
      setFieldError(t('admin.settings.tenders.keyInvalid'));
      return;
    }
    if (name === null) {
      setFieldError(t('admin.settings.taxes.nameRequired'));
      return;
    }
    create.mutate(
      {
        key: key.trim(),
        name,
        kind,
        opensDrawer,
        requiresReference,
        sortOrder: (tenders.at(-1)?.sortOrder ?? 0) + 10,
      },
      {
        onSuccess: (tender) => {
          closeDialog();
          onStatus({
            tone: 'success',
            text: t('admin.settings.tenders.created', {
              name: nameOf(tender.name),
            }),
          });
        },
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  const kindLabel = (value: TenderTypeDto['kind']): string =>
    t(`admin.settings.tenders.kinds.${value}`);

  return (
    <Card
      labelledBy={t('admin.settings.tenders.title')}
      title={t('admin.settings.tenders.title')}
      hint={t('admin.settings.tenders.hint')}
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('admin.settings.tenders.add')}
        </Button>
      }
    >
      {tenders.length === 0 ? (
        <p className="text-fg-muted">{t('admin.settings.tenders.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tenders.map((tender) => (
            <li
              key={tender.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-raised p-3"
            >
              <p className="font-medium text-fg">
                {nameOf(tender.name)}
                <span className="ms-2 font-mono text-sm text-fg-muted">
                  {tender.key}
                </span>
                <span className="ms-2">
                  <Badge>{kindLabel(tender.kind)}</Badge>
                </span>
                {tender.archivedAt !== null ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.disabledBadge')}</Badge>
                  </span>
                ) : null}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  update.mutate(
                    {
                      id: tender.id,
                      input: { archived: tender.archivedAt === null },
                    },
                    {
                      onSuccess: (updated) =>
                        onStatus({
                          tone: 'success',
                          text:
                            updated.archivedAt !== null
                              ? t('admin.settings.tenders.disabled', {
                                  name: nameOf(updated.name),
                                })
                              : t('admin.settings.tenders.enabled', {
                                  name: nameOf(updated.name),
                                }),
                        }),
                      onError: (error) =>
                        onStatus({
                          tone: 'error',
                          text: describeFailure(error, t),
                        }),
                    },
                  )
                }
              >
                {t(
                  tender.archivedAt === null
                    ? 'admin.settings.tenders.disable'
                    : 'admin.settings.tenders.enable',
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={t('admin.settings.tenders.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <Input
            label={t('admin.settings.tenders.key')}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <BilingualNameFields
            nameArLabel={t('admin.settings.nameAr')}
            nameFrLabel={t('admin.settings.nameFr')}
            nameAr={nameAr}
            onNameAr={setNameAr}
            nameFr={nameFr}
            onNameFr={setNameFr}
          />
          <label className="flex flex-col gap-1 text-sm font-medium text-fg">
            {t('admin.settings.tenders.kind')}
            <select
              value={kind}
              onChange={(e) =>
                setKind(e.target.value as 'cash' | 'card' | 'other')
              }
              className="h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg"
            >
              <option value="cash">
                {t('admin.settings.tenders.kinds.cash')}
              </option>
              <option value="card">
                {t('admin.settings.tenders.kinds.card')}
              </option>
              <option value="other">
                {t('admin.settings.tenders.kinds.other')}
              </option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              checked={opensDrawer}
              onChange={(e) => setOpensDrawer(e.target.checked)}
            />
            {t('admin.settings.tenders.opensDrawer')}
          </label>
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              checked={requiresReference}
              onChange={(e) => setRequiresReference(e.target.checked)}
            />
            {t('admin.settings.tenders.requiresReference')}
          </label>
          {fieldError !== null ? (
            <p role="alert" className="text-sm text-danger">
              {fieldError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {t('admin.settings.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending} onClick={submit}>
              {t('admin.settings.create')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Printers
// ---------------------------------------------------------------------------

function PrintersSection({
  printers,
  stations,
  onStatus,
}: {
  printers: PrinterDto[];
  stations: StationDto[];
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdatePrinter();
  const create = useCreatePrinter();
  const test = useTestPrinter();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'tcp' | 'usb' | 'dummy'>('tcp');
  const [address, setAddress] = useState('');
  const [purpose, setPurpose] = useState<'receipt' | 'kitchen'>('receipt');
  const [stationId, setStationId] = useState('');
  const [copies, setCopies] = useState('1');
  const [isDefault, setIsDefault] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const closeDialog = (): void => {
    setName('');
    setChannel('tcp');
    setAddress('');
    setPurpose('receipt');
    setStationId('');
    setCopies('1');
    setIsDefault(false);
    setFieldError(null);
    setAdding(false);
  };

  const submit = (): void => {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setFieldError(t('admin.settings.printers.nameRequired'));
      return;
    }
    if (
      channel === 'tcp' &&
      !/^[A-Za-z0-9._-]+:(\d{1,5})$/.test(address.trim())
    ) {
      setFieldError(t('admin.settings.printers.addressInvalid'));
      return;
    }
    const copiesNumber = Number(copies);
    if (
      !Number.isInteger(copiesNumber) ||
      copiesNumber < 1 ||
      copiesNumber > 4
    ) {
      setFieldError(t('admin.settings.printers.copiesInvalid'));
      return;
    }
    create.mutate(
      {
        name: trimmedName,
        channel,
        address: channel === 'tcp' ? address.trim() : null,
        purpose,
        stationId: purpose === 'kitchen' && stationId !== '' ? stationId : null,
        copies: copiesNumber,
        isDefault,
      },
      {
        onSuccess: (printer) => {
          closeDialog();
          onStatus({
            tone: 'success',
            text: t('admin.settings.printers.created', { name: printer.name }),
          });
        },
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  const purposeLabel = (value: PrinterDto['purpose']): string =>
    t(`admin.settings.printers.purposes.${value}`);

  return (
    <Card
      labelledBy={t('admin.settings.printers.title')}
      title={t('admin.settings.printers.title')}
      hint={t('admin.settings.printers.hint')}
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('admin.settings.printers.add')}
        </Button>
      }
    >
      {printers.length === 0 ? (
        <p className="text-fg-muted">{t('admin.settings.printers.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {printers.map((printer) => (
            <li
              key={printer.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-raised p-3"
            >
              <p className="font-medium text-fg">
                {printer.name}
                <span className="ms-2">
                  <Badge>{purposeLabel(printer.purpose)}</Badge>
                </span>
                {printer.address !== null ? (
                  <span className="ms-2 font-mono text-sm text-fg-muted">
                    {printer.address}
                  </span>
                ) : null}
                {printer.isDefault ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.defaultBadge')}</Badge>
                  </span>
                ) : null}
                {printer.archivedAt !== null ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.archivedBadge')}</Badge>
                  </span>
                ) : null}
              </p>
              <div className="flex gap-2">
                {printer.archivedAt === null ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={
                      test.isPending && test.variables?.id === printer.id
                    }
                    onClick={() =>
                      test.mutate(
                        { id: printer.id },
                        {
                          onSuccess: () =>
                            onStatus({
                              tone: 'success',
                              text: t('admin.settings.printers.testQueued', {
                                name: printer.name,
                              }),
                            }),
                          onError: (error: unknown) =>
                            onStatus({
                              tone: 'error',
                              text: describeFailure(error, t),
                            }),
                        },
                      )
                    }
                  >
                    {t('admin.settings.printers.test')}
                  </Button>
                ) : null}
                {!printer.isDefault && printer.archivedAt === null ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      update.mutate(
                        { id: printer.id, input: { isDefault: true } },
                        {
                          onSuccess: (updated) =>
                            onStatus({
                              tone: 'success',
                              text: t('admin.settings.printers.defaultSet', {
                                name: updated.name,
                              }),
                            }),
                          onError: (error) =>
                            onStatus({
                              tone: 'error',
                              text: describeFailure(error, t),
                            }),
                        },
                      )
                    }
                  >
                    {t('admin.settings.setDefault')}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    update.mutate(
                      {
                        id: printer.id,
                        input: { archived: printer.archivedAt === null },
                      },
                      {
                        onSuccess: (updated) =>
                          onStatus({
                            tone: 'success',
                            text:
                              updated.archivedAt !== null
                                ? t('admin.settings.printers.archived', {
                                    name: updated.name,
                                  })
                                : t('admin.settings.printers.restored', {
                                    name: updated.name,
                                  }),
                          }),
                        onError: (error) =>
                          onStatus({
                            tone: 'error',
                            text: describeFailure(error, t),
                          }),
                      },
                    )
                  }
                >
                  {t(
                    printer.archivedAt === null
                      ? 'admin.settings.archive'
                      : 'admin.settings.restore',
                  )}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={t('admin.settings.printers.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <Input
            label={t('admin.settings.printers.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label className="flex flex-col gap-1 text-sm font-medium text-fg">
            {t('admin.settings.printers.channel')}
            <select
              value={channel}
              onChange={(e) =>
                setChannel(e.target.value as 'tcp' | 'usb' | 'dummy')
              }
              className="h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg"
            >
              <option value="tcp">
                {t('admin.settings.printers.channels.tcp')}
              </option>
              <option value="usb">
                {t('admin.settings.printers.channels.usb')}
              </option>
              <option value="dummy">
                {t('admin.settings.printers.channels.dummy')}
              </option>
            </select>
          </label>
          {channel === 'tcp' ? (
            <Input
              label={t('admin.settings.printers.address')}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          ) : null}
          <label className="flex flex-col gap-1 text-sm font-medium text-fg">
            {t('admin.settings.printers.purpose')}
            <select
              value={purpose}
              onChange={(e) =>
                setPurpose(e.target.value as 'receipt' | 'kitchen')
              }
              className="h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg"
            >
              <option value="receipt">
                {t('admin.settings.printers.purposes.receipt')}
              </option>
              <option value="kitchen">
                {t('admin.settings.printers.purposes.kitchen')}
              </option>
            </select>
          </label>
          {purpose === 'kitchen' && stations.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm font-medium text-fg">
              {t('admin.settings.printers.station')}
              <select
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                className="h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg"
              >
                <option value="">
                  {t('admin.settings.printers.allStations')}
                </option>
                {stations
                  .filter((station) => station.archivedAt === null)
                  .map((station) => (
                    <option key={station.id} value={station.id}>
                      {nameOf(station.name)}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          <Input
            label={t('admin.settings.printers.copies')}
            value={copies}
            onChange={(e) => setCopies(e.target.value)}
            inputMode="numeric"
          />
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            {t('admin.settings.printers.isDefault')}
          </label>
          {fieldError !== null ? (
            <p role="alert" className="text-sm text-danger">
              {fieldError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {t('admin.settings.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending} onClick={submit}>
              {t('admin.settings.create')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Kitchen display screens
// ---------------------------------------------------------------------------

function KdsScreensSection({
  screens,
  stations,
  onStatus,
}: {
  screens: KdsScreenDto[];
  stations: StationDto[];
  onStatus: SectionProps['onStatus'];
}) {
  const { t } = useTranslation();
  const update = useUpdateKdsScreen();
  const create = useCreateKdsScreen();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [stationId, setStationId] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const closeDialog = (): void => {
    setName('');
    setStationId('');
    setFieldError(null);
    setAdding(false);
  };

  const submit = (): void => {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setFieldError(t('admin.settings.kdsScreens.nameRequired'));
      return;
    }
    create.mutate(
      { name: trimmedName, stationId: stationId === '' ? null : stationId },
      {
        onSuccess: (screen) => {
          closeDialog();
          onStatus({
            tone: 'success',
            text: t('admin.settings.kdsScreens.created', { name: screen.name }),
          });
        },
        onError: (error) =>
          onStatus({ tone: 'error', text: describeFailure(error, t) }),
      },
    );
  };

  const stationNameOf = (screen: KdsScreenDto): string => {
    const station = stations.find((row) => row.id === screen.stationId);
    return station === undefined
      ? t('admin.settings.kdsScreens.allStations')
      : nameOf(station.name);
  };

  return (
    <Card
      labelledBy={t('admin.settings.kdsScreens.title')}
      title={t('admin.settings.kdsScreens.title')}
      hint={t('admin.settings.kdsScreens.hint')}
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('admin.settings.kdsScreens.add')}
        </Button>
      }
    >
      {screens.length === 0 ? (
        <p className="text-fg-muted">{t('admin.settings.kdsScreens.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {screens.map((screen) => (
            <li
              key={screen.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-raised p-3"
            >
              <p className="font-medium text-fg">
                {screen.name}
                <span className="ms-2">
                  <Badge>{stationNameOf(screen)}</Badge>
                </span>
                {screen.archivedAt !== null ? (
                  <span className="ms-2">
                    <Badge>{t('admin.settings.archivedBadge')}</Badge>
                  </span>
                ) : null}
                <span className="ms-2 font-mono text-sm text-fg-muted">
                  {screen.link}
                </span>
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  update.mutate(
                    {
                      id: screen.id,
                      input: { archived: screen.archivedAt === null },
                    },
                    {
                      onSuccess: (updated) =>
                        onStatus({
                          tone: 'success',
                          text:
                            updated.archivedAt !== null
                              ? t('admin.settings.kdsScreens.archived', {
                                  name: updated.name,
                                })
                              : t('admin.settings.kdsScreens.restored', {
                                  name: updated.name,
                                }),
                        }),
                      onError: (error) =>
                        onStatus({
                          tone: 'error',
                          text: describeFailure(error, t),
                        }),
                    },
                  )
                }
              >
                {t(
                  screen.archivedAt === null
                    ? 'admin.settings.archive'
                    : 'admin.settings.restore',
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={t('admin.settings.kdsScreens.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <Input
            label={t('admin.settings.kdsScreens.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {stations.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm font-medium text-fg">
              {t('admin.settings.kdsScreens.station')}
              <select
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                className="h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg"
              >
                <option value="">
                  {t('admin.settings.kdsScreens.allStations')}
                </option>
                {stations
                  .filter((station) => station.archivedAt === null)
                  .map((station) => (
                    <option key={station.id} value={station.id}>
                      {nameOf(station.name)}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          {fieldError !== null ? (
            <p role="alert" className="text-sm text-danger">
              {fieldError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {t('admin.settings.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending} onClick={submit}>
              {t('admin.settings.create')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

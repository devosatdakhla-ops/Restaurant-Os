import { formatMoney } from '@ros/shared/format-money';
import type { Lang } from '@ros/shared/locales';
import { minor } from '@ros/shared/money';
import type {
  BilingualNameDto,
  ItemDto,
  ModifierGroupDto,
  StationDto,
} from '@ros/shared/schemas/catalog';
import { Button, Dialog, Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useAdminItems,
  useAdminModifierGroups,
  useAdminStations,
  useCreateModifierGroup,
  useCreateModifierOption,
  useUpdateModifierGroup,
  useUpdateModifierOption,
} from '../../../../features/catalog/catalog-data.js';
import { describeAdminErrorKey } from '../../../../features/catalog/catalog-errors.js';
import { parseDirham } from '../../../../features/catalog/dirham.js';
import { CatalogTabs } from '../catalog-tabs.js';

/** What the page says after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/**
 * A dirham delta as typed: an optional minus, then an amount — "without
 * salad" costs less, and the receipt has to keep that promise. Answers the
 * minor units, or `undefined` when the text is not one delta.
 */
function parseDelta(text: string): number | undefined {
  const trimmed = text.trim();
  const negative = trimmed.startsWith('-');
  const amount = parseDirham(negative ? trimmed.slice(1) : trimmed);
  if (amount === undefined) {
    return undefined;
  }
  return negative ? -amount : amount;
}

/** The Arabic name with the French beside it. */
function nameOf(named: { ar: string; fr?: string }): string {
  return named.fr === undefined ? named.ar : `${named.ar} (${named.fr})`;
}

/** The two ends the form typed: integers in range, and the pair consistent. */
function limitsError(min: string, max: string): boolean {
  const minValue = Number(min);
  const maxValue = max.trim() === '' ? undefined : Number(max);
  if (!Number.isInteger(minValue) || minValue < 0) {
    return true;
  }
  if (maxValue !== undefined && (!Number.isInteger(maxValue) || maxValue < 1)) {
    return true;
  }
  return maxValue !== undefined && minValue > maxValue;
}

/**
 * The modifier groups of M1-8: the questions an item asks and the answers
 * with their prices. A group is mandatory or optional through its two ends
 * (`minSelections` above zero demands an answer), the options carry a price
 * delta that may be negative, and the default one is the answer pre-picked —
 * one per group, the server clears the previous holder. Which items ask the
 * question is decided in the item editor, and the count here says so.
 */
export function ModifiersPage() {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'fr' ? 'fr' : 'ar';

  const groupsQ = useAdminModifierGroups();
  const stationsQ = useAdminStations();
  const itemsQ = useAdminItems();

  const createGroup = useCreateModifierGroup();
  const updateGroup = useUpdateModifierGroup();
  const createOption = useCreateModifierOption();
  const updateOption = useUpdateModifierOption();

  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<
    ModifierGroupDto | undefined
  >(undefined);
  const [optionDialogFor, setOptionDialogFor] = useState<
    ModifierGroupDto | undefined
  >(undefined);
  const [status, setStatus] = useState<PageStatus | null>(null);

  const fail = (error: unknown): void => {
    setStatus({ tone: 'error', text: t(describeAdminErrorKey(error)) });
  };

  const groups = groupsQ.data ?? [];
  const activeGroups = groups.filter((group) => group.archivedAt === null);
  const archivedGroups = groups.filter((group) => group.archivedAt !== null);
  const stations = (stationsQ.data ?? []).filter(
    (station) => station.archivedAt === null,
  );
  const items = itemsQ.data ?? [];

  const loading = groupsQ.isPending || stationsQ.isPending || itemsQ.isPending;
  const failed =
    (groupsQ.isError ? groupsQ.error : undefined) ??
    (stationsQ.isError ? stationsQ.error : undefined) ??
    (itemsQ.isError ? itemsQ.error : undefined);

  if (failed !== undefined) {
    return (
      <section className="flex flex-col gap-3">
        <CatalogTabs />
        <div
          role="alert"
          className="flex items-center gap-3 rounded-md bg-surface-raised p-4 text-fg"
        >
          <span>
            {t('admin.catalog.loadFailed')} — {t(describeAdminErrorKey(failed))}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void groupsQ.refetch();
              void stationsQ.refetch();
              void itemsQ.refetch();
            }}
          >
            {t('admin.catalog.retry')}
          </Button>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="flex flex-col gap-3">
        <CatalogTabs />
        <p role="status" className="text-fg-muted">
          {t('admin.catalog.loading')}
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <CatalogTabs />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.catalog.modifiers.title')}
        </h1>
        <Button
          size="sm"
          onClick={() => {
            setEditingGroup(undefined);
            setGroupDialogOpen(true);
          }}
        >
          {t('admin.catalog.modifiers.addGroup')}
        </Button>
      </div>

      <p className="text-sm text-fg-muted">
        {t('admin.catalog.modifiers.hint')}
      </p>

      {status !== null ? (
        <p
          role={status.tone === 'error' ? 'alert' : 'status'}
          className={
            status.tone === 'error'
              ? 'rounded-md bg-surface-raised p-3 text-danger'
              : 'rounded-md bg-surface-raised p-3 text-fg'
          }
        >
          {status.text}
        </p>
      ) : null}

      {activeGroups.length === 0 ? (
        <p className="text-fg-muted">{t('admin.catalog.modifiers.empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {activeGroups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              items={items}
              lang={lang}
              onEdit={() => {
                setEditingGroup(group);
                setGroupDialogOpen(true);
              }}
              onArchive={() =>
                updateGroup.mutate(
                  { id: group.id, input: { archived: true } },
                  {
                    onSuccess: () =>
                      setStatus({
                        tone: 'success',
                        text: t('admin.catalog.modifiers.archived.group'),
                      }),
                    onError: fail,
                  },
                )
              }
              onAddOption={() => setOptionDialogFor(group)}
              onOptionAction={(optionId, input, messageKey) =>
                updateOption.mutate(
                  { id: optionId, input },
                  {
                    onSuccess: () =>
                      setStatus({ tone: 'success', text: t(messageKey) }),
                    onError: fail,
                  },
                )
              }
            />
          ))}
        </div>
      )}

      {archivedGroups.length > 0 ? (
        <div className="rounded-lg border border-border-subtle bg-surface-sunken p-4">
          <h2 className="font-semibold text-fg-muted">
            {t('admin.catalog.modifiers.archivedGroups')}
          </h2>
          <ul className="mt-2 flex flex-col gap-2">
            {archivedGroups.map((group) => (
              <li
                key={group.id}
                className="flex items-center justify-between gap-3"
              >
                <span className="text-fg-muted">{nameOf(group.name)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    updateGroup.mutate(
                      { id: group.id, input: { archived: false } },
                      {
                        onSuccess: () =>
                          setStatus({
                            tone: 'success',
                            text: t('admin.catalog.modifiers.restored.group'),
                          }),
                        onError: fail,
                      },
                    )
                  }
                >
                  {t('admin.catalog.restore')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <GroupDialog
        open={groupDialogOpen}
        editing={editingGroup}
        onOpenChange={(open) => {
          if (!open) {
            setGroupDialogOpen(false);
            setEditingGroup(undefined);
          }
        }}
        onCreate={(input, handlers) =>
          createGroup.mutate(input, {
            onSuccess: () => {
              handlers.onSuccess();
              setStatus({
                tone: 'success',
                text: t('admin.catalog.modifiers.created.group'),
              });
            },
            onError: handlers.onError,
          })
        }
        onUpdate={(id, input, handlers) =>
          updateGroup.mutate(
            { id, input },
            {
              onSuccess: () => {
                handlers.onSuccess();
                setStatus({
                  tone: 'success',
                  text: t('admin.catalog.modifiers.updated.group'),
                });
              },
              onError: handlers.onError,
            },
          )
        }
        fail={fail}
      />

      <OptionDialog
        group={optionDialogFor}
        stations={stations}
        onOpenChange={(open) => {
          if (!open) {
            setOptionDialogFor(undefined);
          }
        }}
        onCreate={(input, handlers) =>
          createOption.mutate(input, {
            onSuccess: () => {
              handlers.onSuccess();
              setStatus({
                tone: 'success',
                text: t('admin.catalog.modifiers.created.option'),
              });
            },
            onError: handlers.onError,
          })
        }
        fail={fail}
      />
    </section>
  );
}

function GroupCard({
  group,
  items,
  lang,
  onEdit,
  onArchive,
  onAddOption,
  onOptionAction,
}: {
  group: ModifierGroupDto;
  items: ItemDto[];
  lang: Lang;
  onEdit: () => void;
  onArchive: () => void;
  onAddOption: () => void;
  onOptionAction: (
    optionId: string,
    input: { archived?: boolean; isDefault?: boolean },
    messageKey: string,
  ) => void;
}) {
  const { t } = useTranslation();
  const attachedItems = items.filter((item) =>
    item.modifierGroups.some((link) => link.modifierGroupId === group.id),
  );

  return (
    <div className="rounded-lg border border-border-subtle bg-surface-raised">
      <header className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div className="flex min-w-0 flex-col">
          <h2 className="font-semibold text-fg">{nameOf(group.name)}</h2>
          <p className="text-sm text-fg-muted">
            {group.minSelections > 0
              ? t('admin.catalog.modifiers.mandatory', {
                  min: group.minSelections,
                })
              : t('admin.catalog.modifiers.optional')}
            {group.maxSelections !== null
              ? ` · ${t('admin.catalog.modifiers.max', { max: group.maxSelections })}`
              : ''}
            {attachedItems.length > 0
              ? ` · ${t('admin.catalog.modifiers.attachedTo', { count: attachedItems.length })}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" onClick={onAddOption}>
            {t('admin.catalog.modifiers.addOption')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onEdit}>
            {t('admin.catalog.modifiers.edit')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onArchive}>
            {t('admin.catalog.archive')}
          </Button>
        </div>
      </header>

      <ul className="divide-y divide-border-subtle">
        {group.options.length === 0 ? (
          <li className="px-4 py-3 text-sm text-fg-muted">
            {t('admin.catalog.modifiers.noOptions')}
          </li>
        ) : (
          group.options.map((option) => (
            <li
              key={option.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5"
            >
              <div className="flex min-w-0 flex-col">
                <span className="text-fg">
                  {nameOf(option.name)}
                  {option.isDefault ? (
                    <span className="ms-2 rounded bg-brand px-2 py-0.5 text-xs text-on-brand">
                      {t('admin.catalog.modifiers.defaultBadge')}
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-fg-muted">
                  {option.priceDelta === 0
                    ? t('admin.catalog.modifiers.noPriceDelta')
                    : (option.priceDelta > 0 ? '+ ' : '− ') +
                      formatMoney(minor(Math.abs(option.priceDelta)), lang)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {option.isDefault ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      onOptionAction(
                        option.id,
                        { isDefault: true },
                        'admin.catalog.modifiers.defaults',
                      )
                    }
                  >
                    {t('admin.catalog.modifiers.makeDefault')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    onOptionAction(
                      option.id,
                      { archived: true },
                      'admin.catalog.modifiers.archived.option',
                    )
                  }
                >
                  {t('admin.catalog.archive')}
                </Button>
              </div>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function GroupDialog({
  open,
  editing,
  onOpenChange,
  onCreate,
  onUpdate,
  fail,
}: {
  open: boolean;
  editing: ModifierGroupDto | undefined;
  onOpenChange: (open: boolean) => void;
  onCreate: (
    input: {
      name: BilingualNameDto;
      minSelections: number;
      maxSelections: number | null;
    },
    handlers: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  onUpdate: (
    id: string,
    input: {
      name?: BilingualNameDto;
      minSelections?: number;
      maxSelections?: number | null;
    },
    handlers: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  fail: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [min, setMin] = useState('0');
  const [max, setMax] = useState('');
  const [errorAr, setErrorAr] = useState<string | undefined>(undefined);
  const [errorLimits, setErrorLimits] = useState<string | undefined>(undefined);

  function resetAndClose(): void {
    setNameAr('');
    setNameFr('');
    setMin('0');
    setMax('');
    setErrorAr(undefined);
    setErrorLimits(undefined);
    onOpenChange(false);
  }

  function submit(): void {
    const ar = nameAr.trim();
    const fr = nameFr.trim();
    const name = ar === '' ? undefined : fr === '' ? { ar } : { ar, fr };
    if (name === undefined) {
      setErrorAr(t('admin.catalog.nameArRequired'));
      return;
    }
    if (limitsError(min, max)) {
      setErrorLimits(t('admin.catalog.modifiers.limitsInvalid'));
      return;
    }
    setErrorAr(undefined);
    setErrorLimits(undefined);
    const minValue = Number(min);
    const maxValue = max.trim() === '' ? null : Number(max);
    if (editing === undefined) {
      onCreate(
        { name, minSelections: minValue, maxSelections: maxValue },
        { onSuccess: resetAndClose, onError: (error) => fail(error) },
      );
    } else {
      onUpdate(
        editing.id,
        { name, minSelections: minValue, maxSelections: maxValue },
        { onSuccess: resetAndClose, onError: (error) => fail(error) },
      );
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editing === undefined
          ? t('admin.catalog.modifiers.groupDialogTitle')
          : t('admin.catalog.modifiers.groupEditTitle')
      }
      closeLabel={t('admin.catalog.close')}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          label={t('admin.catalog.modifiers.groupNameAr')}
          value={nameAr}
          onChange={(event) => setNameAr(event.target.value)}
          error={errorAr}
          required
        />
        <Input
          label={t('admin.catalog.modifiers.groupNameFr')}
          value={nameFr}
          onChange={(event) => setNameFr(event.target.value)}
        />
        <div className="grid grid-cols-2 gap-4">
          <Input
            label={t('admin.catalog.modifiers.min')}
            value={min}
            onChange={(event) => setMin(event.target.value)}
            inputMode="numeric"
            required
          />
          <Input
            label={t('admin.catalog.modifiers.maxLabel')}
            value={max}
            onChange={(event) => setMax(event.target.value)}
            inputMode="numeric"
            placeholder="—"
          />
        </div>
        {errorLimits !== undefined ? (
          <p className="text-sm text-danger">{errorLimits}</p>
        ) : (
          <p className="text-xs text-fg-muted">
            {t('admin.catalog.modifiers.mandatoryHint')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={resetAndClose}>
            {t('admin.catalog.cancel')}
          </Button>
          <Button type="submit">
            {t('admin.catalog.modifiers.groupSave')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function OptionDialog({
  group,
  stations,
  onOpenChange,
  onCreate,
  fail,
}: {
  group: ModifierGroupDto | undefined;
  stations: StationDto[];
  onOpenChange: (open: boolean) => void;
  onCreate: (
    input: {
      modifierGroupId: string;
      name: BilingualNameDto;
      priceDelta: number;
      stationId: string | null;
    },
    handlers: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  fail: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [delta, setDelta] = useState('0');
  const [stationId, setStationId] = useState('');
  const [errorAr, setErrorAr] = useState<string | undefined>(undefined);
  const [errorDelta, setErrorDelta] = useState<string | undefined>(undefined);

  function resetAndClose(): void {
    setNameAr('');
    setNameFr('');
    setDelta('0');
    setStationId('');
    setErrorAr(undefined);
    setErrorDelta(undefined);
    onOpenChange(false);
  }

  function submit(): void {
    if (group === undefined) {
      return;
    }
    const ar = nameAr.trim();
    const fr = nameFr.trim();
    const name = ar === '' ? undefined : fr === '' ? { ar } : { ar, fr };
    if (name === undefined) {
      setErrorAr(t('admin.catalog.nameArRequired'));
      return;
    }
    const parsed = parseDelta(delta);
    if (parsed === undefined) {
      setErrorDelta(t('admin.catalog.modifiers.deltaInvalid'));
      return;
    }
    setErrorAr(undefined);
    setErrorDelta(undefined);
    onCreate(
      {
        modifierGroupId: group.id,
        name,
        priceDelta: parsed,
        stationId: stationId === '' ? null : stationId,
      },
      { onSuccess: resetAndClose, onError: (error) => fail(error) },
    );
  }

  return (
    <Dialog
      open={group !== undefined}
      onOpenChange={onOpenChange}
      title={
        group === undefined
          ? ''
          : t('admin.catalog.modifiers.optionDialogTitle', {
              name: nameOf(group.name),
            })
      }
      closeLabel={t('admin.catalog.close')}
    >
      {group !== undefined ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Input
            label={t('admin.catalog.modifiers.optionNameAr')}
            value={nameAr}
            onChange={(event) => setNameAr(event.target.value)}
            error={errorAr}
            required
          />
          <Input
            label={t('admin.catalog.modifiers.optionNameFr')}
            value={nameFr}
            onChange={(event) => setNameFr(event.target.value)}
          />
          <Input
            label={t('admin.catalog.modifiers.optionDelta')}
            value={delta}
            onChange={(event) => setDelta(event.target.value)}
            error={errorDelta}
            inputMode="decimal"
            placeholder="2.00"
            required
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor="option-station"
              className="text-sm font-medium text-fg"
            >
              {t('admin.catalog.modifiers.optionStation')}
            </label>
            <select
              id="option-station"
              value={stationId}
              onChange={(event) => setStationId(event.target.value)}
              className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
            >
              <option value="">{t('admin.catalog.editor.noStation')}</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {nameOf(station.name)}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-fg-muted">
            {t('admin.catalog.modifiers.deltaHint')}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={resetAndClose}>
              {t('admin.catalog.cancel')}
            </Button>
            <Button type="submit">
              {t('admin.catalog.modifiers.optionSave')}
            </Button>
          </div>
        </form>
      ) : null}
    </Dialog>
  );
}

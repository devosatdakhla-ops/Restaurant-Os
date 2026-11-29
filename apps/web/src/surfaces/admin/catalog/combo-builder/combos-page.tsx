import type {
  BilingualNameDto,
  ComboGroupDto,
  ItemDto,
} from '@ros/shared/schemas/catalog';
import { Button, Dialog, Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useAdminCategories,
  useAdminCombos,
  useAdminItems,
  useAdminTaxRates,
  useCreateComboGroup,
  useCreateItem,
  useUpdateComboGroup,
} from '../../../../features/catalog/catalog-data.js';
import { describeAdminErrorKey } from '../../../../features/catalog/catalog-errors.js';
import { parseDirham } from '../../../../features/catalog/dirham.js';
import { CatalogTabs } from '../catalog-tabs.js';

/** What the page says after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/** The Arabic name with the French beside it. */
function nameOf(named: { ar: string; fr?: string }): string {
  return named.fr === undefined ? named.ar : `${named.ar} (${named.fr})`;
}

/** The fields the meal dialog collects, for the page's two-write chain. */
interface MealFields {
  name: BilingualNameDto;
  categoryId: string;
  price: number;
  taxRateId: string;
}

/**
 * The combo builder of M1-8: a meal is an item of type `combo`, and its
 * groups of choices are built here — the parts, the upgrade price of each,
 * and the pre-picked part (one per group; the server refuses two). The meal
 * itself can never enter its own choices: a refusal the server owns, and the
 * page says it in the manager's language.
 */
export function CombosPage() {
  const { t } = useTranslation();

  const combosQ = useAdminCombos();
  const itemsQ = useAdminItems();
  const createItem = useCreateItem();
  const createCombo = useCreateComboGroup();
  const updateCombo = useUpdateComboGroup();

  const [mealDialogOpen, setMealDialogOpen] = useState(false);
  const [status, setStatus] = useState<PageStatus | null>(null);

  const fail = (error: unknown): void => {
    setStatus({ tone: 'error', text: t(describeAdminErrorKey(error)) });
  };

  /** The two writes of one meal, chained at the page level so a re-render under them loses nothing. */
  async function handleMealSubmit(fields: MealFields): Promise<void> {
    try {
      const item = await createItem.mutateAsync({ ...fields, type: 'combo' });
      await createCombo.mutateAsync({
        comboItemId: item.id,
        name: fields.name,
        minSelections: 1,
        maxSelections: null,
        items: [],
      });
      setMealDialogOpen(false);
      setStatus({
        tone: 'success',
        text: t('admin.catalog.combos.created', { name: nameOf(fields.name) }),
      });
    } catch (error) {
      fail(error);
    }
  }

  const combos = combosQ.data ?? [];
  const items = itemsQ.data ?? [];
  // Every active item is pickable — even the meal itself, whose attempt the
  // server refuses with its own words (M1-8's message) — because a client
  // filter can go stale while two managers work.
  const pickableItems = items.filter((item) => item.archivedAt === null);

  const loading = combosQ.isPending || itemsQ.isPending;
  const failed =
    (combosQ.isError ? combosQ.error : undefined) ??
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
              void combosQ.refetch();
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
          {t('admin.catalog.combos.title')}
        </h1>
        <Button size="sm" onClick={() => setMealDialogOpen(true)}>
          {t('admin.catalog.combos.addMeal')}
        </Button>
      </div>

      <p className="text-sm text-fg-muted">{t('admin.catalog.combos.hint')}</p>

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

      {combos.length === 0 ? (
        <p className="text-fg-muted">{t('admin.catalog.combos.empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {combos.map((combo) => (
            <ComboCard
              key={combo.id}
              combo={combo}
              pickableItems={pickableItems}
              mealName={nameOf(
                items.find((candidate) => candidate.id === combo.comboItemId)
                  ?.name ?? combo.name,
              )}
              onArchive={() =>
                updateCombo.mutate(
                  { id: combo.id, input: { archived: true } },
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
              onWrite={(input, messageKey) =>
                updateCombo.mutate(
                  { id: combo.id, input },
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

      {combos.some((combo) => combo.archivedAt !== null) ? (
        <div className="rounded-lg border border-border-subtle bg-surface-sunken p-4">
          <h2 className="font-semibold text-fg-muted">
            {t('admin.catalog.modifiers.archivedGroups')}
          </h2>
          <ul className="mt-2 flex flex-col gap-2">
            {combos
              .filter((combo) => combo.archivedAt !== null)
              .map((combo) => (
                <li
                  key={combo.id}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="text-fg-muted">{nameOf(combo.name)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      updateCombo.mutate(
                        { id: combo.id, input: { archived: false } },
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

      <MealDialog
        open={mealDialogOpen}
        onOpenChange={setMealDialogOpen}
        onSubmit={(fields) => handleMealSubmit(fields)}
      />
    </section>
  );
}

function ComboCard({
  combo,
  pickableItems,
  mealName,
  onArchive,
  onWrite,
}: {
  combo: ComboGroupDto;
  pickableItems: ItemDto[];
  mealName: string;
  onArchive: () => void;
  onWrite: (
    input: {
      minSelections?: number;
      maxSelections?: number | null;
      items?: {
        itemId: string;
        priceDelta: number;
        isDefault: boolean;
        sortOrder: number;
      }[];
    },
    messageKey: string,
  ) => void;
}) {
  const { t } = useTranslation();
  const [pickItem, setPickItem] = useState('');
  const [delta, setDelta] = useState('0');
  const [isDefault, setIsDefault] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [min, setMin] = useState(String(combo.minSelections));
  const [max, setMax] = useState(
    combo.maxSelections === null ? '' : String(combo.maxSelections),
  );
  const [localError, setLocalError] = useState<string | undefined>(undefined);

  const chosen = new Set(combo.items.map((component) => component.itemId));
  const available = pickableItems.filter(
    (candidate) => !chosen.has(candidate.id),
  );

  function writeComponents(
    next: {
      itemId: string;
      priceDelta: number;
      isDefault: boolean;
      sortOrder: number;
    }[],
  ): void {
    onWrite({ items: next }, 'admin.catalog.combos.componentsSaved');
  }

  function addComponent(): void {
    const itemId = pickItem.trim();
    if (itemId === '') {
      setLocalError(t('admin.catalog.combos.pickFirst'));
      return;
    }
    const parsed = parseDirham(delta);
    if (parsed === undefined) {
      setLocalError(t('admin.catalog.combos.deltaInvalid'));
      return;
    }
    setLocalError(undefined);
    // Adding the meal itself is the cycle the server refuses; the form sends
    // it and the message comes back in the manager's language (M1-8).
    writeComponents([
      ...combo.items.map((component) => ({
        itemId: component.itemId,
        priceDelta: component.priceDelta,
        isDefault: component.isDefault,
        sortOrder: component.sortOrder,
      })),
      {
        itemId,
        priceDelta: parsed,
        isDefault,
        sortOrder: combo.items.length * 10,
      },
    ]);
    setPickItem('');
    setDelta('0');
    setIsDefault(false);
  }

  function removeComponent(itemId: string): void {
    writeComponents(
      combo.items
        .filter((component) => component.itemId !== itemId)
        .map((component, index) => ({
          itemId: component.itemId,
          priceDelta: component.priceDelta,
          isDefault: component.isDefault,
          sortOrder: index * 10,
        })),
    );
  }

  function makeDefault(itemId: string): void {
    writeComponents(
      combo.items.map((component, index) => ({
        itemId: component.itemId,
        priceDelta: component.priceDelta,
        isDefault: component.itemId === itemId,
        sortOrder: component.sortOrder === 0 ? index * 10 : component.sortOrder,
      })),
    );
  }

  function saveLimits(): void {
    const minValue = Number(min);
    const maxValue = max.trim() === '' ? null : Number(max);
    if (
      !Number.isInteger(minValue) ||
      minValue < 0 ||
      (maxValue !== null &&
        (!Number.isInteger(maxValue) || maxValue < 1 || minValue > maxValue))
    ) {
      setLocalError(t('admin.catalog.modifiers.limitsInvalid'));
      return;
    }
    setLocalError(undefined);
    onWrite(
      { minSelections: minValue, maxSelections: maxValue },
      'admin.catalog.combos.componentsSaved',
    );
    setLimitsOpen(false);
  }

  return (
    <div className="rounded-lg border border-border-subtle bg-surface-raised">
      <header className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div className="flex min-w-0 flex-col">
          <h2 className="font-semibold text-fg">
            {nameOf(combo.name)}
            {' — '}
            <span className="text-fg-muted">{mealName}</span>
          </h2>
          <p className="text-sm text-fg-muted">
            {combo.minSelections > 0
              ? t('admin.catalog.modifiers.mandatory', {
                  min: combo.minSelections,
                })
              : t('admin.catalog.modifiers.optional')}
            {combo.maxSelections !== null
              ? ` · ${t('admin.catalog.modifiers.max', { max: combo.maxSelections })}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLimitsOpen((open) => !open)}
          >
            {t('admin.catalog.modifiers.edit')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onArchive}>
            {t('admin.catalog.archive')}
          </Button>
        </div>
      </header>

      {limitsOpen ? (
        <div className="flex flex-wrap items-end gap-3 border-b border-border-subtle bg-surface-sunken px-4 py-3">
          <div className="w-28">
            <Input
              label={t('admin.catalog.modifiers.min')}
              value={min}
              onChange={(event) => setMin(event.target.value)}
              inputMode="numeric"
            />
          </div>
          <div className="w-28">
            <Input
              label={t('admin.catalog.modifiers.maxLabel')}
              value={max}
              onChange={(event) => setMax(event.target.value)}
              inputMode="numeric"
              placeholder="—"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={saveLimits}>
            {t('admin.catalog.editor.save')}
          </Button>
        </div>
      ) : null}

      <ul className="divide-y divide-border-subtle">
        {combo.items.length === 0 ? (
          <li className="px-4 py-3 text-sm text-fg-muted">
            {t('admin.catalog.combos.noComponents')}
          </li>
        ) : (
          combo.items.map((component) => (
            <li
              key={component.itemId}
              className="flex items-center justify-between gap-3 px-4 py-2.5"
            >
              <div className="flex min-w-0 flex-col">
                <span className="text-fg">
                  {nameOf(component.item.name)}
                  {component.isDefault ? (
                    <span className="ms-2 rounded bg-brand px-2 py-0.5 text-xs text-on-brand">
                      {t('admin.catalog.modifiers.defaultBadge')}
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-fg-muted">
                  {component.priceDelta === 0
                    ? t('admin.catalog.modifiers.noPriceDelta')
                    : (component.priceDelta > 0 ? '+ ' : '− ') +
                      `${Math.abs(component.priceDelta) / 100} ${t('admin.catalog.combos.mad')}`}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {component.isDefault ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => makeDefault(component.itemId)}
                  >
                    {t('admin.catalog.modifiers.makeDefault')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => removeComponent(component.itemId)}
                >
                  {t('admin.catalog.combos.remove')}
                </Button>
              </div>
            </li>
          ))
        )}
      </ul>

      <div className="flex flex-wrap items-end gap-3 border-t border-border-subtle px-4 py-3">
        <div className="flex min-w-48 flex-col gap-1">
          <label
            htmlFor={`pick-${combo.id}`}
            className="text-sm font-medium text-fg"
          >
            {t('admin.catalog.combos.addComponent')}
          </label>
          <select
            id={`pick-${combo.id}`}
            value={pickItem}
            onChange={(event) => setPickItem(event.target.value)}
            className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
          >
            <option value="">{t('admin.catalog.combos.pickComponent')}</option>
            {available.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {nameOf(candidate.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="w-28">
          <Input
            label={t('admin.catalog.combos.upgrade')}
            value={delta}
            onChange={(event) => setDelta(event.target.value)}
            inputMode="decimal"
          />
        </div>
        <label className="flex items-center gap-2 pb-3 text-sm text-fg">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(event) => setIsDefault(event.target.checked)}
            className="size-4"
          />
          {t('admin.catalog.combos.defaultChoice')}
        </label>
        <Button
          variant="secondary"
          size="sm"
          onClick={addComponent}
          className="mb-1"
        >
          {t('admin.catalog.combos.addComponentAction')}
        </Button>
      </div>

      {localError !== undefined ? (
        <p role="alert" className="px-4 pb-3 text-sm text-danger">
          {localError}
        </p>
      ) : null}
    </div>
  );
}

/** The dialog that creates the meal's shell and hands the fields to the page's chain. */
function MealDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (fields: MealFields) => Promise<void>;
}) {
  const { t } = useTranslation();
  const categoriesQ = useAdminCategories();
  const taxRatesQ = useAdminTaxRates();
  const rates = taxRatesQ.data ?? [];
  const categories = (categoriesQ.data ?? []).filter(
    (category) => category.archivedAt === null,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.catalog.combos.mealDialogTitle')}
      description={t('admin.catalog.combos.mealDialogHint')}
      closeLabel={t('admin.catalog.close')}
    >
      {/* The form is a child of the dialog's content, so its fields start
          clean on every open — Radix unmounts the content when it closes. */}
      <MealForm
        key={String(open)}
        categories={categories}
        rates={rates}
        onSubmit={onSubmit}
        cancelLabel={t('admin.catalog.cancel')}
        submitLabel={t('admin.catalog.combos.mealCreate')}
      />
    </Dialog>
  );
}

function MealForm({
  categories,
  rates,
  onSubmit,
  cancelLabel,
  submitLabel,
}: {
  categories: { id: string; name: { ar: string; fr?: string } }[];
  rates: {
    id: string;
    name: { ar: string };
    rateBp: number;
    isDefault: boolean;
  }[];
  onSubmit: (fields: MealFields) => Promise<void>;
  cancelLabel: string;
  submitLabel: string;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [taxRateId, setTaxRateId] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  // The tax select answers its default when the manager never touched it.
  const effectiveTaxRateId =
    taxRateId === ''
      ? (rates.find((rate) => rate.isDefault)?.id ?? '')
      : taxRateId;

  function submit(): void {
    const ar = nameAr.trim();
    const fr = nameFr.trim();
    const name = ar === '' ? undefined : fr === '' ? { ar } : { ar, fr };
    const centimes = parseDirham(price);
    if (name === undefined) {
      setError(t('admin.catalog.nameArRequired'));
      return;
    }
    if (centimes === undefined) {
      setError(t('admin.catalog.editor.priceInvalid'));
      return;
    }
    if (effectiveTaxRateId === '') {
      setError(t('admin.catalog.item.priceInvalid'));
      return;
    }
    setError(undefined);
    void onSubmit({
      name,
      categoryId,
      price: centimes,
      taxRateId: effectiveTaxRateId,
    });
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Input
        label={t('admin.catalog.editor.nameAr')}
        value={nameAr}
        onChange={(event) => setNameAr(event.target.value)}
        required
      />
      <Input
        label={t('admin.catalog.editor.nameFr')}
        value={nameFr}
        onChange={(event) => setNameFr(event.target.value)}
      />
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="meal-category"
            className="text-sm font-medium text-fg"
          >
            {t('admin.catalog.editor.category')}
          </label>
          <select
            id="meal-category"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
            required
          >
            <option value="" disabled>
              {t('admin.catalog.item.categoryPlaceholder')}
            </option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {nameOf(category.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="meal-tax" className="text-sm font-medium text-fg">
            {t('admin.catalog.editor.taxRate')}
          </label>
          <select
            id="meal-tax"
            value={effectiveTaxRateId}
            onChange={(event) => setTaxRateId(event.target.value)}
            className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
            required
          >
            {rates.map((rate) => (
              <option key={rate.id} value={rate.id}>
                {rate.name.ar} — {(rate.rateBp / 100).toFixed(2)}%
              </option>
            ))}
          </select>
        </div>
      </div>
      <Input
        label={t('admin.catalog.editor.price')}
        value={price}
        onChange={(event) => setPrice(event.target.value)}
        error={error}
        inputMode="decimal"
        placeholder="45.00"
        required
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary">{cancelLabel}</Button>
        <Button type="submit">{submitLabel}</Button>
      </div>
    </form>
  );
}

import { formatMoney } from '@ros/shared/format-money';
import type { Lang } from '@ros/shared/locales';
import { minor } from '@ros/shared/money';
import type {
  BilingualNameDto,
  CategoryDto,
  ItemDto,
  TaxRateDto,
} from '@ros/shared/schemas/catalog';
import { Button, Dialog, Input } from '@ros/ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import {
  useAdminCategories,
  useAdminItems,
  useAdminTaxRates,
  useCreateCategory,
  useCreateItem,
  useSetAvailability,
  useUpdateCategory,
  useUpdateItem,
} from '../../../features/catalog/catalog-data.js';
import { describeAdminErrorKey } from '../../../features/catalog/catalog-errors.js';
import { parseDirham } from '../../../features/catalog/dirham.js';
import { CatalogTabs } from './catalog-tabs.js';

/** What the page says under the toolbar after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/** One pending position change: a row, and the order value it should carry. */
interface OrderWrite {
  id: string;
  sortOrder: number;
}

/**
 * The plan of one move: the rows in their new order, numbered by tens, and
 * only the rows whose value actually changes are written. The first move on
 * a menu the plan never numbered renumbers the whole list; after that a move
 * touches two rows. Buttons, never a drag: the plan forbids the drag on the
 * floor's screens, and the office obeys the same rule.
 */
function reorderPlan(
  rows: { id: string; sortOrder: number }[],
  from: number,
  to: number,
): OrderWrite[] {
  const order = [...rows];
  const moved = order.splice(from, 1)[0];
  if (moved === undefined) {
    return [];
  }
  order.splice(to, 0, moved);
  const writes: OrderWrite[] = [];
  order.forEach((row, index) => {
    const desired = index * 10;
    if (row.sortOrder !== desired) {
      writes.push({ id: row.id, sortOrder: desired });
    }
  });
  return writes;
}

/** The Arabic name is what the floor works in; the French name rides beside it. */
function nameOf(name: BilingualNameDto): string {
  return name.fr === undefined ? name.ar : `${name.ar} (${name.fr})`;
}

/**
 * The menu management of M1-6: the categories and their items in one page,
 * with a search, a category filter, reorder buttons, the sold-out toggle of
 * the availability route, and archiving. Every write says what it did, and
 * every failure says why — in the language the manager chose.
 */
export function CatalogPage() {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'fr' ? 'fr' : 'ar';

  const categoriesQ = useAdminCategories();
  const itemsQ = useAdminItems();
  const taxRatesQ = useAdminTaxRates();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [status, setStatus] = useState<PageStatus | null>(null);
  const [createCategoryOpen, setCreateCategoryOpen] = useState(false);
  const [createItemOpen, setCreateItemOpen] = useState(false);

  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const createItem = useCreateItem();
  const updateItem = useUpdateItem();
  const availability = useSetAvailability();

  const fail = (error: unknown): void => {
    setStatus({ tone: 'error', text: t(describeAdminErrorKey(error)) });
  };

  const loading =
    categoriesQ.isPending || itemsQ.isPending || taxRatesQ.isPending;
  const failed =
    (categoriesQ.isError ? categoriesQ.error : undefined) ??
    (itemsQ.isError ? itemsQ.error : undefined) ??
    (taxRatesQ.isError ? taxRatesQ.error : undefined);

  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const items = useMemo(() => itemsQ.data ?? [], [itemsQ.data]);
  const activeCategories = useMemo(
    () => categories.filter((category) => category.archivedAt === null),
    [categories],
  );

  /** The rows the page shows: filter and search applied, order kept as the API sent it. */
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const categoryMatches = (category: CategoryDto): boolean =>
      needle === '' ||
      category.name.ar.toLowerCase().includes(needle) ||
      (category.name.fr ?? '').toLowerCase().includes(needle);
    const itemMatches = (item: ItemDto): boolean =>
      needle === '' ||
      item.name.ar.toLowerCase().includes(needle) ||
      (item.name.fr ?? '').toLowerCase().includes(needle);

    return activeCategories
      .filter(
        (category) =>
          categoryFilter === 'all' || category.id === categoryFilter,
      )
      .map((category) => ({
        category,
        items: items.filter(
          (item) =>
            item.categoryId === category.id &&
            item.archivedAt === null &&
            (categoryMatches(category) || itemMatches(item)),
        ),
      }));
  }, [activeCategories, items, search, categoryFilter]);

  /** The archived rows, shown when the manager asks for them, dimmed under their group. */
  const archivedByCategory = useMemo(() => {
    const map = new Map<string, ItemDto[]>();
    for (const item of items) {
      if (item.archivedAt === null) continue;
      const list = map.get(item.categoryId) ?? [];
      list.push(item);
      map.set(item.categoryId, list);
    }
    return map;
  }, [items]);
  const archivedCategories = useMemo(
    () => categories.filter((category) => category.archivedAt !== null),
    [categories],
  );

  async function moveCategory(from: number, to: number): Promise<void> {
    const writes = reorderPlan(
      activeCategories.map((category) => ({
        id: category.id,
        sortOrder: category.sortOrder,
      })),
      from,
      to,
    );
    try {
      for (const write of writes) {
        await updateCategory.mutateAsync({
          id: write.id,
          input: { sortOrder: write.sortOrder },
        });
      }
      setStatus({ tone: 'success', text: t('admin.catalog.reordered') });
    } catch (error) {
      fail(error);
    }
  }

  async function moveItem(
    categoryId: string,
    from: number,
    to: number,
    name: string,
  ): Promise<void> {
    const rows = (
      groups.find((group) => group.category.id === categoryId)?.items ?? []
    ).map((item) => ({ id: item.id, sortOrder: item.sortOrder }));
    const writes = reorderPlan(rows, from, to);
    try {
      for (const write of writes) {
        await updateItem.mutateAsync({
          id: write.id,
          input: { sortOrder: write.sortOrder },
        });
      }
      setStatus({
        tone: 'success',
        text: t('admin.catalog.reorderedNamed', { name }),
      });
    } catch (error) {
      fail(error);
    }
  }

  if (failed !== undefined) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.catalog.title')}
        </h1>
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
              void categoriesQ.refetch();
              void itemsQ.refetch();
              void taxRatesQ.refetch();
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
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.catalog.title')}
        </h1>
        <p role="status" className="text-fg-muted">
          {t('admin.catalog.loading')}
        </p>
      </section>
    );
  }

  const nothingAtAll = categories.length === 0 && items.length === 0;

  return (
    <section className="flex flex-col gap-4">
      <CatalogTabs />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-fg">
          {t('admin.catalog.title')}
        </h1>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setCreateCategoryOpen(true)}>
            {t('admin.catalog.addCategory')}
          </Button>
          <Button
            size="sm"
            onClick={() => setCreateItemOpen(true)}
            disabled={
              activeCategories.length === 0 ||
              (taxRatesQ.data ?? []).length === 0
            }
            title={
              activeCategories.length === 0 ||
              (taxRatesQ.data ?? []).length === 0
                ? t('admin.catalog.itemNeedsCategoryOrRate')
                : undefined
            }
          >
            {t('admin.catalog.addItem')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div className="w-64">
          <Input
            label={t('admin.catalog.searchLabel')}
            placeholder={t('admin.catalog.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            type="search"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="catalog-filter"
            className="text-sm font-medium text-fg"
          >
            {t('admin.catalog.categoryFilter')}
          </label>
          <select
            id="catalog-filter"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
          >
            <option value="all">{t('admin.catalog.allCategories')}</option>
            {activeCategories.map((category) => (
              <option key={category.id} value={category.id}>
                {nameOf(category.name)}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
            className="size-4"
          />
          {t('admin.catalog.showArchived')}
        </label>
      </div>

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

      {nothingAtAll ? (
        <p className="text-fg-muted">{t('admin.catalog.empty')}</p>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((group, groupIndex) => (
            <div
              key={group.category.id}
              className="rounded-lg border border-border-subtle bg-surface-raised"
            >
              <header className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
                <h2 className="font-semibold text-fg">
                  {nameOf(group.category.name)}
                  {showArchived &&
                  (archivedByCategory.get(group.category.id)?.length ?? 0) >
                    0 ? (
                    <span className="ms-2 text-sm font-normal text-fg-muted">
                      +{archivedByCategory.get(group.category.id)?.length ?? 0}
                    </span>
                  ) : null}
                </h2>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('admin.catalog.moveUp', {
                      name: nameOf(group.category.name),
                    })}
                    disabled={groupIndex === 0}
                    onClick={() =>
                      void moveCategory(groupIndex, groupIndex - 1)
                    }
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('admin.catalog.moveDown', {
                      name: nameOf(group.category.name),
                    })}
                    disabled={groupIndex === groups.length - 1}
                    onClick={() =>
                      void moveCategory(groupIndex, groupIndex + 1)
                    }
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      updateCategory.mutate(
                        { id: group.category.id, input: { archived: true } },
                        {
                          onSuccess: () =>
                            setStatus({
                              tone: 'success',
                              text: t('admin.catalog.archived.category'),
                            }),
                          onError: fail,
                        },
                      )
                    }
                  >
                    {t('admin.catalog.archive')}
                  </Button>
                </div>
              </header>

              <ul className="divide-y divide-border-subtle">
                {group.items.length === 0 ? (
                  <li className="px-4 py-3 text-sm text-fg-muted">
                    {t('admin.catalog.noMatches')}
                  </li>
                ) : (
                  group.items.map((item, itemIndex) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 flex-col">
                        <Link
                          to={`/admin/catalog/items/${item.id}`}
                          className="truncate text-fg hover:underline"
                          aria-label={t('admin.catalog.editor.openNamed', {
                            name: nameOf(item.name),
                          })}
                        >
                          {nameOf(item.name)}
                        </Link>
                        <span className="text-sm text-fg-muted">
                          {formatMoney(minor(item.price), lang)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {item.isAvailable ? null : (
                          <span className="me-1 rounded bg-danger px-2 py-0.5 text-xs text-on-danger">
                            {t('admin.catalog.soldOutBadge')}
                          </span>
                        )}
                        <Button
                          variant={item.isAvailable ? 'secondary' : 'primary'}
                          size="sm"
                          aria-label={
                            item.isAvailable
                              ? t('admin.catalog.markSoldOut', {
                                  name: nameOf(item.name),
                                })
                              : t('admin.catalog.markAvailable', {
                                  name: nameOf(item.name),
                                })
                          }
                          onClick={() =>
                            availability.mutate(
                              { id: item.id, isAvailable: !item.isAvailable },
                              {
                                onSuccess: () =>
                                  setStatus({
                                    tone: 'success',
                                    text: t(
                                      item.isAvailable
                                        ? 'admin.catalog.availability.out'
                                        : 'admin.catalog.availability.in',
                                    ),
                                  }),
                                onError: fail,
                              },
                            )
                          }
                        >
                          {item.isAvailable
                            ? t('admin.catalog.soldOutAction')
                            : t('admin.catalog.availableAction')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('admin.catalog.moveUp', {
                            name: nameOf(item.name),
                          })}
                          disabled={itemIndex === 0}
                          onClick={() =>
                            void moveItem(
                              group.category.id,
                              itemIndex,
                              itemIndex - 1,
                              nameOf(item.name),
                            )
                          }
                        >
                          ↑
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('admin.catalog.moveDown', {
                            name: nameOf(item.name),
                          })}
                          disabled={itemIndex === group.items.length - 1}
                          onClick={() =>
                            void moveItem(
                              group.category.id,
                              itemIndex,
                              itemIndex + 1,
                              nameOf(item.name),
                            )
                          }
                        >
                          ↓
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            updateItem.mutate(
                              { id: item.id, input: { archived: true } },
                              {
                                onSuccess: () =>
                                  setStatus({
                                    tone: 'success',
                                    text: t('admin.catalog.archived.item'),
                                  }),
                                onError: fail,
                              },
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

              {showArchived &&
              (archivedByCategory.get(group.category.id)?.length ?? 0) > 0 ? (
                <ul className="divide-y divide-border-subtle border-t border-border-subtle bg-surface-sunken">
                  {(archivedByCategory.get(group.category.id) ?? []).map(
                    (item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 opacity-70"
                      >
                        <span className="text-fg-muted">
                          {nameOf(item.name)}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('admin.catalog.restoreNamed', {
                            name: nameOf(item.name),
                          })}
                          onClick={() =>
                            updateItem.mutate(
                              { id: item.id, input: { archived: false } },
                              {
                                onSuccess: () =>
                                  setStatus({
                                    tone: 'success',
                                    text: t('admin.catalog.restored.item'),
                                  }),
                                onError: fail,
                              },
                            )
                          }
                        >
                          {t('admin.catalog.restore')}
                        </Button>
                      </li>
                    ),
                  )}
                </ul>
              ) : null}
            </div>
          ))}

          {showArchived && archivedCategories.length > 0 ? (
            <div className="rounded-lg border border-border-subtle bg-surface-sunken p-4">
              <h2 className="font-semibold text-fg-muted">
                {t('admin.catalog.archivedCategories')}
              </h2>
              <ul className="mt-2 flex flex-col gap-2">
                {archivedCategories.map((category) => (
                  <li
                    key={category.id}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className="text-fg-muted">
                      {nameOf(category.name)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('admin.catalog.restoreNamed', {
                        name: nameOf(category.name),
                      })}
                      onClick={() =>
                        updateCategory.mutate(
                          { id: category.id, input: { archived: false } },
                          {
                            onSuccess: () =>
                              setStatus({
                                tone: 'success',
                                text: t('admin.catalog.restored.category'),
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
        </div>
      )}

      <CategoryDialog
        open={createCategoryOpen}
        onOpenChange={setCreateCategoryOpen}
        onCreate={(input, handlers) =>
          createCategory.mutate(input, {
            onSuccess: () => {
              handlers.onSuccess();
              setStatus({
                tone: 'success',
                text: t('admin.catalog.created.category'),
              });
            },
            onError: handlers.onError,
          })
        }
        fail={fail}
      />
      <ItemDialog
        open={createItemOpen}
        onOpenChange={setCreateItemOpen}
        categories={activeCategories}
        taxRates={taxRatesQ.data ?? []}
        defaultCategoryId={
          categoryFilter === 'all' ? undefined : categoryFilter
        }
        onCreate={(input, handlers) =>
          createItem.mutate(input, {
            onSuccess: () => {
              handlers.onSuccess();
              setStatus({
                tone: 'success',
                text: t('admin.catalog.created.item'),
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

interface DialogHandlers {
  onSuccess: () => void;
  onError: (error: unknown) => void;
}

/** The bilingual name the two dialogs build: trimmed, French optional. */
function buildName(
  nameAr: string,
  nameFr: string,
): BilingualNameDto | undefined {
  const ar = nameAr.trim();
  if (ar === '') {
    return undefined;
  }
  const fr = nameFr.trim();
  return fr === '' ? { ar } : { ar, fr };
}

/** The dialog that creates a category: a bilingual name, nothing else. */
function CategoryDialog({
  open,
  onOpenChange,
  onCreate,
  fail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (
    input: { name: BilingualNameDto },
    handlers: DialogHandlers,
  ) => void;
  fail: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [errorAr, setErrorAr] = useState<string | undefined>(undefined);

  function close(): void {
    setNameAr('');
    setNameFr('');
    setErrorAr(undefined);
    onOpenChange(false);
  }

  function submit(): void {
    const name = buildName(nameAr, nameFr);
    if (name === undefined) {
      setErrorAr(t('admin.catalog.nameArRequired'));
      return;
    }
    setErrorAr(undefined);
    onCreate(
      { name },
      {
        onSuccess: close,
        onError: (error) => fail(error),
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
        } else {
          onOpenChange(true);
        }
      }}
      title={t('admin.catalog.category.dialogTitle')}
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
          label={t('admin.catalog.category.nameAr')}
          value={nameAr}
          onChange={(event) => setNameAr(event.target.value)}
          error={errorAr}
          required
        />
        <Input
          label={t('admin.catalog.category.nameFr')}
          value={nameFr}
          onChange={(event) => setNameFr(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            {t('admin.catalog.cancel')}
          </Button>
          <Button type="submit">{t('admin.catalog.category.create')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The dialog that creates an item: the essential fields of M1-6; the full editor is M1-7. */
function ItemDialog({
  open,
  onOpenChange,
  categories,
  taxRates,
  defaultCategoryId,
  onCreate,
  fail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CategoryDto[];
  taxRates: TaxRateDto[];
  defaultCategoryId?: string;
  onCreate: (
    input: {
      name: BilingualNameDto;
      categoryId: string;
      price: number;
      taxRateId: string;
    },
    handlers: DialogHandlers,
  ) => void;
  fail: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [taxRateId, setTaxRateId] = useState('');
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState<{ ar?: string; price?: string }>({});

  const effectiveCategoryId =
    categoryId === '' ? (defaultCategoryId ?? '') : categoryId;
  const effectiveTaxRateId =
    taxRateId === ''
      ? (taxRates.find((rate) => rate.isDefault)?.id ?? '')
      : taxRateId;

  function close(): void {
    setNameAr('');
    setNameFr('');
    setCategoryId('');
    setTaxRateId('');
    setPrice('');
    setErrors({});
    onOpenChange(false);
  }

  function submit(): void {
    const name = buildName(nameAr, nameFr);
    const minor = parseDirham(price);
    const nextErrors: { ar?: string; price?: string } = {};
    if (name === undefined) {
      nextErrors.ar = t('admin.catalog.nameArRequired');
    }
    if (minor === undefined) {
      nextErrors.price = t('admin.catalog.item.priceInvalid');
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    onCreate(
      {
        name: name as BilingualNameDto,
        categoryId: effectiveCategoryId,
        price: minor as number,
        taxRateId: effectiveTaxRateId,
      },
      {
        onSuccess: close,
        onError: (error) => fail(error),
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
        } else {
          onOpenChange(true);
        }
      }}
      title={t('admin.catalog.item.dialogTitle')}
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
          label={t('admin.catalog.item.nameAr')}
          value={nameAr}
          onChange={(event) => setNameAr(event.target.value)}
          error={errors.ar}
          required
        />
        <Input
          label={t('admin.catalog.item.nameFr')}
          value={nameFr}
          onChange={(event) => setNameFr(event.target.value)}
        />
        <div className="flex flex-col gap-1">
          <label
            htmlFor="item-category"
            className="text-sm font-medium text-fg"
          >
            {t('admin.catalog.item.category')}
          </label>
          <select
            id="item-category"
            value={effectiveCategoryId}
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
          <label
            htmlFor="item-tax-rate"
            className="text-sm font-medium text-fg"
          >
            {t('admin.catalog.item.taxRate')}
          </label>
          <select
            id="item-tax-rate"
            value={effectiveTaxRateId}
            onChange={(event) => setTaxRateId(event.target.value)}
            className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
            required
          >
            {taxRates.map((rate) => (
              <option key={rate.id} value={rate.id}>
                {nameOf(rate.name)} — {(rate.rateBp / 100).toFixed(2)}%
              </option>
            ))}
          </select>
        </div>
        <Input
          label={t('admin.catalog.item.price')}
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          error={errors.price}
          inputMode="decimal"
          placeholder="25.50"
          required
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            {t('admin.catalog.cancel')}
          </Button>
          <Button type="submit">{t('admin.catalog.item.create')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

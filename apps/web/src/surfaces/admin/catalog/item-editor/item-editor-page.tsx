import { formatMoney } from '@ros/shared/format-money';
import type { Lang } from '@ros/shared/locales';
import { minor } from '@ros/shared/money';
import type {
  BilingualNameDto,
  CategoryDto,
  ItemDescription,
  ItemDto,
  StationDto,
  TaxRateDto,
} from '@ros/shared/schemas/catalog';
import { splitTaxInclusive } from '@ros/shared/tax';
import { Button, Input } from '@ros/ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import {
  useAdminCategories,
  useAdminItems,
  useAdminModifierGroups,
  useAdminStations,
  useAdminTaxRates,
  useUpdateItem,
  useUpload,
} from '../../../../features/catalog/catalog-data.js';
import { describeAdminErrorKey } from '../../../../features/catalog/catalog-errors.js';
import { parseDirham } from '../../../../features/catalog/dirham.js';

/** What the page says under the toolbar after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/** A bounded non-negative integer field: the seconds and the order. */
function parseBoundedInt(text: string, max: number): number | undefined {
  if (!/^\d{1,6}$/.test(text.trim())) {
    return undefined;
  }
  const value = Number(text.trim());
  return value <= max ? value : undefined;
}

/** The bilingual name the editor builds: Arabic mandatory, French optional. */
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

/** The description the editor builds: both sides optional, empty means null. */
function buildDescription(
  descAr: string,
  descFr: string,
): ItemDescription | null {
  const ar = descAr.trim();
  const fr = descFr.trim();
  if (ar === '' && fr === '') {
    return null;
  }
  return {
    ...(ar === '' ? {} : { ar }),
    ...(fr === '' ? {} : { fr }),
  };
}

/** The Arabic name with the French beside it, the way the list shows it. */
function nameOfItem(named: { name: { ar: string; fr?: string } }): string {
  return named.name.fr === undefined
    ? named.name.ar
    : `${named.name.ar} (${named.name.fr})`;
}

/**
 * The item editor of M1-7: every field the editor owns, in one form that
 * saves with one PATCH — the same write the server validates — with the
 * price read as dirhams and previewed through the tax math the orders will
 * use, and the image uploaded through M1-5's route before the item carries
 * its URL. Archiving is the only removal: nothing here deletes, because past
 * orders keep pointing at the item.
 */
export function ItemEditorPage() {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'fr' ? 'fr' : 'ar';
  const { itemId } = useParams();

  const itemsQ = useAdminItems();
  const categoriesQ = useAdminCategories();
  const taxRatesQ = useAdminTaxRates();
  const stationsQ = useAdminStations();

  const loading =
    itemsQ.isPending ||
    categoriesQ.isPending ||
    taxRatesQ.isPending ||
    stationsQ.isPending;
  const failed =
    (itemsQ.isError ? itemsQ.error : undefined) ??
    (categoriesQ.isError ? categoriesQ.error : undefined) ??
    (taxRatesQ.isError ? taxRatesQ.error : undefined) ??
    (stationsQ.isError ? stationsQ.error : undefined);

  const item = itemsQ.data?.find((candidate) => candidate.id === itemId);

  if (failed !== undefined) {
    return (
      <section className="flex flex-col gap-3">
        <EditorHeader />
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
              void itemsQ.refetch();
              void categoriesQ.refetch();
              void taxRatesQ.refetch();
              void stationsQ.refetch();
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
        <EditorHeader />
        <p role="status" className="text-fg-muted">
          {t('admin.catalog.loading')}
        </p>
      </section>
    );
  }

  if (item === undefined) {
    return (
      <section className="flex flex-col gap-3">
        <EditorHeader />
        <p role="alert" className="text-fg">
          {t('admin.catalog.editor.notFound')}
        </p>
      </section>
    );
  }

  const activeCategories = (categoriesQ.data ?? []).filter(
    (category) => category.archivedAt === null,
  );
  const activeStations = (stationsQ.data ?? []).filter(
    (station) => station.archivedAt === null,
  );

  return (
    <ItemEditorForm
      key={item.id}
      item={item}
      categories={activeCategories}
      taxRates={taxRatesQ.data ?? []}
      stations={activeStations}
      lang={lang}
    />
  );
}

function EditorHeader() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <Link to="/admin/catalog" className="text-sm text-fg-muted hover:text-fg">
        {t('admin.catalog.editor.back')}
      </Link>
      <h1 className="text-2xl font-bold text-fg">
        {t('admin.catalog.editor.title')}
      </h1>
    </div>
  );
}

function ItemEditorForm({
  item,
  categories,
  taxRates,
  stations,
  lang,
}: {
  item: ItemDto;
  categories: CategoryDto[];
  taxRates: TaxRateDto[];
  stations: StationDto[];
  lang: Lang;
}) {
  const { t } = useTranslation();
  const updateItem = useUpdateItem();
  const upload = useUpload();
  const groupsQ = useAdminModifierGroups();
  const groups = (groupsQ.data ?? []).filter(
    (group) => group.archivedAt === null,
  );

  const [nameAr, setNameAr] = useState(item.name.ar);
  const [nameFr, setNameFr] = useState(item.name.fr ?? '');
  const [descAr, setDescAr] = useState(item.description?.ar ?? '');
  const [descFr, setDescFr] = useState(item.description?.fr ?? '');
  const [categoryId, setCategoryId] = useState(item.categoryId);
  const [price, setPrice] = useState((item.price / 100).toFixed(2));
  const [taxRateId, setTaxRateId] = useState(item.taxRateId);
  const [stationId, setStationId] = useState(item.stationId ?? '');
  const [prepSeconds, setPrepSeconds] = useState(String(item.prepSeconds));
  const [sortOrder, setSortOrder] = useState(String(item.sortOrder));
  const [imageUrl, setImageUrl] = useState<string | null>(item.imageUrl);
  // The item's questions, in the order the item screen asks them (M1-8).
  const [attached, setAttached] = useState<
    { modifierGroupId: string; sortOrder: number }[]
  >(() =>
    [...item.modifierGroups]
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map((link) => ({ modifierGroupId: link.modifierGroupId, sortOrder: 0 }))
      .map((link, index) => ({ ...link, sortOrder: index * 10 })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<PageStatus | null>(null);

  const fail = (error: unknown): void => {
    setStatus({ tone: 'error', text: t(describeAdminErrorKey(error)) });
  };

  /** The tax preview: the same split the orders will charge the customer. */
  const preview = useMemo(() => {
    const centimes = parseDirham(price);
    const rate = taxRates.find(
      (candidate) => candidate.id === taxRateId,
    )?.rateBp;
    if (centimes === undefined || rate === undefined) {
      return null;
    }
    return { centimes, ...splitTaxInclusive(minor(centimes), rate) };
  }, [price, taxRateId, taxRates]);

  function submit(): void {
    const name = buildName(nameAr, nameFr);
    const centimes = parseDirham(price);
    const seconds = parseBoundedInt(prepSeconds, 86_400);
    const order = parseBoundedInt(sortOrder, 99_999);
    const nextErrors: Record<string, string> = {};
    if (name === undefined) {
      nextErrors.nameAr = t('admin.catalog.nameArRequired');
    }
    if (centimes === undefined) {
      nextErrors.price = t('admin.catalog.editor.priceInvalid');
    }
    if (seconds === undefined) {
      nextErrors.prepSeconds = t('admin.catalog.editor.prepInvalid');
    }
    if (order === undefined) {
      nextErrors.sortOrder = t('admin.catalog.editor.orderInvalid');
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    updateItem.mutate(
      {
        id: item.id,
        input: {
          name: name as BilingualNameDto,
          categoryId,
          price: centimes as number,
          taxRateId,
          stationId: stationId === '' ? null : stationId,
          prepSeconds: seconds as number,
          sortOrder: order as number,
          description: buildDescription(descAr, descFr),
          imageUrl,
          modifierGroups: attached,
        },
      },
      {
        onSuccess: () =>
          setStatus({ tone: 'success', text: t('admin.catalog.editor.saved') }),
        onError: fail,
      },
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <EditorHeader />

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-fg">{nameOfItem(item)}</h2>
        <div className="flex items-center gap-2">
          {item.archivedAt !== null ? (
            <span className="rounded bg-fg-muted px-2 py-0.5 text-xs text-surface">
              {t('admin.catalog.editor.archivedBadge')}
            </span>
          ) : null}
          <Button
            variant={item.archivedAt === null ? 'secondary' : 'primary'}
            size="sm"
            onClick={() =>
              updateItem.mutate(
                { id: item.id, input: { archived: item.archivedAt === null } },
                {
                  onSuccess: () =>
                    setStatus({
                      tone: 'success',
                      text: t(
                        item.archivedAt === null
                          ? 'admin.catalog.editor.archived'
                          : 'admin.catalog.editor.restored',
                      ),
                    }),
                  onError: fail,
                },
              )
            }
          >
            {item.archivedAt === null
              ? t('admin.catalog.editor.archive')
              : t('admin.catalog.editor.restore')}
          </Button>
        </div>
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

      <form
        className="flex max-w-2xl flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <Input
            label={t('admin.catalog.editor.nameAr')}
            value={nameAr}
            onChange={(event) => setNameAr(event.target.value)}
            error={errors.nameAr}
            required
          />
          <Input
            label={t('admin.catalog.editor.nameFr')}
            value={nameFr}
            onChange={(event) => setNameFr(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label={t('admin.catalog.editor.descriptionAr')}
            value={descAr}
            onChange={(event) => setDescAr(event.target.value)}
          />
          <Input
            label={t('admin.catalog.editor.descriptionFr')}
            value={descFr}
            onChange={(event) => setDescFr(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="editor-category"
              className="text-sm font-medium text-fg"
            >
              {t('admin.catalog.editor.category')}
            </label>
            <select
              id="editor-category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
              required
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {nameOfItem(category)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="editor-tax" className="text-sm font-medium text-fg">
              {t('admin.catalog.editor.taxRate')}
            </label>
            <select
              id="editor-tax"
              value={taxRateId}
              onChange={(event) => setTaxRateId(event.target.value)}
              className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
              required
            >
              {taxRates.map((rate) => (
                <option key={rate.id} value={rate.id}>
                  {rate.name.ar} — {(rate.rateBp / 100).toFixed(2)}%
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label={t('admin.catalog.editor.price')}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            error={errors.price}
            inputMode="decimal"
            placeholder="25.50"
            required
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor="editor-station"
              className="text-sm font-medium text-fg"
            >
              {t('admin.catalog.editor.station')}
            </label>
            <select
              id="editor-station"
              value={stationId}
              onChange={(event) => setStationId(event.target.value)}
              className="h-11 rounded-md border border-border bg-surface px-3 text-base text-fg"
            >
              <option value="">{t('admin.catalog.editor.noStation')}</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {nameOfItem(station)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label={t('admin.catalog.editor.prepSeconds')}
            value={prepSeconds}
            onChange={(event) => setPrepSeconds(event.target.value)}
            error={errors.prepSeconds}
            inputMode="numeric"
            required
          />
          <Input
            label={t('admin.catalog.editor.sortOrder')}
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
            error={errors.sortOrder}
            inputMode="numeric"
            required
          />
        </div>

        {preview !== null ? (
          <p
            role="status"
            className="rounded-md bg-surface-sunken p-3 text-sm text-fg"
          >
            {t('admin.catalog.editor.taxPreview', {
              total: formatMoney(minor(preview.centimes), lang),
              net: formatMoney(preview.net, lang),
              tax: formatMoney(preview.tax, lang),
            })}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-fg">
            {t('admin.catalog.editor.image')}
          </p>
          {imageUrl !== null ? (
            <img
              src={imageUrl}
              alt={t('admin.catalog.editor.imageAlt')}
              className="max-h-40 w-auto rounded-md border border-border-subtle"
            />
          ) : null}
          <div className="flex items-center gap-3">
            <label className="cursor-pointer rounded-md border border-border bg-surface px-3 py-2 text-sm text-fg hover:bg-surface-sunken">
              {upload.isPending
                ? t('admin.catalog.editor.uploading')
                : t('admin.catalog.editor.uploadImage')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file !== undefined) {
                    upload.mutate(file, {
                      onSuccess: (dto) => {
                        setImageUrl(dto.url);
                        setStatus({
                          tone: 'success',
                          text: t('admin.catalog.editor.uploaded'),
                        });
                      },
                      onError: fail,
                    });
                  }
                  // The same file can be chosen again after a failed upload.
                  event.target.value = '';
                }}
              />
            </label>
            {imageUrl !== null ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setImageUrl(null)}
                aria-label={t('admin.catalog.editor.removeImage')}
              >
                {t('admin.catalog.editor.removeImageAction')}
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-fg-muted">
            {t('admin.catalog.editor.uploadHint')}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-fg">
            {t('admin.catalog.editor.questions')}
          </p>
          <ul className="flex flex-col gap-1">
            {groups.map((group) => {
              const position = attached.findIndex(
                (link) => link.modifierGroupId === group.id,
              );
              const isAttached = position >= 0;
              return (
                <li
                  key={group.id}
                  className="flex items-center justify-between gap-3 rounded-md bg-surface-sunken px-3 py-2"
                >
                  <span className="text-fg">
                    {group.name.ar}
                    {group.minSelections > 0
                      ? ` · ${t('admin.catalog.modifiers.mandatory', { min: group.minSelections })}`
                      : ''}
                  </span>
                  {isAttached ? (
                    <span className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('admin.catalog.editor.questionUp', {
                          name: group.name.ar,
                        })}
                        disabled={position === 0}
                        onClick={() =>
                          setAttached((current) => {
                            const next = [...current];
                            const [moved] = next.splice(position, 1);
                            next.splice(position - 1, 0, moved!);
                            return next.map((link, index) => ({
                              ...link,
                              sortOrder: index * 10,
                            }));
                          })
                        }
                      >
                        ↑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('admin.catalog.editor.questionDown', {
                          name: group.name.ar,
                        })}
                        disabled={position === attached.length - 1}
                        onClick={() =>
                          setAttached((current) => {
                            const next = [...current];
                            const [moved] = next.splice(position, 1);
                            next.splice(position + 1, 0, moved!);
                            return next.map((link, index) => ({
                              ...link,
                              sortOrder: index * 10,
                            }));
                          })
                        }
                      >
                        ↓
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setAttached((current) =>
                            current
                              .filter(
                                (link) => link.modifierGroupId !== group.id,
                              )
                              .map((link, index) => ({
                                ...link,
                                sortOrder: index * 10,
                              })),
                          )
                        }
                      >
                        {t('admin.catalog.editor.questionDetach', {
                          name: group.name.ar,
                        })}
                      </Button>
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setAttached((current) => [
                          ...current,
                          {
                            modifierGroupId: group.id,
                            sortOrder: current.length * 10,
                          },
                        ])
                      }
                    >
                      {t('admin.catalog.editor.questionAttach', {
                        name: group.name.ar,
                      })}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-fg-muted">
            {t('admin.catalog.editor.questionsHint')}
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <Button type="submit" loading={updateItem.isPending}>
            {updateItem.isPending
              ? t('admin.catalog.editor.saving')
              : t('admin.catalog.editor.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}

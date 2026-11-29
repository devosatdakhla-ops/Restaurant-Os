import { Injectable } from '@nestjs/common';
import {
  type BilingualName,
  categories,
  comboGroupItems,
  comboGroups,
  type Db,
  itemModifierGroups,
  items,
  modifierGroups,
  modifierOptions,
  stations,
  taxRates,
} from '@ros/db';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

/**
 * Every catalog read and write of M1-2 and M1-3, on one engine-agnostic
 * executor: the root `Db` outside a transaction, the transaction handle
 * inside one, so the service composes a write with its audit line and its
 * side effects and they commit together or not at all. PGlite inside a
 * branch and PostgreSQL in the cloud take the same queries.
 *
 * Scoping rule of the whole file: the caller (the service) resolves the
 * tenant and the branch first, and every query here filters on both — a row
 * of another tenant or another branch is unreachable by id, which is the
 * answer the routes give as 404.
 */

/** The columns a tax rate answers, in every query of this file. */
const taxRateColumns = {
  id: taxRates.id,
  name: taxRates.name,
  rateBp: taxRates.rateBp,
  isDefault: taxRates.isDefault,
  archivedAt: taxRates.archivedAt,
  createdAt: taxRates.createdAt,
  updatedAt: taxRates.updatedAt,
};

const stationColumns = {
  id: stations.id,
  name: stations.name,
  sortOrder: stations.sortOrder,
  archivedAt: stations.archivedAt,
  createdAt: stations.createdAt,
  updatedAt: stations.updatedAt,
};

const categoryColumns = {
  id: categories.id,
  name: categories.name,
  sortOrder: categories.sortOrder,
  archivedAt: categories.archivedAt,
  createdAt: categories.createdAt,
  updatedAt: categories.updatedAt,
};

const itemColumns = {
  id: items.id,
  name: items.name,
  categoryId: items.categoryId,
  type: items.type,
  price: items.price,
  taxRateId: items.taxRateId,
  stationId: items.stationId,
  prepSeconds: items.prepSeconds,
  sortOrder: items.sortOrder,
  isAvailable: items.isAvailable,
  description: items.description,
  imageUrl: items.imageUrl,
  archivedAt: items.archivedAt,
  createdAt: items.createdAt,
  updatedAt: items.updatedAt,
};

const itemModifierGroupColumns = {
  itemId: itemModifierGroups.itemId,
  modifierGroupId: itemModifierGroups.modifierGroupId,
  sortOrder: itemModifierGroups.sortOrder,
} as const;

const modifierGroupColumns = {
  id: modifierGroups.id,
  name: modifierGroups.name,
  minSelections: modifierGroups.minSelections,
  maxSelections: modifierGroups.maxSelections,
  sortOrder: modifierGroups.sortOrder,
  archivedAt: modifierGroups.archivedAt,
  createdAt: modifierGroups.createdAt,
  updatedAt: modifierGroups.updatedAt,
};

const modifierOptionColumns = {
  id: modifierOptions.id,
  modifierGroupId: modifierOptions.modifierGroupId,
  name: modifierOptions.name,
  priceDelta: modifierOptions.priceDelta,
  stationId: modifierOptions.stationId,
  isAvailable: modifierOptions.isAvailable,
  isDefault: modifierOptions.isDefault,
  sortOrder: modifierOptions.sortOrder,
  archivedAt: modifierOptions.archivedAt,
  createdAt: modifierOptions.createdAt,
  updatedAt: modifierOptions.updatedAt,
};

const comboGroupColumns = {
  id: comboGroups.id,
  comboItemId: comboGroups.comboItemId,
  name: comboGroups.name,
  minSelections: comboGroups.minSelections,
  maxSelections: comboGroups.maxSelections,
  sortOrder: comboGroups.sortOrder,
  archivedAt: comboGroups.archivedAt,
  createdAt: comboGroups.createdAt,
  updatedAt: comboGroups.updatedAt,
};

/**
 * The ceiling of the menu answer. A menu is a few hundred rows at the most,
 * so a bound this generous never cuts a real one — and a runaway query can
 * no longer drag the cashier's first paint with it.
 */
export const MENU_LIMIT = 1000;

export type TaxRateRow = {
  id: string;
  name: BilingualName;
  rateBp: number;
  isDefault: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type StationRow = {
  id: string;
  name: BilingualName;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CategoryRow = {
  id: string;
  name: BilingualName;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ItemRow = {
  id: string;
  name: BilingualName;
  categoryId: string;
  type: 'simple' | 'combo';
  price: number;
  taxRateId: string;
  stationId: string | null;
  prepSeconds: number;
  sortOrder: number;
  isAvailable: boolean;
  description: Partial<BilingualName> | null;
  imageUrl: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ModifierGroupRow = {
  id: string;
  name: BilingualName;
  minSelections: number;
  maxSelections: number | null;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ModifierOptionRow = {
  id: string;
  modifierGroupId: string;
  name: BilingualName;
  priceDelta: number;
  stationId: string | null;
  isAvailable: boolean;
  isDefault: boolean;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ComboGroupRow = {
  id: string;
  comboItemId: string;
  name: BilingualName;
  minSelections: number;
  maxSelections: number | null;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** One choice inside a combo group, with the item snapshot beside it. */
/** بديلُ وجبةٍ كما تسافر في جواب المنيو: باسمه وعدّته وتوفره. */
export type MenuComboChoiceRow = {
  comboGroupId: string;
  itemId: string;
  priceDelta: number;
  isDefault: boolean;
  sortOrder: number;
  name: BilingualName;
  stationId: string | null;
  isAvailable: boolean;
  archivedAt: Date | null;
};

export type ComboComponentRow = {
  comboGroupId: string;
  itemId: string;
  priceDelta: number;
  isDefault: boolean;
  sortOrder: number;
  item: ItemRow;
};

/** One attachment of a modifier group to an item, in screen order. */
export type ItemModifierGroupLinkRow = {
  itemId: string;
  modifierGroupId: string;
  sortOrder: number;
};

export interface CatalogScope {
  tenantId: string;
  branchId: string;
}

@Injectable()
export class CatalogRepository {
  // ------------------------------------------------------------------
  // Tax rates
  // ------------------------------------------------------------------

  /** المعدلُ الافتراضي النشط للفرع: قرارُ التوصيل في المنيو وسرده (M2-13). */
  async findDefaultTaxRate(
    executor: Db,
    scope: CatalogScope,
  ): Promise<TaxRateRow | undefined> {
    const [row] = await executor
      .select(taxRateColumns)
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          eq(taxRates.isDefault, true),
          isNull(taxRates.archivedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async listTaxRates(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<TaxRateRow[]> {
    return executor
      .select(taxRateColumns)
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          includeArchived ? undefined : isNull(taxRates.archivedAt),
        ),
      )
      .orderBy(asc(taxRates.rateBp), asc(taxRates.createdAt));
  }

  async findTaxRate(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<TaxRateRow | undefined> {
    const [row] = await executor
      .select(taxRateColumns)
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          eq(taxRates.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * The other active default of the branch, if one exists. The service reads
   * it before a create or an update that claims the default, and when it
   * restores an archived default.
   */
  async findActiveDefaultTaxRate(
    executor: Db,
    scope: CatalogScope,
    exceptId: string | undefined,
  ): Promise<TaxRateRow | undefined> {
    const [row] = await executor
      .select(taxRateColumns)
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          isNull(taxRates.archivedAt),
          eq(taxRates.isDefault, true),
          exceptId === undefined ? undefined : ne(taxRates.id, exceptId),
        ),
      )
      .limit(1);
    return row;
  }

  async insertTaxRate(
    executor: Db,
    scope: CatalogScope,
    values: {
      id: string;
      name: BilingualName;
      rateBp: number;
      isDefault: boolean;
    },
  ): Promise<TaxRateRow> {
    // No `.returning()` here either: it does not survive the union of the two
    // engines' builders, so the row is read back in the same transaction.
    await executor.insert(taxRates).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findTaxRate(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the tax rate answered no row');
    }
    return row;
  }

  async updateTaxRate(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      rateBp?: number;
      isDefault?: boolean;
      archivedAt?: Date | null;
    },
  ): Promise<TaxRateRow | undefined> {
    await executor
      .update(taxRates)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          eq(taxRates.id, id),
        ),
      );
    return this.findTaxRate(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // Stations
  // ------------------------------------------------------------------

  async listStations(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<StationRow[]> {
    return executor
      .select(stationColumns)
      .from(stations)
      .where(
        and(
          eq(stations.tenantId, scope.tenantId),
          eq(stations.branchId, scope.branchId),
          includeArchived ? undefined : isNull(stations.archivedAt),
        ),
      )
      .orderBy(asc(stations.sortOrder), asc(stations.createdAt));
  }

  async findStation(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<StationRow | undefined> {
    const [row] = await executor
      .select(stationColumns)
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

  async insertStation(
    executor: Db,
    scope: CatalogScope,
    values: { id: string; name: BilingualName; sortOrder: number },
  ): Promise<StationRow> {
    await executor.insert(stations).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findStation(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the station answered no row');
    }
    return row;
  }

  async updateStation(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<StationRow | undefined> {
    await executor
      .update(stations)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(stations.tenantId, scope.tenantId),
          eq(stations.branchId, scope.branchId),
          eq(stations.id, id),
        ),
      );
    return this.findStation(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // Categories
  // ------------------------------------------------------------------

  async listCategories(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<CategoryRow[]> {
    return executor
      .select(categoryColumns)
      .from(categories)
      .where(
        and(
          eq(categories.tenantId, scope.tenantId),
          eq(categories.branchId, scope.branchId),
          includeArchived ? undefined : isNull(categories.archivedAt),
        ),
      )
      .orderBy(asc(categories.sortOrder), asc(categories.createdAt));
  }

  async findCategory(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<CategoryRow | undefined> {
    const [row] = await executor
      .select(categoryColumns)
      .from(categories)
      .where(
        and(
          eq(categories.tenantId, scope.tenantId),
          eq(categories.branchId, scope.branchId),
          eq(categories.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * Another active category with the same Arabic name in the branch, the twin
   * the unique index refuses. Read before the write so the client gets the
   * friendly code instead of a database error; the index remains the backstop.
   */
  async findActiveCategoryByName(
    executor: Db,
    scope: CatalogScope,
    arabicName: string,
    exceptId: string | undefined,
  ): Promise<CategoryRow | undefined> {
    const [row] = await executor
      .select(categoryColumns)
      .from(categories)
      .where(
        and(
          eq(categories.tenantId, scope.tenantId),
          eq(categories.branchId, scope.branchId),
          isNull(categories.archivedAt),
          sql`${categories.name} ->> 'ar' = ${arabicName}`,
          exceptId === undefined ? undefined : ne(categories.id, exceptId),
        ),
      )
      .limit(1);
    return row;
  }

  async insertCategory(
    executor: Db,
    scope: CatalogScope,
    values: { id: string; name: BilingualName; sortOrder: number },
  ): Promise<CategoryRow> {
    await executor.insert(categories).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findCategory(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the category answered no row');
    }
    return row;
  }

  async updateCategory(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<CategoryRow | undefined> {
    await executor
      .update(categories)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(categories.tenantId, scope.tenantId),
          eq(categories.branchId, scope.branchId),
          eq(categories.id, id),
        ),
      );
    return this.findCategory(executor, scope, id);
  }

  // ------------------------------------------------------------------
  // Items (M1-3)
  // ------------------------------------------------------------------

  async listItems(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<ItemRow[]> {
    return executor
      .select(itemColumns)
      .from(items)
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          includeArchived ? undefined : isNull(items.archivedAt),
        ),
      )
      .orderBy(asc(items.sortOrder), asc(items.createdAt));
  }

  async findItem(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<ItemRow | undefined> {
    const [row] = await executor
      .select(itemColumns)
      .from(items)
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          eq(items.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  async insertItem(
    executor: Db,
    scope: CatalogScope,
    values: {
      id: string;
      name: BilingualName;
      categoryId: string;
      type: 'simple' | 'combo';
      price: number;
      taxRateId: string;
      stationId: string | null;
      prepSeconds: number;
      sortOrder: number;
      description?: Partial<BilingualName> | null;
      imageUrl?: string | null;
    },
  ): Promise<ItemRow> {
    // Write then read back, not `.returning()`: the union of the two engines'
    // builders only holds the plain shapes (M1-2, plan §9.5).
    await executor.insert(items).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findItem(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the item answered no row');
    }
    return row;
  }

  async updateItem(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      categoryId?: string;
      price?: number;
      taxRateId?: string;
      stationId?: string | null;
      prepSeconds?: number;
      sortOrder?: number;
      isAvailable?: boolean;
      description?: Partial<BilingualName> | null;
      imageUrl?: string | null;
      archivedAt?: Date | null;
    },
  ): Promise<ItemRow | undefined> {
    await executor
      .update(items)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          eq(items.id, id),
        ),
      );
    return this.findItem(executor, scope, id);
  }

  /**
   * The cashier's menu: the active categories in floor order, and the active
   * items that sit under an active category — an item whose category is
   * archived has no group to live in, so it waits here until its category
   * comes back or the item moves. Both answers are count-bounded, and both
   * queries of one menu load ride the same executor.
   */
  async listMenu(
    executor: Db,
    scope: CatalogScope,
  ): Promise<{
    categories: CategoryRow[];
    items: ItemRow[];
    groupLinks: ItemModifierGroupLinkRow[];
    groups: ModifierGroupRow[];
    options: ModifierOptionRow[];
    comboGroups: ComboGroupRow[];
    comboChoices: MenuComboChoiceRow[];
  }> {
    const menuCategories = await executor
      .select(categoryColumns)
      .from(categories)
      .where(
        and(
          eq(categories.tenantId, scope.tenantId),
          eq(categories.branchId, scope.branchId),
          isNull(categories.archivedAt),
        ),
      )
      .orderBy(asc(categories.sortOrder), asc(categories.createdAt))
      .limit(MENU_LIMIT);

    const menuItems = await executor
      .select(itemColumns)
      .from(items)
      .innerJoin(
        categories,
        and(eq(categories.id, items.categoryId), isNull(categories.archivedAt)),
      )
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          isNull(items.archivedAt),
        ),
      )
      .orderBy(asc(items.sortOrder), asc(items.createdAt))
      .limit(MENU_LIMIT);

    const itemIds = menuItems.map((item) => item.id);
    const groupLinks =
      itemIds.length === 0
        ? []
        : await executor
            .select(itemModifierGroupColumns)
            .from(itemModifierGroups)
            .where(inArray(itemModifierGroups.itemId, itemIds))
            .orderBy(asc(itemModifierGroups.sortOrder));
    const groupIds = groupLinks.map((link) => link.modifierGroupId);
    const groups =
      groupIds.length === 0
        ? []
        : await executor
            .select(modifierGroupColumns)
            .from(modifierGroups)
            .where(
              and(
                inArray(modifierGroups.id, groupIds),
                isNull(modifierGroups.archivedAt),
              ),
            )
            .orderBy(asc(modifierGroups.sortOrder));
    const options =
      groupIds.length === 0
        ? []
        : await executor
            .select(modifierOptionColumns)
            .from(modifierOptions)
            .where(
              and(
                inArray(modifierOptions.modifierGroupId, groupIds),
                isNull(modifierOptions.archivedAt),
              ),
            )
            .orderBy(asc(modifierOptions.sortOrder));
    const comboGroupsRows =
      itemIds.length === 0
        ? []
        : await executor
            .select(comboGroupColumns)
            .from(comboGroups)
            .where(
              and(
                inArray(comboGroups.comboItemId, itemIds),
                isNull(comboGroups.archivedAt),
              ),
            )
            .orderBy(asc(comboGroups.sortOrder));
    const comboGroupIds = comboGroupsRows.map((group) => group.id);
    const comboChoices =
      comboGroupIds.length === 0
        ? []
        : await executor
            .select({
              comboGroupId: comboGroupItems.comboGroupId,
              itemId: comboGroupItems.itemId,
              priceDelta: comboGroupItems.priceDelta,
              isDefault: comboGroupItems.isDefault,
              sortOrder: comboGroupItems.sortOrder,
              // اسمُ البديل وعدّته وتوفرُه يسافرون معه: القائمة تجيب بلا
              // قراءةٍ ثانية، والمؤرشف يسقط لئلا يُعرض زرٌّ لا يسعَّر.
              name: items.name,
              stationId: items.stationId,
              isAvailable: items.isAvailable,
              archivedAt: items.archivedAt,
            })
            .from(comboGroupItems)
            .innerJoin(items, eq(items.id, comboGroupItems.itemId))
            .where(inArray(comboGroupItems.comboGroupId, comboGroupIds))
            .orderBy(asc(comboGroupItems.sortOrder));

    return {
      categories: menuCategories,
      items: menuItems,
      groupLinks,
      groups,
      options,
      comboGroups: comboGroupsRows,
      comboChoices,
    };
  }

  // ------------------------------------------------------------------
  // Modifier groups and their options (M1-4)
  // ------------------------------------------------------------------

  async listModifierGroups(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<ModifierGroupRow[]> {
    return executor
      .select(modifierGroupColumns)
      .from(modifierGroups)
      .where(
        and(
          eq(modifierGroups.tenantId, scope.tenantId),
          eq(modifierGroups.branchId, scope.branchId),
          includeArchived ? undefined : isNull(modifierGroups.archivedAt),
        ),
      )
      .orderBy(asc(modifierGroups.sortOrder), asc(modifierGroups.createdAt));
  }

  async findModifierGroup(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<ModifierGroupRow | undefined> {
    const [row] = await executor
      .select(modifierGroupColumns)
      .from(modifierGroups)
      .where(
        and(
          eq(modifierGroups.tenantId, scope.tenantId),
          eq(modifierGroups.branchId, scope.branchId),
          eq(modifierGroups.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  async insertModifierGroup(
    executor: Db,
    scope: CatalogScope,
    values: {
      id: string;
      name: BilingualName;
      minSelections: number;
      maxSelections: number | null;
      sortOrder: number;
    },
  ): Promise<ModifierGroupRow> {
    await executor.insert(modifierGroups).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findModifierGroup(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the modifier group answered no row');
    }
    return row;
  }

  async updateModifierGroup(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      minSelections?: number;
      maxSelections?: number | null;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<ModifierGroupRow | undefined> {
    await executor
      .update(modifierGroups)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(modifierGroups.tenantId, scope.tenantId),
          eq(modifierGroups.branchId, scope.branchId),
          eq(modifierGroups.id, id),
        ),
      );
    return this.findModifierGroup(executor, scope, id);
  }

  /** The branch's answers, flat: the service nests them under their groups. */
  async listModifierOptions(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<ModifierOptionRow[]> {
    return executor
      .select(modifierOptionColumns)
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.tenantId, scope.tenantId),
          eq(modifierOptions.branchId, scope.branchId),
          includeArchived ? undefined : isNull(modifierOptions.archivedAt),
        ),
      )
      .orderBy(
        asc(modifierOptions.modifierGroupId),
        asc(modifierOptions.sortOrder),
        asc(modifierOptions.createdAt),
      );
  }

  async findModifierOption(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<ModifierOptionRow | undefined> {
    const [row] = await executor
      .select(modifierOptionColumns)
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.tenantId, scope.tenantId),
          eq(modifierOptions.branchId, scope.branchId),
          eq(modifierOptions.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * Another active default inside the same group, if one exists. Read before
   * a create or an update that claims the default, so the item screen never
   * meets two pre-selected answers.
   */
  async findActiveDefaultModifierOption(
    executor: Db,
    scope: CatalogScope,
    modifierGroupId: string,
    exceptId: string | undefined,
  ): Promise<ModifierOptionRow | undefined> {
    const [row] = await executor
      .select(modifierOptionColumns)
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.tenantId, scope.tenantId),
          eq(modifierOptions.branchId, scope.branchId),
          eq(modifierOptions.modifierGroupId, modifierGroupId),
          isNull(modifierOptions.archivedAt),
          eq(modifierOptions.isDefault, true),
          exceptId === undefined ? undefined : ne(modifierOptions.id, exceptId),
        ),
      )
      .limit(1);
    return row;
  }

  async insertModifierOption(
    executor: Db,
    scope: CatalogScope,
    values: {
      id: string;
      modifierGroupId: string;
      name: BilingualName;
      priceDelta: number;
      stationId: string | null;
      isDefault: boolean;
      sortOrder: number;
    },
  ): Promise<ModifierOptionRow> {
    await executor.insert(modifierOptions).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findModifierOption(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the modifier option answered no row');
    }
    return row;
  }

  async updateModifierOption(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      priceDelta?: number;
      stationId?: string | null;
      isAvailable?: boolean;
      isDefault?: boolean;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<ModifierOptionRow | undefined> {
    await executor
      .update(modifierOptions)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(modifierOptions.tenantId, scope.tenantId),
          eq(modifierOptions.branchId, scope.branchId),
          eq(modifierOptions.id, id),
        ),
      );
    return this.findModifierOption(executor, scope, id);
  }

  /** The attachments of the given items, one query for the whole list. */
  async listLinksForItems(
    executor: Db,
    scope: CatalogScope,
    itemIds: string[],
  ): Promise<ItemModifierGroupLinkRow[]> {
    if (itemIds.length === 0) {
      return [];
    }
    return executor
      .select({
        itemId: itemModifierGroups.itemId,
        modifierGroupId: itemModifierGroups.modifierGroupId,
        sortOrder: itemModifierGroups.sortOrder,
      })
      .from(itemModifierGroups)
      .innerJoin(items, eq(items.id, itemModifierGroups.itemId))
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          inArray(items.id, itemIds),
        ),
      )
      .orderBy(
        asc(itemModifierGroups.itemId),
        asc(itemModifierGroups.sortOrder),
      );
  }

  /** Replaces the attachments of one item inside the caller's transaction. */
  async replaceItemModifierGroups(
    executor: Db,
    itemId: string,
    links: { modifierGroupId: string; sortOrder: number }[],
  ): Promise<void> {
    await executor
      .delete(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, itemId));
    if (links.length > 0) {
      await executor.insert(itemModifierGroups).values(
        links.map((link) => ({
          itemId,
          modifierGroupId: link.modifierGroupId,
          sortOrder: link.sortOrder,
        })),
      );
    }
  }

  // ------------------------------------------------------------------
  // Combo groups and their choices (M1-4)
  // ------------------------------------------------------------------

  async listComboGroups(
    executor: Db,
    scope: CatalogScope,
    includeArchived: boolean,
  ): Promise<ComboGroupRow[]> {
    return executor
      .select(comboGroupColumns)
      .from(comboGroups)
      .where(
        and(
          eq(comboGroups.tenantId, scope.tenantId),
          eq(comboGroups.branchId, scope.branchId),
          includeArchived ? undefined : isNull(comboGroups.archivedAt),
        ),
      )
      .orderBy(
        asc(comboGroups.comboItemId),
        asc(comboGroups.sortOrder),
        asc(comboGroups.createdAt),
      );
  }

  async findComboGroup(
    executor: Db,
    scope: CatalogScope,
    id: string,
  ): Promise<ComboGroupRow | undefined> {
    const [row] = await executor
      .select(comboGroupColumns)
      .from(comboGroups)
      .where(
        and(
          eq(comboGroups.tenantId, scope.tenantId),
          eq(comboGroups.branchId, scope.branchId),
          eq(comboGroups.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  async insertComboGroup(
    executor: Db,
    scope: CatalogScope,
    values: {
      id: string;
      comboItemId: string;
      name: BilingualName;
      minSelections: number;
      maxSelections: number | null;
      sortOrder: number;
    },
  ): Promise<ComboGroupRow> {
    await executor.insert(comboGroups).values({
      ...values,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findComboGroup(executor, scope, values.id);
    if (row === undefined) {
      throw new Error('The insert of the combo group answered no row');
    }
    return row;
  }

  async updateComboGroup(
    executor: Db,
    scope: CatalogScope,
    id: string,
    changes: {
      name?: BilingualName;
      minSelections?: number;
      maxSelections?: number | null;
      sortOrder?: number;
      archivedAt?: Date | null;
    },
  ): Promise<ComboGroupRow | undefined> {
    await executor
      .update(comboGroups)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(comboGroups.tenantId, scope.tenantId),
          eq(comboGroups.branchId, scope.branchId),
          eq(comboGroups.id, id),
        ),
      );
    return this.findComboGroup(executor, scope, id);
  }

  /**
   * The choices of the given groups, each with the snapshot of the item that
   * fills it, one query for the whole answer. An archived choice stays in the
   * list with its `archivedAt` set: the editor grays it out, and a past order
   * keeps resolving it.
   */
  async listComboComponents(
    executor: Db,
    scope: CatalogScope,
    comboGroupIds: string[],
  ): Promise<ComboComponentRow[]> {
    if (comboGroupIds.length === 0) {
      return [];
    }
    const rows = await executor
      .select({
        comboGroupId: comboGroupItems.comboGroupId,
        itemId: comboGroupItems.itemId,
        priceDelta: comboGroupItems.priceDelta,
        isDefault: comboGroupItems.isDefault,
        sortOrder: comboGroupItems.sortOrder,
        item: itemColumns,
      })
      .from(comboGroupItems)
      .innerJoin(items, eq(items.id, comboGroupItems.itemId))
      .where(
        and(
          eq(items.tenantId, scope.tenantId),
          eq(items.branchId, scope.branchId),
          inArray(comboGroupItems.comboGroupId, comboGroupIds),
        ),
      )
      .orderBy(
        asc(comboGroupItems.comboGroupId),
        asc(comboGroupItems.sortOrder),
      );
    return rows.map((row) => ({
      comboGroupId: row.comboGroupId,
      itemId: row.itemId,
      priceDelta: row.priceDelta,
      isDefault: row.isDefault,
      sortOrder: row.sortOrder,
      item: row.item,
    }));
  }

  /** Replaces the choices of one combo group inside the caller's transaction. */
  async replaceComboComponents(
    executor: Db,
    comboGroupId: string,
    choices: {
      itemId: string;
      priceDelta: number;
      isDefault: boolean;
      sortOrder: number;
    }[],
  ): Promise<void> {
    await executor
      .delete(comboGroupItems)
      .where(eq(comboGroupItems.comboGroupId, comboGroupId));
    if (choices.length > 0) {
      await executor
        .insert(comboGroupItems)
        .values(choices.map((choice) => ({ comboGroupId, ...choice })));
    }
  }
}

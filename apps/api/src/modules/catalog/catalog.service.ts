import { Inject, Injectable } from '@nestjs/common';
import { branchSettings, type Db, nodeSettings, tenderTypes } from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type CategoryCreateInput,
  type CategoryDto,
  type CategoryUpdateInput,
  type ComboComponentDto,
  type ComboComponentInput,
  type ComboGroupCreateInput,
  type ComboGroupDto,
  type ComboGroupUpdateInput,
  type ItemAvailabilityInput,
  type ItemCreateInput,
  type ItemDto,
  type ItemModifierGroupLink,
  type ItemUpdateInput,
  type ListCatalogQuery,
  type MenuDto,
  type MenuItemDto,
  type ModifierGroupCreateInput,
  type ModifierGroupDto,
  type ModifierGroupUpdateInput,
  type ModifierOptionCreateInput,
  type ModifierOptionDto,
  type ModifierOptionUpdateInput,
  type StationCreateInput,
  type StationDto,
  type StationUpdateInput,
  type TaxRateCreateInput,
  type TaxRateDto,
  type TaxRateUpdateInput,
} from '@ros/shared/schemas/catalog';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import { RealtimeService, roomsOf } from '../realtime/realtime.service.js';
import {
  CatalogRepository,
  type CatalogScope,
  type CategoryRow,
  type ComboComponentRow,
  type ComboGroupRow,
  type ItemModifierGroupLinkRow,
  type ItemRow,
  type MenuComboChoiceRow,
  type ModifierGroupRow,
  type ModifierOptionRow,
  type StationRow,
  type TaxRateRow,
} from './catalog.repository.js';

/** What changed, as the audit row's `diff` carries it: `{ before, after }`. */
interface ChangeDiff {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/**
 * The branch every catalog query of this request is scoped to. The audit line
 * carries it too, so the archive tells the whole story.
 */
type ResolvedScope = CatalogScope;

/**
 * The catalog management of M1-2 through M1-4: tax rates, kitchen stations,
 * menu categories and items, the modifier groups and options an item asks
 * about, and the combo groups of a meal — read by `catalog.read` and written
 * by `catalog.write`.
 *
 * The rules every method keeps:
 *
 * - **Archive, never delete.** The plan has no DELETE route here, and the
 *   rows an order will point at must stay readable forever. Archiving sets
 *   `archived_at`; `archived: false` restores. For an item the rule is the
 *   same at both ends: an item with orders is not deletable because nothing
 *   here deletes anything, and its past orders keep resolving it.
 * - **One active default per scope.** A default tax rate is one per branch; a
 *   pre-selected option is one per group; the default choice of a combo group
 *   is one per group. Claiming the default clears the previous holder in the
 *   same transaction, and restoring an archived holder while another claims
 *   it is refused, so the editor never meets two defaults.
 * - **A reference must exist and be active.** A write that points a row at a
 *   missing row refuses with `catalog.not_found` and at an archived one with
 *   `catalog.archived`; the rows the request does not touch are not
 *   re-judged. A row linked twice refuses with `catalog.already_attached`,
 *   because the editors send the whole list and a duplicate is their bug.
 * - **A meal never holds a meal.** A combo component must be a `simple`
 *   item: the combo itself, or any other, is refused with
 *   `catalog.combo_cycle` — and since no meal can enter the choice tree at
 *   any depth, a combo cannot contain itself directly or through another
 *   meal.
 * - **Every write writes its audit line**, inside the write's own
 *   transaction, with the before and after of the fields the request
 *   touched — for an item, that is where a price change leaves its
 *   before-and-after, and where re-attaching its groups leaves the old and
 *   the new order of its questions.
 *
 * Rows are scoped to the caller's tenant and branch: a foreign id answers
 * `catalog.not_found`, the same as a missing one, so ids stay private.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(CatalogRepository) private readonly repo: CatalogRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  // ------------------------------------------------------------------
  // Tax rates
  // ------------------------------------------------------------------

  async listTaxRates(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<TaxRateDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listTaxRates(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toTaxRateDto);
  }

  async createTaxRate(
    user: AuthUser,
    input: TaxRateCreateInput,
  ): Promise<TaxRateDto> {
    const scope = await this.resolveScope(user);
    const id = uuidv7();
    const row = await this.db.db.transaction(async (tx) => {
      // One active default per branch: the new holder clears the old one.
      if (input.isDefault) {
        await this.clearDefaultTaxRate(tx, scope, undefined);
      }
      const created = await this.repo.insertTaxRate(tx, scope, {
        id,
        name: input.name,
        rateBp: input.rateBp,
        isDefault: input.isDefault,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogTaxRateCreated,
          entityType: 'tax_rate',
          entityId: created.id,
          diff: { after: taxRateSnapshot(created) },
        },
        tx,
      );
      return created;
    });
    return toTaxRateDto(row);
  }

  async updateTaxRate(
    user: AuthUser,
    id: string,
    input: TaxRateUpdateInput,
  ): Promise<TaxRateDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findTaxRate(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The tax rate does not exist here',
        );
      }

      // The state the row ends in, whatever mix of fields the request sent.
      const becomesDefault = input.isDefault ?? before.isDefault;
      const becomesArchived = input.archived ?? before.archivedAt !== null;

      // Restoring an archived default while another default is active would
      // fire the unique index; the client must choose who keeps the default.
      if (
        before.archivedAt !== null &&
        input.archived === false &&
        becomesDefault &&
        (await this.repo.findActiveDefaultTaxRate(tx, scope, id)) !== undefined
      ) {
        throw new AppError(
          ERROR_CODES.catalogDefaultExists,
          'Another active tax rate already holds the default',
        );
      }

      if (becomesDefault && !becomesArchived) {
        await this.clearDefaultTaxRate(tx, scope, id);
      }

      const archivedAt = becomesArchived
        ? (before.archivedAt ?? new Date())
        : null;
      const changes = {
        name: input.name,
        rateBp: input.rateBp,
        isDefault: input.isDefault,
        archivedAt,
      };
      const updated = await this.repo.updateTaxRate(tx, scope, id, changes);
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The tax rate does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogTaxRateUpdated,
          entityType: 'tax_rate',
          entityId: id,
          diff: diffOf(
            taxRateSnapshot(before),
            taxRateSnapshot(updated),
            changes,
          ),
        },
        tx,
      );
      return updated;
    });
    return toTaxRateDto(row);
  }

  // ------------------------------------------------------------------
  // Stations
  // ------------------------------------------------------------------

  async listStations(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<StationDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listStations(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toStationDto);
  }

  async createStation(
    user: AuthUser,
    input: StationCreateInput,
  ): Promise<StationDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const created = await this.repo.insertStation(tx, scope, {
        id: uuidv7(),
        name: input.name,
        sortOrder: input.sortOrder,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogStationCreated,
          entityType: 'station',
          entityId: created.id,
          diff: { after: stationSnapshot(created) },
        },
        tx,
      );
      return created;
    });
    return toStationDto(row);
  }

  async updateStation(
    user: AuthUser,
    id: string,
    input: StationUpdateInput,
  ): Promise<StationDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findStation(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The station does not exist here',
        );
      }

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const changes = {
        name: input.name,
        sortOrder: input.sortOrder,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      };
      const updated = await this.repo.updateStation(tx, scope, id, changes);
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The station does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogStationUpdated,
          entityType: 'station',
          entityId: id,
          diff: diffOf(
            stationSnapshot(before),
            stationSnapshot(updated),
            changes,
          ),
        },
        tx,
      );
      return updated;
    });
    return toStationDto(row);
  }

  // ------------------------------------------------------------------
  // Categories
  // ------------------------------------------------------------------

  async listCategories(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<CategoryDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listCategories(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toCategoryDto);
  }

  async createCategory(
    user: AuthUser,
    input: CategoryCreateInput,
  ): Promise<CategoryDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      await this.rejectTakenCategoryName(tx, scope, input.name.ar, undefined);
      const created = await this.repo.insertCategory(tx, scope, {
        id: uuidv7(),
        name: input.name,
        sortOrder: input.sortOrder,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogCategoryCreated,
          entityType: 'category',
          entityId: created.id,
          diff: { after: categorySnapshot(created) },
        },
        tx,
      );
      return created;
    });
    return toCategoryDto(row);
  }

  async updateCategory(
    user: AuthUser,
    id: string,
    input: CategoryUpdateInput,
  ): Promise<CategoryDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findCategory(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The category does not exist here',
        );
      }

      const arabicName = input.name?.ar ?? before.name.ar;
      await this.rejectTakenCategoryName(tx, scope, arabicName, id);

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const changes = {
        name: input.name,
        sortOrder: input.sortOrder,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      };
      const updated = await this.repo.updateCategory(tx, scope, id, changes);
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The category does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogCategoryUpdated,
          entityType: 'category',
          entityId: id,
          diff: diffOf(
            categorySnapshot(before),
            categorySnapshot(updated),
            changes,
          ),
        },
        tx,
      );
      return updated;
    });
    return toCategoryDto(row);
  }

  // ------------------------------------------------------------------
  // Items
  // ------------------------------------------------------------------

  async listItems(user: AuthUser, query: ListCatalogQuery): Promise<ItemDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listItems(
      this.db.db,
      scope,
      query.includeArchived,
    );
    const links = await this.repo.listLinksForItems(
      this.db.db,
      scope,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toItemDto(row, linksOfItem(links, row.id)));
  }

  async createItem(user: AuthUser, input: ItemCreateInput): Promise<ItemDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      await this.rejectBrokenReferences(tx, scope, {
        categoryId: input.categoryId,
        taxRateId: input.taxRateId,
        stationId: input.stationId ?? null,
      });
      const created = await this.repo.insertItem(tx, scope, {
        id: uuidv7(),
        name: input.name,
        categoryId: input.categoryId,
        type: input.type,
        price: input.price,
        taxRateId: input.taxRateId,
        stationId: input.stationId ?? null,
        prepSeconds: input.prepSeconds,
        sortOrder: input.sortOrder,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogItemCreated,
          entityType: 'item',
          entityId: created.id,
          diff: { after: itemSnapshot(created, []) },
        },
        tx,
      );
      return created;
    });
    return toItemDto(row, []);
  }

  async updateItem(
    user: AuthUser,
    id: string,
    input: ItemUpdateInput,
  ): Promise<ItemDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findItem(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The item does not exist here',
        );
      }

      // Only the references this request moves are judged: an item resting
      // under a category that got archived since is not blocked from a price
      // fix, but pointing it at a missing or archived row is refused.
      await this.rejectBrokenReferences(tx, scope, {
        categoryId: input.categoryId,
        taxRateId: input.taxRateId,
        stationId: input.stationId,
      });

      // The whole list of the item's questions: a duplicate is the editor's
      // bug, and a missing or archived group is refused like any reference.
      const linksBefore =
        input.modifierGroups === undefined
          ? undefined
          : await this.linksBeforeReplace(tx, scope, id, input.modifierGroups);

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      // What the item row itself takes; the links are not columns and ride
      // their own replacement below.
      const rowChanges = {
        name: input.name,
        categoryId: input.categoryId,
        price: input.price,
        taxRateId: input.taxRateId,
        stationId: input.stationId,
        prepSeconds: input.prepSeconds,
        sortOrder: input.sortOrder,
        // `undefined` means untouched — an archive PATCH must not wipe the
        // editor's text — and `null` clears what the editor sent empty.
        description: input.description,
        imageUrl: input.imageUrl,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      };
      const updated = await this.repo.updateItem(tx, scope, id, rowChanges);
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The item does not exist here',
        );
      }

      // The replacement rides the same transaction: the audit line and the
      // new order of the item's questions commit together, or not at all.
      if (input.modifierGroups !== undefined) {
        await this.repo.replaceItemModifierGroups(tx, id, input.modifierGroups);
      }
      const linksAfter = await this.repo.listLinksForItems(tx, scope, [id]);

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogItemUpdated,
          entityType: 'item',
          entityId: id,
          diff: diffOf(
            itemSnapshot(before, linksBefore),
            itemSnapshot(updated, linksAfter),
            {
              ...rowChanges,
              modifierGroups: input.modifierGroups,
            },
          ),
        },
        tx,
      );
      return updated;
    });
    const links = await this.repo.listLinksForItems(this.db.db, scope, [id]);
    return toItemDto(row, links);
  }

  /**
   * The sold-out toggle (M1-6, event of M2-9): the floor's one write into the
   * catalog, on its own key (`availability.write`) and its own route, so the
   * cashier flips an item and the manager keeps the rest of the editor. The
   * change rides its audit line and reaches the floor's screens as
   * `availability.changed`, and the pricing refuses what it sold out.
   */
  async setAvailability(
    user: AuthUser,
    id: string,
    input: ItemAvailabilityInput,
  ): Promise<ItemDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findItem(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The item does not exist here',
        );
      }

      const updated = await this.repo.updateItem(tx, scope, id, {
        isAvailable: input.isAvailable,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The item does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogItemAvailabilityChanged,
          entityType: 'item',
          entityId: id,
          diff: {
            before: { isAvailable: before.isAvailable },
            after: { isAvailable: updated.isAvailable },
          },
        },
        tx,
      );
      return updated;
    });
    // نفادُ الصنف خبرٌ للأرضية كلها: الكاشير يعلم قبل أن يضيف، والمطبخ
    // يعلم قبل أن يسأل — والبث بعد التثبيت كما يفعل الطلبات.
    this.realtime.emitToRoom(
      roomsOf.pos(scope.branchId),
      'availability.changed',
      {
        kind: 'item',
        id,
        isAvailable: row.isAvailable,
      },
    );
    this.realtime.emitToRoom(
      roomsOf.kdsAll(scope.branchId),
      'availability.changed',
      {
        kind: 'item',
        id,
        isAvailable: row.isAvailable,
      },
    );
    const links = await this.repo.listLinksForItems(this.db.db, scope, [id]);
    return toItemDto(row, links);
  }

  /**
   * يقلب توفر خيارٍ معدّل (M2-9): إجابةٌ نفدت — «خلطة إضافية» انتهت — ترفضها
   * المعاينة والتسعير بثابت `order.item_unavailable`، وسطرُ الحركة يحمل
   * قبلها وبعدها، والبثُّ إلى الأرضية كما يفعل الصنف.
   */
  async setOptionAvailability(
    user: AuthUser,
    id: string,
    input: ItemAvailabilityInput,
  ): Promise<ModifierOptionDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findModifierOption(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The option does not exist here',
        );
      }

      const updated = await this.repo.updateModifierOption(tx, scope, id, {
        isAvailable: input.isAvailable,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The option does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogOptionAvailabilityChanged,
          entityType: 'modifier_option',
          entityId: id,
          diff: {
            before: { isAvailable: before.isAvailable },
            after: { isAvailable: updated.isAvailable },
          },
        },
        tx,
      );
      return updated;
    });
    this.realtime.emitToRoom(
      roomsOf.pos(scope.branchId),
      'availability.changed',
      {
        kind: 'option',
        id,
        isAvailable: row.isAvailable,
      },
    );
    this.realtime.emitToRoom(
      roomsOf.kdsAll(scope.branchId),
      'availability.changed',
      {
        kind: 'option',
        id,
        isAvailable: row.isAvailable,
      },
    );
    return toModifierOptionDto(row);
  }

  // ------------------------------------------------------------------
  // Modifier groups and their options (M1-4)
  // ------------------------------------------------------------------

  async listModifierGroups(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<ModifierGroupDto[]> {
    const scope = await this.resolveScope(user);
    const [groups, options] = await Promise.all([
      this.repo.listModifierGroups(this.db.db, scope, query.includeArchived),
      this.repo.listModifierOptions(this.db.db, scope, query.includeArchived),
    ]);
    return groups.map((group) =>
      toModifierGroupDto(
        group,
        options.filter((option) => option.modifierGroupId === group.id),
      ),
    );
  }

  async createModifierGroup(
    user: AuthUser,
    input: ModifierGroupCreateInput,
  ): Promise<ModifierGroupDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const created = await this.repo.insertModifierGroup(tx, scope, {
        id: uuidv7(),
        name: input.name,
        minSelections: input.minSelections,
        maxSelections: input.maxSelections,
        sortOrder: input.sortOrder,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogModifierGroupCreated,
          entityType: 'modifier_group',
          entityId: created.id,
          diff: { after: modifierGroupSnapshot(created, []) },
        },
        tx,
      );
      return created;
    });
    return toModifierGroupDto(row, []);
  }

  async updateModifierGroup(
    user: AuthUser,
    id: string,
    input: ModifierGroupUpdateInput,
  ): Promise<ModifierGroupDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findModifierGroup(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The modifier group does not exist here',
        );
      }

      // The pair the group ends in, whatever mix of ends the request sent.
      const minSelections = input.minSelections ?? before.minSelections;
      const maxSelections =
        input.maxSelections !== undefined
          ? input.maxSelections
          : before.maxSelections;
      if (maxSelections !== null && minSelections > maxSelections) {
        throw new AppError(
          ERROR_CODES.validationFailed,
          'minSelections must not exceed maxSelections',
          { details: { minSelections, maxSelections } },
        );
      }

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      const changes = {
        name: input.name,
        minSelections: input.minSelections,
        maxSelections: input.maxSelections,
        sortOrder: input.sortOrder,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      };
      const updated = await this.repo.updateModifierGroup(
        tx,
        scope,
        id,
        changes,
      );
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The modifier group does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogModifierGroupUpdated,
          entityType: 'modifier_group',
          entityId: id,
          diff: diffOf(
            modifierGroupSnapshot(before, []),
            modifierGroupSnapshot(updated, []),
            changes,
          ),
        },
        tx,
      );
      return updated;
    });
    const options = await this.repo.listModifierOptions(
      this.db.db,
      scope,
      true,
    );
    return toModifierGroupDto(
      row,
      options.filter((option) => option.modifierGroupId === row.id),
    );
  }

  async listModifierOptions(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<ModifierOptionDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listModifierOptions(
      this.db.db,
      scope,
      query.includeArchived,
    );
    return rows.map(toModifierOptionDto);
  }

  async createModifierOption(
    user: AuthUser,
    input: ModifierOptionCreateInput,
  ): Promise<ModifierOptionDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      await this.rejectMissingOrArchivedGroup(tx, scope, input.modifierGroupId);
      await this.rejectBrokenReferences(tx, scope, {
        stationId: input.stationId ?? null,
      });

      if (input.isDefault) {
        await this.clearDefaultModifierOption(
          tx,
          scope,
          input.modifierGroupId,
          undefined,
        );
      }
      const created = await this.repo.insertModifierOption(tx, scope, {
        id: uuidv7(),
        modifierGroupId: input.modifierGroupId,
        name: input.name,
        priceDelta: input.priceDelta,
        stationId: input.stationId ?? null,
        isDefault: input.isDefault,
        sortOrder: input.sortOrder,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogModifierOptionCreated,
          entityType: 'modifier_option',
          entityId: created.id,
          diff: { after: modifierOptionSnapshot(created) },
        },
        tx,
      );
      return created;
    });
    return toModifierOptionDto(row);
  }

  async updateModifierOption(
    user: AuthUser,
    id: string,
    input: ModifierOptionUpdateInput,
  ): Promise<ModifierOptionDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findModifierOption(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The modifier option does not exist here',
        );
      }

      await this.rejectBrokenReferences(tx, scope, {
        stationId: input.stationId,
      });

      // The state the row ends in, whatever mix of fields the request sent.
      const becomesDefault = input.isDefault ?? before.isDefault;
      const becomesArchived = input.archived ?? before.archivedAt !== null;

      // Restoring an archived default while another answer of the group holds
      // the pre-selection would fire the unique index; the client must choose
      // who keeps it.
      if (
        before.archivedAt !== null &&
        input.archived === false &&
        becomesDefault &&
        (await this.repo.findActiveDefaultModifierOption(
          tx,
          scope,
          before.modifierGroupId,
          id,
        )) !== undefined
      ) {
        throw new AppError(
          ERROR_CODES.catalogDefaultExists,
          'Another active option of the group already holds the default',
        );
      }

      if (becomesDefault && !becomesArchived) {
        await this.clearDefaultModifierOption(
          tx,
          scope,
          before.modifierGroupId,
          id,
        );
      }

      const archivedAt = becomesArchived
        ? (before.archivedAt ?? new Date())
        : null;
      const changes = {
        name: input.name,
        priceDelta: input.priceDelta,
        stationId: input.stationId,
        isDefault: input.isDefault,
        sortOrder: input.sortOrder,
        archivedAt,
      };
      const updated = await this.repo.updateModifierOption(
        tx,
        scope,
        id,
        changes,
      );
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The modifier option does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogModifierOptionUpdated,
          entityType: 'modifier_option',
          entityId: id,
          diff: diffOf(
            modifierOptionSnapshot(before),
            modifierOptionSnapshot(updated),
            changes,
          ),
        },
        tx,
      );
      return updated;
    });
    return toModifierOptionDto(row);
  }

  // ------------------------------------------------------------------
  // Combos: the groups of choices of one meal (M1-4)
  // ------------------------------------------------------------------

  async listCombos(
    user: AuthUser,
    query: ListCatalogQuery,
  ): Promise<ComboGroupDto[]> {
    const scope = await this.resolveScope(user);
    const groups = await this.repo.listComboGroups(
      this.db.db,
      scope,
      query.includeArchived,
    );
    const choices = await this.repo.listComboComponents(
      this.db.db,
      scope,
      groups.map((group) => group.id),
    );
    return groups.map((group) =>
      toComboGroupDto(
        group,
        choices.filter((choice) => choice.comboGroupId === group.id),
      ),
    );
  }

  async createComboGroup(
    user: AuthUser,
    input: ComboGroupCreateInput,
  ): Promise<ComboGroupDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      await this.rejectNotAComboItem(tx, scope, input.comboItemId);
      await this.rejectBrokenChoices(tx, scope, input.comboItemId, input.items);

      const created = await this.repo.insertComboGroup(tx, scope, {
        id: uuidv7(),
        comboItemId: input.comboItemId,
        name: input.name,
        minSelections: input.minSelections,
        maxSelections: input.maxSelections,
        sortOrder: input.sortOrder,
      });
      if (input.items.length > 0) {
        await this.repo.replaceComboComponents(tx, created.id, input.items);
      }
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogComboGroupCreated,
          entityType: 'combo_group',
          entityId: created.id,
          diff: { after: comboGroupSnapshot(created, input.items) },
        },
        tx,
      );
      return created;
    });
    return this.readComboGroup(user, row.id);
  }

  async updateComboGroup(
    user: AuthUser,
    id: string,
    input: ComboGroupUpdateInput,
  ): Promise<ComboGroupDto> {
    const scope = await this.resolveScope(user);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findComboGroup(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The combo group does not exist here',
        );
      }

      // The pair the group ends in, whatever mix of ends the request sent.
      const minSelections = input.minSelections ?? before.minSelections;
      const maxSelections =
        input.maxSelections !== undefined
          ? input.maxSelections
          : before.maxSelections;
      if (maxSelections !== null && minSelections > maxSelections) {
        throw new AppError(
          ERROR_CODES.validationFailed,
          'minSelections must not exceed maxSelections',
          { details: { minSelections, maxSelections } },
        );
      }

      const choicesBefore =
        input.items === undefined
          ? undefined
          : await this.choicesBeforeReplace(tx, scope, id, input.items);

      const becomesArchived = input.archived ?? before.archivedAt !== null;
      // What the group row itself takes; the choices are not columns and ride
      // their own replacement below.
      const rowChanges = {
        name: input.name,
        minSelections: input.minSelections,
        maxSelections: input.maxSelections,
        sortOrder: input.sortOrder,
        archivedAt: becomesArchived ? (before.archivedAt ?? new Date()) : null,
      };
      const updated = await this.repo.updateComboGroup(
        tx,
        scope,
        id,
        rowChanges,
      );
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The combo group does not exist here',
        );
      }

      // The replacement rides the same transaction: the audit line and the
      // new choices commit together, or not at all.
      if (input.items !== undefined) {
        await this.repo.replaceComboComponents(tx, id, input.items);
      }
      const choicesAfter = await this.repo.listComboComponents(tx, scope, [id]);

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          action: AUDIT_ACTIONS.catalogComboGroupUpdated,
          entityType: 'combo_group',
          entityId: id,
          diff: diffOf(
            comboGroupSnapshot(before, choicesBefore ?? []),
            comboGroupSnapshot(updated, choicesAfter),
            { ...rowChanges, items: input.items },
          ),
        },
        tx,
      );
      return updated;
    });
    return this.readComboGroup(user, row.id);
  }

  /**
   * One combo group with its choices, for the answer of a write: the same
   * shape the list answers, read fresh so the response carries what the
   * database holds, not what the request sent.
   */
  private async readComboGroup(
    user: AuthUser,
    id: string,
  ): Promise<ComboGroupDto> {
    const scope = await this.resolveScope(user);
    const row = await this.repo.findComboGroup(this.db.db, scope, id);
    if (row === undefined) {
      throw new AppError(
        ERROR_CODES.catalogNotFound,
        'The combo group does not exist here',
      );
    }
    const choices = await this.repo.listComboComponents(this.db.db, scope, [
      row.id,
    ]);
    return toComboGroupDto(row, choices);
  }

  // ------------------------------------------------------------------
  // The cashier's menu
  // ------------------------------------------------------------------

  /**
   * The menu the POS opens with: one answer of active categories and the
   * active items under them, count-bounded in the repository, so the first
   * paint of the floor never waits on an unbounded scan.
   */
  async getMenu(user: AuthUser): Promise<MenuDto> {
    const scope = await this.resolveScope(user);
    const menu = await this.repo.listMenu(this.db.db, scope);
    // المعدلاتُ كما تراها لقطةُ الخادم (النشطة): كلُّ صنفٍ يحمل معدلَه فتعاين
    // الواجهة بلا سؤال، وقرارُ التوصيل يسافر مع الجواب (§9.13، M2-13).
    const rates = await this.repo.listTaxRates(this.db.db, scope, false);
    const bpById = new Map(rates.map((rate) => [rate.id, rate.rateBp]));
    // طرقُ الدفع النشيطة وحدُّ الخصم وقاعدةُ الوردية (M2-15 وM3-6): قرارُ
    // الفرع الذي تحتاجه شاشةُ الدفع وشاشةُ الوردية يسافر في جواب المنيو
    // نفسه — فمسارات الإعدادات خلف `branch.write` لا يملكه الكاشير،
    // وطلبُ الأرضية واحدٌ لا اثنان (قرار §9.22).
    const [tenders, settings] = await Promise.all([
      this.db.db
        .select({
          id: tenderTypes.id,
          name: tenderTypes.name,
          kind: tenderTypes.kind,
          requiresReference: tenderTypes.requiresReference,
        })
        .from(tenderTypes)
        .where(
          and(
            eq(tenderTypes.tenantId, scope.tenantId),
            eq(tenderTypes.branchId, scope.branchId),
            isNull(tenderTypes.archivedAt),
          ),
        )
        .orderBy(asc(tenderTypes.sortOrder), asc(tenderTypes.createdAt)),
      this.db.db
        .select({
          discountMaxBp: branchSettings.discountMaxBp,
          requireOpenShift: branchSettings.requireOpenShift,
          cashVarianceLimitMinor: branchSettings.cashVarianceLimitMinor,
        })
        .from(branchSettings)
        .where(
          and(
            eq(branchSettings.tenantId, scope.tenantId),
            eq(branchSettings.branchId, scope.branchId),
            isNull(branchSettings.archivedAt),
          ),
        )
        .limit(1),
    ]);
    return {
      categories: menu.categories.map(toCategoryDto),
      items: menu.items.map((item) =>
        toMenuItemDto(item, menu, bpById.get(item.taxRateId) ?? 0),
      ),
      deliveryFeeName: deliveryFeeNameOf(rates),
      deliveryTaxRateId: rates.find((rate) => rate.isDefault)?.id,
      deliveryTaxRateBp: rates.find((rate) => rate.isDefault)?.rateBp,
      tenders,
      discountMaxBp: settings[0]?.discountMaxBp ?? 1000,
      requireOpenShift: settings[0]?.requireOpenShift ?? true,
      cashVarianceLimitMinor: settings[0]?.cashVarianceLimitMinor ?? 5000,
    };
  }

  // ------------------------------------------------------------------
  // The shared plumbing
  // ------------------------------------------------------------------

  /**
   * The branch this request manages. A user bound to a branch works there;
   * a tenant-wide user (the owner, the global manager) manages the branch
   * this server holds, which after the first-run setup is the only one. A
   * server nobody set up has no branch to manage, and that is the setup's
   * own error to answer with.
   */
  private async resolveScope(user: AuthUser): Promise<ResolvedScope> {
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
   * Clears the branch's active default so the caller's rate can hold it.
   * Runs inside the caller's transaction: if the claim fails, nothing changed.
   */
  private async clearDefaultTaxRate(
    executor: Db,
    scope: CatalogScope,
    exceptId: string | undefined,
  ): Promise<void> {
    const holder = await this.repo.findActiveDefaultTaxRate(
      executor,
      scope,
      exceptId,
    );
    if (holder !== undefined) {
      await this.repo.updateTaxRate(executor, scope, holder.id, {
        isDefault: false,
      });
    }
  }

  /**
   * Clears the group's other pre-selected answer so the caller's option can
   * hold the default. Runs inside the caller's transaction: if the claim
   * fails, nothing changed.
   */
  private async clearDefaultModifierOption(
    executor: Db,
    scope: CatalogScope,
    modifierGroupId: string,
    exceptId: string | undefined,
  ): Promise<void> {
    const holder = await this.repo.findActiveDefaultModifierOption(
      executor,
      scope,
      modifierGroupId,
      exceptId,
    );
    if (holder !== undefined) {
      await this.repo.updateModifierOption(executor, scope, holder.id, {
        isDefault: false,
      });
    }
  }

  /**
   * The links the item carries now, after the request's list passed the
   * duplicate and reference checks: the audit line records them as the
   * `before` of the replacement.
   */
  private async linksBeforeReplace(
    executor: Db,
    scope: CatalogScope,
    itemId: string,
    links: ItemModifierGroupLink[],
  ): Promise<ItemModifierGroupLinkRow[]> {
    this.rejectDuplicateIds(
      links.map((link) => link.modifierGroupId),
      'The same modifier group is attached to the item twice',
    );
    for (const link of links) {
      const group = await this.repo.findModifierGroup(
        executor,
        scope,
        link.modifierGroupId,
      );
      if (group === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The modifier group does not exist here',
        );
      }
      if (group.archivedAt !== null) {
        throw new AppError(
          ERROR_CODES.catalogArchived,
          'The modifier group is archived here',
        );
      }
    }
    return this.repo.listLinksForItems(executor, scope, [itemId]);
  }

  /**
   * The choices the combo group carries now, after the request's list passed
   * the duplicate and reference checks: the audit line records them as the
   * `before` of the replacement.
   */
  private async choicesBeforeReplace(
    executor: Db,
    scope: CatalogScope,
    comboGroupId: string,
    choices: ComboComponentInput[],
  ): Promise<ComboComponentRow[]> {
    await this.rejectBrokenChoices(executor, scope, undefined, choices);
    return this.repo.listComboComponents(executor, scope, [comboGroupId]);
  }

  /**
   * The group an option is written into: it must exist here and be active.
   * An answer of an archived question is a button with no screen to sit on.
   */
  private async rejectMissingOrArchivedGroup(
    executor: Db,
    scope: CatalogScope,
    modifierGroupId: string,
  ): Promise<void> {
    const group = await this.repo.findModifierGroup(
      executor,
      scope,
      modifierGroupId,
    );
    if (group === undefined) {
      throw new AppError(
        ERROR_CODES.catalogNotFound,
        'The modifier group does not exist here',
      );
    }
    if (group.archivedAt !== null) {
      throw new AppError(
        ERROR_CODES.catalogArchived,
        'The modifier group is archived here',
      );
    }
  }

  /**
   * The meal a combo group is written onto: it must exist here, be active,
   * and be of type `combo` — the structure of a simple item is its modifier
   * groups, and this route only speaks meals.
   */
  private async rejectNotAComboItem(
    executor: Db,
    scope: CatalogScope,
    comboItemId: string,
  ): Promise<void> {
    const combo = await this.repo.findItem(executor, scope, comboItemId);
    if (combo === undefined) {
      throw new AppError(
        ERROR_CODES.catalogNotFound,
        'The item does not exist here',
      );
    }
    if (combo.archivedAt !== null) {
      throw new AppError(
        ERROR_CODES.catalogArchived,
        'The item is archived here',
      );
    }
    if (combo.type !== 'combo') {
      throw new AppError(
        ERROR_CODES.catalogComboExpected,
        'The item is not a combo; create it as one to hold combo groups',
      );
    }
  }

  /**
   * The choices a combo group may hold: each exists here, is active, and is
   * a `simple` item. Refusing every meal as a component is what keeps a
   * combo from containing itself — the meal itself, or another meal that
   * could reach back to it: no meal can enter the tree at any depth, so no
   * cycle, direct or indirect, can form.
   */
  private async rejectBrokenChoices(
    executor: Db,
    scope: CatalogScope,
    comboItemId: string | undefined,
    choices: ComboComponentInput[],
  ): Promise<void> {
    this.rejectDuplicateIds(
      choices.map((choice) => choice.itemId),
      'The same item is a choice of the group twice',
    );
    for (const choice of choices) {
      if (comboItemId !== undefined && choice.itemId === comboItemId) {
        throw new AppError(
          ERROR_CODES.catalogComboCycle,
          'A combo cannot hold itself among its choices',
        );
      }
      const item = await this.repo.findItem(executor, scope, choice.itemId);
      if (item === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The choice item does not exist here',
        );
      }
      if (item.archivedAt !== null) {
        throw new AppError(
          ERROR_CODES.catalogArchived,
          'The choice item is archived here',
        );
      }
      if (item.type === 'combo') {
        throw new AppError(
          ERROR_CODES.catalogComboCycle,
          'A combo cannot hold a meal among its choices, so it can never contain itself',
        );
      }
    }
  }

  /** A duplicate in a whole-list write is the editor's bug, not a state. */
  private rejectDuplicateIds(ids: string[], message: string): void {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        throw new AppError(ERROR_CODES.catalogAlreadyAttached, message, {
          details: { id },
        });
      }
      seen.add(id);
    }
  }

  private async rejectTakenCategoryName(
    executor: Db,
    scope: CatalogScope,
    arabicName: string,
    exceptId: string | undefined,
  ): Promise<void> {
    const twin = await this.repo.findActiveCategoryByName(
      executor,
      scope,
      arabicName,
      exceptId,
    );
    if (twin !== undefined) {
      throw new AppError(
        ERROR_CODES.catalogNameTaken,
        'An active category already carries this Arabic name',
      );
    }
  }

  /**
   * Judges only the references the caller hands in: `undefined` means the
   * request leaves that column alone, `null` means the column is being
   * cleared, which needs no row. A missing row is `catalog.not_found`, an
   * archived one `catalog.archived` — the client picks an active row.
   */
  private async rejectBrokenReferences(
    executor: Db,
    scope: CatalogScope,
    refs: {
      categoryId?: string;
      taxRateId?: string;
      stationId?: string | null;
    },
  ): Promise<void> {
    if (refs.categoryId !== undefined) {
      const category = await this.repo.findCategory(
        executor,
        scope,
        refs.categoryId,
      );
      if (category === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The category does not exist here',
        );
      }
      if (category.archivedAt !== null) {
        throw new AppError(
          ERROR_CODES.catalogArchived,
          'The category is archived here',
        );
      }
    }
    if (refs.taxRateId !== undefined) {
      const rate = await this.repo.findTaxRate(executor, scope, refs.taxRateId);
      if (rate === undefined) {
        throw new AppError(
          ERROR_CODES.catalogNotFound,
          'The tax rate does not exist here',
        );
      }
      if (rate.archivedAt !== null) {
        throw new AppError(
          ERROR_CODES.catalogArchived,
          'The tax rate is archived here',
        );
      }
    }
    if (refs.stationId != null) {
      const station = await this.repo.findStation(
        executor,
        scope,
        refs.stationId,
      );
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
    }
  }
}

// ---------------------------------------------------------------------------
// Row to DTO: dates cross the wire as ISO strings, in one place per kind.
// ---------------------------------------------------------------------------

const isoOf = (value: Date | null): string | null =>
  value === null ? null : value.toISOString();

export function toTaxRateDto(row: TaxRateRow): TaxRateDto {
  return {
    id: row.id,
    name: row.name,
    rateBp: row.rateBp,
    isDefault: row.isDefault,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toStationDto(row: StationRow): StationDto {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toCategoryDto(row: CategoryRow): CategoryDto {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toItemDto(
  row: ItemRow,
  links: ItemModifierGroupLinkRow[],
): ItemDto {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    type: row.type,
    price: row.price,
    taxRateId: row.taxRateId,
    stationId: row.stationId,
    prepSeconds: row.prepSeconds,
    sortOrder: row.sortOrder,
    isAvailable: row.isAvailable,
    // An object with no text at all is no description: the answer says null.
    description:
      row.description !== null &&
      (row.description.ar !== undefined || row.description.fr !== undefined)
        ? row.description
        : null,
    imageUrl: row.imageUrl,
    modifierGroups: links.map((link) => ({
      modifierGroupId: link.modifierGroupId,
      sortOrder: link.sortOrder,
    })),
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** اسمُ أجرة التوصيل ثنائي اللغة كما في لقطة الخادم (قرار §9.13). */
const DELIVERY_FEE_NAME = { ar: 'أجرة التوصيل', fr: 'Livraison' } as const;

function deliveryFeeNameOf(rates: TaxRateRow[]): MenuDto['deliveryFeeName'] {
  return rates.some((rate) => rate.isDefault) ? DELIVERY_FEE_NAME : undefined;
}

function toMenuItemDto(
  row: ItemRow,
  menu: {
    groupLinks: ItemModifierGroupLinkRow[];
    groups: ModifierGroupRow[];
    options: ModifierOptionRow[];
    comboGroups: ComboGroupRow[];
    comboChoices: MenuComboChoiceRow[];
  },
  taxRateBp: number,
): MenuItemDto {
  // أسئلةُ الصنف بترتيب الإرفاق: كلُّ سؤالٍ بخياراته بترتيبها.
  const groups = menu.groupLinks
    .filter((link) => link.itemId === row.id)
    .flatMap((link) =>
      menu.groups.filter((group) => group.id === link.modifierGroupId),
    )
    .map((group) => ({
      id: group.id,
      name: group.name,
      minSelections: group.minSelections,
      maxSelections: group.maxSelections,
      options: menu.options
        .filter((option) => option.modifierGroupId === group.id)
        .map((option) => ({
          id: option.id,
          name: option.name,
          priceDelta: option.priceDelta,
          stationId: option.stationId,
          isAvailable: option.isAvailable,
        })),
    }));

  // مجموعاتُ الوجبة: البدائل النشطة وحدها، والافتراضيُ إن كان نشطاً.
  const comboGroups = menu.comboGroups
    .filter((group) => group.comboItemId === row.id)
    .map((group) => {
      const choices = menu.comboChoices
        .filter(
          (choice) =>
            choice.comboGroupId === group.id && choice.archivedAt === null,
        )
        .map((choice) => ({
          itemId: choice.itemId,
          name: choice.name,
          priceDelta: choice.priceDelta,
          stationId: choice.stationId,
          isAvailable: choice.isAvailable,
        }));
      const defaultChoice = menu.comboChoices.find(
        (choice) =>
          choice.comboGroupId === group.id &&
          choice.isDefault &&
          choice.archivedAt === null,
      );
      return {
        id: group.id,
        name: group.name,
        minSelections: group.minSelections,
        maxSelections: group.maxSelections,
        choices,
        defaultItemId: defaultChoice?.itemId ?? null,
      };
    });

  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    type: row.type,
    price: row.price,
    taxRateId: row.taxRateId,
    taxRateBp,
    stationId: row.stationId,
    prepSeconds: row.prepSeconds,
    sortOrder: row.sortOrder,
    isAvailable: row.isAvailable,
    modifierGroups: groups,
    comboGroups,
  };
}

// ---------------------------------------------------------------------------
// Snapshots and diffs for the audit trail.
// ---------------------------------------------------------------------------

function taxRateSnapshot(row: TaxRateRow): Record<string, unknown> {
  return {
    name: row.name,
    rateBp: row.rateBp,
    isDefault: row.isDefault,
    archivedAt: isoOf(row.archivedAt),
  };
}

function stationSnapshot(row: StationRow): Record<string, unknown> {
  return {
    name: row.name,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
  };
}

function categorySnapshot(row: CategoryRow): Record<string, unknown> {
  return {
    name: row.name,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
  };
}

function itemSnapshot(
  row: ItemRow,
  links?: ItemModifierGroupLinkRow[],
): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {
    name: row.name,
    categoryId: row.categoryId,
    type: row.type,
    price: row.price,
    taxRateId: row.taxRateId,
    stationId: row.stationId,
    prepSeconds: row.prepSeconds,
    sortOrder: row.sortOrder,
    isAvailable: row.isAvailable,
    description: row.description ?? null,
    imageUrl: row.imageUrl,
    archivedAt: isoOf(row.archivedAt),
  };
  if (links !== undefined) {
    snapshot.modifierGroups = linksSnapshot(links);
  }
  return snapshot;
}

export function toModifierOptionDto(row: ModifierOptionRow): ModifierOptionDto {
  return {
    id: row.id,
    modifierGroupId: row.modifierGroupId,
    name: row.name,
    priceDelta: row.priceDelta,
    stationId: row.stationId,
    isAvailable: row.isAvailable,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toModifierGroupDto(
  row: ModifierGroupRow,
  options: ModifierOptionRow[],
): ModifierGroupDto {
  return {
    id: row.id,
    name: row.name,
    minSelections: row.minSelections,
    maxSelections: row.maxSelections,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    options: options.map(toModifierOptionDto),
  };
}

export function toComboGroupDto(
  row: ComboGroupRow,
  choices: ComboComponentRow[],
): ComboGroupDto {
  return {
    id: row.id,
    comboItemId: row.comboItemId,
    name: row.name,
    minSelections: row.minSelections,
    maxSelections: row.maxSelections,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: choices.map((choice) => toComboComponentDto(choice)),
  };
}

export function toComboComponentDto(
  choice: ComboComponentRow,
): ComboComponentDto {
  return {
    itemId: choice.itemId,
    priceDelta: choice.priceDelta,
    isDefault: choice.isDefault,
    sortOrder: choice.sortOrder,
    item: {
      id: choice.item.id,
      name: choice.item.name,
      price: choice.item.price,
      isAvailable: choice.item.isAvailable,
      archivedAt: isoOf(choice.item.archivedAt),
    },
  };
}

/** The attachments of one item out of a whole-list fetch, in screen order. */
function linksOfItem(
  links: ItemModifierGroupLinkRow[],
  itemId: string,
): ItemModifierGroupLinkRow[] {
  return links.filter((link) => link.itemId === itemId);
}

/** What an audit line carries for the links or the choices of one parent. */
const linksSnapshot = (
  links: ItemModifierGroupLinkRow[],
): Record<string, unknown>[] =>
  links.map((link) => ({
    modifierGroupId: link.modifierGroupId,
    sortOrder: link.sortOrder,
  }));

const choicesSnapshot = (
  choices: Array<
    Pick<ComboComponentRow, 'itemId' | 'priceDelta' | 'isDefault' | 'sortOrder'>
  >,
): Record<string, unknown>[] =>
  choices.map((choice) => ({
    itemId: choice.itemId,
    priceDelta: choice.priceDelta,
    isDefault: choice.isDefault,
    sortOrder: choice.sortOrder,
  }));

function modifierGroupSnapshot(
  row: ModifierGroupRow,
  options: ModifierOptionRow[],
): Record<string, unknown> {
  return {
    name: row.name,
    minSelections: row.minSelections,
    maxSelections: row.maxSelections,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    options: options.map((option) => option.id),
  };
}

function modifierOptionSnapshot(
  row: ModifierOptionRow,
): Record<string, unknown> {
  return {
    modifierGroupId: row.modifierGroupId,
    name: row.name,
    priceDelta: row.priceDelta,
    stationId: row.stationId,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
  };
}

function comboGroupSnapshot(
  row: ComboGroupRow,
  choices: Array<
    Pick<ComboComponentRow, 'itemId' | 'priceDelta' | 'isDefault' | 'sortOrder'>
  >,
): Record<string, unknown> {
  return {
    comboItemId: row.comboItemId,
    name: row.name,
    minSelections: row.minSelections,
    maxSelections: row.maxSelections,
    sortOrder: row.sortOrder,
    archivedAt: isoOf(row.archivedAt),
    items: choicesSnapshot(choices),
  };
}

/** Before and after of the fields the request could touch, skip the equal ones. */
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

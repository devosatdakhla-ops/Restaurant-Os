import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  categoryCreateSchema,
  type CategoryDto,
  type CategoryListDto,
  categoryListSchema,
  categorySchema,
  type CategoryUpdateInput,
  categoryUpdateSchema,
  type ComboGroupCreateInput,
  comboGroupCreateSchema,
  type ComboGroupDto,
  type ComboGroupListDto,
  comboGroupListSchema,
  comboGroupSchema,
  type ComboGroupUpdateInput,
  comboGroupUpdateSchema,
  type ItemAvailabilityInput,
  itemAvailabilitySchema,
  type ItemCreateInput,
  itemCreateSchema,
  type ItemDto,
  type ItemListDto,
  itemListSchema,
  itemSchema,
  type ItemUpdateInput,
  itemUpdateSchema,
  type ListCatalogQuery,
  listCatalogQuerySchema,
  type MenuDto,
  menuSchema,
  type ModifierGroupCreateInput,
  modifierGroupCreateSchema,
  type ModifierGroupDto,
  type ModifierGroupListDto,
  modifierGroupListSchema,
  modifierGroupSchema,
  type ModifierGroupUpdateInput,
  modifierGroupUpdateSchema,
  type ModifierOptionCreateInput,
  modifierOptionCreateSchema,
  type ModifierOptionDto,
  type ModifierOptionListDto,
  modifierOptionListSchema,
  modifierOptionSchema,
  type ModifierOptionUpdateInput,
  modifierOptionUpdateSchema,
  type StationCreateInput,
  stationCreateSchema,
  type StationDto,
  type StationListDto,
  stationListSchema,
  stationSchema,
  type StationUpdateInput,
  stationUpdateSchema,
  type TaxRateCreateInput,
  taxRateCreateSchema,
  type TaxRateDto,
  type TaxRateListDto,
  taxRateListSchema,
  taxRateSchema,
  type TaxRateUpdateInput,
  taxRateUpdateSchema,
} from '@ros/shared/schemas/catalog';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { CatalogService } from './catalog.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseId(id: string): string {
  // A malformed id is not a row that exists: it is a request the client got
  // wrong, and the validation code says so before the database is asked.
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(ERROR_CODES.validationFailed, 'The id is not a UUID', {
      details: { id },
    });
  }
  return id;
}

/**
 * The catalog management routes of M1-2 through M1-4, per the route map (plan
 * §5.7): reads to `catalog.read`, writes to `catalog.write`. Every handler
 * parses its body with the shared schema, answers through the response
 * schema, and lets the service scope everything to the caller's tenant and
 * branch. `GET /menu` is the cashier's one-request menu of the same map's
 * menu row.
 */
@Controller()
export class CatalogController {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  // ------------------------------------------------------------------
  // Tax rates
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('tax-rates')
  async listTaxRates(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<TaxRateListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return taxRateListSchema.parse(
      await this.catalog.listTaxRates(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('tax-rates')
  async createTaxRate(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<TaxRateDto> {
    const input: TaxRateCreateInput = parseBody(taxRateCreateSchema, body);
    return taxRateSchema.parse(await this.catalog.createTaxRate(user, input));
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('tax-rates/:id')
  async updateTaxRate(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<TaxRateDto> {
    const id = parseId(rawId);
    const input: TaxRateUpdateInput = parseBody(taxRateUpdateSchema, body);
    return taxRateSchema.parse(
      await this.catalog.updateTaxRate(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Stations
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('stations')
  async listStations(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<StationListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return stationListSchema.parse(
      await this.catalog.listStations(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('stations')
  async createStation(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<StationDto> {
    const input: StationCreateInput = parseBody(stationCreateSchema, body);
    return stationSchema.parse(await this.catalog.createStation(user, input));
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('stations/:id')
  async updateStation(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<StationDto> {
    const id = parseId(rawId);
    const input: StationUpdateInput = parseBody(stationUpdateSchema, body);
    return stationSchema.parse(
      await this.catalog.updateStation(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Categories
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('categories')
  async listCategories(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<CategoryListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return categoryListSchema.parse(
      await this.catalog.listCategories(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('categories')
  async createCategory(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<CategoryDto> {
    const input = parseBody(categoryCreateSchema, body);
    return categorySchema.parse(await this.catalog.createCategory(user, input));
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('categories/:id')
  async updateCategory(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<CategoryDto> {
    const id = parseId(rawId);
    const input: CategoryUpdateInput = parseBody(categoryUpdateSchema, body);
    return categorySchema.parse(
      await this.catalog.updateCategory(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Items
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('items')
  async listItems(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<ItemListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return itemListSchema.parse(await this.catalog.listItems(user, parsed));
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('items')
  async createItem(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<ItemDto> {
    const input: ItemCreateInput = parseBody(itemCreateSchema, body);
    return itemSchema.parse(await this.catalog.createItem(user, input));
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('items/:id')
  async updateItem(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ItemDto> {
    const id = parseId(rawId);
    const input: ItemUpdateInput = parseBody(itemUpdateSchema, body);
    return itemSchema.parse(await this.catalog.updateItem(user, id, input));
  }

  /**
   * The sold-out toggle (M1-6): the floor's own route and key, so a cashier
   * flips an item from the POS while the item PATCH stays the manager's.
   */
  @Can(PermissionPolicy, 'availability.write')
  @Patch('items/:id/availability')
  async setItemAvailability(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ItemDto> {
    const id = parseId(rawId);
    const input: ItemAvailabilityInput = parseBody(
      itemAvailabilitySchema,
      body,
    );
    return itemSchema.parse(
      await this.catalog.setAvailability(user, id, input),
    );
  }

  /** «نفد» لإجابة معدّلٍ واحدة (M2-9): نفس المفتاح، والمخطط نفسه. */
  @Can(PermissionPolicy, 'availability.write')
  @Patch('modifier-options/:id/availability')
  async setModifierOptionAvailability(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ModifierOptionDto> {
    const id = parseId(rawId);
    const input: ItemAvailabilityInput = parseBody(
      itemAvailabilitySchema,
      body,
    );
    return modifierOptionSchema.parse(
      await this.catalog.setOptionAvailability(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Modifier groups and their options (M1-4)
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('modifier-groups')
  async listModifierGroups(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<ModifierGroupListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return modifierGroupListSchema.parse(
      await this.catalog.listModifierGroups(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('modifier-groups')
  async createModifierGroup(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<ModifierGroupDto> {
    const input: ModifierGroupCreateInput = parseBody(
      modifierGroupCreateSchema,
      body,
    );
    return modifierGroupSchema.parse(
      await this.catalog.createModifierGroup(user, input),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('modifier-groups/:id')
  async updateModifierGroup(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ModifierGroupDto> {
    const id = parseId(rawId);
    const input: ModifierGroupUpdateInput = parseBody(
      modifierGroupUpdateSchema,
      body,
    );
    return modifierGroupSchema.parse(
      await this.catalog.updateModifierGroup(user, id, input),
    );
  }

  @Can(PermissionPolicy, 'catalog.read')
  @Get('modifier-options')
  async listModifierOptions(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<ModifierOptionListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return modifierOptionListSchema.parse(
      await this.catalog.listModifierOptions(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('modifier-options')
  async createModifierOption(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<ModifierOptionDto> {
    const input: ModifierOptionCreateInput = parseBody(
      modifierOptionCreateSchema,
      body,
    );
    return modifierOptionSchema.parse(
      await this.catalog.createModifierOption(user, input),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('modifier-options/:id')
  async updateModifierOption(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ModifierOptionDto> {
    const id = parseId(rawId);
    const input: ModifierOptionUpdateInput = parseBody(
      modifierOptionUpdateSchema,
      body,
    );
    return modifierOptionSchema.parse(
      await this.catalog.updateModifierOption(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Combos: the groups of choices of one meal (M1-4)
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'catalog.read')
  @Get('combos')
  async listCombos(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<ComboGroupListDto> {
    const parsed: ListCatalogQuery = parseListQuery(query);
    return comboGroupListSchema.parse(
      await this.catalog.listCombos(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Post('combos')
  async createComboGroup(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<ComboGroupDto> {
    const input: ComboGroupCreateInput = parseBody(
      comboGroupCreateSchema,
      body,
    );
    return comboGroupSchema.parse(
      await this.catalog.createComboGroup(user, input),
    );
  }

  @Can(PermissionPolicy, 'catalog.write')
  @Patch('combos/:id')
  async updateComboGroup(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<ComboGroupDto> {
    const id = parseId(rawId);
    const input: ComboGroupUpdateInput = parseBody(
      comboGroupUpdateSchema,
      body,
    );
    return comboGroupSchema.parse(
      await this.catalog.updateComboGroup(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // The cashier's menu
  // ------------------------------------------------------------------

  /**
   * The one answer the POS opens with: the active categories and the active
   * items under them, bounded in the repository, so the floor's first paint
   * is one request (M1-3).
   */
  @Can(PermissionPolicy, 'catalog.read')
  @Get('menu')
  async getMenu(@CurrentUser() user: AuthUser): Promise<MenuDto> {
    return menuSchema.parse(await this.catalog.getMenu(user));
  }
}

/** The list query, validated the same way a body is: refuse what is unknown. */
function parseListQuery(query: unknown): ListCatalogQuery {
  if (
    query === undefined ||
    query === null ||
    Object.keys(query as object).length === 0
  ) {
    return { includeArchived: false };
  }
  return parseBody(listCatalogQuerySchema, query);
}

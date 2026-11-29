import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import {
  createInventoryMaterialSchema,
  createInventoryUnitSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  inventoryMovementSchema,
  receiveInventorySchema,
  setInventoryRecipeSchema,
} from '@ros/shared/schemas/inventory';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { InventoryService } from './inventory.service.js';

@Controller()
export class InventoryController {
  constructor(
    @Inject(InventoryService) private readonly inventory: InventoryService,
  ) {}

  @Can(PermissionPolicy, 'inventory.read')
  @Get('inventory/units')
  units(@CurrentUser() user: AuthUser) {
    return this.inventory.listUnits(user);
  }

  @Can(PermissionPolicy, 'inventory.write')
  @Post('inventory/units')
  createUnit(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.createUnit(
      user,
      parseBody(createInventoryUnitSchema, body),
    );
  }

  @Can(PermissionPolicy, 'inventory.read')
  @Get('inventory/materials')
  materials(@CurrentUser() user: AuthUser) {
    return this.inventory.listMaterials(user);
  }

  @Can(PermissionPolicy, 'inventory.write')
  @Post('inventory/materials')
  createMaterial(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.createMaterial(
      user,
      parseBody(createInventoryMaterialSchema, body),
    );
  }

  @Can(PermissionPolicy, 'inventory.write')
  @Post('inventory/receive')
  receive(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.receive(
      user,
      parseBody(receiveInventorySchema, body),
    );
  }

  @Can(PermissionPolicy, 'inventory.write')
  @Post('inventory/move')
  move(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.issue(user, parseBody(inventoryMovementSchema, body));
  }

  @Can(PermissionPolicy, 'inventory.write')
  @Post('inventory/recipes')
  recipe(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.setRecipe(
      user,
      parseBody(setInventoryRecipeSchema, body),
    );
  }

  @Can(PermissionPolicy, 'purchases.write')
  @Post('inventory/suppliers')
  supplier(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.createSupplier(
      user,
      parseBody(createSupplierSchema, body),
    );
  }

  @Can(PermissionPolicy, 'purchases.write')
  @Post('inventory/purchase-orders')
  createPurchaseOrder(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.inventory.createPurchaseOrder(
      user,
      parseBody(createPurchaseOrderSchema, body),
    );
  }

  @Can(PermissionPolicy, 'purchases.approve')
  @Post('inventory/purchase-orders/:id/receive')
  receivePurchaseOrder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.inventory.receivePurchaseOrder(user, id);
  }

  @Can(PermissionPolicy, 'inventory.read')
  @Get('inventory/items/:id/cost')
  recipeCost(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.inventory.recipeCost(user, id);
  }
}

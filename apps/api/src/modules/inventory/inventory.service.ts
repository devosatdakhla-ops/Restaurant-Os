import { Inject, Injectable } from '@nestjs/common';
import {
  inventoryBalances,
  inventoryMaterials,
  inventoryMovements,
  inventoryPurchaseLines,
  inventoryPurchaseOrders,
  inventoryRecipes,
  inventorySuppliers,
  inventoryUnits,
  nodeSettings,
} from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { and, eq, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';

@Injectable()
export class InventoryService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  private async scope(
    user: AuthUser,
  ): Promise<{ tenantId: string; branchId: string }> {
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
    if (node?.tenantId == null || node.branchId == null) {
      throw new AppError(
        ERROR_CODES.routeNotFound,
        'Inventory branch is not configured',
      );
    }
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  async listUnits(user: AuthUser) {
    const scope = await this.scope(user);
    return this.db.db
      .select()
      .from(inventoryUnits)
      .where(
        and(
          eq(inventoryUnits.tenantId, scope.tenantId),
          eq(inventoryUnits.branchId, scope.branchId),
        ),
      );
  }

  async createUnit(
    user: AuthUser,
    input: {
      code: string;
      name: { ar: string; fr?: string };
      baseFactor: number;
    },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(inventoryUnits).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      code: input.code,
      name: input.name,
      baseFactor: String(input.baseFactor),
    });
    return {
      id,
      code: input.code,
      name: input.name,
      baseFactor: input.baseFactor,
    };
  }

  async listMaterials(user: AuthUser) {
    const scope = await this.scope(user);
    const rows = await this.db.db
      .select({
        id: inventoryMaterials.id,
        name: inventoryMaterials.name,
        sku: inventoryMaterials.sku,
        unitId: inventoryMaterials.unitId,
        reorderLevel: inventoryMaterials.reorderLevel,
        quantity: inventoryBalances.quantity,
        averageCostMinor: inventoryBalances.averageCostMinor,
      })
      .from(inventoryMaterials)
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.materialId, inventoryMaterials.id),
          eq(inventoryBalances.branchId, scope.branchId),
        ),
      )
      .where(
        and(
          eq(inventoryMaterials.tenantId, scope.tenantId),
          eq(inventoryMaterials.branchId, scope.branchId),
          isNull(inventoryMaterials.archivedAt),
        ),
      );
    return rows.map((row) => ({
      ...row,
      reorderLevel: Number(row.reorderLevel),
      quantity: Number(row.quantity ?? '0'),
      averageCostMinor: row.averageCostMinor ?? 0,
    }));
  }

  async createMaterial(
    user: AuthUser,
    input: {
      name: { ar: string; fr?: string };
      sku?: string;
      unitId: string;
      reorderLevel: number;
    },
  ) {
    const scope = await this.scope(user);
    const [unit] = await this.db.db
      .select({ id: inventoryUnits.id })
      .from(inventoryUnits)
      .where(
        and(
          eq(inventoryUnits.id, input.unitId),
          eq(inventoryUnits.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (unit === undefined)
      throw new AppError(ERROR_CODES.routeNotFound, 'Inventory unit not found');
    const id = uuidv7();
    await this.db.db.transaction(async (tx) => {
      await tx.insert(inventoryMaterials).values({
        id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        name: input.name,
        sku: input.sku ?? null,
        unitId: input.unitId,
        reorderLevel: String(input.reorderLevel),
      });
      await tx.insert(inventoryBalances).values({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        materialId: id,
        quantity: '0',
        averageCostMinor: 0,
      });
    });
    return {
      id,
      name: input.name,
      sku: input.sku ?? null,
      unitId: input.unitId,
      reorderLevel: input.reorderLevel,
      quantity: 0,
      averageCostMinor: 0,
    };
  }

  async receive(
    user: AuthUser,
    input: {
      materialId: string;
      quantity: number;
      unitCostMinor: number;
      reason?: string;
    },
  ) {
    return this.move(
      user,
      input.materialId,
      'receive',
      input.quantity,
      input.unitCostMinor,
      input.reason,
    );
  }

  async issue(
    user: AuthUser,
    input: {
      materialId: string;
      kind: 'issue' | 'waste' | 'adjust' | 'count';
      quantity: number;
      reason?: string;
    },
  ) {
    const signed =
      input.kind === 'adjust' || input.kind === 'count'
        ? input.quantity
        : -input.quantity;
    return this.move(
      user,
      input.materialId,
      input.kind,
      signed,
      undefined,
      input.reason,
    );
  }

  private async move(
    user: AuthUser,
    materialId: string,
    kind: 'receive' | 'issue' | 'waste' | 'adjust' | 'count',
    signedQuantity: number,
    unitCostMinor?: number,
    reason?: string,
  ) {
    const scope = await this.scope(user);
    return this.db.db.transaction(async (tx) => {
      const [material] = await tx
        .select({ id: inventoryMaterials.id })
        .from(inventoryMaterials)
        .where(
          and(
            eq(inventoryMaterials.id, materialId),
            eq(inventoryMaterials.branchId, scope.branchId),
          ),
        )
        .limit(1);
      if (material === undefined)
        throw new AppError(
          ERROR_CODES.routeNotFound,
          'Inventory material not found',
        );
      const [balance] = await tx
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.branchId, scope.branchId),
            eq(inventoryBalances.materialId, materialId),
          ),
        )
        .limit(1);
      if (balance === undefined)
        throw new AppError(
          ERROR_CODES.routeNotFound,
          'Inventory balance not found',
        );
      const oldQty = Number(balance.quantity);
      const delta = kind === 'count' ? signedQuantity - oldQty : signedQuantity;
      const newQty = oldQty + delta;
      if (newQty < -0.0000001)
        throw new AppError(
          ERROR_CODES.requestInvalid,
          'Inventory quantity cannot be negative',
        );
      let average = balance.averageCostMinor;
      if (kind === 'receive' && unitCostMinor !== undefined) {
        average =
          oldQty <= 0
            ? unitCostMinor
            : Math.round(
                (oldQty * average + signedQuantity * unitCostMinor) / newQty,
              );
      }
      await tx.insert(inventoryMovements).values({
        id: uuidv7(),
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        materialId,
        kind,
        quantity: String(delta),
        unitCostMinor: kind === 'receive' ? (unitCostMinor ?? null) : null,
        reason: reason ?? null,
        createdBy: user.id,
      });
      await tx
        .update(inventoryBalances)
        .set({
          quantity: String(newQty),
          averageCostMinor: average,
        })
        .where(
          and(
            eq(inventoryBalances.branchId, scope.branchId),
            eq(inventoryBalances.materialId, materialId),
          ),
        );
      return { materialId, quantity: newQty, averageCostMinor: average };
    });
  }

  async setRecipe(
    user: AuthUser,
    input: {
      itemId: string;
      lines: Array<{ materialId: string; quantity: number; unitId: string }>;
    },
  ) {
    const scope = await this.scope(user);
    await this.db.db.transaction(async (tx) => {
      await tx
        .delete(inventoryRecipes)
        .where(
          and(
            eq(inventoryRecipes.branchId, scope.branchId),
            eq(inventoryRecipes.itemId, input.itemId),
          ),
        );
      if (input.lines.length === 0) return;
      await tx.insert(inventoryRecipes).values(
        input.lines.map((line) => ({
          id: uuidv7(),
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          itemId: input.itemId,
          materialId: line.materialId,
          quantity: String(line.quantity),
          unitId: line.unitId,
        })),
      );
    });
    return { itemId: input.itemId, lineCount: input.lines.length };
  }

  async createSupplier(
    user: AuthUser,
    input: { name: string; phone?: string; email?: string },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(inventorySuppliers).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: input.name,
      phone: input.phone ?? null,
      email: input.email ?? null,
    });
    return {
      id,
      name: input.name,
      phone: input.phone ?? null,
      email: input.email ?? null,
    };
  }

  async createPurchaseOrder(
    user: AuthUser,
    input: {
      supplierId: string;
      lines: Array<{
        materialId: string;
        quantity: number;
        unitCostMinor: number;
      }>;
    },
  ) {
    const scope = await this.scope(user);
    const [supplier] = await this.db.db
      .select({ id: inventorySuppliers.id })
      .from(inventorySuppliers)
      .where(
        and(
          eq(inventorySuppliers.id, input.supplierId),
          eq(inventorySuppliers.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (supplier === undefined) {
      throw new AppError(ERROR_CODES.routeNotFound, 'Supplier not found');
    }
    const id = uuidv7();
    await this.db.db.transaction(async (tx) => {
      await tx.insert(inventoryPurchaseOrders).values({
        id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        supplierId: input.supplierId,
        status: 'approved',
        createdBy: user.id,
      });
      await tx.insert(inventoryPurchaseLines).values(
        input.lines.map((line) => ({
          id: uuidv7(),
          purchaseOrderId: id,
          materialId: line.materialId,
          quantity: String(line.quantity),
          unitCostMinor: line.unitCostMinor,
        })),
      );
    });
    return {
      id,
      supplierId: input.supplierId,
      status: 'approved',
      lineCount: input.lines.length,
    };
  }

  async receivePurchaseOrder(user: AuthUser, purchaseOrderId: string) {
    const scope = await this.scope(user);
    const [purchaseOrder] = await this.db.db
      .select()
      .from(inventoryPurchaseOrders)
      .where(
        and(
          eq(inventoryPurchaseOrders.id, purchaseOrderId),
          eq(inventoryPurchaseOrders.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (purchaseOrder === undefined) {
      throw new AppError(ERROR_CODES.routeNotFound, 'Purchase order not found');
    }
    if (purchaseOrder.status === 'received') {
      return { id: purchaseOrder.id, status: 'received' as const };
    }
    if (purchaseOrder.status !== 'approved') {
      throw new AppError(
        ERROR_CODES.requestInvalid,
        'Purchase order is not approved',
      );
    }
    const lines = await this.db.db
      .select()
      .from(inventoryPurchaseLines)
      .where(eq(inventoryPurchaseLines.purchaseOrderId, purchaseOrderId));
    for (const line of lines) {
      await this.receive(user, {
        materialId: line.materialId,
        quantity: Number(line.quantity),
        unitCostMinor: line.unitCostMinor,
        reason: `Purchase order ${purchaseOrderId}`,
      });
    }
    await this.db.db
      .update(inventoryPurchaseOrders)
      .set({ status: 'received' })
      .where(eq(inventoryPurchaseOrders.id, purchaseOrderId));
    return { id: purchaseOrderId, status: 'received' as const };
  }

  async recipeCost(user: AuthUser, itemId: string) {
    const scope = await this.scope(user);
    const lines = await this.db.db
      .select({
        quantity: inventoryRecipes.quantity,
        averageCostMinor: inventoryBalances.averageCostMinor,
      })
      .from(inventoryRecipes)
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.materialId, inventoryRecipes.materialId),
          eq(inventoryBalances.branchId, scope.branchId),
        ),
      )
      .where(
        and(
          eq(inventoryRecipes.itemId, itemId),
          eq(inventoryRecipes.branchId, scope.branchId),
        ),
      );
    const costMinor = lines.reduce(
      (sum, line) =>
        sum + Math.round(Number(line.quantity) * (line.averageCostMinor ?? 0)),
      0,
    );
    return { itemId, costMinor };
  }
}

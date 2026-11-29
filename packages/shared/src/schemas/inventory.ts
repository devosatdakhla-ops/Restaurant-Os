import { z } from 'zod';

export const inventoryNameSchema = z
  .object({
    ar: z.string().trim().min(1).max(120),
    fr: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const quantitySchema = z.number().finite().positive().max(1_000_000);

export const createInventoryUnitSchema = z
  .object({
    code: z.string().trim().min(1).max(20),
    name: inventoryNameSchema,
    baseFactor: z.number().finite().positive().max(1_000_000).default(1),
  })
  .strict();

export const createInventoryMaterialSchema = z
  .object({
    name: inventoryNameSchema,
    sku: z.string().trim().min(1).max(60).optional(),
    unitId: z.string().uuid(),
    reorderLevel: z.number().finite().min(0).max(1_000_000).default(0),
  })
  .strict();

export const inventoryMovementSchema = z
  .object({
    materialId: z.string().uuid(),
    kind: z.enum(['issue', 'waste', 'adjust', 'count']),
    quantity: z.number().finite().positive().max(1_000_000),
    reason: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const receiveInventorySchema = z
  .object({
    materialId: z.string().uuid(),
    quantity: quantitySchema,
    unitCostMinor: z.number().int().min(0),
    reason: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const inventoryRecipeLineSchema = z
  .object({
    materialId: z.string().uuid(),
    quantity: quantitySchema,
    unitId: z.string().uuid(),
  })
  .strict();

export const setInventoryRecipeSchema = z
  .object({
    itemId: z.string().uuid(),
    lines: z.array(inventoryRecipeLineSchema).max(100),
  })
  .strict();

export const createSupplierSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(1).max(40).optional(),
    email: z.string().email().optional(),
  })
  .strict();

export const purchaseOrderLineSchema = z
  .object({
    materialId: z.string().uuid(),
    quantity: quantitySchema,
    unitCostMinor: z.number().int().min(0).max(1_000_000_000),
  })
  .strict();

export const createPurchaseOrderSchema = z
  .object({
    supplierId: z.string().uuid(),
    lines: z.array(purchaseOrderLineSchema).min(1).max(200),
  })
  .strict();

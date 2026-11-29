import { z } from 'zod';

export const floorZoneSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  sort: z.number().int(),
  isActive: z.boolean(),
});

export const floorTableSchema = z.object({
  id: z.string().uuid(),
  zoneId: z.string().uuid(),
  number: z.string().min(1),
  seats: z.number().int().positive(),
  state: z.enum(['available', 'occupied', 'reserved', 'unavailable']),
});

export const floorTableSessionSchema = z.object({
  id: z.string().uuid(),
  tableId: z.string().uuid(),
  waiterId: z.string().uuid(),
  orderId: z.string().uuid().nullable(),
  status: z.enum(['open', 'closed']),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
});

export const createFloorZoneSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sort: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const createFloorTableSchema = z
  .object({
    zoneId: z.string().uuid(),
    number: z.string().trim().min(1).max(20),
    seats: z.number().int().positive().max(100).optional(),
  })
  .strict();

export const openTableSchema = z
  .object({
    tableId: z.string().uuid(),
    orderId: z.string().uuid().optional(),
  })
  .strict();

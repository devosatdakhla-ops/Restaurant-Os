import { z } from 'zod';

export const createCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(1).max(40).optional(),
    email: z.string().email().optional(),
    address: z.string().trim().min(1).max(400).optional(),
  })
  .strict();

export const attendanceSchema = z
  .object({
    employeeId: z.string().uuid(),
    kind: z.enum(['clock_in', 'clock_out', 'break_start', 'break_end']),
  })
  .strict();

export const createDeliverySchema = z
  .object({
    orderId: z.string().uuid(),
    customerId: z.string().uuid().optional(),
    feeMinor: z.number().int().min(0).max(1_000_000),
  })
  .strict();

export const updateDeliverySchema = z
  .object({
    status: z
      .enum(['pending', 'assigned', 'in_transit', 'delivered', 'cancelled'])
      .optional(),
    driverId: z.string().uuid().optional(),
  })
  .strict();

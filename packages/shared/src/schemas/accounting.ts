import { z } from 'zod';

export const createAccountingAccountSchema = z
  .object({
    code: z.string().trim().min(1).max(20),
    name: z.string().trim().min(1).max(120),
    type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
    parentId: z.string().uuid().optional(),
  })
  .strict();

export const createAccountingPeriodSchema = z
  .object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

export const journalLineSchema = z
  .object({
    accountId: z.string().uuid(),
    debitMinor: z.number().int().min(0),
    creditMinor: z.number().int().min(0),
    memo: z.string().trim().max(200).optional(),
  })
  .strict();

export const postJournalSchema = z
  .object({
    sourceType: z.string().trim().min(1).max(60),
    sourceId: z.string().uuid(),
    description: z.string().trim().min(1).max(200),
    lines: z.array(journalLineSchema).min(2).max(100),
  })
  .strict();

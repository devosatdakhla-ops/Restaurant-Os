import { z } from 'zod';

import { bilingualNameSchema, sortOrderSchema } from './catalog.js';

/**
 * The branch settings schemas (M1-5): the branch's legal identity and invoice
 * texts, the ways the customer pays, the printers, the kitchen display
 * screens, and the answer of an upload. Strict like every body in this app —
 * a settings route refuses surprises.
 *
 * All of these routes sit behind `branch.write` (plan §5.7): the manager's
 * back office owns them, and the floor never edits them.
 */

/**
 * The list routes answer active rows by default, and the management screen
 * asks for the archive explicitly with `?includeArchived=true`.
 */
export const listSettingsQuerySchema = z
  .object({
    includeArchived: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
  })
  .strict();

export type ListSettingsQuery = z.infer<typeof listSettingsQuerySchema>;

// ---------------------------------------------------------------------------
// The branch itself
// ---------------------------------------------------------------------------

/** A free text the branch may set or clear: an empty form field means "clear it". */
const clearingText = (max: number) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? null : value,
    z.string().max(max).nullable(),
  );

/**
 * The parts of the invoice number: `{BRANCH}`, `{YYYYMMDD}` and `{SEQ:00000}`
 * are what the numbering fills (M2-4). A template without `{SEQ` cannot carry
 * the invoice's sequence, so the schema refuses it before the database does.
 */
export const invoiceNumberTemplateSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((template) => template.includes('{SEQ'), {
    message: 'The template must contain {SEQ',
  });

/** What PATCH /branches/current accepts: any subset, the rest stays as it is. */
export const branchSettingsUpdateSchema = z
  .object({
    legalName: clearingText(200).optional(),
    ice: clearingText(60).optional(),
    ifNumber: clearingText(60).optional(),
    rcNumber: clearingText(60).optional(),
    cnssNumber: clearingText(60).optional(),
    address: clearingText(400).optional(),
    phone: clearingText(40).optional(),
    invoiceHeader: clearingText(400).optional(),
    invoiceFooter: clearingText(400).optional(),
    /** A manual discount above this share, in basis points, is refused (M2-15). */
    discountMaxBp: z.number().int().min(0).max(10_000).optional(),
    /** Closing a shift whose cash differs by more than this, in minor units, needs approval (M3-2). */
    cashVarianceLimitMinor: z.number().int().min(0).max(99_999_999).optional(),
    invoiceNumberTemplate: invoiceNumberTemplateSchema.optional(),
  })
  .strict();

export type BranchSettingsUpdateInput = z.infer<
  typeof branchSettingsUpdateSchema
>;

/**
 * The branch as GET /branches/current answers it: the identity the branch row
 * carries, and the settings the last write left — or the defaults, when no
 * write has happened yet. Dates tell when the settings were last written.
 */
export const branchSettingsSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  legalName: z.string().nullable(),
  ice: z.string().nullable(),
  ifNumber: z.string().nullable(),
  rcNumber: z.string().nullable(),
  cnssNumber: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  invoiceHeader: z.string().nullable(),
  invoiceFooter: z.string().nullable(),
  discountMaxBp: z.number().int().min(0).max(10_000),
  cashVarianceLimitMinor: z.number().int().min(0),
  invoiceNumberTemplate: invoiceNumberTemplateSchema,
  settingsUpdatedAt: z.string().nullable(),
});

export type BranchSettingsDto = z.infer<typeof branchSettingsSchema>;

// ---------------------------------------------------------------------------
// Tender types — the ways the customer pays
// ---------------------------------------------------------------------------

/**
 * A stable key, such as `cash` or `card`: the X and Z reports (M3) group by
 * it, and the payment screen refers to it, so it never changes once created.
 */
export const tenderKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, 'Use lower-case letters, digits and underscores');

export const tenderTypeCreateSchema = z
  .object({
    key: tenderKeySchema,
    name: bilingualNameSchema,
    kind: z.enum(['cash', 'card', 'other']).default('other'),
    /** A cash tender opens the drawer (M2-12); nothing else does. */
    opensDrawer: z.boolean().default(false),
    /** A card slip leaves a reference the report keeps. */
    requiresReference: z.boolean().default(false),
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type TenderTypeCreateInput = z.infer<typeof tenderTypeCreateSchema>;

export const tenderTypeUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    kind: z.enum(['cash', 'card', 'other']).optional(),
    opensDrawer: z.boolean().optional(),
    requiresReference: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
    /** Deactivate with `true`, reactivate with `false` — never a delete. */
    archived: z.boolean().optional(),
  })
  .strict();

export type TenderTypeUpdateInput = z.infer<typeof tenderTypeUpdateSchema>;

export const tenderTypeSchema = z.object({
  id: z.string().uuid(),
  key: tenderKeySchema,
  name: bilingualNameSchema,
  kind: z.enum(['cash', 'card', 'other']),
  opensDrawer: z.boolean(),
  requiresReference: z.boolean(),
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type TenderTypeDto = z.infer<typeof tenderTypeSchema>;

// ---------------------------------------------------------------------------
// Printers
// ---------------------------------------------------------------------------

/** `host:port` of a network printer: a host without spaces, and a real port. */
export const printerAddressSchema = z
  .string()
  .trim()
  .max(254)
  .regex(
    /^[A-Za-z0-9._-]{1,253}:(6553[0-5]|655[0-2]\d|65[0-4]\d{2}|6[0-4]\d{3}|[1-5]?\d{1,4})$/,
    'Use host:port, with a port from 1 to 65535',
  );

export const printerCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    channel: z.enum(['tcp', 'usb', 'dummy']).default('tcp'),
    /** `host:port` for `tcp`; nothing for `dummy`, and `usb` waits for hardware. */
    address: printerAddressSchema.nullable().optional(),
    purpose: z.enum(['receipt', 'kitchen']).default('receipt'),
    /** A kitchen printer serves one station; null serves them all. */
    stationId: z.string().uuid().nullable().optional(),
    copies: z.number().int().min(1).max(4).default(1),
    /** The printer receipts fall back to; one active default per purpose. */
    isDefault: z.boolean().default(false),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (
      input.channel === 'tcp' &&
      (input.address === undefined || input.address === null)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['address'],
        message: 'A tcp printer needs an address',
      });
    }
  });

export type PrinterCreateInput = z.infer<typeof printerCreateSchema>;

export const printerUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    channel: z.enum(['tcp', 'usb', 'dummy']).optional(),
    address: printerAddressSchema.nullable().optional(),
    purpose: z.enum(['receipt', 'kitchen']).optional(),
    stationId: z.string().uuid().nullable().optional(),
    copies: z.number().int().min(1).max(4).optional(),
    isDefault: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export type PrinterUpdateInput = z.infer<typeof printerUpdateSchema>;

export const printerSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  channel: z.enum(['tcp', 'usb', 'dummy']),
  address: z.string().nullable(),
  purpose: z.enum(['receipt', 'kitchen']),
  stationId: z.string().uuid().nullable(),
  copies: z.number().int().min(1).max(4),
  isDefault: z.boolean(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PrinterDto = z.infer<typeof printerSchema>;

// ---------------------------------------------------------------------------
// Kitchen display screens
// ---------------------------------------------------------------------------

export const kdsScreenCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** The station the screen shows; null shows every station. */
    stationId: z.string().uuid().nullable().optional(),
  })
  .strict();

export type KdsScreenCreateInput = z.infer<typeof kdsScreenCreateSchema>;

export const kdsScreenUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    stationId: z.string().uuid().nullable().optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export type KdsScreenUpdateInput = z.infer<typeof kdsScreenUpdateSchema>;

/** A screen answers with the link the browser opens, beside its fields. */
export const kdsScreenSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  stationId: z.string().uuid().nullable(),
  link: z.string(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type KdsScreenDto = z.infer<typeof kdsScreenSchema>;

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------

/** The ceiling of an upload, in bytes: 2 MB, checked by the server itself. */
export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The widest box a stored image fits in, in pixels. An upload larger than
 * this is scaled down before it becomes a WebP, so a phone photo cannot walk
 * into the catalog as a 2 MB image and come back to every screen that way.
 */
export const UPLOAD_MAX_EDGE = 1024;

export const uploadResponseSchema = z.object({
  fileName: z.string(),
  url: z.string(),
  bytes: z.number().int().min(1),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
});

export type UploadDto = z.infer<typeof uploadResponseSchema>;

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const tenderTypeListSchema = z.array(tenderTypeSchema);
export type TenderTypeListDto = z.infer<typeof tenderTypeListSchema>;

export const printerListSchema = z.array(printerSchema);
export type PrinterListDto = z.infer<typeof printerListSchema>;

export const kdsScreenListSchema = z.array(kdsScreenSchema);
export type KdsScreenListDto = z.infer<typeof kdsScreenListSchema>;

import { z } from 'zod';

import {
  categorySchema,
  comboGroupSchema,
  itemSchema,
  modifierGroupSchema,
  stationSchema,
  taxRateSchema,
} from './catalog.js';
import { orderLineSchema, orderSchema } from './orders.js';
import {
  branchSettingsSchema,
  kdsScreenSchema,
  printerSchema,
  tenderTypeSchema,
} from './settings.js';
import { branchCodeSchema } from './setup.js';
import {
  cashMovementSchema,
  countedByKindSchema,
  shiftReportSchema,
} from './shifts.js';

/**
 * The pairing of a branch with its cloud (M4-2), and the shapes the sync
 * routes answer. Both sides — the cloud that issues, the branch that asks —
 * parse with the same schemas, so the contract cannot drift.
 */

/**
 * The one-time pairing code as the cloud prints it: three groups of four over
 * an alphabet without `0/O/1/I`, so a code read off paper cannot be mistyped
 * into another valid-looking one.
 */
export const pairingCodeSchema = z
  .string()
  .regex(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

export type PairingCode = z.infer<typeof pairingCodeSchema>;

/**
 * A branch of the cloud, as the branches screen lists it. The ids and the
 * names travel; the pairing code never does — it was answered once, at the
 * creation that carried it, and lives afterwards only as a hash.
 */
export const cloudBranchSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  /** True once the branch exchanged a one-time code for a pairing token. */
  paired: z.boolean(),
  pairedAt: z.string().nullable(),
  /** The last contact the branch made; null until the first sync call. */
  lastSeenAt: z.string().nullable(),
  createdAt: z.string(),
});

export type CloudBranch = z.infer<typeof cloudBranchSchema>;

export const cloudBranchListSchema = z.array(cloudBranchSchema);

export type CloudBranchList = z.infer<typeof cloudBranchListSchema>;

/** The cloud creates a branch from a name and its printable code. */
export const cloudBranchCreateRequestSchema = z
  .object({
    name: z.string().min(1).max(120),
    code: branchCodeSchema,
  })
  .strict();

export type CloudBranchCreateRequest = z.infer<
  typeof cloudBranchCreateRequestSchema
>;

/** The one-time code, answered once, with the moment it dies. */
export const pairingCodeIssuedSchema = z.object({
  code: pairingCodeSchema,
  expiresAt: z.string(),
});

export type PairingCodeIssued = z.infer<typeof pairingCodeIssuedSchema>;

export const cloudBranchCreateResponseSchema = cloudBranchSchema.extend({
  pairing: pairingCodeIssuedSchema,
});

export type CloudBranchCreateResponse = z.infer<
  typeof cloudBranchCreateResponseSchema
>;

/**
 * The branch server asks the cloud to marry it: the body carries the code the
 * operator read off the cloud screen. This route is public but not open — the
 * code is the credential, a 12-character secret that works once.
 */
export const pairExchangeRequestSchema = z
  .object({
    code: pairingCodeSchema,
  })
  .strict();

export type PairExchangeRequest = z.infer<typeof pairExchangeRequestSchema>;

/**
 * What a successful exchange answers: who the branch now is on the cloud, and
 * the long-lived token it will present on every sync call. The token is
 * answered once; neither side stores it verbatim — the cloud keeps its hash,
 * the branch keeps the token as its own client-side secret.
 */
export const pairExchangeResponseSchema = z.object({
  tenantId: z.string().uuid(),
  branchId: z.string().uuid(),
  branchName: z.string(),
  branchCode: z.string(),
  token: z.string(),
});

export type PairExchangeResponse = z.infer<typeof pairExchangeResponseSchema>;

/** The branch server pairs itself: the cloud's URL and the code, nothing more. */
export const branchPairRequestSchema = z
  .object({
    cloudUrl: z.string().url(),
    code: pairingCodeSchema,
  })
  .strict();

export type BranchPairRequest = z.infer<typeof branchPairRequestSchema>;

/** How the branch server reports its own link, on screen and to tests. */
export const branchPairingStatusSchema = z.object({
  mode: z.enum(['standalone', 'linked']),
  cloudUrl: z.string().nullable(),
  pairedAt: z.string().nullable(),
  cloudBranchId: z.string().uuid().nullable(),
});

export type BranchPairingStatus = z.infer<typeof branchPairingStatusSchema>;

// ---------------------------------------------------------------------------
// The settings that flow down (M4-3)
// ---------------------------------------------------------------------------

/**
 * The whole settings state of one branch, as the cloud holds it: the branch's
 * identity and invoice settings, the ways the customer pays, the printers and
 * the kitchen screens — the four domains of M1-5, the active rows only. One
 * change of any domain answers with the whole bundle, so the branch applies
 * revisions in order and the last one wins, and re-applying one changes
 * nothing.
 */
export const configBundleSchema = z.object({
  branchSettings: branchSettingsSchema,
  tenderTypes: z.array(tenderTypeSchema),
  printers: z.array(printerSchema),
  kdsDevices: z.array(kdsScreenSchema),
});

export type ConfigBundle = z.infer<typeof configBundleSchema>;

/** One revision of the ledger: the number and the state it carries. */
export const configChangeSchema = z.object({
  revision: z.number().int().min(1),
  bundle: configBundleSchema,
});

export type ConfigChange = z.infer<typeof configChangeSchema>;

/**
 * The answer of the cloud's pull: everything after the revision the branch
 * asked from, oldest first, and the cloud's latest revision — 0 when the
 * ledger holds nothing yet. The branch applies what arrived and saves the
 * latest it reached; an outage mid-apply leaves the saved number where it
 * was, and the next pull resumes from there.
 */
export const configPullResponseSchema = z.object({
  latest: z.number().int().min(0),
  changes: z.array(configChangeSchema),
});

export type ConfigPullResponse = z.infer<typeof configPullResponseSchema>;

/** What the branch's pull answers to its own screen: how far it advanced. */
export const configApplyResponseSchema = z.object({
  applied: z.number().int().min(0),
  configRevision: z.number().int().min(0),
  latest: z.number().int().min(0),
});

export type ConfigApplyResponse = z.infer<typeof configApplyResponseSchema>;

/** The query of the cloud's pull: the revision the branch already holds. */
export const configPullQuerySchema = z
  .object({
    after: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export type ConfigPullQuery = z.infer<typeof configPullQuerySchema>;

// ---------------------------------------------------------------------------
// The operations that flow up (M4-4)
// ---------------------------------------------------------------------------

/**
 * How many events one push carries — the batch the branch sends and the
 * cloud applies in one transaction. The worker walks the outbox batch after
 * batch, so a backlog drains without one request growing unbounded.
 */
export const DATA_BATCH_SIZE = 100;

/** How long the branch keeps what the cloud acknowledged: seven days (plan §5.12). */
export const DATA_RETENTION_DAYS = 7;

/** The entities whose whole state travels up. Each is one aggregate on the cloud. */
export const syncAggregateTypeSchema = z.enum([
  'order',
  'shift',
  'cash_movement',
]);

export type SyncAggregateType = z.infer<typeof syncAggregateTypeSchema>;

/**
 * One event of the branch's outbox. `seq` is the branch's own sequence
 * number — the version of the state this event carries: it never rewinds,
 * so the cloud accepts only what is newer than what it holds. The payload
 * is a full snapshot of the aggregate, per the M4-3 decision: re-applying
 * one event after an outage changes nothing.
 */
export const syncEventSchema = z
  .object({
    seq: z.number().int().min(1),
    aggregateType: syncAggregateTypeSchema,
    aggregateId: z.string().uuid(),
    payload: z.unknown(),
  })
  .strict();

export type SyncEvent = z.infer<typeof syncEventSchema>;

/** The body of `POST /sync/push`: one ordered batch from the branch's outbox. */
export const dataPushRequestSchema = z
  .object({
    events: z.array(syncEventSchema).min(1).max(DATA_BATCH_SIZE),
  })
  .strict();

export type DataPushRequest = z.infer<typeof dataPushRequestSchema>;

/**
 * What the cloud answers: how many events changed its state (duplicates and
 * older versions change nothing), and the sequence the branch may mark as
 * acknowledged — every event of the batch through the highest one sent.
 */
export const dataPushResponseSchema = z
  .object({
    applied: z.number().int().min(0),
    throughSeq: z.number().int().min(0),
  })
  .strict();

export type DataPushResponse = z.infer<typeof dataPushResponseSchema>;

// The payload contracts. The order travels as the branch's own DTO — the
// contract the API answers, per the M4-3 decision («محتوى الحزمة هو عقد
// الـDTO القائم»). The shift and the cash movement travel as their raw
// branch facts: ids, moments and amounts — the cloud aggregates numbers,
// and the display names of the branch's people stay on the branch.
//
// M4-8 widens the order's parcel with the office facts the cloud reports
// aggregate — the line's category, the void's reason and moment, the refund
// rows with their amounts and causes — facts and numbers, still no names:
// the branch's people stay on the branch, so every name column of a cloud
// report reads null and the sales-by-user corner stays empty there.
export const orderEventLineSchema = orderLineSchema.extend({
  /** The category the line's item belongs to, as the branch priced it. */
  categoryId: z.string().uuid().nullable(),
});

export type OrderEventLine = z.infer<typeof orderEventLineSchema>;

export const orderEventRefundSchema = z
  .object({
    id: z.string().uuid(),
    amountMinor: z.number().int(),
    /** The tender kind the money went back on; null when it named no payment. */
    kind: z.enum(['cash', 'card', 'other']).nullable(),
    reason: z.string(),
    createdAt: z.string(),
  })
  .strict();

export type OrderEventRefund = z.infer<typeof orderEventRefundSchema>;

export const orderEventPayloadSchema = orderSchema.extend({
  lines: z.array(orderEventLineSchema),
  /** The branch's own user who owns the sale; the cloud holds no name for it. */
  createdById: z.string().uuid().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  /** The refunds the order carries so far, empty while none happened. */
  refunds: z.array(orderEventRefundSchema),
});

export type OrderEventPayload = z.infer<typeof orderEventPayloadSchema>;

export const shiftEventPayloadSchema = z
  .object({
    id: z.string().uuid(),
    deviceId: z.string().uuid().nullable(),
    openedAt: z.string(),
    openedBy: z.string().uuid().nullable(),
    openingFloatMinor: z.number().int(),
    status: z.enum(['open', 'closed']),
    closedAt: z.string().nullable(),
    closedBy: z.string().uuid().nullable(),
    closeMode: z.enum(['normal', 'forced']).nullable(),
    closeReason: z.string().nullable(),
    countedByKind: countedByKindSchema.nullable(),
    /** The stored Z report once the shift closed; null while it is open. */
    report: shiftReportSchema.nullable(),
  })
  .strict();

export type ShiftEventPayload = z.infer<typeof shiftEventPayloadSchema>;

export const cashMovementEventPayloadSchema = cashMovementSchema.omit({
  approverName: true,
});

export type CashMovementEventPayload = z.infer<
  typeof cashMovementEventPayloadSchema
>;

/**
 * Parses one event's payload through the contract of its aggregate, so a
 * corrupt row fails loudly before it lands — on the branch that builds it
 * and on the cloud that applies it, never as silent data damage.
 */
export function parseSyncEventPayload(
  aggregateType: SyncAggregateType,
  payload: unknown,
): OrderEventPayload | ShiftEventPayload | CashMovementEventPayload {
  switch (aggregateType) {
    case 'order':
      return orderEventPayloadSchema.parse(payload);
    case 'shift':
      return shiftEventPayloadSchema.parse(payload);
    case 'cash_movement':
      return cashMovementEventPayloadSchema.parse(payload);
  }
}

// ---------------------------------------------------------------------------
// The state of the link, both sides (M4-5)
// ---------------------------------------------------------------------------

/**
 * The branch's own sync status, as its pairing screen and the tests read it:
 * the link it holds, the settings revision it applied and when it last
 * pulled, the push's last acknowledged seq and when, how many events still
 * wait, and whether the socket to its cloud is up right now.
 */
export const branchSyncStatusSchema = z
  .object({
    mode: z.enum(['standalone', 'linked']),
    cloudUrl: z.string().nullable(),
    pairedAt: z.string().nullable(),
    configRevision: z.number().int().min(0),
    lastConfigPullAt: z.string().nullable(),
    lastPushAt: z.string().nullable(),
    lastPushThroughSeq: z.number().int().min(0),
    pendingEvents: z.number().int().min(0),
    socketConnected: z.boolean(),
  })
  .strict();

export type BranchSyncStatus = z.infer<typeof branchSyncStatusSchema>;

/**
 * The cloud's view of one branch's link, as the branch's own status call
 * reads it and the branches screen aggregates: the contact moments, how far
 * the branch's operations have reached, and how far its settings ledger does.
 */
export const cloudSyncStatusSchema = z
  .object({
    branchId: z.string().uuid(),
    pairedAt: z.string(),
    lastSeenAt: z.string(),
    lastEventSeq: z.number().int().min(0),
    lastEventAt: z.string().nullable(),
    eventsApplied: z.number().int().min(0),
    configLatest: z.number().int().min(0),
  })
  .strict();

export type CloudSyncStatus = z.infer<typeof cloudSyncStatusSchema>;

/** What the cloud's socket nudge carries: who it is for, and when it fired. */
export const configChangedEventSchema = z
  .object({
    branchId: z.string().uuid(),
    at: z.string(),
  })
  .strict();

export type ConfigChangedEvent = z.infer<typeof configChangedEventSchema>;

// ---------------------------------------------------------------------------
// The menu that crosses the wire at the pairing (M4-6)
// ---------------------------------------------------------------------------

/**
 * A branch's whole catalog, exactly as its own list routes answer it —
 * archived rows included, the questions nested in their groups, the choices
 * nested in their meals. One bundle, whichever direction it travels: the
 * ids it carries are the ids both sides agree on from then on, which is
 * what lets the settings' station references resolve (M4-3).
 */
export const catalogBundleSchema = z
  .object({
    stations: z.array(stationSchema),
    taxRates: z.array(taxRateSchema),
    categories: z.array(categorySchema),
    items: z.array(itemSchema),
    modifierGroups: z.array(modifierGroupSchema),
    comboGroups: z.array(comboGroupSchema),
  })
  .strict();

export type CatalogBundle = z.infer<typeof catalogBundleSchema>;

/** The counts the adoption answers with, per entity. */
export const adoptionCountsSchema = z
  .object({
    stations: z.number().int().min(0),
    taxRates: z.number().int().min(0),
    categories: z.number().int().min(0),
    items: z.number().int().min(0),
    modifierGroups: z.number().int().min(0),
    comboGroups: z.number().int().min(0),
  })
  .strict();

export type AdoptionCounts = z.infer<typeof adoptionCountsSchema>;

/** What the adoption of one direction did, as the owner's screen reads it. */
export const catalogAdoptionResponseSchema = z
  .object({
    mode: z.enum(['upload', 'adopt']),
    counts: adoptionCountsSchema,
  })
  .strict();

export type CatalogAdoptionResponse = z.infer<
  typeof catalogAdoptionResponseSchema
>;

/**
 * The cloud's answer to the branch's read before it decides: its menu, and
 * whether that menu is empty — an empty one is the only case the branch's
 * menu may upload into, and the owner's call is the only thing that runs
 * either path.
 */
export const cloudCatalogSchema = z
  .object({
    empty: z.boolean(),
    bundle: catalogBundleSchema,
  })
  .strict();

export type CloudCatalog = z.infer<typeof cloudCatalogSchema>;

/**
 * Stable keys written to `audit_logs.action`. The list grows module by module,
 * and the audit screen groups by it, so a key is never renamed: new facts get
 * new keys.
 */
export const AUDIT_ACTIONS = {
  /** A sign-in succeeded, by PIN or by password. */
  authSignedIn: 'auth.signed_in',
  /** A sign-in failed, with the kind of failure in the row's `reason`. */
  authSignInFailed: 'auth.sign_in_failed',

  // The catalog (M1-2). One pair per entity kind; the change itself rides in
  // the row's `diff` as `{ before, after }`, and archiving is an update too.
  /** A tax rate was created. */
  catalogTaxRateCreated: 'catalog.tax_rate_created',
  /** A tax rate was changed or archived or restored. */
  catalogTaxRateUpdated: 'catalog.tax_rate_updated',
  /** A kitchen station was created. */
  catalogStationCreated: 'catalog.station_created',
  /** A kitchen station was changed or archived or restored. */
  catalogStationUpdated: 'catalog.station_updated',
  /** A menu category was created. */
  catalogCategoryCreated: 'catalog.category_created',
  /** A menu category was changed or archived or restored. */
  catalogCategoryUpdated: 'catalog.category_updated',
  /** A menu item was created — simple, or a combo shell. */
  catalogItemCreated: 'catalog.item_created',
  /** A menu item was changed or archived or restored, or its groups re-attached. */
  catalogItemUpdated: 'catalog.item_updated',
  /** An item's availability flipped — the sold-out toggle, by the floor or the office. */
  catalogItemAvailabilityChanged: 'catalog.item_availability_changed',
  /** A modifier option's availability flipped — the sold-out toggle for one answer. */
  catalogOptionAvailabilityChanged: 'catalog.option_availability_changed',
  /** A modifier group was created. */
  catalogModifierGroupCreated: 'catalog.modifier_group_created',
  /** A modifier group was changed or archived or restored. */
  catalogModifierGroupUpdated: 'catalog.modifier_group_updated',
  /** A modifier option was created. */
  catalogModifierOptionCreated: 'catalog.modifier_option_created',
  /** A modifier option was changed or archived or restored. */
  catalogModifierOptionUpdated: 'catalog.modifier_option_updated',
  /** A combo group — one part of a meal — was created with its choices. */
  catalogComboGroupCreated: 'catalog.combo_group_created',
  /** A combo group was changed or archived or restored, or its choices replaced. */
  catalogComboGroupUpdated: 'catalog.combo_group_updated',

  // The settings of the branch (M1-5). Archiving is an update here too, and
  // the change rides in the row's `diff` as `{ before, after }`.
  /** The branch's legal identity, invoice texts, limits or numbering changed. */
  settingsBranchUpdated: 'settings.branch_updated',
  /** A tender type — a way the customer pays — was created. */
  settingsTenderTypeCreated: 'settings.tender_type_created',
  /** A tender type was changed, or deactivated or reactivated. */
  settingsTenderTypeUpdated: 'settings.tender_type_updated',
  /** A printer was created. */
  settingsPrinterCreated: 'settings.printer_created',
  /** A printer was changed or archived or restored, or took the default. */
  settingsPrinterUpdated: 'settings.printer_updated',
  /** A kitchen display screen was created. */
  settingsKdsScreenCreated: 'settings.kds_screen_created',
  /** A kitchen display screen was changed or archived or restored. */
  settingsKdsScreenUpdated: 'settings.kds_screen_updated',
  /** An image was uploaded for the branch's catalog. */
  settingsUploadCreated: 'settings.upload_created',

  // The people of the branch (M1-9). The PIN itself never rides the line:
  // the audit says that the PIN changed, never what it became.
  /** A user was created, with the roles they start with. */
  usersUserCreated: 'users.user_created',
  /** A user was changed: the name, the roles, or the active flag. */
  usersUserUpdated: 'users.user_updated',
  /** A user's PIN was replaced. */
  usersPinReset: 'users.pin_reset',

  // The orders (M2-5). The sale itself is its own record — the order row and
  // its lines and payments tell the story — so the trail holds the decision
  // that a receipt cannot carry: the void, with its reason and its approver.
  /** An order was voided, with the reason and the approver's PIN behind it. */
  ordersVoided: 'orders.voided',
  // The refunds (M2-6). Money came back with a reason and an approver, whole
  // or partial, by lines or by amount — the row's diff carries the ledger.
  /** A refund was taken on an order, with its reason and its approver. */
  ordersRefunded: 'orders.refunded',
  /** A receipt was printed again, with its approver (M2-12). */
  ordersReprinted: 'orders.reprinted',
  /** A discount was applied to a sale, with its approver (M2-15). */
  ordersDiscounted: 'orders.discounted',

  // The shifts and the cash drawer (M3-2). The envelope of the till: it opens
  // with a float, closes once with its count, and every hand on the drawer —
  // money in, money out, or the drawer alone — rides its own line.
  /** A shift was opened with its float. */
  shiftsOpened: 'shifts.opened',
  /** A shift was closed with its count, and its Z report stored. */
  shiftsClosed: 'shifts.closed',
  /** A shift was forced shut with a reason and an approver. */
  shiftsForceClosed: 'shifts.force_closed',
  /** Cash moved into or out of the drawer, with a reason and an approver. */
  cashMoved: 'cash.moved',
  /** The drawer was opened with nothing sold, with its approver. */
  drawerOpened: 'drawer.opened',

  // The pairing of a branch with its cloud (M4-2). The secrets never ride
  // the line: the trail says that a code was issued and consumed, never what
  // it was, and the token is not even answered twice.
  /** The cloud created a branch and issued its one-time pairing code. */
  pairingBranchCreated: 'pairing.branch_created',
  /** A branch server exchanged the one-time code for its pairing token. */
  pairingCompleted: 'pairing.completed',
  /** The branch server entered linked mode against its cloud. */
  pairingBranchLinked: 'pairing.branch_linked',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

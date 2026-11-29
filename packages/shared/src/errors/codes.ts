/**
 * Stable, machine-readable error codes.
 *
 * Clients translate them into user-facing messages, and the API maps them to
 * HTTP statuses. Nothing matches on an error message.
 */
export const ERROR_CODES = {
  // Produced from framework HttpException statuses
  requestInvalid: 'request.invalid',
  authUnauthenticated: 'auth.unauthenticated',
  httpForbidden: 'http.forbidden',
  routeNotFound: 'route.not_found',
  methodNotAllowed: 'method.not_allowed',
  requestTimeout: 'request.timeout',
  requestTooLarge: 'request.too_large',
  requestUnsupportedMediaType: 'request.unsupported_media_type',
  rateLimited: 'rate_limited',
  httpError: 'http.error',

  // Raised as AppError
  validationFailed: 'validation.failed',
  internalUnexpected: 'internal.unexpected',

  // Authentication answers. All three failures share one shape on purpose:
  // a client reacts to the code, never to a message that could leak accounts.
  authInvalidCredentials: 'auth.invalid_credentials',
  authAccountLocked: 'auth.account_locked',
  authDeviceLocked: 'auth.device_locked',
  setupRequired: 'setup.required',
  setupCompleted: 'setup.completed',

  // A protected action whose approval failed: the PIN named nobody, named an
  // inactive user, was wrong, or named a user who does not hold the required
  // permission. One code on purpose: it must not say which of the four failed
  // (spec §3.7, plan §5.3).
  approvalDenied: 'approval.denied',

  // The catalog (M1-2). A row looked up by id does not exist in the caller's
  // tenant and branch — the same answer whether it is gone or another
  // tenant's, so ids stay private.
  catalogNotFound: 'catalog.not_found',
  // An active category with the same Arabic name is already on the menu.
  catalogNameTaken: 'catalog.name_taken',
  // Restoring an archived default tax rate while another default is active.
  catalogDefaultExists: 'catalog.default_exists',
  // A write tried to point a row at an archived row — an item into an
  // archived category, say — and the request must pick an active one.
  catalogArchived: 'catalog.archived',
  // The same row linked twice — a modifier group attached to one item twice,
  // or one item twice in a combo group (M1-4).
  catalogAlreadyAttached: 'catalog.already_attached',
  // A combo component must be a simple item: a meal — this one or another —
  // cannot enter the choice tree, which is what keeps a meal from ever
  // containing itself, directly or through another meal (M1-4).
  catalogComboCycle: 'catalog.combo_cycle',
  // A combo group was written onto an item whose type is not combo.
  catalogComboExpected: 'catalog.combo_expected',

  // The settings of the branch (M1-5). Same privacy rule as the catalog: a
  // row looked up by id answers the same whether it is gone or another
  // tenant's.
  settingsNotFound: 'settings.not_found',
  // A tender type created with a key the branch already holds, active or
  // archived: the key is what reports group by, so a second row would count
  // the same money twice.
  settingsTenderKeyTaken: 'settings.tender_key_taken',
  // Restoring a default printer while another printer of the same purpose
  // holds the default.
  settingsDefaultExists: 'settings.default_exists',

  // The users of the branch (M1-9). The e-mail and the PIN digest are unique
  // per tenant, so a second one is refused before the hash is built.
  usersNotFound: 'users.not_found',
  usersEmailTaken: 'users.email_taken',
  usersPinUnavailable: 'users.pin_unavailable',

  // Uploads (M1-5). The two checks the server owns: how big, and of what.
  uploadTooLarge: 'upload.too_large',
  uploadInvalidImage: 'upload.invalid_image',
  uploadNotFound: 'upload.not_found',

  // مجال الطلب (M2-1). انتقال جائزته الحالةُ الحالية لا الطبقةُ التي نادته:
  // الخادم والواجهة تسألان الدالة نفسها فتحصلا على الرفض نفسه.
  orderInvalidTransition: 'order.invalid_transition',
  // طلب لا يصير ready إلا بجهوز كل سطور المطبخ غير الملغاة.
  orderLinesNotReady: 'order.lines_not_ready',
  // استرجاع لا يتجاوز المدفوع.
  orderRefundExceedsPaid: 'order.refund_exceeds_paid',
  // الاسترجاع بعد الدفع فقط.
  orderRefundWithoutPayment: 'order.refund_without_payment',
  // المدفوع لا يتجاوز إجمالي الطلب.
  orderPaymentExceedsTotal: 'order.payment_exceeds_total',

  // التسعير (M2-2). الرفض الذي يقوله المحرك قبل أي حفظ: سلة لا تلائم
  // لقطة الكتالوج.
  orderQuantityInvalid: 'order.quantity_invalid',
  orderItemUnknown: 'order.item_unknown',
  orderItemUnavailable: 'order.item_unavailable',
  orderModifierRequired: 'order.modifier_required',
  orderModifierMaxExceeded: 'order.modifier_max_exceeded',
  orderOptionUnknown: 'order.option_unknown',
  orderComboChoiceInvalid: 'order.combo_choice_invalid',
  orderComboChoiceMissing: 'order.combo_choice_missing',
  orderDiscountInvalid: 'order.discount_invalid',

  // الطلبات (M2-4). طلب سُئل عنه بمعرّفه لا يُجيب إلا من نطاق المستدعي —
  // فالمعرف يبقى خاصاً سواء كان غائباً أو لعُطل أخرى.
  orderNotFound: 'order.not_found',
  // طريقة دفع لا يملكها الفرع.
  orderTenderUnknown: 'order.tender_unknown',
  // طريقة دفع مؤرشفة لا تُدفع بها.
  orderTenderArchived: 'order.tender_archived',
  // الدفعات عند الإنشاء لا تساوي الإجمالي المسعّر: بيعٌ يُدفع كاملاً.
  orderPaymentIncomplete: 'order.payment_incomplete',
  // أجرة التوصيل تسعّر بمعدل الفرع الافتراضي، ولا فرع بلا معدل افتراضي.
  orderDeliveryRateMissing: 'order.delivery_rate_missing',

  // المطبخ (M2-8). الاسترجاع يعيد آخر إسقاط، ولا شيء يُسترجع من لا إسقاط.
  kdsNothingToRecall: 'kds.nothing_to_recall',
  // شاشة مطبخ تسأل عن جهازها (M2-17): غائباً كان أو لفرعٍ آخر، الرفض واحد
  // يخفي المعرّفات كما في بقية القراءات.
  kdsDeviceUnknown: 'kds.device_unknown',

  // الورديات (M3-2). ورديةٌ سُئلت بمعرفها لا تجيب إلا من نطاق المستدعي.
  shiftNotFound: 'shift.not_found',
  // فتحٌ على جهازٍ يحمل ورديةً مفتوحة: الدرجُ واحدٌ لا يُفتح مرتين.
  shiftAlreadyOpen: 'shift.already_open',
  // إجراءُ إغلاقٍ أو حركةٍ على ورديةٍ ليست مفتوحة.
  shiftNotOpen: 'shift.not_open',
  // بيعٌ على فرعٍ يشترط ورديةً مفتوحةً والجهاز بلا وردية.
  shiftRequired: 'shift.required',
  // حركة نقدٍ أو فتح درجٍ على ورديةٍ مغلقة، أو مبلغٌ لا يجوز لحركته.
  cashMovementInvalid: 'cash.movement_invalid',

  // الربط (M4-2). رمز الربط لمرة واحدة هو الاعتماد: المجهول إجابةُ 401 كما
  // كل اعتمادٍ فاشل، والمستعملُ تعارضٌ يُجاب 409، والمنتهي يُجاب 410 — فقد
  // كان حقيقياً يوماً ولن يعود. الفرع المرتبطٌ سلفاً يرفض الربط الثاني،
  // وسحابةٌ لا تُبلغ إجابةٌ عن بعدها في السلك لا عن هذا الطلب.
  pairingCodeInvalid: 'pairing.code_invalid',
  pairingCodeUsed: 'pairing.code_used',
  pairingCodeExpired: 'pairing.code_expired',
  pairingBranchCodeTaken: 'pairing.branch_code_taken',
  pairingAlreadyLinked: 'pairing.already_linked',
  pairingCloudUnreachable: 'pairing.cloud_unreachable',

  // المزامنة (M4-3). فرعٌ بلا رابط يسحب من لا سحابة له: تعارضُ وضعٍ يُجاب
  // 409. والإعدادات في الوضع المرتبط ملكُ السحابة: كتابةُ الفرع تُرفض 403
  // برمزٍ يفصله عن رفض الجواز، واختلافُ الرمز يقول لماذا.
  syncNotLinked: 'sync.not_linked',
  settingsReadOnly: 'settings.read_only',
  // سحابةٌ تطلب إعدادات فرعٍ لم تسمِّه: الجسم أو المسار نقصُه خطأُ طلب.
  branchRequired: 'branch.required',

  // Raised on the client, so a screen can tell why it has nothing to show
  networkUnreachable: 'network.unreachable',
  responseInvalid: 'response.invalid',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

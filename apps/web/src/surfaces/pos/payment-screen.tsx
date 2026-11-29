import { ERROR_CODES } from '@ros/shared/errors';
import type { MenuTenderDto } from '@ros/shared/schemas/catalog';
import type { OrderDto } from '@ros/shared/schemas/orders';
import type { PlaceOrderInput } from '@ros/shared/schemas/orders';
import { Button, Input } from '@ros/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ApiError } from '../../app/api-error.js';
import { describeCheckoutErrorKey } from '../../features/cart/checkout-errors.js';
import {
  newIdempotencyKey,
  usePlaceOrder,
} from '../../features/cart/orders-data.js';
import { formatMinor, type UseCart } from '../../features/cart/use-cart.js';
import { parseDirham } from '../../features/catalog/dirham.js';

/**
 * شاشةُ الدفع (M2-15): إجماليُّ المعاينة هو ما يُدفع، والنقديُّ بأزرار
 * مبالغٍ سريعةٍ وحسابِ الباقي، وأكثرُ من طريقةٍ في الطلب الواحد، والخصم
 * لا يُطبَّق إلا برمزِ موافقةٍ يفحصه الخادمُ داخل معاملة البيع — والرمزُ
 * يسافر مع الطلب فما يعرضه الحقل هو ما يوقع البيع. والخصمُ قرارٌ واحدٌ
 * يُكتب في السلة لحظة كتابته، فالمعاينةُ خلف النافذة تجيب عنه، وسلةٌ
 * مؤجلةٌ رجعت بخصمها تبدأ بحقه بلا إدخالٍ ثانٍ ولا خصمٍ مضاعف.
 * والنقرُ المزدوج لا يرسل الطلب مرتين: زرُّ الإرسال معطَّل أثناء الطيران،
 * والمفتاحُ المعيد يحمي ما فات. وبعد النجاح: رقمُ الفاتورة وحالةُ الطباعة.
 */
export interface PaymentScreenProps {
  cart: UseCart;
  /** طرقُ الدفع النشيطة من جواب المنيو، لا من مسارات الإعدادات (M2-15). */
  tenders: MenuTenderDto[];
  /** حدُّ الخصم بالنقاط الأساس من قرار الفرع في جواب المنيو نفسه. */
  discountMaxBp: number;
  onClose: () => void;
  onCompleted: (order: OrderDto) => void;
}

interface PaymentDraft {
  tenderTypeId: string;
  label: string;
  kind: 'cash' | 'card' | 'other';
  amountText: string;
  tenderedText: string;
  reference: string;
  requiresReference: boolean;
}

export function PaymentScreen({
  cart,
  tenders,
  discountMaxBp,
  onClose,
  onCompleted,
}: PaymentScreenProps) {
  const { t } = useTranslation();
  const place = usePlaceOrder();
  /**
   * مفتاحُ منع التكرار يولد مرةً لكل جلسةِ دفع: إعادةُ المحاولة بعد انقطاعٍ
   * تعيد الطلبَ بالمفتاح ذاته فيجدها الخادم بيعاً واحداً (قرار M2-4).
   */
  const [idempotencyKey] = useState(() => newIdempotencyKey());
  /** حارسٌ متزامن: النقرات المتتالية قبل إعادة الرسم لا تُرسل مرتين. */
  const sentRef = useRef(false);
  const [drafts, setDrafts] = useState<PaymentDraft[]>([]);
  /** الخصمُ نصٌّ واحد حقه ومرجعه: السلةُ تحمله فتروي المعاينةُ ما يُرسل. */
  const [discountPercentText, setDiscountPercentText] = useState(() =>
    percentTextOf(cart.cart.discount),
  );
  /** خصمُ فتح النافذة: إلغاؤُها يعيده، فالإلغاءُ نكثٌ لما كُتب في الحقل. */
  const openingDiscount = useRef(cart.cart.discount);
  const [approvalPin, setApprovalPin] = useState('');
  const [approvalError, setApprovalError] = useState(false);

  const preview = cart.preview;
  const totalMinor = preview?.totalMinor ?? 0;

  const paidMinor = drafts.reduce((sum, draft) => {
    const amount = parseDirham(draft.amountText) ?? 0;
    return sum + amount;
  }, 0);
  const remainingMinor = totalMinor - paidMinor;

  const cashDrafts = drafts.filter((draft) => draft.kind === 'cash');
  const changeMinor = cashDrafts.reduce((sum, draft) => {
    const amount = parseDirham(draft.amountText) ?? 0;
    const tendered = parseDirham(draft.tenderedText) ?? amount;
    return sum + Math.max(0, tendered - amount);
  }, 0);

  /**
   * قرارُ الخصم من نصِّ الحقل: يقبل الحدَّ فيُكتب في السلة، فيعاد التسعير
   * بالمعاينة ويصير الإجماليُّ المعروض هو المرسَل. والنصُّ الرديء أو فوق
   * الحد يرفض قبل أن يلمس السلة.
   */
  const discountBp = discountBpFromText(discountPercentText, discountMaxBp);
  const discountInvalid =
    discountPercentText.trim() !== '' && discountBp === undefined;
  const changeDiscountText = (text: string): void => {
    setDiscountPercentText(text);
    const bp = discountBpFromText(text, discountMaxBp);
    cart.setDiscount(
      bp === undefined ? undefined : { kind: 'percent', percentBp: bp },
    );
  };

  const canSubmit =
    preview !== null &&
    !place.isPending &&
    drafts.length > 0 &&
    remainingMinor === 0 &&
    !discountInvalid &&
    (discountBp === undefined || approvalPin.length >= 4);

  const addTender = (tender: MenuTenderDto): void => {
    setDrafts((state) => [
      ...state,
      {
        tenderTypeId: tender.id,
        label: tender.name.ar,
        kind: tender.kind,
        amountText: '',
        tenderedText: '',
        reference: '',
        requiresReference: tender.requiresReference,
      },
    ]);
  };

  const submit = (): void => {
    // حارسٌ متزامن: النقرات المتتالية قبل إعادة الرسم ترى isPending قديماً —
    // فالرايةُ تُرفع أول مرةٍ وتحجب ما بعدها، والمفتاحُ الثابت يحمي الشبكة.
    if (sentRef.current) {
      return;
    }
    sentRef.current = true;
    if (!canSubmit || preview === null) {
      return;
    }
    const payments: PlaceOrderInput['payments'] = drafts.map((draft) => {
      const amountMinor = parseDirham(draft.amountText) ?? 0;
      const payment: PlaceOrderInput['payments'][number] = {
        tenderTypeId: draft.tenderTypeId,
        amountMinor,
      };
      if (draft.kind === 'cash' && draft.tenderedText.trim() !== '') {
        payment.tenderedMinor = parseDirham(draft.tenderedText) ?? amountMinor;
      }
      if (draft.reference.trim() !== '') {
        payment.reference = draft.reference.trim();
      }
      return payment;
    });
    // الخصمُ يُدمج في الحالة المُرسلة صراحةً: إغلاقُ الدالة يحمل الحالة
    // قبل الرسم، فالمعتمدُ يُبنى هنا لا يُنتظر من إعادة الرسم. وخصمٌ
    // فعّال يحمل رمزَ موافقته — الذي يفحصه الخادم لا الحقلُ وحده.
    const stateToSend: typeof cart.cart = {
      ...cart.cart,
      discount:
        discountBp === undefined
          ? undefined
          : { kind: 'percent', percentBp: discountBp },
    };
    const approval: PlaceOrderInput['approval'] =
      discountBp === undefined ? undefined : { pin: approvalPin };
    place.mutate(
      {
        state: stateToSend,
        payments,
        idempotencyKey,
        ...(approval !== undefined ? { approval } : {}),
      },
      {
        onSuccess: (order) => {
          cart.clear();
          onCompleted(order);
        },
        onError: (error) => {
          // الفشلُ ليس بيعاً: الرايةُ تنزل فيعاد الإرسال بالمفتاحِ نفسه —
          // والخادم يجد البيعَ الأول إن وصل قبل انقطاعٍ (قرار M2-4).
          sentRef.current = false;
          // ورفضُ الموافقة يُعلن عند حقل الخصم لا في سطر الخطأ العام.
          if (
            error instanceof ApiError &&
            error.code === ERROR_CODES.approvalDenied
          ) {
            setApprovalError(true);
          }
        },
      },
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('pos.checkout.title')}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-lg bg-surface p-5">
        <div className="flex items-center justify-between">
          <p className="text-lg font-semibold text-fg">
            {t('pos.checkout.title')}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              // الإلغاءُ يعيد خصمَ فتح النافذة: ما كُتب هنا لم يقرر شيئاً.
              cart.setDiscount(openingDiscount.current);
              onClose();
            }}
          >
            {t('pos.options.cancel')}
          </Button>
        </div>

        <p className="text-2xl font-bold text-fg">{formatMinor(totalMinor)}</p>

        {/* الخصم: نسبةٌ برمز موافقةٍ يسافر مع الطلب، والخادم يفحصه داخل
            معاملة البيع — فلا خصم يمر بلا موافقٍ مسمّى. */}
        <div className="flex flex-col gap-2 rounded border border-border p-3">
          <Input
            label={t('pos.checkout.discountLabel')}
            value={discountPercentText}
            error={
              discountInvalid
                ? t('pos.checkout.discountTooHigh')
                : approvalError && discountBp !== undefined
                  ? t('pos.checkout.approvalDenied')
                  : undefined
            }
            onChange={(event) => {
              setApprovalError(false);
              changeDiscountText(event.target.value);
            }}
          />
          {discountPercentText.trim() !== '' && !discountInvalid ? (
            <Input
              label={t('pos.checkout.approvalPin')}
              type="password"
              inputMode="numeric"
              value={approvalPin}
              onChange={(event) => {
                setApprovalPin(
                  event.target.value.replace(/\D/g, '').slice(0, 8),
                );
                setApprovalError(false);
              }}
            />
          ) : null}
        </div>

        {/* طرقُ الدفع: كل طريقةٍ نشطةٍ زرٌّ يفتح سطرها. */}
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-fg-muted">
            {t('pos.checkout.tenders')}
          </p>
          <div className="flex flex-wrap gap-2">
            {tenders.map((tender) => (
              <button
                key={tender.id}
                type="button"
                onClick={() => addTender(tender)}
                className="rounded border border-border px-3 py-2 text-sm text-fg hover:border-fg-muted"
              >
                {tender.name.ar}
              </button>
            ))}
          </div>
        </div>

        {drafts.map((draft, index) => (
          <div
            key={`${draft.tenderTypeId}-${index}`}
            className="flex flex-col gap-2 rounded border border-border p-3"
          >
            <p className="text-sm font-semibold text-fg">{draft.label}</p>
            <Input
              label={t('pos.checkout.amountLabel')}
              value={draft.amountText}
              onChange={(event) =>
                setDrafts((state) =>
                  state.map((entry, position) =>
                    position === index
                      ? { ...entry, amountText: event.target.value }
                      : entry,
                  ),
                )
              }
            />
            {draft.requiresReference ? (
              <Input
                label={t('pos.checkout.referenceLabel')}
                value={draft.reference}
                onChange={(event) =>
                  setDrafts((state) =>
                    state.map((entry, position) =>
                      position === index
                        ? { ...entry, reference: event.target.value }
                        : entry,
                    ),
                  )
                }
              />
            ) : null}
            {draft.kind === 'cash' ? (
              <Input
                label={t('pos.checkout.tenderedLabel')}
                value={draft.tenderedText}
                onChange={(event) =>
                  setDrafts((state) =>
                    state.map((entry, position) =>
                      position === index
                        ? { ...entry, tenderedText: event.target.value }
                        : entry,
                    ),
                  )
                }
              />
            ) : null}
            <button
              type="button"
              className="text-sm text-danger"
              onClick={() =>
                setDrafts((state) =>
                  state.filter((_, position) => position !== index),
                )
              }
            >
              {t('pos.checkout.removePayment')}
            </button>
          </div>
        ))}

        <div
          className="flex flex-col gap-1 border-t border-border pt-2"
          data-testid="checkout-totals"
        >
          <p className="flex justify-between text-sm text-fg-muted">
            <span>{t('pos.checkout.paidSoFar')}</span>
            <span>{formatMinor(paidMinor)}</span>
          </p>
          <p className="flex justify-between text-sm text-fg-muted">
            <span>{t('pos.checkout.remaining')}</span>
            <span>{formatMinor(remainingMinor)}</span>
          </p>
          {changeMinor > 0 ? (
            <p className="flex justify-between text-base font-semibold text-fg">
              <span>{t('pos.cart.change')}</span>
              <span>{formatMinor(changeMinor)}</span>
            </p>
          ) : null}
        </div>

        {place.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t(describeCheckoutErrorKey(place.error))}
          </p>
        ) : null}

        <Button
          size="lg"
          disabled={!canSubmit}
          loading={place.isPending}
          onClick={submit}
        >
          {t('pos.checkout.pay')}
        </Button>
      </div>
    </div>
  );
}

/** نسبةُ الخصم نقاطَ أساس من نصٍّ عشري، أو undefined إن لم يقبلها الحد. */
function discountBpFromText(
  text: string,
  discountMaxBp: number,
): number | undefined {
  const trimmed = text.trim();
  if (trimmed === '') {
    return undefined;
  }
  const match = /^(\d{1,2})(?:[.,](\d{1,2}))?$/.exec(trimmed);
  if (match === null) {
    return undefined;
  }
  const whole = Number(match[1] ?? 0);
  const fraction = match[2] ?? '';
  const bp = whole * 100 + Number(fraction.padEnd(2, '0') || '0');
  if (bp > discountMaxBp || bp === 0) {
    return undefined;
  }
  return bp;
}

/** نصُّ نسبة الخصم من قرار السلة: 1000 نقطة أساس نصاً «10»، و1250 «12.50». */
function percentTextOf(
  discount: { kind: 'percent'; percentBp: number } | undefined,
): string {
  if (discount?.kind !== 'percent') {
    return '';
  }
  const whole = Math.floor(discount.percentBp / 100);
  const fraction = discount.percentBp % 100;
  return fraction === 0
    ? String(whole)
    : `${whole}.${String(fraction).padEnd(2, '0')}`;
}

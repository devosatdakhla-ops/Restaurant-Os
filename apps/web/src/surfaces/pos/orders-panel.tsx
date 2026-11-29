import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import type { OrderDto } from '@ros/shared/schemas/orders';
import { Button, Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCompleteOrder, useOrders } from '../../features/cart/orders-ops.js';

/**
 * قائمةُ عمليات الكاشير (M2-16): الطلبات النشطة والمؤجلة، والنقر على سطرٍ
 * يفتح أفعالَه — الاستئناف للمؤجل، والإلغاء والاسترجاع وإعادةُ الطباعة
 * للمرسل، كلٌّ بما تشترطه المهمة من سببٍ وموافقة PIN. الأفعالُ تأتي
 * من خصائص اللوحة فتتصل بمخزنِ السلة في الشاشة الأم.
 */
export interface OrdersPanelProps {
  onResume: (order: OrderDto) => void;
  onVoid: (orderId: string, reason: string, pin: string) => Promise<void>;
  onRefund: (
    orderId: string,
    mode: 'full' | 'lines' | 'amount',
    payload: { lineIds?: string[]; amountMinor?: number },
    reason: string,
    pin: string,
  ) => Promise<void>;
  onReprint: (orderId: string, pin: string) => Promise<void>;
  actionErrorKey: string | null;
}

export function OrdersPanel({
  onResume,
  onVoid,
  onRefund,
  onReprint,
  actionErrorKey,
}: OrdersPanelProps) {
  const { t } = useTranslation();
  const orders = useOrders();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rows = orders.data ?? [];
  const active = rows.filter(
    (order) =>
      order.status !== 'parked' &&
      order.status !== 'completed' &&
      order.status !== 'voided',
  );
  const parked = rows.filter((order) => order.status === 'parked');
  const selected = rows.find((order) => order.id === selectedId) ?? null;

  return (
    <section
      aria-label={t('pos.orders.title')}
      className="flex min-h-0 flex-col gap-2"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-fg-muted">
          {t('pos.orders.title')}
        </p>
        <span className="text-xs text-fg-muted">
          {t('pos.orders.counts', {
            active: active.length,
            parked: parked.length,
          })}
        </span>
      </div>
      {orders.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('pos.orders.loadFailed')}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('pos.orders.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((order) => (
            <li key={order.id}>
              <button
                type="button"
                aria-pressed={selectedId === order.id}
                className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-sm ${
                  selectedId === order.id
                    ? 'border-fg bg-fg-muted/20 text-fg'
                    : 'border-border text-fg'
                }`}
                onClick={() =>
                  setSelectedId(selectedId === order.id ? null : order.id)
                }
              >
                <span className="font-semibold">
                  {order.invoiceNumber ?? t('pos.orders.parkedLabel')}
                </span>
                <span className="text-fg-muted">
                  {t(`pos.orders.status.${order.status}`)}
                </span>
                <span>{formatMoney(minor(order.totalMinor), 'fr')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected !== null ? (
        <OrderActions
          order={selected}
          onResume={onResume}
          onVoid={onVoid}
          onRefund={onRefund}
          onReprint={onReprint}
          onDone={() => setSelectedId(null)}
          actionErrorKey={actionErrorKey}
        />
      ) : null}
    </section>
  );
}

/** أفعالُ الطلب المختار، كلٌّ بسببه وموافقته كما تشترط الخريطة. */
function OrderActions({
  order,
  onResume,
  onVoid,
  onRefund,
  onReprint,
  onDone,
  actionErrorKey,
}: {
  order: OrderDto;
  onResume: (order: OrderDto) => void;
  onVoid: (orderId: string, reason: string, pin: string) => Promise<void>;
  onRefund: (
    orderId: string,
    mode: 'full' | 'lines' | 'amount',
    payload: { lineIds?: string[]; amountMinor?: number },
    reason: string,
    pin: string,
  ) => Promise<void>;
  onReprint: (orderId: string, pin: string) => Promise<void>;
  onDone: () => void;
  actionErrorKey: string | null;
}): React.ReactNode {
  const { t } = useTranslation();
  const complete = useCompleteOrder();
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [refundAmountText, setRefundAmountText] = useState('');
  const [mode, setMode] = useState<'full' | 'amount'>('full');
  const [localError, setLocalError] = useState<string | null>(null);

  const guard = (): { reason: string; pin: string } | undefined => {
    if (reason.trim() === '' || pin.length < 4) {
      setLocalError(t('pos.orders.needReasonAndPin'));
      return undefined;
    }
    setLocalError(null);
    return { reason: reason.trim(), pin };
  };

  const errorKey = localError ?? actionErrorKey;

  if (order.status === 'parked') {
    return (
      <div
        className="flex flex-col gap-2 rounded border border-border p-2"
        data-testid="order-actions"
      >
        <Button size="sm" onClick={() => onResume(order)}>
          {t('pos.orders.resume')}
        </Button>
      </div>
    );
  }

  const voidable = order.status !== 'completed' && order.status !== 'voided';
  const refundable = order.paidMinor > order.refundedMinor;
  const deliverable = order.status === 'ready';

  return (
    <div
      className="flex flex-col gap-2 rounded border border-border p-2"
      data-testid="order-actions"
    >
      {deliverable ? (
        <Button
          size="sm"
          onClick={async () => {
            await complete.mutateAsync({ orderId: order.id });
            onDone();
          }}
        >
          {t('pos.orders.complete')}
        </Button>
      ) : null}
      <Input
        label={t('pos.orders.reasonLabel')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Input
        label={t('pos.orders.pinLabel')}
        type="password"
        inputMode="numeric"
        value={pin}
        onChange={(event) =>
          setPin(event.target.value.replace(/\D/g, '').slice(0, 8))
        }
      />
      {errorKey !== null ? (
        <p role="alert" className="text-sm text-danger">
          {t(errorKey)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        {voidable ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const input = guard();
              if (input === undefined) return;
              await onVoid(order.id, input.reason, input.pin);
              onDone();
            }}
          >
            {t('pos.orders.void')}
          </Button>
        ) : null}
        {refundable ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const input = guard();
                if (input === undefined) return;
                await onRefund(order.id, 'full', {}, input.reason, input.pin);
                onDone();
              }}
            >
              {t('pos.orders.refundFull')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMode(mode === 'full' ? 'amount' : 'full')}
            >
              {t('pos.orders.refundByAmount')}
            </Button>
            {mode === 'amount' ? (
              <Input
                label={t('pos.orders.refundAmountLabel')}
                value={refundAmountText}
                onChange={(event) => setRefundAmountText(event.target.value)}
              />
            ) : null}
            {mode === 'amount' && refundAmountText.trim() !== '' ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const input = guard();
                  const amount = parseMinor(refundAmountText);
                  if (
                    input === undefined ||
                    amount === undefined ||
                    amount <= 0
                  )
                    return;
                  await onRefund(
                    order.id,
                    'amount',
                    { amountMinor: amount },
                    input.reason,
                    input.pin,
                  );
                  onDone();
                }}
              >
                {t('pos.orders.refundConfirm')}
              </Button>
            ) : null}
          </>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            const input = guard();
            if (input === undefined) return;
            await onReprint(order.id, input.pin);
            onDone();
          }}
        >
          {t('pos.orders.reprint')}
        </Button>
      </div>
    </div>
  );
}

/** يحوّل الدرهم نصاً إلى سنتيم — باب المال الوحيد في اللوحة. */
function parseMinor(text: string): number | undefined {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (match === null) {
    return undefined;
  }
  return (
    Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0')
  );
}

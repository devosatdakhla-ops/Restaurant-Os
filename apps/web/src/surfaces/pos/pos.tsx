import { type CurrentUser } from '@ros/shared/schemas/auth';
import type { MenuDto, MenuItemDto } from '@ros/shared/schemas/catalog';
import type { OrderDto } from '@ros/shared/schemas/orders';
import { Button, Input } from '@ros/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRealtime } from '../../app/use-realtime.js';
import { useSignOut } from '../../features/auth/session.js';
import type { CartState } from '../../features/cart/cart-store.js';
import { describeCheckoutErrorKey } from '../../features/cart/checkout-errors.js';
import { useMenu } from '../../features/cart/menu-data.js';
import {
  useRefundOrder,
  useReprint,
  useVoidOrder,
} from '../../features/cart/orders-ops.js';
import { formatMinor, useCart } from '../../features/cart/use-cart.js';
import { CATALOG_CACHE_KEY } from '../../features/catalog/catalog-data.js';
import { parseDirham } from '../../features/catalog/dirham.js';
import {
  shiftRulesOf,
  useCurrentShift,
} from '../../features/shifts/shifts-data.js';
import { OptionWindow } from './option-window.js';
import { OrdersPanel } from './orders-panel.js';
import { PaymentScreen } from './payment-screen.js';
import { ShiftDialog } from './shift/shift-dialog.js';

/** سطرٌ مبنيٌّ من النافذة: ما يُدخل أو يُستبدل في السلة. */
interface BuiltLine {
  itemId: string;
  quantity: number;
  modifierOptionIds: string[];
  comboChoices: Array<{ comboGroupId: string; itemId: string }>;
}

export interface PosProps {
  /** The user the session guard verified. */
  user: CurrentUser;
}

/**
 * شاشةُ الكاشير (M2-13): المنيو شبكةٌ بأزرار كبيرة تُصفّى بالبحث، والسلة
 * بجانبها — الكمية والحذف والمجموع — ونوعُ الطلب يقرر ما يظهر تحتها.
 * الأرضية تعمل من جواب `/menu` واحد، والمعاينة بالمحرك المشترك فتطابق
 * ما سيحصّله الخادم.
 *
 * النافد معلَّم ومعطَّل من المنيو، والمحركُ يرفضه ثانيةً إن بلغ السلة —
 * حزامان على نفس الخصر (M2-9).
 */
export function Pos({ user }: PosProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const signOut = useSignOut();
  const menu = useMenu();
  const cart = useCart(menu.data);

  const [search, setSearch] = useState('');
  /** الصنفُ الذي فُتحت نافذتُه، وسطرُه إن كان تعديلاً لا إضافة. */
  const [windowItem, setWindowItem] = useState<MenuItemDto | undefined>(
    undefined,
  );
  const [editingIndex, setEditingIndex] = useState<number | undefined>(
    undefined,
  );
  const [paying, setPaying] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [completed, setCompleted] = useState<OrderDto | undefined>(undefined);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const voidOrder = useVoidOrder();
  const refundOrder = useRefundOrder();
  const reprint = useReprint();
  // ورديةُ الجهاز وقاعدةُ الفرع (M3-6): الشريطُ يقرأها، والدفعُ لا يُفتح
  // على جلسةِ صندوقٍ مشترطٍ بلا وردية — جلسةُ المكتبِ بلا جهازٍ تبيع
  // بلا طابعٍ كما يقرّر الخادم، والخادمُ يرفضه ثانيةً إن ساوره شك.
  const shift = useCurrentShift().data ?? null;
  const shiftRules = shiftRulesOf(menu.data);
  const tillSession = user.deviceId !== null;

  // الأرضيةُ تعيش على الأحداث (M2-7): ما يتغير في المطبخ أو الطلبات يصل
  // غرفةَ الـPOS فتُبطل قوائمها — فالسلةُ ولوحةُ العمليات تروي قصةً واحدة.
  useRealtime({
    onEvent: (event) => {
      if (
        event === 'order.created' ||
        event === 'order.updated' ||
        event === 'order.ready' ||
        event === 'order.voided' ||
        event === 'line.updated' ||
        event === 'print.status'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['orders'] });
      }
      if (event === 'availability.changed' || event === 'config.changed') {
        void queryClient.invalidateQueries({ queryKey: ['menu'] });
        void queryClient.invalidateQueries({ queryKey: CATALOG_CACHE_KEY });
      }
      if (event === 'shift.updated') {
        void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      }
    },
  });

  /**
   * يستأنف سلةً مؤجلة: يحمل سطورَها وقرارَها (نوعُ الطلب، والطاولة، وتفاصيل
   * التوصيل بأجرتها، والخصم) إلى السلة النشطة كما حفظها الخادم — فما رُجع
   * هو ما عُلّق حرفاً بحرف، وأسطرُ الأجرة تُبنى من قرار التوصيل لا من السطر.
   */
  const resumeOrder = (order: OrderDto): void => {
    const deliveryLine = order.lines.find((line) => line.kind === 'delivery');
    const restored: CartState = {
      lines: order.lines
        .filter((line) => line.kind === 'item')
        .map((line) => ({
          itemId: line.itemId ?? '',
          quantity: line.quantity,
          modifierOptionIds: line.options.map((option) => option.optionId),
          comboChoices: line.comboChoices.map((choice) => ({
            comboGroupId: choice.comboGroupId,
            itemId: choice.itemId,
          })),
        })),
      orderType: order.orderType,
      tableNumber: order.tableNumber ?? undefined,
      ...(order.orderType === 'delivery' && deliveryLine !== undefined
        ? {
            delivery: {
              name: order.deliveryName ?? '',
              phone: order.deliveryPhone ?? '',
              address: order.deliveryAddress ?? '',
              feeMinor: deliveryLine.unitPriceMinor,
            },
          }
        : {}),
      ...(order.discount?.kind === 'percent'
        ? {
            discount: {
              kind: 'percent' as const,
              percentBp: order.discount.percentBp,
            },
          }
        : {}),
    };
    cart.setLines(restored.lines);
    if (restored.orderType !== cart.cart.orderType) {
      cart.setOrderType(restored.orderType);
    }
    cart.setTableNumber(restored.tableNumber);
    if (restored.delivery !== undefined) {
      cart.setDelivery(restored.delivery);
    }
    cart.setDiscount(restored.discount);
    setActionErrorKey(null);
  };

  const runAction = async (
    action: () => Promise<void>,
    okKey: string | null,
  ): Promise<void> => {
    try {
      await action();
      setActionErrorKey(okKey);
    } catch (error) {
      setActionErrorKey(describeCheckoutErrorKey(error));
    }
  };

  /** النقرُ على صنفٍ بأسئلةٍ يفتح النافذة، وغيرُه يدخل السلة مباشرة. */
  const addOrOpen = (item: MenuItemDto): void => {
    if (item.modifierGroups.length > 0 || item.comboGroups.length > 0) {
      setWindowItem(item);
      setEditingIndex(undefined);
      return;
    }
    cart.addItem(item.id);
  };

  /** فتحُ محررِ سطرٍ قائمٍ في السلة على صنفه. */
  const openEditor = (itemId: string): void => {
    const index = cart.cart.lines.findIndex((line) => line.itemId === itemId);
    if (index < 0) {
      return;
    }
    const item = menu.data?.items.find((candidate) => candidate.id === itemId);
    if (item === undefined) {
      return;
    }
    setWindowItem(item);
    setEditingIndex(index);
  };

  /** الدفعُ يُفتح بسلةٍ مستحقةٍ، وعلى جلسةِ صندوقٍ بورديةٍ حين يشترطُها الفرع. */
  const canCheckout =
    (cart.preview?.totalMinor ?? 0) > 0 &&
    !(shiftRules.requireOpenShift && tillSession && shift === null);

  return (
    <div className="flex h-dvh flex-col bg-surface-sunken">
      <header
        aria-label={t('pos.statusBar')}
        className="flex items-center justify-between gap-4 border-b border-border bg-surface px-4 py-2"
      >
        <p className="font-semibold text-fg">{t('pos.title')}</p>
        <div className="flex items-center gap-3 text-sm text-fg-muted">
          {/* شريطُ الوردية على صندوقٍ فقط: جلسةُ المكتبِ بلا جهازٍ لا ورديةَ لها. */}
          {tillSession ? (
            <button
              type="button"
              data-testid="shift-status"
              onClick={() => setShiftOpen(true)}
              className={`rounded border px-2 py-1 text-sm ${
                shift === null
                  ? 'border-danger text-danger'
                  : 'border-border text-fg'
              }`}
            >
              {shift === null ? t('shift.statusNone') : t('shift.statusOpen')}
            </button>
          ) : null}
          <span>{user.displayName}</span>
          <Button
            variant="ghost"
            size="sm"
            loading={signOut.isPending}
            onClick={() => signOut.mutate()}
          >
            {t('session.signOut')}
          </Button>
        </div>
      </header>

      {menu.isError ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
          <p className="text-fg-muted">{t('pos.menu.loadFailed')}</p>
          <Button variant="secondary" onClick={() => void menu.refetch()}>
            {t('pos.menu.retry')}
          </Button>
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-[1fr_360px] gap-4 overflow-hidden p-4">
          <MenuGrid
            menu={menu.data}
            search={search}
            onSearch={setSearch}
            onAdd={addOrOpen}
          />
          <CartPanel
            cart={cart}
            onEditLine={openEditor}
            onCheckout={canCheckout ? () => setPaying(true) : undefined}
            checkoutHint={canCheckout ? null : t('shift.checkoutHint')}
          />
          <OrdersPanel
            onResume={resumeOrder}
            actionErrorKey={actionErrorKey}
            onVoid={async (orderId, reason, pin) => {
              await runAction(
                () =>
                  voidOrder
                    .mutateAsync({
                      orderId,
                      input: { reason, approval: { pin } },
                    })
                    .then(() => undefined),
                null,
              );
            }}
            onRefund={async (orderId, refundMode, payload, reason, pin) => {
              await runAction(
                () =>
                  refundOrder
                    .mutateAsync({
                      orderId,
                      input:
                        refundMode === 'full'
                          ? { mode: 'full', reason, approval: { pin } }
                          : {
                              mode: 'amount',
                              amountMinor: payload.amountMinor ?? 0,
                              reason,
                              approval: { pin },
                            },
                    })
                    .then(() => undefined),
                null,
              );
            }}
            onReprint={async (orderId, pin) => {
              await runAction(
                () =>
                  reprint.mutateAsync({ orderId, pin }).then(() => undefined),
                'pos.orders.reprintQueued',
              );
            }}
          />

          {windowItem !== undefined ? (
            <OptionWindow
              item={windowItem}
              editingLine={
                editingIndex === undefined
                  ? undefined
                  : {
                      itemId: windowItem.id,
                      quantity: cart.cart.lines[editingIndex]?.quantity ?? 1,
                      modifierOptionIds:
                        cart.cart.lines[editingIndex]?.modifierOptionIds ?? [],
                      comboChoices:
                        cart.cart.lines[editingIndex]?.comboChoices ?? [],
                    }
              }
              onDone={(built: BuiltLine) => {
                if (editingIndex === undefined) {
                  // إضافةٌ جديدة: السطرُ المبني كاملاً يدخل مرةً واحدة —
                  // خياراتُه ومعه، والدمجُ للسطور البسيطة فقط.
                  cart.addLine(built);
                } else {
                  cart.replaceLine(built.itemId, editingIndex, built);
                }
                setWindowItem(undefined);
                setEditingIndex(undefined);
              }}
              onCancel={() => {
                setWindowItem(undefined);
                setEditingIndex(undefined);
              }}
            />
          ) : null}

          {paying ? (
            <PaymentScreen
              cart={cart}
              // طرقُ الدفع وحدُّ الخصم قرارُ الفرع، ويسافران في جواب المنيو
              // نفسه (M2-15) — فالكاشير لا يملك مسارات الإعدادات.
              tenders={menu.data?.tenders ?? []}
              discountMaxBp={menu.data?.discountMaxBp ?? 1000}
              onClose={() => setPaying(false)}
              onCompleted={(order) => {
                setPaying(false);
                setCompleted(order);
              }}
            />
          ) : null}

          {shiftOpen ? (
            <ShiftDialog menu={menu.data} onClose={() => setShiftOpen(false)} />
          ) : null}

          {completed !== undefined ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('pos.checkout.doneTitle')}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            >
              <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-lg bg-surface p-6 text-center">
                <p className="text-xl font-bold text-fg">
                  {t('pos.checkout.doneTitle')}
                </p>
                <p className="text-3xl font-bold text-fg">
                  {completed.invoiceNumber ?? ''}
                </p>
                <p className="text-sm text-fg-muted">
                  {t('pos.checkout.printStatus', {
                    status:
                      completed.status === 'pending'
                        ? t('pos.checkout.printQueued')
                        : completed.status,
                  })}
                </p>
                <Button onClick={() => setCompleted(undefined)}>
                  {t('pos.checkout.newSale')}
                </Button>
              </div>
            </div>
          ) : null}
        </main>
      )}
    </div>
  );
}

/** شبكةُ المنيو: البحث يُصفّي بالاسم بلسانَيْه، والفئات تبني مجموعاتها. */
function MenuGrid({
  menu,
  search,
  onSearch,
  onAdd,
}: {
  menu: MenuDto | undefined;
  search: string;
  onSearch: (value: string) => void;
  onAdd: (item: MenuItemDto) => void;
}): React.ReactNode {
  const { t } = useTranslation();

  const grouped = useMemo(() => {
    if (menu === undefined) {
      return [];
    }
    const query = search.trim().toLowerCase();
    const matches = (item: MenuItemDto): boolean =>
      query === '' ||
      item.name.ar.toLowerCase().includes(query) ||
      (item.name.fr ?? '').toLowerCase().includes(query);
    return menu.categories.map((category) => ({
      category,
      items: menu.items.filter(
        (item) => item.categoryId === category.id && matches(item),
      ),
    }));
  }, [menu, search]);

  const hasItems = (menu?.items.length ?? 0) > 0;
  const anyMatch = grouped.some((group) => group.items.length > 0);

  return (
    <section
      aria-label={t('pos.menu.title')}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto"
    >
      <Input
        label={t('pos.menu.searchLabel')}
        placeholder={t('pos.menu.searchPlaceholder')}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      {menu === undefined ? null : !hasItems || !anyMatch ? (
        <p className="text-fg-muted">{t('pos.menu.empty')}</p>
      ) : (
        grouped.map((group) =>
          group.items.length === 0 ? null : (
            <fieldset key={group.category.id} className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold text-fg-muted">
                {group.category.name.ar}
              </h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                {group.items.map((item) => (
                  <ItemButton key={item.id} item={item} onAdd={onAdd} />
                ))}
              </div>
            </fieldset>
          ),
        )
      )}
    </section>
  );
}

function ItemButton({
  item,
  onAdd,
}: {
  item: MenuItemDto;
  onAdd: (item: MenuItemDto) => void;
}): React.ReactNode {
  const { t } = useTranslation();
  const name = item.name.ar;
  const price = formatMinor(item.price);
  return (
    <button
      type="button"
      disabled={!item.isAvailable}
      aria-label={t('pos.menu.add', { name })}
      onClick={() => onAdd(item)}
      className={`flex min-h-[88px] flex-col items-start justify-between gap-1 rounded-lg border border-border bg-surface px-3 py-2 text-start transition-colors ${
        item.isAvailable ? 'hover:border-fg-muted' : 'opacity-50'
      }`}
    >
      <span className="font-semibold text-fg">{name}</span>
      {item.name.fr !== undefined ? (
        <span className="text-xs text-fg-muted">{item.name.fr}</span>
      ) : null}
      <span className="flex w-full items-center justify-between text-sm text-fg">
        <span>{price}</span>
        {!item.isAvailable ? (
          <span className="rounded bg-danger px-1 text-xs font-semibold text-fg-inverse">
            {t('pos.menu.soldOut')}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** لوحةُ السلة: الأسطر والمجموع، وتحتها قرارُ الطلب بحقوله. */
function CartPanel({
  cart,
  onEditLine,
  onCheckout,
  checkoutHint,
}: {
  cart: ReturnType<typeof useCart>;
  onEditLine: (itemId: string) => void;
  onCheckout?: () => void;
  /** لما لا يُفتح الدفع: ورديةٌ غائبةٌ على فرعٍ مشترطٍ بها، أو سلةٌ فارغة. */
  checkoutHint?: string | null;
}): React.ReactNode {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t('pos.cart.title')}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface p-3"
    >
      <p className="font-semibold text-fg">{t('pos.cart.title')}</p>
      {cart.preview === null && cart.previewErrorKey === null ? (
        <p className="text-fg-muted">{t('pos.cart.empty')}</p>
      ) : null}
      <CartLines cart={cart} onEditLine={onEditLine} />
      <Totals cart={cart} />
      {onCheckout !== undefined ? (
        <Button size="lg" onClick={onCheckout}>
          {t('pos.checkout.open')}
        </Button>
      ) : null}
      {onCheckout === undefined &&
      checkoutHint !== null &&
      checkoutHint !== undefined ? (
        <p className="text-sm text-danger" role="note">
          {checkoutHint}
        </p>
      ) : null}
      <OrderFields cart={cart} />
    </aside>
  );
}

function CartLines({
  cart,
  onEditLine,
}: {
  cart: ReturnType<typeof useCart>;
  onEditLine: (itemId: string) => void;
}): React.ReactNode {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-2">
      {/* أسطرُ المعاينة للأصناف بترتيب أسطر السلة نفسه: الرقمُ خارطةٌ صحيحة
          بين الاثنين، والعملية على سطرٍ لا على كل أسطر صنفه. */}
      {cart.preview?.lines.map((line, index) => {
        if (line.kind !== 'item') {
          return null;
        }
        const paid = formatMinor(line.netMinor + line.taxMinor);
        return (
          <li
            key={`${line.itemId}-${index}`}
            className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1"
          >
            <button
              type="button"
              className="min-w-0 text-start"
              onClick={() => onEditLine(line.itemId ?? '')}
            >
              <span className="block truncate text-fg">{line.name.ar}</span>
              <span className="text-xs text-fg-muted">× {line.quantity}</span>
            </button>
            <span className="flex items-center gap-1">
              <button
                type="button"
                aria-label={t('pos.cart.decrease', { name: line.name.ar })}
                className="h-7 w-7 rounded border border-border text-fg"
                onClick={() => cart.setQuantityAt(index, line.quantity - 1)}
              >
                −
              </button>
              <span className="w-6 text-center text-fg">{line.quantity}</span>
              <button
                type="button"
                aria-label={t('pos.cart.increase', { name: line.name.ar })}
                className="h-7 w-7 rounded border border-border text-fg"
                onClick={() => cart.setQuantityAt(index, line.quantity + 1)}
              >
                +
              </button>
              <span className="w-20 text-end text-fg">{paid}</span>
              <button
                type="button"
                aria-label={t('pos.cart.remove', { name: line.name.ar })}
                className="h-7 w-7 rounded border border-border text-danger"
                onClick={() => cart.removeLineAt(index)}
              >
                ×
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Totals({
  cart,
}: {
  cart: ReturnType<typeof useCart>;
}): React.ReactNode {
  const { t } = useTranslation();
  if (cart.previewErrorKey !== null) {
    return (
      <p role="alert" className="text-danger">
        {t(cart.previewErrorKey)}
      </p>
    );
  }
  if (cart.preview === null) {
    return null;
  }
  return (
    <div
      data-testid="cart-totals"
      className="flex flex-col gap-1 border-t border-border pt-2"
    >
      <p className="flex justify-between text-sm text-fg-muted">
        <span>{t('pos.cart.net')}</span>
        <span>{formatMinor(cart.preview.netMinor)}</span>
      </p>
      <p className="flex justify-between text-sm text-fg-muted">
        <span>{t('pos.cart.tax')}</span>
        <span>{formatMinor(cart.preview.taxMinor)}</span>
      </p>
      <p className="flex justify-between text-base font-semibold text-fg">
        <span>{t('pos.cart.total')}</span>
        <span>{formatMinor(cart.preview.totalMinor)}</span>
      </p>
    </div>
  );
}

function OrderFields({
  cart,
}: {
  cart: ReturnType<typeof useCart>;
}): React.ReactNode {
  const { t } = useTranslation();
  const types = ['dine_in', 'takeaway', 'delivery'] as const;
  const typeLabels = {
    dine_in: t('pos.order.dineIn'),
    takeaway: t('pos.order.takeaway'),
    delivery: t('pos.order.delivery'),
  } as const;
  return (
    <fieldset className="flex flex-col gap-2 border-t border-border pt-2">
      <legend className="text-sm font-semibold text-fg-muted">
        {t('pos.order.type')}
      </legend>
      <div className="flex gap-1" role="group" aria-label={t('pos.order.type')}>
        {types.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={cart.cart.orderType === type}
            className={`flex-1 rounded border px-2 py-1 text-sm ${
              cart.cart.orderType === type
                ? 'border-fg bg-fg-muted/20 font-semibold text-fg'
                : 'border-border text-fg-muted'
            }`}
            onClick={() => cart.setOrderType(type)}
          >
            {typeLabels[type]}
          </button>
        ))}
      </div>
      {cart.cart.orderType === 'dine_in' ? (
        <Input
          label={t('pos.order.tableLabel')}
          value={cart.cart.tableNumber ?? ''}
          onChange={(event) =>
            cart.setTableNumber(event.target.value || undefined)
          }
        />
      ) : null}
      {cart.cart.orderType === 'delivery' ? (
        <>
          <Input
            label={t('pos.order.customerName')}
            value={cart.cart.delivery?.name ?? ''}
            onChange={(event) =>
              cart.setDelivery({
                name: event.target.value,
                phone: cart.cart.delivery?.phone ?? '',
                address: cart.cart.delivery?.address ?? '',
                feeMinor: cart.cart.delivery?.feeMinor ?? 0,
              })
            }
          />
          <Input
            label={t('pos.order.customerPhone')}
            value={cart.cart.delivery?.phone ?? ''}
            onChange={(event) =>
              cart.setDelivery({
                name: cart.cart.delivery?.name ?? '',
                phone: event.target.value,
                address: cart.cart.delivery?.address ?? '',
                feeMinor: cart.cart.delivery?.feeMinor ?? 0,
              })
            }
          />
          <Input
            label={t('pos.order.customerAddress')}
            value={cart.cart.delivery?.address ?? ''}
            onChange={(event) =>
              cart.setDelivery({
                name: cart.cart.delivery?.name ?? '',
                phone: cart.cart.delivery?.phone ?? '',
                address: event.target.value,
                feeMinor: cart.cart.delivery?.feeMinor ?? 0,
              })
            }
          />
          <Input
            label={t('pos.order.feeLabel')}
            value={
              cart.cart.delivery === undefined
                ? ''
                : String(cart.cart.delivery.feeMinor / 100)
            }
            onChange={(event) => {
              const parsed = parseDirham(event.target.value);
              cart.setDelivery({
                name: cart.cart.delivery?.name ?? '',
                phone: cart.cart.delivery?.phone ?? '',
                address: cart.cart.delivery?.address ?? '',
                feeMinor: parsed ?? 0,
              });
            }}
          />
        </>
      ) : null}
      {cart.cart.lines.length > 0 ? (
        <Button variant="secondary" size="sm" onClick={() => cart.clear()}>
          {t('pos.cart.clear')}
        </Button>
      ) : null}
    </fieldset>
  );
}

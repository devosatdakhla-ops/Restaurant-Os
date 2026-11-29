import type { OrderDto } from '@ros/shared/schemas/orders';
import { Button } from '@ros/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { useRealtime } from '../../app/use-realtime.js';
import { useSignOut } from '../../features/auth/session.js';
import { createOrderAlert } from '../../features/kds/alert.js';
import {
  BOARD_CACHE_KEY,
  KDS_CACHE_KEY,
  useBump,
  useKdsQueue,
  useKdsScreen,
  usePatchLine,
  useRecall,
  useStationNames,
} from '../../features/kds/kds-data.js';
import {
  elapsedSeconds,
  formatElapsed,
  timerTier,
} from '../../features/kds/timer.js';

/**
 * شاشةُ المطبخ (M2-17/M2-18): طابورُ محطتها أو كل المحطات، تتحدث لحظياً —
 * الأحداثُ تنبيهٌ والشاشةُ تعيد القراءة، فما فات من إشعارٍ يعود بأول اتصال.
 * بطاقةُ الطلب تحمل الرقم والنوع والزمن بلونه (أخضر حتى 75%، أصفر حتى
 * 100%، أحمر بعده) وأسطرَه بخياراتها، واللمسُ يُطبخ السطر ويجوزه، وزرُّ
 * الطلب يسقطه كله. الملغيُّ يُعلم ثم يُزال، والاسترجاعُ يعيد آخر إسقاط،
 * والتنبيهُ الصوتي يعمل بعد أول لمسةٍ كما تسمح سياساتُ المتصفح.
 */

/** فترةُ بقاءِ إشعارِ الإلغاء على الشاشة قبل أن يخفت. */
const VOID_NOTICE_MS = 6000;
/** نبضةُ الساعة: كل ثانيةٍ تُعيد حساب الأزمنة المنقضية. */
const CLOCK_TICK_MS = 1000;

export function Kds() {
  const { t } = useTranslation();
  const { deviceId } = useParams();
  const queryClient = useQueryClient();
  const signOut = useSignOut();
  const alert = useMemo(() => createOrderAlert(), []);

  const [now, setNow] = useState(() => Date.now());
  const [voidedNotice, setVoidedNotice] = useState<string | null>(null);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // شاشةٌ بلا جهازٍ مسمّى لا تُعرّف نفسها: الجهاز في المسار كما بنى المخطط.
  const screen = useKdsScreen(deviceId ?? '');
  const stationId = screen.data?.stationId ?? null;
  const queue = useKdsQueue(stationId);
  const stations = useStationNames();

  const patchLine = usePatchLine();
  const bump = useBump();
  const recall = useRecall();

  // الاتصالُ وأعادتُه تجلبان الحالة كاملةً؛ وأحداثُ الطلب تُبطل الطابور.
  const refresh = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: KDS_CACHE_KEY });
    void queryClient.invalidateQueries({ queryKey: BOARD_CACHE_KEY });
  }, [queryClient]);

  const realtime = useRealtime({
    stationId,
    onReconnect: refresh,
    onEvent: (event) => {
      if (event === 'order.created') {
        alert.beep();
        refresh();
        return;
      }
      if (event === 'order.voided') {
        setVoidedNotice(t('kds.ticket.voided'));
        refresh();
        return;
      }
      if (
        event === 'order.updated' ||
        event === 'order.ready' ||
        event === 'line.updated' ||
        event === 'availability.changed'
      ) {
        refresh();
      }
    },
  });

  // تسليحُ الصوت بأول لمسةٍ على المستند: ما بعدها يُسمع.
  useEffect(() => {
    const unlock = (): void => alert.arm();
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, [alert]);

  // الساعةُ تُحدث الأزمنة كل ثانية، فاللونُ يتبدل بلا إشعار.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // إشعارُ الإلغاء يخفت بعد فترةٍ قصيرة.
  useEffect(() => {
    if (voidedNotice === null) {
      return;
    }
    const timer = setTimeout(() => setVoidedNotice(null), VOID_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [voidedNotice]);

  const stationNames = useMemo(() => {
    const byId = new Map<string, string>();
    for (const station of stations.data ?? []) {
      byId.set(station.id, station.name.ar);
    }
    return byId;
  }, [stations.data]);

  const run = async (
    action: () => Promise<unknown>,
    okKey: string | null,
  ): Promise<void> => {
    try {
      await action();
      setActionErrorKey(okKey);
    } catch {
      // رجوعُ الحالة آليٌّ: ما لم يُقبل في الخادم لم يُمسّ في الشاشة.
      setActionErrorKey('kds.ticket.actionFailed');
      refresh();
    }
  };

  const toggleFullscreen = async (): Promise<void> => {
    try {
      if (document.fullscreenElement !== null) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      // ملءُ الشاشة قرارُ العتاد: رفضه لا يكسر الشاشة.
    }
  };

  if (deviceId === undefined || screen.isError) {
    return (
      <KdsShell
        connected={realtime.state === 'connected'}
        onSignOut={() => signOut.mutate()}
      >
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
          <p className="text-fg-muted">{t('kds.screen.unknown')}</p>
          <Button variant="secondary" onClick={() => void screen.refetch()}>
            {t('kds.screen.retry')}
          </Button>
        </main>
      </KdsShell>
    );
  }

  const orders = queue.data ?? [];

  return (
    <KdsShell
      title={screen.data?.name ?? undefined}
      subtitle={stationId === null ? t('kds.screen.allStations') : undefined}
      connected={realtime.state === 'connected'}
      notice={voidedNotice}
      errorKey={actionErrorKey}
      onSignOut={() => signOut.mutate()}
      onFullscreen={toggleFullscreen}
      isFullscreen={isFullscreen}
      recall={
        <Button
          variant="secondary"
          size="sm"
          loading={recall.isPending}
          onClick={() => void run(() => recall.mutateAsync(), null)}
        >
          {t('kds.ticket.recall')}
        </Button>
      }
    >
      {queue.isError ? (
        <p role="alert" className="text-fg-muted">
          {t('kds.screen.loadFailed')}
        </p>
      ) : orders.length === 0 ? (
        <p className="text-fg-muted">{t('kds.screen.empty')}</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] content-start gap-3">
          {orders.map((order) => (
            <TicketCard
              key={order.id}
              order={order}
              now={now}
              showStations={stationId === null}
              stationNames={stationNames}
              onPatchLine={(lineId, lineStatus) =>
                void run(
                  () =>
                    patchLine.mutateAsync({
                      orderId: order.id,
                      lineId,
                      lineStatus,
                    }),
                  null,
                )
              }
              onBump={() =>
                void run(
                  () =>
                    bump.mutateAsync({ target: 'order', orderId: order.id }),
                  null,
                )
              }
            />
          ))}
        </div>
      )}
    </KdsShell>
  );
}

/** هيكلُ الشاشة: ترويسةٌ بالحالة وأزرار المطبخ، وجسمٌ بملء الارتفاع. */
function KdsShell({
  title,
  subtitle,
  connected,
  children,
  notice,
  errorKey,
  recall,
  onSignOut,
  onFullscreen,
  isFullscreen,
}: {
  title?: string;
  subtitle?: string;
  connected: boolean;
  children: React.ReactNode;
  notice?: string | null;
  errorKey?: string | null;
  recall?: React.ReactNode;
  onSignOut: () => void;
  onFullscreen?: () => void;
  isFullscreen?: boolean;
}): React.ReactNode {
  const { t } = useTranslation();
  return (
    <div
      className="flex h-dvh flex-col bg-surface-sunken"
      data-testid="kds-root"
    >
      <header
        aria-label={t('kds.title')}
        className="flex items-center justify-between gap-4 border-b border-border bg-surface px-4 py-2"
      >
        <div className="flex min-w-0 items-center gap-3">
          <p className="font-semibold text-fg">{title ?? t('kds.title')}</p>
          {subtitle !== undefined ? (
            <p className="text-sm text-fg-muted">{subtitle}</p>
          ) : null}
          <span
            aria-label={t(
              connected
                ? 'kds.connection.connected'
                : 'kds.connection.disconnected',
            )}
            data-testid="kds-connection"
            className={`h-3 w-3 rounded-full ${connected ? 'bg-success' : 'bg-danger'}`}
          />
          {notice !== undefined && notice !== null ? (
            <p
              role="alert"
              className="truncate text-sm font-semibold text-danger"
            >
              {notice}
            </p>
          ) : null}
          {errorKey !== undefined && errorKey !== null ? (
            <p role="alert" className="truncate text-sm text-danger">
              {t(errorKey)}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {recall}
          {onFullscreen !== undefined ? (
            <Button variant="ghost" size="sm" onClick={onFullscreen}>
              {t(
                isFullscreen === true
                  ? 'kds.fullscreen.exit'
                  : 'kds.fullscreen.enter',
              )}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            {t('session.signOut')}
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto p-4">{children}</main>
    </div>
  );
}

/** ألوانُ المؤقت: أخضر حتى 75%، أصفر حتى 100%، أحمر بعد ذلك. */
const TIER_CLASS: Record<'ok' | 'warn' | 'late', string> = {
  ok: 'text-success',
  warn: 'text-warning',
  late: 'text-danger font-bold',
};

const ORDER_TYPE_KEY = {
  dine_in: 'kds.orderType.dineIn',
  takeaway: 'kds.orderType.takeaway',
  delivery: 'kds.orderType.delivery',
} as const;

/** حالةُ المحطات في عرض الكل: كل سطرٍ على عدّته وحالته. */
function stationChips(order: OrderDto, names: Map<string, string>): string[] {
  const chips = new Map<string, 'pending' | 'cooking' | 'ready'>();
  for (const line of order.lines) {
    // الملغى ليس عملاً على عدّةٍ: المحطة لا تراه في رقائقها.
    const status =
      line.lineStatus === 'pending' ||
      line.lineStatus === 'cooking' ||
      line.lineStatus === 'ready'
        ? line.lineStatus
        : null;
    if (status === null) {
      continue;
    }
    const ids = new Set<string>();
    if (line.stationId !== null) {
      ids.add(line.stationId);
    }
    for (const option of line.options) {
      if (option.stationId !== null) {
        ids.add(option.stationId);
      }
    }
    for (const choice of line.comboChoices) {
      if (choice.stationId !== null) {
        ids.add(choice.stationId);
      }
    }
    for (const id of ids) {
      const previous = chips.get(id) ?? 'pending';
      // محطةٌ فيها سطرٌ انتظر، وأخرى جاهزت: الأدنى حالةً هو ما تُظهره العدّة.
      const rank = { pending: 0, cooking: 1, ready: 2 } as const;
      chips.set(id, rank[status] < rank[previous] ? status : previous);
    }
  }
  return [...chips.entries()].map(
    ([id, status]) =>
      `${names.get(id) ?? id}: ${status === 'ready' ? '✓' : status === 'cooking' ? '…' : '·'}`,
  );
}

/** بطاقةُ الطلب: الرقم والنوع والزمن وأسطرُه، ويدُ المطبخ عليها. */
function TicketCard({
  order,
  now,
  showStations,
  stationNames,
  onPatchLine,
  onBump,
}: {
  order: OrderDto;
  now: number;
  showStations: boolean;
  stationNames: Map<string, string>;
  onPatchLine: (lineId: string, lineStatus: 'cooking' | 'ready') => void;
  onBump: () => void;
}): React.ReactNode {
  const { t } = useTranslation();
  const elapsed = elapsedSeconds(order.sentAt, now);
  const tier = timerTier(elapsed, order.prepSecondsMax);
  const chips = showStations ? stationChips(order, stationNames) : [];

  return (
    <article
      aria-label={t('kds.ticket.aria', {
        number: order.invoiceValue ?? order.invoiceNumber ?? '',
      })}
      data-testid={`kds-ticket-${order.invoiceValue ?? order.id}`}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-3xl font-bold text-fg">
          {order.invoiceValue ?? order.invoiceNumber ?? '—'}
        </p>
        <div className="flex flex-col items-end gap-1">
          <span
            data-testid="kds-elapsed"
            className={`font-mono text-lg ${TIER_CLASS[tier]}`}
          >
            {formatElapsed(elapsed)}
          </span>
          <span className="text-xs text-fg-muted">
            {t(ORDER_TYPE_KEY[order.orderType])}
            {order.tableNumber !== null
              ? ` · ${t('kds.orderType.table', { table: order.tableNumber })}`
              : ''}
          </span>
        </div>
      </div>

      {chips.length > 0 ? (
        <ul
          className="flex flex-wrap gap-1 text-xs text-fg-muted"
          data-testid="kds-stations"
        >
          {chips.map((chip) => (
            <li key={chip} className="rounded border border-border px-1">
              {chip}
            </li>
          ))}
        </ul>
      ) : null}

      <ul className="flex flex-col gap-2">
        {order.lines.map((line) => (
          <li key={line.id} className="rounded border border-border px-2 py-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-fg">
                <span className="font-semibold">× {line.quantity}</span>{' '}
                {line.name.ar}
              </p>
              {line.lineStatus === 'pending' ? (
                <Button
                  size="sm"
                  onClick={() => onPatchLine(line.id, 'cooking')}
                >
                  {t('kds.line.start')}
                </Button>
              ) : line.lineStatus === 'cooking' ? (
                <Button size="sm" onClick={() => onPatchLine(line.id, 'ready')}>
                  {t('kds.line.bump')}
                </Button>
              ) : (
                <span className="text-sm font-semibold text-success">
                  {t('kds.line.ready')}
                </span>
              )}
            </div>
            {line.options.length > 0 ? (
              <ul className="mt-1 flex flex-col gap-0.5 text-sm text-fg-muted">
                {line.options.map((option) => (
                  <li key={option.optionId}>+ {option.name.ar}</li>
                ))}
              </ul>
            ) : null}
            {line.comboChoices.length > 0 ? (
              <ul className="mt-1 flex flex-col gap-0.5 text-sm text-fg-muted">
                {line.comboChoices.map((choice) => (
                  <li key={choice.comboGroupId}>↳ {choice.name.ar}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>

      <Button size="lg" onClick={onBump}>
        {t('kds.ticket.bump')}
      </Button>
    </article>
  );
}

import { Button } from '@ros/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRealtime } from '../../app/use-realtime.js';
import { useSignOut } from '../../features/auth/session.js';
import { BOARD_CACHE_KEY, useBoard } from '../../features/kds/kds-data.js';

/**
 * شاشةُ النداء (M2-19): أرقامُ ما جهز يُنادى به، تتحدث لحظياً — حدثُ الجهوز
 * يُدخل الرقم، وحدثُ التسليم يُخرجه، والانقطاعُ يعود بجلبٍ كامل. سمةٌ
 * داكنةٌ عالية التباين وخطٌّ كبيرٌ يُقرأ من آخر القاعة، وملءُ الشاشة
 * بلمسةٍ واحدة. القيدُ في التحضير عدّةٌ لا أسماء، فالزبون يعرف كم ينتظر.
 */

export function Board() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const signOut = useSignOut();
  const board = useBoard();
  const [isFullscreen, setIsFullscreen] = useState(false);

  const refresh = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: BOARD_CACHE_KEY });
  }, [queryClient]);

  useRealtime({
    // بلا محطةٍ تنضم الشاشة إلى غرفة النداء وغرفة المطبخ العامّة (M2-7).
    onReconnect: refresh,
    onEvent: (event) => {
      if (
        event === 'order.created' ||
        event === 'order.updated' ||
        event === 'order.ready' ||
        event === 'order.voided'
      ) {
        refresh();
      }
    },
  });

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

  const ready = board.data?.ready ?? [];
  const preparingCount = board.data?.preparingCount ?? 0;

  return (
    <div
      className="flex h-dvh flex-col bg-[#0a0a0a] text-[#f5f5f5]"
      data-testid="board-root"
    >
      <header
        aria-label={t('board.title')}
        className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-3"
      >
        <p className="text-2xl font-bold tracking-wide">{t('board.title')}</p>
        <div className="flex items-center gap-4">
          <p data-testid="board-preparing" className="text-xl font-semibold">
            {t('board.preparing', { count: preparingCount })}
          </p>
          <span
            aria-label={t(
              board.isError
                ? 'kds.connection.disconnected'
                : 'kds.connection.connected',
            )}
            data-testid="board-connection"
            className={`h-4 w-4 rounded-full ${board.isError ? 'bg-[#ef4444]' : 'bg-[#22c55e]'}`}
          />
          <Button variant="ghost" size="sm" onClick={toggleFullscreen}>
            {t(isFullscreen ? 'kds.fullscreen.exit' : 'kds.fullscreen.enter')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => signOut.mutate()}>
            {t('session.signOut')}
          </Button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-wrap content-center items-center justify-center gap-6 overflow-y-auto p-8">
        {board.isError ? (
          <p role="alert" className="text-2xl">
            {t('board.loadFailed')}
          </p>
        ) : ready.length === 0 ? (
          <p className="text-3xl opacity-60">{t('board.none')}</p>
        ) : (
          ready.map((entry) => (
            <div
              key={entry.orderId}
              data-testid={`board-number-${entry.invoiceValue ?? entry.orderId}`}
              className="flex min-w-[220px] flex-col items-center gap-2 rounded-2xl border-4 border-[#22c55e] bg-[#052e16] px-8 py-6"
            >
              <span className="text-[96px] font-bold leading-none tabular-nums">
                {entry.invoiceValue ?? '—'}
              </span>
              <span className="text-xl font-semibold tracking-widest text-[#22c55e]">
                {t('board.ready')}
              </span>
            </div>
          ))
        )}
      </main>
    </div>
  );
}

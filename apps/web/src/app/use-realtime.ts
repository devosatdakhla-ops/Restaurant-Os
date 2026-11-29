import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

/**
 * اتصالُ اللحظي (M0-10، M2-17): مأخذٌ واحد لكل شاشة، بالمصافحة التي تحمل
 * الجلسةَ (الكوكي) ومحطةَ الشاشة إن عرفتها — والغرف يضمّها الخادم حسب
 * الصلاحيات. الأحداث تنبيهٌ لا بيانات (القرار A5): المستلِم يعيد القراءة
 * من الـAPI، فما فات من إشعارٍ ما فات من بيانات.
 *
 * الاتصالُ يعود وحده بعد الانقطاع، و`onReconnect` يُلقط كل عودةٍ إلى
 * الحياة — أولُ اتصالٍ ومن بعد كل انقطاع — فتجلب الشاشةُ حالتها كاملةً
 * عند الاتصال وعند أعادته (M2-17). المستمعُ في مرجعٍ يتجدد كل رسم، فلا
 * إعادة اشتراكٍ ولا إشعارٌ يصل قبل من يقصده (درس M2-7 الاختباري).
 */

/** The events the branch pushes (plan §5.8), as the screens receive them. */
export type RealtimeEventName =
  | 'order.created'
  | 'order.updated'
  | 'order.ready'
  | 'order.voided'
  | 'line.updated'
  | 'availability.changed'
  | 'print.status'
  | 'shift.updated'
  | 'config.changed';

/** كل أسماء الأحداث، كما يُسجَّل المستمع عليها مرةً واحدة. */
export const REALTIME_EVENT_NAMES: readonly RealtimeEventName[] = [
  'order.created',
  'order.updated',
  'order.ready',
  'order.voided',
  'line.updated',
  'availability.changed',
  'print.status',
  'shift.updated',
  'config.changed',
];

export interface RealtimeStatus {
  /** حياةُ الاتصال كما تعرضها الشاشة: مبدئي، موصول، مقطوع فيعيد المحاولة. */
  state: 'connecting' | 'connected' | 'disconnected';
}

export interface UseRealtimeOptions {
  /** محطةُ الشاشة في المصافحة؛ بلا محطةٍ تنضم للغرف العامة (M2-7). */
  stationId?: string | null;
  /** كل حدثٍ يبلغ الشاشة، والحمولة كما أرسلها الخادم. */
  onEvent?: (event: RealtimeEventName, payload: unknown) => void;
  /** أولُ اتصالٍ وكل عودةٍ بعد انقطاع: الشاشة تجلب حالتها كاملةً هنا. */
  onReconnect?: () => void;
}

export function useRealtime(options: UseRealtimeOptions = {}): RealtimeStatus {
  const { stationId, onEvent, onReconnect } = options;

  /** المستمعون في مراجعٍ لا تُعيد الاشتراك: وصلٌ واحد عمرَ الشاشة. */
  const eventRef = useRef(onEvent);
  const reconnectRef = useRef(onReconnect);
  // المراجعُ تُحدَّث بعد الرسم لا فيه: قاعدةُ react-hooks/refs.
  useEffect(() => {
    eventRef.current = onEvent;
    reconnectRef.current = onReconnect;
  }, [onEvent, onReconnect]);

  const [state, setState] = useState<RealtimeStatus['state']>('connecting');

  useEffect(() => {
    const socket: Socket = io('/', {
      withCredentials: true,
      // مصافحةُ شاشة المحطة تعلن محطتها فتنضم لغرفتها وحدها (M2-7).
      ...(stationId != null && stationId !== '' ? { auth: { stationId } } : {}),
    });

    const connected = (): void => {
      setState('connected');
      reconnectRef.current?.();
    };
    socket.on('connect', connected);
    socket.on('disconnect', () => setState('disconnected'));
    socket.io.on('reconnect_attempt', () => setState('connecting'));
    socket.on('connect_error', () => setState('disconnected'));

    for (const name of REALTIME_EVENT_NAMES) {
      socket.on(name, (payload: unknown) => eventRef.current?.(name, payload));
    }

    return () => {
      socket.removeAllListeners();
      socket.io.removeAllListeners();
      socket.close();
      setState('connecting');
    };
    // المحطةُ ثابتة عمرَ الشاشة: التغيير يعني شاشةً أخرى، فالتبعيةُ عليها.
  }, [stationId]);

  return { state };
}

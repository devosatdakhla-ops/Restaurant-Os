import { connect as tcpConnect, type Socket } from 'node:net';

import { type PrintTransport } from '../transport.js';

/**
 * قناة TCP على 9100 (§5.11): الطابعات الشبكية تُصغي على هذا المنفذ وتُصغي
 * بصمت — فكلُّ إرسالٍ اتصالٌ قصير يكتب ويُنفض، ومهلةٌ تحدّ كلَّ محاولة،
 * وإعادةُ محاولةٍ بتراجعٍ أُسّي تحرس العطل العابر (طابعةٌ نائمة، شبكةٌ
 * مشغولة) دون أن يعلّق طابورُ الطباعة.
 */

export interface TcpTransportOptions {
  host: string;
  /** 9100 هو ما تُصغي عليه الطابعات، فصمته هو الصحيح. */
  port?: number;
  /** مهلة كل محاولة: الاتصال والكتابة معاً. الافتراضي 5000. */
  timeoutMs?: number;
  /** المحاولات الإضافية بعد الأولى. الافتراضي 2. */
  retries?: number;
  /** أُسُّ التراجع بالمللي ثانية: 500 ثم 1000 ثم 2000… الافتراضي 500. */
  backoffMs?: number;
}

/** مهلة محاولةٍ أُسية بعد فشلها: 500 ثم 1000 ثم 2000، محدودةً بعشرة ثوانٍ. */
export function backoffDelayMs(failedAttempt: number, baseMs: number): number {
  return Math.min(baseMs * 2 ** Math.max(0, failedAttempt), 10_000);
}

export function createTcpTransport(
  options: TcpTransportOptions,
): PrintTransport {
  const host = options.host;
  const port = options.port ?? 9100;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const retries = options.retries ?? 2;
  const baseMs = options.backoffMs ?? 500;

  return {
    kind: 'tcp',
    async send(bytes: Uint8Array): Promise<void> {
      let lastError: unknown = undefined;
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (attempt > 0) {
          // التراجع أُسّي على الفشل: المحاولةُ الأولى فوراً، وما بعدها ينتظر
          // ويتضاعف — فالطابعة النائمة تُستيقظ ولا يُزدحم الطابور.
          await new Promise((resolve) =>
            setTimeout(resolve, backoffDelayMs(attempt - 1, baseMs)),
          );
        }
        try {
          await sendOnce(bytes, host, port, timeoutMs);
          return;
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error(
        `The printer at ${host}:${port} refused the bytes after ${retries + 1} attempts: ${
          lastError instanceof Error ? lastError.message : String(lastError)
        }`,
      );
    },
  };
}

/** اتصالٌ واحد يكتب البايتات كاملة ثم ينصرف بنهايةٍ لطيفة. */
function sendOnce(
  bytes: Uint8Array,
  host: string,
  port: number,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket: Socket = tcpConnect({ host, port });
    let pendingError: Error | undefined;
    let settled = false;
    const settle = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      socket.removeAllListeners();
      if (pendingError === undefined) {
        resolve();
      } else {
        socket.destroy();
        reject(pendingError);
      }
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => {
      pendingError = new Error(`Timed out after ${timeoutMs} ms`);
      socket.destroy();
    });
    socket.once('error', (error: Error) => {
      pendingError = error;
      socket.destroy();
    });
    socket.once('connect', () => {
      socket.write(bytes, (error) => {
        if (error !== null) {
          pendingError = error;
          socket.destroy();
          return;
        }
        // النهاية اللطيفة لا الهدم المباشر: هدمٌ بعد الكتابة مباشرة قد يُرسل
        // RST فيُهدر ما لم يُفرَّغ بعد — فالطابعة تقرأ ما كُتب كله ثم FIN.
        socket.end();
      });
    });
    socket.once('close', () => settle());
  });
}

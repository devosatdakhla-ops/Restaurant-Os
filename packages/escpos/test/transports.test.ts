import { createServer, type Server } from 'node:net';

import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { concatCommands, cut, init } from '../src/encoder.js';
import { createFakeTransport } from '../src/transports/fake.js';
import { backoffDelayMs, createTcpTransport } from '../src/transports/tcp.js';

/**
 * القنوات (M2-10): القناة الوهمية تجمع البايتات كما وصلت، وقناة TCP تصل
 * بمخدمٍ حقيقي على منفذٍ عابر وتعيد المحاولة بتراجعٍ أُسّي على العطل العابر
 * — فالبيانات تصل كاملةً أو يُرفض الإرسال بمعلومية، لا صمتاً.
 */
describe('the print transports', () => {
  it('collects every send in the fake channel, in order and joined', async () => {
    const transport = createFakeTransport();
    await transport.send(init());
    await transport.send(cut());

    expect(transport.sent()).toHaveLength(2);
    expect([...transport.sent()[0]!]).toEqual([0x1b, 0x40]);
    expect([...transport.bytes()]).toEqual([...concatCommands(init(), cut())]);

    transport.reset();
    expect(transport.sent()).toHaveLength(0);
    expect(transport.bytes().length).toBe(0);
  });

  it('delivers the bytes whole to a listening printer, one connection per send', async () => {
    const server = await listeningServer();
    try {
      const transport = createTcpTransport({
        host: '127.0.0.1',
        port: server.port,
        timeoutMs: 2_000,
      });
      const first = concatCommands(init(), cut());
      await transport.send(first);
      await transport.send(cut());

      // كلُّ إرسالٍ اتصالٌ قصير، وكلُّ جسمٍ وصل كاملاً كما كُتب.
      await waitFor(() => server.received.length >= 2);
      expect(server.connections).toHaveLength(2);
      expect(server.received[0]).toEqual([...first]);
      expect(server.received[1]).toEqual([...cut()]);
    } finally {
      await closeServer(server.server);
    }
  });

  it('retries a refused or reset attempt with an exponential backoff, and succeeds', async () => {
    // الطابعة النائمة: أول اتصالٍ يُدمر فوراً، والثاني يستقبل كما هو.
    const server = await listeningServer(undefined, { destroyFirst: true });
    try {
      const transport = createTcpTransport({
        host: '127.0.0.1',
        port: server.port,
        timeoutMs: 2_000,
        retries: 2,
        backoffMs: 20,
      });
      await transport.send(init());
      await waitFor(() => server.received.length > 0);
      expect(server.received[0]).toEqual([...init()]);
      expect(server.connections.length).toBeGreaterThanOrEqual(2);
    } finally {
      await closeServer(server.server);
    }
  });

  it('refuses after the last retry when nothing listens, without hanging', async () => {
    // منفذٌ لا أحد يصغي عليه على المضيف المحلي: رفضٌ فوري، والتراجعان يهدران
    // أقل من ثانية، فالمحاولة تنتهي برسالةٍ لا تعليقاً.
    const transport = createTcpTransport({
      host: '127.0.0.1',
      port: await freePort(),
      timeoutMs: 500,
      retries: 2,
      backoffMs: 20,
    });
    const started = Date.now();
    await expect(transport.send(init())).rejects.toThrow(/after 3 attempts/i);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('backs off exponentially, capped', () => {
    expect(backoffDelayMs(0, 500)).toBe(500);
    expect(backoffDelayMs(1, 500)).toBe(1_000);
    expect(backoffDelayMs(2, 500)).toBe(2_000);
    expect(backoffDelayMs(6, 500)).toBe(10_000);
  });

  afterEach(() => {
    delete process.env.LOG_LEVEL;
  });

  afterAll(() => {
    // No shared state to clean; the servers close themselves per test.
  });
});

interface TestServer {
  server: Server;
  port: number;
  /** كل بايتٍ وصل، بإرساله. */
  received: number[][];
  /** الاتصالات التي فتحها العملاء، بالترتيب. */
  connections: number[];
}

async function listeningServer(
  onFirstBody: ((received: number[]) => void) | undefined,
  options: { destroyFirst?: boolean } = {},
): Promise<TestServer> {
  const state: TestServer = {
    server: undefined as unknown as Server,
    port: 0,
    received: [],
    connections: [],
  };
  const server = createServer((socket) => {
    state.connections.push(state.connections.length + 1);
    // خطأُ الاتصال المقطوع (RST) حالةٌ متوقعة على خوادم الاختبار، فتُهضم.
    socket.on('error', () => {});
    if (options.destroyFirst === true && state.connections.length === 1) {
      // RST حتمي لا إغلاق لطيف: destroy() على مخزنٍ فارغ قد يُغلق بـFIN فيقرأ
      // العميل إرساله سليماً ولا يعيد المحاولة — وresetAndDestroy() يرسل
      // RST دائماً، فيفشل محاولة العميل الأولى كما تفعل الطابعة النائمة.
      socket.resetAndDestroy();
      return;
    }
    let body: number[] = [];
    socket.on('data', (chunk: Buffer) => {
      body = body.concat([...chunk]);
    });
    socket.on('end', () => {
      state.received.push(body);
      onFirstBody?.(body);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  state.port =
    typeof address === 'object' && address !== null ? address.port : 0;
  state.server = server;
  return state;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

async function freePort(): Promise<number> {
  const server = await listeningServer(undefined);
  const port = server.port;
  await closeServer(server.server);
  return port;
}

/** ينتظر شرطاً صغيراً على الحدث اللاآني، فالشبكة تصل بعد قليل. */
async function waitFor(
  condition: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('The condition never arrived');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

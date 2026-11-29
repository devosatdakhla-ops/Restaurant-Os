import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** الاستيرادُ ديناميكياً بعد إعادة ضبط السجل: خزّانُ الوحدة لا يسرَب بين الاختبارات. */
const tillDeviceId = async (): Promise<string> => {
  vi.resetModules();
  const module = await import('./device.js');
  return module.tillDeviceId();
};

/**
 * هويةُ الصندوق (M3-6): معرّفٌ ثابتٌ لكل متصفحٍ يولَّد مرةً واحدة ويُحفظ
 * محلياً — فالجهازُ الذي فتح الورديةَ هو نفسُه الذي يبيع عليها.
 */
describe('the till device identity', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('answers a UUID that persists across calls and reloads', async () => {
    const first = await tillDeviceId();
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    // الاستدعاءُ الثاني بعد إعادةِ ضبط السجل يقرأ التخزينَ المحليَّ نفسه:
    // ما يُولَّد مرةً يعيش عبر الصفحات والجلسات.
    expect(await tillDeviceId()).toBe(first);
  });

  it('keeps the identity already stored instead of minting a new one', async () => {
    const stored = '018f6c9e-0000-7000-8000-0000000000a1';
    window.localStorage.setItem('ros.till.device', stored);
    expect(await tillDeviceId()).toBe(stored);
  });
});

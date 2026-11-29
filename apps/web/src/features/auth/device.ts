/**
 * هويةُ الصندوق (M3-6): الورديةُ على الخادم ملكُ جهازٍ لا مستخدمٍ —
 * جلسةُ الكاشير تحمل جهازها كي تقرأ ورديةَ صندوقها وتفتحها ويحكم
 * `requireOpenShift` بيعَها. المتصفح يولّد المعرّف مرةً واحدة ويحفظه
 * في `localStorage`: نفسُ الجهاز عبر الجلسات، وأجهزةٌ مختلفة لكل صندوق.
 */

const STORAGE_KEY = 'ros.till.device';

let cached: string | null = null;

/** يولّد UUID بصيغة v4 من واجهة التشفير، وبديلٌ يدوي حيث `randomUUID` غائب. */
function newDeviceId(): string {
  const globalCrypto = globalThis.crypto;
  if (typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  const bytes = globalCrypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return (
    `${hex.slice(0, 4).join('')}-` +
    `${hex.slice(4, 6).join('')}-` +
    `${hex.slice(6, 8).join('')}-` +
    `${hex.slice(8, 10).join('')}-` +
    `${hex.slice(10, 16).join('')}`
  );
}

/**
 * معرّفُ صندوق هذا المتصفح: ثابتٌ عبر الصفحات والجلسات، ويُقرأ من التخزين
 * المحلي أولاً — فالجهازُ الذي فتح الورديةَ هو نفسُه الذي يبيع عليها.
 */
export function tillDeviceId(): string {
  if (cached !== null) {
    return cached;
  }
  const existing = window.localStorage.getItem(STORAGE_KEY);
  if (existing !== null) {
    cached = existing;
    return cached;
  }
  const fresh = newDeviceId();
  window.localStorage.setItem(STORAGE_KEY, fresh);
  cached = fresh;
  return fresh;
}

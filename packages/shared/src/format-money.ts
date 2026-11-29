import { type Lang } from './locales.js';
import type { Minor } from './money.js';

const CURRENCY = 'MAD';

/** Region-specific locales: Morocco formats numbers differently from France or other Arab countries. */
const LOCALE_BY_LANG: Record<Lang, string> = { ar: 'ar-MA', fr: 'fr-MA' };

/**
 * Formats an amount for people to read: `formatMoney(minor(123450), 'fr')`.
 * The server uses it on printed receipts and the screens use it for display,
 * so both always show the same text for the same amount.
 */
export function formatMoney(
  amount: Minor,
  lang: Lang,
  currency: string = CURRENCY,
): string {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(
      `Money must be a safe integer number of centimes, got ${amount}`,
    );
  }
  const text = new Intl.NumberFormat(LOCALE_BY_LANG[lang], {
    style: 'currency',
    currency,
    // Western digits, as used in Morocco, whatever the browser's default.
    numberingSystem: 'latn',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount / 100);
  // Intl يفصل العملة بمسافةٍ غير فاصلة — الشاشةُ والطابعةُ والاختباراتُ
  // تريدها مسافةً عادية: صندوقُ الطباعةِ لا يضمن شكلَ المسافةِ غير الفاصلة.
  return text.replace(/\u00a0|\u202f/g, ' ');
}

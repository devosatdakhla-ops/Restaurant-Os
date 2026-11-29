/**
 * مؤقتاتُ المطبخ (M2-18): الزمنُ المنقضي من لحظة الإرسال، ولونُه كما
 * تشترطه المهمة — أخضر حتى 75% من الزمن القياسي، وأصفر حتى 100%، وأحمر
 * بعده. الدوال نقيةٌ فاختبارُها بلا ساعةٍ ولا لوحة.
 */

export type TimerTier = 'ok' | 'warn' | 'late';

/** الزمن المنقضي بالثواني من لحظة الإرسال؛ بلا إرسالٍ لا مؤقت. */
export function elapsedSeconds(
  sentAt: string | null,
  now: number,
): number | null {
  if (sentAt === null) {
    return null;
  }
  const sent = Date.parse(sentAt);
  if (Number.isNaN(sent)) {
    return null;
  }
  return Math.max(0, Math.floor((now - sent) / 1000));
}

/**
 * لونُ المؤقت: نسبةُ ما مضى من الزمن القياسي للطلب. بلا زمنٍ قياسيٍّ
 * (prepSecondsMax = 0) يبقى الأخضر — فلا عقوبة على طلبٍ لم يَعِد بزمن.
 */
export function timerTier(
  elapsed: number | null,
  prepSecondsMax: number,
): TimerTier {
  if (elapsed === null || prepSecondsMax <= 0) {
    return 'ok';
  }
  const ratio = elapsed / prepSecondsMax;
  if (ratio <= 0.75) {
    return 'ok';
  }
  return ratio <= 1 ? 'warn' : 'late';
}

/** الزمن كما يقرأه المطبخ: mm:ss، وما جاوز ساعةً h:mm:ss. */
export function formatElapsed(elapsed: number | null): string {
  if (elapsed === null) {
    return '—';
  }
  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

import { describe, expect, it } from 'vitest';

import { elapsedSeconds, formatElapsed, timerTier } from './timer.js';

/**
 * مؤقتاتُ المطبخ (M2-18): الزمن المنقضي ولونُه — أخضر حتى 75%، أصفر حتى
 * 100%، أحمر بعد ذلك، وبلا زمنٍ قياسيٍّ لا عقوبة.
 */
describe('the kitchen timer', () => {
  const SENT = '2026-11-28T10:00:00.000Z';
  const AT_10_MIN = Date.parse('2026-11-28T10:10:00.000Z');

  it('measures the elapsed seconds from the moment the order was sent', () => {
    expect(elapsedSeconds(SENT, AT_10_MIN)).toBe(600);
    expect(elapsedSeconds(null, AT_10_MIN)).toBeNull();
    expect(elapsedSeconds('not a date', AT_10_MIN)).toBeNull();
    // ساعةُ الشاشة متقدمةٌ عما ينبغي لا تسلب المؤقت صفره.
    expect(elapsedSeconds('2026-11-28T10:10:00.000Z', Date.parse(SENT))).toBe(
      0,
    );
  });

  it('colors the timer green up to 75%, yellow up to 100%, red past it', () => {
    // 600 من 800: نسبة 75% فيُخضرّ على الحد.
    expect(timerTier(600, 800)).toBe('ok');
    expect(timerTier(601, 800)).toBe('warn');
    expect(timerTier(800, 800)).toBe('warn');
    expect(timerTier(801, 800)).toBe('late');
  });

  it('stays green without a standard prep time and without a sent moment', () => {
    expect(timerTier(600, 0)).toBe('ok');
    expect(timerTier(null, 480)).toBe('ok');
    expect(timerTier(null, 0)).toBe('ok');
  });

  it('formats the elapsed time as mm:ss and h:mm:ss past the hour', () => {
    expect(formatElapsed(null)).toBe('—');
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(59)).toBe('0:59');
    expect(formatElapsed(600)).toBe('10:00');
    expect(formatElapsed(3_723)).toBe('1:02:03');
  });
});

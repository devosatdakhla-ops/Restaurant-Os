/**
 * تنبيهُ الطلب الجديد (M2-18): صوتٌ قصير يُسمع عند وصول طلبٍ إلى الطابور.
 * سياساتُ المتصفح تحجب الصوتَ قبل أول لمسةٍ من المستخدم، فالتسليحُ بلمسةٍ
 * أولى على المستند — والشاشةُ تعمل بأصابع مطبخها، فاللمسةُ أولُ ما يقع.
 * السياقُ يُنشأ لاحقاً كسولاً، وفشلُ الصوت صمتٌ لا عطل: الطابورُ يُقرأ
 * بالعين ولو خان الصوت.
 */

interface Alert {
  /** تُستدعى بعد أول تفاعلٍ من المستخدم، فتحلّ قيود التشغيل الآلي. */
  arm: () => void;
  /** نبضةٌ قصيرة، ولا شيء إن لم يُسلَّح أو عجز السياق. */
  beep: () => void;
}

export function createOrderAlert(): Alert {
  let context: AudioContext | undefined;
  let armed = false;

  const ensureContext = (): AudioContext | undefined => {
    if (context !== undefined) {
      return context;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (Ctor === undefined) {
      return undefined;
    }
    try {
      context = new Ctor();
      return context;
    } catch {
      return undefined;
    }
  };

  const arm = (): void => {
    armed = true;
    const ctx = ensureContext();
    if (ctx !== undefined && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  };

  const beep = (): void => {
    if (!armed) {
      return;
    }
    const ctx = ensureContext();
    if (ctx === undefined || ctx.state !== 'running') {
      return;
    }
    try {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      // نغمةٌ مزدوجة قصيرة تُسمع فوق ضجيج المطبخ وتنقطع في فوتها.
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, ctx.currentTime);
      oscillator.frequency.setValueAtTime(660, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.36);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.36);
    } catch {
      // صمتٌ لا عطل.
    }
  };

  return { arm, beep };
}

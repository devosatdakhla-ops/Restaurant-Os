import { type PrintTransport } from '../transport.js';

/**
 * القناة الوهمية (§5.11): تجمع البايتات وتردّدها على من يسأل — فالنظام يعمل
 * بلا طابعة حقيقية، والاختبارات تتحقق مما «طُبع» بايتاً بايتاً. وهي القناة
 * التي يخدم بها الخادم طابعةً `dummy` قبل أن يوفر العتاد.
 */
export interface FakePrintTransport extends PrintTransport {
  readonly kind: 'dummy';
  /** كلُّ إرسالٍ منفصل، بترتيب وصوله — فالمهام تُقرأ واحدةً واحدة. */
  sent(): Uint8Array[];
  /** ما مرّ كله ملاصقاً، لفحص الأوامر المتتالية كما رأتها الطابعة. */
  bytes(): Uint8Array;
  /** ينفض ما جمعته، لاختبارٍ نظيف من أول السطر. */
  reset(): void;
}

export function createFakeTransport(): FakePrintTransport {
  const sent: Uint8Array[] = [];

  return {
    kind: 'dummy',
    async send(bytes: Uint8Array): Promise<void> {
      sent.push(bytes);
    },
    sent(): Uint8Array[] {
      return [...sent];
    },
    bytes(): Uint8Array {
      const total = sent.reduce((sum, chunk) => sum + chunk.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of sent) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    },
    reset(): void {
      sent.length = 0;
    },
  };
}

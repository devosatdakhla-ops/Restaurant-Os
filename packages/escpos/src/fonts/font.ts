import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GlobalFonts } from '@napi-rs/canvas';

/**
 * الخط العربي المحلي (§5.11): Noto Naskh Arabic، برخصته SIL OFL 1.1 في
 * `LICENSE.txt` بجواره — فالنصوص العربية تُرسم حروفًا متصلة بترتيبها
 * الصحيح، ولا اعتماد على خطوط الطابعة ولا على صفحات ترميزها.
 *
 * التسجيل مرة واحدة لكل عملية، والمسار يُحل من موقع الوحدة نفسها فتعمل
 * من المصدر ومن الحزمة المبنية، مع بابٍ خلفي بمتغير البيئة لمن يريد خطاً
 * آخر — ورخصته على عاتقه.
 */

const FONT_FILE = 'NotoNaskhArabic-Regular.ttf';
export const FONT_FAMILY = 'ReceiptNaskh';

let registered = false;

/** يسجل الخط مرة واحدة ويعيد اسم عائلته، أو يرفض بوضوحٍ إن لم يوجد. */
export function ensureReceiptFont(
  from: string = fileURLToPath(import.meta.url),
): string {
  if (registered) {
    return FONT_FAMILY;
  }
  const path = findFontPath(from);
  const ok = GlobalFonts.registerFromPath(path, FONT_FAMILY);
  if (!ok) {
    throw new Error(`The receipt font could not be registered from ${path}`);
  }
  registered = true;
  return FONT_FAMILY;
}

/** يحل مسار الخط: متغير البيئة، ثم جوار الوحدة، ثم صعوداً حتى الجذر. */
export function findFontPath(from: string): string {
  const envPath = process.env.ESCPOS_FONT;
  if (envPath !== undefined && envPath !== '' && existsSync(envPath)) {
    return envPath;
  }
  let dir = dirname(from);
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, 'src', 'fonts', FONT_FILE);
    if (existsSync(candidate)) {
      return candidate;
    }
    const sibling = join(dir, 'fonts', FONT_FILE);
    if (existsSync(sibling)) {
      return sibling;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  throw new Error(
    `The receipt font was not found near ${from} (set ESCPOS_FONT to point at it)`,
  );
}

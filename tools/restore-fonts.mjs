// يسترجع ملفات الخطوط الثنائية من نسخها بترميز base64 الموجودة بجانبها.
// على المستودع المحلي الخطوط الأصلية موجودة فلا يفعل السكربت شيئاً؛
// أما بعد استنساخ المشروع من GitHub فتُرفق نسخ base64 وحدها
// (لأن واجهة الرفع البرمجية لا تنقل الملفات الثنائية)،
// فيولّد هذا السكربت ملفات woff2 قبل dev وbuild لواجهة الويب.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fontsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
  'ui',
  'src',
  'fonts',
);

let restored = 0;
for (const name of readdirSync(fontsDir)) {
  if (!name.endsWith('.woff2.b64')) continue;
  const target = join(fontsDir, name.slice(0, -'.b64'.length));
  if (existsSync(target)) continue;
  writeFileSync(
    target,
    Buffer.from(readFileSync(join(fontsDir, name), 'utf8'), 'base64'),
  );
  restored += 1;
}
if (restored > 0) {
  console.log(`restore-fonts: استُرجعت ${restored} ملفات خطوط من ترميز base64.`);
}

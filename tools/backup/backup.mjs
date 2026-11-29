#!/usr/bin/env node
// النسخُ الاحتياطي المحلي (M2-21): نسخةُ مجلد البيانات كلُّه — قاعدةُ
// PGlite والصور وأسرار الفرع — إلى مجلدٍ مؤرَّخٍ داخل `DATA_DIR/backups`.
//
// الطريقةُ المحسومة لهذه المرحلة: نسخُ المجلد وهو ساكت. PGlite مخزنٌ
// مضمَّنٌ يكتب في مجلد البيانات مباشرة، ولا مُفرِغَ pg_dump خارج العملية
// التي تملكه — فنسخةُ مجلدٍ ساكتٍ مطابقةٌ محفوظاتٍ، ونسخُ مجلدٍ حيٍّ قد
// يلتقط وسطَ كتابةٍ. الدليل `docs/branch-install.md` يُجري النسخةَ من
// مؤقّت systemd يوقف الخدمة ويجري النسخ ثم يعيدها.
//
//   node tools/backup/backup.mjs                     # DATA_DIR الافتراضي ./data
//   DATA_DIR=/srv/ros/data node tools/backup/backup.mjs
//
// البيئة البديلة: DATA_DIR — مجلد البيانات المُنسوخ. RETENTION — عددُ
// النسخ المحفوظة قبل حذف الأقدم (الافتراضي 7).
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const dataDir = resolve(process.env.DATA_DIR ?? 'data');
const retention = Number(process.env.RETENTION ?? '7');

if (!existsSync(dataDir)) {
  console.error(`لا مجلد بياناتٍ عند ${dataDir} — لا شيء يُنسخ`);
  process.exit(1);
}

const backupsDir = join(dataDir, 'backups');
// المللي ثانية في الاسم: نسختان في الثانية ذاتها لا تتصدقان على مجلدٍ.
const stamp = new Date()
  .toISOString()
  .replaceAll(':', '-')
  .replace('.', '-')
  .replace('Z', '');
const target = join(backupsDir, `${stamp}`);

// مجلدُ النسخ داخل مجلد البيانات نفسه: النسخُ لا تنسخ نفسها.
mkdirSync(target, { recursive: true });

const started = Date.now();
let bytes = 0;
let files = 0;

/** نسخةٌ عاقبةٌ بحسابٍ ما حملته، وتخطّي مجلد النسخ نفسه. */
function copyInto(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.name === 'backups') {
      continue;
    }
    if (entry.isDirectory()) {
      copyInto(from, to);
      continue;
    }
    cpSync(from, to);
    files += 1;
    bytes += statSync(to).size;
  }
}

copyInto(dataDir, target);

const manifest = {
  startedAt: new Date(started).toISOString(),
  finishedAt: new Date().toISOString(),
  sourceDataDir: dataDir,
  files,
  bytes,
  durationMs: Date.now() - started,
};
writeFileSync(
  join(target, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

// الاحتفاظُ بالأحدث وحدها بما يشترطه RETENTION؛ والقديمُ يُحذف بالأقدم.
const siblings = readdirSync(backupsDir)
  .filter((name) => statSync(join(backupsDir, name)).isDirectory())
  .sort();
for (const stale of siblings.slice(
  0,
  Math.max(0, siblings.length - retention),
)) {
  rmSync(join(backupsDir, stale), { recursive: true, force: true });
  console.log(`حُذفت النسخة القديمة ${stale}`);
}

console.log(
  `أُنشئت النسخة ${target} — ${files} ملفاً، ${(bytes / (1024 * 1024)).toFixed(1)} ميغابايت، في ${manifest.durationMs} مللي ثانية`,
);

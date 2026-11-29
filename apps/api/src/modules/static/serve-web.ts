import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { INestApplication } from '@nestjs/common';
import express from 'express';
/**
 * خدمةُ الواجهة من الخادم نفسه (M2-21): على شبكة الفرع تُفتح الشاشات من
 * منفذ الخادم ذاته — لا خادم واجهةٍ ثانٍ ولا وكيل. المجلد المبني هو
 * `apps/web/dist` بجوار الحزمة، ومتغير `WEB_DIST` يتجاوزه حين يُشغَّل
 * من مكانٍ آخر، وغيابُ المجلد يعني وضع التطوير فلا يُركَّب شيء.
 *
 * الصفحاتُ تطبيقٌ بصفحة واحدة: كلُّ مسارٍ لا يبدأ بـ`/api` ولا بـ`/socket.io`
 * يعيد `index.html` فتعمل الروابطُ العميقة (`/pos`، `/kds/:id`، `/board`).
 * الأصولُ تُخدم بـ`express.static` (فحمايةُ المساراتِ شأنُه)، والمساراتُ
 * العميقة تمرّ إلى الصفحة الأم. يُركَّب قبل الإصغاء، فيسبق موجّه Nest —
 * والسقوطُ يتخطى ما شأنه الخادم فيصل موجّهُ الـAPI كما هو.
 */

/** The prefixes the SPA fallback must never swallow: the API and the socket. */
const SERVER_PREFIXES = ['/api', '/socket.io'] as const;

/** أقرب مجلدِ واجهةٍ مبنيٍّ إلى الحزمة، أو undefined إن لم يُبنَ بعد. */
export function findWebDist(): string | undefined {
  const override = process.env.WEB_DIST;
  if (override !== undefined && override !== '') {
    return existsSync(join(override, 'index.html'))
      ? resolve(override)
      : undefined;
  }
  // main.js يعمل من apps/api/dist؛ والجذرُ فوقه بمستويين.
  const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
  const candidate = resolve(root, 'apps/web/dist');
  return existsSync(join(candidate, 'index.html')) ? candidate : undefined;
}

/** يركّب خدمة الواجهة المبنية على تطبيق Nest؛ بلا مجلدٍ فلا شيء يُركَّب. */
export function mountWebDist(app: INestApplication, distDir: string): void {
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  const indexHtml = join(distDir, 'index.html');

  // كلُّ طبقةٍ هنا تُركَّب قبل موجّه Nest، فالسقوطُ يتخطى ما شأنُه الخادم
  // بـnext() — الـAPI والمأخذُ اللحظي يجيب عنهما موجّهُ الخادم نفسه (و404
  // الخاصُّ به بصيغته الموحدة)، وصفحاتُ الأرضية وحدها تأخذ index.html.
  const isServerOwned = (req: express.Request): boolean =>
    SERVER_PREFIXES.some((prefix) => req.path.startsWith(prefix));

  expressApp.use(express.static(distDir, { index: false }));
  expressApp.use(
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ): void => {
      if (
        isServerOwned(req) ||
        (req.method !== 'GET' && req.method !== 'HEAD')
      ) {
        next();
        return;
      }
      // تطبيقٌ بصفحة واحدة: ما ليس ملفاً هو مسارُ واجهةٍ عميق.
      res.sendFile(indexHtml);
    },
  );
}

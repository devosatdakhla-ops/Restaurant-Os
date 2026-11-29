# صورةُ خادمِ السحابة (M4-11): بناءٌ متعددُ المراحل، والناتجُ صورةٌ
# رقيقةٌ تشغِّل الخادمَ المبنى على Node فقط — بلا مصادرِ البناء ولا
# أدواتِه، وبمستخدمٍ بلا جذر.
FROM node:26-alpine AS build
WORKDIR /app

# ملفاتُ الحزمِ أولاً: طبقةُ الاعتمادياتِ تُبنى من جديدَ حين يتغيَّر
# القفلُ وحده، والمصادرُ تغيُّرُها لا يُعيدُ تنزيلَ شيء.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/ui/package.json packages/ui/
COPY packages/escpos/package.json packages/escpos/
RUN npm ci

COPY . .
RUN npm run build

# ─── المرحلةُ الثانية: ما يعمل ───────────────────────────────────────────────
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000

# الاعتمادياتُ الإنتاجيةُ للخادمِ وحده: صيغةُ الحزمِ نفسُها بلا أدواتِ
# البناء. الخادمُ المبنى يحمل ما يلزمُه داخل `apps/api/dist`.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN npm ci --omit=dev

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/packages/db/migrations packages/db/migrations

# المستخدمُ بلا جذرٍ يملكُ مجلدَ البيانات.
RUN addgroup -S ros && adduser -S ros -G ros && mkdir -p /data && chown ros:ros /data
USER ros
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --retries=6 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/v1/health" >/dev/null 2>&1 || exit 1

CMD ["node", "apps/api/dist/main.js"]

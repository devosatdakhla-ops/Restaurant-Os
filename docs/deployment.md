# نشرُ السحابة

هذا الدليلُ يُقيمُ سحابةَ «نظام المطعم» على مزوِّدٍ سحابيٍّ: خادمُ
PostgreSQL، وخادمُ السحابةِ بخطِّه `APP_ROLE=cloud`، وفروعهُ تُربَطُ به
كما يشرحُ `docs/branch-install.md` ومِلَفُّ `compose.cloud.yml`.

## 1. المتطلبات

- مزوِّدٌ سحابيٌّ يقدِّمُ PostgreSQL مُداراً (أو آلةٌ تشغِّلُ Docker)،
  وشهادةُ TLS على النطاقِ الذي ستُتَّصِلُ به الفروع.
- Docker وCompose على الآلةِ التي تشغِّلُ الحاوية.
- النطاقُ الذي تحملُه الفروعُ في شاشةِ الربطِ (`cloudUrl`) هو نطاقُ
  السحابةِ هذا؛ كلمةُ السرِّ تُضاھَفُ بالشهادةِ لا بالموقع.

## 2. الأسرارُ قبل التشغيل

```bash
# بجوارِ compose.cloud.yml — ولا يُرفَعُ إلى المستودعِ أبداً.
cat > .env <<'ENV'
POSTGRES_USER=ros
POSTGRES_PASSWORD=<كلمة_سر_طويلة_عشوائية>
POSTGRES_DB=ros
CLOUD_PORT=3000
# أصولُ الواجهاتِ الأخرى إن استضفتَها على نطاقاتٍ مجاورة:
TRUSTED_ORIGINS=
ENV
chmod 600 .env
```

## 3. التشغيل

```bash
docker compose -f compose.cloud.yml up -d --build
curl -s https://<نطاق_السحابة>/api/v1/health
# {"status":"ok","database":{"kind":"pg","status":"up"},"role":"cloud"}
```

أولُ نداءٍ يُنشئُ المستأجرَ ومالكَه:

```bash
curl -s -X POST https://<نطاق_السحابة>/api/v1/setup \
  -H 'content-type: application/json' \
  -d '{"restaurantName":"مطاعمكم — السحابة","owner":{"displayName":"الاسم","email":"owner@كم.نت","password":"<كلمة_سر_طويلة>"}}'
```

ثم الدخولُ من الواجهةِ على نفسِ النطاقِ فيُنشئُ المالكُ الفروعَ ويقرأُ
رمزَ الربطِ مرَّةً واحدةً لكلِّ فرعٍ (M4-7)، والفرعُ يدخلُ الرمزَ في
شاشةِ الربطِ (M4-2) فيُقفلان الحديثَ بالرمزِ الطويل.

## 4. النسخُ الاحتياطي

السحابةُ تحفظُ في مكانين لا ثالثَ لهما: قاعدةُ PostgreSQL ووحدةُ
`cloud-data` (الصور المرفوعة). الطريقةُ باختيارِ المزوِّد:

- **PostgreSQL مُدار** (مزوِّدٌ يقدِّمُ نسخاً يوميةً مع نقاطِ استرجاع):
  اتركُ النسخَ المُدارةِ تُتولّاها، وتحقَّقَ أسبوعياً أنَّ الاسترجاعَ
  يعمل — نسخةٌ لا تُسترجَعُ ليست نسخة.
- **PostgreSQL في الحاوية** (المسارُ الافتراضيُّ أعلاه): أضِفَ خدمةَ
  نسخٍ تُفرِّغُ القاعدةَ وتحفظُها في وحدةٍ أو مخزنِ كائنات:

```yaml
backup:
  image: postgres:19-alpine
  depends_on: [postgres]
  entrypoint: >
    sh -c 'while :; do
      pg_dump -h postgres -U ros ros | gzip > /backups/cloud-$$(date +%F-%H%M).sql.gz;
      find /backups -name "*.sql.gz" -mtime +14 -delete;
      sleep 86400;
    done'
  environment:
    PGPASSWORD: ${POSTGRES_PASSWORD}
  volumes:
    - ./backups:/backups
```

- وحدةُ `cloud-data` (الصور): إن كانَ المزوِّدُ يقدِّمُ لقطاتِ وحداتٍ
  يوميةً فعلَّها؛ وإلا فنسخُ المجلدِ يومياً كما يفعلُ الفرعُ ب
  `tools/backup/backup.mjs`.

استرجاعُ القاعدة: `gunzip -c cloud-YYYY-MM-DD.sql.gz | psql ...` على
قاعدةٍ نظيفة، ثم `docker compose -f compose.cloud.yml restart cloud`.

## 5. التحديث

```bash
git pull
docker compose -f compose.cloud.yml up -d --build
```

الهجراتُ تجري عندَ إقلاعِ الخادمِ تلقائياً؛ فلا خطوةَ يدويةً بين
النسختين، والتوقفُ ثوانٍ لا أكثر.

## 6. ما يُراقَب

- `GET /api/v1/health` كلَّ عشرِ ثوانٍ من موازنِ الحملِ أو المراقبِ
  الخارجي: `status: ok` و`database.status: up`.
- `GET /sync/status` لكلِّ فرعٍ يقولُ آخرَ دفعةٍ وآخرَ إصدارٍ وعددَ
  المعلَّق — تأخُّرُ ساعةٍ على فرعٍ سؤالٌ للفرعِ لا للسحابة.
- سجلاتُ الحاويةِ (`docker compose logs cloud`) تحملُ كلَّ رفضٍ
  برمزِه الثابتِ كما تحملُه الواجهاتُ.

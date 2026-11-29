# تشغيل الفرع على شبكته المحلية

هذا الدليل يُقيم «نظام المطعم» على حاسوب الفرع: خادمٌ واحد يخدم الواجهة
والـAPI من منفذٍ واحد، وقاعدةُ بياناتٍ محلية لا تحن إلى الإنترنت، ونسخة
احتياطيةٌ محليةٌ بمؤقّتِ النظام.

## 1. المتطلبات

- Ubuntu 24.04 أو أحدث (نفس الطريقة تعمل على أي توزيعة حديثة).
- Node.js 26 (انظر `.nvmrc`): ثبّته من موقع Node أو بمدير إصدارات، ثم
  تأكد بـ`node --version` أنّه `v26.x`.

## 2. تجهيز المشروع

```bash
# مجلد التشغيل وحقوق المستخدم الخادم
sudo useradd -r -s /usr/sbin/nologin ros || true
sudo mkdir -p /srv/ros
sudo chown ros:ros /srv/ros

# الكود والبناء
cd /srv/ros
sudo -u ros git clone <مستودعكم> app || rsync -a <مجلد_الكود>/ /srv/ros/app/
cd app
sudo -u ros npm install
sudo -u ros npm run build      # يبني الخادم والواجهة معاً
```

ناتجُ البناء هو ما يعمل: `apps/api/dist/main.js` يخدم الواجهة المبنية
`apps/web/dist` من المنفذ نفسه تلقائياً حين يجده بجواره.

## 3. أول تشغيل وإعداد المطعم

```bash
sudo -u ros env DATA_DIR=/srv/ros/data PORT=3000 node apps/api/dist/main.js
```

أول طلبٍ إلى الواجهة يطلب الإعداد الأول (`/login` يقود إليه إن لم يُنجز):
أنشئ المستأجر والفرع ومالكاً برمز PIN، ثم أضف المستخدمين من لوحة التحكم.
أو زرعُ بياناتِ تجربةٍ بجلساتٍ معروفة:

```bash
sudo -u ros env DATA_DIR=/srv/ros/data node apps/api/dist/seed.js
```

(البذرة للتطوير؛ الفرعُ الحقيقي يبدأ بالإعداد الأول.)

## 4. الخدمة على systemd

`/etc/systemd/system/ros.service`:

```ini
[Unit]
Description=Restaurant OS branch server
After=network.target

[Service]
User=ros
WorkingDirectory=/srv/ros/app
Environment=DATA_DIR=/srv/ros/data
Environment=PORT=3000
Environment=NODE_ENV=production
ExecStart=/usr/bin/node apps/api/dist/main.js
Restart=always
RestartSec=3
# إيقافٌ نظيف: الخادم يغلق اتصالاته ويُفرغ ما عليه.
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ros
sudo systemctl status ros
```

الشاشاتُ تُفتح من أي جهازٍ على الشبكة: `http://<عنوان_الخادم>:3000` —
والكاشير `/pos`، والمطبخ رابطُ شاشته من الإعدادات (`/kds/<معرّف>`)،
والنداء `/board`. لا منفذَ ثانياً ولا وكيل: كلُّ شيءٍ من الخادم نفسه.

## 5. النسخ الاحتياطي المحلي

الطريقة المحسومة لهذه المرحلة: **نسخُ مجلد البيانات وهو ساكت.** PGlite
مخزنٌ مضمَّنٌ يكتب في مجلد البيانات مباشرة، فنسخةُ مجلدٍ حيٍّ قد تلتقط
وسطَ كتابةٍ — ومؤقّتُ systemd يوقف الخدمةَ ويجري النسخَ ثم يعيدها.

`/etc/systemd/system/ros-backup.service`:

```ini
[Unit]
Description=Restaurant OS data backup
[Service]
Type=oneshot
User=ros
WorkingDirectory=/srv/ros/app
# يوقف الخدمة لضمان سكوتِ القاعدة، ثم ينسخ، ثم يعيدها.
ExecStart=/bin/sh -c 'systemctl stop ros && node tools/backup/backup.mjs && systemctl start ros'
```

`/etc/systemd/system/ros-backup.timer`:

```ini
[Unit]
Description=Nightly Restaurant OS backup
[Timer]
OnCalendar=*-*-* 03:00
Persistent=true
[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ros-backup.timer
```

النسخُ تُحفظ في `DATA_DIR/backups/<وقت>/` ببيانٍ `manifest.json`، والأقدم
يُحذف بعد السابعة (متغير `RETENTION` يغيّر العدد). الاسترجاعُ عكسُ النسخ:
أوقف الخدمة، وانقل محتوى النسخة إلى مجلد البيانات (بلا مجلد `backups`
داخلها)، ثم شغّل الخدمة.

## 6. التركيب على Windows

المشروعُ يعمل على Windows بالأوامرِ نفسِها؛ ما يلي خطواتُ التثبيتِ
الكاملة، وهي تنتظرُ اختباراً على عتادٍ حقيقياً كما قيّدت قائمةُ المهامِ
قبل أن تُوثَّقَ خبرةً.

**المتطلبات:**

- Windows 10/11 أو Windows Server 2019+.
- Node.js 26 (مثبَّتُ MSI من موقع Node؛ تأكَّد بـ`node --version`).

**الخطوات (PowerShell بإدارةِ المدير):**

```powershell
# مجلدُ التشغيلِ والمستخدمُ الخادم
New-LocalUser -Name "ros" -NoPasswordChange -AccountNeverExpires
New-Item -ItemType Directory -Force -Path "C:\ros\app","C:\ros\data"

# الكودُ والبناء
Copy-Item -Recurse <مجلد_الكود> C:\ros\app
cd C:\ros\app
npm install
npm run build
```

**التشغيلُ كخدمةٍ بـ NSSM** (أبسطُ من `sc create` لأنَّه يحفظُ البيئةَ
ويعيدُ الإقلاعَ عندَ الانسحاب):

```powershell
# تنزيل NSSM من nssm.cc ثم:
nssm install ros "C:\Program Files\nodejs\node.exe" "C:\ros\app\apps\api\dist\main.js"
nssm set ros AppDirectory C:\ros\app
nssm set ros AppEnvironmentExtra DATA_DIR=C:\ros\data PORT=3000 NODE_ENV=production
nssm set ros AppStdout C:\ros\data\service.log
nssm set ros AppStderr C:\ros\data\service.log
nssm set ros AppRotateFiles 1
nssm start ros
```

**النسخةُ الاحتياطيةُ اليوميةُ بمؤقِّتِ النظام:**

```powershell
$action  = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" `
           -Argument "C:\ros\app\tools\backup\backup.mjs" `
           -WorkingDirectory "C:\ros\app"
$trigger = New-ScheduledTaskTrigger -Daily -At 03:00
$principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM"
Register-ScheduledTask -TaskName "ros-backup" -Action $action -Trigger $trigger -Principal $principal
nssm set ros AppExit Default
# النسخةُ تُنسخُ والخدمةُ متوقفة: المؤقِّتُ يوقفها ويجريها ثم يعيدها —
# بضميرِ «net stop ros» و«net start ros» حولِ السطرِ كما في systemd أعلاه.
```

**جدارُ الحماية:** اسمحُ بالمنفذِ على الشبكةِ المحليةِ فقط:

```powershell
New-NetFirewallRule -DisplayName "ros-3000" -Direction Inbound `
  -LocalPort 3000 -Protocol TCP -RemoteAddress LocalSubnet -Action Allow
```

واجهةُ الكاشيرِ تفتحُ `http://<عنوان_الجهاز>:3000` من المتصفحِ على
أجهزةِ الشبكةِ نفسِها — بلا إنترنتٍ كما في Ubuntu.

عند توفر العتاد يُختبَر هذا القسمُ خطوةً خطوةً وتُحذَفُ جملةُ الانتظار.

## 7. اختبار يدوي من جهازين

تُجريه العيّنةُ بعد التثبيت: جهازُ الكاشير يفتح `/pos`، وجهازُ المطبخ
يفتح رابط شاشته، والخادمُ بلا إنترنت من البداية. بيعٌ كاملٌ من الكاشير
يظهر على شاشة المطبخ لحظياً، والرقمُ يبلغ شاشة النداء، والفاتورة تُطبع
على طابعة الشبكة، وكلُّ ذلك بلا أي اتصالٍ خارجي. النتيجةُ تُوثَّق في
`tasks/todo.md` عند إجرائها على العتاد الحقيقي.

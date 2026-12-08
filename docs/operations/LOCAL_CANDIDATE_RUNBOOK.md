# دليل تشغيل المرشح المحلي وإدارة العمليات (SERS Local Candidate Runbook)

هذا الدليل التشغيلي مخصص لبيئة المرشح المحلي (`M9 / F18`) لمنصة سِيرس (SERS) لتوثيق إجراءات التشغيل على قاعدة بيانات فارغة، وعزل MySQL على المنفذ الافتراضي `:3307` أو المنفذ الاختباري المعزول `:3308`، وبناء حزمة الإطلاق المحلية، ومطابقة التمارين التشغيلية، وإفصاحات النطاق الجزئي والمحجوب.

---

## 1. بدء التشغيل النظيف على قاعدة بيانات فارغة (Clean Empty DB Startup)

1. تأكد من عدم وجود ملف `.env` متتبع داخل مستودع Git، وانسخ `.env.example` إلى مسار خارجي آمن قبل التشغيل:
   - تأكد من تعيين `DATABASE_URL=mysql://root:sers-loopback-test-only@127.0.0.1:3307/sers_test` (أو منفذ العزل الاختياري `SERS_MYSQL_PORT=3308` مع `127.0.0.1:3308/sers_test` عند تشغيل جلسات اختبار متوازية).
   - تأكد من بقاء `SERS_LIVE_PAYMENTS_ALLOWED=false` و`SERS_COMMERCE_SANDBOX=0` و`SERS_AI_ENABLED=0` في الإعداد الافتراضي.
2. تطبيق الهجرات التسلسلية (`drizzle/0000` حتى `drizzle/0027_org_invitation_tokens.sql`):
   ```bash
   pnpm exec drizzle-kit migrate --config drizzle.config.ts
   ```
3. التحقق من مطابقة المخطط (صفر انحراف `0 drift`):
   ```bash
   pnpm exec drizzle-kit generate --config drizzle.config.ts
   ```
4. تشغيل حزمة الإنتاج المبنية محليًا (`pnpm build` ثم `node dist/index.js`) — **تنبيه `NODE_ENV` الحرج**:
   - استخدم **`NODE_ENV=local`** (أو أي قيمة غير `development` وغير `production`) عند تشغيل `node dist/index.js` للمعاينة المحلية المعزولة:
     - في `NODE_ENV=local`، يخدم الخادم الواجهة المبنية `dist/public` عبر `serveStatic(app)` دون الحاجة إلى Vite dev middleware (`NODE_ENV=development` يستدعي `setupVite()`).
     - بينما في `NODE_ENV=production`، يشترط `getAuthConfig()` (`server/_core/env.ts`) توفر `JWT_SECRET` و`VITE_APP_ID` وروابط `https://` كاملة لـ `APP_PUBLIC_ORIGIN` و`OAUTH_SERVER_URL` و`OAUTH_PORTAL_URL` ويرفض روابط `http://` المحلية (`loopback`).
   - اترك متغيرات التخزين/الفحص/العامل (`SERS_PRIVATE_STORAGE_DIR`, `SERS_CLAMAV_HOST`, `SERS_UPLOADS_ENABLED`, `SERS_WORKER_HEARTBEAT_PATH`) غير معيّنة في التشغيل المحلي الخالي من POSIX إذا لم تُعدّ بيئة Linux POSIX، ليتحقق `/readyz` من سلامة MySQL (`SELECT 1`).
   - يقوم الخادم تلقائيًا وبشكل متكرر آمن (`idempotent`) عند بدء التشغيل باستدعاء:
     - `seedDefaultTemplates()` لتهيئة قالب التقارير الافتراضي (`pdf_templates >= 1`).
     - `seedOfficialStandardsPacks("all")` لتهيئة `39` سجلًا عبر `4` حزم معايير سعودية رسمية في جدول `standard_versions` (`11 + 7 + 11 + 10 = 39`).
5. التحقق من الجاهزية عبر نقاط الصحة:
   - `GET /healthz` يعيد `200 {"status":"ok"}`.
   - `GET /readyz` يعيد `200 {"status":"ready"}` بعد نجاح فحص قاعدة البيانات (أو `503` إذا تعطل الاتصال أو تجاوز نبض العامل `150s` عند تفعيله).
   - `GET /` يعيد `200` بصفحة HTML المبنية من `dist/public`.

---

## 2. عزل MySQL 8.4 (`:3307` / `SERS_MYSQL_PORT=3308`) والنسخ الاحتياطي والاستعادة

- **القاعدة الإلزامية والعزل بالمنفذ:** لا تشغّل الاختبارات على قاعدة إنتاجية؛ استهدف `127.0.0.1:3307` (`sers_test`) افتراضيًا، أو مرّر `SERS_MYSQL_PORT=3308` مع `DATABASE_URL=mysql://root:sers-loopback-test-only@127.0.0.1:3308/sers_test` لتشغيل نسخة MySQL 8.4.7 المعزولة. **تحذير صريح:** عند استخدام المنفذ `:3308`، يُحظر تمامًا الاتصال بالمنفذ `:3307` أو الاستعلام منه أو إيقاف عملياته.
- **النسخ الاحتياطي والاستعادة على Windows (`mysql-8.4.7-winx64\bin\{mysqldump.exe,mysql.exe}`):**
  ```powershell
  # 1) النسخ الاحتياطي المنطقي (مثال على المنفذ المعزول 3308 — استخدم --result-file لتفادي ترميز UTF-16LE في PowerShell 5.1)
  & "<mysql-8.4.7-winx64>\bin\mysqldump.exe" --no-defaults --protocol=TCP -h 127.0.0.1 -P 3308 -u root "-psers-loopback-test-only" --single-transaction --routines --triggers --result-file=backup-sers.sql sers_test

  # 2) إنشاء قاعدة استعادة معزولة والتحقق من التطابق (O005)
  & "<mysql-8.4.7-winx64>\bin\mysql.exe" --no-defaults --protocol=TCP -h 127.0.0.1 -P 3308 -u root "-psers-loopback-test-only" -e "DROP DATABASE IF EXISTS sers_restore_drill; CREATE DATABASE sers_restore_drill CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
  Get-Content -Raw backup-sers.sql | & "<mysql-8.4.7-winx64>\bin\mysql.exe" --no-defaults --protocol=TCP -h 127.0.0.1 -P 3308 -u root "-psers-loopback-test-only" sers_restore_drill
  # قارن عدد الجداول (>= 57) وعدد الصفوف في الجداول الأساسية ثم احذف قاعدة التمرين sers_restore_drill
  ```
- **تقييد مسارات Linux/Docker POSIX:** سكربتات العمليات الآلية `scripts/operations/{backup,restore-drill,rollback-drill,failure-drill}.mjs` تعتمد على Docker Compose وواجهات Linux POSIX (`process.getuid()`, `0o700`, روابط رمزية، `tar --hard-dereference`) وتُشغّل عبر `.github/workflows/operations.yml` على Linux CI، بينما يُتحقق على Windows من سلامة الصيغة (`node --check`) وتمرين `mysqldump.exe` / `mysql.exe` المنطقي الموثق أعلاه.
- **إيقاف الخادم المؤقت بعد الاختبار:** تأكد من إغلاق عملية `mysqld` المؤقتة نظيفًا (`LISTEN_3308_COUNT=0` / `MYSQLD_COUNT=0`) وحذف مجلد البيانات المؤقت.

---

## 3. بناء حزمة المرشح المحلي (`build-local-candidate.mjs`)

1. بناء حزمة الإنتاج والتحقق منها:
   ```bash
   pnpm check
   pnpm build
   ```
2. إنشاء الحزمة في مجلد خارجي (خارج شجرة Git وغير رابط رمزي `symlink`):
   ```bash
   node scripts/release/build-local-candidate.mjs --out-dir "C:\external-builds\sers-local-candidate"
   ```
3. آلية الأمان في السكربت:
   - يرفض التصدير داخل شجرة Git أو أي مسار يحتوي على روابط رمزية (`fail-closed`).
   - يجمع الملفات الملتزمة من `git archive HEAD` + مخرجات `dist/` الموثقة + `.env.example` + `traceability-snapshot.json`.
   - يستبعد `.env` و`.env.local` و`*.pem` و`*.key` و`qa-artifacts/` و`node_modules/` و`.agents/` و`.git/`.
   - يُجري مسحًا أمنيًا للأسرار على جميع الملفات المجمّعة، ويتحقق من `SERS_LIVE_PAYMENTS_ALLOWED=false` في `.env.example`.
   - يُصدر `MANIFEST.json` (`format: 1`, `gitSha`, `secretScanPassed: true`, `livePaymentsAllowed: false`, وبصمات `sha256` والأحجام لكل ملف).

---

## 4. سياسة المتجر التجريبي `O001` ومطابقة الترقيم والتمارين التشغيلية (`O001/O003/O004/O005`)

- في التشغيل الافتراضي للمرشح المحلي: `SERS_LIVE_PAYMENTS_ALLOWED=false` و`SERS_COMMERCE_SANDBOX=0` (وضع العرض فقط `display_only`).
- عند التفعيل الاختباري غير الإنتاجي (`NODE_ENV=test` و`SERS_COMMERCE_SANDBOX=1`):
  - يُمنح الترخيص حصريًا عبر `domain.commerce.handleSandboxWebhook` مع التحقق من توقيع HMAC-SHA256 ومفتاح منع التكرار (`idempotencyKey`).
  - يُحظر الشراء المباشر غير الموثق بـ Webhook (`domain.commerce.sandboxPurchase` و`livePaymentsAllowed=false`).
  - تبقى الأعمال القديمة للمدرسة والأصول الشخصية متاحة للقراءة بعد انتهاء الاشتراك (`O003`) بينما يُمنع إنشاء أعمال جديدة من القوالب المرخصة (`403`).

### مصالحة ترقيم `O001 / O003 / O004 / O005` ومواضع التحقق
تستخدم الوثيقتان المرجعيتان ترقيمين متكاملين للقرارات المفتوحة، وكلا المعنيين منفذ ومختبر في هذا الإصدار:

| المعرف | في `docs/vnext/03_DECISION_REGISTER.md` | في `traceability-snapshot.json` | التغطية والتمارين المتحققة |
|---|---|---|---|
| **`O001`** | بوابة الدفع التجريبية والعملة (`SAR`) | بوابة الدفع الحي والفوترة (`display_only` / Sandbox) | `commerce-router.ts`, `T1-F18-04`, `T2-F18-01`, `T3-P20`, `T4-S06`, `m9-contracts.test.ts` |
| **`O003`** | ملكية أعمال الموظف وانتقاله بين المدارس (`copyToPersonal`, `D019`) | سياسة انتهاء الاشتراك وتراخيص القوالب (`checkExpiryPolicy`) | `T1-F18-03`, `T2-F18-02`, `T4-S06`, `legacy-ownership.integration.ts`, `account-mysql.mts` |
| **`O004`** | الاحتفاظ بالبيانات وتصديرها وحجب PII (`exportAccountData`, `inspectFailedJob`) | تحديث حزم المعايير السعودية وحفظ الدورات التاريخية (`publishVersion`) | `T1-F18-05`, `T2-F18-05`, `check:standards-diff`, `m9-contracts.test.ts` |
| **`O005`** | تمارين النسخ والاستعادة و`/healthz` و`/readyz` (RTO/RPO) | ربط SSO / النفاذ الوطني الموحد (محلي حاليًا، OIDC/SAML مستقبلاً) | `T1-F18-02`, `T2-F18-04`, تمرين التشغيل النظيف و`mysqldump`/restore على `:3308` |
| **`empty-account`** | رحلة البداية من حساب فارغ، الدعوات، المغادرة، والاحتفاظ المزدوج | — | `T1-F18-03`, `T2-F18-03`, `T4-S06`, `account-mysql.mts` |
| **`multi-role`** | مدرسة متعددة الأدوار عبر عامين دراسيين + `ORD-ASSIGN` + `BR01` | — | `T4-S02`, `T1-F05-01..05`, `T2-F05-01..06`, `m8-1-journeys.mts` |

---

## 5. ملخص التحقق المرحلي (`M9-T1 .. M9-T5`) والإفصاحات الصريحة

- **ملخص حالة `M9-T1 .. M9-T5` على خط الأساس المتحقّق (`9cd9cc8db38436af0a8712b090d790f3bbf6ecbc`):**
  - `M9-T1` (كتالوج E2E + المستوى 1): `90/90 PASS`.
  - `M9-T2` (المستوى 2): `89 PASS / 0 FAIL / 3 ENV_GATED_WINDOWS_POSIX` (`T2-F03-03`, `T2-F07-02`, `T2-F07-03` مقيدة ببيئة Linux POSIX فقط).
  - `M9-T3` (المستوى 3 — التفاعلات الزوجية): `20/20 PASS`.
  - `M9-T4` (المستوى 4 — سيناريوهات المدرسة الكاملة + المسح الشامل `--strict-targets`): `10/10 PASS` (الإجمالي `209 PASS / 0 FAIL / 0 PENDING_TARGET_CONTRACT / 3 ENV_GATED_WINDOWS_POSIX` من أصل `212`).
  - `M9-T5` (المراجعة الخصومية البيضاء — Tier 5): `15/15` اختبارات انحدار MySQL، `93` اختبار وحدة/واجهة/PDF غير معتمد على MySQL، وصفر (`0`) ثغرات متبقية (`Remaining Gaps Count: 0`).
  - **إفصاح الإطلاق:** هذا المرشح هو **إصدار تشغيل محلي معزول** (`SERS_LIVE_PAYMENTS_ALLOWED=false`, `SERS_AI_ENABLED=0`)؛ يظل البث الإنتاجي والاتصال بأنظمة خارجية أو بوابات دفع حقيقية موقوفًا حتى استيفاء شروط القرارات المفتوحة وإذن المالك الصريح.

### أ. القرارات المفتوحة (`O001–O012`) — حالة: إصدار جزئي (`إصدار جزئي`)
- **`O001` (بوابة الدفع والرسوم):** وضع عرض وتجريب فقط (`SERS_LIVE_PAYMENTS_ALLOWED=false`)؛ يُستكمل عند توفير بيانات التاجر والربط التجاري لبوابة الدفع السعودية (Moyasar/HyperPay/Tap) واعتماد الفوترة الضريبية.
- **`O002–O012` (الإنتاج والتشغيل والنطاق الخارجي):** مهيأة تعاقديًا في طبقة الإطلاق المحلي (`O002` الاستضافة، `O003` سياسة الانتهاء والملكية، `O004` تحديث المعايير والاحتفاظ، `O005–O012` الضوابط التشغيلية والحوكمية)، وتُفعَّل بالكامل عند انتقال الاعتماد من المرشح المحلي إلى بيئة الإنتاج المستضافة (`Linux POSIX` + مفاتيح إنتاجية موثقة).

### ب. بنود خارج النطاق (`ADJ-01` حتى `ADJ-07`) — حالة: خارج النطاق (`خارج النطاق`)
- **`ADJ-01`:** لا تكامل مباشر مع نظام نور (`Noor`) أو مدرستي أو تطبيق توكلنا (`API`).
- **`ADJ-02`:** لا فحص/تأشير آلي لأوراق الاختبار (`OMR`) ولا تكوين لجان/جداول اختبارات.
- **`ADJ-03`:** لا حسابات أو دعوات للطلاب أو أولياء الأمور داخل النظام (منسوبو المدرسة فقط).
- **`ADJ-04`:** لا تواصل مباشر بالبريد أو الجوال أو واتساب أو استضافة فصول افتراضية.
- **`ADJ-05`:** لا توثيق لخطط الدروس الحصصية اليومية الفردية للمعلمين (التخطيط الأسابيعي والمقررات فقط).
- **`ADJ-06`:** لا محافظ إلكترونية أو كوبونات خصم أو نظام إحالات أو بائعين خارجيين.
- **`ADJ-07`:** لا بث إشعارات تسويقية أو إعلانات ترويجية.

### ج. التحويلات والمستندات المحجوبة (`CONV-12` والبطاقة `12.6`) — حالة: محجوب (`محجوب`)
- **`CONV-12` وبطاقة المواصفة `12.6`:** محجوبة تعاقديًا ووظيفيًا لعدم استيفاء شرط الفصل السيادي أو وجود تعارض مباشر مع قيود `ADJ-01..ADJ-07`؛ لا تُستأنف إلا بقرار اعتماد منتج جديد (`change-request`) وتحديث سجل المعايير وملف التتبع.

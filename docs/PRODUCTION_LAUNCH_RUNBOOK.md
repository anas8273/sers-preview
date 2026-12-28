# دليل الإطلاق والتشغيل الإنتاجي — منصة SERS (`PRODUCTION_LAUNCH_RUNBOOK`)

> يوثّق هذا الدليل الإعدادات الفعلية المُتحقَّق منها من الشيفرة المصدرية لتشغيل منصة **SERS** في بيئة الإنتاج (Railway أو خادم Linux Docker/VPS) بأمان وامتثال كامل.

---

## 1. المتطلبات الأساسية (Toolchain & Infrastructure)

- **Node.js:** `>=22.12.0 <23` و**pnpm:** `10.34.9`
- **قاعدة البيانات:** `MySQL 8.x` (يفضّل `8.4`) — يفرض التطبيق تلقائياً `SET SESSION time_zone = '+00:00'`
- **تصدير PDF/Word الخادمي (Linux):** `chromium` + `fonts-noto-core` + `fonts-noto-extra` + `qpdf` + `poppler-utils` (مضمّنة بالفعل في `Dockerfile`)
- **فحص الملفات (اختياري):** `clamav/clamav:1.4` + عامل `upload-worker.mts` (فقط عند تفعيل `SERS_UPLOADS_ENABLED=1`)

---

## 2. متغيرات البيئة (الأسماء الدقيقة من الشيفرة)

### أ. متغيرات إلزامية في `NODE_ENV=production`
| المتغير | الوصف والشرط |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | رابط اتصال MySQL (`mysql://user:pass@host:3306/dbname`) |
| `JWT_SECRET` | سر توقيع الجلسات (**`>= 32` بايت UTF-8 و`>= 12` حرفاً مختلفاً** — وليس `SESSION_SECRET`) |
| `VITE_APP_ID` | معرّف التطبيق المطابق لـ `^[A-Za-z0-9._:-]{1,64}$` (مطلوب وقت البناء والتشغيل) |
| `APP_PUBLIC_ORIGIN` | النطاق العام الكامل بصيغة `https://...` بدون مسار فرعي أو شرطات زائدة (يُستخدم لـ Secure Cookies وحماية CSRF `Origin`) |
| `AUTH_MODE` | اختياري (`standalone` أو `oauth` أو `hybrid`، ويُقرأ أيضاً `SERS_AUTH_MODE`). في وضع `AUTH_MODE=standalone` (أو عند غياب متغيرات OAuth) يقلع الخادم عبر `validateProductionBootAuthConfig()` بالتحقق من `getSessionConfig()` فقط **دون الحاجة إلى `OAUTH_SERVER_URL` أو `OAUTH_PORTAL_URL`** |
| `OAUTH_SERVER_URL` | مطلوب **فقط** عند تفعيل `AUTH_MODE=oauth` أو `AUTH_MODE=hybrid` (رابط `https://` صالح؛ لا يُطلب في `AUTH_MODE=standalone`، ويرفض الإقلاع عند التهيئة الجزئية أو غير الصالحة) |
| `OAUTH_PORTAL_URL` | مطلوب **فقط** عند تفعيل `AUTH_MODE=oauth` أو `AUTH_MODE=hybrid` (أو `VITE_OAUTH_PORTAL_URL` بصيغة `https://` صالحة) |

### ب. متغيرات الذكاء الاصطناعي (`Gemini` — استوديو المعلم وتعبئة النماذج)
| المتغير | الوصف |
|---|---|
| `SERS_AI_ENABLED` | `1` لتفعيل ميزات الذكاء الاصطناعي (مغلقة افتراضياً) |
| `GEMINI_API_KEY` | مفتاح Google Gemini API الرسمي (يُفعّل محوّل `@google/genai` تلقائياً) |
| `SERS_GEMINI_MODEL` | اختياري — الافتراضي `gemini-3.5-flash-lite` |
| `SERS_AI_PROVIDER` | اختياري — ضعه `gemini` لتفضيل Gemini عند وجود مزوّد بديل |
| حدود الحصص (اختياري) | `SERS_AI_USER_DAILY_LIMIT` (افتراضي `30`)، `SERS_AI_GLOBAL_DAILY_LIMIT` (`300`)، `SERS_AI_USER_MINUTE_LIMIT` (`5`) |

### ج. متغيرات اختيارية للتشغيل والمراقبة والرفع
| المتغير | الوصف |
|---|---|
| `PORT` | منفذ HTTP (الافتراضي `3000`) |
| `OWNER_OPEN_ID` | معرّف مالك المنصة للترقية التلقائية لدور `admin` |
| `SERS_HEALTHCHECK_TOKEN` | توكن Bearer (`32..512` حرفاً) لحماية `/api/operations/health` و`/api/operations/metrics` |
| `SERS_TRUSTED_PROXY_IPS` | عناوين IP ثابتة مفصولة بفاصلة (حتى `16` عنواناً). **لا تضع `1` أو `true`؛ اتركه فارغاً على منصات PaaS مثل Railway** |
| `PUPPETEER_EXECUTABLE_PATH` | مسار Chromium على Linux (مثلاً `/usr/bin/chromium`) |
| `SERS_UPLOADS_ENABLED` | `1` فقط عند توفير `SERS_PRIVATE_STORAGE_DIR` (بصلاحية `0700`) و`SERS_CLAMAV_HOST`/`SERS_CLAMAV_PORT` وحدود `SERS_UPLOAD_*` |

> **تنبيه حول `.env.example`:** لا تستخدم الأسماء القديمة غير المقروءة مثل `SESSION_SECRET` أو `OPENAI_API_KEY`؛ اعتمد الجدول أعلاه المطابق تماماً لـ `server/_core/env.ts` و`server/ai-provider-adapter.ts`.

---

## 3. أوامر البناء والترحيل والتشغيل

```bash
# 1. تثبيت الحزم (بدون تنزيل Chromium إذا كان مثبتاً بالنظام)
PUPPETEER_SKIP_DOWNLOAD=true pnpm install --frozen-lockfile

# 2. البناء الإنتاجي (الواجهة dist/public + الخادم dist/index.js)
pnpm build

# 3. تطبيق ترحيلات قاعدة البيانات الملتزم بها (لا تستخدم drizzle-kit generate في الإنتاج)
pnpm exec drizzle-kit migrate --config drizzle.config.ts

# 4. تشغيل الخادم الإنتاجي
pnpm start
# (ينفّذ: NODE_ENV=production node dist/index.js)
```

> **ملاحظة مهمة لمستخدمي Docker / Railway:**
> - نقطة الدخول الافتراضية في `Dockerfile` (`scripts/operations/entrypoint.mjs`) مصممة لبيئة `compose.staging.yml` وتشترط اسم قاعدة بيانات `sers_staging` أو `sers_demo` وملف `dist/release-contract.json`.
> - للنشر السريع على **Railway** أو **VPS Docker عام**، اجعل أمر التشغيل (Start Command) هو `node dist/index.js` مباشرة بعد تشغيل أمر الترحيل `pnpm exec drizzle-kit migrate --config drizzle.config.ts`.

---

## 4. نقاط الفحص الصحي والمراقبة (Health & Readiness)

- `GET /healthz` — فحص حيوية عام (`200 { "status": "ok" }`) مناسب لـ Railway/Kubernetes Liveness.
- `GET /readyz` — فحص جاهزية (`200` أو `503`) يتحقق دائماً من `SELECT 1` على MySQL، ويتحقق تلقائياً من التخزين/ClamAV/العامل فقط إذا تم تفعيلها.
- `GET /api/operations/health` و`GET /api/operations/metrics` — تفصيل تشغيلي محمي بـ `Authorization: Bearer <SERS_HEALTHCHECK_TOKEN>`.

---

## 5. قائمة التحقق قبل فتح التسجيل للجمهور

1. [ ] تطبيق جميع ترحيلات Drizzle (`0000` → الأحدث) بنجاح على MySQL 8.
2. [ ] التحقق من `GET /readyz` → `200 ready`.
3. [ ] اختبار تسجيل حساب مستقل (`/register`) وتسجيل الدخول (`/login`).
4. [ ] اختبار توليد محتوى حي في `/studio` وتعبئة نموذج تلقائياً في `/forms` مع `SERS_AI_ENABLED=1`.
5. [ ] اختبار المزامنة السحابية في `/school-hub` (التعاميم + اللجان الـ 12 + الاستئذان) وإعادة تحميل الصفحة للتأكد من الحفظ في MySQL.
6. [ ] تفعيل النسخ الاحتياطي التلقائي اليومي لقاعدة بيانات MySQL.
7. [ ] **قرار الدفع (`O001`):** يبقى الدفع الحي مقفلاً (`Store.tsx` بوضع معاينة) إلى حين اختيار وتكامل بوابة الدفع السعودية (Moyasar / Tap / Stripe) وتفعيل Webhook موقّع بـ `SERS_COMMERCE_WEBHOOK_SECRET`.

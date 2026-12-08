# تقييم وتجربة المهارات والإضافات والمكونات المرشحة (SERS — المرحلة 2)

**تاريخ الفحص والتجربة المعزولة:** 2026-11-27  
**مساحة التجربة المعزولة:** `%TEMP%\sers_eval_eae87680` *(أُجريت جميع التجارب على عينات اصطناعية دون تعديل أي ملف في `sers-preview` أو `.worktrees/core-acceptance`، وحُذف المجلد المؤقت بعد الإنهاء — تحقق `Test-Path = False`)*.  
**المرجع الأساسي:** `SERS_Agent_Brief_AR.md` (مقدمة المهارات والإضافات) و`skills_and_components_inventory.md`.

---

## 0. التصنيف المنهجي: مهارة vs إضافة/موصل vs مكوّن منتج

| التصنيف | التعريف في سيرس | ضوابط القبول |
|---|---|---|
| **المهارة (`Skill`)** | إجراء عمل منظم يتبعه الوكيل/الفريق (تُحفظ تحت `.agents/skills/<name>/SKILL.md` **بعد** اجتياز بوابة المرحلة 4). | لها مدخل ومخرج وأمر تحقق ومثال صالح ومثال مرفوض؛ وتُجرب من عضو آخر. |
| **الموصل / الأداة التطويرية (`Tool/Plugin`)** | أداة تدقيق أو فحص أو استيراد تُشغّل في التطوير/الاختبار (مثل `JSZip OpenXML Validator`، `Standards Diff CLI`، `jsQR`). | لا تزيد عبء حزمة الإنتاج ولا ترسل بيانات مدارس للخارج. |
| **مكوّن سيرس (`Product Component`)** | مكتبة أو خدمة تبقى في كود الإنتاج (مثل `docx`, `puppeteer`, `pdfjs-dist`, `zod`). | ترخيص تجاري سليم (`MIT/Apache-2.0`)، توافق Node 22/Linux/Windows، صيانة نشطة، وحدود أمان/استهلاك واضحة. |

**وضع المستودع الحالي:**
- `.agents/skills/` غير موجود في `main` (`571ef66`) ولا في `.worktrees/core-acceptance` (`3d6177c`).
- على مضيف Windows الحالي: `Node v24.14.1`، `pnpm 10.34.9`، وحزم المشروع المحلية (`docx@9.6.0`, `puppeteer@25.18.1`, `jszip@3.10.1`, `jsqr@1.4.0`, `pngjs@7.0.0`, `jspdf@4.2.1`, `zod@4.6.6`, `tsx@4.19.1`) متاحة؛ بينما **`pdftotext` (Poppler)، `soffice` (LibreOffice)، `qpdf`، `clamd`، `tesseract`، `python`، و`dotnet` غير مثبتة على PATH Windows** (وتتوفر Poppler/qpdf/ClamAV داخل بيئة Linux/QEMU في `qa-artifacts/linux-lab/`).

---

## 1. التجربة (أ): قراءة نص PDF رقمي بالعربية + أرقام ومقام `8/12` وإثبات منشأ القيمة

### الخلفية والفجوة
في `3d6177c`، لا يوجد في مسار التطبيق (`server/`) مستخرج نص PDF رقمي ذو منشأ (`page, x, y, rawSnippet`) لمساعد التقارير أو استيراد بيانات التقارير/تقويم «تميز»؛ فـ `scripts/verify-work-version-outputs.ts:112` يعتمد على `pdftotext` في سطر الأوامر (غائب عن Windows ومتوقف في الإنتاج) و`server/ai-contracts.ts:42` يخص استخراج الدرجات من صورة عبر LLM فقط.

### ما جُرّب فعليًا في `%TEMP%`
1. **توليد وفحص محلل تدفقات PDF بالـ Node النقي (`zlib.inflateSync` + `ToUnicode CMap` + مشغلات `BT..ET` وإحداثيات `Tm/Td`)** على 4 عينات:
   - **العينة 1 (`qa-artifacts/review/golden.pdf`، 106,324 بايت، 5 صفحات):** استخرج **166** مقطعًا نصيًا (`textRunsExtracted: 166`) مع إحداثيات `(x, y)` وقارنها بناتج Poppler (`qa-artifacts/review/golden-text.txt`, 5,106 حرفًا).
   - **العينة 2 (`qa-artifacts/market/edu-forms-two-photo.pdf`، 67,223 بايت، صفحة واحدة):** استخرج **81** مقطعًا نصيًا وقيمة `24`.
   - **العينة 3 (PDF رقمي مولّد بـ `jsPDF` يحتوي نسبة ومقامًا `Attendance ratio: 8/12 (66.7%)`):** استخرج السطر الدقيق عند `(objId: 3, x: 60, y: 731.9)` وطابق `8/12` → `numerator: 8, denominator: 12, pct: 66.7%`.
   - **العينة 4 (PDF ممسوح ضوئيًا يحوي صورة PNG فقط دون مشغلات نص):** استخرج `textRunsExtracted: 0` و`imageObjects: 2` ورفع علم `requiresOcrFallback: true`.
2. **محاولة تثبيت `pdfjs-dist` و`tesseract.js` في `%TEMP%`:** توقف `npm install` بسبب عزل الشبكة داخل بيئة التنفيذ (`sandbox`)، مما منع التشغيل المباشر لحزم npm غير المخزنة محليًا، بينما قيس خط أساس Poppler فعليًا عبر `golden-text.txt` (المولّد بـ Poppler 26.09) والمحلل المحلي النقي.

### النتائج وما أخفق
- **ما نجح:**
  - استخراج المقام `8/12` والنسبة `66.7%` مع إحداثيات المنشأ `(objId, x, y)` بنسبة 100% من PDF رقمي قياسي.
  - كشف PDF الصوري الممسوح ضوئيًا فورًا (`0` نصوص + `2` صور) وتوجيهه لمسار OCR بدل إعادة نتيجة فارغة مضللة.
  - في خط أساس Poppler (`golden-text.txt`)، استُخرج النص العربي المنطقي سليمًا (`تقرير تنمية مهارات القراءة والفهم` و`78%`).
- **ما أخفق (نتيجة حاسمة):**
  1. محلل Node النقي (دون محرك Bidi/NFKC كامل مثل `pdfjs-dist` أو Poppler) استخرج نص `golden.pdf` بحروف العرض البصرية المعكوسة (Presentation Forms B: `"مﮭﻔﻟاو ةءارﻘﻟا تارﺎﮭﻣ ﺔﯾﻣﻧﺗ رﯾرﻘﺗ"`) لغياب إعادة ترتيب Bidi وتطبيع `NFKC`.
  2. في ملف المنافس `edu-forms-two-photo.pdf`، ظهر أحد التدفقات (`objId: 8`) بمحارف مشوهة (`":تـــ8..."`) بسبب نقص جدول `ToUnicode` لرموز الترابط الخطي — وهي نفس الظاهرة الموثقة في `edu-forms-two-photo.json:40`؛ مما يثبت أن القراءة الرقمية وحدها قد تحتاج معاينة بشرية أو OCR احتياطي عند تشوه `ToUnicode`.
  3. **`tesseract.js` غير مناسب للخادم كخيار أول** للتقارير العربية المعقدة (حجم أوزان `ara.traineddata`، بطء WASM، وضعف الجداول مقارنة بـ `PaddleOCR`/`Surya`)، كما أن استدعاء نموذج رؤية AI خارجي على صور فيها بيانات طلاب مقيد بسياسة `ai-data-policy.ts`.

### القرار
- **قبول مبدأ «القراءة الرقمية أولاً (`pdfjs-dist` داخل Node في الإنتاج أو Poppler في Linux) مع إثبات المنشأ `(page, x, y, rawText)`** عند بناء مساعد التقارير (المرحلة 6) — مع تجربة `pdfjs-dist` رسميًا في دفعة المرحلة 6 بعد توفر بيئة npm/Linux.
- **تأجيل محرك OCR المحلي (`PaddleOCR` / `Surya` vs `tesseract.js`)** إلى مرحلة استيراد النماذج الممسوحة مع اشتراط عينة عربية ممسوحة وتأكيد ترخيص الأوزان (`PaddleOCR Apache-2.0` أولى تجاريًا من `Surya OpenRAIL-M` ذي سقف `$5M`).
- **رفض** استبدال محرك قراءة PDF الكامل بمحلل Node بدائي لعدم دعمه إعادة الترتيب البصري العربي (`UAX #9`) وجداول الخطوط المركبة.

---

## 2. التجربة (ب): فحص بنية DOCX وجدول 11–13 صفاً + RTL

### الخلفية والفجوة
تعتمد اختبارات المشروع الحالية `inspectNativeDocx` (`scripts/output-acceptance-helpers.ts:13-18`) على عدّ `<w:tbl>` واستخراج النص وفك QR فقط، ولا تفحص سلامة العلاقات (`_rels`), اتجاه الجدول (`<w:bidiVisual/>`), تكرار الترويسة (`<w:tblHeader/>`), تضمين الخطوط (`<w:embedTrueTypeFonts/>` + `.odttf`), أو تحكم تقسيم الصفوف (`<w:cantSplit/>`), كما لا تتحقق من مطابقة مخطط OpenXML (ISO/IEC 29500).

### ما جُرّب فعليًا في `%TEMP%`
1. كُتب وشُغّل سكربت مدقق بنية OpenXML باستخدام `JSZip + pngjs + jsQR` (`test_docx_validator.ts`) على **6 عينات حقيقية** من `qa-artifacts/review/` + **عينة تحكم سلبية مشوهة (`negative-control-broken.docx`)** + **عينة DOCX بخط `Cairo` مولّدة محليًا في `%TEMP%` عبر `renderReportWorkVersionDocx`**.

### النتائج الدقيقة

| العينة المفحوصة | الحجم (بايت) | علاقات مكسورة / أجزاء ناقصة | فقرات `w:bidi` / الإجمالي | جداول `<w:bidiVisual/>` + `<w:tblHeader/>` | عدد صفوف الجدول | `cantSplit` على صفوف الجدول | خطوط `.odttf` / `embedTrueTypeFonts` | فك QR | الحكم |
|---|---:|---|---|---|---|---|---|---|---:|
| `golden.docx` | 16,176 | `0 / 0` | `58 / 61 (95.1%)` | `نعم / نعم` | `13` (1 رأس + 12 شاهد) | **`0`** | `0 / false` *(Arial)* | ناجح | **PASS** |
| `rows-11.docx` | 16,266 | `0 / 0` | `56 / 59 (94.9%)` | `نعم / نعم` | `12` (1 رأس + 11 شاهد) | **`0`** | `0 / false` *(Arial)* | ناجح | **PASS** |
| `rows-12.docx` | 16,306 | `0 / 0` | `58 / 61 (95.1%)` | `نعم / نعم` | `13` (1 رأس + 12 شاهد) | **`0`** | `0 / false` *(Arial)* | ناجح | **PASS** |
| `rows-13.docx` | 16,333 | `0 / 0` | `60 / 63 (95.2%)` | `نعم / نعم` | `14` (1 رأس + 13 شاهد) | **`0`** | `0 / false` *(Arial)* | ناجح | **PASS** |
| `long-rtl.docx` | 16,768 | `0 / 0` | `104 / 107 (97.2%)` | `نعم / نعم` | `13` (1 رأس + 12 شاهد) | **`0`** | `0 / false` *(Arial)* | ناجح | **PASS** |
| `word-edited.docx` *(Word 16)* | 31,705 | `0 / 0` | **`10 / 61 (16.4%)`** | `نعم / نعم` | `13` (1 رأس + 12 شاهد) | **`0`** | `0 / false` *(Arial/Aptos)* | ناجح | **PASS** |
| `cairo-generated.docx` *(في %TEMP%)* | 163,631 | `0 / 0` | `نعم` | `نعم / نعم` | `13` | **`0`** | **`2` (`.odttf`) / `true`** | ناجح | **PASS** |
| `negative-control-broken.docx` | 95,265 | **`media/missing-ghost.png`** | `58 / 61` | **`bidiVisual=false`** | `13` | `0` | — | ناجح | **FAIL** |

### ما أخفق / الملاحظات الهندسية المكتشفة
1. **غياب `cantSplit` على صفوف جدول الشواهد (`work-version-docx-renderer.ts:158-161`):** بينما وضع المولّد `cantSplit: true` لجدول التوقيعات (`line 192`)، لم يضعه لصفوف جدول الشواهد (`cantSplitRows: 0`)، مما يسمح لـ Word/LibreOffice نظريًا بشطر صف شاهد طويل بين صفحتين.
2. **سلوك Microsoft Word عند إعادة الحفظ (`word-edited.docx`):** خفّض Word نسبة وسوم `<w:bidi/>` المباشرة داخل `<w:p>` من `95.1%` إلى `16.4%` لأن Word ينقل التنسيق الافتراضي إلى `word/styles.xml`؛ لذا أي مدقق يفترض وجود `<w:bidi/>` على كل فقرة سيعطي خطأ كاذبًا على الملفات المحررة بـ Word.
3. **حدود المدقق المبني على `JSZip`:** يتحقق من السلامة البنيوية والـ RTL والعلاقات والخطوط والـ QR على Windows دون Word/LibreOffice، لكنه **لا يكشف الخرق الدقيق لمخطط XSD (ISO/IEC 29500) مثل `OpenXmlValidator` (.NET)، ولا يقيس انقسام الصفحات الفعلي** الذي يتطلب `Microsoft Word` أو `LibreOffice Headless`.

### القرار
- **قبول فوري (كأداة تحقق CI/اختبار بالمشروع بعد بوابة المرحلة 4):** توسيع `scripts/output-acceptance-helpers.ts` بفحوص `JSZip` المجرّبة أعلاه (`bidiVisual`, `tblHeader`, سلامة `rels` والعلاقات، `.odttf` + `embedTrueTypeFonts`، وتحسين `work-version-docx-renderer.ts` بإضافة `cantSplit: true` لصفوف الشواهد).
- **تأجيل** `Microsoft Open XML SDK` (يتطلب `.NET` غير مثبت محليًا حاليًا) و`LibreOffice Headless` (يُشغّل في بيئة Linux CI/QA).

---

## 3. التجربة (ج): عزل سبب بطء/سلوك العارض في `pdf-renderer.ts`

### الخلفية والفجوة
في اختبار Linux المحاكى (`RESUME.md:22-31`, `qa-artifacts/linux-results/observations.json:44-66`, `pdf-quiet.json`), فشلت 7 حالات من 8 بمهلة بدء Chromium (`15,000 ms`) وانتهت مهلة الصفحة الأولى في الحالة الثامنة عند `15,000 ms`؛ بينما في `server/pdf-renderer.ts:15-18, 184-194, 244-246`، تُضاف روابط `fonts.googleapis.com` عبر `wrapWithFonts` وينتظر العارض `waitForNetworkIdle({ timeout: 5_000 })`.

### ما جُرّب فعليًا وفُحص في `%TEMP%`
1. قياس توليد `renderReportWorkVersionHtml` بخط `Cairo` ودمجه في `wrapWithFonts` (`test_pdf_and_fonts.ts`):
   - زمن توليد HTML في Node: **`117 ms`** (حجم HTML الخام `475,725` بايت ← بعد `wrapWithFonts`: `478,364` بايت).
   - يحتوي HTML أصلًا على **`2` قواعد `@font-face` مضمنة محليًا (`data:font/ttf;base64,...`)** للخطوط `Cairo Regular` و`Cairo Bold`.
   - مع ذلك، حقنت `wrapWithFonts` **3 روابط شبكة خارجية غير ضرورية**:
     1. `https://fonts.googleapis.com` (`preconnect`)
     2. `https://fonts.gstatic.com` (`preconnect`)
     3. `https://fonts.googleapis.com/css2?family=Cairo:...&family=Tajawal:...` (`stylesheet`)
   - وسمحت بها `ALLOWED_RENDER_HOSTS` (`pdf-renderer.ts:15-18`) في `configureSafePage`، متبوعة باستدعاء `page.waitForNetworkIdle({ idleTime: 300, timeout: 5_000 })` (`lines 192-194`).
2. محاولة تشغيل `puppeteer` و`chrome.exe` مباشرة على Windows داخل بيئة التنفيذ المعزولة (Sandbox):
   - أخفق الإطلاق فورًا برسالة نظام Windows Sandbox: `ERROR: The user name or password is incorrect.` وخلّف `lockfile` في `userDataDir` (`BrowserLauncher.js:222-229`)، مما يثبت أن بيئة التشغيل المقيدة الصلاحيات (`Restricted Token / AppContainer`) تمنع إنشاء عمليات Chromium الفرعية ما لم تُضبط صلاحيات التشغيل.
3. مطابقة نتائج `qa-artifacts/linux-results/observations.json` و`pdf-quiet.json` و`RESUME.md:76`:
   - **على Linux محاكى (QEMU TCG بدون تسريع عتادي):** استغرق بدء متصفح العارض الجاهز **`218.18` ثانية** ومتصفح الواجهة **`119.19` ثانية** (`observations.json:60-66`)، ففشلت جميع حالات البدء البارد الـ7 عند `BrowserLauncher.js:235` (`Timed out after 15000 ms while waiting for the WS endpoint URL to appear in stdout!`) — أي **قبل الوصول إلى `wrapWithFonts` أو `page.pdf` أصلاً**!
   - **على Windows عتادي (`RESUME.md:76`):** استغرق المسار كاملًا من لقطة القراءة إلى بايتات PDF شاملة بدء Chrome **`6.590` ثانية** فقط.

### تشخيص العزل (سببان منفصلان تمامًا!)
| السبب | الدليل | هل يعالجه رفع مهلة `15s` وحدها؟ | المعالجة الهندسية الصحيحة |
|---|---|---|---|
| **1) بطء الإطلاق البارد في المحاكاة / ضعف الموارد (`218.18s` تحت QEMU vs `6.59s` عتادي)** | `observations.json:60-66` + `pdf-quiet.json` (`BrowserLauncher.js:235`) | **لا** — رفع المهلة في الاختبار يخفي مشكلة التشغيل؛ في الإنتاج يجب تسخين المتصفح (`pre-warm`) عند إقلاع العامل وتشغيل CI/الاختبار على مضيف بعتاد Linux حقيقي (KVM/x86_64) مع تسجيل زمن `T0..T5` و`dumpio` عند الفشل. | تسخين متصفح العامل مسبقًا خارج مهلة أول مستخدم، وفحص `/dev/shm` والموارد. |
| **2) تسرب طلبات `fonts.googleapis.com` + `waitForNetworkIdle(5s)` رغم الخطوط المضمنة محليًا** | `pdf-renderer.ts:15-18, 192-194, 244-246` مقابل `work-version-report-renderer.ts:65-69` | **لا** — وجود روابط Google Fonts يبطئ `waitForNetworkIdle` حتى `5,000 ms` إضافية في الشبكات المحجوبة أو البطيئة، ويخالف مبدأ العزل التام للعارض. | إزالة روابط `fonts.googleapis.com` من `wrapWithFonts` في مسار `WorkVersion` (وإتاحة خيار خطوط محلية مضمنة لجميع المسارات)، وحذف `waitForNetworkIdle` بعد `document.fonts.ready` عند انعدام المصادر الخارجية. |

### القرار
- **قبول** إصلاح `wrapWithFonts` وإزالة `ALLOWED_RENDER_HOSTS` الخارجية عن مسار `WorkVersion` + إضافة توقيت مراحل العارض (`T0 launch → T1 newPage → T2 setContent → T3 fonts.ready → T4 pdf`) + تسخين متصفح العامل في الإنتاج (بعد بوابة المرحلة 4).
- **رفض** رفع `timeout: 15_000` كحل وحيد دون معالجة بيئة المحاكاة والتسخين المسبق.

---

## 4. التجربة (د): نموذج مدقق فروق حتمي للمعايير السعودية

### الخلفية والفجوة
توجد في الكود 4 حزم معايير/تقييم (`saudi-teacher-eval-7`، `saudi-teacher-performance-11`، `saudi-teacher-standards-11`، `etec-school-accreditation-10` و`self-evaluation.ts` بـ48/51 مؤشرًا)، مع تعارض موثق أمام نسخة متداولة منسوبة لـ ETEC 2026 (`49/52` مؤشرًا وتصادم مفاتيح `2-1-1-9` و`4-1-1-1..4` — `13_CORE_JOURNEYS.md:57-69`). لا توجد أداة آلية تتحقق من الفروق قبل أي تحديث لائحة.

### ما جُرّب فعليًا في `%TEMP%`
شُغّل نموذج مدقق فروق حتمي (`test_standards_diff.ts` باستخدام `zod` وبيانات المشروع الحقيقية من `shared/saudi-standards-packs.ts` و`shared/self-evaluation.ts`) على زوجين:
1. **الزوج 1 (نموذج أداء المعلم): `saudi-teacher-eval-7@2026.1` (7 بنود) مقابل `saudi-teacher-performance-11@moe-ed2` (11 بندًا):**
   - النتيجة: `explicitly_mapped: 4` (`SA-TEACHER-PERF-01/02/03/06` بأوزان ثابتة 10%)، `weight_changed: 3` (`04/05/07` من `20% → 10%` مع تنبيه مراجعة بشرية `requiresHumanReview: true`)، `added: 4` (`08/09` بـ 5% و`10/11` بـ 10%)، ومجموع الأوزان `100%` في كليهما.
2. **الزوج 2 (التقويم الذاتي المدرسي): `etec-school-accreditation-2026-v2` (48 حكومي / 51 إجمالي) مقابل عينة `etec-49-52-sample` (49 حكومي / 52 إجمالي):**
   - النتيجة:
     - كشف **`formatting_only: 1`** على `1-1-1-1` (اختلاف همزة/نقطة ختامية فقط → `autoMigrateAllowed: true` دون تغيير النطاق).
     - كشف **`key_semantic_collision: 2`** على `2-1-1-9` (تشابه Jaccard = `0.20`: مهارات رقمية ← دافعية التعلم) وعلى `4-1-1-1` (تشابه Jaccard = `0.00`: تنظيم المبنى للعدد/العمر ← المواصفات والخدمات المساندة) → **`autoMigrateAllowed: false`** مع حظر النقل الآلي للشواهد!
     - كشف **`added: 1`** (`1-5-1-1` حقوق المتعلم وحمايته؛ ارتفاع الحكومي `48 → 49`) مع ثبات لقطة العام السابق (`historicalCyclePreserved: true`، يبقى مقامها `48` ولا يُحسب `1-5-1-1` نقصًا بأثر رجعي).

### ما أخفق وحدود النموذج
- الاعتماد على معامل Jaccard فقط لا يكتشف تغيرًا دلاليًا دقيقًا في كلمة واحدة مثل تغيير عتبة أو فئة مستهدفة عندما تتشابه 90% من الكلمات (مثلاً: «للمرحلة الابتدائية» ← «لجميع المراحل»)؛ لذا يلزم إبقاء فئة `title_or_scope_changed` (`Jaccard < 1.0`) لمراجعة المختص البشري قبل اعتماد الربط.

### القرار
- **قبول فوري كأداة تحقق/مهارة تشغيلية للفريق (`scripts/check-standards-diff.ts` بعد بوابة المرحلة 4)** عند كل تحديث في `shared/saudi-standards-packs.ts` أو `shared/self-evaluation.ts`.

---

## 5. جدول التوصية النهائي لكل مرشح (ملخص القرار)

| الفجوة | المرشح والمصدر | أين جُرّب | نتيجة قبل / بعد | ما أخفق | القرار وسببه |
|---|---|---|---|---|---|
| **1. قراءة PDF عربي رقمي + `8/12` مع منشأ القيمة** | **1أ) `pdfjs-dist`** ([npm `pdfjs-dist`](https://www.npmjs.com/package/pdfjs-dist) · Apache-2.0) / **Poppler `pdftotext`** (GPL-2+) | Poppler على `golden.pdf` (`golden-text.txt`) + محلل Node `zlib` في `%TEMP%` على `golden.pdf` و`edu-forms` و`jsPDF 8/12` و`jsPDF image-only` | **قبل:** لا يوجد مستخرج PDF بموضع في التطبيق.<br>**بعد:** Poppler استخرج النص العربي السليم و`78%`؛ ومحلل Node أثبت استخراج `8/12` مع `(objId, x, y)` وكشف PDF الصوري (`0` نصوص). | تعذر تثبيت `pdfjs-dist` في `%TEMP%` لعزل الشبكة؛ ومحلل Node النقي أخرج حروف العرض المعكوسة دون `UAX #9`؛ وملف `edu-forms` احتوى رموز `ToUnicode` مشوهة. | **قبول `pdfjs-dist` للتجربة والتبني في المرحلة 6** (مع Poppler كمرجع Linux) لقراءة النص الرقمي وإثبات المنشأ قبل استدعاء AI/OCR. |
| **1. OCR للمسح الضوئي العربي** | **1ب) `PaddleOCR`** (`Apache-2.0`) vs **`Surya`** (`OpenRAIL-M`) vs **`tesseract.js`** (`Apache-2.0`) | فحص متطلبات البيئة والترخيص والحاجة على PDF صوري في `%TEMP%` | كشف آلي لـ PDF الصوري الفارغ من النصوص (`requiresOcrFallback: true`). | `tesseract.js` و`tesseract` غير متاحين محليًا في بيئة العزل؛ وأوزان `tesseract` أضعف مع الجداول العربية، بينما يتطلب `PaddleOCR` خدمة Python. | **تأجيل** حتى استقرار القراءة الرقمية في المرحلة 6؛ مع ترجيح **`PaddleOCR`** (`Apache-2.0`) على `Surya` (`OpenRAIL-M`) عند إضافة OCR. |
| **2. فحص بنية DOCX وجدول 11–13 صفاً + RTL** | **2أ) `JSZip` OpenXML Validator** (`jszip@3.10.1` MIT، مدمج بالمشروع) | `%TEMP%` على `golden`, `rows-11/12/13`, `long-rtl`, `word-edited`, `cairo-generated`, و`broken.docx` | **قبل:** فحص `inspectNativeDocx` البسيط فقط.<br>**بعد:** كشف آلي لـ `bidiVisual`, `tblHeader`, سلامة `rels`, `.odttf`, `QR`، وكشف العينة المشوهة؛ ورصد `cantSplitRows: 0` وهبوط `w:bidi` المباشر إلى `16.4%` بعد حفظ Word. | لا يتحقق من XSD الكامل ولا التخطيط الفعلي للصفحات كـ Word/LibreOffice. | **قبول فوري بعد البوابة** لإدماجه في اختبارات القبول الآلية + إضافة `cantSplit: true` لصفوف جدول الشواهد. |
| **2. تحقق XSD + تخطيط صفحات DOCX** | **2ب) `OpenXmlValidator` (.NET MIT) + `LibreOffice Headless` (MPL-2.0)** | تدقيق توفر البيئة (`dotnet` و`soffice` غير موجودين على Windows host؛ LibreOffice مختبر بـ Linux lab) | — | غير متوفرين على بيئة Windows الحالية. | **تأجيل لخط أنابيب Linux CI** (استمرار استخدام LibreOffice في Linux + Word البشري عند القبول النهائي). |
| **3. بطء/مهل العارض في `pdf-renderer.ts`** | **3) إزالة `fonts.googleapis.com` من `wrapWithFonts` + تسخين متصفح العامل + تتبع `T0..T5`** | تحليل `pdf-renderer.ts` + قياس `work-version-report-renderer.ts` (`117ms`, 2 `@font-face` مضمنة) + `observations.json` (`218.18s` QEMU vs `6.59s` عتادي) | **قبل:** `wrapWithFonts` يضيف 3 روابط Google Fonts و`waitForNetworkIdle(5s)` رغم تضمين الخطوط محليًا.<br>**بعد:** عزل سببين منفصلين (طلبات الخطوط الخارجية vs بطء إطلاق QEMU عند `15s`). | إطلاق Chromium داخل بيئة Windows sandbox الحالية أُوقف بصلاحيات الـ token (`user name or password is incorrect`). | **قبول الإصلاح المزدوج** (إزالة Google Fonts عن `WorkVersion` + تسخين العامل وقياس Linux عتادي)؛ و**رفض** الاكتفاء برفع المهلة. |
| **4. تدقيق فروق المعايير السعودية** | **4) مدقق فروق حتمي (`TypeScript + Zod`)** | `%TEMP%` على بيانات الكود الحقيقية (`7 vs 11` معلم + `48/51 vs 49/52` ETEC) | **قبل:** لا يوجد فحص آلي للفروق.<br>**بعد:** فرز حتمي لـ `formatting_only`, `weight_changed`, `key_semantic_collision` (`2-1-1-9`, `4-1-1-1`), `added` مع بقاء دورات العام السابق سليمة. | تشابه Jaccard لا يغني عن المراجعة البشرية عند تغير كلمة شرطية في الصياغة. | **قبول فوري بعد البوابة** كأداة تدقيق وحماية ترحيل (`scripts/` + اختبار وحدة). |
| **5. مهارة متكررة للفريق** | **5) مهارة `sers-output-and-standards-gate`** (`.agents/skills/.../SKILL.md`) | — | — | محظور إنشاؤها في المستودع قبل اجتياز بوابة المرحلة الرابعة. | **تأجيل إلى ما بعد بوابة المرحلة 4** (وفق تعليمات `SERS_Agent_Brief_AR.md`). |

# مصفوفة التتبع الثنائية الاتجاه والأرقام والمقامات الدقيقة — المرحلة 3 (`traceability_matrix_r01_r22.md`)

**تاريخ الإعداد:** 2026-11-27  
**المصادر المقروءة والتحقق:**  
- خط الأساس في المستودع: `main` @ `571ef663` + الـworktree المحلي `codex/sers-core-acceptance-20261126` @ `3d6177c` / `20c35d8c` (`RESUME.md`)  
- `REQUIREMENT_IMPLEMENTATION_MATRIX.md`، `docs/vnext/01_REQUIREMENTS_TRACEABILITY.md`، `docs/vnext/03_DECISION_REGISTER.md` (`D001–D025`, `O001–O012`)  
- `docs/vnext/05_CONVERSATION_REQUIREMENTS_HARVEST.md` (`C-001–C-020`, `CONV-01–12`)  
- `docs/vnext/06_REUSE_CATALOGUE_AND_SCOPE_FILTER.md`  
- `qa-artifacts/catalog/entries.json` و`client/src/lib/data.ts` (87 بطاقة في 13 قسماً)  
- `SERS_Handoff_2026-11-23/sources/historical/SERS_Requirements_Coverage_2026-10-08.md` و`SERS_Integrated_Audit_2026-10-06.md`  
- `r01_r22_sources.md` و`saudi_standards_audit.md` و`catalog_87_audit.md`

> **قاعدة فض التشابك (`Namespace Rule`):**  
> - `R01–R22` هنا هي معرفات **سجل التدقيق المتكامل والمصالحة** (`Reconciliation:R01–R22`). تختلف عن `Blueprint:R01–R12` وعن `A-023/025 R01–R06`.  
> - **لا تُجمع أعداد السجلات المتداخلة** (`R01–R22` + `C-001–C-020` + `CONV-01–12` + `P0-001–035` + `A-001–027`) في رقم واحد؛ كل سجل يُحسب بمقامه الفريد الخاص، ونسبة الإنجاز المعلنة تُفصل صراحةً بين **المرشح الحالي** و**البرنامج الكلي**.

---

## 1. ملخص الأرقام والمقامات الدقيقة (المرشح الحالي مقابل البرنامج الكلي)

### 1.1 جدول الحساب الموحّد لكل سجل فريد (`As of 2026-11-27`)

| السجل الفريد | الإجمالي (المقام) | مكتمل مثبت | جزئي | غير منفذ | مؤجل (ملزم) | محجوب (بقرار/مصدر) | مستبعد بقرار موثق | نسبة المكتمل المثبت (من المقام الملزم) |
|---|---|---|---|---|---|---|---|---|
| **متطلبات النواة والمنصة (`R01–R22`)** — على البرنامج الكلي | **22** | **6** | **15** | **0** | **0** | **1** (`R13/O001`) | **0** *(الاستبعادات مدمجة داخل قيد `R01`)* | **`6 / 22` (`27.3%`)** *(+ `15/22` جزئي = `95.5%` قيد العمل الفعلي)* |
| **متطلبات دلتا المحادثات المتكررة (`C-001–C-020`)** | **20** | **6** | **13** | **0** | **1** (`C-019` تطبيق أصلي) | **0** | **0** | **`6 / 20` (`30.0%`)** |
| **دلتا المتطلبات التكميلية (`CONV-01–CONV-12`)** | **12** | **6** | **5** | **1** (`CONV-12` UAT بشري) | **0** | **0** | **0** | **`6 / 12` (`50.0%`)** |
| **بطاقات الكتالوج الـ 87 (`data.ts` / `entries.json`)** | **87** | **9** (`server`) | **13** (`5 partial + 8 local`) | **18** (`planned` ضمن النطاق) | **0** | **46** (`catalog` بانتظار `O001`) | **1** (`12-6` تصدير نور المباشر بدون إذن `R5/ADJ-07`) | **`9 / 86` الملزم (`10.5%`)** *(أو `22 / 86` مفعّلة جزئياً/كلياً = `25.6%`)* |
| **بطاقات مواصفات الوثائق في المرحلة 3 (`document_spec_cards.md`, 30 وثيقة فريدة ضمن 25 بطاقة)** | **30** | **0** *(كلها تحتاج UAT أو استكمال مرحلة 6/7)* | **12** (`SE-CYCLE`, `SE-IMPROVE`, `TCH-EVID`, `PORT-ACH`, `MTG-MINUTES`, `DIAG-PLAN`, `PRG-REPORT`, `RES-PLC`, `EXAM-SPEC`, `GRADE-ANALYZE`, `CERT-BATCH`, `SUP-VISIT`) | **18** (`SCH-OPERATE`, `ORD-ASSIGN`, `DEV-IND`, `DIAG-PAIR`, `NAFS-PLAN`, `TRN-KIT`, `SURV-POLL`, `PLAN-CURR`, `SCH-CAL`, `WAIT-DUTY`, `BEH-CASE`, `OBS-CHILD`, `SPED-IEP`, `ADM-CORR`, `LAB-INV`, `LRC-INV`, `GIFT-NOM`, `SAFE-LOG`) | **0** | **0** | **0** *(الأنظمة المجاورة مفصولة أدناه)* | **`0 / 30` (`0%`) مكتمل كلياً** *(+ `12 / 30` جزئي = `40.0%` قيد العمل الفعلي)* |
| **الأنظمة المجاورة المعلنة كقرار نطاق (`SCOPE-ADJ`: `ADJ-01..07`)** | **7** | **0** | **0** | **0** | **2** (`ADJ-05` التطبيق الأصلي، `ADJ-06` متعدد البائعين) | **0** | **5** (`ADJ-01` LMS، `ADJ-02` دفتر الدرجات، `ADJ-03` بوابة الطالب/ولي الأمر، `ADJ-04` الجدول الآلي، `ADJ-07` التكامل الحكومي المباشر بلا تفويض) | خارج مقام النواة الإلزامي بقرار موثق (`R5/D004`) |

### 1.2 التفصيل الدقيق: المرشح الحالي مقابل البرنامج الكلي (مع تعديل دقيق لعدّ الوثائق)
لتوحيد المقام بدقة حسابية لا لبس فيها:

1. **مقام المرشح الحالي (`Current Candidate`: `codex/sers-core-acceptance-20261126` @ `20c35d8` / `3d6177c`):**
   - **النطاق المستهدف في هذا المرشح (المرحلة 5 — نواة التقارير والشواهد والمراجعة والتقويم الداخلي وإصلاحات خط الأساس):** يغطي المتطلبات النووية الـ12 الأكثر ارتباطاً بالنواة (`R02, R04, R07, R08, R10, R12` مكتملة مثبتة آلياً + `R03, R05, R06, R09, R11, R14, R15, R17, R18, R19, R20, R21, R22` جزئية).
   - **مكتمل مثبت آلياً في المرشح الحالي:** **`6 / 22`** من `R01–R22` (`27.3%`)، أو **`6 / 10`** من حزم النواة المباشرة التي لا تتطلب استضافة حية أو UAT بشرياً أو مراحل 6–8 (`R02, R04, R07, R08, R10, R12` مقابل `R03, R05, R09, R11` غير المغلقة بالكامل محلياً) = **`60.0%`**.
   - **في كتالوج الـ 87 بطاقة:** `9` بطاقات سحابية تعمل من MySQL (`3-1..3-9`)، و`13` أداة جزئية/محلية (`1-1`, `2-1`, `4-1`, `5-1`, `6-1`, `7-1`, `7-2`, `8-1..8-4`, `9-1`, `13-1`)، و`46` بطاقة كتالوج محجوبة بقرار `O001`، و`18` بطاقة مخططة غير منفذة، و`1` بطاقة مستبعدة بصيغتها المباشرة (`12-6` تصدير نور).
   - **فجوات المرشح الحالي المانعة للترقية الإنتاجية:** 8 حالات مهلة باردة لعارض Chromium على Linux (`R11/R17`), فشل `promote-tested-image` على `#50` بسبب شرط والدَي الالتزام (`R22`), غياب `أمر التكليف` المستقل (`R03`), `reference_unverified` للتقويم الذاتي (`R09/O009`), وغياب OAuth/HTTPS/S3/Word/Print/QR UAT البشري (`R19/R22`).

2. **مقام البرنامج الكلي (`Full Program — R1–R5`, المراحل 1–9):**
   - **محاور البرنامج الخمسة (`R1–R5`):**
     - `R1` (المراحل 1–4: التدقيق والبحث والمواصفات وبوابة التصميم): **جزئي قيد الإتمام** (المرحلة 1 و2 منجزتان؛ المرحلة 3 هذه المخرجات؛ المرحلة 4 بانتظار المراجع المستقل).
     - `R2` (المرحلة 5: توحيد النسخة وإصلاح النواة): **جزئي متقدم** (فرع `3d6177c`/`20c35d8` نفّذ معالجات المعايير والتقويم والمراجعة، وبقي حسم البدء البارد والدمج وأمر التكليف).
     - `R3` (المرحلة 6: مساعد التقارير والشاهد الذكي والتصدير): **جزئي** (محرك `PDF r7 / DOCX r5` و`ai-admission` موجودان؛ دورة مساعد التقارير الشاملة و«أنشئ شاهداً ذكياً» التفاعلية والمزود الحي لم تُبنَ بعد).
     - `R4` (المرحلتان 7–8: استكمال وحدات المدرسة وواجهات الأدوار): **غير منفذ** (فُصّلت مواصفاته في المرحلة 3؛ التنفيذ لم يبدأ).
     - `R5` (المرحلة 9: القبول التجاري والتشغيلي): **غير منفذ** (بانتظار إغلاق `R2–R4` وقرارات `O001–O012`).
   - **بطاقات مواصفات الوثائق (في `document_spec_cards.md`, 30 وثيقة فريدة ضمن 25 عائلة وثيقة، إضافةً إلى بطاقة 26 `SCOPE-ADJ`):**
     - مكتمل بالكامل (دون أي فجوة): **0 / 30** (`0%`)
     - منفذ جزئياً: **12 / 30** (`SE-CYCLE`, `SE-IMPROVE`, `TCH-EVID`, `PORT-ACH`, `MTG-MINUTES`, `DIAG-PLAN`, `PRG-REPORT`, `RES-PLC`, `EXAM-SPEC`, `GRADE-ANALYZE`, `CERT-BATCH`, `SUP-VISIT` — `40.0%`)
     - غير منفذ (مواصفة مرحلة 7 جاهزة): **18 / 30** (`SCH-OPERATE`, `ORD-ASSIGN`, `DEV-IND`, `DIAG-PAIR`, `NAFS-PLAN`, `TRN-KIT`, `SURV-POLL`, `PLAN-CURR`, `SCH-CAL`, `WAIT-DUTY`, `BEH-CASE`, `OBS-CHILD`, `SPED-IEP`, `ADM-CORR`, `LAB-INV`, `LRC-INV`, `GIFT-NOM`, `SAFE-LOG` — `60.0%`)
     - الأنظمة المجاورة في بطاقة 26 (`ADJ-01..07`): **5** مستبعدة بقرار موثق (`ADJ-01, ADJ-02, ADJ-03, ADJ-04, ADJ-07`) + **2** مؤجلة بقرار موثق (`ADJ-05` التطبيق الأصلي، `ADJ-06` المتجر متعدد البائعين).

---

## 2. التتبع الأمامي (`Forward Traceability`): من المتطلب إلى الخدمة والدور والوثيقة والاختبار والحالة

### 2.1 مصفوفة المتطلبات الأصلية `R01–R22` (`Reconciliation:R01–R22`)

| ID | المتطلب ومصدره | الإحالات المرتبطة (`P0/A/F/D/O`) | الخدمة / المكون الفعلي في الكود | الدور والوثيقة المرتبطة | الاختبار المثبت الفعلي (`20c35d8` / `571ef66`) | الحالة في المرشح الحالي | الحالة في البرنامج الكلي والفجوة المتبقية |
|---|---|---|---|---|---|---|---|
| **R01** | منصة أعمال مدرسية + متجر + AI مترابطة؛ **لا LMS** (`S-INTEGRATED`, `S-COVERAGE`) | `P0-001/002/035`, `A-001/002`, `D001–D004`, `D011` | `App.tsx`, `Home.tsx`, `CatalogPage.tsx`, `data.ts` (13 قسماً / 87 بطاقة) | كل الأدوار (`R-01..R-14`) + `SCOPE-ADJ` | `tests/browser/catalog-entry-mysql.mts`, `server/comprehensive-ui-catalog.test.ts` | **جزئي** | **جزئي** — 65/87 بطاقة بلا تشغيل خادمي كامل؛ حراسة `ADJ-01..07` مستمرة. |
| **R02** | حساب فردي لا يشترط مدرسة (`S-INTEGRATED`, `D014`) | `P0-005`, `A-003/005/011`, `CONV-08`, `GAP-01` | `WorkHub.tsx` (`ownerType="personal"`), `InstantReportLab.tsx`, `domain-router.ts` | `R-01` المعلم الفرد؛ `PRG-REPORT`, `TCH-EVID`, `PORT-ACH` | `server/review-findings-integration.test.ts` (رحلة معلم فرد)، `tests/browser/auth-mysql.mts`, `report-editor.mts` | **مكتمل مثبت** (محلياً) | **مكتمل مثبت** (محلياً) — OAuth الحي على مضيف خارجي يتبع `R22`. |
| **R03** | عضويات مدرسية وأدوار وتكليفات متعددة مؤقتة (`S-INTEGRATED`, `D015`) | `P0-019`, `A-003/005/019`, `F02/F06`, `O002` | `account-router.ts`, `account-db.ts`, `self-evaluation-db.ts` (`committeeMembers`) | المدير، الوكلاء، اللجان؛ `ORD-ASSIGN`, `SE-CYCLE` | `server/account-integration.test.ts`, `tests/browser/account-mysql.mts`, `review-findings-integration.test.ts` | **جزئي** | **جزئي** — ينقصه نموذج **أمر التكليف المستقل (`ORD-ASSIGN`)** بتاريخ انتهاء وإنهاء تلقائي. |
| **R04** | إدخال/رفع الأصل مرة وإعادة استخدامه (`Used-in`) (`S-INTEGRATED`) | `P0-004`, `A-009/010/015`, `F18`, `O010` | `domain-db.ts` (`getAssetUsageForUser`), `AssetDeleteDialog.tsx`, `EvidenceLibrary.tsx` | كل الأدوار؛ `TCH-EVID`, `PORT-ACH`, `PRG-REPORT`, `SE-CYCLE` | `server/asset-usage.test.ts`, `review-findings-integration.test.ts` (ربط أصل واحد بعملين) | **مكتمل مثبت** | **مكتمل مثبت** — مشاركة `ShareGrant` بين مدرستين مؤجلة بـ`O010`. |
| **R05** | شواهد صور/فيديو/مستند/رابط/نص بفحص وحجر (`S-INTEGRATED`) | `P0-027/032`, `A-009/010`, `F11`, `CONV-02`, `O006` | `evidence-upload-router.ts`, `upload-scanner.ts` (ClamAV+qpdf), `private-upload-storage.ts` | كل الأدوار؛ كل الوثائق | `server/upload-scanner-integration.test.ts` (4/4 ClamAV على Linux), `upload-lifecycle-integration.test.ts`, `evidence-mysql.mts` | **جزئي** | **جزئي** — `PDF/PNG/JPEG/TXT` مثبّتة على Linux؛ الفيديو وOffice في الرفع الجديد وS3 (`O006`) مفتوحة. |
| **R06** | إنشاء/اقتراح شاهد ذكي مرتبط بالسياق والمعيار (`S-INTEGRATED`, `D006/D007`) | `P0-016/017`, `A-013`, `DELTA-05`, `CONV-03`, `O007` | `ai-contracts.ts`, `ai-data-policy.ts`, `SmartEvidenceMatrixPanel.tsx`, `shared/evidence-readiness.ts` | المعلم، المتميز، المراجع؛ `TCH-EVID`, `PRG-REPORT` | `server/ai-data-policy.test.ts`, `server/m4-improvements.test.ts`, `tests/browser/ai-safety.mts` | **جزئي** | **جزئي** — دورة «أنشئ شاهداً ذكياً» التفاعلية الكاملة والمزود الحي بالمرحلة 6. |
| **R07** | تقرير من البيانات والشواهد بهوية منفصلة (`S-INTEGRATED`, `D008`) | `P0-003`, `A-011/012/014`, `GAP-02`, `IMP-1` | `shared/report-projection.ts` (v2), `WorkReportEditor.tsx`, `work-report-draft-db.ts` | كل الأدوار؛ `PRG-REPORT`, `MTG-MINUTES`, `RES-PLC` | `server/work-report-draft-integration.test.ts`, `server/report-integrity.test.ts`, `tests/browser/report-editor.mts` | **مكتمل مثبت** | **مكتمل مثبت** (للنواة) — تعبئة قالب المدرسة المرفق ومساعد التقارير بالمرحلة 6. |
| **R08** | ملف إنجاز ديناميكي مرجعي بلا نسخ أصول (`S-INTEGRATED`) | `P0-012`, `A-012/014/015`, `F04/F18`, `GAP-05` | `shared/portfolio-projection.ts`, `server/portfolio-draft-db.ts`, `PortfolioReferencePanel.tsx` | المعلم والمتميز والوكيل والإداري؛ `PORT-ACH` | `server/m3-batch-b.test.ts`, `server/portfolio-version-guard.test.ts` | **مكتمل مثبت** | **مكتمل مثبت** (للنواة) — ينقصه رابط مشاركة انتقائي لجزء من الملف وتوحيد `/portfolio`. |
| **R09** | التقويم الذاتي المدرسي والتحسين (`S-INTEGRATED`, `D017`, `O009`) | `A-001/002/009/018`, `DELTA-04`, `O009` | `shared/self-evaluation.ts`, `server/self-evaluation-db.ts`, `SelfEvaluationPage.tsx` | المدير، فريق التقويم، المكلفون؛ `SE-CYCLE`, `SE-IMPROVE` | `server/review-findings-integration.test.ts` (M5/L9), `tests/browser/platform-modules.mts` | **جزئي** *(ومحجوب رسمياً بـ`O009`)* | **جزئي** — ينقصه مطابقة وثيقة 2026 الرسمية (`O009`) + `PDF/DOCX` مستقل + حقول وحدة/مقام التحسين. |
| **R10** | مراجعة واعتماد مرتبطان بالنسخة (`S-INTEGRATED`, `D009`, `BR01`) | `P0-011`, `A-005/018/026`, `F04–F08`, `O002`, `O008` | `server/review-output-db.ts`, `ReviewsHub.tsx` (`reassign` + `.for("update")`) | المراجع، المدير، المعدّ؛ كل وثائق المراجعة | `server/review-findings-integration.test.ts`, `server/review-output-safety.test.ts`, `tests/browser/share-mysql.mts` | **مكتمل مثبت** | **مكتمل مثبت** — تعدد المراجعين وتسلسلهم (`O002`) قرار اختياري لاحق. |
| **R11** | PDF وDOCX قابل للتحرير وروابط وQR من `WorkVersion` (`S-INTEGRATED`) | `P0-009/010/034`, `A-014/024/025`, `GAP-03`, `CONV-04/05` | `work-version-output-service.ts` (`PDF r7/DOCX r5`), `work-version-docx-renderer.ts`, `PrintQrCardDialog.tsx`, `PublicOutput.tsx` | كل الأدوار؛ كل المخرجات الثابتة | `work-version-output-integration.test.ts`, `share-mysql.mts` (Linux PDF+DOCX+QR+404), **لكن 8 حالات بدء بارد فشلت بالمهلة على Linux** | **جزئي** | **جزئي** — معالجة مهلة العارض البارد على Linux + كسر جداول 11–13 صفاً + UAT بشري لـWord والطباعة وكاميرا QR. |
| **R12** | استقلال القالب عن المحتوى وتبديله والتراجع (`S-INTEGRATED`, `D010`) | `P0-007/013`, `A-011/012/016`, `GAP-06` | `report-draft-router.ts` (`previewTemplateSwitch`, `switchTemplate`, `rollbackTemplate`), `TemplateSwitchDialog.tsx` | كل الأدوار؛ `PRG-REPORT` | `server/template-switch.test.ts`, `server/review-findings-integration.test.ts` (رحلة معلم) | **مكتمل مثبت** | **مكتمل مثبت** — تعبئة قوالب Word/PDF خارجية مرفقة من المدرسة بالمرحلة 6. |
| **R13** | المتجر: شراء واستحقاق وتطبيق واسترداد (`S-INTEGRATED`, `D018/D019`) | `P0-013–015`, `A-016/017/026`, `F15/F16`, `O001`, `O011` | `server/commerce-sandbox.ts` (`PaymentProviderAdapter`, HMAC-SHA256), `commerce-router.ts`, `Store.tsx` | الفرد، المدرسة، مدير المحتوى؛ المتجر (46 بطاقة) | `server/complete-platform-modules.test.ts`, `server/domain-integration.test.ts` (Sandbox) | **محجوب (`O001`)** | **محجوب (`O001`)** — الدفع الحي مغلق (`livePaymentsAllowed: false`)، `/store` عرض فقط بلا checkout وتطبيق قالب. |
| **R14** | سجل المعايير الرسمي بإصدارات ومصادر مؤرخة (`S-INTEGRATED`, `D016`) | `P0-006`, `A-003/004/009`, `DELTA-03`, `F17` | `shared/teacher-performance-model.ts` (`moe-ed2` 11 عنصراً), `shared/saudi-standards-packs.ts`, `standards-db.ts` | كل الأدوار؛ `TCH-EVID`, `SE-CYCLE` | `server/standards-data.test.ts`, `server/complete-platform-modules.test.ts` | **جزئي** | **جزئي** — نموذج المعلم مصحح؛ الأدوار الـ8+ في `all-jobs-standards.ts` وتقويم 2026 (`O009`) لم تُوثَّق في السجل الخادمي بعد. |
| **R15** | السنة الدراسية والأرشفة وانتقال الموظف (`S-INTEGRATED`, `O003`) | `P0-005/019`, `Blueprint:R08/UC03`, `F02` | `academic_years/terms`, `domain.work.copyToPersonal`, `hijri-school-triggers.ts` | الفرد، المدرسة؛ كل الأعمال | `server/review-findings-integration.test.ts` (`copyToPersonal`), `server/account-integration.test.ts` | **جزئي** | **جزئي** — ترحيل الأعوام الشامل وسياسة انتهاء اشتراك المدرسة (`O003` / `D019`) بانتظار قرار المالك. |
| **R16** | توسع الوحدات والدول دون تكرار المحركات (`S-INTEGRATED`, `C-020`) | `A-001/002/003/006`, `Blueprint:R12`, `CONV-01/06` | `work_items`/`content_blocks`/`assets` تجمع التقارير والإنجاز والتقويم | جميع الأدوار التخصصية (14 دوراً + 5 فرق) | `server/review-findings-integration.test.ts` | **جزئي** | **جزئي** — مواصفات 25 عائلة وثيقة أُعدت بالمرحلة 3؛ بناء وحدات الأدوار بالمرحلتين 7–8. |
| **R17** | حالات الفشل والاسترداد لكل مسار (`S-INTEGRATED`, `D023`, `F01–F20`) | `P0-033`, `A-007/026/027`, `F01–F20` | CAS، حجوزات الرفع، عزل المستأجرين، `commerce-sandbox`, `compose-backup-restore` | جميع الأدوار والمسارات | اختبارات النواة (`58/58` MySQL) وLinux (`26/26` مخزن، `25/25` عمليات) — **8 مهلة بدء بارد باقية** | **جزئي** | **جزئي** — إغلاق 8 حالات بدء بارد + تغطية الفشل للوحدات الجديدة بالمرحلتين 6–8. |
| **R18** | حماية البيانات والتصنيف والاحتفاظ والإتلاف (`S-INTEGRATED`, `O004`) | `P0-020/021/025–028`, `A-005/009/019`, `O004` | `ai-data-policy.ts`, `account.exportMyData`, `audit_logs`, `http-security.ts` | جميع المستخدمين (خاصة القاصرين `BEH-CASE`, `OBS-CHILD`, `SPED-IEP`) | `server/m2-security-remediation.test.ts`, `server/audit-log.test.ts`, `server/auth-security.test.ts` | **جزئي** | **جزئي** — سياسة وجدول الاحتفاظ والإتلاف على النسخ والمشتقات (`O004`) وحذف القاصرين في التشغيل. |
| **R19** | RTL والجوال والوصول والطباعة (`S-INTEGRATED`, `O012`) | `P0-022/023/024`, `A-008/021–025`, `GAP-07`, `DELTA-09` | `Cairo/Tajawal/Noto Kufi`, `<bdo dir="ltr">`, Radix `Dialog`, CSS RTL | جميع الأدوار (`360px/390px` + Desktop) | `server/arabic-ux.test.ts`, فحوص Chromium `320/360/390/1440px` (`account-mysql`, `report-editor`) | **جزئي** | **جزئي** — يتبقى هاتف فعلي، طابعة فعلية، قارئ شاشة (`NVDA`/`VoiceOver`), ودراسة `5+3` مستخدمين (`P0-024`). |
| **R20** | AI متعدد المزودين وحصص وتتبع إصدارات (`S-INTEGRATED`, `D020`) | `P0-016/017`, `A-006/013/017`, `F13`, `O007` | `ai-admission.ts`, `ai-admission-db.ts`, `ai-policy.ts`, `ai-data-policy.ts` | كل مسارات AI ومساعد التقارير | `server/ai-admission-integration.test.ts`, `server/ai-policy.test.ts`, `tests/browser/ai-safety.mts` | **جزئي** | **جزئي** — تشغيل مزود حي (`O007`) وتقييم 100 حالة عربية ومساعد التقارير بالمرحلة 6. |
| **R21** | حفظ وتزامن وتعارض وإصدارات واستيراد القديم (`S-INTEGRATED`) | `P0-008/021/031`, `A-004/011/012`, `F07/F09`, `DELTA-08` | `ReportDraftSession` CAS, `private-browser-storage.ts`, `restoreFromVersion`, `LegacyReportImportDialog.tsx` | كل المحررات (`WorkReportEditor` + الـ13 قسماً) | `server/reconcile-m1-contracts.test.ts`, `server/work-report-draft-integration.test.ts`, `report-editor.mts` | **جزئي** | **جزئي** — النواة الخادمية مثبّتة، لكن 8 أدوات محلية و4 جلسية في الكتالوج ما زالت خارج المزامنة الخادمية. |
| **R22** | مراقبة ونسخ احتياطية وتعافٍ وإطلاق (`S-INTEGRATED`, `O005`) | `P0-029/030`, `A-006/027`, `F20`, `O005` | `.github/workflows/*.yml`, `docs/operations/*`, `scripts/release/*` | التشغيل والدعم الفني | Linux عمليات `25/25` + استعادة `39 جدولاً / 206 سجلاً`؛ **فشل `promote-tested-image` في `#50`** | **جزئي** | **جزئي** — إصلاح شرط دمج `promote-tested-image` + مضيف HTTPS وOAuth فعلي وS3 وقياس RTO/RPO (`O005`). |

---

### 2.2 مصفوفة التكليف المحدّث `R1–R5` (`ORIGINAL_REQUEST.md` / `SERS_Agent_Brief_AR.md`)

| المحور | الوصف | ما تحقق حتى `2026-11-27` | حالة المحور وبوابة الانتقال |
|---|---|---|---|
| **R1 (المراحل 1–4)** | التدقيق المستقل قبل التعديل، دراسة السوق، مواصفات الأدوار، بوابة ما قبل البرمجة | أُنجزت المرحلة 1 (`RESUME.md`, `PROVENANCE.md`, `catalog_87_audit.md`) والمرحلة 2 (`COMPETITOR_BENCHMARK_AND_MATRIX_2026-11-24.md`)، وتُنجَز الآن المرحلة 3 (`role_index_and_upgrade_map.md`, `document_spec_cards.md`, `traceability_matrix_r01_r22.md`)؛ تتبقى المرحلة 4 (خريطة المعمارية + بوابة المراجع المستقل). | **جزئي (3/4 مراحل منجزة)** |
| **R2 (المرحلة 5)** | توحيد النسخة وإصلاح النواة (`489b712`/`3d6177c`/`20c35d8`) | نُفذت إصلاحات نموذج المعلم 11 عنصراً (`moe-ed2`)، وفصل التغطية عن التقدير الذاتي، وتعليق وسم `تميز` في التقويم الذاتي، وفحص `evidence-readiness.ts`, وإثبات `approved-v1.pdf/docx` والإبطال على Linux؛ بقي إغلاق `ORD-ASSIGN` و8 حالات بدء بارد. | **جزئي متقدم** |
| **R3 (المرحلة 6)** | مساعد التقارير الشامل، «أنشئ شاهداً ذكياً»، سلوك AI، وتصدير PDF/DOCX/XLSX/PPTX | محركا `PDF r7 / DOCX r5` وبوابة `ai-admission` موجودان؛ لكن دورة مساعد التقارير من 4 نوايا (`اكتب تقريراً`، `عبّئ نموذج المدرسة`، `انقل بيانات`، `استلهم قالب`) واختبار القبول «ورشة قراءة» لم تُبنَ بعد. | **جزئي (نواة التصدير فقط)** |
| **R4 (المرحلتان 7–8)** | استكمال وحدات المدرسة والأتمتة، والواجهات بالعربية حسب الدور | مواصفات كل الأدوار والوثائق الـ25 عائلة أُعدت في المرحلة 3؛ التنفيذ والواجهات على 360/390px لم يبدأ بعد. | **غير منفذ** (بانتظار بوابة R1/R2) |
| **R5 (المرحلة 9)** | القبول التجاري والتشغيلي والتقارير المرحلية وحدود الإذن | حدود الإذن مفعلة؛ متجر Sandbox معطل الدفع الحي (`O001`)؛ التجهيز الإنتاجي والتجربة الميدانية بانتظار إتمام `R2–R4`. | **غير منفذ** (محكوم بـ`O001–O012`) |

---

### 2.3 مصفوفة قواعد الحصاد `C-001–C-020` ودلتا `CONV-01–CONV-12`

| المعرف | البند (`05_CONVERSATION_REQUIREMENTS_HARVEST.md`) | الربط بـ `R*` / `Doc ID` | التطبيق في الكود / المواصفة | الحالة |
|---|---|---|---|---|
| **C-001** | لا تبدأ من المنافسين المشهورين فقط (سجل مستمر) | `R1` | `COMPETITOR_BENCHMARK_AND_MATRIX_2026-11-24.md` (38+ مرجعاً محلياً/خليجياً/عالمياً ورصد 26 نوفمبر) | **جزئي** (يُحدّث دورياً) |
| **C-002** | لا تنسخ منافساً واحداً (توليف نمط مترابط) | `R01`, `R16` | دمج `WorkVersion` + `SmartEvidence` + `Role Packs` + `Dual Export` | **جزئي** |
| **C-003** | منصة شاملة وقابلة للتوسع بلا إعادة بناء | `R16`, `D011` | `Work Graph` الموحد؛ وحدات الأدوار في المرحلة 7 | **جزئي** |
| **C-004** | البساطة حسب الدور لا Dashboard مزدحمة | `R03`, `CONV-01/08` | فهرس الأدوار وبنية الاكتشاف (`role_index_and_upgrade_map.md`)؛ واجهات الأدوار بالمرحلة 8 | **جزئي** |
| **C-005** | الأولوية الأولى للشواهد فالأداء فالتقارير فالتقويم فالتحسين فالتشغيل | `D017`, `R06–R09` | شواهد وأداء وتقارير وتقويم وتحسين؛ التشغيلية بالمرحلة 7 | **جزئي** |
| **C-006** | إنشاء الشاهد الذكي قدرة مركزية متعددة الوسائط | `R05`, `R06`, `TCH-EVID` | `SmartEvidenceMatrixPanel` + `evidenceUploadRouter`؛ التفاعل الذكي الكامل بالمرحلة 6 | **جزئي** |
| **C-007** | الناتج لا يبدو ذكاءً اصطناعياً رديئاً | `R06`, `R20`, `CONV-07` | `ai-contracts.ts`, `arabic-grammar.ts`; تقييم عربي حي بالمرحلة 6 | **جزئي** |
| **C-008** | التمييز بين المادة المساندة والدليل الواقعي (لا اختلاق) | `D007`, `CONV-03`, `R06` | `shared/evidence-readiness.ts`, `ai-contracts.ts` (`AI_DRAFT_RULES`) | **جزئي** |
| **C-009** | أدخل مرة واحدة وأعد الاستخدام | `R04`, `R07`, `R08` | `WorkAssetLink`, `domain.asset.usage`, `PortfolioReferencePanel` | **مكتمل مثبت** |
| **C-010** | دورة حياة SDLC كاملة دون قفز للكود | `R1`, `D025` | تسلسل المراحل 1–9 وبوابات `G0–G5` ومراجعة مستقلة | **مكتمل مثبت** |
| **C-011** | حالات الفشل والاسترداد إلزامية لكل مسار | `R17`, `D023`, `F01–F20` | تغطية `F01–F20` في النواة + بطاقات الفشل في المرحلة 3 | **مكتمل مثبت** (للنواة) |
| **C-012** | مراجعة متعددة الوكلاء والجودة والاكتمال | `R1`, `R5` | مراجعات مستقلة (`final-independent-review.md`, مستكشف/مدقق/محلل مواصفات) | **مكتمل مثبت** |
| **C-013** | لا تعلن الاكتمال بلا تحقق (`متأكد؟ افحص مرة أخرى`) | `D025`, `R1` | تصنيف صارم في `RESUME.md` و`REQUIREMENT_IMPLEMENTATION_MATRIX.md` | **مكتمل مثبت** |
| **C-014** | العربية وRTL والموبايل أولاً | `R19`, `O012` | خطوط مضمنة، `<bdo dir="ltr">`, فحص Chromium 360/390px؛ ينقصه هاتف وطابعة وقارئ شاشة | **جزئي** |
| **C-015** | Word قابل للتحرير مهم وليس PDF فقط | `R11`, `CONV-04` | `work-version-docx-renderer.ts` (`DOCX r5`), فحص Word 16 | **مكتمل مثبت** |
| **C-016** | جودة بصرية احترافية (لا تجميل قبل ثبات الرحلات) | `R19`, `R4` | التصميم الأساسي ثابت؛ High-Fi حسب الدور في المرحلة 8 | **جزئي** |
| **C-017** | المصادر الرسمية والإصدارات المؤرخة | `R14`, `O009` | إصلاح `moe-ed2` للمعلم؛ باقي الأدوار وتقويم 2026 مفتوحة | **جزئي** |
| **C-018** | الخدمات والمحتوى قابلان للإدارة دون تعديل الكود | `R12`, `R16` | `report-projection` مرن؛ تعميم نماذج الوحدات بالمرحلة 7 | **جزئي** |
| **C-019** | الويب/PWA أولاً ثم التطبيقات الأصلية | `ADJ-05`, `R5` | ويب متجاوب أولاً؛ التطبيق الأصلي مؤجل | **مؤجل بقرار موثق** |
| **C-020** | المشروع سعودي أولاً وقابل للتهيئة للدول الأخرى | `R16`, `O001` | السعودية والهجري و`SAR/15%`، بدون hard-coding مانع؛ تعميم دول لاحقاً | **جزئي** |
| **CONV-01** | `Role Pack Registry` | `R03`, `R14`, `R16` | مصفوفة 14 دوراً + 5 فرق بالمرحلة 3؛ جدول `assignments` بالمرحلة 7 | **جزئي** |
| **CONV-02** | `Evidence Type Registry` | `R05` | `PDF/PNG/JPEG/TXT` + نص + رابط؛ الفيديو وOffice معلقة | **جزئي** |
| **CONV-03** | `Supporting Material vs Execution Proof` | `R06`, `D007` | `shared/evidence-readiness.ts` + `SmartEvidenceMatrixPanel.tsx` | **مكتمل مثبت** |
| **CONV-04** | `Editable Word Output` | `R11`, `C-015` | `DOCX r5` (`work-version-docx-renderer.ts`) | **مكتمل مثبت** |
| **CONV-05** | `Document Preflight` | `R07`, `R11` | `shared/report-preflight.ts` (مدمج في PR #45) | **مكتمل مثبت** |
| **CONV-06** | `School Program Schema` | `R16`, `SCH-OPERATE` | مواصفة `SCH-OPERATE` و`PRG-REPORT`؛ التطبيق التفاعلي بالمرحلة 7 | **جزئي** |
| **CONV-07** | `Realistic Arabic Content QA` | `R11`, `R19` | `tests/fixtures/work-version-golden.ts` + عينة الضغط 37 علامة | **جزئي** |
| **CONV-08** | `Role-aware Onboarding` | `R02`, `GAP-01` | حساب فردي بلا مدرسة (`WorkHub`, `InstantReportLab`) | **مكتمل مثبت** |
| **CONV-09** | `Content Rights Registry` | `R12`, `R13` | قواعد الحقوق في `06_REUSE_CATALOGUE`؛ واجهة المتجر بانتظار `O001` | **جزئي** |
| **CONV-10** | `Brand Separation (SERS vs Upgrade/Trend)` | `R07`, `SERS §3` | فصل هوية سيرس عن هوية المدرسة وعزل «الترقية» بالكامل | **مكتمل مثبت** |
| **CONV-11** | `Competitor Verification Ledger` | `C-001`, `R1` | `COMPETITOR_BENCHMARK_AND_MATRIX_2026-11-24.md` + رصد 26 نوفمبر | **مكتمل مثبت** |
| **CONV-12** | `Human QA Before Customer Delivery` | `R19`, `R5` | إجراءات P0-024 وقارئ الشاشة والطباعة الفعلية بانتظار الإغلاق البشري | **غير منفذ** |

---

## 3. التتبع العكسي للكتالوج الـ 87 بطاقة (`Backward Traceability`: من البطاقة إلى المصدر والقرار والاختبار)

> **مصدر الجدول:** `client/src/lib/data.ts` (أسطر 48–368) + `qa-artifacts/catalog/entries.json` (87 بطاقة) + `catalog_87_audit.md`.  
> **الإجمالي:** `87` بطاقة = `9 server` (مكتمل بالنواة) + `5 partial` + `8 local` (`13` جزئي) + `46 catalog` (محجوب بـ`O001`) + `19 planned` (`18` غير منفذ مخطط + `1` مستبعد بصيغته المباشرة `12-6`).

| # | المعرف | عنوان البطاقة | القسم | حالة الكود (`entries.json`) | المسار ومكان الحفظ | مصدر الحاجة (`R*`/`C-*`/`Upgrade`) | القرار (`06_REUSE` / `03_DECISION`) | الاختبار المثبت | التصنيف في المقام |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | `1-1` | منشئ الشواهد الذكي | 1. شواهد الأداء الوظيفي | `partial` | `/performance-evidence` (`localStorage` + `IDB` + `portfolios`) | `R06`, `R14`, `C-005/006`, مجلد المعلم | `ADAPT` إلى النواة + ربط `moe-ed2` | `catalog-entry-mysql.mts` | **جزئي** |
| 2 | `1-2` | قالب ملف شواهد جاهز - معلم | 1. شواهد الأداء الوظيفي | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `C-015`, أعمال الترقية | `CONTENT` + محجوب بـ`O001` | `catalog-entry-mysql.mts` (تحقق غياب الزر) | **محجوب (`O001`)** |
| 3 | `1-3` | قالب ملف شواهد - إداري | 1. شواهد الأداء الوظيفي | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `R14`, `R-12` الإداري | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 4 | `1-4` | قالب ملف شواهد - موجه | 1. شواهد الأداء الوظيفي | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `R14`, `R-06` الموجه | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 5 | `1-5` | قالب شواهد Google Sites | 1. شواهد الأداء الوظيفي | `catalog` | كتالوج غير منشور (`store`, 39 ر.س) | `R13`, طلبات سوق المعلمين | `CONTENT` / مراجعة حقوق | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 6 | `2-1` | منشئ ملف الإنجاز الذكي | 2. ملف الإنجاز | `local` | `/portfolio` (`privateLocalStorage` فقط + PDF) | `R08`, `C-009`, مجلد التميز | `ADAPT` وربطه بـ`PortfolioReferencePanel` | `catalog-entry-mysql.mts` | **جزئي** |
| 7 | `2-2` | قالب ملف إنجاز - تصميم عصري | 2. ملف الإنجاز | `catalog` | كتالوج غير منشور (`store`, 35 ر.س) | `R12`, `R13`, `PORT-ACH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 8 | `2-3` | قالب ملف إنجاز - تصميم كلاسيكي | 2. ملف الإنجاز | `catalog` | كتالوج غير منشور (`store`, 35 ر.س) | `R12`, `R13`, `PORT-ACH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 9 | `2-4` | قالب ملف إنجاز Google Sites | 2. ملف الإنجاز | `catalog` | كتالوج غير منشور (`store`, 45 ر.س) | `R13`, طلبات السوق | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 10 | `2-5` | قالب ملف إنجاز PowerPoint | 2. ملف الإنجاز | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, التعليم المثمر/الترقية | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 11 | `3-1` | منشئ التقارير الذكي | 3. التقارير والمراجعة | `server` | `/reports` (`WorkHub` + MySQL `work_items`) | `R07`, `R21`, `C-005` | `KEEP + HARDEN` | `catalog-entry-mysql.mts`, `report-editor.mts` | **مكتمل بالنواة** |
| 12 | `3-2` | تقرير توثيق نشاط/فعالية | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `PRG-REPORT`, `C-009` | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 13 | `3-3` | تقرير تعليمي | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `PRG-REPORT` | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 14 | `3-4` | تقرير تطبيق استراتيجية تدريس | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `TCH-EVID` البند 04 | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 15 | `3-5` | تقرير مجتمعات التعلم المهنية | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `RES-PLC`, `TCH-EVID` البند 02 | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 16 | `3-6` | تقرير تبادل الزيارات | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `RES-PLC`, `SUP-VISIT` | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 17 | `3-7` | تقرير ورشة عمل | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `PRG-REPORT`, `SERS §6` | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 18 | `3-8` | البحث الإجرائي | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `RES-PLC`, المعلم المتميز | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 19 | `3-9` | بحث الدّرس | 3. التقارير والمراجعة | `server` | `/reports?prefillTitle=...` (MySQL + PDF/DOCX/QR) | `R07`, `RES-PLC`, المعلم المتميز | `KEEP + HARDEN` | `catalog-entry-mysql.mts` (`reopenedFromServer: true`) | **مكتمل بالنواة** |
| 20 | `3-10` | قوالب تقارير جاهزة | 3. التقارير والمراجعة | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R12`, `R13` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 21 | `4-1` | صانع الشهادات التفاعلي | 4. صانع الشهادات | `local` | `/certificates` (ذاكرة React فقط + PDF) | `R16`, `CERT-BATCH`, `SERS §3` | `ADAPT` + ربط كشوف Excel | `catalog-entry-mysql.mts`, `certificate-builder-*.test.ts` | **جزئي** |
| 22 | `4-2` | حزمة شهادات شكر وتقدير | 4. صانع الشهادات | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R13`, `CERT-BATCH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 23 | `4-3` | حزمة شهادات تخرج | 4. صانع الشهادات | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R13`, `CERT-BATCH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 24 | `4-4` | حزمة شهادات المناسبات | 4. صانع الشهادات | `catalog` | كتالوج غير منشور (`store`, 15 ر.س) | `R13`, `CERT-BATCH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 25 | `4-5` | حزمة شهادات تدريبية | 4. صانع الشهادات | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R13`, `CERT-BATCH` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 26 | `5-1` | منشئ السيرة الذاتية الذكي | 5. السيرة الذاتية الذكية | `local` | `/smart-cv` (`privateLocalStorage` + PDF + AI) | `R01`, كتالوج SERS المبكر | `KEEP` كأداة معزولة أو `ADAPT` | `catalog-entry-mysql.mts` | **جزئي** |
| 27 | `5-2` | قالب سيرة ذاتية عصري | 5. السيرة الذاتية الذكية | `catalog` | كتالوج غير منشور (`store`, 15 ر.س) | `R13` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 28 | `5-3` | قالب سيرة ذاتية أكاديمي | 5. السيرة الذاتية الذكية | `catalog` | كتالوج غير منشور (`store`, 15 ر.س) | `R13` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 29 | `6-1` | منشئ الخطط العلاجية والإثرائية | 6. الخطط العلاجية والإثرائية | `local` | `/treatment-plans` (ذاكرة React فقط + PDF) | `R16`, `DIAG-PLAN`, `TCH-EVID` 05 | `MODULE` فوق `DIAG-PAIR` بالمرحلة 7 | `catalog-entry-mysql.mts` | **جزئي** |
| 30 | `6-2` | حزمة خطط علاجية جاهزة | 6. الخطط العلاجية والإثرائية | `catalog` | كتالوج غير منشور (`store`, 25 ر.س) | `R13`, `DIAG-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 31 | `6-3` | حزمة خطط إثرائية جاهزة | 6. الخطط العلاجية والإثرائية | `catalog` | كتالوج غير منشور (`store`, 25 ر.س) | `R13`, `DIAG-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 32 | `6-4` | حزمة خطط IEP | 6. الخطط العلاجية والإثرائية | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `SPED-IEP` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 33 | `6-5` | خطط دعم السلوك الإيجابي | 6. الخطط العلاجية والإثرائية | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R13`, `BEH-CASE`/`BEH-TRAIN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 34 | `7-1` | منشئ الاختبارات الذكي | 7. منصة الاختبارات الذكية | `local` | `/exams` (`privateLocalStorage` + `online_exams` + PDF) | `R01`, `EXAM-SPEC` (حدود `R5`) | `ADAPT` بحدود `EXAM-SPEC` (لا LMS) | `catalog-entry-mysql.mts`, `online-exam-*.test.ts` | **جزئي** |
| 35 | `7-2` | جدول مواصفات اختبار | 7. منصة الاختبارات الذكية | `local` | `/exams` (يفتح نفس `/exams` بلا شاشة مستقلة) | `R16`, `EXAM-SPEC` | `MODULE` (شاشة مواصفات مستقلة) | `catalog-entry-mysql.mts` | **جزئي** |
| 36 | `7-3` | نافس - اللغة العربية | 7. منصة الاختبارات الذكية | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `NAFS-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 37 | `7-4` | نافس - الرياضيات | 7. منصة الاختبارات الذكية | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `NAFS-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 38 | `7-5` | نافس - العلوم | 7. منصة الاختبارات الذكية | `catalog` | كتالوج غير منشور (`store`, 29 ر.س) | `R13`, `NAFS-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 39 | `7-6` | حزمة نماذج اختبارات جاهزة | 7. منصة الاختبارات الذكية | `catalog` | كتالوج غير منشور (`store`, 25 ر.س) | `R13`, `EXAM-SPEC` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 40 | `8-1` | محلل النتائج التفاعلي | 8. تحليل النتائج والتصحيح الآلي | `partial` | `/grade-analysis` (ذاكرة React + CSV + PDF) | `R16`, `GRADE-ANALYZE`, `DIAG-PAIR` | `ADAPT` + اقتران قبلي/بعدي | `catalog-entry-mysql.mts`, `local-csv-helper` | **جزئي** |
| 41 | `8-2` | التصحيح الآلي بالذكاء الاصطناعي | 8. تحليل النتائج والتصحيح الآلي | `partial` | `/grade-analysis` (استخراج درجات من صورة) | `R06/R20`, `EXAM-SPEC` (قيد دليل 2025) | `VERIFY/RESTRICT` (تحليل تكويني فقط لا رسمي) | `catalog-entry-mysql.mts` | **جزئي** |
| 42 | `8-3` | متابعة أداء الطلاب | 8. تحليل النتائج والتصحيح الآلي | `partial` | `/grade-analysis` (قياس واحد بلا مفتاح طالب) | `DIAG-PAIR`, `TCH-EVID` 10 | `MODULE` (`DIAG-PAIR` في المرحلة 7) | `catalog-entry-mysql.mts` | **جزئي** |
| 43 | `8-4` | تقارير التصنيف | 8. تحليل النتائج والتصحيح الآلي | `partial` | `/grade-analysis` (تصنيف قياس واحد + PDF) | `GRADE-ANALYZE`, `DIAG-PLAN` | `MODULE` في المرحلة 7 | `catalog-entry-mysql.mts` | **جزئي** |
| 44 | `9-1` | منشئ الإذاعة الذكي | 9. صانع الإذاعة المدرسية | `local` | `/school-radio` (`privateLocalStorage` + AI + PDF) | `R01`, `ACT-RADIO`, `R-08` النشاط | `ADAPT` كنوع تقرير نشاط أو `KEEP` | `catalog-entry-mysql.mts` | **جزئي** |
| 45 | `9-2` | إذاعة اليوم الوطني | 9. صانع الإذاعة المدرسية | `catalog` | كتالوج غير منشور (`store`, مجاني 0) | `R13`, `ACT-RADIO` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 46 | `9-3` | إذاعة يوم المعلم | 9. صانع الإذاعة المدرسية | `catalog` | كتالوج غير منشور (`store`, مجاني 0) | `R13`, `ACT-RADIO` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 47 | `9-4` | حزمة إذاعات مدرسية متنوعة | 9. صانع الإذاعة المدرسية | `catalog` | كتالوج غير منشور (`store`, 19 ر.س) | `R13`, `ACT-RADIO` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 48 | `10-1` | توزيع المنهج الدراسي | 10. التحضير وخطط الدروس | `planned` | غير متاح (`comingSoon`) | `PLAN-CURR`, `TCH-EVID` 06 | `MODULE` (توزيع توثيقي بلا LMS) | `catalog-entry-mysql.mts` | **غير منفذ** |
| 49 | `10-2` | الخطة الأسبوعية | 10. التحضير وخطط الدروس | `planned` | غير متاح (`comingSoon`) | `PLAN-CURR`, طلبات الترقية والروضة | `MODULE` في المرحلة 7 | `catalog-entry-mysql.mts` | **غير منفذ** |
| 50 | `10-3` | تخطيط الوحدات | 10. التحضير وخطط الدروس | `planned` | غير متاح (`comingSoon`) | `PLAN-CURR` (الروضة/المعلم) | `MODULE` في المرحلة 7 | `catalog-entry-mysql.mts` | **غير منفذ** |
| 51 | `10-4` | إعداد الدروس اليومية | 10. التحضير وخطط الدروس | `planned` | غير متاح (`comingSoon`) | `PLAN-CURR` (تحضير عمل المعلم) | `MODULE` / مراقبة حدود `ADJ-01` | `catalog-entry-mysql.mts` | **غير منفذ** |
| 52 | `10-5` | حزمة تحاضير جاهزة | 10. التحضير وخطط الدروس | `catalog` | كتالوج غير منشور (`store`, 35 ر.س) | `R13`, `PLAN-CURR` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 53 | `11-1` | خطط الفاقد التعليمي | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (25 ر.س) | `R13`, `DIAG-PLAN` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 54 | `11-2` | نماذج الإنتاج المعرفي | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `RES-PLC` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 55 | `11-3` | مبادرات مدرسية جاهزة | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `PRG-REPORT` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 56 | `11-4` | نماذج الشراكة المجتمعية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `T-05` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 57 | `11-5` | حقائب تدريبية مهنية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (39 ر.س) | `R13`, `TRN-KIT` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 58 | `11-6` | نماذج خطط تدريبية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `TRN-KIT`/`T-03` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 59 | `11-7` | نماذج دروس تطبيقية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `RES-PLC` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 60 | `11-8` | نماذج بحوث إجرائية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `RES-PLC` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 61 | `11-9` | حزمة السجلات الإدارية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (35 ر.س) | `R13`, `ADM-CORR`, `SCH-OPERATE` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 62 | `11-10` | حزمة سجلات المعلم | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (25 ر.س) | `R13`, `TCH-EVID` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 63 | `11-11` | حزمة سجلات التوجيه | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (25 ر.س) | `R13`, `BEH-CASE`, `R-06/R-07` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 64 | `11-12` | حزمة سجلات النشاط | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `PRG-REPORT`, `R-08` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 65 | `11-13` | حزمة الكشوفات والبيانات | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `GRADE-ANALYZE` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 66 | `11-14` | حزمة استراتيجيات تعليمية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (25 ر.س) | `R13`, `3-4` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 67 | `11-15` | وسائل تعليمية جاهزة | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (19 ر.س) | `R13`, `TCH-EVID` 07 | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 68 | `11-16` | حزمة الخطابات الرسمية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `ADM-CORR` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 69 | `11-17` | حزمة الأيام العالمية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `PRG-REPORT` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 70 | `11-18` | أغلفة وفواصل احترافية | 11. المتجر الرقمي | `catalog` | `/store` كتالوج غير منشور (15 ر.س) | `R13`, `13-1` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |
| 71 | `12-1` | المساعد الذكي بالذكاء الاصطناعي | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` (بطاقة معطلة؛ النظير النووي في `WorkHub` و`ai-admission`) | `R06`, `R20`, `R3` المرحلة 6 | `REBUILD AS GATEWAY` (مساعد التقارير بالمرحلة 6) | `catalog-entry-mysql.mts` | **غير منفذ** (كواجهة موحدة) |
| 72 | `12-2` | تحويل الملف إلى باركود QR | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` (النظير الفعلي في `/output/:token` و`PrintQrCardDialog`) | `R11`, `C-006` | `KEEP` في النواة لا كأداة منفصلة | `catalog-entry-mysql.mts` | **غير منفذ** (كأداة مستقلة) |
| 73 | `12-3` | إنشاء كود QR | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` (مضمّن في `InstantReportLab` و`PublicOutput`) | `R11`, `C-006` | `KEEP` في النواة | `catalog-entry-mysql.mts` | **غير منفذ** |
| 74 | `12-4` | بطاقة التواصل QR | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `R16`, الكتالوج التاريخي | `MODULE` / أداة خفيفة | `catalog-entry-mysql.mts` | **غير منفذ** |
| 75 | `12-5` | توقيع ملفات PDF | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `O008` (توقيع نظامي vs اعتماد داخلي) | `DEFER / VERIFY` تحت `O008` | `catalog-entry-mysql.mts` | **غير منفذ** |
| 76 | `12-6` | تصدير تقارير نظام نور | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `ADJ-07` (التكامل الحكومي) | **مستبعد بلا تفويض رسمي (`R5/ADJ-07`)** | `catalog-entry-mysql.mts` | **مستبعد بقرار موثق** |
| 77 | `12-7` | حاسبة النسبة الموزونة | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | كتالوج SERS التاريخي | `MODULE` ثانوي | `catalog-entry-mysql.mts` | **غير منفذ** |
| 78 | `12-8` | حاسبة التقاعد | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | كتالوج SERS التاريخي | `MODULE` ثانوي | `catalog-entry-mysql.mts` | **غير منفذ** |
| 79 | `12-9` | ضغط وتحويل الصور | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `R05` (ضغط المرفقات، نماذج تعليمية) | `KEEP` كقدرة داخل الرفع | `catalog-entry-mysql.mts` | **غير منفذ** |
| 80 | `12-10` | اختصار الروابط | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `R11` | `MODULE` ثانوي | `catalog-entry-mysql.mts` | **غير منفذ** |
| 81 | `12-11` | التقويم الدراسي | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` (البيانات موجودة في `hijri-school-triggers.ts`) | `SCH-CAL`, `R15` | `ADAPT` إلى شاشة `SCH-CAL` | `catalog-entry-mysql.mts` | **غير منفذ** |
| 82 | `12-12` | استبيان أنماط التعلم | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `SURV-POLL`, `VARK` التاريخي | `MODULE` فوق `SURV-POLL` | `catalog-entry-mysql.mts` | **غير منفذ** |
| 83 | `12-13` | الاستبانات | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | `SURV-POLL`, `SERS §3` | `MODULE` بالمرحلة 7 | `catalog-entry-mysql.mts` | **غير منفذ** |
| 84 | `12-14` | جداريات مدرسية | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` | كتالوج SERS التاريخي | `CONTENT` / أداة ثانوية | `catalog-entry-mysql.mts` | **غير منفذ** |
| 85 | `12-15` | صانع الأغلفة والفواصل | 12. الأدوات والخدمات الإلكترونية | `planned` | `/section/12` (مكرر لـ`13-1` `/covers`) | `13-1` | `MERGE` مع `13-1` | `catalog-entry-mysql.mts` | **غير منفذ** |
| 86 | `13-1` | صانع الأغلفة التفاعلي | 13. أغلفة وفواصل | `local` | `/covers` (ذاكرة React فقط + PDF) | `R01`, كتالوج SERS التاريخي | `KEEP` أداة مساندة | `catalog-entry-mysql.mts`, `cover-background.test.ts` | **جزئي** |
| 87 | `13-2` | حزمة أغلفة جاهزة | 13. أغلفة وفواصل | `catalog` | كتالوج غير منشور (`store`, 15 ر.س) | `R13` | `CONTENT` + `O001` | `catalog-entry-mysql.mts` | **محجوب (`O001`)** |

---

## 4. التتبع العكسي للمسارات والخدمات السحابية المعلنة خارج بطاقات الـ 87

| المسار / المكون المعلن | الوظيفة الفعلية | مصدر الحاجة (`R*` / `P0-*`) | القرار (`03_DECISION` / `06_REUSE`) | الاختبار المثبت الفعلي | الحالة |
|---|---|---|---|---|---|
| `/work` و`/work/:id` و`/work/:id/report` | مساحة العمل، تفاصيل العمل وفحص جاهزية الشواهد، ومحرر التقارير السحابي (`schemaVersion: 2`) + `PortfolioReferencePanel` + `TemplateSwitchDialog` | `R02, R04, R07, R08, R12, R21`, `CONV-03/05` | `KEEP + HARDEN` (`D005, D008, D010`) | `report-editor.mts`, `work-report-draft-integration.test.ts`, `m4-improvements.test.ts`, `review-findings-integration.test.ts` | **مكتمل مثبت** (للنواة) |
| `InstantReportLab` (على `/`) | تجربة فورية بدون تسجيل دخول (30 ثانية) مع معاينة A4 وQR | `R02`, `CONV-08`, منافسة `mualimhub/CraftMyPDF` | `KEEP` (`D014`) | `home-outcome-alignment`, `platform-modules.mts` | **مكتمل مثبت** |
| `/evidence` (`EvidenceLibrary`) | مكتبة الأصول السحابية، الرفع الآمن (`PDF/PNG/JPEG/TXT` + `ClamAV/qpdf`)، `Used-in`، ومصفوفة `SmartEvidenceMatrixPanel` (`moe-ed2` 11 عنصراً) | `R04, R05, R06, R14`, `D006` | `KEEP + REBUILD AGGREGATE` | `evidence-mysql.mts`, `upload-scanner-integration.test.ts`, `asset-usage.test.ts` | **جزئي** (ينقصه الفيديو/Office/S3 ومساعد الشاهد الذكي بالمرحلة 6) |
| `/self-evaluation` (`SelfEvaluationPage`) | دورة التقويم الذاتي (`48/51`, `reference_unverified`)، تفويض اللجنة، وإجراءات خطة التحسين | `R09`, `DELTA-04`, `O009`, `D017` | `MODULE` (`O009` تعليق التوصيف الرسمي) | `review-findings-integration.test.ts` (M5/L9), `platform-modules.mts` | **جزئي** (ينقصه `PDF/DOCX` مستقل وحسم `O009`) |
| `/reviews` (`ReviewsHub`) | صندوق المراجعات، اعتماد/إرجاع/رفض `WorkVersion`، إعادة الإسناد `reassign` (`BR01`) | `R10`, `F04–F08`, `O002`, `O008` | `HARDEN` (`D009`) | `review-findings-integration.test.ts`, `review-output-safety.test.ts` | **مكتمل مثبت** |
| `/output/:token` و`PrintQrCardDialog` | عرض المخرج العام/المحمي بكلمة مرور `scrypt` وإبطاله وطباعة بطاقة QR A4 | `R11`, `R18`, `F14`, `O008` | `HARDEN` (`D009`) | `share-mysql.mts` (Linux PDF+DOCX+QR+404), `public-output.mts`, `work-output-private-reader-integration.test.ts` | **جزئي** (ينقصه UAT فعلي لـWord/طابعة/كاميرا و8 حالات بدء بارد على Linux) |
| `/account` (`AccountHub`) | إدارة المدارس والعضويات والدعوات، السنوات والفصول، `copyToPersonal`، صيغة التأنيث/التذكير (`IMP-1`), و`account.exportMyData` | `R02, R03, R15, R18, R19`, `O003` | `HARDEN` (`D015`, `D019`) | `account-mysql.mts`, `account-integration.test.ts`, `review-findings-integration.test.ts` | **جزئي** (ينقصه `ORD-ASSIGN` وحسم `O003`) |
| `/notifications` (`NotificationsHub`) | إشعارات المراجعات والتفويض وقراءة idempotent | `P0-018`, `A-020`, `R16` | `MODULE` | `notification-integration` | **مكتمل مثبت** (لتنبيهات النواة) |
| `/store` (`Store.tsx`) | عرض منتجات المتجر وقائمة استحقاقاتي + عقد `commerce-sandbox` معطل الدفع الحي | `R13`, `D018`, `O001`, `O011` | `MODULE` + محجوب تجارياً بـ`O001` | `complete-platform-modules.test.ts`, `domain-integration.test.ts` | **محجوب (`O001`)** |
| `/admin`, `/admin/templates`, `/audit-log`, `/reports/legacy` | لوحة إدارة قديمة (3 تبويبات)، إدارة قوالب، سجل تدقيق، ومركز تقارير قديم | `P0-028`, `SERS_Project_Review_AR.pdf` ص 31 | `ADAPT / QUARANTINE` | `audit-log.test.ts`, `m2-security-remediation.test.ts` | **جزئي** (مسارات إدارية قديمة تحتاج حسم صلاحيات `مدير المنصة vs مدير المدرسة` وفق ص 31) |
| `/exam/:token` (`SharedOnlineExam`) | فتح ونشر اختبار إلكتروني من `ExamBuilder` | `R01`, `7-1` | `QUARANTINE` خلف `/catalog` | `online-exam-attempt.test.ts` | **جزئي** (معزول في الكتالوج) |

---

## 5. التتبع العكسي للمستودع التاريخي `anas8273/SERS` (`34` خدمة، `15` AI، `15` قسم إدارة)

> **بيان مصدر متعذر (`r01_r22_sources.md` & `catalog_87_audit.md §3`):** لم يتوفر نص `README.md` الحرفي لمستودع `anas8273/SERS` (`3ad98277`) محلياً لتعذر الاتصال الشبكي بـ`github.com` في هذه البيئة المعزولة؛ لذلك جرى التتبع استناداً إلى ما وثّقته تقارير التدقيق المحلية (`SERS_Gate0_Final_Audit_v1.0.txt`, `SERS_Project_Review_AR.pdf` ص 25 و31، `PROVENANCE.md:34`, `06_REUSE_CATALOGUE_AND_SCOPE_FILTER.md`, و`catalog_87_audit.md`).

| المجموعة التاريخية في `anas8273/SERS` | ما كان موصوفاً تاريخياً | المقابل في `sers-preview` اليوم | المصير والقرار الموثق (`D002`, `06_REUSE_CATALOGUE`) |
|---|---|---|---|
| **الخدمات التعليمية (34 خدمة)** | قوالب وسجلات تفاعلية ومخرجات للمعلم والإداري (بما فيها الشهادات والتوليد الجماعي من Excel، السيرة، الخطط، الاختبارات، الإذاعة، المحرر) | تقابلت وتوسعت في **الكتالوج ذي الـ87 بطاقة (13 قسماً)** + النواة السحابية (`/reports`, `/evidence`, `/self-evaluation`) | `ADAPT / SELECTIVE PORT`: 9 سحابية + 13 محلية/جزئية + 46 كتالوج + 18 مخططة؛ **الشهادات الجماعية من Excel** مؤجلة فوق النواة (`CERT-BATCH`). |
| **خدمات الذكاء الاصطناعي (15 خدمة)** | `AIController` أحادي بطول ~2,077 سطر لتوليد النصوص والتوصية والاختبارات والخطط والشواهد | تم استبدالها بـ`ai-admission.ts` + `ai-contracts.ts` + `ai-data-policy.ts` + `ai-policy.ts` عبر Gateway محكوم بالحصص ومنع الاختلاق (`D007/D020`) | `REBUILD AS GATEWAY` — مُنع نقل `AIController` القديم ككتلة واحدة؛ تُستكمل خدمات المساعد في المرحلة 6. |
| **لوحة الإدارة (15 قسماً)** | مسارات Laravel Sanctum لإدارة: المستخدمين، القوالب، الطلبات، الكوبونات، السحوبات، السجل، الرسائل، التصنيفات، الأقسام، التقارير، التوصيات، الأدوات التعليمية (سجلات المتابعة والتوزيعات)، والتحليلات/المناهج (`backup-before-cleanup` 8 مسارات مفقودة) | `/admin` (3 تبويبات: ملفات الإنجاز، القوالب، الإعدادات) + `/admin/templates` + `/audit-log` + ملفات منفصلة للمستخدمين والذكاء والأقسام غير مربوطة كلياً بالواجهة (`SERS_Project_Review_AR.pdf` ص 31) | **مقيد بانتظار الفرز (`06_REUSE_CATALOGUE §3.2`)**: تُستبعد **الكوبونات والسحوبات والمحافظ والإحالات وطلب القالب والتصويت عليه وتعدد البائعين ودعم اللغة الثانية** (`REJECT/DEFER`)؛ وتُفصل وظائف **مدير المنصة** عن **مدير المدرسة** قبل نقل أي قسم إداري متبقٍ. |

---

## 6. بيان المصادر المتعذرة وأثرها على التتبع (`Unavailable Sources Ledger`)

| المصدر المتعذر الوصول المباشر إليه | سبب التعذر | البديل الموثق المستخدم | الأثر وحدود الثقة |
|---|---|---|---|
| **ملف كتالوج «الترقية» ذو الـ 46 صفحة ومجلدات Drive المباشرة** (`1VTBRyi1...`, `1-uxpB5Y...`, `1Jr-BcLL...`, `1o1k4qE7...`, `1L9bJYJN...`) | روابط Google Drive خاصة مقيدة بالصلاحيات وغير متصلة بالبيئة المعزولة. | `SERS_Project_Review_AR.pdf` (ص 19–24) + `early_drive/read_*.md` (12 ملفاً) + `05_CONVERSATION_REQUIREMENTS_HARVEST.md §6`. | استُخلصت كل الأدوار والقرارات الثلاثة وطلبات التعديل والحذف؛ يبقى التحقق الحرفي من التسميات التفصيلية للمستندات الـ46 صفحة مفتوحاً عند فتح Drive. |
| **وثيقة هيئة تقويم التعليم الرسمية لإصدار 2026 الثاني (من موقع `etec.gov.sa`)** | الموقع الرسمي يعرض غلاف 2023؛ نسخة 2026 المتداولة مستضافة لدى أطراف ثالثة (`farq.ai`). | `shared/self-evaluation.ts` (`reference_unverified`) + `13_CORE_JOURNEYS.md` + `saudi_standards_audit.md §2`. | تعليق الوصف الرسمي وحظر الترحيل التلقائي للمفاتيح `O009` حتى تقديم الوثيقة المؤرخة من مصدرها. |
| **متجر ومستودع `anas8273/SERS` التاريخي (`README.md` الكامل)** | بيئة معزولة بلا اتصال شبكي مباشر بـGitHub. | `PROVENANCE.md` + `SERS_Project_Review_AR.pdf` (ص 25، 31) + `catalog_87_audit.md §3`. | جرى التطابق على مستوى القدرات الـ34/15/15؛ تفاصيل الأسماء الحرفية لبعض المسارات الـ15 في Laravel تبقى للتثبت عند توفر GitHub. |
| **مكتبة ChatGPT الخاصة (`libfile_*`) وتكليف 25 نوفمبر بنصه المستقل** | روابط جلسة شخصية تتطلب مصادقة حساب المالك؛ وسجل `Downloads` أعاد `Access is denied` لأمر استعراض المجلد. | `SERS_Handoff_2026-11-23/` (61 مصدراً مفهرساً) + `SERS_Agent_Brief_AR.md` + `SERS_Project_Review_AR.pdf` (قرئتا بالمسار الصريح). | التتبع من `R01–R22` و`C-001–C-020` و`CONV-01–12` كامل؛ ولا يُدّعى قراءة كل رسائل ChatGPT غير المفهرسة. |

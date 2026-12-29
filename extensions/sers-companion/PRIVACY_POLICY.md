# سياسة الخصوصية — جسر سيرس المرافق (SERS Companion Privacy Policy)

> آخر تحديث / Last Updated: 2026-12-29
> المرجع التنظيمي / Regulatory Alignment: نظام حماية البيانات الشخصية السعودي (SDAIA PDPL) وسياسات سوق Chrome الإلكتروني (Chrome Web Store User Data Policy).

---

## القسم الأول: الملخص باللغة العربية (متوافق مع نظام حماية البيانات الشخصية السعودي PDPL)

### 1. ما البيانات التي يعالجها الجسر؟
صُمّم **جسر سيرس المرافق (SERS Companion)** وفق مبدأ **الخصوصية بالتصميم (Privacy by Design)** وتقليل البيانات (Data Minimization) وفق المادة (11) من نظام حماية البيانات الشخصية السعودي (PDPL):
- **بلا كلمات مرور أو ملفات تعريف ارتباط للوزارات نهائياً:** لا يطلب الجسر ولا يقرأ ولا يخزّن ولا ينقل كلمات المرور أو رموز التحقق (OTP) أو رموز نفاذ أو جلسات الدخول لبوابات نور أو مدرستي أو حضوري أو فارس.
- **طمس محلي غير قابل للعكس لبيانات الطلاب والموظفين:** تُعالج أرقام الهوية الوطنية والإقامة (10 أرقام بالعربية أو الإنجليزية) وأرقام الجوال والبريد الإلكتروني وأرقام الآيبان وأسماء الطلاب **محلياً داخل متصفحك فقط** قبل مغادرة أي بايت من جهازك.
- **البيانات المرسلة إلى مساحة عملك في سيرس (`https://*.sers.sa/*`) عند النقر الصريح فقط:**
  1. صور الشواهد **بعد طمس الهويات والأسماء محلياً** وتأكيدك اليدوي.
  2. مؤشرات وأرقام إجمالية فقط (`AGGREGATES_ONLY`) دون أي أسماء أو أرقام هوية.
  3. ملخصات حضور حضوري وفارس المرمّزة برموز مؤقتة مثل `STF-001` بعد خصم الاستئذانات المعتمدة محلياً (صفر أرقام هوية خام تغادر جهازك).
  4. ملخصات تدقيق رقمية لعملية التعبئة المساعدة (عدد الحقول المتطابقة والخلايا الفارغة المحفوظة) دون نقل درجات فردية أو أسماء طلاب.
- **رمز الربط المؤقت (Pairing Token):** يُخزّن رمز الربط الموقّت (`sers_cmp_...`) الصادر من حسابك في سيرس **محلياً فقط على جهازك** (`chrome.storage.local`)، ولا يُزامن مع حساب Google أبداً (`chrome.storage.sync` غير مستخدم).

### 2. حدود الوصول والنطاقات
يعمل الجسر حصراً عند نقرك الصريح داخل اللوحة الجانبية، وفقط على النطاقات الخمسة الرسمية التالية:
- `https://schools.madrasati.sa/*`
- `https://noor.moe.gov.sa/*`
- `https://hather-ui.moe.gov.sa/*`
- `https://sshr.moe.gov.sa/*`
- `https://*.sers.sa/*`

لا يقرأ الجسر سجل التصفح، ولا يعمل على أي مواقع أخرى، ولا يتتبع نشاطك أو يستخدم أي أدوات تحليلات أو إعلانات خارجية.

### 3. حقوق صاحب البيانات والإلغاء الفوري (PDPL)
- **إلغاء الربط الفوري:** يمكنك النقر على «فصل الربط» داخل اللوحة الجانبية لحذف رمز الربط وجميع البيانات المحلية فوراً، أو إلغاء أي جهاز أو جميع الأجهزة بضغطة واحدة من صفحة `/account/companion` داخل منصة سيرس.
- **مدة صلاحية الرمز:** تنتهي صلاحية كل رمز ربط تلقائياً خلال حد أقصى 90 يوماً ما لم تقم بإلغائه قبل ذلك.
- **عدم المشاركة مع أطراف ثالثة:** لا تُباع البيانات ولا تُشارك مع أي طرف ثالث أو شبكات إعلانية أو جهات خارجية.

---

## Section 2: Privacy Policy (English — Chrome Web Store Compliance)

### 1. What Data We Collect and Process
**SERS Companion** processes only the minimum data necessary to deliver its educator-triggered features between official Saudi Ministry of Education portals (Noor, Madrasati, Hadori, Faris) and your paired SERS workspace (`https://*.sers.sa/*`):

- **Scoped SERS Pairing Token:** Created by you in your SERS account (`/account/companion`), valid for up to 90 days, and stored strictly in local browser storage on your device to authenticate your explicit sync actions.
- **Educator-Initiated Redacted Evidence Images:** Screenshots of the active supported portal tab are masked irreversibly on your device before upload so student National IDs, mobile numbers, emails, IBANs, and names are removed prior to transmission.
- **Aggregate Metrics Only (`AGGREGATES_ONLY`):** High-level numeric counts and completion rates extracted on-demand without individual student identifiers.
- **Anonymized Hadori + Faris Attendance Summaries:** National ID reconciliation between Hadori attendance records and Faris approved permissions occurs strictly locally on your device. Only aggregate counts and masked staff references (`STF-001`, `STF-002`, etc.) are transmitted to SERS — **zero raw National IDs leave your device**.
- **Assisted Pre-Fill Audit Counts:** Numeric summaries of matched rows, preserved empty cells, and confirmation status. SERS Companion never clicks Save, Submit, or Approve on any portal.

**What We NEVER Collect:**
- Portal passwords, OTPs, Nafath codes, session cookies, or government authentication credentials.
- Browsing history, tabs outside the 4 approved Ministry of Education portals, location data, health data, financial data, or personal communications.
- Analytics, ad tracking, or behavioral telemetry.

### 2. How Data Is Stored
- **Local Browser Storage Only:** Pairing tokens, SERS workspace domain preferences, and cached declarative layout rules are stored exclusively in `chrome.storage.local` on your device.
- **Ephemeral Session Storage:** Temporary workflow state (such as active pause status) is stored in `chrome.storage.session` and cleared automatically every 30 minutes or when the browser closes.
- **No Cloud Sync via Google:** This extension **never uses `chrome.storage.sync`**. No data is transmitted to Google sync servers.
- **Server-Side Storage:** Only the locally redacted evidence images, aggregate KPI records, anonymized attendance summaries, and numeric audit logs you explicitly submit are stored in your organization's SERS workspace (`https://*.sers.sa/*`).

### 3. How Data Is Used
Every data item is used exclusively for the educator-triggered feature you invoke:
- Linking masked evidence screenshots to school evaluation standards inside SERS.
- Updating school-level KPI dashboards with aggregate counts.
- Calculating suggested substitute-class schedules from anonymized staff attendance summaries.
- Recording human-confirmed assisted pre-fill audit trails.

### 4. Third-Party Services & Data Sharing
This extension does **not** use third-party analytics, advertising SDKs, or external data brokers.
- Data is **NOT** sold to third parties.
- Data is **NOT** shared with third parties.
- Data is **NOT** used for purposes unrelated to the extension's core school-administration functionality.
- Data is **NOT** used for creditworthiness, lending, or profiling.

### 5. Data Retention and User Deletion Controls
- **Immediate Local Deletion:** Click **Disconnect ("فصل الربط")** in the side panel or uninstall the extension to immediately erase all locally stored tokens and cached rules.
- **Immediate Remote Revocation:** Visit `/account/companion` in your SERS account to revoke an individual device token or revoke all devices instantly.
- **Automatic Expiration:** Pairing tokens automatically expire after at most 90 days.

### 6. Changes to This Policy
If data practices change, we will update this privacy policy, revise the "Last Updated" date above, and publish the updated policy at `https://app.sers.sa/legal/privacy` before releasing the corresponding extension version.

### 7. Contact
For privacy inquiries, PDPL data-subject requests, or security reports:
- **Email:** privacy@sers.sa
- **Portal:** https://app.sers.sa/legal/privacy

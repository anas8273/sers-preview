# دليل تغليف تطبيق SERS للجوال عبر Capacitor (`C-10` — iOS / Android)

يوثّق هذا الدليل خطوات بناء وتغليف واجهة **SERS v8.2** (`dist/public`) داخل غلاف تطبيق أصلي لنظامي **iOS** و **Android** باستخدام [`capacitor.config.ts`](../../capacitor.config.ts)، مع الحفاظ على خفّة حزمة الويب وصفر تبعيات إضافية مطلوبة في خط الإنتاج (`pnpm check` و `pnpm build`).

---

## 1. الإعدادات المعتمدة في `capacitor.config.ts`

| الإعداد | القيمة المعتمدة | الغرض |
|---|---|---|
| `appId` | `sa.sers.app` | المعرّف الفريد للتطبيق في متجر Apple App Store و Google Play |
| `appName` | `SERS - نظام التوثيق والأداء المدرسي` | الاسم المعروض على شاشة الجوال |
| `webDir` | `dist/public` | مجلد مخرجات Vite الإنتاجية المضمّنة داخل الغلاف |
| `server.androidScheme` / `iosScheme` | `https` | تشغيل WebView عبر HTTPS آمن بدون `cleartext` |
| `backgroundColor` | `#063330` | لون هوية «أخضر الدرعية» لمنع الوميض الأبيض عند الإقلاع |
| `android.allowMixedContent` | `false` | منع المحتوى المختلط حفاظاً على أمان الجلسات و PDPL |
| `server.allowNavigation` | `app.sers.sa`, `*.sers.sa`, `phet.colorado.edu` | قصر التنقل الخارجي على النطاقات الموثوقة ومعامل PhET المسموحة |

---

## 2. خطوات بناء النسخة الأصلية محلياً (على جهاز التطوير)

> [!NOTE]
> يُنفّذ التغليف الأصلي في بيئة تحتوي على **Xcode 16+** (لنظام iOS) أو **Android Studio / JDK 21** (لنظام Android). لا تحتاج خوادم الويب أو CI إلى تثبيت هذه الحزم.

```bash
# 1) بناء حزمة الويب الإنتاجية داخل dist/public
pnpm build

# 2) تثبيت أدوات Capacitor في مجلد البناء المحلي (اختياري خارج web CI)
pnpm add -D @capacitor/cli @capacitor/core @capacitor/ios @capacitor/android

# 3) إنشاء منصتي iOS و Android لأول مرة
npx cap add ios
npx cap add android

# 4) مزامنة مخرجات dist/public وملف capacitor.config.ts
npx cap sync
```

---

## 3. فتح المشروع والتوقيع والنشر

### نظام iOS (App Store / TestFlight)
```bash
npx cap open ios
```
1. تأكد من تفعيل صلاحيات **الكاميرا** (`NSCameraUsageDescription`) لمسح أوراق **SERS-OMR** ورموز **QR**، و **الميكروفون** (`NSMicrophoneUsageDescription`) للتعبئة الصوتية.
2. تأكد من دعم اتجاه **RTL** الكامل في `Info.plist` عبر إضافة `ar` إلى `CFBundleLocalizations`.
3. فعّل **Associated Domains** للنطاق `applinks:app.sers.sa` لفتح روابط `/p/board/:token` و `/p/family/:token` و `/p/student/:token` بسلاسة.

### نظام Android (Google Play)
```bash
npx cap open android
```
1. فعّل `android:supportsRtl="true"` في `AndroidManifest.xml`.
2. أضف صلاحية `android.permission.CAMERA` (بدون `uses-feature required="true"` حتى يعمل على الأجهزة اللوحية) و `android.permission.RECORD_AUDIO` حسب الحاجة.
3. ابنِ حزمة **AAB** الموقّعة (`./gradlew bundleRelease`) للرفع إلى Google Play Console.

---

## 4. ضوابط الأمان والامتثال السعودي (`PDPL` و `NCA`)

- **صفر `localStorage` خام:** يعتمد تطبيق SERS على التخزين المعزول وملفات تعريف الارتباط الآمنة (`SameSite=Lax` و `Secure`).
- **مفاتيح الذكاء الاصطناعي (`BYOG`):** تُخزَّن مشفرةً بالكامل على الخادم (`AES-256-GCM` + `HKDF`) ولا يُعاد أي مفتاح خام إلى جهاز الجوال أبداً.
- **التخزين السيادي (`O006`):** تُرفع ملفات الشواهد والوثائق إلى المنطقة السعودية السيادية (`me-central2` الدمام) مع التحقق من بصمة `SHA-256`.
- **المشاركة السلسة للوثائق:** تصدير ملفات **PDF / DOCX / XLSX / PPTX** يستخدم Web Share API و Blob Download المتوافقة مع Safari / WKWebView / Android WebView.

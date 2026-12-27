import React, { useMemo, useState } from "react";
import { BookMarked, CheckCircle2, ChevronDown, ChevronUp, CircleAlert, FlaskConical, HelpCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  MOE_RTL_RATING_SCALE_DIRECTION,
  evaluateLabReadinessGap,
} from "@shared/teacher-performance-model";
import {
  isFutureIntentOrPlanText,
  isSubstantiveExecutionText,
} from "@shared/performance-evidence-coverage";
import {
  ACTIVITY_LEADER_STANDARDS,
  COUNSELOR_STANDARDS,
  HEALTH_COUNSELOR_STANDARDS,
  KINDERGARTEN_STANDARDS,
  LAB_TECHNICIAN_STANDARDS,
  PRINCIPAL_STANDARDS,
  SPECIAL_ED_STANDARDS,
  SUPERVISOR_STANDARDS,
  VICE_PRINCIPAL_STANDARDS,
} from "@/lib/all-jobs-standards";
import type { Standard } from "@/lib/standards-data";
import {
  TEACHER_DOMAIN_COACHING_EXAMPLES,
  resolveOfficialCriterionById,
  resolveOfficialModelForJob,
  type ExtendedEvidenceItem,
} from "./evidence-lifecycle";

export interface CriterionPracticeIndicatorSpec {
  id: string;
  titleAr: string;
  keywords: readonly string[];
  gapHintAr: string;
}

export interface EvaluatedPracticeIndicator {
  id: string;
  titleAr: string;
  satisfied: boolean;
  supportingOnly: boolean;
  gapMessageAr: string | null;
}

const TEACHER_CRITERION_PRACTICES: Readonly<Record<string, readonly CriterionPracticeIndicatorSpec[]>> = {
  "std-1": [
    { id: "std1-attendance", titleAr: "الانتظام والالتزام بأوقات الدوام والحصص", keywords: ["دوام", "حضور", "انضباط", "جدول", "حصص"], gapHintAr: "وثّق انتظام الدوام أو الالتزام بجدول الحصص." },
    { id: "std1-duty", titleAr: "تنفيذ الإشراف اليومي والمناوبة المدرسية", keywords: ["إشراف", "مناوبة", "انتظار", "تكليف"], gapHintAr: "أرفق شاهدًا مؤرخًا لتنفيذ المناوبة أو الإشراف اليومي." },
    { id: "std1-homework", titleAr: "متابعة الواجبات والتكليفات وتوثيقها", keywords: ["واجب", "تكليف", "متابعة", "مدرستي"], gapHintAr: "أضف عينة متابعة واجبات وإجراءً لمعالجة التأخر." },
    { id: "std1-ethics", titleAr: "الالتزام بالأنظمة وأخلاقيات المهنة", keywords: ["أنظمة", "أخلاقيات", "تعميم", "لائحة"], gapHintAr: "وثّق التزامًا تنظيميًا أو مبادرة انضباطية موثّقة." },
  ],
  "std-2": [
    { id: "std2-plc", titleAr: "المشاركة الفاعلة في مجتمعات التعلم المهنية (PLC)", keywords: ["مجتمع", "مهني", "plc", "لقاء"], gapHintAr: "أرفق محضر لقاء PLC مؤرخًا متضمنًا التوصيات." },
    { id: "std2-visits", titleAr: "تبادل الزيارات الصفية والتغذية الراجعة", keywords: ["زيارة", "تبادل", "ملاحظة", "صفية"], gapHintAr: "وثّق بطاقة تبادل زيارة صفية مع نقاط التحسين." },
    { id: "std2-demo", titleAr: "تنفيذ درس تطبيقي أو بحث درس", keywords: ["درس تطبيقي", "بحث الدرس", "تطبيقي"], gapHintAr: "أرفق ملخص درس تطبيقي أو بحث درس مع أثره." },
    { id: "std2-sharing", titleAr: "مشاركة موارد أو خبرات مهنية مع الزملاء", keywords: ["مشاركة", "خبرات", "مورد", "ورشة"], gapHintAr: "وثّق مشاركة مورد تعليمي أو ورشة قصيرة للزملاء." },
  ],
  "std-3": [
    { id: "std3-contact", titleAr: "تواصل دوري ومنظم مع أولياء الأمور", keywords: ["ولي", "أولياء", "تواصل", "إشعار", "رسالة"], gapHintAr: "أرفق سجل تواصل منظم (بدون كشف بيانات حساسة)." },
    { id: "std3-agreement", titleAr: "خطة أو اتفاقية دعم منزلي للطالب", keywords: ["اتفاقية", "دعم منزلي", "متابعة منزلية", "خطة"], gapHintAr: "وثّق اتفاقية دعم منزلي مرتبطة بمهارة محددة." },
    { id: "std3-meeting", titleAr: "مشاركة في مجالس الآباء/الأمهات واللقاءات", keywords: ["مجلس", "لقاء", "اجتماع", "الأسرة"], gapHintAr: "أرفق ملخص مشاركة في لقاء أولياء الأمور وتوصياته." },
    { id: "std3-response", titleAr: "توثيق استجابة ولي الأمر وأثرها على التعلم", keywords: ["استجابة", "أثر", "تحسن", "ملاحظة ولي"], gapHintAr: "وثّق استجابة ولي الأمر وأثر المتابعة في تحسن الطالب." },
  ],
  "std-4": [
    { id: "std4-active", titleAr: "تطبيق استراتيجيات تعلم نشط متنوعة", keywords: ["استراتيجية", "تعلم نشط", "تعاوني", "فكر زاوج"], gapHintAr: "وثّق تطبيق استراتيجية تعلم نشط مع عينة استجابة." },
    { id: "std4-diff", titleAr: "تكييف المهمة لحاجات المتعلمين (التمايز)", keywords: ["تمايز", "متمايز", "سقالات", "تكييف", "مستويات"], gapHintAr: "أرفق شاهدًا يبيّن تكييف النشاط لمستويين أو حاجتين." },
    { id: "std4-thinking", titleAr: "تنمية مهارات التفكير العليا وحل المشكلات", keywords: ["تفكير", "استقصاء", "حل المشكلات", "ناقد"], gapHintAr: "وثّق مهمة صفية تقيس التحليل أو الاستدلال." },
    { id: "std4-impact", titleAr: "ملاحظة أثر الاستراتيجية في فهم الطلاب", keywords: ["أثر", "نتائج التطبيق", "استجابة", "بطاقة خروج"], gapHintAr: "أضف عينة استجابة طلابية مجهّلة تُثبت أثر الاستراتيجية." },
  ],
  "std-5": [
    { id: "std5-prepost", titleAr: "مقارنة قياس قبلي وبعدي قابل للتحقق", keywords: ["قبلي", "بعدي", "مقارنة", "قياس"], gapHintAr: "أرفق تحليلًا مقترنًا لقياس قبلي وبعدي." },
    { id: "std5-remedial", titleAr: "خطة علاجية للفاقد التعليمي والمتعثرين", keywords: ["علاجية", "فاقد", "متعثرين", "تدخل"], gapHintAr: "وثّق خطة علاجية مرتبطة بالمهارات غير المتقنة." },
    { id: "std5-enrichment", titleAr: "برامج إثرائية للمتفوقين والموهوبين", keywords: ["إثرائي", "متفوقين", "توسع"], gapHintAr: "أضف نشاطًا إثرائيًا موثّقًا للمتعلمين المتقدمين." },
    { id: "std5-nafs", titleAr: "متابعة التحسن في الاختبارات الوطنية (نافس)", keywords: ["نافس", "إتقان", "تحسن", "رفع"], gapHintAr: "وثّق مؤشر تحسن الإتقان أو التدريب الموجه لنافس." },
  ],
  "std-6": [
    { id: "std6-prep", titleAr: "إعداد خطط الدروس وفق نواتج التعلم", keywords: ["تحضير", "خطة", "نواتج", "أهداف", "بلوم", "5e"], gapHintAr: "أرفق خطة تعلم منظمة مرتبطة بنواتج التعلم." },
    { id: "std6-pacing", titleAr: "الالتزام بتوزيع المنهج والزمن المخطط", keywords: ["توزيع", "منهج", "زمن", "أسبوعية"], gapHintAr: "وثّق التزام توزيع المنهج وتقدم الوحدات." },
    { id: "std6-adapt", titleAr: "تعديل خطة التعلم بناءً على التقويم التكويني", keywords: ["تعديل", "تكييف", "تغذية", "تحديث الخطة"], gapHintAr: "وثّق تعديلًا فعليًا على الخطة استجابةً لنتائج الطلاب." },
    { id: "std6-align", titleAr: "مواءمة الأنشطة والواجبات مع الأهداف", keywords: ["مواءمة", "نشاط", "واجب", "ربط"], gapHintAr: "بيّن ارتباط الأنشطة الصفية والواجبات بهدف الدرس." },
  ],
  "std-7": [
    { id: "std7-madrasati", titleAr: "توظيف منصة مدرستي والأدوات الرقمية", keywords: ["مدرستي", "رقمي", "منصة", "إلكتروني"], gapHintAr: "وثّق توظيفًا فعليًا لمنصة مدرستي أو أداة رقمية." },
    { id: "std7-interactive", titleAr: "استخدام وسائط وتطبيقات تفاعلية في الحصة", keywords: ["تفاعلي", "محاكاة", "سبورة", "تطبيق", "كبسولة"], gapHintAr: "أرفق شاهد استخدام أداة تفاعلية أو محاكاة تعليمية." },
    { id: "std7-accessibility", titleAr: "مراعاة الوصول الرقمي والسلامة التقنية", keywords: ["وصول", "سلامة", "تقنية", "إتاحة"], gapHintAr: "وثّق تيسير الوصول الرقمي للطلاب دون مخالفة الخصوصية." },
    { id: "std7-effect", titleAr: "قياس أثر التقنية في مشاركة المتعلمين", keywords: ["مشاركة", "أثر", "تفاعل", "إنجاز"], gapHintAr: "أرفق مؤشر تفاعل أو استجابة طلابية للنشاط الرقمي." },
  ],
  "std-8": [
    { id: "std8-layout", titleAr: "تنظيم البيئة الصفية والأركان التعليمية", keywords: ["بيئة", "تنظيم", "أركان", "مقاعد", "فصل"], gapHintAr: "وثّق تنظيم البيئة الصفية بما يدعم التعلم النشط." },
    { id: "std8-safety", titleAr: "توفير متطلبات السلامة والوصول الشامل", keywords: ["سلامة", "آمنة", "وصول شامل", "تهيئة"], gapHintAr: "وثّق فحص السلامة الصفية وملاءمة المكان للجميع." },
    { id: "std8-climate", titleAr: "بناء مناخ صفي محفّز وإيجابي", keywords: ["محفز", "إيجابي", "مناخ", "جاذبة"], gapHintAr: "أرفق شاهدًا يبرز تهيئة مناخ تعلم آمن ومحفّز." },
    { id: "std8-resources", titleAr: "استثمار مصادر التعلم والوسائل المتاحة", keywords: ["مصادر", "وسائل", "مختبر", "لوحة"], gapHintAr: "وثّق توظيف مصادر التعلم أو الوسائل الصفية." },
  ],
  "std-9": [
    { id: "std9-routines", titleAr: "تطبيق الروتين الصفي وقواعد الانضباط بوضوح", keywords: ["روتين", "قواعد", "انضباط", "إدارة صفية"], gapHintAr: "وثّق ميثاق الصف أو الروتين الصفي المطبق." },
    { id: "std9-time", titleAr: "استثمار وقت الحصة والانتقالات بسلاسة", keywords: ["وقت", "زمن الحصة", "استثمار", "انتقال"], gapHintAr: "أرفق ما يثبت إدارة وقت التعلم الفعلي بكفاءة." },
    { id: "std9-positive", titleAr: "تعزيز السلوك الإيجابي ومعالجة التحديات تربويًا", keywords: ["سلوك", "تعزيز", "إيجابي", "معالجة"], gapHintAr: "وثّق أسلوب تعزيز إيجابي أو معالجة موقف سلوكي." },
    { id: "std9-engagement", titleAr: "إشراك جميع المتعلمين وضمان العدالة الصفية", keywords: ["إشراك", "عدالة", "مشاركة الجميع", "تفاعل"], gapHintAr: "أضف شاهدًا يبرز إشراك المتعلمين بصورة عادلة." },
  ],
  "std-10": [
    { id: "std10-skills", titleAr: "تحليل النتائج حسب المهارات والأهداف", keywords: ["تحليل", "مهارات", "مصفوفة", "تشخيص"], gapHintAr: "أرفق تحليل نتائج مصنّفًا حسب المهارات (لا المجموع فقط)." },
    { id: "std10-errors", titleAr: "رصد الأخطاء الشائعة وتصنيف أسبابها", keywords: ["أخطاء شائعة", "تشخيص", "فجوة", "صعوبات"], gapHintAr: "وثّق أبرز الأخطاء الشائعة وسببها التعليمي." },
    { id: "std10-spec", titleAr: "بناء أدوات تشخيصية وجداول مواصفات", keywords: ["جدول المواصفات", "تشخيصي", "اختبار", "معيار"], gapHintAr: "أرفق أداة تشخيصية أو جدول مواصفات مرتبطًا بالمهارات." },
    { id: "std10-action", titleAr: "ترجمة التحليل إلى قرارات تدريسية واضحة", keywords: ["قرار", "خطة متابعة", "توصيات", "إجراء"], gapHintAr: "بيّن الإجراء التدريسي المبني على نتائج التشخيص." },
  ],
  "std-11": [
    { id: "std11-formative", titleAr: "تطبيق التقويم التكويني والبنائي المستمر", keywords: ["تكويني", "بنائي", "بطاقة خروج", "سؤال"], gapHintAr: "وثّق أداة تقويم تكويني طُبّقت أثناء الحصة." },
    { id: "std11-rubric", titleAr: "استخدام سلالم التقدير وقوائم الشطب", keywords: ["سلم تقدير", "قائمة شطب", "معيار تصحيح", "مهمة أدائية"], gapHintAr: "أرفق سلم تقدير أو قائمة شطب لمهمة أدائية." },
    { id: "std11-feedback", titleAr: "تقديم تغذية راجعة وصفية وموجهة للطالب", keywords: ["تغذية راجعة", "تصحيح", "ملاحظات", "توجيه"], gapHintAr: "أضف عينة تغذية راجعة مكتوبة (مجهّلة) لمساعدة الطالب." },
    { id: "std11-selfpeer", titleAr: "تفعيل التقويم الذاتي وتقويم الأقران", keywords: ["تقويم ذاتي", "أقران", "ملف إنجاز"], gapHintAr: "وثّق استخدام بطاقة تقويم ذاتي أو تقويم أقران." },
  ],
};

const ROLE_SPECIFIC_PRACTICES: Readonly<Record<string, readonly CriterionPracticeIndicatorSpec[]>> = {
  lab_technician: [
    { id: "lab-inventory", titleAr: "حصر وجرد الأطقم الصالحة مقابل عدد المجموعات", keywords: ["جرد", "أطقم", "مجموعات", "كميات", "عجز"], gapHintAr: "وثّق سجل الكميات ومطابقة الأطقم الصالحة مع المجموعات." },
    { id: "lab-check", titleAr: "فحص التشغيل المؤرخ للأجهزة قبل التجربة", keywords: ["فحص تشغيل", "جاهزية", "أجهزة", "صيانة"], gapHintAr: "أرفق محضر فحص تشغيل مؤرخ قبل الحصة العملية." },
    { id: "lab-safety", titleAr: "تطبيق اشتراطات السلامة والمواد الكيميائية", keywords: ["سلامة", "كيميائية", "طفاية", "تخزين", "إسعاف"], gapHintAr: "وثّق فحص السلامة وتنظيم تخزين المواد المخبرية." },
    { id: "lab-contingency", titleAr: "خطة بديلة للتجارب عند وجود عجز في الأطقم", keywords: ["بديل", "عجز", "محاكاة", "معالجة"], gapHintAr: "أرفق خطة بديلة أو جدول تدوير عند نقص الأطقم." },
  ],
  health_counselor: [
    { id: "health-awareness", titleAr: "تنفيذ برامج التوعية والوقاية الصحية", keywords: ["توعية", "وقاية", "صحة", "برنامج", "ندوة"], gapHintAr: "وثّق برنامج توعية صحية مؤرخًا مع الفئة المستفيدة." },
    { id: "health-followup", titleAr: "متابعة الحالات الصحية المزمنة والطارئة بسرية", keywords: ["حالات", "متابعة", "عيادة", "سجل صحي", "إسعاف"], gapHintAr: "وثّق إحصاءً تجميعيًا لمتابعة الحالات دون كشف الأسماء." },
    { id: "health-env", titleAr: "فحص البيئة المدرسية والمقصف وسلامة المياه", keywords: ["مقصف", "بيئة", "مياه", "نظافة", "فحص"], gapHintAr: "أرفق تقرير فحص بيئي أو مقصف مؤرخ." },
    { id: "health-coord", titleAr: "التنسيق مع المراكز الصحية وأولياء الأمور", keywords: ["مركز صحي", "تنسيق", "ولي أمر", "تحويل"], gapHintAr: "وثّق محضر تنسيق صحي أو شراكة وقائية." },
  ],
  student_counselor: [
    { id: "counsel-plan", titleAr: "إعداد خطط التوجيه الطلابي الوقائية والعلاجية", keywords: ["خطة", "توجيه", "إرشاد", "وقائي", "علاجي"], gapHintAr: "وثّق خطة التوجيه الطلابي المرتبطة باحتياج المدرسة." },
    { id: "counsel-cases", titleAr: "دراسة ومتابعة الحالات السلوكية والأكاديمية بسرية", keywords: ["حالة", "سلوك", "تأخر دراسي", "رعاية"], gapHintAr: "وثّق مؤشرات متابعة الحالات بصورة مجمّعة ومجهّلة." },
    { id: "counsel-family", titleAr: "تفعيل الشراكة الأسرية لدعم الطالب", keywords: ["أسرة", "ولي", "تواصل", "اجتماع"], gapHintAr: "أرفق شاهد تنسيق أسري لدعم الحالات الطلابية." },
    { id: "counsel-impact", titleAr: "قياس أثر البرامج الإرشادية في الانضباط والتحصيل", keywords: ["أثر", "تحسن", "انضباط", "مؤشر"], gapHintAr: "وثّق مقارنة قبل/بعد لأثر التدخل الإرشادي." },
  ],
  principal: [
    { id: "prin-plan", titleAr: "بناء ومتابعة الخطة التشغيلية للمدرسة", keywords: ["تشغيلية", "خطة", "أهداف", "مؤشرات"], gapHintAr: "وثّق متابعة مؤشرات الخطة التشغيلية." },
    { id: "prin-supervision", titleAr: "الإشراف التربوي والزيارات الصفية التطويرية", keywords: ["زيارة", "إشراف", "متابعة", "تطوير"], gapHintAr: "أرفق ملخص زيارات صفية وتوصيات تطويرية." },
    { id: "prin-gov", titleAr: "حوكمة اللجان وتوزيع التكليفات ومتابعة التنفيذ", keywords: ["لجان", "تكليف", "حوكمة", "تفويض"], gapHintAr: "وثّق قرارات اللجان ومتابعة إنجاز التكليفات." },
    { id: "prin-outcomes", titleAr: "تحليل نواتج التعلم وتحسين الأداء المدرسي", keywords: ["نواتج", "نافس", "تقويم مدرسي", "تحسين"], gapHintAr: "أرفق تقرير تحليل نواتج التعلم وخطة التحسين." },
  ],
  vice_principal: [
    { id: "vp-ops", titleAr: "تنظيم العمليات اليومية والانضباط المدرسي", keywords: ["انضباط", "جدول", "إشراف", "عمليات"], gapHintAr: "وثّق سجل متابعة الانضباط والعمليات اليومية." },
    { id: "vp-follow", titleAr: "متابعة تنفيذ الخطط والبرامج التعليمية", keywords: ["متابعة", "تنفيذ", "برامج", "مبادرة"], gapHintAr: "أرفق تقرير متابعة لبرامج الشؤون التعليمية/المدرسية." },
    { id: "vp-review", titleAr: "مراجعة شواهد وتقارير الفريق وتقديم التغذية الراجعة", keywords: ["مراجعة", "تغذية", "تقرير", "دعم"], gapHintAr: "وثّق ملاحظات مراجعة وتطوير للعمل المدرسي." },
    { id: "vp-coord", titleAr: "التنسيق بين اللجان وأولياء الأمور والبيئة المدرسية", keywords: ["تنسيق", "لجنة", "ولي أمر", "شراكة"], gapHintAr: "أرفق محضر تنسيق أو مبادرة تحسين بيئي." },
  ],
  activity_leader: [
    { id: "act-plan", titleAr: "تخطيط وتنفيذ خطة النشاط الطلابي الفصلية", keywords: ["خطة", "نشاط", "مجالات", "أندية"], gapHintAr: "وثّق خطة النشاط وتفعيل الأندية الطلابية." },
    { id: "act-part", titleAr: "توسيع مشاركة الطلاب واكتشاف المواهب", keywords: ["مشاركة", "موهبة", "مسابقة", "طالب"], gapHintAr: "أرفق إحصاء مشاركة الطلاب في البرامج والمسابقات." },
    { id: "act-community", titleAr: "تفعيل المبادرات المجتمعية والتطوعية", keywords: ["تطوع", "مجتمعية", "شراكة", "مبادرة"], gapHintAr: "وثّق مبادرة تطوعية أو شراكة مجتمعية مؤرخة." },
    { id: "act-eval", titleAr: "تقويم أثر الأنشطة في المهارات والقيم", keywords: ["أثر", "تقويم", "نتائج", "استبانة"], gapHintAr: "أرفق قياس أثر الأنشطة على مهارات الطلاب." },
  ],
  special_ed: [
    { id: "sped-iep", titleAr: "إعداد وتنفيذ الخطط التربوية الفردية (IEP)", keywords: ["فردية", "خطة", "iep", "تشخيص"], gapHintAr: "وثّق بنية الخطة الفردية ومؤشرات التقدم (مجهّلة)." },
    { id: "sped-accomm", titleAr: "تطبيق التعديلات والوسائل المساندة المتخصصة", keywords: ["تعديل", "وسائل", "تكييف", "دعم"], gapHintAr: "أرفق شاهدًا لتكييف المحتوى أو استخدام وسائل مساندة." },
    { id: "sped-team", titleAr: "التنسيق مع الفريق متعدد التخصصات والأسرة", keywords: ["فريق", "أسرة", "ولي", "تعاون"], gapHintAr: "وثّق محضر تنسيق مع معلم التعليم العام أو الأسرة." },
    { id: "sped-progress", titleAr: "قياس التقدم المهاري الدوري للطالب", keywords: ["تقدم", "قياس", "إتقان", "متابعة"], gapHintAr: "أرفق رسمًا أو ملخصًا لتقدم الأهداف الفردية." },
  ],
  kindergarten: [
    { id: "kg-corners", titleAr: "تهيئة الأركان التعليمية والبيئة الآمنة للطفل", keywords: ["أركان", "بيئة", "لعب", "سلامة"], gapHintAr: "وثّق تهيئة الأركان التعليمية وتحديثها وفق الوحدة." },
    { id: "kg-obs", titleAr: "توثيق الملاحظة النمائية وملف إنجاز الطفل", keywords: ["ملاحظة", "نمائية", "ملف", "تطور"], gapHintAr: "أرفق نموذج ملاحظة نمائية مجهّلة ومؤرخة." },
    { id: "kg-daily", titleAr: "تنفيذ البرنامج اليومي (الحلقة، القصة، اللعب)", keywords: ["حلقة", "قصة", "برنامج يومي", "وحدة"], gapHintAr: "وثّق خطة وتنفيذ أنشطة الوحدة الأسبوعية." },
    { id: "kg-family", titleAr: "التواصل الداعم مع أسرة الطفل", keywords: ["أسرة", "أم", "ولي", "تواصل"], gapHintAr: "وثّق تواصلًا إيجابيًا لدعم نمو الطفل في المنزل." },
  ],
  gifted_teacher: [
    { id: "gift-id", titleAr: "رعاية الطلبة الموهوبين وتحديد احتياجاتهم الإثرائية", keywords: ["موهوب", "كشف", "احتياج", "مقياس"], gapHintAr: "وثّق خطة رعاية وتصنيف الاحتياجات الإثرائية." },
    { id: "gift-enrich", titleAr: "تقديم برامج إثرائية ومشاريع بحثية وابتكارية", keywords: ["إثرائي", "بحث", "ابتكار", "مشروع"], gapHintAr: "أرفق شاهدًا لمشروع بحثي أو برنامج إثرائي منفّذ." },
    { id: "gift-comp", titleAr: "تهيئة الطلبة للمسابقات الوطنية والدولية", keywords: ["أولمبياد", "إبداع", "مسابقة", "تأهيل"], gapHintAr: "وثّق خطة التأهيل والمشاركة في المسابقات." },
    { id: "gift-growth", titleAr: "قياس النمو الإبداعي وتوثيق المخرجات", keywords: ["نمو", "مخرج", "قياس", "أثر"], gapHintAr: "أرفق تقويم مخرج إبداعي ومؤشر تحسن." },
  ],
};

const ROLE_STANDARDS_CATALOG_MAP: Readonly<Record<string, readonly Standard[]>> = {
  principal: PRINCIPAL_STANDARDS,
  vice_principal: VICE_PRINCIPAL_STANDARDS,
  counselor: COUNSELOR_STANDARDS,
  student_counselor: COUNSELOR_STANDARDS,
  health_counselor: HEALTH_COUNSELOR_STANDARDS,
  activity_leader: ACTIVITY_LEADER_STANDARDS,
  lab_technician: LAB_TECHNICIAN_STANDARDS,
  kindergarten: KINDERGARTEN_STANDARDS,
  supervisor: SUPERVISOR_STANDARDS,
  special_ed: SPECIAL_ED_STANDARDS,
};

const LIBRARIAN_CRITERION_PRACTICES: Readonly<Record<string, readonly CriterionPracticeIndicatorSpec[]>> = {
  l_1: [
    { id: "lib-1-catalog", titleAr: "فهرسة وتصنيف مقتنيات مركز مصادر التعلم دوريًا", keywords: ["فهرسة", "تصنيف", "مقتنيات", "مصادر"], gapHintAr: "وثّق سجل فهرسة وتصنيف المقتنيات المحدّث." },
    { id: "lib-1-inventory", titleAr: "جرد العهد والأجهزة وتحديث سجل الصلاحية", keywords: ["جرد", "عهد", "أجهزة", "صلاحية"], gapHintAr: "أرفق تقرير جرد مؤرخ لعهد وأجهزة المركز." },
    { id: "lib-1-access", titleAr: "تنظيم الرفوف وإتاحة الوصول السهل للمستفيدين", keywords: ["رفوف", "تنظيم", "إتاحة", "وصول"], gapHintAr: "وثّق تنظيم القاعة وإرشادات الوصول للمصادر." },
  ],
  l_2: [
    { id: "lib-2-loan", titleAr: "تفعيل سجل الإعارة الداخلية والخارجية ومتابعة الاسترداد", keywords: ["إعارة", "استرداد", "سجل", "مستعير"], gapHintAr: "وثّق إحصاءً تجميعيًا لحركة الإعارة والاسترداد." },
    { id: "lib-2-booking", titleAr: "تنظيم جدول حجوزات الحصص للمعلمين داخل المركز", keywords: ["حجز", "حجوزات", "جدول", "حصص"], gapHintAr: "أرفق جدول حجز المركز وتفعيله للحصص." },
    { id: "lib-2-feedback", titleAr: "قياس رضا المستفيدين وتطوير خدمات المركز", keywords: ["رضا", "استبانة", "مستفيدين", "تطوير"], gapHintAr: "أرفق ملخص استبانة رضا المستفيدين وإجراءات التحسين." },
  ],
  l_3: [
    { id: "lib-3-digital", titleAr: "توظيف المصادر الرقمية والمكتبات الإلكترونية المعتمدة", keywords: ["رقمي", "مكتبة إلكترونية", "تقنية", "مصادر"], gapHintAr: "وثّق استخدام المصادر الرقمية في دعم الدروس." },
    { id: "lib-3-train", titleAr: "تقديم إرشاد تقني للمعلمين والطلاب في البحث الرقمي", keywords: ["بحث", "إرشاد", "ورشة", "تدريب"], gapHintAr: "أرفق شاهد ورشة أو إرشاد تقني للبحث." },
    { id: "lib-3-maint", titleAr: "متابعة جاهزية أجهزة العرض والاتصال داخل المركز", keywords: ["صيانة", "أجهزة", "عرض", "جاهزية"], gapHintAr: "وثّق سجل فحص جاهزية الأجهزة التقنية." },
  ],
  l_4: [
    { id: "lib-4-reading", titleAr: "تنفيذ مبادرات القراءة الحرة وتحدي القراءة", keywords: ["قراءة", "مبادرة", "تحدي", "مسابقة"], gapHintAr: "أرفق تقرير مبادرة قرائية مؤرخة مع أثرها." },
    { id: "lib-4-club", titleAr: "تفعيل أصدقاء مصادر التعلم والأنشطة الثقافية", keywords: ["أصدقاء", "ثقافي", "نشاط", "نادي"], gapHintAr: "وثّق خطة وتنفيذ أنشطة أصدقاء المركز." },
    { id: "lib-4-impact", titleAr: "توثيق أثر البرامج في رفع معدل الاستعارة والقراءة", keywords: ["أثر", "معدل", "تحسن", "نتائج"], gapHintAr: "أرفق مقارنة دورية لمعدل القراءة والاستعارة." },
  ],
};

const ADMIN_ASSISTANT_CRITERION_PRACTICES: Readonly<Record<string, readonly CriterionPracticeIndicatorSpec[]>> = {
  a_1: [
    { id: "adm-1-tasks", titleAr: "إنجاز المعاملات الإدارية اليومية وفق الأولوية والزمن", keywords: ["معاملات", "إدارية", "إنجاز", "مهام"], gapHintAr: "وثّق سجل متابعة وإنجاز المعاملات الإدارية." },
    { id: "adm-1-compliance", titleAr: "الالتزام بالنماذج والضوابط الإدارية المعتمدة", keywords: ["ضوابط", "نماذج", "أنظمة", "لائحة"], gapHintAr: "أرفق ما يثبت تطبيق الضوابط الإدارية المعتمدة." },
    { id: "adm-1-support", titleAr: "مساندة لجان المدرسة وتوثيق محاضرها إداريًا", keywords: ["لجان", "محاضر", "مساندة", "تنظيم"], gapHintAr: "وثّق دعم اللجان وتجهيز المحاضر الإدارية." },
  ],
  a_2: [
    { id: "adm-2-corr", titleAr: "تنظيم سجل الصادر والوارد وتتبّع المعاملات", keywords: ["صادر", "وارد", "سجل", "مراسلات"], gapHintAr: "وثّق تنظيم سجل الصادر والوارد دون كشف بيانات خاصة." },
    { id: "adm-2-circulars", titleAr: "تعميم الخطابات الرسمية وتوثيق التوقيع بالعلم", keywords: ["تعميم", "خطابات", "علم", "إبلاغ"], gapHintAr: "أرفق شاهد متابعة التعاميم وإبلاغ المنسوبين." },
    { id: "adm-2-reports", titleAr: "إعداد التقارير الإدارية الدورية بدقة وموثوقية", keywords: ["تقارير", "دورية", "إحصاء", "بيانات"], gapHintAr: "وثّق نموذج تقرير إداري دوري مكتمل." },
  ],
  a_3: [
    { id: "adm-3-attendance", titleAr: "متابعة سجل الحضور والانصراف اليومي ورصد التأخر", keywords: ["حضور", "انصراف", "تأخر", "غياب"], gapHintAr: "وثّق إحصاءً تجميعيًا لمتابعة الحضور والانصراف." },
    { id: "adm-3-excuses", titleAr: "تنظيم الأعذار والإجازات وفق الأنظمة الإدارية", keywords: ["إجازات", "أعذار", "مساءلة", "نظام"], gapHintAr: "أرفق آلية توثيق الأعذار والإجازات بصورة منظمة." },
    { id: "adm-3-summary", titleAr: "رفع خلاصة الانضباط الشهرية لإدارة المدرسة", keywords: ["خلاصة", "انضباط", "شهري", "رفع"], gapHintAr: "وثّق رفع تقارير المتابعة الدورية في موعدها." },
  ],
  a_4: [
    { id: "adm-4-visitors", titleAr: "استقبال المراجعين وتنظيم سجل الاستفسارات والمعاملات", keywords: ["مراجعين", "استقبال", "استفسارات", "خدمة"], gapHintAr: "وثّق سجل تنظيم خدمة المراجعين ومعالجة طلباتهم." },
    { id: "adm-4-response", titleAr: "سرعة الاستجابة وتوجيه المراجع للجهة المختصة", keywords: ["استجابة", "توجيه", "معالجة", "سرعة"], gapHintAr: "أرفق مؤشر زمن إنجاز معاملات المراجعين." },
    { id: "adm-4-privacy", titleAr: "حفظ سرية بيانات المستفيدين أثناء خدمة المراجعين", keywords: ["سرية", "خصوصية", "حفظ", "بيانات"], gapHintAr: "وثّق التزام ضوابط السرية وحماية البيانات." },
  ],
  a_5: [
    { id: "adm-5-digital", titleAr: "تطبيق الأرشفة الإلكترونية والورقية بتصنيف واضح", keywords: ["أرشفة", "إلكترونية", "تصنيف", "ملفات"], gapHintAr: "وثّق هيكل الأرشفة والتصنيف المعتمد للملفات." },
    { id: "adm-5-retrieval", titleAr: "ضمان سرعة استرجاع الوثائق والنسخ الاحتياطي الآمن", keywords: ["استرجاع", "نسخ احتياطي", "وثائق", "تنظيم"], gapHintAr: "أرفق دليل فهرسة يتيح استرجاع الوثائق بدقة." },
    { id: "adm-5-retention", titleAr: "حفظ سجلات السنوات السابقة وفق مدد الحفظ النظامية", keywords: ["سجلات", "حفظ", "تاريخي", "أرشيف"], gapHintAr: "وثّق تنظيم الأرشيف السنوي وفصله حسب العام." },
  ],
};

function tokenizeArabicKeywords(text: string): string[] {
  return text
    .replace(/[^\u0621-\u064Aa-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length >= 3 && !["على", "إلى", "في", "من", "مع", "عن", "أو", "التي", "الذي", "وفق", "خلال", "بشكل"].includes(w));
}

function buildIndicatorsFromRoleStandard(
  roleAlias: string,
  std: Standard,
): CriterionPracticeIndicatorSpec[] {
  const specs: CriterionPracticeIndicatorSpec[] = [];
  const seenTitles = new Set<string>();

  for (const item of std.items) {
    for (const sub of item.subItems ?? []) {
      const cleanTitle = sub.title.trim();
      if (!cleanTitle || seenTitles.has(cleanTitle)) continue;
      seenTitles.add(cleanTitle);
      const suggested = (sub.suggestedEvidence ?? []).filter(Boolean);
      const keywords = Array.from(
        new Set([
          ...tokenizeArabicKeywords(cleanTitle),
          ...suggested.flatMap(tokenizeArabicKeywords),
        ]),
      ).slice(0, 10);
      specs.push({
        id: `${roleAlias}-${std.id}-${sub.id}`,
        titleAr: cleanTitle,
        keywords: keywords.length > 0 ? keywords : tokenizeArabicKeywords(std.title),
        gapHintAr:
          suggested.length > 0
            ? `وثّق شاهدًا مؤرخًا مثل: ${suggested.slice(0, 2).join(" أو ")}.`
            : `أرفق قرينة تطبيق مؤرخة لمؤشر «${cleanTitle}».`,
      });
      if (specs.length >= 4) break;
    }
    if (specs.length >= 4) break;

    // Also include parent item.text if subItems didn't fill at least 3 distinct indicators
    if (specs.length < 3) {
      const itemTitle = item.text.trim();
      if (itemTitle && !seenTitles.has(itemTitle)) {
        seenTitles.add(itemTitle);
        const suggested = (item.suggestedEvidence ?? []).filter(Boolean);
        const keywords = Array.from(
          new Set([
            ...tokenizeArabicKeywords(itemTitle),
            ...suggested.flatMap(tokenizeArabicKeywords),
          ]),
        ).slice(0, 10);
        specs.push({
          id: `${roleAlias}-${std.id}-${item.id}`,
          titleAr: itemTitle,
          keywords: keywords.length > 0 ? keywords : tokenizeArabicKeywords(std.title),
          gapHintAr:
            suggested.length > 0
              ? `أرفق شاهدًا موثّقًا مثل: ${suggested.slice(0, 2).join(" أو ")}.`
              : `وثّق ممارسة فعلية مؤرخة لبند «${std.title}».`,
        });
      }
    }
  }

  // Add one criterion-specific suggested-evidence verification indicator if we have <= 2 items
  if (specs.length < 3) {
    const firstSuggested = std.items
      .flatMap(i => i.suggestedEvidence ?? [])
      .find(Boolean);
    specs.push({
      id: `${roleAlias}-${std.id}-evidence-proof`,
      titleAr: firstSuggested
        ? `قرينة تنفيذ مؤرخة: ${firstSuggested} (${std.title})`
        : `توثيق الأثر والنتيجة الفعلية لبند «${std.title}»`,
      keywords: Array.from(
        new Set([
          ...tokenizeArabicKeywords(std.title),
          ...(firstSuggested ? tokenizeArabicKeywords(firstSuggested) : ["أثر", "نتيجة", "تقرير", "مؤرخ"]),
        ]),
      ).slice(0, 10),
      gapHintAr: firstSuggested
        ? `أرفق «${firstSuggested}» مؤرخًا ومرتبطًا ببند «${std.title}».`
        : `أرفق مؤشر أثر أو نتيجة موثّقة لبند «${std.title}».`,
    });
  }

  return specs.slice(0, 4);
}

/**
 * Resolves role- and criterion-specific observable practices & indicators (F07 / NEW-AI-008).
 * Derives grounded per-criterion indicators from each role's actual standards catalog
 * so NEVER repeats identical generic options across different criteria or roles.
 */
export function resolveRoleCriterionPracticeIndicators(
  jobId: string,
  criterionId: string,
  criterionTitleAr: string,
): readonly CriterionPracticeIndicatorSpec[] {
  const normalizedJob = (jobId || "teacher").toLowerCase();
  const roleAlias =
    normalizedJob === "deputy_principal" || normalizedJob.startsWith("deputy-")
      ? "vice_principal"
      : normalizedJob === "counselor" || normalizedJob === "counselor-student"
        ? "student_counselor"
        : normalizedJob === "counselor-health"
          ? "health_counselor"
          : normalizedJob === "activity_teacher" || normalizedJob === "activity-leader"
            ? "activity_leader"
            : normalizedJob === "special-ed-teacher"
              ? "special_ed"
              : normalizedJob === "kindergarten-teacher"
                ? "kindergarten"
                : normalizedJob === "lab-technician"
                  ? "lab_technician"
                  : normalizedJob === "reviewer-supervisor"
                    ? "supervisor"
                    : normalizedJob === "lrc-librarian"
                      ? "librarian"
                      : normalizedJob === "admin-assistant"
                        ? "admin_assistant"
                        : normalizedJob;

  // 1. Specific teacher criterion practices (all 11 MoE teacher criteria)
  if (
    (roleAlias === "teacher" || roleAlias === "general_teacher" || roleAlias === "teacher-general" || roleAlias === "") &&
    TEACHER_CRITERION_PRACTICES[criterionId]
  ) {
    return TEACHER_CRITERION_PRACTICES[criterionId]!;
  }

  // 2. Dedicated librarian & admin_assistant per-criterion indicators
  if (roleAlias === "librarian" && LIBRARIAN_CRITERION_PRACTICES[criterionId]) {
    return LIBRARIAN_CRITERION_PRACTICES[criterionId]!;
  }
  if (roleAlias === "admin_assistant" && ADMIN_ASSISTANT_CRITERION_PRACTICES[criterionId]) {
    return ADMIN_ASSISTANT_CRITERION_PRACTICES[criterionId]!;
  }

  // 3. Per-criterion grounded indicators from all-jobs-standards.ts for ALL 9 non-teacher roles!
  const roleCatalog = ROLE_STANDARDS_CATALOG_MAP[roleAlias];
  if (roleCatalog) {
    const exactStd = roleCatalog.find(s => s.id === criterionId);
    if (exactStd) {
      return buildIndicatorsFromRoleStandard(roleAlias, exactStd);
    }
    // Fallback title match inside the role catalog (handles synthetic IDs like "lab-8" or "hc-3")
    const titleTokens = tokenizeArabicKeywords(criterionTitleAr);
    if (titleTokens.length > 0) {
      let bestStd: Standard | null = null;
      let bestHits = 0;
      for (const s of roleCatalog) {
        const hay = `${s.title} ${s.items.map(i => i.text).join(" ")}`;
        const hits = titleTokens.filter(tok => hay.includes(tok)).length;
        if (hits > bestHits) {
          bestHits = hits;
          bestStd = s;
        }
      }
      if (bestStd && bestHits > 0) {
        return buildIndicatorsFromRoleStandard(roleAlias, bestStd);
      }
    }
  }

  // 4. Role-specific catalog fallback when criterionId is custom (binds ALL items to criterion title to avoid repetition)
  if (ROLE_SPECIFIC_PRACTICES[roleAlias]) {
    const shortTitle = criterionTitleAr.trim().slice(0, 48);
    return ROLE_SPECIFIC_PRACTICES[roleAlias]!.map((ind, idx) => ({
      ...ind,
      id: `${roleAlias}-${criterionId}-${ind.id}`,
      titleAr: shortTitle ? (idx === 0 ? `${ind.titleAr} — ${shortTitle}` : `${ind.titleAr} (${shortTitle})`) : ind.titleAr,
    }));
  }

  // 5. Teacher criterion fallback if criterionId matches std-1..std-11
  if (TEACHER_CRITERION_PRACTICES[criterionId]) {
    return TEACHER_CRITERION_PRACTICES[criterionId]!;
  }

  // 6. Dynamic criterion-specific indicators derived from the criterion title
  const cleanTitle = criterionTitleAr.trim() || "المعيار المستهدف";
  return [
    { id: `${criterionId}-plan`, titleAr: `تخطيط وتحديد مؤشر الأداء لبند «${cleanTitle}»`, keywords: ["خطة", "تخطيط", "إعداد", "مؤشر"], gapHintAr: `وثّق خطة أو إجراءً تمهيديًا لبند «${cleanTitle}».` },
    { id: `${criterionId}-exec`, titleAr: `شاهد تطبيق فعلي مؤرخ لبند «${cleanTitle}»`, keywords: ["تنفيذ", "تطبيق", "تقرير", "محضر", "مؤرخ"], gapHintAr: `أرفق قرينة تطبيق فعلي مؤرخة لبند «${cleanTitle}».` },
    { id: `${criterionId}-impact`, titleAr: `قياس الأثر أو نتيجة الممارسة في «${cleanTitle}»`, keywords: ["أثر", "نتيجة", "قياس", "تحسن", "استجابة"], gapHintAr: `أضف مؤشر أثر أو نتيجة قابلة للتحقق لبند «${cleanTitle}».` },
  ];
}

export function evaluateRoleCriterionPractices(
  jobId: string,
  criterionId: string,
  criterionTitleAr: string,
  evidences: readonly ExtendedEvidenceItem[],
): EvaluatedPracticeIndicator[] {
  const specs = resolveRoleCriterionPracticeIndicators(jobId, criterionId, criterionTitleAr);
  return specs.map(spec => {
    const matched = evidences.filter(ev => {
      const hay = `${ev.text ?? ""} ${ev.fileName ?? ""} ${(ev.practiceParts ?? []).join(" ")} ${(ev.keywords ?? []).join(" ")}`.toLowerCase();
      return spec.keywords.some(kw => hay.includes(kw.toLowerCase()));
    });

    const hasExecutionProof = matched.some(ev => {
      const role = ev.materialRole ?? "execution_proof";
      const status = ev.lifecycleStatus ?? "saved_locally";
      if (role === "supporting_material" || ev.countsAsExecutionProof === false || ev.applied === false || ev.selfDescriptionOnly) {
        return false;
      }
      if (status === "revoked" || status === "blocked" || status === "returned") {
        return false;
      }
      const rawText = (ev.text ?? "").trim();
      if (rawText && isFutureIntentOrPlanText(rawText)) {
        return false;
      }
      const hasAttachment = Boolean(ev.fileData || ev.uploadedUrl || ev.serverAssetId);
      return hasAttachment || isSubstantiveExecutionText(rawText);
    });
    const hasSupportingOnly = !hasExecutionProof && matched.length > 0;

    return {
      id: spec.id,
      titleAr: spec.titleAr,
      satisfied: hasExecutionProof,
      supportingOnly: hasSupportingOnly,
      gapMessageAr: hasExecutionProof
        ? null
        : hasSupportingOnly
          ? "يتوفر مرفق مساند فقط — يلزم إرفاق قرينة تطبيق فعلي مؤرخة."
          : spec.gapHintAr,
    };
  });
}

export interface CriterionPracticeOutlineProps {
  jobId: string;
  criterionId: string;
  criterionTitle: string;
  evidences: readonly ExtendedEvidenceItem[];
}

export function CriterionPracticeOutline({
  jobId,
  criterionId,
  criterionTitle,
  evidences,
}: CriterionPracticeOutlineProps) {
  const [expanded, setExpanded] = useState(false);
  const [labGroups, setLabGroups] = useState(6);
  const [labKits, setLabKits] = useState(4);
  const [labCheckDone, setLabCheckDone] = useState(false);

  const officialModel = useMemo(() => resolveOfficialModelForJob(jobId), [jobId]);
  const officialCriterion = useMemo(
    () => resolveOfficialCriterionById(jobId, criterionId),
    [jobId, criterionId],
  );
  const coaching = useMemo(
    () => TEACHER_DOMAIN_COACHING_EXAMPLES.find(x => x.criterionId === criterionId) ?? null,
    [criterionId],
  );
  const effectiveTitle = officialCriterion?.titleAr || criterionTitle;
  const practiceParts = useMemo(
    () => evaluateRoleCriterionPractices(jobId, criterionId, effectiveTitle, evidences),
    [jobId, criterionId, effectiveTitle, evidences],
  );

  const missingParts = practiceParts.filter(p => !p.satisfied);
  const labReadiness = useMemo(
    () =>
      jobId === "lab_technician"
        ? evaluateLabReadinessGap({
            requiredGroups: labGroups,
            usableKits: labKits,
            hasOperationalCheck: labCheckDone,
            hasContingencyPlan: false,
          })
        : null,
    [jobId, labGroups, labKits, labCheckDone],
  );

  return (
    <Card data-testid="criterion-practice-outline" className="mb-4 border-teal-200/70 bg-teal-50/20">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 text-right"
        >
          <div className="flex items-center gap-2 min-w-0">
            <BookMarked className="h-4 w-4 shrink-0 text-teal-700" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-foreground">
                مؤشرات الممارسة الخاصة بالبند والنص الرسمي المقتبس
              </div>
              <div className="text-[11px] text-muted-foreground">
                {missingParts.length === 0
                  ? `جميع مؤشرات الممارسة (${practiceParts.length}) لهذا البند مغطاة بشواهد تطبيق.`
                  : `يتبقى ${missingParts.length} من ${practiceParts.length} مؤشرات ممارسة خاصة بهذا البند غير موثّقة بعد — اضغط لعرض التفصيل والسلم الرسمي.`}
              </div>
            </div>
          </div>
          {expanded ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
        </button>

        {/* Role- and criterion-specific observable practice indicators (F07) */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {practiceParts.map(part => (
            <div
              key={part.id}
              data-testid={`practice-indicator-${part.id}`}
              className={`rounded-xl border p-2.5 text-xs ${
                part.satisfied
                  ? "border-emerald-200 bg-emerald-50/60 text-emerald-950"
                  : part.supportingOnly
                    ? "border-blue-200 bg-blue-50/60 text-blue-950"
                    : "border-amber-200 bg-amber-50/50 text-amber-950"
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-bold">
                <span className="flex items-center gap-1.5">
                  {part.satisfied ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <CircleAlert className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  )}
                  {part.titleAr}
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {part.satisfied ? "موثّق" : part.supportingOnly ? "مادة مساندة فقط" : "ناقص"}
                </Badge>
              </div>
              {part.gapMessageAr && (
                <p className="mt-1 text-[11px] leading-relaxed opacity-90">{part.gapMessageAr}</p>
              )}
            </div>
          ))}
        </div>

        {/* Expanded official clause vs rubric levels 1→5 (RTL) vs internal coaching prompt */}
        {expanded && (
          <div className="space-y-3 border-t border-teal-200/70 pt-3">
            {/* 1. Quoted Official Clause */}
            <div className="rounded-xl border border-teal-300/70 bg-white p-3 dark:bg-slate-950">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-teal-900 dark:text-teal-300">
                  أولًا: النص الرسمي المقتبس من دليل وزارة التعليم
                </span>
                {officialModel && officialCriterion ? (
                  <Badge className="bg-teal-700 text-white text-[10px]">
                    الإصدار الثاني · ص {officialCriterion.rubricPage} · الوزن {officialCriterion.weightPct}%
                  </Badge>
                ) : (
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900 text-[10px]">
                    تنظيم استرشادي فقط (لا يوجد نموذج موزّون رسمي لهذا البند)
                  </Badge>
                )}
              </div>
              <p className="text-xs leading-relaxed text-foreground">
                {officialCriterion
                  ? `${officialCriterion.ordinal}. ${officialCriterion.titleAr}`
                  : criterionTitle}
              </p>
              {officialModel?.footnoteAr && (
                <p className="mt-1 text-[11px] text-muted-foreground">{officialModel.footnoteAr}</p>
              )}
            </div>

            {/* 2. Official Rubric Level Descriptors (RTL 1 -> 5, NOT mandatory file quotas) */}
            {officialCriterion && (
              <div className="rounded-xl border border-slate-200 bg-white p-3 dark:bg-slate-950" dir="rtl">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    ثانيًا: أوصاف مستويات سلم التقدير الرسمي (1 ← 5)
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    للاسترشاد بالوصف النوعي فقط — وليست حصة إلزامية بعدد ملفات
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-5">
                  {MOE_RTL_RATING_SCALE_DIRECTION.columnOrder.map(lvl => {
                    const key = String(lvl) as "1" | "2" | "3" | "4" | "5";
                    return (
                      <div key={lvl} className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2 text-[11px]">
                        <div className="font-bold text-teal-900">
                          {lvl} · {MOE_RTL_RATING_SCALE_DIRECTION.scaleLabelsAr[key]}
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-700">
                          {officialCriterion.levels[key]}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. Internal Coaching Prompt (explicitly separated from official text) */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-extrabold text-blue-950">
                  <HelpCircle className="h-3.5 w-3.5" />
                  ثالثًا: إرشاد تحريري داخلي (غير إلزامي)
                </span>
                <Badge variant="outline" className="border-blue-300 bg-white text-blue-900 text-[10px]">
                  إرشاد داخلي — ليس اشتراطًا وزاريًا
                </Badge>
              </div>
              <p className="text-blue-900">
                <strong>مثال عملي مقترح:</strong>{" "}
                {coaching?.exampleAr || `توثيق ممارسة واقعية مؤرخة لبند «${effectiveTitle}» مع أثر قابل للتحقق وملاحظة تطويرية.`}
              </p>
              {coaching?.reflectionQuestionAr && (
                <p className="text-blue-800">
                  <strong>سؤال للتحقق الذاتي:</strong> {coaching.reflectionQuestionAr}
                </p>
              )}
            </div>

            {/* Lab Technician Readiness Deficit Helper (6 groups vs 4 usable kits -> deficit 2) */}
            {labReadiness && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-extrabold text-amber-950">
                  <FlaskConical className="h-4 w-4 text-amber-700" />
                  فحص كفاية وجاهزية المختبر الفعلية (دليل الأداء ص 40)
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="text-[11px] font-semibold">
                    عدد المجموعات المطلوبة
                    <input
                      type="number"
                      min={1}
                      value={labGroups}
                      onChange={e => setLabGroups(Math.max(0, Number(e.target.value)))}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-amber-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-semibold">
                    الأطقم الصالحة للتشغيل
                    <input
                      type="number"
                      min={0}
                      value={labKits}
                      onChange={e => setLabKits(Math.max(0, Number(e.target.value)))}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-amber-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 pt-4 text-[11px] font-semibold">
                    <input
                      type="checkbox"
                      checked={labCheckDone}
                      onChange={e => setLabCheckDone(e.target.checked)}
                    />
                    فحص تشغيل مؤرخ
                  </label>
                </div>
                <p className={`font-semibold ${labReadiness.sufficient ? "text-emerald-800" : "text-red-800"}`}>
                  {labReadiness.warningAr || `المختبر جاهز وكافٍ (${labReadiness.usableKits}/${labReadiness.requiredGroups}) · الحد الأعلى المبرّر: المستوى ${labReadiness.maxRubricLevel}.`}
                </p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

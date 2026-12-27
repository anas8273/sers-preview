import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { invokeLLM, type Message } from "./_core/llm";
import { aiProcedure } from "./ai-admission";
import { AI_MAX_OUTPUT_TOKENS } from "./ai-provider-policy";
import { aiResponseContent } from "./ai-contracts";
import {
  applyQuestionEditsToPack,
  exportIsolatedStudioArtifacts,
  generateDifferentiatedTeachingPack,
  tryDeterministicMathRecompute,
} from "./ai-resource-generator";
import {
  getSharedCuratedReferenceLibrary,
  normalizeCuratedRoleKey,
} from "./curated-reference-library";
import { exportStructuredPptx } from "./pptx-exporter";
import { exportStudioDocx, studioDocxInputSchema } from "./studio-docx-exporter";

const INLINE_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const INLINE_PDF_RE = /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/;
const INLINE_AUDIO_RE = /^data:audio\/(?:mpeg|mp3|wav|webm|mp4|ogg);base64,[A-Za-z0-9+/=]+$/;

const optionalMediaFields = {
  imageDataUrl: z.string().regex(INLINE_IMAGE_RE).max(4_000_000).optional(),
  pdfDataUrl: z.string().regex(INLINE_PDF_RE).max(8_500_000).optional(),
};

const lessonPlanInputSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  grade: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(200),
  stage: z.enum(["ابتدائي", "متوسط", "ثانوي", "رياض أطفال"]).default("ابتدائي"),
  role: z.string().trim().max(120).optional(),
  schoolId: z.number().int().positive().nullable().optional(),
  framework: z.enum(["5e", "bloom", "active", "kg-weekly"]).default("5e"),
  durationMinutes: z.number().int().min(15).max(180).default(45),
  notes: z.string().max(2000).optional(),
  ...optionalMediaFields,
});

const worksheetInputSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  grade: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(200),
  role: z.string().trim().max(120).optional(),
  schoolId: z.number().int().positive().nullable().optional(),
  objective: z.string().max(600).optional(),
  ...optionalMediaFields,
});

const slidesInputSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  grade: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(200),
  role: z.string().trim().max(120).optional(),
  schoolId: z.number().int().positive().nullable().optional(),
  slideCount: z.number().int().min(4).max(15).default(7),
  schoolName: z.string().max(160).optional(),
  presenter: z.string().max(160).optional(),
  ...optionalMediaFields,
});

const nafsDrillInputSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  grade: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(200),
  examType: z.enum(["nafs", "timss", "diagnostic", "unit"]).default("nafs"),
  questionCount: z.number().int().min(3).max(20).default(6),
  sourceText: z.string().max(6000).optional(),
  ...optionalMediaFields,
});

const fillOfficialFormInputSchema = z.object({
  formTitle: z.string().trim().min(2).max(200),
  formCategory: z.string().trim().min(1).max(120),
  roleTitle: z.string().trim().min(2).max(120).default("معلم"),
  schoolId: z.number().int().positive().nullable().optional(),
  topicOrContext: z.string().trim().min(3).max(2500),
  contentFieldKeys: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(80),
        label: z.string().trim().min(1).max(160),
      }),
    )
    .min(1)
    .max(20),
});

const differentiatedPackInputSchema = z.object({
  title: z.string().trim().min(2).max(200),
  subject: z.string().trim().min(2).max(120),
  grade: z.string().trim().min(2).max(120),
  stage: z.enum(["ابتدائي", "متوسط", "ثانوي", "رياض أطفال"]).default("ابتدائي"),
  role: z.string().trim().max(120).optional(),
  schoolId: z.number().int().positive().nullable().optional(),
  objective: z.string().trim().min(3).max(600),
  learnerNeedsProfile: z
    .enum(["remedial_reading", "visual_scaffolding", "gifted_extension", "mixed_ability", "kinesthetic_applied"])
    .default("mixed_ability"),
  learnerNeedsDescriptionAr: z.string().trim().min(2).max(800),
  availableResources: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  curriculumAlignment: z
    .object({
      source: z.string().trim().min(2).max(200),
      edition: z.string().trim().min(1).max(80),
      unit: z.string().trim().min(1).max(160),
      objectiveCode: z.string().trim().min(1).max(120),
    })
    .optional(),
  schoolName: z.string().max(160).optional(),
  presenter: z.string().max(160).optional(),
  questionOverrides: z
    .array(
      z.object({
        questionId: z.string().trim().min(1).max(120).optional(),
        number: z.number().int().min(1).max(20),
        promptAr: z.string().trim().min(2).max(1000),
        verifiedAnswer: z
          .object({
            correctAnswerAr: z.string().trim().min(1).max(1500),
            solutionStepsAr: z.string().trim().min(1).max(2000),
            studentHintAr: z.string().trim().max(600).optional(),
            rubricAr: z.string().trim().max(1000).optional(),
            teacherNoteAr: z.string().trim().max(1000).optional(),
            humanVerified: z.literal(true),
          })
          .optional(),
      }),
    )
    .max(20)
    .optional(),
});

export const studioInputSchemas = {
  lessonPlanInputSchema,
  worksheetInputSchema,
  slidesInputSchema,
  nafsDrillInputSchema,
  studioDocxInputSchema,
  fillOfficialFormInputSchema,
  differentiatedPackInputSchema,
};

function buildStudioMediaParts(input: { imageDataUrl?: string; pdfDataUrl?: string }) {
  const parts: Array<
    | { type: "image_url"; image_url: { url: string; detail: "high" } }
    | { type: "file_url"; file_url: { url: string; mime_type: "application/pdf" } }
  > = [];
  if (input.imageDataUrl) {
    parts.push({ type: "image_url", image_url: { url: input.imageDataUrl, detail: "high" } });
  }
  if (input.pdfDataUrl) {
    parts.push({ type: "file_url", file_url: { url: input.pdfDataUrl, mime_type: "application/pdf" } });
  }
  return parts;
}

const voiceToEvidenceInputSchema = z.object({
  roleTitle: z.string().trim().min(2).max(120).default("معلم"),
  criterionHint: z.string().max(200).optional(),
  transcriptText: z.string().max(6000).optional(),
  audioDataUrl: z.string().regex(INLINE_AUDIO_RE).max(8_000_000).optional(),
}).refine(v => Boolean(v.transcriptText?.trim() || v.audioDataUrl), {
  message: "يرجى إدخال نص الإملاء أو إرفاق تسجيل صوتي",
});

const copilotInputSchema = z.object({
  roleTitle: z.string().trim().min(2).max(120).default("معلم"),
  currentPath: z.string().trim().max(200).default("/"),
  question: z.string().trim().min(2).max(1500),
  contextSummary: z.string().max(2000).optional(),
});

const trainingKitInputSchema = z.object({
  title: z.string().trim().min(3).max(200),
  targetAudience: z.string().trim().min(2).max(160),
  durationHours: z.number().int().min(1).max(30).default(4),
  objectives: z.string().max(1500).optional(),
  schoolName: z.string().max(160).optional(),
  presenter: z.string().max(160).optional(),
  questionOverrides: z
    .array(
      z.object({
        questionId: z.string().trim().min(1).max(120).optional(),
        number: z.number().int().min(1).max(20),
        promptAr: z.string().trim().min(2).max(1000),
        verifiedAnswer: z
          .object({
            correctAnswerAr: z.string().trim().min(1).max(1500),
            solutionStepsAr: z.string().trim().min(1).max(2000),
            studentHintAr: z.string().trim().max(600).optional(),
            rubricAr: z.string().trim().max(1000).optional(),
            teacherNoteAr: z.string().trim().max(1000).optional(),
            humanVerified: z.literal(true),
          })
          .optional(),
      }),
    )
    .max(20)
    .optional(),
});

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
  const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === "object" && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
  }
  return {};
}

function buildGovernedRetrievalBlock(params: {
  userId: number;
  schoolId?: number | null;
  role?: string;
  subject?: string;
}): {
  promptBlock: string;
  retrievedReferences: Array<{ id: string; titleAr: string; source: string; version: string; scope: string }>;
} {
  const library = getSharedCuratedReferenceLibrary();
  const roleKey = normalizeCuratedRoleKey(params.role);
  const records = library.retrieve({
    userId: params.userId,
    schoolId: params.schoolId ?? null,
    role: roleKey,
    academicYear: "1447-1448",
    subject: params.subject,
  });
  const verified = records
    .filter(r => !r.isWeakCounterexample)
    .map(r => library.verifyDisplayAccess(r.id, {
      userId: params.userId,
      schoolId: params.schoolId ?? null,
      role: roleKey,
      academicYear: "1447-1448",
      subject: params.subject,
    }))
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .slice(0, 3);

  const retrievedReferences = verified.map(r => ({
    id: r.id,
    titleAr: r.titleAr,
    source: r.source,
    version: r.version,
    scope: r.scope,
  }));
  const promptBlock =
    verified.length > 0
      ? `\n\nأنماط مرجعية منقّحة ومجرّدة من أي بيانات مدرسية (للاسترشاد البنيوي فقط دون نسخ حرفي):\n${verified.map(r => `- [${r.version}] ${r.titleAr}: ${r.patternSummaryAr}`).join("\n")}`
      : "";
  return { promptBlock, retrievedReferences };
}

export const studioRouter = router({
  generateLessonPlan: aiProcedure("generateLessonPlan", lessonPlanInputSchema).mutation(async ({ ctx, input }) => {
    const frameworkLabel = input.framework === "5e"
      ? "دورة التعلم الخماسية 5E (التهيئة، الاستكشاف، الشرح، التوسع، التقويم)"
      : input.framework === "bloom"
        ? "تصنيف بلوم المعرفي المتدرج"
        : input.framework === "kg-weekly"
          ? "خطة وحدة أسبوعية لرياض الأطفال (الحلقة، الأركان التعليمية، اللقاء الأخير، اللعب بالخارج، القصة، الملاحظة النمائية)"
          : "التعلم النشط والتمايز";
    const retrieval = buildGovernedRetrievalBlock({
      userId: ctx.user.id,
      schoolId: input.schoolId ?? null,
      role: input.role,
      subject: input.subject,
    });

    const userParts: Message["content"] = [
      {
        type: "text",
        text: `أعد تحضير درس سعودي احترافي متكامل بصيغة JSON فقط للمادة: "${input.subject}"، الصف: "${input.grade}" (${input.stage})، عنوان الدرس: "${input.topic}"، المدة: ${input.durationMinutes} دقيقة، وفق إطار: ${frameworkLabel}.${input.notes ? `\nملاحظات المعلم: ${input.notes}` : ""}${retrieval.promptBlock}
أرجع JSON دقيق يحتوي على الحقول:
- title (string)
- warmup (string)
- objectives (array of { text: string, bloomLevel: string })
- stages (array of { name: string, durationMinutes: number, teacherRole: string, studentRole: string, strategy: string })
- differentiation (object { remedial: string, standard: string, enrichment: string })
- formativeAssessment (array of string)
- homework (string)
- madrasatiFormattedText (string: نص مرتب ومنسق جاهز للنسخ واللصق مباشرة في منصة مدرستي)`,
      },
      ...buildStudioMediaParts(input),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت خبير تصميم تعليمي للمناهج السعودية (وزارة التعليم). أجب بـ JSON عربي فصيح وصالح فقط دون أي نص خارجه." },
        { role: "user", content: userParts },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    const data = safeParseJsonObject(aiResponseContent(res));
    return { success: true as const, plan: data, retrievedReferences: retrieval.retrievedReferences };
  }),

  generateWorksheet: aiProcedure("generateWorksheet", worksheetInputSchema).mutation(async ({ ctx, input }) => {
    const retrieval = buildGovernedRetrievalBlock({
      userId: ctx.user.id,
      schoolId: input.schoolId ?? null,
      role: input.role,
      subject: input.subject,
    });
    const userParts: Message["content"] = [
      {
        type: "text",
        text: `أنشئ ورقة عمل متمايزة بـ 3 مستويات لمادة "${input.subject}"، الصف "${input.grade}"، الدرس "${input.topic}".${input.objective ? ` الهدف: ${input.objective}` : ""}${retrieval.promptBlock}
أرجع JSON يحتوي على:
- title (string)
- keyVocabulary (array of { term: string, definition: string })
- levels (object):
  - remedial ({ label: "المستوى العلاجي", instructions: string, questions: array of { q: string, answer: string } })
  - standard ({ label: "المستوى المتوسط", instructions: string, questions: array of { q: string, answer: string } })
  - enrichment ({ label: "المستوى الإثرائي", instructions: string, questions: array of { q: string, answer: string } })`,
      },
      ...buildStudioMediaParts(input),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت خبير إعداد أوراق عمل متمايزة للمدارس السعودية. أرجع JSON عربي صالح فقط." },
        {
          role: "user",
          content: userParts,
        },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    return { success: true as const, worksheet: safeParseJsonObject(aiResponseContent(res)), retrievedReferences: retrieval.retrievedReferences };
  }),

  generateSlides: aiProcedure("generateSlides", slidesInputSchema).mutation(async ({ ctx, input }) => {
    const retrieval = buildGovernedRetrievalBlock({
      userId: ctx.user.id,
      schoolId: input.schoolId ?? null,
      role: input.role,
      subject: input.subject,
    });
    const userParts: Message["content"] = [
      {
        type: "text",
        text: `صمّم عرضاً تقديمياً تعليمياً من ${input.slideCount} شرائح لمادة "${input.subject}"، الصف "${input.grade}"، موضوع "${input.topic}".${retrieval.promptBlock}
أرجع JSON يحتوي على:
- title (string)
- subtitle (string)
- slides (array of { title: string, bullets: array of string, notes: string })`,
      },
      ...buildStudioMediaParts(input),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت مصمم عروض تقديمية تعليمية عربية RTL للمناهج السعودية. أرجع JSON عربي صالح فقط دون أي مفاتيح إجابة." },
        {
          role: "user",
          content: userParts,
        },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    const data = safeParseJsonObject(aiResponseContent(res));
    const rawSlides = Array.isArray(data.slides) ? data.slides : [];
    const slides = rawSlides
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .slice(0, 15)
      .map(s => ({
        title: String(s.title ?? "شريحة تعليمية"),
        bullets: Array.isArray(s.bullets) ? s.bullets.map(b => String(b)).slice(0, 6) : [],
        notes: typeof s.notes === "string" ? s.notes : undefined,
      }));

    const pptx = await exportStructuredPptx({
      title: typeof data.title === "string" ? data.title : input.topic,
      subtitle: typeof data.subtitle === "string" ? data.subtitle : `${input.subject} — ${input.grade}`,
      schoolName: input.schoolName,
      presenter: input.presenter,
      kind: "workshop",
      slides,
      filename: `lesson-${input.topic.slice(0, 40)}`,
    });

    return {
      success: true as const,
      title: typeof data.title === "string" ? data.title : input.topic,
      subtitle: typeof data.subtitle === "string" ? data.subtitle : `${input.subject} — ${input.grade}`,
      slides,
      pptxBase64: pptx.base64,
      filename: pptx.filename,
      sha256: pptx.sha256,
      slideCount: pptx.slideCount,
    };
  }),

  generateNafsDrill: aiProcedure("generateNafsDrill", nafsDrillInputSchema).mutation(async ({ input }) => {
    const typeLabel = input.examType === "nafs"
      ? "اختبار نافس الوطني السعودي (هيئة تقويم التعليم والتدريب)"
      : input.examType === "timss"
        ? "اختبار TIMSS الدولي"
        : input.examType === "diagnostic"
          ? "اختبار تشخيصي قبلي لتحديد الفاقد التعليمي"
          : "اختبار وحدة شامل";

    const userParts: Message["content"] = [
      {
        type: "text",
        text: `أنشئ ${typeLabel} لمادة "${input.subject}"، الصف "${input.grade}"، موضوع "${input.topic}" بعدد ${input.questionCount} أسئلة متنوعة المهارات.${input.sourceText ? `\nالنص المرجعي: ${input.sourceText}` : ""}
أرجع JSON يحتوي على:
- title (string)
- instructions (string)
- specTable (array of { skill: string, cognitiveLevel: string, weightPercent: number, questionNumbers: array of number })
- questions (array of { number: number, type: "mcq"|"short"|"tf", cognitiveLevel: string, stem: string, options: array of string, correctAnswer: string, rationale: string, marks: number })`,
      },
      ...buildStudioMediaParts(input),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت خبير قياس وتقويم تربوي سعودي متخصص في نافس وTIMSS وجداول المواصفات. أرجع JSON عربي صالح فقط." },
        { role: "user", content: userParts },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    return { success: true as const, drill: safeParseJsonObject(aiResponseContent(res)) };
  }),

  voiceToEvidence: aiProcedure("voiceToEvidence", voiceToEvidenceInputSchema).mutation(async ({ input }) => {
    const userParts: Message["content"] = [
      {
        type: "text",
        text: `حوّل الإملاء الصوتي/النصي التالي إلى بطاقة تقرير وشاهد توثيق رسمي لدور "${input.roleTitle}"${input.criterionHint ? ` (المعيار المقترح: ${input.criterionHint})` : ""}.
قواعد مانعة للهلوسة (إلزامية 100%):
1. لا تختلق أي تاريخ، أو عدد مستفيدين، أو اسم مدرسة، أو مكان، أو نتائج رقمية لم ترد صراحة في الكلام.
2. أي حقل غير مذكور يُكتب فيه حرفياً: "[غير مذكور — يُكمَل يدوياً]".
3. استخرج النص المفرّغ أولاً ثم صُغ التقرير بلغة عربية رسمية رشيقة.
${input.transcriptText ? `\nالنص المُملَى:\n${input.transcriptText}` : ""}
أرجع JSON يحتوي على:
- transcript (string)
- title (string)
- suggestedCriterion (string)
- executionDate (string)
- beneficiariesCount (string)
- objectives (array of string)
- summary (string)
- impactEvidence (string)
- missingFields (array of string)`,
      },
      ...(input.audioDataUrl ? [{ type: "file_url" as const, file_url: { url: input.audioDataUrl } }] : []),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت موثّق تقارير مدرسية سعودي صارم الدقة تمنع الاختلاق والهلوسة تماماً. أرجع JSON عربي صالح فقط." },
        { role: "user", content: userParts },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    return { success: true as const, evidenceReport: safeParseJsonObject(aiResponseContent(res)) };
  }),

  copilotAssist: aiProcedure("copilotAssist", copilotInputSchema).mutation(async ({ input }) => {
    const res = await invokeLLM({
      messages: [
        {
          role: "system",
          content: `أنت "مساعد سيرس الذكي (SERS Copilot)" المتخصص في النظام التعليمي السعودي (وزارة التعليم وهيئة تقويم التعليم والتدريب ETEC ونظام الأداء الوظيفي).
لا تطلب أبداً بيانات شخصية لطلاب أو كلمات مرور، ولا تشجع على سحب بيانات من نور أو مدرستي عبر إضافات متصفح.
أرجع JSON عربي صالح يحتوي على:
- answer (string: إجابة عملية مختصرة وواضحة)
- actionSteps (array of string: 2-4 خطوات فورية)
- suggestedRoutes (array of { label: string, path: string }: مسارات داخلية من المنصة مثل /studio أو /self-evaluation أو /evidence أو /portfolio أو /modules/leadership أو /modules/diagnostics)`,
        },
        {
          role: "user",
          content: `الدور الوظيفي: ${input.roleTitle}\nالصفحة الحالية: ${input.currentPath}${input.contextSummary ? `\nسياق إضافي: ${input.contextSummary}` : ""}\nسؤال المستخدم: ${input.question}`,
        },
      ],
      maxTokens: 1536,
      responseFormat: { type: "json_object" },
    });

    return { success: true as const, reply: safeParseJsonObject(aiResponseContent(res)) };
  }),

  generateTrainingKit: aiProcedure("generateTrainingKit", trainingKitInputSchema).mutation(async ({ input }) => {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت مصمم حقائب تدريبية معتمدة للتطوير المهني التعليمي في السعودية. أرجع JSON عربي صالح فقط." },
        {
          role: "user",
          content: `صمّم حقيبة تدريبية متكاملة بعنوان "${input.title}" للفئة المستهدفة "${input.targetAudience}" بمدة ${input.durationHours} ساعات.${input.objectives ? `\nالأهداف: ${input.objectives}` : ""}
أرجع JSON يحتوي على:
- title (string)
- generalGoal (string)
- detailedObjectives (array of string)
- sessions (array of { number: number, title: string, durationMinutes: number, activities: array of string, trainerNotes: string, traineeTasks: array of string })
- slides (array of { title: string, bullets: array of string, notes: string })`,
        },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    const kit = safeParseJsonObject(aiResponseContent(res));
    const rawSlides = Array.isArray(kit.slides) ? kit.slides : [];
    const slides = rawSlides
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .slice(0, 15)
      .map(s => ({
        title: String(s.title ?? "جلسة تدريبية"),
        bullets: Array.isArray(s.bullets) ? s.bullets.map(b => String(b)).slice(0, 6) : [],
        notes: typeof s.notes === "string" ? s.notes : undefined,
      }));

    const pptx = await exportStructuredPptx({
      title: typeof kit.title === "string" ? kit.title : input.title,
      subtitle: `حقيبة تدريبية — ${input.targetAudience}`,
      schoolName: input.schoolName,
      presenter: input.presenter,
      kind: "TRN-DECK",
      slides: slides.length > 0 ? slides : [{ title: input.title, bullets: [input.targetAudience] }],
      filename: `trn-kit-${input.title.slice(0, 35)}`,
    });

    return {
      success: true as const,
      kit,
      pptxBase64: pptx.base64,
      filename: pptx.filename,
      slideCount: pptx.slideCount,
    };
  }),

  fillOfficialForm: aiProcedure("fillOfficialForm", fillOfficialFormInputSchema).mutation(async ({ ctx, input }) => {
    const fieldLines = input.contentFieldKeys
      .map(f => `- المفتاح "${f.key}" (${f.label})`)
      .join("\n");
    const retrieval = buildGovernedRetrievalBlock({
      userId: ctx.user.id,
      schoolId: input.schoolId ?? null,
      role: input.roleTitle,
    });

    const res = await invokeLLM({
      messages: [
        {
          role: "system",
          content:
            "أنت خبير صياغة وتوثيق إداري وتربوي وفق نماذج وزارة التعليم السعودية وهيئة تقويم التعليم والتدريب (ETEC). صُغ محتوى الحقول بلغة عربية رسمية رشيقة ومباشرة وواقعية دون تضمين أي بيانات شخصية حساسة (أرقام هوية أو جوالات أو أسماء طلاب). أرجع JSON صالحاً فقط بالشكل: { \"fields\": { \"<key>\": \"<النص الرسمي>\" } }.",
        },
        {
          role: "user",
          content: `النموذج الرسمي: "${input.formTitle}" (التصنيف: ${input.formCategory})
الدور الوظيفي للمُعِد: ${input.roleTitle}
الموضوع أو السياق المختصر: ${input.topicOrContext}${retrieval.promptBlock}

المطلوب: تعبئة الحقول التالية بصياغة رسمية سعودية احترافية (نقاط واضحة أو فقرة موجزة مناسبة للطباعة على ورقة A4):
${fieldLines}

أرجع JSON يحتوي على الكائن "fields" وبداخله جميع المفاتيح المطلوبة بالضبط.`,
        },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    const parsed = safeParseJsonObject(aiResponseContent(res));
    const rawFields =
      parsed.fields && typeof parsed.fields === "object" && !Array.isArray(parsed.fields)
        ? (parsed.fields as Record<string, unknown>)
        : parsed;

    const fields: Record<string, string> = {};
    for (const item of input.contentFieldKeys) {
      const val = rawFields[item.key] ?? rawFields[item.label];
      if (typeof val === "string" && val.trim()) {
        fields[item.key] = val.trim();
      } else if (Array.isArray(val)) {
        const joined = val.map(v => String(v ?? "").trim()).filter(Boolean).join("\n");
        if (joined) fields[item.key] = joined;
      }
    }

    return {
      success: true as const,
      fields,
      retrievedReferences: retrieval.retrievedReferences,
    };
  }),

  exportDocx: protectedProcedure
    .input(studioDocxInputSchema)
    .mutation(async ({ input }) => {
      return exportStudioDocx(input);
    }),

  /**
   * Offline-capable deterministic answer-key recomputation endpoint for live Studio preview (F02 / K02).
   */
  recomputeQuestionKey: protectedProcedure
    .input(z.object({ promptAr: z.string().trim().min(1).max(1200) }))
    .mutation(({ input }) => {
      const res = tryDeterministicMathRecompute(input.promptAr);
      if (!res.recomputed) {
        return {
          recomputed: false as const,
          requiresHumanVerification: true as const,
          messageAr: "لا يمكن إعادة حساب هذا السؤال آليًا بشكل حتمي؛ أدخل الإجابة الصحيحة وأكّد التحقق البشري قبل تصدير دليل المعلم.",
        };
      }
      const { recomputed: _ignored, ...recomputedDetails } = res;
      return {
        recomputed: true as const,
        requiresHumanVerification: false as const,
        ...recomputedDetails,
      };
    }),

  /**
   * Lists governed, scope-verified curated references for the active user/role/school (A32 / F07).
   */
  listCuratedReferences: protectedProcedure
    .input(z.object({
      role: z.string().trim().max(120).optional(),
      schoolId: z.number().int().positive().nullable().optional(),
      subject: z.string().trim().max(120).optional(),
    }).optional())
    .query(({ ctx, input }) => {
      const library = getSharedCuratedReferenceLibrary();
      const roleKey = normalizeCuratedRoleKey(input?.role);
      const retrievalCtx = {
        userId: ctx.user.id,
        schoolId: input?.schoolId ?? null,
        role: roleKey,
        academicYear: "1447-1448",
        subject: input?.subject,
      };
      const items = library
        .retrieve(retrievalCtx)
        .map(r => library.verifyDisplayAccess(r.id, retrievalCtx))
        .filter((r): r is NonNullable<typeof r> => r !== null);
      return {
        roleKey,
        items: items.map(r => ({
          id: r.id,
          titleAr: r.titleAr,
          source: r.source,
          version: r.version,
          category: r.category,
          scope: r.scope,
          patternSummaryAr: r.patternSummaryAr,
        })),
      };
    }),

  /**
   * Generates a differentiated pedagogical pack (V06) and exports three strictly isolated
   * artifacts (V07): student worksheet DOCX (zero answers), independent teacher answer key DOCX,
   * and editable Arabic RTL student PPTX slideshow (zero teacher notes/answers). Works offline/manual
   * even when optional external AI generation is unavailable (A25/A27).
   */
  generateDifferentiatedPack: protectedProcedure
    .input(differentiatedPackInputSchema)
    .mutation(async ({ ctx, input }) => {
      const curatedLibrary = getSharedCuratedReferenceLibrary();
      const roleKey = normalizeCuratedRoleKey(input.role);
      const basePack = generateDifferentiatedTeachingPack({
        title: input.title,
        subject: input.subject,
        grade: input.grade,
        stage: input.stage,
        role: input.role,
        objective: input.objective,
        learnerNeeds: {
          profile: input.learnerNeedsProfile,
          descriptionAr: input.learnerNeedsDescriptionAr,
          availableResources: input.availableResources,
        },
        curriculumAlignment: input.curriculumAlignment,
        schoolName: input.schoolName,
        presenter: input.presenter,
        curatedLibrary,
        retrievalContext: {
          userId: ctx.user.id,
          schoolId: input.schoolId ?? null,
          role: roleKey,
          academicYear: "1447-1448",
          subject: input.subject,
        },
      });
      const finalPack =
        input.questionOverrides && input.questionOverrides.length > 0
          ? applyQuestionEditsToPack(basePack, input.questionOverrides)
          : basePack;
      const bundle = await exportIsolatedStudioArtifacts(finalPack, {
        allowBlockedTeacherKey: true,
      });
      return {
        success: true as const,
        pack: bundle.pack,
        teacherKeyExportBlocked: bundle.teacherKeyExportBlocked,
        teacherKeyBlockReasonAr: bundle.teacherKeyBlockReasonAr,
        studentWorksheetDocx: {
          base64: bundle.studentWorksheetDocx.base64,
          filename: bundle.studentWorksheetDocx.filename,
          mimeType: bundle.studentWorksheetDocx.mimeType,
          containsAnswers: false as const,
        },
        teacherAnswerKeyDocx: bundle.teacherAnswerKeyDocx.blocked
          ? {
              blocked: true as const,
              blockReasonAr: bundle.teacherAnswerKeyDocx.blockReasonAr,
              base64: "" as const,
              filename: "" as const,
              mimeType: "" as const,
              containsAnswers: false as const,
            }
          : {
              blocked: false as const,
              blockReasonAr: null,
              base64: bundle.teacherAnswerKeyDocx.base64,
              filename: bundle.teacherAnswerKeyDocx.filename,
              mimeType: bundle.teacherAnswerKeyDocx.mimeType,
              containsAnswers: true as const,
            },
        studentSlidesPptx: {
          base64: bundle.studentSlidesPptx.base64,
          filename: bundle.studentSlidesPptx.filename,
          mimeType: bundle.studentSlidesPptx.mimeType,
          slideCount: bundle.studentSlidesPptx.slideCount,
          sha256: bundle.studentSlidesPptx.sha256,
          containsTeacherKeyOrNotes: false as const,
        },
      };
    }),
});

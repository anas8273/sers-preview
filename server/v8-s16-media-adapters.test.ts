import { describe, expect, it } from "vitest";
import {
  MEDIA_PROVIDER_MODELS,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
  SHARED_COMMUNITY_MEDIA_SEEDS,
  wrapArabicSvgLines,
  type SvgInfographicPayload,
} from "@shared/v8-s16-media-studio-contracts";
import type { Interactions2026Payload } from "./ai-router-2026";
import {
  evaluatePedagogicalGate,
  executeGeminiMediaGeneration,
  hasUnsafeSvgMarkup,
  isValidWavDataUri,
  MediaProviderExecutionError,
  sanitizeMediaSvg,
  scrubMediaTextPii,
} from "./v8-s16-gemini-media-adapter";

describe("SERS v8.3-S16 Track B — Gemini Media Pipeline Adapters", () => {
  describe("Strict Saudi PDPL Local PII Scrubber (scrubMediaTextPii)", () => {
    it("strips Western and Arabic-Indic 10-digit National/Iqama IDs including colon-prefixed and spaced forms", () => {
      const input =
        "بيانات مرجعية: هوية:1023456789 وإقامة: ٢٣٤٥٦٧٨٩٠١ وهوية أخرى 1023-456-789 وأيضاً ١٠٢٣ ٤٥٦ ٧٨٩ في درس العلوم عام 1727.";
      const result = scrubMediaTextPii(input);

      expect(result.redactedCount).toBe(4);
      expect(result.categories).toContain("saudi_national_id");
      expect(result.cleaned).not.toContain("1023456789");
      expect(result.cleaned).not.toContain("٢٣٤٥٦٧٨٩٠١");
      expect(result.cleaned).not.toContain("1023-456-789");
      expect(result.cleaned).not.toContain("١٠٢٣ ٤٥٦ ٧٨٩");
      // Historical 4-digit year must remain untouched
      expect(result.cleaned).toContain("1727");
    });

    it("strips Saudi mobile numbers, emails, and Saudi IBANs", () => {
      const input =
        "للتواصل جوال:0551234567 أو +966 50 987 6543 أو ٠٥١٢٣٤٥٦٧٨، البريد teacher.ali@school.edu.sa، الحساب SA0380000000608010167519.";
      const result = scrubMediaTextPii(input);

      expect(result.redactedCount).toBe(5);
      expect(result.categories).toEqual(
        expect.arrayContaining(["saudi_mobile", "email", "saudi_iban"]),
      );
      expect(result.cleaned).not.toContain("0551234567");
      expect(result.cleaned).not.toContain("987 6543");
      expect(result.cleaned).not.toContain("٠٥١٢٣٤٥٦٧٨");
      expect(result.cleaned).not.toContain("teacher.ali@school.edu.sa");
      expect(result.cleaned).not.toContain("SA0380000000608010167519");
    });

    it("strips Arabic student, guardian, and school identifying patterns without clobbering educational text", () => {
      const input =
        "شرح للطالب محمد خالد العتيبي والطالبة: سارة عبدالله، بالتعاون مع ولي الأمر خالد السبيعي في مدرسة الملك فهد الثانوية حول الكسور المتكافئة.";
      const result = scrubMediaTextPii(input);

      expect(result.redactedCount).toBe(4);
      expect(result.categories).toEqual(
        expect.arrayContaining(["student_name", "guardian_name", "school_name"]),
      );
      expect(result.cleaned).not.toContain("محمد خالد العتيبي");
      expect(result.cleaned).not.toContain("سارة عبدالله");
      expect(result.cleaned).not.toContain("خالد السبيعي");
      expect(result.cleaned).not.toContain("الملك فهد الثانوية");
      expect(result.cleaned).toContain("الكسور المتكافئة");
    });

    it("produces zero false positives on all 6 curated Saudi K-12 shared community library seeds", () => {
      for (const seed of SHARED_COMMUNITY_MEDIA_SEEDS) {
        const gate = evaluatePedagogicalGate({
          payload: seed.sanitizedPayload,
          subjectAr: seed.subjectAr,
          gradeBandAr: seed.gradeBandAr,
        });
        expect(gate.checks.zeroResidualPii, seed.seedKey).toBe(true);
        expect(gate.checks.zeroForbiddenTerms, seed.seedKey).toBe(true);
        expect(gate.checks.zeroSvgXss, seed.seedKey).toBe(true);
        expect(gate.passed, seed.seedKey).toBe(true);
      }
    });
  });

  describe("Strict SVG XSS Allowlist Sanitizer (sanitizeMediaSvg)", () => {
    it("strips <script>, onload=/onclick= handlers, javascript: URIs, <foreignObject>, and <!ENTITY>", () => {
      const maliciousSvg = `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" dir="rtl" onload="alert('xss')" onclick="steal()">
  <script>alert("pwn")</script>
  <foreignObject width="100" height="100"><body><iframe src="javascript:alert(1)"></iframe></body></foreignObject>
  <g id="layer-title">
    <a href="javascript:alert(2)"><text x="740" y="60" onmouseover="evil()">عنوان آمن</text></a>
    <rect x="20" y="20" width="100" height="40" fill="#064e3b" />
  </g>
</svg>`;

      expect(hasUnsafeSvgMarkup(maliciousSvg)).toBe(true);

      const sanitized = sanitizeMediaSvg(maliciousSvg);
      expect(hasUnsafeSvgMarkup(sanitized)).toBe(false);
      expect(sanitized.toLowerCase()).not.toContain("<script");
      expect(sanitized.toLowerCase()).not.toContain("onload=");
      expect(sanitized.toLowerCase()).not.toContain("onclick=");
      expect(sanitized.toLowerCase()).not.toContain("onmouseover=");
      expect(sanitized.toLowerCase()).not.toContain("javascript:");
      expect(sanitized.toLowerCase()).not.toContain("<foreignobject");
      expect(sanitized.toLowerCase()).not.toContain("<iframe");
      expect(sanitized.toLowerCase()).not.toContain("<!entity");
      expect(sanitized).toContain('<g id="layer-title">');
      expect(sanitized).toContain("عنوان آمن");
    });

    it("preserves safe <clipPath> and <tspan x y dx dy> wrapping attributes", () => {
      const wrappedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" dir="rtl">
  <defs><clipPath id="clip-c1"><rect x="542" y="148" width="224" height="190" /></clipPath></defs>
  <text x="760" y="222" text-anchor="end" fill="#1e293b" font-size="13" clip-path="url(#clip-c1)"><tspan x="760" dx="0" dy="0">السطر الأول</tspan><tspan x="760" dy="24">السطر الثاني</tspan></text>
</svg>`;
      const sanitized = sanitizeMediaSvg(wrappedSvg);
      expect(hasUnsafeSvgMarkup(sanitized)).toBe(false);
      expect(sanitized).toContain('<clipPath id="clip-c1">');
      expect(sanitized).toContain('clip-path="url(#clip-c1)"');
      expect(sanitized).toContain('<tspan x="760" dx="0" dy="0">');
      expect(sanitized).toContain('<tspan x="760" dy="24">');

      const cardLines = wrapArabicSvgLines(
        "توضيح العلاقة بين التمثيل الضوئي والخلية النباتية عبر أمثلة صفية متدرجة تناسب المرحلة الابتدائية العليا.",
        22,
        3,
      );
      expect(cardLines.length).toBeLessThanOrEqual(3);
      for (const line of cardLines) {
        expect(line.length).toBeLessThanOrEqual(22);
      }
      expect(cardLines[cardLines.length - 1]?.endsWith("…")).toBe(true);
    });
  });

  describe("All 4 Media Generators (Deterministic Sandbox Mode)", () => {
    it("1. svg_infographic (gemini-nano-banana-3): produces clean RTL layered SVG with bounded tspan wrapping and scrubs PII", async () => {
      const res = await executeGeminiMediaGeneration({
        mediaKind: "svg_infographic",
        promptAr:
          "مراحل التمثيل الضوئي في النبات للطالب أحمد بن علي هوية:1023456789 جوال 0551234567",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
      });

      expect(res.mediaKind).toBe("svg_infographic");
      expect(res.providerModel).toBe(MEDIA_PROVIDER_MODELS.svg_infographic);
      expect(res.executionMode).toBe("deterministic_sandbox");
      expect(res.piiRedactedCount).toBeGreaterThanOrEqual(3);
      expect(res.promptRedactedAr).not.toContain("1023456789");
      expect(res.promptRedactedAr).not.toContain("0551234567");
      expect(res.promptRedactedAr).not.toContain("أحمد بن علي");
      expect(res.pedagogicalGateScore).toBe(100);
      expect(res.pedagogicalGate.passed).toBe(true);

      expect(res.payload.kind).toBe("svg_infographic");
      if (res.payload.kind === "svg_infographic") {
        expect(res.payload.svgMarkup).toContain("<svg");
        expect(res.payload.svgMarkup).toContain('dir="rtl"');
        expect(res.payload.svgMarkup).toContain('id="layer-title"');
        expect(res.payload.svgMarkup).toContain('id="layer-concept-1"');
        expect(res.payload.svgMarkup).toContain('id="layer-concept-2"');
        expect(res.payload.svgMarkup).toContain('id="layer-concept-3"');
        expect(res.payload.svgMarkup).toContain('id="layer-summary"');
        expect(res.payload.svgMarkup).toContain('id="layer-footer"');
        expect(res.payload.svgMarkup).toContain('<clipPath id="clip-concept-1">');
        expect(res.payload.svgMarkup).toContain('clip-path="url(#clip-concept-1)"');
        expect(res.payload.svgMarkup).toContain("<tspan ");
        expect(res.payload.svgMarkup).toContain('dy="24"');
        expect(hasUnsafeSvgMarkup(res.payload.svgMarkup)).toBe(false);
        expect(res.payload.editableLayers.length).toBeGreaterThanOrEqual(5);
        expect(res.payload.svgMarkup).not.toContain("1023456789");
      }
    });

    it("2. video_clip_10s (gemini-omni-1.2-flash): produces 3-scene 720p storyboard with zero-baked-text prompts and valid WebVTT", async () => {
      const res = await executeGeminiMediaGeneration({
        mediaKind: "video_clip_10s",
        promptAr: "شرح الكسور المتكافئة وتمثيلها البصري في 10 ثوانٍ لصف خامس",
        subjectAr: "الرياضيات",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
      });

      expect(res.mediaKind).toBe("video_clip_10s");
      expect(res.providerModel).toBe(MEDIA_PROVIDER_MODELS.video_clip_10s);
      expect(res.pedagogicalGateScore).toBe(100);
      expect(res.payload.kind).toBe("video_clip_10s");

      if (res.payload.kind === "video_clip_10s") {
        expect(res.payload.durationSeconds).toBe(10);
        expect(res.payload.resolution).toBe("720p");
        expect(res.payload.scenes).toHaveLength(3);
        expect(res.payload.scenes[0]?.startSec).toBe(0);
        expect(res.payload.scenes[0]?.endSec).toBe(3);
        expect(res.payload.scenes[1]?.startSec).toBe(3);
        expect(res.payload.scenes[1]?.endSec).toBe(7);
        expect(res.payload.scenes[2]?.startSec).toBe(7);
        expect(res.payload.scenes[2]?.endSec).toBe(10);

        for (const scene of res.payload.scenes) {
          expect(scene.visualPromptEn).toContain(SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE);
          expect(hasUnsafeSvgMarkup(scene.svgFrameMarkup)).toBe(false);
          // Keyframe SVGs must NOT bake text nodes inside visual frames
          expect(scene.svgFrameMarkup.toLowerCase()).not.toContain("<text");
        }

        expect(res.payload.webvttAr.startsWith("WEBVTT\n\n")).toBe(true);
        expect(res.payload.webvttAr).toContain("00:00.000 --> 00:03.000");
        expect(res.payload.webvttAr).toContain("00:03.000 --> 00:07.000");
        expect(res.payload.webvttAr).toContain("00:07.000 --> 00:10.000");
      }
    });

    it("3. arabic_tts (gemini-3.8-flash-tts): produces MSA script and valid RIFF/WAVE PCM audioDataUri for both speaker modes", async () => {
      for (const speakerMode of ["single_teacher", "teacher_student_dialogue"] as const) {
        const res = await executeGeminiMediaGeneration({
          mediaKind: "arabic_tts",
          promptAr: "الفرق بين الفاعل ونائب الفاعل في النحو العربي",
          subjectAr: "لغتي الخالدة",
          gradeBandAr: "المرحلة المتوسطة",
          speakerMode,
        });

        expect(res.mediaKind).toBe("arabic_tts");
        expect(res.providerModel).toBe(MEDIA_PROVIDER_MODELS.arabic_tts);
        expect(res.pedagogicalGateScore).toBe(100);
        expect(res.payload.kind).toBe("arabic_tts");

        if (res.payload.kind === "arabic_tts") {
          expect(res.payload.speakerMode).toBe(speakerMode);
          expect(res.payload.mimeType).toBe("audio/wav");
          expect(res.payload.audioDataUri.startsWith("data:audio/wav;base64,")).toBe(true);
          expect(isValidWavDataUri(res.payload.audioDataUri)).toBe(true);

          // Explicitly decode and assert RIFF/WAVE PCM header bytes (16-bit mono 16kHz)
          const rawB64 = res.payload.audioDataUri.slice("data:audio/wav;base64,".length);
          const wav = Buffer.from(rawB64, "base64");
          expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
          expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
          expect(wav.toString("ascii", 12, 16)).toBe("fmt ");
          expect(wav.readUInt16LE(20)).toBe(1); // PCM
          expect(wav.readUInt16LE(22)).toBe(1); // Mono
          expect(wav.readUInt32LE(24)).toBe(16000); // 16kHz
          expect(wav.readUInt16LE(34)).toBe(16); // 16-bit
          expect(wav.toString("ascii", 36, 40)).toBe("data");
          expect(wav.byteLength).toBeGreaterThan(1000);

          if (speakerMode === "teacher_student_dialogue") {
            expect(res.payload.scriptAr).toContain("المعلم:");
            expect(res.payload.scriptAr).toContain("المتعلّم:");
          }
        }
      }
    });

    it("4. lesson_transcribe (gemini-transcribe-1): matches K-12 vocab, generates 60s parent card, 5 exit-ticket MCQs, and 24h PDPL purge notice", async () => {
      const res = await executeGeminiMediaGeneration({
        mediaKind: "lesson_transcribe",
        promptAr: "تفريغ حصة العلوم حول الدائرة الكهربائية",
        rawTranscriptOrNotesAr:
          "شرحنا اليوم الدائرة الكهربائية البسيطة مع البطارية والمصباح والمفتاح الكهربائي وربطناها باختبارات نافس. غاب الطالب فيصل الشمري هوية:1098765432 عن الحصة في مدرسة النور الابتدائية.",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
      });

      expect(res.mediaKind).toBe("lesson_transcribe");
      expect(res.providerModel).toBe(MEDIA_PROVIDER_MODELS.lesson_transcribe);
      expect(res.piiRedactedCount).toBeGreaterThanOrEqual(3);
      expect(res.pedagogicalGateScore).toBe(100);
      expect(res.payload.kind).toBe("lesson_transcribe");

      if (res.payload.kind === "lesson_transcribe") {
        expect(res.payload.transcriptAr).not.toContain("1098765432");
        expect(res.payload.transcriptAr).not.toContain("فيصل الشمري");
        expect(res.payload.transcriptAr).not.toContain("النور الابتدائية");
        expect(res.payload.vocabularyMatchedAr).toEqual(
          expect.arrayContaining([
            "الدائرة الكهربائية",
            "البطارية",
            "المصباح",
            "المفتاح الكهربائي",
            "نافس",
          ]),
        );
        expect(res.payload.teacherSummaryAr.length).toBeGreaterThan(30);
        expect(res.payload.parentSummary60sAr).toContain("60 ثانية");
        expect(res.payload.exitTicketQuestionsAr).toHaveLength(5);
        for (const mcq of res.payload.exitTicketQuestionsAr) {
          expect(mcq.optionsAr).toHaveLength(4);
          expect(mcq.correctIndex).toBeGreaterThanOrEqual(0);
          expect(mcq.correctIndex).toBeLessThanOrEqual(3);
        }
        expect(res.payload.rawAudioPurgeNoticeAr).toContain(
          String(SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS),
        );
        expect(res.payload.rawAudioPurgeNoticeAr).toContain("PDPL");
      }
    });
  });

  describe("Failure Simulation & Production Safety Guard", () => {
    it("throws typed MediaProviderExecutionError for provider_timeout, provider_503, and invalid_output in non-production", async () => {
      for (const code of ["provider_timeout", "provider_503", "invalid_output"] as const) {
        await expect(
          executeGeminiMediaGeneration(
            {
              mediaKind: "video_clip_10s",
              promptAr: "شرح دورة الماء في الطبيعة",
              subjectAr: "العلوم",
              gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
              simulateFailure: code,
            },
            { env: { NODE_ENV: "test" } },
          ),
        ).rejects.toSatisfy((err: unknown) => {
          return (
            err instanceof MediaProviderExecutionError &&
            err.code === code &&
            err.messageAr.length > 10
          );
        });
      }
    });

    it("strictly ignores simulateFailure when NODE_ENV === 'production'", async () => {
      const res = await executeGeminiMediaGeneration(
        {
          mediaKind: "arabic_tts",
          promptAr: "مراجعة سريعة لدرس الكسور في الرياضيات",
          subjectAr: "الرياضيات",
          gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
          simulateFailure: "provider_503",
        },
        { env: { NODE_ENV: "production" } },
      );

      expect(res.executionMode).toBe("deterministic_sandbox");
      expect(res.payload.kind).toBe("arabic_tts");
      expect(res.pedagogicalGate.passed).toBe(true);
    });
  });

  describe("Live Gemini Paid-Tier + BYOG + store: false Enforcement", () => {
    it("sends ONLY scrubbed PII-free text with store: false, sanitizes returned SVG, and tags byog_gemini", async () => {
      let capturedPayload: Interactions2026Payload | null = null;
      const fakeByogKey = ["test-byog-", "gemini-key-s16-001"].join("");

      const res = await executeGeminiMediaGeneration(
        {
          mediaKind: "svg_infographic",
          promptAr: "شرح الخلية النباتية للطالب طارق الحربي هوية:1055667788",
          subjectAr: "العلوم",
          gradeBandAr: "المرحلة المتوسطة",
          liveApiKey: fakeByogKey,
          keySource: "byog",
        },
        {
          env: {
            NODE_ENV: "test",
            SERS_GEMINI_MEDIA_LIVE: "1",
            SERS_GEMINI_TIER: "paid",
          },
          clientFactory: () => ({
            interactions: {
              create: async (payload) => {
                capturedPayload = payload;
                return {
                  status: "COMPLETED",
                  text: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500" dir="rtl" onload="alert(1)"><script>evil()</script><g id="layer-title"><text x="740" y="60">الخلية النباتية</text></g><g id="layer-concept-1"><text x="740" y="140">الجدار الخلوي</text></g><g id="layer-concept-2"><text x="740" y="220">البلاستيدات الخضراء</text></g></svg>`,
                };
              },
            },
          }),
        },
      );

      expect(res.executionMode).toBe("byog_gemini");
      expect(capturedPayload).not.toBeNull();
      expect(capturedPayload!.store).toBe(false);
      expect(String(capturedPayload!.input)).not.toContain("1055667788");
      expect(String(capturedPayload!.input)).not.toContain("طارق الحربي");
      if (res.payload.kind === "svg_infographic") {
        expect(hasUnsafeSvgMarkup(res.payload.svgMarkup)).toBe(false);
        expect(res.payload.svgMarkup).not.toContain("<script");
        expect(res.payload.svgMarkup).not.toContain("onload=");
      }
    });

    it("fails closed with pdpl_paid_tier_required when SERS_GEMINI_TIER=free in live mode", async () => {
      const fakePlatformKey = ["test-platform-", "gemini-key-s16-002"].join("");
      await expect(
        executeGeminiMediaGeneration(
          {
            mediaKind: "arabic_tts",
            promptAr: "شرح درس الطاقة المتجددة",
            subjectAr: "العلوم",
            gradeBandAr: "المرحلة المتوسطة",
            liveApiKey: fakePlatformKey,
            keySource: "platform",
          },
          {
            env: {
              NODE_ENV: "test",
              SERS_GEMINI_MEDIA_LIVE: "1",
              SERS_GEMINI_TIER: "free",
            },
          },
        ),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof MediaProviderExecutionError &&
          err.code === "pdpl_paid_tier_required",
      );
    });
  });

  describe("Calibrated Pedagogical & Safety Gate (evaluatePedagogicalGate)", () => {
    it("rejects outputs containing residual PII, forbidden terms, or SVG XSS", () => {
      const forbiddenTitle = ["قائد ", "مدرسة"].join("");
      const forbiddenBrand = ["إب", "لاس"].join("");

      const badPayload: SvgInfographicPayload = {
        kind: "svg_infographic",
        svgMarkup: `<svg xmlns="http://www.w3.org/2000/svg" dir="rtl" onload="alert(1)"><script>x()</script><g id="layer-title"><text>عرض ${forbiddenTitle} مع ${forbiddenBrand} هوية:1023456789</text></g></svg>`,
        editableLayers: [
          {
            id: "layer-title",
            labelAr: "العنوان",
            textAr: `محتوى ${forbiddenTitle} ${forbiddenBrand} 1023456789`,
          },
        ],
        width: 800,
        height: 500,
      };

      const gate = evaluatePedagogicalGate({
        payload: badPayload,
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة الابتدائية",
      });

      expect(gate.passed).toBe(false);
      expect(gate.checks.zeroResidualPii).toBe(false);
      expect(gate.checks.zeroForbiddenTerms).toBe(false);
      expect(gate.checks.zeroSvgXss).toBe(false);
      expect(gate.score).toBeLessThan(40);
    });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { hashStandalonePassword, normalizeAuthEmail, verifyStandalonePassword } from "./auth-standalone";
import { ENV, getAuthConfig, getSessionConfig } from "./_core/env";
import { isGeminiAdapterConfigured, shouldUseGeminiAdapter } from "./ai-provider-adapter";
import { aiAvailability, AI_OPERATIONS } from "./ai-policy";
import { evaluateAiDataPolicy } from "./ai-data-policy";
import { appRouter } from "./root-router";

afterEach(() => vi.unstubAllEnvs());

describe("Wave 0: Standalone Auth & Session Config", () => {
  it("hashes and verifies passwords with unique scrypt-v1 salts", () => {
    const h1 = hashStandalonePassword("Sers@2026!");
    const h2 = hashStandalonePassword("Sers@2026!");
    expect(h1).toMatch(/^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    expect(h1).not.toBe(h2);
    expect(verifyStandalonePassword("Sers@2026!", h1)).toBe(true);
    expect(verifyStandalonePassword("wrong-pass", h1)).toBe(false);
    expect(normalizeAuthEmail("  Teacher@School.SA ")).toBe("teacher@school.sa");
  });

  it("allows getSessionConfig in standalone mode without OAuth URLs while getAuthConfig still enforces OAuth", () => {
    const standaloneEnv = {
      ...ENV,
      appId: "sers-saudi-app",
      cookieSecret: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGH",
      appPublicOrigin: "https://sers.edu.sa",
      oAuthServerUrl: "",
      oAuthPortalUrl: "",
      isProduction: true,
    };
    const sessionCfg = getSessionConfig(standaloneEnv);
    expect(sessionCfg.publicOrigin).toBe("https://sers.edu.sa");
    expect(sessionCfg.secureCookies).toBe(true);
    expect(() => getAuthConfig(standaloneEnv)).toThrow("configuration");
  });
});

describe("Wave 0–3: Hybrid Gemini Adapter, AI Data Policy & Routers", () => {
  it("routes to Gemini adapter when GEMINI_API_KEY is configured without Forge", () => {
    expect(isGeminiAdapterConfigured({ GEMINI_API_KEY: "test-gemini-key" })).toBe(true);
    expect(shouldUseGeminiAdapter({ GEMINI_API_KEY: "test-gemini-key" })).toBe(true);
    expect(shouldUseGeminiAdapter({ GEMINI_API_KEY: "test-gemini-key", BUILT_IN_FORGE_API_URL: "https://forge.test", BUILT_IN_FORGE_API_KEY: "forge-key" })).toBe(false);
    expect(shouldUseGeminiAdapter({ GEMINI_API_KEY: "test-gemini-key", BUILT_IN_FORGE_API_URL: "https://forge.test", BUILT_IN_FORGE_API_KEY: "forge-key", SERS_AI_PROVIDER: "gemini" })).toBe(true);

    vi.stubEnv("SERS_AI_ENABLED", "1");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    vi.stubEnv("APP_PUBLIC_ORIGIN", "https://sers.edu.sa");
    expect(aiAvailability(true).available).toBe(true);
  });

  it("registers all new Studio & ETEC operations and redacts PII while preserving inline media", () => {
    for (const op of ["generateLessonPlan", "generateWorksheet", "generateSlides", "generateNafsDrill", "voiceToEvidence", "copilotAssist", "extractEtecReport", "principalPreReview", "generateTrainingKit"] as const) {
      expect(AI_OPERATIONS).toContain(op);
    }

    const res = evaluateAiDataPolicy("voiceToEvidence", {
      roleTitle: "معلم",
      transcriptText: "الطالب STU-102 رقمه 0551234567 وهويته 1098765432 وبريده test@school.sa",
      audioDataUrl: "data:audio/webm;base64,AAAA",
    });
    expect(res.allowed).toBe(true);
    const sanitized = res.sanitizedInput as Record<string, string>;
    expect(sanitized.transcriptText).not.toContain("0551234567");
    expect(sanitized.transcriptText).not.toContain("1098765432");
    expect(sanitized.transcriptText).not.toContain("test@school.sa");
    expect(sanitized.audioDataUrl).toBe("data:audio/webm;base64,AAAA");
  });

  it("exposes standalone auth, studio, and etecPlan procedures on appRouter", () => {
    const procs = Object.keys((appRouter as any)._def.procedures);
    expect(procs).toContain("auth.register");
    expect(procs).toContain("auth.login");
    expect(procs).toContain("auth.providers");
    expect(procs).toContain("studio.generateLessonPlan");
    expect(procs).toContain("studio.generateSlides");
    expect(procs).toContain("studio.voiceToEvidence");
    expect(procs).toContain("studio.copilotAssist");
    expect(procs).toContain("etecPlan.extractFromReport");
    expect(procs).toContain("etecPlan.principalPreReview");
  });
});

import { registerHttpSecurity } from "./http-security";
import { withDocumentRenderBudget, RENDER_LIMITS } from "../render-limits";
import { ResourceLimitError, requireActive } from "../bounded-work";
import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import net from "net";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { registerOAuthRoutes } from "./oauth";
import { ENV, validateProductionBootAuthConfig } from "./env";
import { appRouter } from "../root-router";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sdk } from "./sdk";
import { seedDefaultTemplates } from "../db";
import { seedOfficialStandardsPacks } from "../standards-db";
import { registerRuntimeObservability } from "../runtime-observability";
import { registerEvidenceHttpRoutes } from "../evidence-http-routes";
import { registerPrivateOutputRoutes } from "../output-artifact-storage";
import { createCompanionHttpRouter } from "../v8-s17-companion-http";
import { startUploadQuarantineSweeper } from "../upload-reception-service";
import { getConfiguredPrivateStorage } from "../upload-runtime";
import { renderHtmlToPdf, warmPdfRenderer } from "../pdf-renderer";
import { fetchRemoteImage, RemoteImageError } from "../safe-remote-image";
import {
  AI_TRPC_BODY_MAX_BYTES,
  DOCX_BODY_MAX_BYTES,
  EXPORT_PPTX_TRPC_BODY_MAX_BYTES,
  GLOBAL_FORM_BODY_MAX_BYTES,
  GLOBAL_JSON_BODY_MAX_BYTES,
  PDF_BODY_MAX_BYTES,
  PDF_IMPORT_TRPC_BODY_MAX_BYTES,
  boundedBodyParser,
  boundedJsonBodyParser,
  httpBodyAdmission,
  isRouteSpecificBodyPath,
} from "./http-body-admission";

type AuthenticatedRequest = Request & { authUser?: User };

type RateBucket = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 10_000;

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function requireAuthenticatedUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const user = await sdk.authenticateRequest(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    req.authUser = user;
    next();
  } catch {
    res.status(401).json({ error: "Authentication required" });
  }
}

function rateLimit(name: string, maxRequests: number, windowMs: number) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const identity = req.authUser?.id ? `user:${req.authUser.id}` : `ip:${req.ip}`;
    const key = `${name}:${identity}`;
    const now = Date.now();
    const current = rateBuckets.get(key);
    const bucket = !current || current.resetAt <= now ? { count: 0, resetAt: now + windowMs } : current;
    if (!current) {
      // Reclaim expired entries, but never evict a live counter: eviction
      // would reset an attacker's budget. A saturated process fails closed.
      Array.from(rateBuckets.entries()).forEach(([oldKey, oldBucket]) => {
        if (oldBucket.resetAt <= now) rateBuckets.delete(oldKey);
      });
      if (rateBuckets.size >= MAX_RATE_BUCKETS) {
        res.setHeader("Retry-After", "1");
        res.status(429).json({ error: "Too many requests" });
        return;
      }
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);

    res.setHeader("RateLimit-Limit", String(maxRequests));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, maxRequests - bucket.count)));
    res.setHeader("RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > maxRequests) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      res.status(429).json({ error: "Too many requests" });
      return;
    }
    next();
  };
}

function serializedSize(value: unknown) {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function assertPayloadSize(value: unknown, maxBytes: number, label: string) {
  if (serializedSize(value) > maxBytes) throw new RemoteImageError(`${label} exceeds the size limit`, 413);
}

function assertSafeHtml(value: unknown) {
  if (typeof value !== "string" || value.trim().length === 0) throw new RemoteImageError("Missing html content", 400);
  if (Buffer.byteLength(value, "utf8") > 2_500_000) throw new RemoteImageError("HTML exceeds the size limit", 413);
  const activeContent = /<\s*(script|iframe|object|embed|applet|base)\b|javascript\s*:|on[a-z]+\s*=|<\s*meta\b[^>]*http-equiv\s*=|<\s*link\b/i;
  if (activeContent.test(value)) throw new RemoteImageError("Active or externally linked HTML is not allowed", 400);
  return value;
}

function safeDownloadName(value: unknown, fallback: string, extension: string) {
  const raw = typeof value === "string" ? value.normalize("NFKC") : fallback;
  const withoutPaths = raw.replace(/[\\/]+/g, "-").replace(/[\u0000-\u001f\u007f]/g, "");
  const clean = withoutPaths
    .replace(/[^A-Za-z0-9\u0600-\u06FF\u0750-\u077F._ -]+/g, "")
    .trim()
    .slice(0, 120) || fallback;
  return clean.toLowerCase().endsWith(extension) ? clean : `${clean}${extension}`;
}

function sendRouteError(res: Response, error: unknown, context: string) {
  if (error instanceof RemoteImageError || error instanceof ResourceLimitError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  console.error(JSON.stringify({ event: "route_failed", operation: context, requestId: res.getHeader("X-Request-ID") }));
  res.status(500).json({ error: `${context} failed` });
}

export function registerDocumentExportRoutes(
  app: express.Express,
  options: {
    authenticate: (req: Request) => Promise<User | null>;
    exportRateLimit?: express.RequestHandler;
  },
) {
  const requireAuthenticatedUser: express.RequestHandler = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = await options.authenticate(req);
      if (!user) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      req.authUser = user;
      next();
    } catch {
      res.status(401).json({ error: "Authentication required" });
    }
  };
  const exportRateLimit = options.exportRateLimit ?? rateLimit("export", 10, 60_000);
  const pdfBodyParser = boundedBodyParser(express.json({ limit: PDF_BODY_MAX_BYTES, strict: true, inflate: false, type: "application/json" }));
  const docxBodyParser = boundedBodyParser(express.json({ limit: DOCX_BODY_MAX_BYTES, strict: true, inflate: false, type: "application/json" }));

  app.post("/api/export-pdf", httpBodyAdmission({ maxBytes: PDF_BODY_MAX_BYTES, contentType: "application/json" }), requireAuthenticatedUser, exportRateLimit, pdfBodyParser, async (req: AuthenticatedRequest, res) => {
    try {
      assertPayloadSize(req.body, 3_000_000, "PDF request");
      const html = assertSafeHtml(req.body?.html);
      const filename = safeDownloadName(req.body?.filename, "document", ".pdf");
      const landscape = req.body?.landscape === true;
      const pdfBuffer = await renderHtmlToPdf(html, {
        format: "A4",
        landscape,
        printBackground: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
        embedOnlyFonts: true,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      res.setHeader("Content-Length", pdfBuffer.length.toString());
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(pdfBuffer);
    } catch (error) {
      sendRouteError(res, error, "PDF generation");
    }
  });

  app.post("/api/export-docx", httpBodyAdmission({ maxBytes: DOCX_BODY_MAX_BYTES, contentType: "application/json" }), requireAuthenticatedUser, exportRateLimit, docxBodyParser, async (req: AuthenticatedRequest, res) => {
    try {
      assertPayloadSize(req.body, 16_000_000, "DOCX request");
      const { data, html: rawHtml, imageBase64, width, height } = req.body ?? {};
      const filename = safeDownloadName(req.body?.filename, "document", ".docx");
      let docxBuffer: Buffer;

      if (rawHtml) {
        const html = assertSafeHtml(rawHtml);
        const { renderHtmlToDocxPuppeteer } = await import("../pdf-renderer");
        docxBuffer = await renderHtmlToDocxPuppeteer(html);
      } else if (imageBase64) {
        if (typeof imageBase64 !== "string" || imageBase64.length > 15_000_000) {
          throw new RemoteImageError("Image payload exceeds the size limit", 413);
        }
        const { renderImageToDocx, validateDocxImageInput } = await import("../docx-renderer");
        try { validateDocxImageInput(imageBase64, width, height); }
        catch { throw new RemoteImageError("Invalid PNG image payload", 400); }
        docxBuffer = await withDocumentRenderBudget(async signal => {
          requireActive(signal);
          const bytes = await renderImageToDocx(imageBase64, width, height);
          requireActive(signal);
          return bytes;
        }, RENDER_LIMITS.docxTimeoutMs);
      } else if (data) {
        assertPayloadSize(data, 5_000_000, "Structured DOCX data");
        const { renderStructuredDocx, validateStructuredDocxData } = await import("../docx-renderer");
        let validatedData: Parameters<typeof renderStructuredDocx>[0];
        try { validatedData = validateStructuredDocxData(data); }
        catch { throw new RemoteImageError("Invalid structured DOCX data", 400); }
        docxBuffer = await withDocumentRenderBudget(async signal => {
          requireActive(signal);
          const bytes = await renderStructuredDocx(validatedData);
          requireActive(signal);
          return bytes;
        }, RENDER_LIMITS.docxTimeoutMs);
      } else {
        throw new RemoteImageError("Missing data, imageBase64, or html content", 400);
      }

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      res.setHeader("Content-Length", docxBuffer.length.toString());
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(docxBuffer);
    } catch (error) {
      sendRouteError(res, error, "DOCX generation");
    }
  });
}

export function registerImageProxyRoute(
  app: express.Express,
  options: {
    authenticate: (req: Request) => Promise<User | null>;
    proxyRateLimit?: express.RequestHandler;
  },
) {
  const requireAuthenticatedUser = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = await options.authenticate(req);
      if (!user) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      req.authUser = user;
      next();
    } catch {
      res.status(401).json({ error: "Authentication required" });
    }
  };
  const proxyRateLimit = options.proxyRateLimit ?? rateLimit("image-proxy", 60, 60_000);
  app.get("/api/image-proxy", requireAuthenticatedUser, proxyRateLimit, async (req: AuthenticatedRequest, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url : "";
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({ error: "Missing or invalid url parameter" });
      return;
    }
    try {
      const image = await fetchRemoteImage(rawUrl);
      res.setHeader("Content-Type", image.contentType);
      res.setHeader("Content-Length", image.buffer.length.toString());
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Vary", "Cookie");
      res.send(image.buffer);
    } catch (error) {
      sendRouteError(res, error, "Image proxy");
    }
  });
}

export function registerTrpcJsonBodyParsers(app: express.Express) {
  const aiTrpcBodyParser = boundedJsonBodyParser(AI_TRPC_BODY_MAX_BYTES);
  const pdfImportTrpcBodyParser = boundedJsonBodyParser(PDF_IMPORT_TRPC_BODY_MAX_BYTES);
  const exportPptxTrpcBodyParser = boundedJsonBodyParser(EXPORT_PPTX_TRPC_BODY_MAX_BYTES);
  const exportDocxTrpcBodyParser = boundedJsonBodyParser(DOCX_BODY_MAX_BYTES);
  const trpcBodyParser = boundedJsonBodyParser(GLOBAL_JSON_BODY_MAX_BYTES);
  app.use("/api/trpc/ai.classifyEvidence", aiTrpcBodyParser);
  app.use("/api/trpc/ai.classifyEvidenceContent", pdfImportTrpcBodyParser);
  app.use("/api/trpc/ai.classifyEvidenceContentBatch", pdfImportTrpcBodyParser);
  app.use("/api/trpc/genAI.extractGradesFromImage", aiTrpcBodyParser);
  app.use("/api/trpc/studio.generateLessonPlan", aiTrpcBodyParser);
  app.use("/api/trpc/studio.generateWorksheet", aiTrpcBodyParser);
  app.use("/api/trpc/studio.generateSlides", aiTrpcBodyParser);
  app.use("/api/trpc/studio.generateNafsDrill", aiTrpcBodyParser);
  app.use("/api/trpc/studio.voiceToEvidence", aiTrpcBodyParser);
  app.use("/api/trpc/studio.exportDocx", exportDocxTrpcBodyParser);
  app.use("/api/trpc/etecPlan.extractFromReport", aiTrpcBodyParser);
  app.use("/api/trpc/domain.pdfImport.extractProvenance", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.reportAssistant.prepareDraft", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.reportAssistant.fillSchoolForm", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.reportAssistant.transferData", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.reportAssistant.inspireTemplate", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.export.pptx", exportPptxTrpcBodyParser);
  app.use("/api/trpc/domain.export.xlsx", exportPptxTrpcBodyParser);
  app.use("/api/trpc/domain.schoolModules.gradeAnalysis.importScores", pdfImportTrpcBodyParser);
  app.use("/api/trpc/domain.schoolModules.certBatch.preflight", aiTrpcBodyParser);
  app.use("/api/trpc/domain.schoolModules.certBatch.generate", aiTrpcBodyParser);
  app.use("/api/trpc", trpcBodyParser);
}

export async function startServer() {
  if (ENV.isProduction) validateProductionBootAuthConfig();
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  // Mount Companion Bridge BEFORE cookie-origin security & global 256KB body parser:
  // /api/companion/* uses Bearer-only auth (zero cookies), strict MV3 extension CORS,
  // its own security headers, 6MB JSON body limit on /evidence-capture, and 256KB elsewhere.
  app.use("/api/companion", createCompanionHttpRouter());
  registerHttpSecurity(app, { secure: ENV.isProduction, origin: ENV.appPublicOrigin });
  registerRuntimeObservability(app);
  registerEvidenceHttpRoutes(app, { authenticate: req => sdk.authenticateRequest(req) });
  registerPrivateOutputRoutes(app, req => sdk.authenticateRequest(req));

  const jsonBodyParser = boundedJsonBodyParser(GLOBAL_JSON_BODY_MAX_BYTES);
  const formBodyParser = boundedBodyParser(express.urlencoded({ limit: GLOBAL_FORM_BODY_MAX_BYTES, extended: false, parameterLimit: 32, inflate: false }));
  app.use((req, res, next) => {
    if (isRouteSpecificBodyPath(req.path)) { next(); return; }
    jsonBodyParser(req, res, error => error ? next(error) : formBodyParser(req, res, next));
  });
  registerOAuthRoutes(app);

  const exportRateLimit = rateLimit("export", 10, 60_000);
  const proxyRateLimit = rateLimit("image-proxy", 60, 60_000);
  registerDocumentExportRoutes(app, {
    authenticate: req => sdk.authenticateRequest(req),
    exportRateLimit,
  });
  registerImageProxyRoute(app, {
    authenticate: req => sdk.authenticateRequest(req),
    proxyRateLimit,
  });

  registerTrpcJsonBodyParsers(app);
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) console.log(`Port ${preferredPort} is busy, using port ${port} instead`);

  // Start bounded unref()'d quarantine sweeper when private upload storage is configured (P0-01)
  if (process.env.SERS_PRIVATE_STORAGE_DIR) {
    const sweeper = startUploadQuarantineSweeper({
      getStorage: () => getConfiguredPrivateStorage(),
      intervalMs: 60_000,
      onError: error => console.warn("[UploadSweeper] Quarantine sweep skipped:", error instanceof Error ? error.message : String(error)),
    });
    server.on("close", () => sweeper.stop());
  }

  server.listen(port, async () => {
    console.log(`Server running on http://localhost:${port}/`);
    void warmPdfRenderer().catch(() => undefined);
    try {
      await seedDefaultTemplates();
      await seedOfficialStandardsPacks("all");
    } catch (error) {
      console.error("[seed] Failed to seed default templates or standards packs:", error);
    }
  });
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolvePath(process.argv[1])).href;

if (isDirectEntry && process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  startServer().catch(console.error);
}

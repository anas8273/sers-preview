import { COOKIE_NAME } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { AuthRateLimitError, authCredential, consumeOAuthAttempt, createOAuthAttempt, validAuthCredential } from "../auth-session-db";
import { getOAuthAttemptCookieOptions, getSessionCookieOptions, OAUTH_ATTEMPT_COOKIE } from "./cookies";
import { AUTH_SESSION_TTL_MS, getAuthConfig, OAUTH_ATTEMPT_TTL_MS } from "./env";
import { sdk } from "./sdk";
import { safeAuthReturnPath } from "../../shared/auth-return-path";

function cookie(req: Request, name: string) {
  try { return parseCookieHeader(req.headers.cookie ?? "")[name]; } catch { return undefined; }
}
function noStore(res: Response) { res.setHeader("Cache-Control", "no-store"); res.setHeader("Referrer-Policy", "no-referrer"); }

function sendBrowserAuthUnavailable(req: Request, res: Response, status: number, jsonError: string, arabicTitle: string, arabicDetail: string) {
  const accept = req.headers.accept ?? "";
  if (accept.includes("text/html")) {
    res.status(status).type("html; charset=utf-8").send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${arabicTitle} — سيرس SERS</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font-family:"Tajawal","Cairo",system-ui,sans-serif;padding:24px;box-sizing:border-box}
    .card{max-width:440px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:32px;text-align:center;box-shadow:0 10px 30px rgba(15,23,42,.06)}
    .badge{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:700;margin-bottom:14px}
    h1{margin:0 0 10px;font-size:22px;font-weight:800;color:#0f172a}
    p{margin:0 0 24px;font-size:14px;line-height:1.7;color:#475569}
    .actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
    a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border-radius:12px;font-size:14px;font-weight:700;text-decoration:none}
    .primary{background:#0f766e;color:#fff}
    .secondary{background:#f1f5f9;color:#334155;border:1px solid #cbd5e1}
  </style>
</head>
<body>
  <main class="card" role="alert">
    <span class="badge">منصة سيرس SERS</span>
    <h1>${arabicTitle}</h1>
    <p>${arabicDetail}</p>
    <div class="actions">
      <a class="primary" href="/">العودة للرئيسية</a>
      <a class="secondary" href="/store">تصفح المتجر</a>
    </div>
  </main>
</body>
</html>`);
    return;
  }
  res.status(status).json({ error: jsonError });
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/start", async (req: Request, res: Response) => {
    noStore(res);
    try {
      const config = getAuthConfig();
      const previous = cookie(req, OAUTH_ATTEMPT_COOKIE);
      const browser = validAuthCredential(previous) ? previous : authCredential();
      const state = authCredential();
      await createOAuthAttempt({ state, browser, address: req.ip ?? req.socket.remoteAddress ?? "unknown", appId: config.appId, redirectUri: config.redirectUri, secret: config.secret, returnTo: safeAuthReturnPath(req.query.returnTo) });
      const authorize = new URL(`${config.portalUrl.replace(/\/$/, "")}/app-auth`);
      authorize.searchParams.set("appId", config.appId);
      authorize.searchParams.set("redirectUri", config.redirectUri);
      authorize.searchParams.set("state", state);
      authorize.searchParams.set("type", "signIn");
      res.cookie(OAUTH_ATTEMPT_COOKIE, browser, { ...getOAuthAttemptCookieOptions(), maxAge: OAUTH_ATTEMPT_TTL_MS });
      res.redirect(302, authorize.toString());
    } catch (error) {
      if (error instanceof AuthRateLimitError) {
        res.setHeader("Retry-After", "600");
        sendBrowserAuthUnavailable(
          req,
          res,
          429,
          "Sign-in temporarily rate limited",
          "تم تجاوز حد محاولات تسجيل الدخول مؤقتًا",
          "يرجى الانتظار بضع دقائق ثم المحاولة مرة أخرى."
        );
        return;
      }
      console.warn("[Auth] Sign-in start unavailable");
      sendBrowserAuthUnavailable(
        req,
        res,
        503,
        "Sign-in temporarily unavailable",
        "خدمة تسجيل الدخول غير متاحة حاليًا",
        "تعذّر الاتصال بمزوّد الهوية في هذه البيئة حاليًا. يمكنك العودة إلى الصفحة الرئيسية وتجربة معاينة التقرير الفورية."
      );
    }
  });

  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    noStore(res);
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const browser = cookie(req, OAUTH_ATTEMPT_COOKIE);
    if (!code || code.length > 4096 || !validAuthCredential(state) || !validAuthCredential(browser)) {
      res.status(400).json({ error: "Invalid or expired sign-in attempt" }); return;
    }
    try {
      const config = getAuthConfig();
      const attempt = await consumeOAuthAttempt({ state, browser, appId: config.appId, redirectUri: config.redirectUri });
      if (!attempt) {
        res.status(400).json({ error: "Invalid or expired sign-in attempt" }); return;
      }
      res.clearCookie(OAUTH_ATTEMPT_COOKIE, getOAuthAttemptCookieOptions());
      const token = await sdk.exchangeCodeForToken(code, config.redirectUri);
      const user = await sdk.getUserInfo(token.accessToken);
      await db.upsertUser({ openId: user.openId, name: user.name || null, email: user.email ?? null, loginMethod: user.loginMethod ?? user.platform ?? null, lastSignedIn: new Date() });
      const session = await sdk.createSessionToken(user.openId, { name: user.name || "" });
      res.cookie(COOKIE_NAME, session, { ...getSessionCookieOptions(), maxAge: AUTH_SESSION_TTL_MS });
      res.redirect(302, attempt.returnTo);
    } catch {
      // Provider exceptions can contain codes, access tokens and request headers.
      console.warn("[Auth] Sign-in callback unavailable");
      res.status(503).json({ error: "Sign-in temporarily unavailable; start again" });
    }
  });
}

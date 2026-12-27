/** Standalone local synthetic harness. Not imported by the production server. */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { type Request } from 'express';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import type { User } from '../../drizzle/schema';
import { appRouter } from '../../server/root-router';
import { registerEvidenceHttpRoutes } from '../../server/evidence-http-routes';
import { registerPrivateOutputRoutes } from '../../server/output-artifact-storage';
import {
  registerDocumentExportRoutes,
  registerImageProxyRoute,
  registerTrpcJsonBodyParsers,
} from '../../server/_core/index';
import {
  GLOBAL_JSON_BODY_MAX_BYTES,
  boundedJsonBodyParser,
  isRouteSpecificBodyPath,
} from '../../server/_core/http-body-admission';
import { getDb } from '../../server/db';
import { assertDemoConfiguration, seedDemoFixtures } from './seed-demo.mts';

export type DemoFixtureActors = {
  owner: User;
  reviewer: User;
  workId: number;
};

export function constantTimeHexEqual(value: unknown, expected: string): boolean {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{64}$/.test(value) &&
    value.length === expected.length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(expected))
  );
}

/**
 * Validates Origin/CSRF for POST /demo/session (F05 + K05):
 * - Rejects ANY explicit Origin that does not match `base` (e.g. evil cross-site origins -> 403).
 * - Handles legitimate browser form submissions where Chromium sends `Origin: null` (or omits Origin)
 *   ONLY when `Sec-Fetch-Site` is not cross-site AND a valid per-gate CSRF token accompanies the
 *   `HttpOnly; SameSite=Strict` gate cookie.
 */
export function isAllowedDemoSessionOrigin(
  req: Pick<Request, 'get' | 'body'>,
  base: string,
  expectedCsrfToken: string,
): boolean {
  const origin = req.get('origin');
  const secFetchSite = (req.get('sec-fetch-site') || '').toLowerCase();

  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  if (origin && origin !== 'null') {
    if (origin !== base) return false;
    // Same-origin explicit header: still require CSRF token if present or accept matching base + gate cookie.
    const bodyCsrf = typeof req.body?.csrf === 'string' ? req.body.csrf : undefined;
    if (bodyCsrf !== undefined && !constantTimeHexEqual(bodyCsrf, expectedCsrfToken)) {
      return false;
    }
    return true;
  }

  // `Origin: null` or absent Origin (e.g. Chromium privacy form post): MUST prove same-origin via CSRF token.
  const bodyCsrf = typeof req.body?.csrf === 'string' ? req.body.csrf : '';
  return constantTimeHexEqual(bodyCsrf, expectedCsrfToken);
}

/**
 * Validates Origin for mutating API routes in demo-server (strict fail-closed for foreign origins).
 */
export function isAllowedDemoApiOrigin(req: Pick<Request, 'method' | 'get'>, base: string): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const origin = req.get('origin');
  if (origin && origin !== base) return false;
  const secFetchSite = (req.get('sec-fetch-site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') return false;
  return true;
}

export function createDemoApp(options: {
  port: number;
  fixture: DemoFixtureActors;
  bootstrap?: string;
  gate?: string;
  csrfToken?: string;
  publicDir?: string;
}) {
  const { port, fixture } = options;
  const base = `http://127.0.0.1:${port}`;
  const bootstrap = options.bootstrap ?? randomBytes(32).toString('hex');
  const gate = options.gate ?? randomBytes(32).toString('hex');
  const csrfToken = options.csrfToken ?? randomBytes(32).toString('hex');
  const sessions = new Map<string, { user: User; expiresAt: number }>();

  const cookie = (req: Request, name: string) =>
    req.headers.cookie
      ?.split(';')
      .map(part => part.trim())
      .find(part => part.startsWith(`${name}=`))
      ?.slice(name.length + 1);

  const authenticate = async (req: Request): Promise<User | null> => {
    const token = cookie(req, 'sers_demo_session') || '';
    const session = sessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return session.user;
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (
      req.headers.host !== `127.0.0.1:${port}` ||
      !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')
    ) {
      res.status(403).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    // Use same-origin so legitimate Chromium form submissions transmit Origin: http://127.0.0.1:<port>
    // instead of `Origin: null`, while never leaking referrers externally.
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // Strict Origin/CSRF enforcement on mutating /api/* calls
  app.use('/api', (req, res, next) => {
    if (!isAllowedDemoApiOrigin(req, base)) {
      res.status(403).json({ error: 'Disallowed origin' });
      return;
    }
    next();
  });

  registerEvidenceHttpRoutes(app, { authenticate });
  registerPrivateOutputRoutes(app, authenticate);

  // Wire /api/export-pdf, /api/export-docx, and /api/image-proxy identically to server/_core/index.ts (F03/F05/K05/NEW-07)
  registerDocumentExportRoutes(app, { authenticate });
  registerImageProxyRoute(app, { authenticate });

  // Global JSON parser for non-route-specific paths + exact tRPC route-specific JSON parsers (F05/K05)
  const globalJsonParser = boundedJsonBodyParser(GLOBAL_JSON_BODY_MAX_BYTES);
  app.use((req, res, next) => {
    if (isRouteSpecificBodyPath(req.path)) {
      next();
      return;
    }
    globalJsonParser(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: '2kb' }));

  app.get('/demo', (req, res) => {
    if (constantTimeHexEqual(req.query.key, bootstrap)) {
      res.cookie('sers_demo_gate', gate, { httpOnly: true, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 });
      res.redirect('/demo');
      return;
    }
    if (!constantTimeHexEqual(cookie(req, 'sers_demo_gate'), gate)) {
      res.status(403).send('Open the local launch URL printed in the terminal.');
      return;
    }
    res
      .type('html')
      .send(
        `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>SERS — عرض اصطناعي محلي</title><body style="max-width:700px;margin:4rem auto;font-family:Arial;line-height:2"><h1>عرض SERS المحلي</h1><p>هذه بيئة اصطناعية على جهازك. لا تدخل بيانات حقيقية.</p><form method="post" action="/demo/session"><input type="hidden" name="csrf" value="${csrfToken}"><button name="actor" value="owner">الدخول بصفة المالك</button> <button name="actor" value="reviewer">الدخول بصفة المراجع</button></form><p>ارفع شاهدًا من المكتبة، اربطه بالتقرير، أنشئ نسخة، ثم عد إلى هذه الصفحة لتبديل الدور واعتمادها.</p></body></html>`,
      );
  });

  app.post('/demo/session', (req, res) => {
    if (
      !isAllowedDemoSessionOrigin(req, base, csrfToken) ||
      !constantTimeHexEqual(cookie(req, 'sers_demo_gate'), gate) ||
      !['owner', 'reviewer'].includes(req.body?.actor)
    ) {
      res.status(403).end();
      return;
    }
    const token = randomBytes(32).toString('hex');
    const old = cookie(req, 'sers_demo_session');
    if (old) sessions.delete(old);
    for (const [key, session] of sessions) if (session.expiresAt <= Date.now()) sessions.delete(key);
    if (sessions.size >= 20) {
      res.status(429).send('Restart the demo to clear sessions.');
      return;
    }
    sessions.set(token, {
      user: req.body.actor === 'owner' ? fixture.owner : fixture.reviewer,
      expiresAt: Date.now() + 8 * 60 * 60 * 1000,
    });
    res.cookie('sers_demo_session', token, { httpOnly: true, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 });
    res.redirect(req.body.actor === 'owner' ? `/work/${fixture.workId}/report` : '/reviews');
  });

  registerTrpcJsonBodyParsers(app);
  app.use(
    '/api/trpc',
    createExpressMiddleware({
      router: appRouter,
      createContext: async ({ req, res }) => ({ req, res, user: await authenticate(req) }),
    }),
  );

  // Never mask unknown /api/* routes with index.html 200 text/html (NEW-07)
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const staticDir = options.publicDir ?? resolve('dist/public');
  app.use(express.static(staticDir));
  app.get('*', (_req, res) => res.sendFile(resolve(staticDir, 'index.html')));

  return { app, base, bootstrap, gate, csrfToken, sessions };
}

async function startDemoServer() {
  assertDemoConfiguration();
  if (process.env.SERS_DEMO_HOST && process.env.SERS_DEMO_HOST !== '127.0.0.1') {
    throw new Error('Demo may only bind 127.0.0.1');
  }
  const port = Number(process.env.SERS_DEMO_PORT || '3100');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Invalid loopback demo port');
  }
  const fixture = await seedDemoFixtures();
  const { app, base, bootstrap } = createDemoApp({ port, fixture });
  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`Synthetic demo only. Open ${base}/demo?key=${bootstrap}`);
    console.log(`Return to ${base}/demo to switch owner/reviewer. All sessions end on restart.`);
  });
  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
    const db = await getDb();
    await (db as unknown as { $client: { promise(): { end(): Promise<void> } } })?.$client.promise().end();
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectEntry && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  void startDemoServer();
}

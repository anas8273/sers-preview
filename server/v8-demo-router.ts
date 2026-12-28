/**
 * SERS v8.0-S5 — Live demo sandbox router (`/demo`, no signup).
 *
 * ISOLATION CONTRACT (enforced by `server/v8-demo-isolation.test.ts`):
 *   1. This module never imports `./db`, `drizzle-orm`, `../drizzle/*`, or any
 *      tenant-scoped service — a demo session physically cannot reach real tenants.
 *   2. Procedures ignore the authenticated user entirely and never set cookies: a demo session
 *      is not an auth session and cannot unlock protected procedures.
 *   3. Writes are ephemeral (in-memory, per-session overlay), bounded, and purged
 *      automatically when the session expires (`DEMO_SESSION_TTL_MS`).
 */
import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { publicProcedure, router } from "./_core/trpc";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import {
  DEMO_ROLES,
  getDemoSnapshot,
  listDemoRoleProfiles,
  type DemoRole,
  type DemoSnapshot,
  type DemoTask,
} from "./v8-demo-data";

export const DEMO_SESSION_TTL_MS = 30 * 60_000;
export const DEMO_MAX_SESSIONS = 5_000;
export const DEMO_MAX_NOTES = 20;
export const DEMO_NOTE_MAX_LENGTH = 280;
const DEMO_SESSION_ID_RE = /^demo_[A-Za-z0-9_-]{32}$/;

export interface DemoNote {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
}

interface DemoSession {
  readonly id: string;
  readonly role: DemoRole;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly notes: DemoNote[];
  readonly taskOverrides: Map<string, DemoTask["status"]>;
}

export interface DemoSessionView extends DemoSnapshot {
  readonly sessionId: string;
  readonly role: DemoRole;
  readonly expiresAt: number;
  readonly notes: readonly DemoNote[];
  readonly sandbox: { readonly ephemeral: true; readonly ttlMs: number };
}

export class DemoSandboxStore {
  private readonly sessions = new Map<string, DemoSession>();
  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = DEMO_SESSION_TTL_MS,
    private readonly maxSessions: number = DEMO_MAX_SESSIONS,
  ) {}

  get size() {
    this.purgeExpired();
    return this.sessions.size;
  }

  /** Removes every expired session (ephemeral writes vanish with it). */
  purgeExpired(): number {
    const ts = this.now();
    let removed = 0;
    // Insertion order == creation order == expiry order (fixed TTL).
    const entries = this.sessions.entries();
    for (let entry = entries.next(); !entry.done; entry = entries.next()) {
      const [id, session] = entry.value;
      if (session.expiresAt > ts) break;
      this.sessions.delete(id);
      removed += 1;
    }
    return removed;
  }

  create(role: DemoRole): DemoSession {
    this.purgeExpired();
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next();
      if (oldest.done) break;
      this.sessions.delete(oldest.value);
    }
    const ts = this.now();
    const session: DemoSession = {
      id: `demo_${randomBytes(24).toString("base64url")}`,
      role,
      createdAt: ts,
      expiresAt: ts + this.ttlMs,
      notes: [],
      taskOverrides: new Map(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  get(sessionId: string): DemoSession | null {
    if (!DEMO_SESSION_ID_RE.test(sessionId)) return null;
    this.purgeExpired();
    const session = this.sessions.get(sessionId);
    if (!session || session.expiresAt <= this.now()) return null;
    return session;
  }

  end(sessionId: string): boolean {
    if (!DEMO_SESSION_ID_RE.test(sessionId)) return false;
    return this.sessions.delete(sessionId);
  }

  view(session: DemoSession): DemoSessionView {
    const snapshot = getDemoSnapshot(session.role);
    return {
      ...snapshot,
      tasks: snapshot.tasks.map(task => ({
        ...task,
        status: session.taskOverrides.get(task.id) ?? task.status,
      })),
      sessionId: session.id,
      role: session.role,
      expiresAt: session.expiresAt,
      notes: session.notes.map(note => ({ ...note })),
      sandbox: { ephemeral: true, ttlMs: this.ttlMs },
    };
  }

  addNote(session: DemoSession, text: string): DemoNote {
    if (session.notes.length >= DEMO_MAX_NOTES) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "بلغت الحد الأقصى للملاحظات في النسخة التجريبية." });
    }
    const note: DemoNote = { id: `demo-note-${randomBytes(6).toString("hex")}`, text, createdAt: this.now() };
    session.notes.push(note);
    return note;
  }

  setTaskStatus(session: DemoSession, taskId: string, status: DemoTask["status"]) {
    const known = getDemoSnapshot(session.role).tasks.some(task => task.id === taskId);
    if (!known) throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة في البيانات التجريبية." });
    session.taskOverrides.set(taskId, status);
  }
}

export const demoSandboxStore = new DemoSandboxStore();
const demoRateLimiter = createPublicOutputRateLimiter({ windowMs: 5 * 60_000, maxIpAttempts: 300, maxTokenAttempts: 200 });

type DemoCtx = { req?: { ip?: string; socket?: { remoteAddress?: string } } };
function enforceDemoRateLimit(ctx: DemoCtx, key: string) {
  const ip = ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
  if (!demoRateLimiter.allow(ip, key)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "طلبات كثيرة على النسخة التجريبية. حاول بعد دقائق." });
  }
}

const sessionIdSchema = z.string().trim().max(64).regex(DEMO_SESSION_ID_RE, "معرّف جلسة تجريبية غير صالح");
const demoRoleSchema = z.enum(DEMO_ROLES);

function requireSession(store: DemoSandboxStore, sessionId: string) {
  const session = store.get(sessionId);
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "انتهت الجلسة التجريبية. ابدأ جلسة جديدة." });
  }
  return session;
}

export function createDemoRouter(store: DemoSandboxStore = demoSandboxStore) {
  return router({
    roles: publicProcedure.query(() => listDemoRoleProfiles()),
    start: publicProcedure
      .input(z.object({ role: demoRoleSchema }))
      .mutation(({ ctx, input }) => {
        enforceDemoRateLimit(ctx, "start");
        return store.view(store.create(input.role));
      }),
    session: publicProcedure
      .input(z.object({ sessionId: sessionIdSchema }))
      .query(({ ctx, input }) => {
        enforceDemoRateLimit(ctx, input.sessionId);
        return store.view(requireSession(store, input.sessionId));
      }),
    addNote: publicProcedure
      .input(z.object({ sessionId: sessionIdSchema, text: z.string().trim().min(1).max(DEMO_NOTE_MAX_LENGTH) }))
      .mutation(({ ctx, input }) => {
        enforceDemoRateLimit(ctx, input.sessionId);
        const session = requireSession(store, input.sessionId);
        store.addNote(session, input.text);
        return store.view(session);
      }),
    setTaskStatus: publicProcedure
      .input(z.object({
        sessionId: sessionIdSchema,
        taskId: z.string().trim().max(64),
        status: z.enum(["todo", "in_progress", "done"]),
      }))
      .mutation(({ ctx, input }) => {
        enforceDemoRateLimit(ctx, input.sessionId);
        const session = requireSession(store, input.sessionId);
        store.setTaskStatus(session, input.taskId, input.status);
        return store.view(session);
      }),
    end: publicProcedure
      .input(z.object({ sessionId: sessionIdSchema }))
      .mutation(({ input }) => ({ ended: store.end(input.sessionId) })),
  });
}

export const demoRouter = createDemoRouter();

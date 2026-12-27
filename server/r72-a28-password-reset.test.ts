import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import {
  hashStandalonePassword,
  verifyStandalonePassword,
} from "./auth-standalone";
import {
  assertSmtpHostPolicy,
  consumePasswordReset,
  createInMemoryPasswordResetStore,
  FORGOT_PASSWORD_GENERIC_MESSAGE_AR,
  hashPasswordResetToken,
  isLoopbackSmtpHost,
  requestPasswordReset,
  sendSmtpMail,
  setPasswordResetStoreForTests,
  SmtpPolicyError,
} from "./password-reset-service";
import { isPrivateWorkspacePath } from "../client/src/components/PrivateWorkspace";

interface CapturedSmtpEmail {
  mailFrom: string;
  rcptTo: string[];
  rawData: string;
}

function startLocalLoopbackMockSmtpServer(): Promise<{
  host: string;
  port: number;
  messages: CapturedSmtpEmail[];
  close: () => Promise<void>;
}> {
  const messages: CapturedSmtpEmail[] = [];

  const server = net.createServer(socket => {
    let buffer = "";
    let inData = false;
    let dataLines: string[] = [];
    let current: CapturedSmtpEmail = { mailFrom: "", rcptTo: [], rawData: "" };

    socket.write("220 sers-mock-smtp.local ESMTP Ready\r\n");

    socket.on("data", chunk => {
      buffer += chunk.toString("utf8");
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf("\n");

        if (inData) {
          if (line === ".") {
            inData = false;
            current.rawData = dataLines
              .map(l => (l.startsWith("..") ? l.slice(1) : l))
              .join("\r\n");
            messages.push(current);
            current = { mailFrom: "", rcptTo: [], rawData: "" };
            dataLines = [];
            socket.write("250 2.0.0 Message accepted\r\n");
          } else {
            dataLines.push(line);
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO ") || upper.startsWith("HELO ")) {
          socket.write("250-sers-mock-smtp.local\r\n250 8BITMIME\r\n");
        } else if (upper.startsWith("MAIL FROM:")) {
          current.mailFrom = line.slice("MAIL FROM:".length).trim().replace(/^<|>$/g, "");
          socket.write("250 2.1.0 OK\r\n");
        } else if (upper.startsWith("RCPT TO:")) {
          current.rcptTo.push(line.slice("RCPT TO:".length).trim().replace(/^<|>$/g, ""));
          socket.write("250 2.1.5 OK\r\n");
        } else if (upper === "DATA") {
          inData = true;
          dataLines = [];
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (upper === "QUIT") {
          socket.write("221 2.0.0 Bye\r\n");
          socket.end();
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Failed to bind loopback mock SMTP server"));
        return;
      }
      resolve({
        host: "127.0.0.1",
        port: address.port,
        messages,
        close: () =>
          new Promise<void>(res => {
            server.close(() => res());
          }),
      });
    });
  });
}

function createPublicTrpcContext(origin = "http://127.0.0.1:3000"): TrpcContext {
  return {
    user: null,
    req: {
      protocol: "http",
      headers: {
        origin,
        host: new URL(origin).host,
      },
    } as unknown as TrpcContext["req"],
    res: {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
      setHeader: vi.fn(),
    } as unknown as TrpcContext["res"],
  };
}

function extractResetTokenFromEmail(rawData: string): string {
  const match = /\/reset-password\?token=([A-Za-z0-9_%-]+)/.exec(rawData);
  if (!match?.[1]) {
    throw new Error(`No /reset-password?token=... link found in email:\n${rawData}`);
  }
  return decodeURIComponent(match[1]);
}

describe("SERS R7.2 — A28 Password Reset Lifecycle & Local Loopback SMTP", () => {
  let mockSmtp: Awaited<ReturnType<typeof startLocalLoopbackMockSmtpServer>>;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    mockSmtp = await startLocalLoopbackMockSmtpServer();
  });

  afterAll(async () => {
    await mockSmtp.close();
  });

  beforeEach(() => {
    for (const key of [
      "SERS_SMTP_HOST",
      "SERS_SMTP_PORT",
      "SERS_SMTP_FROM",
      "SERS_SMTP_LOOPBACK_ONLY",
      "SERS_PASSWORD_RESET_TTL_MS",
      "APP_PUBLIC_ORIGIN",
    ]) {
      savedEnv[key] = process.env[key];
    }
    mockSmtp.messages.length = 0;
    process.env.SERS_SMTP_HOST = mockSmtp.host;
    process.env.SERS_SMTP_PORT = String(mockSmtp.port);
    process.env.SERS_SMTP_FROM = "no-reply@sers.local";
    process.env.SERS_SMTP_LOOPBACK_ONLY = "1";
    process.env.APP_PUBLIC_ORIGIN = "http://127.0.0.1:3000";
    delete process.env.SERS_PASSWORD_RESET_TTL_MS;
  });

  afterEach(() => {
    setPasswordResetStoreForTests(null);
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it("enforces strict loopback-only SMTP guard in non-production and when SERS_SMTP_LOOPBACK_ONLY=1 (zero outbound sockets)", async () => {
    expect(isLoopbackSmtpHost("127.0.0.1")).toBe(true);
    expect(isLoopbackSmtpHost("localhost")).toBe(true);
    expect(isLoopbackSmtpHost("::1")).toBe(true);
    expect(isLoopbackSmtpHost("smtp.gmail.com")).toBe(false);
    expect(isLoopbackSmtpHost("198.51.100.10")).toBe(false);

    expect(() =>
      assertSmtpHostPolicy("smtp.gmail.com", { nodeEnv: "test", loopbackOnly: undefined }),
    ).toThrow(SmtpPolicyError);
    expect(() =>
      assertSmtpHostPolicy("smtp.example.org", { nodeEnv: "production", loopbackOnly: "1" }),
    ).toThrow(SmtpPolicyError);

    await expect(
      sendSmtpMail({
        host: "smtp.example.org",
        port: 25,
        from: "no-reply@sers.local",
        to: "teacher@school.edu.sa",
        subject: "Test",
        textBody: "Should never connect",
      }),
    ).rejects.toThrow(SmtpPolicyError);
  });

  it("dispatches real RFC-5322 email via loopback SMTP, stores SHA-256 hash only, resets password, authenticates with new password, and rejects replay", async () => {
    const initialHash = hashStandalonePassword("OldPass#123");
    const store = createInMemoryPasswordResetStore([
      {
        userId: 42,
        email: "teacher.a28@school.edu.sa",
        name: "أ. نورة العتيبي",
        passwordHash: initialHash,
      },
    ]);
    setPasswordResetStoreForTests(store);

    const caller = appRouter.createCaller(createPublicTrpcContext());

    // 1. Request password reset via live tRPC auth.forgotPassword
    const forgotRes = await caller.auth.forgotPassword({
      email: "  TEACHER.A28@school.edu.sa ",
    });
    expect(forgotRes).toEqual({
      success: true,
      message: FORGOT_PASSWORD_GENERIC_MESSAGE_AR,
    });

    // 2. Real loopback mock SMTP server received exact RFC-5322 email with reset link
    expect(mockSmtp.messages).toHaveLength(1);
    const email = mockSmtp.messages[0]!;
    expect(email.mailFrom).toBe("no-reply@sers.local");
    expect(email.rcptTo).toEqual(["teacher.a28@school.edu.sa"]);
    expect(email.rawData).toContain("http://127.0.0.1:3000/reset-password?token=");

    const rawToken = extractResetTokenFromEmail(email.rawData);
    expect(rawToken.length).toBeGreaterThanOrEqual(32);

    // 3. Only SHA-256 hash is persisted in storage (raw token NEVER stored)
    const persistedTokens = store.listTokens();
    expect(persistedTokens).toHaveLength(1);
    expect(persistedTokens[0]!.tokenHash).toBe(hashPasswordResetToken(rawToken));
    expect(persistedTokens[0]!.tokenHash).not.toBe(rawToken);
    expect(persistedTokens[0]!.usedAt).toBeNull();

    // 4. Consume reset token via tRPC auth.resetPassword
    const resetRes = await caller.auth.resetPassword({
      token: rawToken,
      newPassword: "NewStrongPass#2026",
    });
    expect(resetRes.success).toBe(true);

    // 5. Old password no longer verifies; new password authenticates cleanly
    const updatedUser = store.getUserById(42)!;
    expect(verifyStandalonePassword("OldPass#123", updatedUser.passwordHash)).toBe(false);
    expect(verifyStandalonePassword("NewStrongPass#2026", updatedUser.passwordHash)).toBe(true);
    expect(persistedTokens[0]!.usedAt).not.toBeNull();

    // 6. Replay / second use of the exact same token MUST be rejected
    await expect(
      caller.auth.resetPassword({
        token: rawToken,
        newPassword: "HijackedPass#999",
      }),
    ).rejects.toMatchObject({
      name: "TRPCError",
      code: "BAD_REQUEST",
    });
    // Password remains NewStrongPass#2026 after rejected replay
    expect(verifyStandalonePassword("NewStrongPass#2026", store.getUserById(42)!.passwordHash)).toBe(true);
  });

  it("rejects expired tokens cleanly and never alters the user password", async () => {
    const initialHash = hashStandalonePassword("InitialPass#111");
    const store = createInMemoryPasswordResetStore([
      {
        userId: 77,
        email: "expired.a28@school.edu.sa",
        name: "أ. سالم الحربي",
        passwordHash: initialHash,
      },
    ]);

    const t0 = new Date("2026-12-23T10:00:00Z");
    await requestPasswordReset({
      email: "expired.a28@school.edu.sa",
      ttlMs: 5 * 60 * 1000, // 5 minutes
      now: t0,
      store,
    });

    expect(mockSmtp.messages).toHaveLength(1);
    const rawToken = extractResetTokenFromEmail(mockSmtp.messages[0]!.rawData);

    // Attempt consumption 1 second after expiry -> MUST fail with expired_token
    const expiredResult = await consumePasswordReset({
      token: rawToken,
      newPassword: "LatePass#2026",
      now: new Date(t0.getTime() + 5 * 60 * 1000 + 1000),
      store,
    });
    expect(expiredResult).toMatchObject({
      success: false,
      reason: "expired_token",
    });
    expect(verifyStandalonePassword("InitialPass#111", store.getUserById(77)!.passwordHash)).toBe(true);
    expect(verifyStandalonePassword("LatePass#2026", store.getUserById(77)!.passwordHash)).toBe(false);
  });

  it("returns identical enumeration-safe 200 response for unknown email with ZERO SMTP dispatches and ZERO tokens created", async () => {
    const store = createInMemoryPasswordResetStore([
      {
        userId: 11,
        email: "known.user@school.edu.sa",
        passwordHash: hashStandalonePassword("KnownPass#123"),
      },
    ]);
    setPasswordResetStoreForTests(store);

    const caller = appRouter.createCaller(createPublicTrpcContext());
    const unknownRes = await caller.auth.forgotPassword({
      email: "does.not.exist@school.edu.sa",
    });

    expect(unknownRes).toEqual({
      success: true,
      message: FORGOT_PASSWORD_GENERIC_MESSAGE_AR,
    });
    expect(mockSmtp.messages).toHaveLength(0);
    expect(store.listTokens()).toHaveLength(0);
  });

  it("exposes public /reset-password route, migration 0032, journal entry 32, and .sers-runtime gitignore hygiene", () => {
    expect(isPrivateWorkspacePath("/reset-password")).toBe(false);
    expect(isPrivateWorkspacePath("/login")).toBe(false);

    const root = process.cwd();
    const sqlPath = path.join(root, "drizzle", "0032_password_reset_tokens.sql");
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sqlText = fs.readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain("password_reset_tokens");
    expect(sqlText).toContain("tokenHash");
    expect(sqlText).toContain("usedAt");

    const journal = JSON.parse(
      fs.readFileSync(path.join(root, "drizzle", "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const entry32 = journal.entries.find(e => e.idx === 32);
    expect(entry32?.tag).toBe("0032_password_reset_tokens");

    const appTsx = fs.readFileSync(path.join(root, "client", "src", "App.tsx"), "utf8");
    expect(appTsx).toContain("/reset-password");
    expect(appTsx).toContain("ResetPasswordPage");

    const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toContain(".sers-runtime/");
  });
});

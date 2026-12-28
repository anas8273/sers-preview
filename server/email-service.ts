/**
 * S-08 — Transactional Email Service (SMTP + STARTTLS/AUTH, Resend API, Dev/Test Fallback)
 * with Arabic RTL HTML Templates (Password Reset, School Invitation, Order Receipt).
 *
 * Security & privacy invariants:
 * - Zero secrets or raw reset/invitation tokens are ever written to logs.
 * - Non-production SMTP hosts are strictly restricted to loopback (`127.0.0.1`, `localhost`, `::1`)
 *   unless `NODE_ENV === "production"` and `SERS_SMTP_LOOPBACK_ONLY !== "1"`.
 * - Resend API requests require explicit `RESEND_API_KEY` (or `SERS_RESEND_API_KEY`) and are never
 *   dispatched to external endpoints during automated tests unless a custom `fetchImpl` is injected.
 * - All dynamic template fields are HTML-escaped to prevent XSS/HTML injection.
 */

import { randomBytes } from "node:crypto";
import net from "node:net";
import tls from "node:tls";

export type EmailTransportMode = "resend" | "smtp" | "dev_log";

export interface TransactionalEmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  template?: "password_reset" | "school_invite" | "receipt" | "custom";
}

export interface TransactionalEmailResult {
  delivered: boolean;
  transport: EmailTransportMode;
  messageId: string;
  toDomain: string;
}

export interface RenderedEmailTemplate {
  subject: string;
  html: string;
  text: string;
  dir: "rtl";
  lang: "ar";
}

export class EmailPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailPolicyError";
  }
}

export class EmailTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailTransportError";
  }
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeActionHref(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Reject non-URL schemes (e.g. javascript:, data:)
  }
  return "#";
}

function wrapRtlEmailHtml(params: {
  title: string;
  preheader: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  const safeTitle = escapeEmailHtml(params.title);
  const safePreheader = escapeEmailHtml(params.preheader);
  const safeFooter = escapeEmailHtml(
    params.footerNote ?? "نظام السجلات التعليمية الذكي (SERS) — هذه رسالة آلية، يرجى عدم الرد عليها مباشرة.",
  );

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body dir="rtl" style="margin:0;padding:0;background-color:#f4f7f6;font-family:'Tajawal','Cairo','Segoe UI',Tahoma,Arial,sans-serif;direction:rtl;text-align:right;color:#111827;">
  <span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;">${safePreheader}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f7f6;padding:24px 12px;direction:rtl;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:12px;border:1px solid #d1dfd8;overflow:hidden;direction:rtl;text-align:right;">
          <tr>
            <td style="background-color:#0f5132;color:#ffffff;padding:20px 24px;text-align:right;">
              <div style="font-size:18px;font-weight:700;margin:0;">منصة سيرس — نظام السجلات التعليمية الذكي</div>
              <div style="font-size:13px;opacity:0.9;margin-top:4px;">${safeTitle}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;font-size:15px;line-height:1.8;color:#1f2937;text-align:right;">
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8faf9;border-top:1px solid #e5ece8;padding:16px 24px;font-size:12px;line-height:1.6;color:#4b5563;text-align:right;">
              ${safeFooter}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderPasswordResetEmail(input: {
  recipientName?: string | null;
  resetUrl: string;
  expiresMinutes?: number;
}): RenderedEmailTemplate {
  const recipient = input.recipientName?.trim() || "مستخدم منصة سيرس";
  const minutes = Math.max(1, Math.round(input.expiresMinutes ?? 30));
  const safeHref = safeActionHref(input.resetUrl);
  const subject = "إعادة تعيين كلمة المرور — منصة سيرس SERS";

  const bodyHtml = `
    <p style="margin:0 0 12px;">مرحبًا <strong>${escapeEmailHtml(recipient)}</strong>،</p>
    <p style="margin:0 0 16px;">تلقّينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك في نظام السجلات التعليمية الذكي (SERS).</p>
    <p style="margin:0 0 20px;">الرابط أدناه صالح لمدة <strong>${minutes} دقيقة</strong> ولا يُستخدم إلا مرة واحدة فقط:</p>
    <p style="margin:0 0 20px;text-align:center;">
      <a href="${escapeEmailHtml(safeHref)}" style="display:inline-block;background-color:#0f5132;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:8px;">إعادة تعيين كلمة المرور</a>
    </p>
    <p style="margin:0 0 12px;font-size:13px;color:#4b5563;">أو انسخ الرابط التالي مباشرة في المتصفح:</p>
    <p style="margin:0 0 16px;font-size:12px;word-break:break-all;direction:ltr;text-align:left;background:#f3f4f6;padding:10px;border-radius:6px;">${escapeEmailHtml(safeHref)}</p>
    <p style="margin:0;font-size:13px;color:#6b7280;">إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان ولن يتغير أي شيء في حسابك.</p>
  `.trim();

  const text = [
    `مرحباً ${recipient}،`,
    ``,
    `تلقينا طلباً لإعادة تعيين كلمة المرور لحسابك في نظام السجلات التعليمية الذكي (SERS).`,
    `استخدم الرابط التالي خلال ${minutes} دقيقة (يُستخدم مرة واحدة فقط):`,
    ``,
    safeHref,
    ``,
    `إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة ولن يتغير شيء في حسابك.`,
  ].join("\r\n");

  return {
    subject,
    html: wrapRtlEmailHtml({
      title: "إعادة تعيين كلمة المرور",
      preheader: `رابط إعادة تعيين كلمة المرور صالح لمدة ${minutes} دقيقة`,
      bodyHtml,
    }),
    text,
    dir: "rtl",
    lang: "ar",
  };
}

export function renderSchoolInviteEmail(input: {
  recipientName?: string | null;
  schoolName: string;
  inviterName?: string | null;
  roleLabelAr: string;
  inviteUrl: string;
  expiresDays?: number;
}): RenderedEmailTemplate {
  const recipient = input.recipientName?.trim() || "الزميل الكريم";
  const school = input.schoolName.trim() || "المدرسة";
  const inviter = input.inviterName?.trim() || "إدارة المدرسة";
  const roleLabel = input.roleLabelAr.trim() || "عضو";
  const days = Math.max(1, Math.round(input.expiresDays ?? 7));
  const safeHref = safeActionHref(input.inviteUrl);
  const subject = `دعوة للانضمام إلى ${school} — منصة سيرس SERS`;

  const bodyHtml = `
    <p style="margin:0 0 12px;">مرحبًا <strong>${escapeEmailHtml(recipient)}</strong>،</p>
    <p style="margin:0 0 16px;">دعاك <strong>${escapeEmailHtml(inviter)}</strong> للانضمام إلى مساحة مدرسة <strong>${escapeEmailHtml(school)}</strong> بصفة <strong>${escapeEmailHtml(roleLabel)}</strong> على منصة سيرس.</p>
    <p style="margin:0 0 20px;">الدعوة صالحة لمدة <strong>${days} أيام</strong> وتتطلب موافقتك المباشرة من حسابك:</p>
    <p style="margin:0 0 20px;text-align:center;">
      <a href="${escapeEmailHtml(safeHref)}" style="display:inline-block;background-color:#0f5132;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:8px;">مراجعة وقبول الدعوة</a>
    </p>
    <p style="margin:0;font-size:12px;word-break:break-all;direction:ltr;text-align:left;background:#f3f4f6;padding:10px;border-radius:6px;">${escapeEmailHtml(safeHref)}</p>
  `.trim();

  const text = [
    `مرحباً ${recipient}،`,
    ``,
    `دعاك ${inviter} للانضمام إلى مدرسة ${school} بصفة ${roleLabel} في منصة سيرس (SERS).`,
    `الدعوة صالحة لمدة ${days} أيام:`,
    ``,
    safeHref,
  ].join("\r\n");

  return {
    subject,
    html: wrapRtlEmailHtml({
      title: `دعوة انضمام إلى ${school}`,
      preheader: `دعوة للانضمام إلى ${school} بصفة ${roleLabel}`,
      bodyHtml,
    }),
    text,
    dir: "rtl",
    lang: "ar",
  };
}

export function renderOrderReceiptEmail(input: {
  recipientName?: string | null;
  orderRef: string;
  templateLabel: string;
  schoolContext: string;
  trackLabelAr?: string;
  createdAtAr?: string;
}): RenderedEmailTemplate {
  const recipient = input.recipientName?.trim() || "المستفيد الكريم";
  const trackLabel = input.trackLabelAr?.trim() || "طلب خدمة تصميم/تجهيز";
  const createdAt = input.createdAtAr?.trim() || new Date().toLocaleDateString("ar-SA");
  const subject = `إيصال تأكيد الطلب ${input.orderRef} — منصة سيرس SERS`;

  const bodyHtml = `
    <p style="margin:0 0 12px;">مرحبًا <strong>${escapeEmailHtml(recipient)}</strong>،</p>
    <p style="margin:0 0 16px;">تم تسجيل طلبك في منصة سيرس بنجاح، وفيما يلي ملخص الإيصال المرجعي:</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="8" border="0" style="border-collapse:collapse;margin:0 0 16px;border:1px solid #e5e7eb;font-size:14px;">
      <tr style="background:#f9fafb;"><td style="font-weight:700;border-bottom:1px solid #e5e7eb;">رقم المرجع</td><td style="border-bottom:1px solid #e5e7eb;direction:ltr;text-align:right;">${escapeEmailHtml(input.orderRef)}</td></tr>
      <tr><td style="font-weight:700;border-bottom:1px solid #e5e7eb;">القالب / الخدمة</td><td style="border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(input.templateLabel)}</td></tr>
      <tr style="background:#f9fafb;"><td style="font-weight:700;border-bottom:1px solid #e5e7eb;">المسار</td><td style="border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(trackLabel)}</td></tr>
      <tr><td style="font-weight:700;border-bottom:1px solid #e5e7eb;">المدرسة / النطاق</td><td style="border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(input.schoolContext)}</td></tr>
      <tr style="background:#f9fafb;"><td style="font-weight:700;">تاريخ الطلب</td><td>${escapeEmailHtml(createdAt)}</td></tr>
    </table>
    <p style="margin:0;font-size:13px;color:#4b5563;">يمكنك متابعة حالة الطلب من صفحة حسابك داخل المنصة في أي وقت.</p>
  `.trim();

  const text = [
    `مرحباً ${recipient}،`,
    ``,
    `تم تسجيل طلبك في منصة سيرس (SERS) بنجاح:`,
    `رقم المرجع: ${input.orderRef}`,
    `القالب / الخدمة: ${input.templateLabel}`,
    `المسار: ${trackLabel}`,
    `المدرسة / النطاق: ${input.schoolContext}`,
    `تاريخ الطلب: ${createdAt}`,
  ].join("\r\n");

  return {
    subject,
    html: wrapRtlEmailHtml({
      title: `إيصال الطلب ${input.orderRef}`,
      preheader: `تأكيد تسجيل الطلب ${input.orderRef} — ${input.templateLabel}`,
      bodyHtml,
    }),
    text,
    dir: "rtl",
    lang: "ar",
  };
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "localhost" || normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

export function resolveEmailTransportMode(env: NodeJS.ProcessEnv = process.env): EmailTransportMode {
  const resendKey = (env.RESEND_API_KEY ?? env.SERS_RESEND_API_KEY ?? "").trim();
  const smtpHost = (env.SERS_SMTP_HOST ?? "").trim();
  const smtpPort = (env.SERS_SMTP_PORT ?? "").trim();
  const preferred = (env.SERS_EMAIL_PROVIDER ?? "").trim().toLowerCase();

  if (preferred === "resend" && resendKey) return "resend";
  if (preferred === "smtp" && smtpHost && smtpPort) return "smtp";
  if (preferred === "dev_log") return "dev_log";
  // Preserve local loopback SMTP testing precedence when SMTP is explicitly configured
  if (smtpHost && smtpPort) return "smtp";
  if (resendKey) return "resend";
  return "dev_log";
}

function resolveFromAddress(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.SERS_EMAIL_FROM ?? env.SERS_SMTP_FROM ?? "").trim();
  if (configured && configured.includes("@") && !/[\r\n<>\s\u0000-\u001f]/.test(configured)) {
    return configured;
  }
  const publicOrigin = (env.APP_PUBLIC_ORIGIN ?? "").trim();
  if (publicOrigin) {
    try {
      const host = new URL(publicOrigin).hostname.toLowerCase();
      if (host && host !== "sers.local" && !host.endsWith(".local")) {
        return `no-reply@${host}`;
      }
    } catch {
      // ignore invalid origin
    }
  }
  return "no-reply@localhost";
}

function extractRecipientDomain(address: string): string {
  const idx = address.lastIndexOf("@");
  return idx > 0 ? address.slice(idx + 1).toLowerCase() : "unknown";
}

function sanitizeEmailAddress(addr: string, label: string): string {
  const trimmed = addr.trim();
  if (!trimmed || /[\r\n<>\s\u0000-\u001f]/.test(trimmed) || !trimmed.includes("@")) {
    throw new EmailTransportError(`Invalid email ${label} address`);
  }
  return trimmed;
}

function encodeRfc2047Subject(subject: string): string {
  const singleLine = subject.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]+$/.test(singleLine)) return singleLine;
  return `=?UTF-8?B?${Buffer.from(singleLine, "utf8").toString("base64")}?=`;
}

function dotStuffSmtpBody(rawMessage: string): string {
  const crlf = rawMessage.replace(/\r?\n/g, "\r\n");
  return crlf.replace(/^\./gm, "..");
}

function resolveSmtpDomain(fromAddress: string, env: NodeJS.ProcessEnv): string {
  const domain = extractRecipientDomain(fromAddress);
  if (domain && domain !== "unknown" && domain !== "sers.local" && !/[\r\n\s]/.test(domain)) {
    return domain;
  }
  const origin = (env.APP_PUBLIC_ORIGIN ?? "").trim();
  if (origin) {
    try {
      const host = new URL(origin).hostname.toLowerCase();
      if (host && host !== "sers.local" && !host.endsWith(".local")) return host;
    } catch {
      // ignore
    }
  }
  return "localhost";
}

interface SmtpReply {
  code: number;
  lines: string[];
}

async function sendViaSmtp(
  message: TransactionalEmailMessage,
  env: NodeJS.ProcessEnv,
): Promise<TransactionalEmailResult> {
  const host = (env.SERS_SMTP_HOST ?? "").trim();
  const port = Number((env.SERS_SMTP_PORT ?? "").trim());
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EmailPolicyError("Invalid SMTP host or port configuration");
  }
  const mustBeLoopback = env.NODE_ENV !== "production" || env.SERS_SMTP_LOOPBACK_ONLY === "1";
  if (mustBeLoopback && !isLoopbackHost(host)) {
    throw new EmailPolicyError(
      `Refusing non-loopback SMTP host "${host}" when NODE_ENV !== "production" or SERS_SMTP_LOOPBACK_ONLY=1`,
    );
  }

  const envelopeFrom = sanitizeEmailAddress(resolveFromAddress(env), "from");
  const envelopeTo = sanitizeEmailAddress(message.to, "to");
  const smtpDomain = resolveSmtpDomain(envelopeFrom, env);
  const messageId = `<${randomBytes(12).toString("hex")}@${smtpDomain}>`;
  const rawTimeout = Number(env.SERS_SMTP_TIMEOUT_MS ?? 8000);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 500 && rawTimeout <= 60_000 ? rawTimeout : 8000;
  const smtpUser = (env.SERS_SMTP_USER ?? "").trim();
  const smtpPass = env.SERS_SMTP_PASS ?? "";
  const useImplicitTls = env.SERS_SMTP_SECURE === "1" || port === 465;
  const useStartTls = !useImplicitTls && (env.SERS_SMTP_TLS === "1" || env.SERS_SMTP_STARTTLS === "1");

  const boundary = `sers_alt_${randomBytes(10).toString("hex")}`;
  const htmlBase64 = Buffer.from(message.html, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd();
  const rfc5322 = [
    `From: SERS <${envelopeFrom}>`,
    `To: <${envelopeTo}>`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    `Subject: ${encodeRfc2047Subject(message.subject)}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    message.text,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    htmlBase64,
    ``,
    `--${boundary}--`,
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let socket: net.Socket | tls.TLSSocket = useImplicitTls
      ? tls.connect({ host, port, servername: host })
      : net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);

    let buffer = "";
    let currentLines: string[] = [];
    const replyQueue: SmtpReply[] = [];
    let waitingReply: { resolve: (reply: SmtpReply) => void; reject: (err: Error) => void } | null = null;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (waitingReply) {
        const pending = waitingReply;
        waitingReply = null;
        pending.reject(err);
      }
      socket.destroy();
      reject(err);
    };

    const emitReply = (reply: SmtpReply) => {
      if (waitingReply) {
        const pending = waitingReply;
        waitingReply = null;
        pending.resolve(reply);
      } else {
        replyQueue.push(reply);
      }
    };

    const readReply = (): Promise<SmtpReply> => {
      if (replyQueue.length > 0) return Promise.resolve(replyQueue.shift()!);
      return new Promise<SmtpReply>((res, rej) => {
        waitingReply = { resolve: res, reject: rej };
      });
    };

    const attachSocketListeners = (sock: net.Socket | tls.TLSSocket) => {
      sock.on("data", chunk => {
        buffer += chunk.toString("utf8");
        let idx = buffer.indexOf("\n");
        while (idx !== -1) {
          const rawLine = buffer.slice(0, idx).replace(/\r$/, "");
          buffer = buffer.slice(idx + 1);
          idx = buffer.indexOf("\n");
          if (!rawLine) continue;
          const m = /^(\d{3})([ -]?)(.*)$/.exec(rawLine);
          if (!m) {
            currentLines.push(rawLine);
            continue;
          }
          const code = Number(m[1]);
          const sep = m[2];
          currentLines.push(rawLine);
          if (sep !== "-") {
            const lines = currentLines;
            currentLines = [];
            emitReply({ code, lines });
          }
        }
      });
      sock.on("timeout", () => fail(new EmailTransportError(`SMTP connection timed out after ${timeoutMs}ms`)));
      sock.on("error", err => fail(new EmailTransportError(`SMTP socket error: ${err.message}`)));
      sock.on("close", () => {
        if (!settled) fail(new EmailTransportError("SMTP socket closed unexpectedly"));
      });
    };

    const sendCommand = async (cmd: string, expectedCodes: number[]): Promise<SmtpReply> => {
      socket.write(`${cmd}\r\n`, "utf8");
      const reply = await readReply();
      if (!expectedCodes.includes(reply.code)) {
        throw new EmailTransportError(`SMTP command "${cmd.split(" ")[0]}" rejected with ${reply.code}`);
      }
      return reply;
    };

    attachSocketListeners(socket);

    void (async () => {
      try {
        const greeting = await readReply();
        if (greeting.code !== 220) {
          throw new EmailTransportError(`Unexpected SMTP greeting ${greeting.code}`);
        }
        try {
          await sendCommand(`EHLO ${smtpDomain}`, [250]);
        } catch {
          await sendCommand(`HELO ${smtpDomain}`, [250]);
        }

        if (useStartTls) {
          await sendCommand("STARTTLS", [220]);
          const prevSocket = socket;
          prevSocket.removeAllListeners("data");
          prevSocket.removeAllListeners("timeout");
          prevSocket.removeAllListeners("error");
          prevSocket.removeAllListeners("close");
          socket = tls.connect({ socket: prevSocket, servername: host });
          socket.setTimeout(timeoutMs);
          attachSocketListeners(socket);
          await new Promise<void>((res, rej) => {
            socket.once("secureConnect", () => res());
            socket.once("error", rej);
          });
          await sendCommand(`EHLO ${smtpDomain}`, [250]);
        }

        if (smtpUser) {
          const authToken = Buffer.from(`\u0000${smtpUser}\u0000${smtpPass}`, "utf8").toString("base64");
          await sendCommand(`AUTH PLAIN ${authToken}`, [235]);
        }

        await sendCommand(`MAIL FROM:<${envelopeFrom}>`, [250]);
        await sendCommand(`RCPT TO:<${envelopeTo}>`, [250, 251]);
        await sendCommand("DATA", [354]);
        socket.write(`${dotStuffSmtpBody(rfc5322)}\r\n.\r\n`, "utf8");
        const dataReply = await readReply();
        if (dataReply.code !== 250) {
          throw new EmailTransportError(`SMTP DATA rejected with ${dataReply.code}`);
        }
        try {
          socket.write("QUIT\r\n", "utf8");
          await readReply();
        } catch {
          // Best-effort QUIT
        }
        settled = true;
        socket.end();
        resolve();
      } catch (err) {
        fail(err instanceof Error ? err : new EmailTransportError(String(err)));
      }
    })();
  });

  return {
    delivered: true,
    transport: "smtp",
    messageId,
    toDomain: extractRecipientDomain(envelopeTo),
  };
}

async function sendViaResend(
  message: TransactionalEmailMessage,
  env: NodeJS.ProcessEnv,
  fetchImpl?: typeof fetch,
): Promise<TransactionalEmailResult> {
  const apiKey = (env.RESEND_API_KEY ?? env.SERS_RESEND_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new EmailPolicyError("RESEND_API_KEY is not configured");
  }
  const to = sanitizeEmailAddress(message.to, "to");
  const from = sanitizeEmailAddress(resolveFromAddress(env), "from");

  // Never send real outbound HTTP email during automated tests unless a mock fetchImpl was injected.
  if (!fetchImpl && (env.VITEST || env.NODE_ENV === "test")) {
    const fallbackId = `devlog_${randomBytes(8).toString("hex")}`;
    return {
      delivered: true,
      transport: "dev_log",
      messageId: fallbackId,
      toDomain: extractRecipientDomain(to),
    };
  }

  const endpoint = (env.SERS_RESEND_API_URL ?? "https://api.resend.com/emails").trim();
  const runner = fetchImpl ?? fetch;
  const response = await runner(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `SERS <${from}>`,
      to: [to],
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new EmailTransportError(`Resend API rejected email with status ${response.status}`);
  }
  let messageId = `resend_${randomBytes(8).toString("hex")}`;
  try {
    const payload = (await response.json()) as { id?: unknown };
    if (typeof payload?.id === "string" && payload.id.trim()) {
      messageId = payload.id.trim();
    }
  } catch {
    // Non-JSON 2xx fallback
  }

  return {
    delivered: true,
    transport: "resend",
    messageId,
    toDomain: extractRecipientDomain(to),
  };
}

export async function sendTransactionalEmail(
  message: TransactionalEmailMessage,
  options?: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    logger?: (event: Record<string, unknown>) => void;
  },
): Promise<TransactionalEmailResult> {
  const env = options?.env ?? process.env;
  const mode = resolveEmailTransportMode(env);

  if (mode === "smtp") {
    return sendViaSmtp(message, env);
  }
  if (mode === "resend") {
    return sendViaResend(message, env, options?.fetchImpl);
  }

  // Safe non-crashing dev/test logging fallback (NEVER logs raw tokens, URLs, or full emails)
  const to = sanitizeEmailAddress(message.to, "to");
  const messageId = `devlog_${randomBytes(8).toString("hex")}`;
  const toDomain = extractRecipientDomain(to);
  const logPayload = {
    event: "transactional_email_dev_fallback",
    transport: "dev_log",
    template: message.template ?? "custom",
    toDomain,
    subjectLength: message.subject.length,
    messageId,
  };
  if (options?.logger) {
    options.logger(logPayload);
  } else if (env.NODE_ENV !== "test" && !env.VITEST) {
    console.info(JSON.stringify(logPayload));
  }
  return {
    delivered: true,
    transport: "dev_log",
    messageId,
    toDomain,
  };
}

export async function sendPasswordResetEmail(
  input: Parameters<typeof renderPasswordResetEmail>[0] & { to: string },
  options?: Parameters<typeof sendTransactionalEmail>[1],
): Promise<TransactionalEmailResult> {
  const rendered = renderPasswordResetEmail(input);
  return sendTransactionalEmail(
    {
      to: input.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      template: "password_reset",
    },
    options,
  );
}

export async function sendSchoolInviteEmail(
  input: Parameters<typeof renderSchoolInviteEmail>[0] & { to: string },
  options?: Parameters<typeof sendTransactionalEmail>[1],
): Promise<TransactionalEmailResult> {
  const rendered = renderSchoolInviteEmail(input);
  return sendTransactionalEmail(
    {
      to: input.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      template: "school_invite",
    },
    options,
  );
}

export async function sendOrderReceiptEmail(
  input: Parameters<typeof renderOrderReceiptEmail>[0] & { to: string },
  options?: Parameters<typeof sendTransactionalEmail>[1],
): Promise<TransactionalEmailResult> {
  const rendered = renderOrderReceiptEmail(input);
  return sendTransactionalEmail(
    {
      to: input.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      template: "receipt",
    },
    options,
  );
}

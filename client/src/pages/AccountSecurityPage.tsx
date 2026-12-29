/**
 * SERS v8.3-S18 — Account Security & Cryptographic WebAuthn Passkeys (`/account/security`)
 *
 * Luxury Diriyah RTL Arabic security center:
 *   - Real WebAuthn FIDO2 Passkey registration (`navigator.credentials.create`)
 *   - Real WebCrypto ECDSA P-256 software authenticator fallback (real SPKI PEM + SHA-256(rpId) authenticatorData)
 *   - Active & revoked Passkeys management table with algorithm, signCount, last used timestamp & instant revocation
 *   - Progressive WebAuthn client capability detection & Signal API sync (feature-detected)
 *   - Quick navigation links to PDPL Privacy Center (`/account/privacy`) & SERS Companion (`/account/companion`)
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  XCircle,
} from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  PASSKEY_ALG_LABELS,
  PASSKEY_TRANSPORTS,
  type PasskeyTransport,
  type UserPasskeyDto,
} from "@shared/v8-s18-national-scale-contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";

// ─── WebAuthn & WebCrypto Pure Browser Helpers (Zero `any`) ──────────────────

interface ExtendedPublicKeyCredentialStatic {
  getClientCapabilities?: () => Promise<Partial<Record<string, boolean>>>;
  signalUnknownCredential?: (options: {
    rpId: string;
    credentialId: string;
  }) => Promise<void>;
  signalAllAcceptedCredentials?: (options: {
    rpId: string;
    userId: string;
    allAcceptedCredentialIds: string[];
  }) => Promise<void>;
}

function getExtendedPublicKeyCredential(): ExtendedPublicKeyCredentialStatic | null {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    return null;
  }
  return window.PublicKeyCredential as ExtendedPublicKeyCredentialStatic;
}

function isValidBase64Url(value: string): boolean {
  return (
    value.length > 0 &&
    value.length % 4 !== 1 &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + "=".repeat(padLength));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function spkiDerToPem(der: ArrayBuffer): string {
  const bytes = new Uint8Array(der);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 = btoa(binary);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

function filterValidTransports(raw: string[] | undefined): PasskeyTransport[] {
  if (!raw || raw.length === 0) return ["internal"];
  const allowed = new Set<string>(PASSKEY_TRANSPORTS);
  const filtered: PasskeyTransport[] = [];
  for (const item of raw) {
    if (allowed.has(item)) {
      filtered.push(item as PasskeyTransport);
    }
  }
  return filtered.length > 0 ? filtered : ["internal"];
}

const TRANSPORT_LABELS_AR: Readonly<Record<PasskeyTransport, string>> = {
  internal: "مدمج بالجهاز",
  hybrid: "هجين (جوال / QR)",
  usb: "مفتاح USB",
  nfc: "شريحة NFC",
  ble: "بلوتوث",
};

function fmtText(value: string, mode: NumeralMode): string {
  return formatNumeralString(value, mode);
}

function fmtNum(value: number, mode: NumeralMode): string {
  return formatNumeralString(String(value), mode);
}

function fmtIsoDateTime(iso: string | null | undefined, mode: NumeralMode): string {
  if (!iso) return "لم يُستخدم بعد";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return fmtText(iso, mode);
  }
  try {
    const formatted = new Intl.DateTimeFormat("ar-SA", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(parsed);
    return fmtText(formatted, mode);
  } catch {
    return fmtText(iso.slice(0, 16), mode);
  }
}

function extractErrorMessage(err: unknown, fallbackAr: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallbackAr;
}

function mapWebAuthnErrorAr(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "InvalidStateError") {
      return "هذا الجهاز أو مفتاح الأمان مسجّل بالفعل لحسابك الحالي.";
    }
    if (err.name === "NotAllowedError") {
      return "تم إلغاء عملية المصادقة أو انتهت المهلة، أو لا يتوفر قارئ بصمة مفعّل على هذا الجهاز. يمكنك استخدام خيار «مفتاح مرور برمجي P-256» أدناه.";
    }
    if (err.name === "AbortError") {
      return "تم إيقاف عملية تسجيل مفتاح المرور.";
    }
    if (err.name === "SecurityError") {
      return "يتطلب WebAuthn اتصالاً آمناً (HTTPS أو localhost) ومطابقة نطاق الهوية (RP ID).";
    }
  }
  return extractErrorMessage(
    err,
    "تعذّر إتمام تسجيل مفتاح المرور عبر الجهاز. يمكنك استخدام مفتاح المرور البرمجي P-256 أدناه.",
  );
}

const SECURITY_GUARANTEE_PILLS: ReadonlyArray<{
  readonly id: string;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "fido2-webauthn",
    labelAr: "معيار FIDO2 / WebAuthn المقاوم للتصيد",
    icon: Fingerprint,
  },
  {
    id: "crypto-es256",
    labelAr: "تحقق تشفيري حقيقي ES256 / RS256",
    icon: Lock,
  },
  {
    id: "replay-clone-guard",
    labelAr: "منع إعادة الاستخدام وكشف استنساخ العداد",
    icon: ShieldCheck,
  },
  {
    id: "nca-ecc-aligned",
    labelAr: "متوافق مع ضابط NCA-ECC-2-2-1",
    icon: CheckCircle2,
  },
] as const;

// ─── Main Page Component ─────────────────────────────────────────────────────

export default function AccountSecurityPage() {
  const { user, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [deviceLabelAr, setDeviceLabelAr] = useState("");
  const [busyKind, setBusyKind] = useState<"webauthn" | "software_p256" | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "revoked">("all");
  const [revokeTarget, setRevokeTarget] = useState<UserPasskeyDto | null>(null);
  const [platformCapable, setPlatformCapable] = useState<boolean | null>(null);
  const [lastKnownRpId, setLastKnownRpId] = useState<string | null>(null);
  const [lastKnownUserIdB64, setLastKnownUserIdB64] = useState<string | null>(null);
  const [lastActionNotice, setLastActionNotice] = useState<string | null>(null);

  // Feature-detect platform passkey capabilities on mount (Modern Web Guidance)
  useEffect(() => {
    let active = true;
    async function detectCapabilities() {
      const pkc = getExtendedPublicKeyCredential();
      if (!pkc) {
        if (active) setPlatformCapable(false);
        return;
      }
      if (typeof pkc.getClientCapabilities === "function") {
        try {
          const caps = await pkc.getClientCapabilities();
          if (active) {
            setPlatformCapable(Boolean(caps.passkeyPlatformAuthenticator));
          }
          return;
        } catch {
          // Fall through to legacy platform authenticator check
        }
      }
      if (
        typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable ===
        "function"
      ) {
        try {
          const available =
            await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
          if (active) setPlatformCapable(available);
          return;
        } catch {
          // ignore
        }
      }
      if (active) setPlatformCapable(false);
    }
    void detectCapabilities();
    return () => {
      active = false;
    };
  }, []);

  const passkeysQuery = trpc.nationalScale.passkeys.list.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
    staleTime: 15_000,
  });

  const beginRegMutation = trpc.nationalScale.passkeys.beginRegistration.useMutation();
  const finishRegMutation = trpc.nationalScale.passkeys.finishRegistration.useMutation();
  const revokeMutation = trpc.nationalScale.passkeys.revoke.useMutation();

  const passkeys = useMemo<UserPasskeyDto[]>(
    () => passkeysQuery.data ?? [],
    [passkeysQuery.data],
  );

  const stats = useMemo(() => {
    let activeCount = 0;
    let revokedCount = 0;
    let totalSignIns = 0;
    for (const key of passkeys) {
      if (key.revokedAt) {
        revokedCount += 1;
      } else {
        activeCount += 1;
      }
      totalSignIns += key.signCount;
    }
    return { activeCount, revokedCount, totalSignIns };
  }, [passkeys]);

  const filteredPasskeys = useMemo(() => {
    if (statusFilter === "active") return passkeys.filter((k) => !k.revokedAt);
    if (statusFilter === "revoked") return passkeys.filter((k) => Boolean(k.revokedAt));
    return passkeys;
  }, [passkeys, statusFilter]);

  // Passive Signal API sync helper (feature-detected, non-fatal console.warn)
  const syncAcceptedWithPasswordManager = useCallback(
    async (rpId: string | null, userIdB64: string | null, activeKeys: UserPasskeyDto[]) => {
      const pkc = getExtendedPublicKeyCredential();
      if (!pkc?.signalAllAcceptedCredentials || !rpId || !userIdB64) return;
      if (!isValidBase64Url(userIdB64)) return;
      const ids = activeKeys
        .filter((k) => !k.revokedAt)
        .map((k) => k.credentialId)
        .filter(isValidBase64Url);
      try {
        await pkc.signalAllAcceptedCredentials({
          rpId,
          userId: userIdB64,
          allAcceptedCredentialIds: ids,
        });
      } catch (err) {
        console.warn("WebAuthn signalAllAcceptedCredentials sync warning:", err);
      }
    },
    [],
  );

  // ── 1. Real WebAuthn Hardware / Platform Passkey Registration ──────────────
  const handleRegisterWebAuthn = async () => {
    if (busyKind) return;
    if (
      typeof window === "undefined" ||
      typeof window.PublicKeyCredential === "undefined" ||
      !navigator.credentials?.create
    ) {
      toast.error(
        "المتصفح الحالي لا يدعم WebAuthn. يمكنك استخدام خيار «تسجيل مفتاح مرور برمجي P-256» أدناه.",
      );
      return;
    }

    const trimmedLabel = deviceLabelAr.trim();
    const label = trimmedLabel.length >= 2 ? trimmedLabel : "مفتاح مرور الجهاز (WebAuthn)";
    setBusyKind("webauthn");
    setLastActionNotice(null);

    try {
      const challengeDto = await beginRegMutation.mutateAsync({
        deviceLabelAr: label,
      });
      setLastKnownRpId(challengeDto.rpId);
      setLastKnownUserIdB64(challengeDto.userIdBase64Url);

      const publicKeyOptions: PublicKeyCredentialCreationOptions = {
        challenge: base64UrlToBytes(challengeDto.challenge),
        rp: {
          id: challengeDto.rpId,
          name: challengeDto.rpName,
        },
        user: {
          id: base64UrlToBytes(challengeDto.userIdBase64Url),
          name: challengeDto.userEmail,
          displayName: challengeDto.userDisplayName,
        },
        pubKeyCredParams: challengeDto.pubKeyCredParams,
        timeout: challengeDto.timeoutMs,
        attestation: "none",
        excludeCredentials: challengeDto.excludeCredentialIds
          .filter(isValidBase64Url)
          .map((id) => ({
            type: "public-key",
            id: base64UrlToBytes(id),
          })),
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
      };

      let credential: Credential | null = null;
      try {
        credential = await navigator.credentials.create({
          publicKey: publicKeyOptions,
        });
      } catch (webauthnErr) {
        toast.error(mapWebAuthnErrorAr(webauthnErr));
        return;
      }

      if (
        !(credential instanceof PublicKeyCredential) ||
        !(credential.response instanceof AuthenticatorAttestationResponse)
      ) {
        toast.error("استجابة مفتاح المرور غير صالحة من المتصفح.");
        return;
      }

      const attestationResponse = credential.response;
      const publicKeyDer =
        typeof attestationResponse.getPublicKey === "function"
          ? attestationResponse.getPublicKey()
          : null;
      const authenticatorDataBuf =
        typeof attestationResponse.getAuthenticatorData === "function"
          ? attestationResponse.getAuthenticatorData()
          : null;

      if (!publicKeyDer || !authenticatorDataBuf) {
        toast.error(
          "المتصفح لم يرجع المفتاح العام بصيغة SPKI. جرّب تحديث المتصفح أو استخدم مفتاح المرور البرمجي P-256 أدناه.",
        );
        return;
      }

      const credentialId = bytesToBase64Url(new Uint8Array(credential.rawId));
      const publicKeySpkiPem = spkiDerToPem(publicKeyDer);
      const coseAlgorithm =
        typeof attestationResponse.getPublicKeyAlgorithm === "function"
          ? attestationResponse.getPublicKeyAlgorithm()
          : -7;
      const clientDataJsonBase64Url = bytesToBase64Url(
        new Uint8Array(attestationResponse.clientDataJSON),
      );
      const authenticatorDataBase64Url = bytesToBase64Url(
        new Uint8Array(authenticatorDataBuf),
      );
      const transports = filterValidTransports(
        typeof attestationResponse.getTransports === "function"
          ? attestationResponse.getTransports()
          : undefined,
      );

      // Segregated try/catch for server verification + Signal API cleanup
      try {
        const saved = await finishRegMutation.mutateAsync({
          challenge: challengeDto.challenge,
          credentialId,
          publicKeySpkiPem,
          coseAlgorithm,
          clientDataJsonBase64Url,
          authenticatorDataBase64Url,
          transports,
          deviceLabelAr: label,
        });
        setDeviceLabelAr("");
        setLastActionNotice(`تم تسجيل مفتاح المرور «${saved.deviceLabelAr}» وتفعيله بنجاح.`);
        toast.success(`تم تسجيل مفتاح المرور «${saved.deviceLabelAr}» بنجاح`);
        await utils.nationalScale.passkeys.list.invalidate();
      } catch (serverErr) {
        const pkc = getExtendedPublicKeyCredential();
        if (pkc?.signalUnknownCredential && isValidBase64Url(credentialId)) {
          try {
            await pkc.signalUnknownCredential({
              rpId: challengeDto.rpId,
              credentialId,
            });
          } catch (signalErr) {
            console.warn("WebAuthn signalUnknownCredential warning:", signalErr);
          }
        }
        toast.error(extractErrorMessage(serverErr, "فشل التحقق التشفيري من مفتاح المرور على الخادم."));
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "تعذّر بدء تسجيل مفتاح المرور."));
    } finally {
      setBusyKind(null);
    }
  };

  // ── 2. Real WebCrypto ECDSA P-256 Software Authenticator Fallback ──────────
  const handleRegisterSoftwareP256 = async () => {
    if (busyKind) return;
    if (
      typeof window === "undefined" ||
      !window.crypto?.subtle ||
      !window.crypto?.getRandomValues
    ) {
      toast.error("واجهة التشفير WebCrypto غير متوفرة في هذا المتصفح.");
      return;
    }

    const trimmedLabel = deviceLabelAr.trim();
    const label =
      trimmedLabel.length >= 2 ? trimmedLabel : "مفتاح مرور برمجي P-256 (المتصفح)";
    setBusyKind("software_p256");
    setLastActionNotice(null);

    try {
      const challengeDto = await beginRegMutation.mutateAsync({
        deviceLabelAr: label,
      });
      setLastKnownRpId(challengeDto.rpId);
      setLastKnownUserIdB64(challengeDto.userIdBase64Url);

      // 1. Real ECDSA P-256 key pair via browser WebCrypto
      const keyPair = await window.crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      const spkiDer = await window.crypto.subtle.exportKey("spki", keyPair.publicKey);
      const publicKeySpkiPem = spkiDerToPem(spkiDer);

      // 2. Cryptographically random 32-byte credentialId (unpadded Base64URL)
      const credIdBytes = new Uint8Array(32);
      window.crypto.getRandomValues(credIdBytes);
      const credentialId = bytesToBase64Url(credIdBytes);

      // 3. Standard WebAuthn clientDataJSON
      const clientDataPayload = JSON.stringify({
        type: "webauthn.create",
        challenge: challengeDto.challenge,
        origin: window.location.origin,
        crossOrigin: false,
      });
      const clientDataBytes = new TextEncoder().encode(clientDataPayload);
      const clientDataJsonBase64Url = bytesToBase64Url(clientDataBytes);

      // 4. Real 37-byte WebAuthn authenticatorData: SHA-256(rpId) [32B] + flags (0x05 = UP|UV) [1B] + signCount (0) [4B]
      const rpIdHashBuf = await window.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(challengeDto.rpId),
      );
      const authData = new Uint8Array(37);
      authData.set(new Uint8Array(rpIdHashBuf), 0);
      authData[32] = 0x05; // User Present (0x01) + User Verified (0x04)
      authData[33] = 0;
      authData[34] = 0;
      authData[35] = 0;
      authData[36] = 0;
      const authenticatorDataBase64Url = bytesToBase64Url(authData);

      // 5. Server cryptographic verification & persistence
      const saved = await finishRegMutation.mutateAsync({
        challenge: challengeDto.challenge,
        credentialId,
        publicKeySpkiPem,
        coseAlgorithm: -7,
        clientDataJsonBase64Url,
        authenticatorDataBase64Url,
        transports: ["internal"],
        deviceLabelAr: label,
        backedUp: false,
      });

      setDeviceLabelAr("");
      setLastActionNotice(
        `تم توليد وتوثيق مفتاح المرور البرمجي P-256 («${saved.deviceLabelAr}») وحفظ المفتاح العام SPKI بنجاح.`,
      );
      toast.success(`تم تسجيل مفتاح المرور البرمجي P-256 بنجاح`);
      await utils.nationalScale.passkeys.list.invalidate();
    } catch (err) {
      toast.error(
        extractErrorMessage(err, "تعذّر تسجيل مفتاح المرور البرمجي P-256. حاول مرة أخرى."),
      );
    } finally {
      setBusyKind(null);
    }
  };

  // ── 3. Instant Passkey Revocation ────────────────────────────────────────
  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    try {
      await revokeMutation.mutateAsync({ passkeyId: target.id });
      toast.success(`تم إلغاء مفتاح المرور «${target.deviceLabelAr}» فوراً`);
      setLastActionNotice(`تم إلغاء مفتاح المرور «${target.deviceLabelAr}» وإيقاف صلاحيته للدخول.`);
      const refreshed = await passkeysQuery.refetch();
      if (refreshed.data) {
        await syncAcceptedWithPasswordManager(
          lastKnownRpId,
          lastKnownUserIdB64,
          refreshed.data,
        );
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "تعذّر إلغاء مفتاح المرور."));
    }
  };

  // ── Auth Loading / Unauthenticated States ────────────────────────────────
  if (authLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6 dark:bg-slate-950"
      >
        <div className="mx-auto max-w-5xl space-y-4" aria-busy="true">
          <div className="h-40 animate-pulse rounded-3xl bg-white dark:bg-slate-900" />
          <div className="h-64 animate-pulse rounded-3xl bg-white dark:bg-slate-900" />
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="account-security-unauthenticated"
        className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6 dark:bg-slate-950"
      >
        <div className="mx-auto max-w-4xl">
          <section className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-6 text-white shadow-sm">
            <h1
              className="text-2xl font-black text-white dark:text-white sm:text-3xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              أمان الحساب ومفاتيح المرور (WebAuthn Passkeys)
            </h1>
            <p className="mt-2 text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90">
              يلزم تسجيل الدخول لإدارة مفاتيح المرور التشفيرية (FaceID / بصمة / P-256) ومراجعة سجل
              المفاتيح النشطة والملغاة.
            </p>
            <a
              href={getLoginUrl("/account/security")}
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#F3DFA2] px-5 py-2.5 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9]"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              تسجيل الدخول للمتابعة
            </a>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="account-security-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 text-slate-900 sm:px-6 lg:pt-6 dark:bg-slate-950 dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* 1. Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header
          data-testid="security-hero-banner"
          className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  WebAuthn · FIDO2 · KS-15
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F3DFA2]/45 bg-[#F3DFA2]/15 px-3 py-1 text-xs font-bold text-[#F3DFA2]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  متوافق مع ضوابط NCA ECC
                </span>
              </div>

              <h1
                data-testid="security-hero-heading"
                className="mt-3 text-2xl font-black leading-snug text-white dark:text-white sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                أمان الحساب ومفاتيح المرور التشفيرية (Passkeys)
              </h1>

              <p
                data-testid="security-hero-subtitle"
                className="mt-2 max-w-3xl text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90"
              >
                احمِ حسابك التربوي بمصادقة مقاومة للتصيد عبر FaceID أو البصمة أو مفتاح أمان USB أو
                مفتاح مرور برمجي P-256، مع تحقق تشفيري فعلي ومنع إعادة الاستخدام وإلغاء فوري لأي جهاز.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              <Link
                href="/account"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-bold text-white transition hover:bg-white/20"
              >
                العودة للحساب
              </Link>
            </div>
          </div>

          {/* 4 Security Guarantee Pills */}
          <ul
            aria-label="ضمانات الأمان التشفيرية لمفاتيح المرور"
            className="mt-4 grid grid-cols-1 gap-2 border-t border-white/15 pt-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            {SECURITY_GUARANTEE_PILLS.map((pill) => {
              const Icon = pill.icon;
              return (
                <li
                  key={pill.id}
                  className="flex min-w-0 items-center gap-2 rounded-xl border border-white/15 bg-emerald-950/50 px-3 py-2.5 text-xs font-bold text-emerald-50"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#F3DFA2]" aria-hidden="true" />
                  <span className="min-w-0 leading-5">{pill.labelAr}</span>
                </li>
              );
            })}
          </ul>

          {/* Live Security Stats Strip */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">المفاتيح النشطة</p>
              <p
                data-testid="stat-active-passkeys"
                className="mt-0.5 text-xl font-black text-[#F3DFA2] tabular-nums"
              >
                {fmtNum(stats.activeCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">المفاتيح الملغاة</p>
              <p
                data-testid="stat-revoked-passkeys"
                className="mt-0.5 text-xl font-black text-white tabular-nums"
              >
                {fmtNum(stats.revokedCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">مرات التحقق التشفيري</p>
              <p
                data-testid="stat-total-signcount"
                className="mt-0.5 text-xl font-black text-emerald-200 tabular-nums"
              >
                {fmtNum(stats.totalSignIns, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">جاهزية بصمة الجهاز</p>
              <p className="mt-1 text-xs font-extrabold text-white">
                {platformCapable === null
                  ? "جارٍ الفحص..."
                  : platformCapable
                    ? "مدعومة (WebAuthn)"
                    : "متاح عبر P-256 / مفتاح خارجي"}
              </p>
            </div>
          </div>
        </header>

        {/* 2. Register New Passkey Card (Hardware WebAuthn + Software P-256 Fallback) */}
        <section
          data-testid="passkey-register-card"
          aria-labelledby="passkey-register-heading"
          className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2
                id="passkey-register-heading"
                className="text-lg font-black text-slate-950 dark:text-white"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                إضافة مفتاح مرور جديد لحسابك
              </h2>
              <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                اختر اسماً واضحاً للجهاز ثم اضغط على تسجيل مفتاح المرور عبر بصمة الجهاز أو مفتاح
                الأمان، أو استخدم الخيار البرمجي القياسي (ECDSA P-256) في المتصفحات التي لا تحتوي على
                قارئ بصمة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void passkeysQuery.refetch()}
              disabled={passkeysQuery.isFetching}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${passkeysQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              تحديث القائمة
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <label
                htmlFor="passkey-device-label"
                className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                تسمية الجهاز أو مفتاح المرور (اختياري)
              </label>
              <input
                id="passkey-device-label"
                data-testid="passkey-device-label-input"
                type="text"
                maxLength={120}
                value={deviceLabelAr}
                onChange={(e) => setDeviceLabelAr(e.target.value)}
                placeholder="مثال: آيفون المدرسة، جهاز المعمل، مفتاح YubiKey"
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-col justify-end gap-2.5 sm:flex-row lg:col-span-7">
              <button
                type="button"
                data-testid="register-webauthn-passkey-btn"
                disabled={busyKind !== null}
                onClick={() => void handleRegisterWebAuthn()}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-[#094735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] disabled:opacity-60"
              >
                {busyKind === "webauthn" ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Fingerprint className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>إضافة مفتاح مرور جديد (FaceID / بصمة / مفتاح أمان)</span>
              </button>

              <button
                type="button"
                data-testid="register-software-p256-passkey-btn"
                disabled={busyKind !== null}
                onClick={() => void handleRegisterSoftwareP256()}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-[#C8A24B] bg-[#FFFBEB] px-4 py-2.5 text-xs font-extrabold text-[#3F2E05] transition hover:bg-[#FEF3C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] disabled:opacity-60 dark:border-amber-600/60 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-950/80"
              >
                {busyKind === "software_p256" ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>تسجيل مفتاح مرور برمجي P-256 (للمتصفحات بدون قارئ بصمة)</span>
              </button>
            </div>
          </div>

          {lastActionNotice && (
            <div
              role="status"
              data-testid="passkey-action-notice"
              className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{lastActionNotice}</span>
            </div>
          )}
        </section>

        {/* 3. Active & Revoked Passkeys Management Table */}
        <section
          data-testid="passkeys-list-section"
          aria-labelledby="passkeys-list-heading"
          className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2
                id="passkeys-list-heading"
                className="text-base font-black text-slate-950 dark:text-white"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                سجل مفاتيح المرور المسجّلة ({fmtNum(passkeys.length, numeralMode)})
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                يمكنك متابعة خوارزمية التوقيع وعداد الاستخدام وآخر تاريخ دخول، وإلغاء أي مفتاح فوراً
                عند فقدان الجهاز.
              </p>
            </div>

            <div
              role="group"
              aria-label="تصفية مفاتيح المرور"
              className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800"
            >
              {(
                [
                  { id: "all", label: `الكل (${fmtNum(passkeys.length, numeralMode)})` },
                  { id: "active", label: `النشطة (${fmtNum(stats.activeCount, numeralMode)})` },
                  { id: "revoked", label: `الملغاة (${fmtNum(stats.revokedCount, numeralMode)})` },
                ] as const
              ).map((pill) => {
                const selected = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setStatusFilter(pill.id)}
                    className={`min-h-9 rounded-lg px-3 text-xs font-bold transition ${
                      selected
                        ? "bg-[#0D5C46] text-white shadow-2xs"
                        : "text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>

          {passkeysQuery.isLoading ? (
            <div className="mt-5 flex items-center justify-center gap-2 py-10 text-xs font-bold text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              جارٍ تحميل مفاتيح المرور...
            </div>
          ) : passkeysQuery.error ? (
            <div
              role="alert"
              className="mt-5 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{passkeysQuery.error.message}</span>
            </div>
          ) : filteredPasskeys.length === 0 ? (
            <div
              data-testid="passkeys-empty-state"
              className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center dark:border-slate-700 dark:bg-slate-800/40"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-300">
                <KeyRound className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-extrabold text-slate-900 dark:text-white">
                لا توجد مفاتيح مرور في هذا العرض حالياً
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                سجّل أول مفتاح مرور لحسابك بالأعلى لتفعيل الدخول بدون كلمة مرور ومضاعفة أمان الحساب.
              </p>
            </div>
          ) : (
            <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700">
              <table
                data-testid="passkeys-table"
                className="w-full min-w-[680px] border-collapse text-right text-xs"
              >
                <caption className="sr-only">جدول مفاتيح المرور المسجلة للحساب</caption>
                <thead className="bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-extrabold dark:border-slate-700">
                      الجهاز والمفتاح
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-extrabold dark:border-slate-700">
                      الخوارزمية والنقل
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-extrabold dark:border-slate-700">
                      العداد (signCount)
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-extrabold dark:border-slate-700">
                      آخر استخدام / الإنشاء
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-extrabold dark:border-slate-700">
                      الحالة والإجراء
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
                  {filteredPasskeys.map((key) => {
                    const isRevoked = Boolean(key.revokedAt);
                    const algLabel =
                      PASSKEY_ALG_LABELS[key.coseAlgorithm] ??
                      `COSE (${fmtNum(key.coseAlgorithm, numeralMode)})`;
                    return (
                      <tr
                        key={key.id}
                        data-testid={`passkey-row-${key.id}`}
                        className="align-middle hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                                isRevoked
                                  ? "bg-slate-100 text-slate-500 dark:bg-slate-800"
                                  : "bg-emerald-50 text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-300"
                              }`}
                            >
                              <Smartphone className="h-4 w-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-extrabold text-slate-950 dark:text-white">
                                {key.deviceLabelAr}
                              </p>
                              <code
                                dir="ltr"
                                className="mt-0.5 block max-w-[180px] truncate text-[10px] text-slate-500 dark:text-slate-400"
                              >
                                {key.credentialId}
                              </code>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            dir="ltr"
                            className="inline-flex rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-700"
                          >
                            {algLabel}
                          </span>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {key.transports.map((t) => (
                              <span
                                key={t}
                                className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              >
                                {TRANSPORT_LABELS_AR[t] ?? t}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-lg bg-emerald-50 px-2.5 py-1 font-mono text-xs font-black text-emerald-900 tabular-nums dark:bg-emerald-950/60 dark:text-emerald-200">
                            {fmtNum(key.signCount, numeralMode)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            <span>{fmtIsoDateTime(key.lastUsedAt, numeralMode)}</span>
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            أُنشئ: {fmtIsoDateTime(key.createdAt, numeralMode)}
                          </p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {isRevoked ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
                                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                ملغى
                              </span>
                            ) : (
                              <>
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  نشط
                                </span>
                                <button
                                  type="button"
                                  data-testid={`revoke-passkey-btn-${key.id}`}
                                  disabled={revokeMutation.isPending}
                                  onClick={() => setRevokeTarget(key)}
                                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-extrabold text-rose-800 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  إلغاء المفتاح
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 4. Quick Security Navigation Cards */}
        <section
          aria-label="روابط الأمان والخصوصية السريعة"
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          <article className="flex flex-col justify-between rounded-2xl border border-emerald-200/90 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46] text-white">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-slate-950 dark:text-white">
                  مركز الخصوصية وحقوق البيانات (SDAIA PDPL)
                </h2>
                <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                  تصدير بياناتك الشخصية بالكامل، وإدارة طلب حذف الحساب بمهلة تراجع آمنة، ومراجعة
                  سياسة معالجة البيانات الشخصية.
                </p>
              </div>
            </div>
            <Link
              href="/account/privacy"
              data-testid="security-nav-privacy-link"
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#0D5C46] bg-emerald-50/70 px-4 py-2 text-xs font-extrabold text-[#063330] transition hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              فتح مركز الخصوصية (PDPL)
            </Link>
          </article>

          <article className="flex flex-col justify-between rounded-2xl border border-[#C8A24B]/50 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#063330] text-[#F3DFA2]">
                <Puzzle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-slate-950 dark:text-white">
                  جسر سيرس المرافق (SERS Companion Bridge)
                </h2>
                <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                  إدارة رموز ربط إضافة المتصفح القابلة للإلغاء الفوري (نور ومدرستي وحضوري وفارس)
                  ومراقبة سجل التقاط الشواهد المطموسة محلياً.
                </p>
              </div>
            </div>
            <Link
              href="/account/companion"
              data-testid="security-nav-companion-link"
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#C8A24B] bg-[#FFFBEB] px-4 py-2 text-xs font-extrabold text-[#3F2E05] transition hover:bg-[#FEF3C7] dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <Puzzle className="h-4 w-4" aria-hidden="true" />
              فتح جسر سيرس المرافق
            </Link>
          </article>
        </section>
      </div>

      {/* Confirmation Dialog for Passkey Revocation */}
      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>تأكيد إلغاء مفتاح المرور</AlertDialogTitle>
            <AlertDialogDescription>
              هل تريد إلغاء مفتاح المرور «{revokeTarget?.deviceLabelAr}» فوراً؟ لن يتمكن هذا الجهاز
              من تسجيل الدخول باستخدام هذا المفتاح بعد الإلغاء، ويمكنك تسجيل مفتاح جديد في أي وقت.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <AlertDialogAction
              data-testid="confirm-revoke-passkey-btn"
              onClick={() => void handleConfirmRevoke()}
              className="bg-rose-700 text-white hover:bg-rose-800"
            >
              نعم، إلغاء المفتاح فوراً
            </AlertDialogAction>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

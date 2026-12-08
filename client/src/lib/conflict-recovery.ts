export function isTrpcConflictError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    data?: { code?: unknown; httpStatus?: unknown };
    shape?: { data?: { code?: unknown; httpStatus?: unknown } };
    status?: unknown;
  };
  return (
    candidate.data?.code === "CONFLICT" ||
    candidate.shape?.data?.code === "CONFLICT" ||
    candidate.data?.httpStatus === 409 ||
    candidate.shape?.data?.httpStatus === 409 ||
    candidate.status === 409
  );
}

export function extractConflictMessage(
  error: unknown,
  fallback = "تختلف مراجعة الخادم عن بياناتك المحلية (409). حدّث النسخة من الخادم قبل إعادة المحاولة.",
): string {
  if (error && typeof error === "object") {
    const candidate = error as { message?: unknown; shape?: { message?: unknown } };
    if (typeof candidate.message === "string" && candidate.message.trim().length > 0) {
      return candidate.message.trim();
    }
    if (typeof candidate.shape?.message === "string" && candidate.shape.message.trim().length > 0) {
      return candidate.shape.message.trim();
    }
  }
  return fallback;
}

// Jinx Harness v2.3 — Structured Error Taxonomy, Classification & Secret Redaction
// Centralizes domain errors and guarantees secrets never leak into logs or admin alerts.

const SECRET_PATTERNS = [
  // Telegram Bot Token: 123456789:AAH... (including /bot123456789:AAH... URLs)
  { re: /(bot)?(\d{5,12}:[A-Za-z0-9_-]{20,64})(?![A-Za-z0-9_-])/g, mask: (_m, prefix, tok) => (prefix || "") + tok.slice(0, 6) + ":***[REDACTED]" },
  // OpenAI / Anthropic / OpenRouter / DeepSeek / Groq style keys
  { re: /\b(sk-[A-Za-z0-9_-]{16,})\b/g, mask: (m) => m.slice(0, 6) + "…[REDACTED]" },
  { re: /\b(gsk_[A-Za-z0-9_-]{16,})\b/g, mask: () => "gsk_…[REDACTED]" },
  { re: /\b(AIza[0-9A-Za-z_-]{24,})\b/g, mask: () => "AIza…[REDACTED]" },
  { re: /\b(tvly-[A-Za-z0-9_-]{16,})\b/g, mask: () => "tvly-…[REDACTED]" },
  // Authorization Bearer headers
  { re: /(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, mask: (_m, p1) => p1 + "[REDACTED]" },
  // Common query param tokens (?t=..., &api_key=..., &token=...)
  { re: /([?&](?:t|k|token|api_key|key|secret|access_token|refresh_token|code|state)=)([^&\s]+)/gi, mask: (_m, p1) => p1 + "[REDACTED]" }
];

function redactSecrets(input) {
  if (input == null) return "";
  let s = typeof input === "string" ? input : String(input);
  for (const { re, mask } of SECRET_PATTERNS) {
    s = s.replace(re, mask);
  }
  return s;
}

function redactObject(obj, depth = 0) {
  if (obj == null) return obj;
  if (depth > 6) return "[TRUNCATED]";
  if (typeof obj === "string") return redactSecrets(obj);
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map((v) => redactObject(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/(?:token|secret|api_?key|password|authorization|cookie|private_?key)/i.test(k) && typeof v === "string" && v.length > 0) {
      out[k] = v.length <= 8 ? "***" : v.slice(0, 4) + "…[REDACTED]";
    } else {
      out[k] = redactObject(v, depth + 1);
    }
  }
  return out;
}

class JinxError extends Error {
  constructor(code, message, opts = {}) {
    super(message);
    this.name = opts.name || "JinxError";
    this.code = code || "INTERNAL_ERROR";
    this.status = opts.status ?? null;
    this.retryable = Boolean(opts.retryable);
    this.userMessageFa = opts.userMessageFa || null;
    this.userMessageEn = opts.userMessageEn || null;
    this.cause = opts.cause;
  }
}

class ConfigError extends JinxError {
  constructor(message, opts = {}) {
    super("CONFIG_ERROR", message, { ...opts, name: "ConfigError", retryable: false });
  }
}

class AuthError extends JinxError {
  constructor(message, opts = {}) {
    super("AUTH_ERROR", message, { ...opts, name: "AuthError", status: 403, retryable: false });
  }
}

class QuotaError extends JinxError {
  constructor(message, opts = {}) {
    super("QUOTA_EXCEEDED", message, { ...opts, name: "QuotaError", status: 429, retryable: true });
  }
}

class ValidationError extends JinxError {
  constructor(message, opts = {}) {
    super("VALIDATION_ERROR", message, { ...opts, name: "ValidationError", status: 400, retryable: false });
  }
}

function classifyError(err) {
  if (!err) {
    return {
      code: "UNKNOWN",
      retryable: false,
      summary: "Unknown error",
      userFa: "خطای غیرمنتظره‌ای رخ داد.",
      userEn: "An unexpected error occurred."
    };
  }
  if (err instanceof JinxError) {
    return {
      code: err.code,
      retryable: err.retryable,
      summary: redactSecrets(err.message),
      userFa: err.userMessageFa || "خطا در اجرای درخواست.",
      userEn: err.userMessageEn || "Request failed."
    };
  }
  const msg = redactSecrets(err instanceof Error ? err.message : String(err));
  const status = typeof err.status === "number" ? err.status : null;

  if (status === 429 || /rate.?limit|too many requests/i.test(msg)) {
    return {
      code: "RATE_LIMIT",
      retryable: true,
      summary: msg,
      userFa: "⏳ سرویس هوش مصنوعی موقتاً شلوغ است (محدودیت نرخ). کمی بعد دوباره تلاش کن.",
      userEn: "⏳ The AI provider is temporarily rate-limited. Please retry in a moment."
    };
  }
  if (status === 402 || /insufficient.*(quota|balance|credit)|payment required/i.test(msg)) {
    return {
      code: "BILLING_EXHAUSTED",
      retryable: false,
      summary: msg,
      userFa: "💳 اعتبار کلید سرویس هوش مصنوعی تمام شده است. لطفاً به ادمین اطلاع بده.",
      userEn: "💳 AI provider credits are exhausted. Please notify the admin."
    };
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(msg)) {
    return {
      code: "PROVIDER_AUTH",
      retryable: false,
      summary: msg,
      userFa: "🔑 کلید API سرویس هوش مصنوعی نامعتبر است یا دسترسی ندارد.",
      userEn: "🔑 AI provider authentication failed (invalid or unauthorized key)."
    };
  }
  if (/context_length_exceeded|maximum context length|too many tokens|prompt is too long/i.test(msg)) {
    return {
      code: "CONTEXT_OVERFLOW",
      retryable: true,
      summary: msg,
      userFa: "🗜 حجم مکالمه به سقف کانتکس مدل رسید. از /compact یا /new استفاده کن.",
      userEn: "🗜 Conversation reached the model's context ceiling. Try /compact or /new."
    };
  }
  if (/timeout|aborted|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed/i.test(msg)) {
    return {
      code: "NETWORK_TIMEOUT",
      retryable: true,
      summary: msg,
      userFa: "🌐 ارتباط با سرور هوش مصنوعی موقتاً قطع شد یا زمانش تمام شد. دوباره امتحان کن.",
      userEn: "🌐 Connection to the AI provider timed out or dropped. Please try again."
    };
  }
  return {
    code: "INTERNAL_ERROR",
    retryable: false,
    summary: msg,
    userFa: "⚠️ خطایی در پردازش پیام رخ داد. کمی بعد دوباره امتحان کن.",
    userEn: "⚠️ Something went wrong while processing your request. Please try again."
  };
}

export {
  AuthError,
  ConfigError,
  JinxError,
  QuotaError,
  ValidationError,
  classifyError,
  redactObject,
  redactSecrets
};

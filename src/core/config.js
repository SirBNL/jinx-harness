// Jinx Harness v2.3 — Centralized Runtime Configuration & Environment Builder
// Single source of truth for env parsing, defaults, boot validation, and safe diagnostics.

import bootstrap from "../../portable/config.cjs";
import { ConfigError, redactObject } from "./errors.js";

const RUNTIME_VERSION = "2.6.0";
const ENGINE_VERSION = "9.6.1-oss";

const PORTABLE_DEFAULTS = Object.freeze({
  TIMEZONE: "Asia/Tehran",
  DEFAULT_LANG: "fa",
  WEBHOOK_SECRET: "",
  PORTABLE_PORT: 8788,
  JINX_BACKUP_KEEP: 7,
  // Portable runtime has no Cloudflare subrequest/CPU ceilings
  JINX_RUN_DEADLINE_MS: "21600000",   // 6h per agent run
  JINX_GUARD_MS: "21600000",          // 6h poison guard
  JINX_CHECKPOINT_MS: "1800000",      // 30m crash-resume checkpoints
  JINX_SUBREQ_LIMIT: "1000000"
});

const PASSTHROUGH_KEYS = Object.freeze([
  "BOT_TOKEN",
  "JINX_MEDIA_BOT",
  "JINX_MEDIA_BOT_ID",
  "JINX_MEDIA_PROTOCOL",
  "JINX_TOOL_ROUTING",
  "JINX_IDLE_TIMEOUT_MS",
  "JINX_CALL_TIMEOUT_MS",
  "JINX_TOTAL_HARD_MS",
  "JINX_HEARTBEAT_MIN_GAP_MS",
  "JINX_COMPACT_KB",
  "JINX_API_KEY",
  "ADMIN_ID",
  "JINX_BASE_URL",
  "JINX_MODEL",
  "TELEGRAM_API_BASE",
  "JINX_SSRF_ALLOW_PRIVATE",
  "JINX_ADMIN_ALL_CHATS",
  "ADMIN_CLAIM_TOKEN",
  "JINX_LIVE_AUTH_TTL_MS",
  "JINX_SEARXNG_URLS",
  "JINX_TAVILY_KEY",
  "JINX_SERPER_KEY",
  "JINX_BRAVE_KEY",
  "JINX_EXA_KEY",
  "JINX_FALLBACK_URL",
  "JINX_FALLBACK_MODEL",
  "JINX_FALLBACK_KEY",
  "JINX_API_KEYS",
  "JINX_ALIAS",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_TOKEN_KEY",
  "OAUTH_REDIRECT_URI",
  "JINX_APPROVAL_TIMEOUT_MS",
  "JINX_DEFAULT_MODE",
  "JINX_RENDER_URL",
  "JINX_RENDER_KEY",
  "JINX_CONTEXT_WINDOW",
  "JINX_BRAND_NAME",
  "JINX_LOG_LEVEL",
  "JINX_DAILY_TOKEN_CAP",
  "JINX_BG_DAILY_TOKEN_CAP",
  "JINX_PROJECT_TOKEN_CAP",
  "JINX_PROJECT_SLICE_MS",
  "JINX_HEARTBEAT_TOKEN",
  "PORTABLE_PUBLIC_URL",
  "PORTABLE_WEBHOOK_URL",
  "GITHUB_TOKEN"
]);

function intEnv(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function boolEnv(value, fallback = false) {
  if (value === void 0 || value === null || value === "") return fallback;
  const s = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return fallback;
}

function strEnv(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  const t = value.trim();
  return t || fallback;
}

function validateBootConfig(cfg) {
  const missing = [];
  if (!strEnv(cfg?.BOT_TOKEN)) missing.push("BOT_TOKEN");
  if (!bootstrap.providerKey(cfg || {})) missing.push("JINX_API_KEY");
  const warnings = [];
  if (strEnv(cfg?.PORTABLE_MODE) === "webhook" && !strEnv(cfg?.PORTABLE_WEBHOOK_URL)) {
    missing.push("PORTABLE_WEBHOOK_URL");
  }
  const secret = strEnv(cfg?.WEBHOOK_SECRET);
  if (!bootstrap.hasPanelSecret(secret)) {
    missing.push("WEBHOOK_SECRET (set a unique random value)");
  } else if (cfg.PORTABLE_MODE === "webhook" && !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    missing.push("WEBHOOK_SECRET (Telegram accepts 1–256 letters, digits, _ or -)");
  } else if (secret.length < 16) {
    warnings.push("WEBHOOK_SECRET is short. Use a long random value for public hosting.");
  }
  if (cfg?.JINX_ADMIN_ALL_CHATS === "1") {
    warnings.push("JINX_ADMIN_ALL_CHATS=1 is enabled (admin bypasses channel ownership checks).");
  }
  return {
    ok: missing.length === 0,
    missing,
    warnings,
    errorMessage: missing.length
      ? `\n[portable] Missing required configuration: ${missing.join(", ")}.\n  Open the setup page in your browser (https://your-site/this-folder/),\n  or create portable/.env manually:\n    BOT_TOKEN=123456:ABC...\n    JINX_API_KEY=sk-...\n    JINX_BASE_URL=https://api.openai.com/v1\n    JINX_MODEL=gpt-4o-mini\n    WEBHOOK_SECRET=<random secret>\n`
      : ""
  };
}

function assertBootConfig(cfg) {
  const check = validateBootConfig(cfg);
  if (!check.ok) {
    throw new ConfigError(check.errorMessage, { cause: { missing: check.missing } });
  }
  return check;
}

function buildRuntimeEnv(cfg, { d1 } = {}) {
  const env = {
    DB: d1,
    ENGINE: void 0,
    CHAT_WORKER: void 0,
    WEBHOOK_SECRET: strEnv(cfg.WEBHOOK_SECRET, PORTABLE_DEFAULTS.WEBHOOK_SECRET),
    TIMEZONE: strEnv(cfg.TIMEZONE, PORTABLE_DEFAULTS.TIMEZONE),
    DEFAULT_LANG: strEnv(cfg.DEFAULT_LANG, PORTABLE_DEFAULTS.DEFAULT_LANG),
    JINX_RUN_DEADLINE_MS: strEnv(cfg.JINX_RUN_DEADLINE_MS, PORTABLE_DEFAULTS.JINX_RUN_DEADLINE_MS),
    JINX_GUARD_MS: strEnv(cfg.JINX_GUARD_MS, PORTABLE_DEFAULTS.JINX_GUARD_MS),
    JINX_CHECKPOINT_MS: strEnv(cfg.JINX_CHECKPOINT_MS, PORTABLE_DEFAULTS.JINX_CHECKPOINT_MS),
    JINX_SUBREQ_LIMIT: strEnv(cfg.JINX_SUBREQ_LIMIT, PORTABLE_DEFAULTS.JINX_SUBREQ_LIMIT)
  };
  for (const key of PASSTHROUGH_KEYS) {
    if (cfg[key] !== void 0) env[key] = cfg[key];
  }
  env.JINX_API_KEY = bootstrap.providerKey(cfg);
  return env;
}

function safeConfigSummary(cfg) {
  return redactObject({
    version: RUNTIME_VERSION,
    engine: ENGINE_VERSION,
    mode: cfg?.PORTABLE_MODE === "webhook" ? "webhook" : "poll",
    port: intEnv(cfg?.PORTABLE_PORT, PORTABLE_DEFAULTS.PORTABLE_PORT, { min: 1, max: 65535 }),
    timezone: strEnv(cfg?.TIMEZONE, PORTABLE_DEFAULTS.TIMEZONE),
    lang: strEnv(cfg?.DEFAULT_LANG, PORTABLE_DEFAULTS.DEFAULT_LANG),
    baseUrl: strEnv(cfg?.JINX_BASE_URL, "https://api.openai.com/v1"),
    model: strEnv(cfg?.JINX_MODEL, ""),
    contextWindowOverride: cfg?.JINX_CONTEXT_WINDOW ? intEnv(cfg.JINX_CONTEXT_WINDOW, 0) : null,
    hasFallbackProvider: Boolean(cfg?.JINX_FALLBACK_URL && cfg?.JINX_FALLBACK_MODEL && cfg?.JINX_FALLBACK_KEY),
    keyPoolSize: cfg?.JINX_API_KEYS ? String(cfg.JINX_API_KEYS).split(",").map((s) => s.trim()).filter(Boolean).length : (cfg?.JINX_API_KEY ? 1 : 0),
    adminClaimLocked: Boolean(strEnv(cfg?.ADMIN_CLAIM_TOKEN)),
    adminAllChats: boolEnv(cfg?.JINX_ADMIN_ALL_CHATS, false)
  });
}

function activeProviderOf(cfg) {
  try {
    const pv = cfg && cfg.providers;
    if (!pv || !Array.isArray(pv.list) || !pv.activeId) return null;
    const p = pv.list.find((x) => x && x.id === pv.activeId);
    if (!p || !p.baseUrl || !p.apiKey) return null;
    return {
      baseUrl: String(p.baseUrl).replace(/\/+$/, ""),
      apiKey: String(p.apiKey),
      model: p.model ? String(p.model) : null,
      name: p.name ? String(p.name) : ""
    };
  } catch {
    return null;
  }
}

export {
  ENGINE_VERSION,
  PASSTHROUGH_KEYS,
  PORTABLE_DEFAULTS,
  RUNTIME_VERSION,
  activeProviderOf,
  assertBootConfig,
  boolEnv,
  buildRuntimeEnv,
  intEnv,
  safeConfigSummary,
  strEnv,
  validateBootConfig
};

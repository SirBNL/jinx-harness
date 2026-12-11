// Jinx Harness v2.3 — Admin Self-Diagnostics Engine (/doctor)
// Runs a live 6-point health audit of runtime, SQLite DB, AI provider, key pool,
// context compaction, token telemetry, and security posture.

import { ENGINE_VERSION, RUNTIME_VERSION, activeProviderOf, safeConfigSummary } from "./config.js";
import { recentErrorSummary } from "../lib/log.js";
import { detectModelContext } from "../lib/model-context.js";
import { fmtExact, fmtTok, queryLeaderboard } from "../lib/tokens.js";
import { escHtml, now } from "../lib/util.js";

async function probeProviderLatency(baseUrl, apiKey) {
  if (!baseUrl || !apiKey) return { ok: false, latencyMs: null, status: 0, detail: "not configured" };
  const t0 = Date.now();
  try {
    const res = await fetch(String(baseUrl).replace(/\/+$/, "") + "/models", {
      headers: { Authorization: "Bearer " + apiKey },
      signal: AbortSignal.timeout(5000)
    });
    const latencyMs = Date.now() - t0;
    return {
      ok: res.ok,
      latencyMs,
      status: res.status,
      detail: res.ok ? `HTTP ${res.status} (${latencyMs}ms)` : `HTTP ${res.status}`
    };
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      status: 0,
      detail: String(e?.message || e).slice(0, 80)
    };
  }
}

async function runDoctorDiagnostics(env, cfg, { skipNetwork = false } = {}) {
  const checks = [];
  const tStart = Date.now();

  // 1. Database & Schema Health
  const safeCount = async (sql) => {
    try {
      const r = await env.DB.prepare(sql).first();
      return Number(r?.c) || 0;
    } catch {
      return 0;
    }
  };
  let dbOk = false;
  let dbStats = { users: 0, chats: 0, messages: 0, tasks: 0, migrations: 0 };
  try {
    const u = await env.DB.prepare("SELECT COUNT(*) c FROM users").first();
    const [c, m, t, mig] = await Promise.all([
      safeCount("SELECT COUNT(*) c FROM chats"),
      safeCount("SELECT COUNT(*) c FROM messages"),
      safeCount("SELECT COUNT(*) c FROM tasks WHERE status IN ('pending','running')"),
      safeCount("SELECT COUNT(*) c FROM d1_migrations")
    ]);
    dbStats = {
      users: Number(u?.c) || 0,
      chats: c,
      messages: m,
      tasks: t,
      migrations: mig
    };
    dbOk = true;
  } catch {}
  checks.push({
    key: "database",
    ok: dbOk,
    faTitle: "دیتابیس SQLite",
    enTitle: "SQLite Database",
    detail: dbOk
      ? `${dbStats.users} users · ${dbStats.chats} chats · ${dbStats.messages} msgs · ${dbStats.tasks} active tasks · ${dbStats.migrations} migrations`
      : "Query failed"
  });

  // 2. Active Provider & Model Context Window
  const prov = activeProviderOf(cfg);
  const baseUrl = (prov?.baseUrl || env.JINX_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const apiKey = prov?.apiKey || env.JINX_API_KEY || "";
  const modelSpec = await detectModelContext(env, cfg, { provider: prov, skipFetch: skipNetwork }).catch(() => ({
    model: cfg?.agent?.model || env.JINX_MODEL || "unknown",
    contextTokens: 128000,
    source: "fallback"
  }));
  const netProbe = skipNetwork ? { ok: true, latencyMs: null, detail: "skipped" } : await probeProviderLatency(baseUrl, apiKey);
  checks.push({
    key: "provider",
    ok: Boolean(apiKey) && (skipNetwork || netProbe.ok),
    faTitle: "پروایدر و مدل فعال",
    enTitle: "AI Provider & Model",
    detail: `${modelSpec.model || "?"} · ctx ${fmtTok(modelSpec.contextTokens)} (${modelSpec.source}) · ${netProbe.detail}`
  });

  // 3. Key Pool & Failover Resilience
  const cfgSum = safeConfigSummary(env);
  checks.push({
    key: "resilience",
    ok: cfgSum.keyPoolSize >= 1,
    faTitle: "استخر کلید و Failover",
    enTitle: "Key Pool & Failover",
    detail: `keys: ${cfgSum.keyPoolSize} · fallback provider: ${cfgSum.hasFallbackProvider ? "enabled" : "off"} · daily token cap: ${cfg?.quota?.tokens_per_day || env.JINX_DAILY_TOKEN_CAP || "unlimited"}`
  });

  // 4. Token Telemetry & Smart Compaction (24h)
  const lb = await queryLeaderboard(env, { range: "24h", limit: 3 }).catch(() => null);
  let comp24 = { runs: 0, saved: 0 };
  try {
    const cr = await env.DB.prepare(
      "SELECT COUNT(*) AS runs, COALESCE(SUM(MAX(0, tokens_before - tokens_after)), 0) AS saved FROM context_compactions WHERE ts >= ?"
    ).bind(now() - 86400).first();
    comp24 = { runs: Number(cr?.runs) || 0, saved: Number(cr?.saved) || 0 };
  } catch {}
  checks.push({
    key: "telemetry",
    ok: true,
    faTitle: "تله‌متری توکن و فشرده‌سازی (24h)",
    enTitle: "Token Telemetry & Compaction (24h)",
    detail: `${fmtTok(lb?.totals?.total || 0)} tok (${lb?.totals?.requests || 0} req, $${(lb?.totals?.cost || 0).toFixed(4)}) · compactions: ${comp24.runs} (saved ${fmtTok(comp24.saved)})`
  });

  // 5. Security Posture
  const secWarnings = [];
  if (env.JINX_ADMIN_ALL_CHATS === "1") secWarnings.push("ADMIN_ALL_CHATS=1");
  if (!env.WEBHOOK_SECRET || env.WEBHOOK_SECRET === "portable-local") secWarnings.push("default WEBHOOK_SECRET");
  checks.push({
    key: "security",
    ok: secWarnings.length === 0,
    faTitle: "وضعیت امنیت",
    enTitle: "Security Posture",
    detail: secWarnings.length
      ? `Warnings: ${secWarnings.join(", ")}`
      : `Strict channel ownership ON · claim lock: ${env.ADMIN_CLAIM_TOKEN ? "locked" : "claimed/open"}`
  });

  // 6. Recent Errors (24h) & Host Resources
  const errSum = await recentErrorSummary(env, 24).catch(() => ({ total: 0, topTypes: [] }));
  const host = globalThis.__JINX_PORTABLE__?.stats?.();
  const hostLine = host
    ? `v${RUNTIME_VERSION} (${ENGINE_VERSION}) · RAM ${host.rssMB}MB · DB ${(host.dbBytes / 1048576).toFixed(1)}MB · up ${Math.floor(host.uptimeSec / 60)}m`
    : `v${RUNTIME_VERSION} (${ENGINE_VERSION})`;
  checks.push({
    key: "runtime",
    ok: errSum.total < 20,
    faTitle: "سلامت اجرا و خطاها (24h)",
    enTitle: "Runtime & Errors (24h)",
    detail: `${hostLine} · errors(24h): ${errSum.total}${errSum.topTypes.length ? ` [${errSum.topTypes.map((x) => `${x.type}:${x.c}`).join(", ")}]` : ""}`
  });

  const passed = checks.filter((c) => c.ok).length;
  return {
    ok: passed === checks.length,
    passed,
    total: checks.length,
    durationMs: Date.now() - tStart,
    checks
  };
}

function renderDoctorReport(diag, fa = true) {
  const badge = diag.ok ? "🟢" : diag.passed >= diag.total - 1 ? "🟡" : "🔴";
  const title = fa
    ? `${badge} گزارش سلامت سیستم (${diag.passed}/${diag.total})`
    : `${badge} System Health Diagnostics (${diag.passed}/${diag.total})`;

  const richRows = diag.checks.map((c) =>
    `<tr><td>${c.ok ? "✅" : "⚠️"} <b>${escHtml(fa ? c.faTitle : c.enTitle)}</b></td><td><code>${escHtml(c.detail)}</code></td></tr>`
  ).join("");

  const richHtml = [
    `<h3>${title}</h3>`,
    `<table bordered striped compact>`,
    `<tr><th>${fa ? "بخش" : "Subsystem"}</th><th>${fa ? "وضعیت" : "Status"}</th></tr>`,
    richRows,
    `</table>`,
    `<footer>${fa ? `مدت بررسی: ${fmtExact(diag.durationMs)} میلی‌ثانیه` : `Completed in ${fmtExact(diag.durationMs)}ms`}</footer>`
  ].join("");

  const fallbackLines = [
    `<b>${title}</b>`,
    "",
    ...diag.checks.map((c) => `${c.ok ? "✅" : "⚠️"} <b>${escHtml(fa ? c.faTitle : c.enTitle)}:</b> <code>${escHtml(c.detail)}</code>`),
    "",
    fa ? `<i>مدت بررسی: ${diag.durationMs}ms</i>` : `<i>Completed in ${diag.durationMs}ms</i>`
  ];

  return {
    richHtml,
    fallbackHtml: fallbackLines.join("\n")
  };
}

export {
  probeProviderLatency,
  renderDoctorReport,
  runDoctorDiagnostics
};

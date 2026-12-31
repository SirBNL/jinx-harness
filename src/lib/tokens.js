// Jinx Harness v2.2 — Precision Per-User Hourly Token Telemetry & Rich Visual Reports
// Tracks exact prompt, completion, cached, reasoning, total tokens, context fill %,
// estimated USD cost, and compaction savings per user / chat / model / hour bucket.

import { detectModelContext, estimateCostUsd, estimateMessageTokens } from "./model-context.js";
import { escHtml, now } from "./util.js";

// Use the same partition on both sides of the 24-hour budget checks.
export const BACKGROUND_SOURCES = ["job", "autonomous", "watcher", "webhook", "mission", "digest", "project"];
export async function tokensUsedToday(env, userId, background) {
  const filter = background ? "IN" : "NOT IN";
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(total_tokens),0) AS total FROM token_usage
     WHERE user_id=? AND ts>=? AND source ${filter} (${BACKGROUND_SOURCES.map(() => "?").join(",")})`
  ).bind(userId, now() - 86400, ...BACKGROUND_SOURCES).first();
  return Number(row?.total) || 0;
}

const RANGES = {
  "24h": { sec: 86400, fa: "۲۴ ساعت اخیر", en: "Last 24h" },
  "7d": { sec: 7 * 86400, fa: "۷ روز اخیر", en: "Last 7d" },
  "30d": { sec: 30 * 86400, fa: "۳۰ روز اخیر", en: "Last 30d" },
  all: { sec: 0, fa: "کل تاریخچه", en: "All time" }
};

let schemaReadyDbs = new WeakSet();

async function ensureTokenTables(env) {
  if (!env?.DB) return false;
  const identity = env.DB.schemaIdentity ?? env.DB;
  if (schemaReadyDbs.has(identity)) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS token_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      hour_bucket INTEGER NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      chat_id INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'private',
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      cached_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      context_tokens INTEGER NOT NULL DEFAULT 0,
      context_limit INTEGER NOT NULL DEFAULT 0,
      estimated INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0
    )`).run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS context_compactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      chat_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '',
      stage INTEGER NOT NULL DEFAULT 1,
      strategy TEXT NOT NULL DEFAULT 'micro',
      tokens_before INTEGER NOT NULL DEFAULT 0,
      tokens_after INTEGER NOT NULL DEFAULT 0,
      context_limit INTEGER NOT NULL DEFAULT 0,
      fill_pct_before REAL NOT NULL DEFAULT 0,
      messages_compacted INTEGER NOT NULL DEFAULT 0
    )`).run();
    schemaReadyDbs.add(identity);
    return true;
  } catch {
    return false;
  }
}

function normalizeUsage(usage, fallbackPrompt = 0, fallbackCompletion = 0) {
  const hasReal = !!(usage && typeof usage === "object" && (
    Number(usage.prompt_tokens) > 0 ||
    Number(usage.input_tokens) > 0 ||
    Number(usage.completion_tokens) > 0 ||
    Number(usage.output_tokens) > 0 ||
    Number(usage.total_tokens) > 0
  ));
  if (hasReal) {
    const prompt = Math.max(0, Math.round(Number(usage.prompt_tokens ?? usage.input_tokens ?? 0) || 0));
    const completion = Math.max(0, Math.round(Number(usage.completion_tokens ?? usage.output_tokens ?? 0) || 0));
    const cached = Math.max(0, Math.round(Number(
      usage.prompt_tokens_details?.cached_tokens ??
      usage.cache_read_input_tokens ??
      usage.cached_tokens ?? 0
    ) || 0));
    const reasoning = Math.max(0, Math.round(Number(
      usage.completion_tokens_details?.reasoning_tokens ??
      usage.reasoning_tokens ?? 0
    ) || 0));
    const total = Math.max(prompt + completion, Math.round(Number(usage.total_tokens ?? 0) || 0));
    return { prompt, completion, cached, reasoning, total, estimated: 0 };
  }
  const prompt = Math.max(0, Math.round(Number(fallbackPrompt) || 0));
  const completion = Math.max(0, Math.round(Number(fallbackCompletion) || 0));
  return { prompt, completion, cached: 0, reasoning: 0, total: prompt + completion, estimated: 1 };
}

async function recordTokenUsage(env, rec) {
  try {
    if (!env?.DB) return null;
    await ensureTokenTables(env);
    const ts = Number(rec.ts) || now();
    const hourBucket = Math.floor(ts / 3600) * 3600;
    const u = normalizeUsage(rec.usage, rec.estimatedPrompt, rec.estimatedCompletion);
    if (u.total <= 0) return null;
    const contextLimit = Math.max(0, Math.round(Number(rec.contextLimit ?? rec.modelSpec?.contextTokens ?? 0) || 0));
    const contextTokens = Math.max(0, Math.round(Number(rec.contextTokens ?? u.prompt) || 0));
    const costUsd = rec.costUsd != null
      ? Number(rec.costUsd) || 0
      : estimateCostUsd(rec.modelSpec, u.prompt, u.completion, u.cached);

    await env.DB.prepare(
      `INSERT INTO token_usage (
        ts, hour_bucket, user_id, chat_id, model, source,
        prompt_tokens, completion_tokens, cached_tokens, reasoning_tokens, total_tokens,
        context_tokens, context_limit, estimated, cost_usd
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      ts,
      hourBucket,
      Number(rec.userId) || 0,
      Number(rec.chatId) || 0,
      String(rec.model || rec.modelSpec?.model || "").slice(0, 120),
      String(rec.source || "private").slice(0, 24),
      u.prompt,
      u.completion,
      u.cached,
      u.reasoning,
      u.total,
      contextTokens,
      contextLimit,
      u.estimated,
      costUsd
    ).run();
    return { ...u, ts, hourBucket, costUsd, contextTokens, contextLimit };
  } catch {
    return null;
  }
}

async function recordCompactionEvent(env, ev) {
  try {
    if (!env?.DB) return false;
    await ensureTokenTables(env);
    const ts = Number(ev.ts) || now();
    await env.DB.prepare(
      `INSERT INTO context_compactions (
        ts, chat_id, user_id, model, stage, strategy,
        tokens_before, tokens_after, context_limit, fill_pct_before, messages_compacted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      ts,
      Number(ev.chatId) || 0,
      Number(ev.userId) || 0,
      String(ev.model || "").slice(0, 120),
      Number(ev.stage) || 1,
      String(ev.strategy || "micro").slice(0, 32),
      Math.max(0, Math.round(Number(ev.tokensBefore) || 0)),
      Math.max(0, Math.round(Number(ev.tokensAfter) || 0)),
      Math.max(0, Math.round(Number(ev.contextLimit) || 0)),
      Number(ev.fillPctBefore) || 0,
      Math.max(0, Math.round(Number(ev.messagesCompacted) || 0))
    ).run();
    return true;
  } catch {
    return false;
  }
}

function localHourOf(unixSec, tz = "Asia/Tehran") {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(unixSec * 1000));
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    return Number.isFinite(h) ? h % 24 : new Date(unixSec * 1000).getUTCHours();
  } catch {
    return new Date(unixSec * 1000).getUTCHours();
  }
}

function localClockStr(unixSec, tz = "Asia/Tehran") {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(new Date(unixSec * 1000));
  } catch {
    return new Date(unixSec * 1000).toISOString().slice(11, 16);
  }
}

function fmtTok(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + "M";
  if (v >= 10_000) return (v / 1_000).toFixed(1) + "K";
  if (v >= 1_000) return (v / 1_000).toFixed(2) + "K";
  return String(Math.round(v));
}

function fmtExact(n) {
  return Math.round(Number(n) || 0).toLocaleString("en-US");
}

function fmtUsd(usd) {
  const v = Number(usd) || 0;
  if (v <= 0) return "$0.00";
  if (v < 0.001) return "$" + v.toFixed(5);
  if (v < 0.1) return "$" + v.toFixed(4);
  return "$" + v.toFixed(3);
}

function barOf(ratio, width = 14) {
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  const filled = Math.round(clamped * width);
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

function sparklineOf(values) {
  const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
  const max = Math.max(0, ...values);
  if (max <= 0) return "·".repeat(values.length);
  return values.map((v) => {
    if (v <= 0) return "·";
    const idx = Math.min(blocks.length - 1, Math.max(0, Math.ceil((v / max) * (blocks.length - 1))));
    return blocks[idx];
  }).join("");
}

function padHour(h) {
  return String(h).padStart(2, "0") + ":00";
}

function contextBadge(fillPct, fa) {
  if (fillPct >= 90) return fa ? "🔴 بحرانی (فشرده‌سازی اضطراری)" : "🔴 Critical (emergency)";
  if (fillPct >= 82) return fa ? "🟠 سنگین (فشرده‌سازی هوشمند)" : "🟠 High (semantic compact)";
  if (fillPct >= 72) return fa ? "🟡 نزدیک سقف (بهینه‌سازی سبک)" : "🟡 Elevated (micro-compact)";
  return fa ? "🟢 سالم و بهینه" : "🟢 Healthy";
}

function sourceLabel(src, fa) {
  const mapFa = {
    override: "تنظیم دستی",
    learned: "کالیبره‌شده از API",
    provider_api: "تشخیص زنده از API",
    catalog: "شناسایی هوشمند مدل",
    fallback: "پیش‌فرض امن"
  };
  const mapEn = {
    override: "Manual override",
    learned: "Auto-calibrated",
    provider_api: "Live provider API",
    catalog: "Smart model registry",
    fallback: "Safe fallback"
  };
  return (fa ? mapFa : mapEn)[src] || src;
}

async function queryUserTokenStats(env, opts = {}) {
  await ensureTokenTables(env);
  const rangeKey = RANGES[opts.range] ? opts.range : "24h";
  const rangeSpec = RANGES[rangeKey];
  const tz = opts.tz || env.TIMEZONE || "Asia/Tehran";
  const currentTs = Number(opts.nowTs) || now();
  const sinceTs = rangeSpec.sec > 0 ? currentTs - rangeSpec.sec : 0;
  const userId = opts.userId != null ? Number(opts.userId) : null;
  const chatId = opts.chatId != null ? Number(opts.chatId) : null;

  const where = ["ts >= ?"];
  const binds = [sinceTs];
  if (userId != null) {
    where.push("user_id = ?");
    binds.push(userId);
  }
  const whereSql = where.join(" AND ");

  const totals = await env.DB.prepare(
    `SELECT
      COUNT(*) AS calls,
      COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
      COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
      COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(cost_usd), 0) AS cost_usd,
      COALESCE(SUM(estimated), 0) AS estimated_calls,
      COALESCE(MAX(context_tokens), 0) AS peak_context
    FROM token_usage WHERE ${whereSql}`
  ).bind(...binds).first();

  const hourlyRaw = await env.DB.prepare(
    `SELECT
      hour_bucket,
      COUNT(*) AS calls,
      COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
      COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(cost_usd), 0) AS cost_usd
    FROM token_usage WHERE ${whereSql}
    GROUP BY hour_bucket
    ORDER BY hour_bucket ASC`
  ).bind(...binds).all();

  const modelsRaw = await env.DB.prepare(
    `SELECT
      model,
      COUNT(*) AS calls,
      COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(cost_usd), 0) AS cost_usd
    FROM token_usage WHERE ${whereSql}
    GROUP BY model
    ORDER BY total_tokens DESC
    LIMIT 8`
  ).bind(...binds).all();

  const sourcesRaw = await env.DB.prepare(
    `SELECT
      source,
      COUNT(*) AS calls,
      COALESCE(SUM(total_tokens), 0) AS total_tokens
    FROM token_usage WHERE ${whereSql}
    GROUP BY source
    ORDER BY total_tokens DESC`
  ).bind(...binds).all();

  // Aggregate into 24 local clock hours (0..23)
  const byLocalHour = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    calls: 0,
    prompt: 0,
    completion: 0,
    cached: 0,
    total: 0,
    costUsd: 0
  }));

  for (const r of hourlyRaw.results || []) {
    const h = localHourOf(Number(r.hour_bucket), tz);
    const slot = byLocalHour[h];
    slot.calls += Number(r.calls) || 0;
    slot.prompt += Number(r.prompt_tokens) || 0;
    slot.completion += Number(r.completion_tokens) || 0;
    slot.cached += Number(r.cached_tokens) || 0;
    slot.total += Number(r.total_tokens) || 0;
    slot.costUsd += Number(r.cost_usd) || 0;
  }

  // Rolling 24h sequence ending at current local hour (for sparkline)
  const currentLocalHour = localHourOf(currentTs, tz);
  const rolling24 = [];
  for (let offset = 23; offset >= 0; offset--) {
    const h = (currentLocalHour - offset + 24) % 24;
    rolling24.push(byLocalHour[h]);
  }

  // Peak hour
  let peakHour = null;
  for (const slot of byLocalHour) {
    if (slot.total > 0 && (!peakHour || slot.total > peakHour.total)) {
      peakHour = slot;
    }
  }

  // 4-part time-of-day distribution
  const periods = [
    { key: "night", icon: "🌙", fa: "بامداد (۰۰–۰۶)", en: "Night (00–06)", hours: [0, 1, 2, 3, 4, 5], total: 0, calls: 0 },
    { key: "morning", icon: "🌅", fa: "صبح (۰۶–۱۲)", en: "Morning (06–12)", hours: [6, 7, 8, 9, 10, 11], total: 0, calls: 0 },
    { key: "afternoon", icon: "☀️", fa: "ظهر/عصر (۱۲–۱۸)", en: "Afternoon (12–18)", hours: [12, 13, 14, 15, 16, 17], total: 0, calls: 0 },
    { key: "evening", icon: "🌆", fa: "شب (۱۸–۲۴)", en: "Evening (18–24)", hours: [18, 19, 20, 21, 22, 23], total: 0, calls: 0 }
  ];
  for (const p of periods) {
    for (const h of p.hours) {
      p.total += byLocalHour[h].total;
      p.calls += byLocalHour[h].calls;
    }
  }

  // Live context snapshot + compaction telemetry for this chat/user
  let latestCtx = null;
  if (chatId != null) {
    latestCtx = await env.DB.prepare(
      `SELECT context_tokens, context_limit, model, ts FROM token_usage WHERE chat_id = ? ORDER BY ts DESC LIMIT 1`
    ).bind(chatId).first();
  } else if (userId != null) {
    latestCtx = await env.DB.prepare(
      `SELECT context_tokens, context_limit, model, ts FROM token_usage WHERE user_id = ? ORDER BY ts DESC LIMIT 1`
    ).bind(userId).first();
  }

  // Also estimate current stored DB messages footprint for the active chat
  let storedHistoryTokens = 0;
  let storedHistoryMsgs = 0;
  if (chatId != null) {
    const hRows = await env.DB.prepare(
      `SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user','assistant') AND content IS NOT NULL ORDER BY ts DESC LIMIT 60`
    ).bind(chatId).all().catch(() => ({ results: [] }));
    const list = hRows.results || [];
    storedHistoryMsgs = list.length;
    for (const m of list) storedHistoryTokens += estimateMessageTokens({ role: m.role, content: m.content });
  }

  const cmpWhere = chatId != null ? "chat_id = ?" : userId != null ? "user_id = ?" : "1=1";
  const cmpBind = chatId != null ? [chatId] : userId != null ? [userId] : [];
  const cmpSummary = await env.DB.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(MAX(0, tokens_before - tokens_after)), 0) AS saved_tokens
     FROM context_compactions WHERE ${cmpWhere}`
  ).bind(...cmpBind).first().catch(() => ({ count: 0, saved_tokens: 0 }));

  const recentCompactions = await env.DB.prepare(
    `SELECT ts, model, stage, strategy, tokens_before, tokens_after, context_limit, fill_pct_before, messages_compacted
     FROM context_compactions WHERE ${cmpWhere}
     ORDER BY ts DESC LIMIT 5`
  ).bind(...cmpBind).all().catch(() => ({ results: [] }));

  return {
    range: rangeKey,
    rangeLabel: rangeSpec,
    tz,
    totals: {
      calls: Number(totals?.calls) || 0,
      prompt: Number(totals?.prompt_tokens) || 0,
      completion: Number(totals?.completion_tokens) || 0,
      cached: Number(totals?.cached_tokens) || 0,
      reasoning: Number(totals?.reasoning_tokens) || 0,
      total: Number(totals?.total_tokens) || 0,
      costUsd: Number(totals?.cost_usd) || 0,
      estimatedCalls: Number(totals?.estimated_calls) || 0,
      peakContext: Number(totals?.peak_context) || 0
    },
    byLocalHour,
    rolling24,
    peakHour,
    periods,
    models: (modelsRaw.results || []).map((m) => ({
      model: m.model || "unknown",
      calls: Number(m.calls) || 0,
      prompt: Number(m.prompt_tokens) || 0,
      completion: Number(m.completion_tokens) || 0,
      total: Number(m.total_tokens) || 0,
      costUsd: Number(m.cost_usd) || 0
    })),
    sources: (sourcesRaw.results || []).map((s) => ({
      source: s.source || "private",
      calls: Number(s.calls) || 0,
      total: Number(s.total_tokens) || 0
    })),
    latestCtx,
    storedHistoryTokens,
    storedHistoryMsgs,
    compactions: {
      count: Number(cmpSummary?.count) || 0,
      savedTokens: Number(cmpSummary?.saved_tokens) || 0,
      recent: recentCompactions.results || []
    }
  };
}

async function queryLeaderboard(env, opts = {}) {
  await ensureTokenTables(env);
  const rangeKey = RANGES[opts.range] ? opts.range : "24h";
  const rangeSpec = RANGES[rangeKey];
  const tz = opts.tz || env.TIMEZONE || "Asia/Tehran";
  const currentTs = Number(opts.nowTs) || now();
  const sinceTs = rangeSpec.sec > 0 ? currentTs - rangeSpec.sec : 0;

  const rowsRes = await env.DB.prepare(
    `SELECT
      t.user_id,
      u.first_name,
      u.last_name,
      u.username,
      COUNT(*) AS calls,
      COALESCE(SUM(t.prompt_tokens), 0) AS prompt_tokens,
      COALESCE(SUM(t.completion_tokens), 0) AS completion_tokens,
      COALESCE(SUM(t.cached_tokens), 0) AS cached_tokens,
      COALESCE(SUM(t.total_tokens), 0) AS total_tokens,
      COALESCE(SUM(t.cost_usd), 0) AS cost_usd,
      MAX(t.ts) AS last_ts
    FROM token_usage t
    LEFT JOIN users u ON u.user_id = t.user_id
    WHERE t.ts >= ?
    GROUP BY t.user_id
    ORDER BY total_tokens DESC
    LIMIT 12`
  ).bind(sinceTs).all();

  // Compute peak hour per top user
  const users = [];
  for (const r of rowsRes.results || []) {
    const hRows = await env.DB.prepare(
      `SELECT hour_bucket, SUM(total_tokens) AS tot FROM token_usage WHERE user_id = ? AND ts >= ? GROUP BY hour_bucket`
    ).bind(r.user_id, sinceTs).all();
    const hourSums = new Array(24).fill(0);
    for (const hr of hRows.results || []) {
      hourSums[localHourOf(Number(hr.hour_bucket), tz)] += Number(hr.tot) || 0;
    }
    let pkH = -1;
    let pkVal = 0;
    for (let h = 0; h < 24; h++) {
      if (hourSums[h] > pkVal) {
        pkVal = hourSums[h];
        pkH = h;
      }
    }
    const displayName = [r.first_name, r.last_name].filter(Boolean).join(" ").trim() || (r.username ? "@" + r.username : r.user_id ? `User ${r.user_id}` : "System / Cron");
    users.push({
      userId: Number(r.user_id) || 0,
      name: displayName,
      username: r.username || "",
      calls: Number(r.calls) || 0,
      prompt: Number(r.prompt_tokens) || 0,
      completion: Number(r.completion_tokens) || 0,
      cached: Number(r.cached_tokens) || 0,
      total: Number(r.total_tokens) || 0,
      costUsd: Number(r.cost_usd) || 0,
      peakHour: pkH >= 0 ? pkH : null,
      peakTokens: pkVal,
      lastTs: Number(r.last_ts) || 0
    });
  }

  const globalStats = await queryUserTokenStats(env, { range: rangeKey, tz, nowTs: currentTs });
  return { range: rangeKey, tz, globalStats, users };
}

async function renderUserTokensReport(env, opts = {}) {
  const fa = opts.fa !== false;
  const rangeKey = RANGES[opts.range] ? opts.range : "24h";
  const stats = await queryUserTokenStats(env, {
    userId: opts.userId,
    chatId: opts.chatId,
    range: rangeKey,
    tz: opts.tz || env.TIMEZONE || "Asia/Tehran"
  });
  const modelSpec = opts.modelSpec || await detectModelContext(env, opts.cfg || {}, { skipFetch: true });

  const ctxLimit = Number(stats.latestCtx?.context_limit) || modelSpec.contextTokens || 32768;
  const ctxUsed = Math.max(Number(stats.latestCtx?.context_tokens) || 0, stats.storedHistoryTokens || 0);
  const ctxRatio = ctxLimit > 0 ? Math.min(1, ctxUsed / ctxLimit) : 0;
  const ctxPct = Number((ctxRatio * 100).toFixed(1));
  const activeModel = stats.latestCtx?.model || modelSpec.model || env.JINX_MODEL || "AI";

  const t = stats.totals;
  const avgPerCall = t.calls > 0 ? Math.round(t.total / t.calls) : 0;
  const cachePct = t.prompt > 0 ? Math.round((t.cached / t.prompt) * 100) : 0;
  const spark = sparklineOf(stats.rolling24.map((h) => h.total));
  const activeHours = stats.byLocalHour.filter((h) => h.total > 0);
  const maxPeriod = Math.max(1, ...stats.periods.map((p) => p.total));
  const titleUser = opts.userLabel ? escHtml(opts.userLabel) : (fa ? "گزارش مصرف توکن و کانتکس شما" : "Your Token & Context Telemetry");
  const rangeText = fa ? stats.rangeLabel.fa : stats.rangeLabel.en;

  // ── 1) Rich HTML (Bot API 10.3: tables, details, mark, code, footer) ────────
  const richParts = [];
  richParts.push(`<h2>📊 ${titleUser}</h2>`);
  richParts.push(`<p><mark>${escHtml(rangeText)}</mark> • ${fa ? "منطقه زمانی" : "TZ"}: <code>${escHtml(stats.tz)}</code></p>`);

  // Context window card
  richParts.push(`<h3>🧠 ${fa ? "وضعیت هوشمند کانتکس مدل" : "Smart Model Context Window"}</h3>`);
  richParts.push(
    `<table bordered striped compact>` +
    `<tr><th>${fa ? "مدل فعال" : "Active Model"}</th><td><code>${escHtml(activeModel)}</code></td></tr>` +
    `<tr><th>${fa ? "سقف کانتکس" : "Context Limit"}</th><td><b>${fmtExact(ctxLimit)}</b> ${fa ? "توکن" : "tokens"} <i>(${escHtml(sourceLabel(modelSpec.source, fa))})</i></td></tr>` +
    `<tr><th>${fa ? "پرشدگی فعلی" : "Current Fill"}</th><td><code>[${barOf(ctxRatio, 14)}] ${ctxPct}%</code> (${fmtTok(ctxUsed)} / ${fmtTok(ctxLimit)})</td></tr>` +
    `<tr><th>${fa ? "وضعیت" : "Health"}</th><td>${contextBadge(ctxPct, fa)}</td></tr>` +
    `<tr><th>${fa ? "فشرده‌سازی خودکار" : "Auto-Compaction"}</th><td>${fa ? "سبک ۷۲٪ • هوشمند ۸۲٪ • اضطراری ۹۰٪" : "Micro 72% • Semantic 82% • Emergency 90%"}</td></tr>` +
    (stats.compactions.count > 0
      ? `<tr><th>${fa ? "صرفه‌جویی فشرده‌سازی" : "Compaction Savings"}</th><td><b>${stats.compactions.count}×</b> — ${fa ? "ذخیره" : "saved"} <b>${fmtTok(stats.compactions.savedTokens)}</b> ${fa ? "توکن" : "tokens"}</td></tr>`
      : "") +
    `</table>`
  );

  // KPI summary table
  richParts.push(`<h3>⚡ ${fa ? "خلاصه مصرف دقیق" : "Precision Consumption Summary"}</h3>`);
  if (t.total === 0) {
    richParts.push(`<p>${fa ? "هنوز مصرف توکنی در این بازه ثبت نشده است. با اولین گفتگو آمار دقیق ساعتی اینجا نمایش داده می‌شود." : "No token usage recorded in this window yet."}</p>`);
  } else {
    richParts.push(
      `<table bordered striped compact>` +
      `<tr><th>${fa ? "شاخص" : "Metric"}</th><th>${fa ? "مقدار دقیق" : "Exact Value"}</th><th>${fa ? "جزئیات" : "Details"}</th></tr>` +
      `<tr><td><b>${fa ? "کل توکن" : "Total Tokens"}</b></td><td><b>${fmtExact(t.total)}</b> (${fmtTok(t.total)})</td><td>${fmtExact(t.calls)} ${fa ? "درخواست" : "calls"} • ${fa ? "میانگین" : "avg"} ${fmtTok(avgPerCall)}</td></tr>` +
      `<tr><td>📥 ${fa ? "ورودی (Prompt)" : "Prompt"}</td><td><code>${fmtExact(t.prompt)}</code></td><td>${t.cached > 0 ? `⚡ ${fa ? "کش‌شده" : "Cached"}: ${fmtTok(t.cached)} (${cachePct}%)` : "—"}</td></tr>` +
      `<tr><td>📤 ${fa ? "خروجی (Completion)" : "Completion"}</td><td><code>${fmtExact(t.completion)}</code></td><td>${t.reasoning > 0 ? `💭 ${fa ? "استدلال" : "Reasoning"}: ${fmtTok(t.reasoning)}` : "—"}</td></tr>` +
      `<tr><td>💵 ${fa ? "برآورد هزینه" : "Est. Cost"}</td><td><b>${fmtUsd(t.costUsd)}</b></td><td>${t.estimatedCalls > 0 ? `~${t.estimatedCalls} ${fa ? "تخمینی" : "estimated"}` : (fa ? "۱۰۰٪ دقیق از API" : "100% exact API usage")}</td></tr>` +
      `</table>`
    );

    // 24h Sparkline & Peak Hour
    const peakText = stats.peakHour
      ? `<b>${padHour(stats.peakHour.hour)}–${padHour((stats.peakHour.hour + 1) % 24)}</b> (${fmtTok(stats.peakHour.total)} ${fa ? "توکن" : "tok"} • ${stats.peakHour.calls} ${fa ? "درخواست" : "calls"})`
      : "—";
    richParts.push(`<h3>🕒 ${fa ? "الگوی مصرف در ساعات شبانه‌روز" : "Hourly Consumption Pattern"}</h3>`);
    richParts.push(
      `<p>${fa ? "نمودار ۲۴ ساعته" : "24h Trend"}: <code>${spark}</code><br/>` +
      `🔥 ${fa ? "ساعت اوج مصرف" : "Peak Hour"}: ${peakText}</p>`
    );

    // Time-of-day quadrant breakdown
    const periodRows = stats.periods.map((p) => {
      const pct = t.total > 0 ? ((p.total / t.total) * 100).toFixed(1) : "0.0";
      return `<tr><td>${p.icon} ${fa ? p.fa : p.en}</td><td><code>${barOf(p.total / maxPeriod, 10)}</code></td><td><b>${fmtTok(p.total)}</b> (${pct}%)</td></tr>`;
    }).join("");
    richParts.push(`<table bordered striped compact><tr><th>${fa ? "بازه روز" : "Period"}</th><th>${fa ? "سهم" : "Share"}</th><th>${fa ? "مصرف" : "Tokens"}</th></tr>${periodRows}</table>`);

    // Collapsible exact hour-by-hour table
    if (activeHours.length) {
      const hRows = activeHours.map((h) => {
        const share = t.total > 0 ? ((h.total / t.total) * 100).toFixed(1) : "0.0";
        const isPeak = stats.peakHour && h.hour === stats.peakHour.hour;
        return `<tr><td>${isPeak ? "🔥 " : ""}<code>${padHour(h.hour)}</code></td><td>${fmtTok(h.prompt)}</td><td>${fmtTok(h.completion)}</td><td><b>${fmtTok(h.total)}</b></td><td>${h.calls}</td><td>${share}%</td></tr>`;
      }).join("");
      richParts.push(
        `<details open><summary>📋 ${fa ? `جدول دقیق ساعت‌به‌ساعت (${activeHours.length} ساعت فعال)` : `Exact Hour-by-Hour Table (${activeHours.length} active hours)`}</summary>` +
        `<table bordered striped compact>` +
        `<tr><th>${fa ? "ساعت" : "Hour"}</th><th>${fa ? "ورودی" : "In"}</th><th>${fa ? "خروجی" : "Out"}</th><th>${fa ? "جمع" : "Total"}</th><th>${fa ? "تعداد" : "Calls"}</th><th>%</th></tr>` +
        hRows +
        `</table></details>`
      );
    }

    // Per-model breakdown
    if (stats.models.length > 0) {
      const mRows = stats.models.map((m) => {
        const pct = t.total > 0 ? ((m.total / t.total) * 100).toFixed(1) : "0.0";
        return `<tr><td><code>${escHtml(m.model)}</code></td><td>${m.calls}</td><td><b>${fmtTok(m.total)}</b> (${pct}%)</td><td>${fmtUsd(m.costUsd)}</td></tr>`;
      }).join("");
      richParts.push(
        `<details><summary>🤖 ${fa ? `تفکیک بر اساس مدل (${stats.models.length})` : `Breakdown by Model (${stats.models.length})`}</summary>` +
        `<table bordered striped compact>` +
        `<tr><th>${fa ? "مدل" : "Model"}</th><th>${fa ? "درخواست" : "Calls"}</th><th>${fa ? "توکن" : "Tokens"}</th><th>${fa ? "هزینه" : "Cost"}</th></tr>` +
        mRows +
        `</table></details>`
      );
    }
  }

  // Recent compactions log
  if (stats.compactions.recent.length > 0) {
    const cRows = stats.compactions.recent.map((c) => {
      const saved = Math.max(0, Number(c.tokens_before) - Number(c.tokens_after));
      const pct = c.tokens_before > 0 ? Math.round((saved / c.tokens_before) * 100) : 0;
      return `<tr><td><code>${localClockStr(c.ts, stats.tz)}</code></td><td>S${c.stage} (${escHtml(c.strategy)})</td><td>${fmtTok(c.tokens_before)} → <b>${fmtTok(c.tokens_after)}</b></td><td>-${pct}%</td></tr>`;
    }).join("");
    richParts.push(
      `<details><summary>🗜 ${fa ? `تاریخچه فشرده‌سازی هوشمند (${stats.compactions.count})` : `Smart Compaction History (${stats.compactions.count})`}</summary>` +
      `<table bordered striped compact>` +
      `<tr><th>${fa ? "زمان" : "Time"}</th><th>${fa ? "مرحله" : "Stage"}</th><th>${fa ? "تغییر کانتکس" : "Context"}</th><th>${fa ? "کاهش" : "Saved"}</th></tr>` +
      cRows +
      `</table></details>`
    );
  }

  richParts.push(`<footer>${fa ? "دستور /compact برای فشرده‌سازی دستی همین چت در دسترس است." : "Use /compact anytime to manually compress this chat history."}</footer>`);
  const richHtml = richParts.join("\n");

  // ── 2) Classic Telegram HTML fallback (clean, compact, crisp) ───────────────
  const fb = [];
  fb.push(`📊 <b>${titleUser}</b> — <i>${escHtml(rangeText)}</i>`);
  fb.push("");
  fb.push(`🧠 <b>${fa ? "کانتکس مدل" : "Model Context"}:</b> <code>${escHtml(activeModel)}</code>`);
  fb.push(`<code>[${barOf(ctxRatio, 14)}] ${ctxPct}%</code> • <b>${fmtTok(ctxUsed)}</b> / ${fmtTok(ctxLimit)} <i>(${escHtml(sourceLabel(modelSpec.source, fa))})</i>`);
  fb.push(`${contextBadge(ctxPct, fa)}`);
  if (stats.compactions.count > 0) {
    fb.push(`🗜 ${fa ? "فشرده‌سازی‌ها" : "Compactions"}: <b>${stats.compactions.count}×</b> (${fa ? "صرفه‌جویی" : "saved"} <b>${fmtTok(stats.compactions.savedTokens)}</b>)`);
  }
  fb.push("");
  if (t.total === 0) {
    fb.push(fa ? "📭 هنوز مصرف توکنی در این بازه ثبت نشده است." : "📭 No token usage in this window yet.");
  } else {
    fb.push(`⚡ <b>${fa ? "مصرف کل" : "Total"}:</b> <b>${fmtExact(t.total)}</b> (${fmtExact(t.calls)} ${fa ? "درخواست" : "calls"} • ~${fmtTok(avgPerCall)}/${fa ? "بار" : "call"})`);
    fb.push(`• 📥 ${fa ? "ورودی" : "Prompt"}: <code>${fmtExact(t.prompt)}</code>${t.cached > 0 ? ` (⚡ ${cachePct}% ${fa ? "کش" : "cached"})` : ""}`);
    fb.push(`• 📤 ${fa ? "خروجی" : "Completion"}: <code>${fmtExact(t.completion)}</code>${t.reasoning > 0 ? ` (💭 ${fmtTok(t.reasoning)})` : ""}`);
    fb.push(`• 💵 ${fa ? "برآورد هزینه" : "Est. Cost"}: <b>${fmtUsd(t.costUsd)}</b>`);
    fb.push("");
    fb.push(`🕒 <b>${fa ? "توزیع ۲۴ ساعته" : "24h Trend"}</b> (<code>${escHtml(stats.tz)}</code>)`);
    fb.push(`<code>${spark}</code>`);
    if (stats.peakHour) {
      fb.push(`🔥 ${fa ? "اوج مصرف" : "Peak"}: <b>${padHour(stats.peakHour.hour)}–${padHour((stats.peakHour.hour + 1) % 24)}</b> (${fmtTok(stats.peakHour.total)} • ${stats.peakHour.calls}×)`);
    }
    for (const p of stats.periods) {
      const pct = t.total > 0 ? Math.round((p.total / t.total) * 100) : 0;
      fb.push(`${p.icon} ${fa ? p.fa : p.en}: <code>${barOf(p.total / maxPeriod, 8)}</code> <b>${fmtTok(p.total)}</b> (${pct}%)`);
    }
    if (activeHours.length) {
      const lines = activeHours.map((h) =>
        `${padHour(h.hour)} | In:${fmtTok(h.prompt).padStart(6)} | Out:${fmtTok(h.completion).padStart(6)} | Sum:${fmtTok(h.total).padStart(6)} (${h.calls}x)`
      ).join("\n");
      fb.push(`<blockquote expandable><b>${fa ? "جزئیات ساعت‌به‌ساعت:" : "Hourly breakdown:"}</b>\n<pre>${escHtml(lines)}</pre></blockquote>`);
    }
  }

  const cbPrefix = opts.cbPrefix || "u:tok";
  const rangeRow = ["24h", "7d", "30d", "all"].map((rk) => ({
    text: (rk === rangeKey ? "• " : "") + (fa ? RANGES[rk].fa.replace(" اخیر", "").replace(" تاریخچه", "") : RANGES[rk].en.replace("Last ", "")),
    callback_data: `${cbPrefix}:${rk}`
  }));

  const inlineKeyboard = [rangeRow];
  if (opts.includeCompactBtn) {
    inlineKeyboard.push([
      { text: fa ? "🗜 فشرده‌سازی هوشمند همین چت" : "🗜 Smart Compact Chat", callback_data: "u:compact:run" }
    ]);
  }
  if (opts.backCb) {
    inlineKeyboard.push([
      { text: fa ? "◀️ بازگشت" : "◀️ Back", callback_data: opts.backCb, style: "primary" }
    ]);
  }

  return {
    stats,
    modelSpec,
    richHtml,
    fallbackHtml: fb.join("\n"),
    replyMarkup: { inline_keyboard: inlineKeyboard }
  };
}

async function renderAdminTokensReport(env, opts = {}) {
  const fa = opts.fa !== false;
  const rangeKey = RANGES[opts.range] ? opts.range : "24h";
  const lb = await queryLeaderboard(env, { range: rangeKey, tz: opts.tz || env.TIMEZONE || "Asia/Tehran" });
  const g = lb.globalStats;
  const t = g.totals;
  const spark = sparklineOf(g.rolling24.map((h) => h.total));
  const rangeText = fa ? g.rangeLabel.fa : g.rangeLabel.en;

  const rich = [];
  rich.push(`<h2>📊 ${fa ? "داشبورد کل مصرف توکن و کانتکس" : "Global Token & Context Dashboard"}</h2>`);
  rich.push(`<p><mark>${escHtml(rangeText)}</mark> • ${fa ? "منطقه زمانی" : "TZ"}: <code>${escHtml(g.tz)}</code></p>`);
  rich.push(
    `<table bordered striped compact>` +
    `<tr><th>${fa ? "کل توکن" : "Total Tokens"}</th><td><b>${fmtExact(t.total)}</b> (${fmtTok(t.total)})</td></tr>` +
    `<tr><th>${fa ? "ورودی / خروجی" : "Prompt / Comp"}</th><td><code>${fmtTok(t.prompt)}</code> / <code>${fmtTok(t.completion)}</code> (${fmtExact(t.calls)} ${fa ? "درخواست" : "calls"})</td></tr>` +
    `<tr><th>${fa ? "برآورد هزینه" : "Est. Cost"}</th><td><b>${fmtUsd(t.costUsd)}</b></td></tr>` +
    `<tr><th>${fa ? "نمودار ۲۴ ساعته" : "24h Trend"}</th><td><code>${spark}</code></td></tr>` +
    `<tr><th>${fa ? "ساعت اوج کل سیستم" : "Global Peak Hour"}</th><td>${g.peakHour ? `<b>${padHour(g.peakHour.hour)}–${padHour((g.peakHour.hour + 1) % 24)}</b> (${fmtTok(g.peakHour.total)})` : "—"}</td></tr>` +
    `<tr><th>${fa ? "فشرده‌سازی‌های هوشمند" : "Smart Compactions"}</th><td><b>${g.compactions.count}×</b> (${fa ? "صرفه‌جویی" : "saved"} <b>${fmtTok(g.compactions.savedTokens)}</b>)</td></tr>` +
    `</table>`
  );

  if (lb.users.length) {
    const uRows = lb.users.map((u, idx) => {
      const pk = u.peakHour != null ? padHour(u.peakHour) : "—";
      const pct = t.total > 0 ? ((u.total / t.total) * 100).toFixed(1) : "0.0";
      return `<tr><td>${idx + 1}. <b>${escHtml(u.name.slice(0, 22))}</b></td><td><b>${fmtTok(u.total)}</b> (${pct}%)</td><td>${u.calls}</td><td><code>${pk}</code></td><td>${fmtUsd(u.costUsd)}</td></tr>`;
    }).join("");
    rich.push(
      `<h3>👥 ${fa ? "رتبه‌بندی مصرف کاربران" : "Per-User Consumption Leaderboard"}</h3>` +
      `<table bordered striped compact>` +
      `<tr><th>${fa ? "کاربر" : "User"}</th><th>${fa ? "توکن" : "Tokens"}</th><th>${fa ? "درخواست" : "Calls"}</th><th>${fa ? "اوج" : "Peak"}</th><th>${fa ? "هزینه" : "Cost"}</th></tr>` +
      uRows +
      `</table>`
    );
  } else {
    rich.push(`<p>${fa ? "هنوز مصرفی در این بازه ثبت نشده است." : "No usage recorded yet."}</p>`);
  }

  const fb = [];
  fb.push(`📊 <b>${fa ? "آمار دقیق توکن کل کاربران" : "Global Token Telemetry"}</b> — <i>${escHtml(rangeText)}</i>`);
  fb.push(`• ⚡ ${fa ? "کل" : "Total"}: <b>${fmtExact(t.total)}</b> (${fmtExact(t.calls)} ${fa ? "درخواست" : "calls"})`);
  fb.push(`• 📥 ${fmtTok(t.prompt)} • 📤 ${fmtTok(t.completion)} • 💵 <b>${fmtUsd(t.costUsd)}</b>`);
  fb.push(`• 🕒 24h: <code>${spark}</code>${g.peakHour ? ` • 🔥 ${padHour(g.peakHour.hour)}` : ""}`);
  fb.push(`• 🗜 ${fa ? "فشرده‌سازی‌ها" : "Compactions"}: <b>${g.compactions.count}×</b> (${fmtTok(g.compactions.savedTokens)} ${fa ? "صرفه‌جویی" : "saved"})`);
  if (lb.users.length) {
    fb.push("");
    fb.push(`👥 <b>${fa ? "کاربران پرمصرف:" : "Top Users:"}</b>`);
    for (let i = 0; i < lb.users.length; i++) {
      const u = lb.users[i];
      const pk = u.peakHour != null ? padHour(u.peakHour) : "—";
      fb.push(`${i + 1}. <b>${escHtml(u.name.slice(0, 22))}</b> — <b>${fmtTok(u.total)}</b> (${u.calls}× • 🔥${pk})`);
    }
  }

  const kb = [
    ["24h", "7d", "30d", "all"].map((rk) => ({
      text: (rk === rangeKey ? "• " : "") + (fa ? RANGES[rk].fa.replace(" اخیر", "").replace(" تاریخچه", "") : RANGES[rk].en.replace("Last ", "")),
      callback_data: `a:tokens:${rk}`
    }))
  ];
  // Quick drill-down buttons for top 6 users
  const userBtns = lb.users.filter((u) => u.userId > 0).slice(0, 6);
  for (let i = 0; i < userBtns.length; i += 2) {
    const row = [];
    for (const u of userBtns.slice(i, i + 2)) {
      row.push({ text: `👤 ${u.name.slice(0, 14)} (${fmtTok(u.total)})`, callback_data: `a:utok:${u.userId}:${rangeKey}` });
    }
    kb.push(row);
  }
  kb.push([{ text: fa ? "◀️ بازگشت" : "◀️ Back", callback_data: "a:home", style: "primary" }]);

  return {
    leaderboard: lb,
    richHtml: rich.join("\n"),
    fallbackHtml: fb.join("\n"),
    replyMarkup: { inline_keyboard: kb }
  };
}

export {
  RANGES,
  barOf,
  contextBadge,
  ensureTokenTables,
  fmtExact,
  fmtTok,
  fmtUsd,
  localHourOf,
  normalizeUsage,
  queryLeaderboard,
  queryUserTokenStats,
  recordCompactionEvent,
  recordTokenUsage,
  renderAdminTokensReport,
  renderUserTokensReport,
  sparklineOf
};

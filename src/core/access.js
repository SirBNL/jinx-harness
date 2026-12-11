// Jinx Harness v2.3 — Centralized Access Control, Rate-Limit & Token-Budget Policy Engine
// Eliminates duplicated security/quota gates across message, button, and widget handlers.

import { fmtExact, fmtTok } from "../lib/tokens.js";
import { hitMessageQuota } from "../lib/users.js";
import { now } from "../lib/util.js";

async function checkDailyTokenBudget(env, userId, limit, admin) {
  if (admin || !limit || limit <= 0) return { ok: true, used: 0, limit: 0 };
  const since = now() - 86400;
  try {
    const row = await env.DB.prepare(
      "SELECT COALESCE(SUM(total_tokens), 0) AS total FROM token_usage WHERE user_id = ? AND ts >= ?"
    ).bind(userId, since).first();
    const used = Number(row?.total) || 0;
    if (used >= limit) {
      return { ok: false, used, limit };
    }
    return { ok: true, used, limit };
  } catch {
    // Table not migrated yet or query failed — fail open so bot keeps working
    return { ok: true, used: 0, limit };
  }
}

/**
 * Evaluates whether a user is allowed to interact with the bot right now.
 * Returns { allowed: true } or { allowed: false, code, silent, replyText, toastText }.
 */
async function evaluateAccess(env, {
  user,
  chat,
  cfg,
  admin = false,
  lang = "fa",
  checkQuota = false,
  checkTokenBudget = false,
  silentDeny = false
}) {
  const fa = String(lang || "fa").startsWith("fa");
  if (!user || user.is_bot) {
    return { allowed: false, code: "BOT_IGNORED", silent: true };
  }

  // 1. User ban check
  const userRow = await env.DB.prepare("SELECT status FROM users WHERE user_id = ?")
    .bind(user.id)
    .first()
    .catch(() => null);
  if (userRow?.status === "banned") {
    return { allowed: false, code: "BANNED", silent: true };
  }

  // 2. Maintenance gate
  if (cfg?.maintenance && !admin) {
    return {
      allowed: false,
      code: "MAINTENANCE",
      silent: silentDeny,
      replyText: fa
        ? "🚧 ربات در حال تعمیر است. کمی بعد دوباره امتحان کن."
        : "🚧 The bot is under maintenance. Try again a bit later.",
      toastText: fa ? "🚧 ربات در حال تعمیر است" : "🚧 Under maintenance"
    };
  }

  // 3. Access mode gate
  if (cfg?.access_mode === "admin_only" && !admin) {
    return {
      allowed: false,
      code: "ADMIN_ONLY",
      silent: silentDeny,
      replyText: fa
        ? "🔒 فعلاً فقط ادمین می‌تواند با ربات کار کند."
        : "🔒 Currently only the admin can use this bot.",
      toastText: fa ? "🔒 فقط ادمین" : "🔒 Admin only"
    };
  }

  // 4. Hourly message quota
  if (checkQuota && !admin && chat) {
    const quota = await hitMessageQuota(env, chat.id, user.id, false);
    if (!quota.ok) {
      const lim = cfg?.quota?.msgs_per_hour ?? 20;
      return {
        allowed: false,
        code: "MSG_QUOTA",
        silent: false,
        replyText: fa
          ? `⏳ سهمیهٔ پیام رسیده (${lim}/ساعت). کمی بعد دوباره بنویس.`
          : `⏳ Hourly message limit reached (${lim}/h). Try again later.`,
        toastText: `⏳ ${lim}/h`
      };
    }
  }

  // 5. Optional per-user 24h token budget (from config or JINX_DAILY_TOKEN_CAP env)
  if (checkTokenBudget && !admin) {
    const cap = Number(cfg?.quota?.tokens_per_day || env?.JINX_DAILY_TOKEN_CAP || 0) || 0;
    if (cap > 0) {
      const tb = await checkDailyTokenBudget(env, user.id, cap, false);
      if (!tb.ok) {
        return {
          allowed: false,
          code: "TOKEN_BUDGET",
          silent: false,
          replyText: fa
            ? `⚡ سهمیهٔ توکن ۲۴ ساعته تو پر شده است (${fmtExact(tb.used)} / ${fmtExact(tb.limit)} توکن).\nبرای جزئیات /tokens را بزن یا کمی بعد دوباره امتحان کن.`
            : `⚡ Your 24h token budget is reached (${fmtExact(tb.used)} / ${fmtExact(tb.limit)} tokens).\nCheck /tokens for details or try again later.`,
          toastText: `⚡ ${fmtTok(tb.used)}/${fmtTok(tb.limit)}`
        };
      }
    }
  }

  return { allowed: true, code: "OK" };
}

export {
  checkDailyTokenBudget,
  evaluateAccess
};

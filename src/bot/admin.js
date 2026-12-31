// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/admin.js

import { PROV_CAPS_CACHE, PROV_MODELS_CACHE, activeProviderOf, hostLabel, maskKey, provCapsKey, providerListOf } from "../ai/client.js";
import { pbtn } from "./commands.js";
import { getLocalClock } from "../lib/schedule.js";
import { telegramMenuCommands } from "../core/command-registry.js";
import { renderDoctorReport, runDoctorDiagnostics } from "../core/doctor.js";
import { premiumize } from "../lib/format.js";
import { logEvent, notifyAdmin } from "../lib/log.js";
import { bustCache, getConfig, getSnapshot, saveConfig, setAdminId, setPendingAdmin } from "../lib/settings.js";
import { listBindings, premiumMap, resolveSlot } from "../lib/slots.js";
import { answerCallback, editMessageText, ephemeral, getWebhookInfo, sendDocument, sendMessage, sendRichDraft, sendRichMessage, setMyCommands, setWebhook } from "../lib/tg.js";
import { fmtExact, fmtTok, fmtUsd, queryUserTokenStats, renderAdminTokensReport, renderUserTokensReport } from "../lib/tokens.js";
import { bustEmojiCache, fullName, listEmoji } from "../lib/users.js";
import { escHtml, now, sleep } from "../lib/util.js";

async function claimOrOpen(env, msg, adminFlag) {
  const from = msg.from;
  const snap = await getSnapshot(env);
  if (!snap.admin_id) {
    if (msg.chat.type !== "private") {
      await sendMessage(env, msg.chat.id, "\u26D4\uFE0F \u0628\u0631\u0627\u06CC \u062A\u0635\u0627\u062D\u0628 \u0631\u0628\u0627\u062A\u060C /admin \u0631\u0627 \u062F\u0631 \u0686\u062A \u062E\u0635\u0648\u0635\u06CC \u0628\u0627 \u0645\u0646 \u0628\u0641\u0631\u0633\u062A.");
      return;
    }
    const claimToken = String(env.ADMIN_CLAIM_TOKEN || process.env.ADMIN_CLAIM_TOKEN || "").trim();
    if (claimToken) {
      const supplied = String(msg.text || "").replace(/^\/admin(?:@\S+)?\s*/, "").trim();
      if (supplied !== claimToken) {
        await sendMessage(env, msg.chat.id, "\u26D0\uFE0F \u0627\u06CC\u0646 \u0631\u0628\u0627\u062A \u0642\u0641\u0644 \u0627\u0633\u062A \u2014 \u0628\u0631\u0627\u06CC \u062A\u0635\u0627\u062D\u0628\u060C ADMIN_CLAIM_TOKEN \u0631\u0627 \u067E\u0634\u062A /admin \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F.", {}).catch(() => {});
        void logEvent(env, { type: "admin_claim_denied", actor: from.id });
        return;
      }
    }
    const { claimAdminId: claimAdminId2 } = await import("../lib/settings.js");
    const won = await claimAdminId2(env, from.id).catch(() => false);
    if (!won) {
      await sendMessage(env, msg.chat.id, "\u26D4\uFE0F \u0641\u0642\u0637 \u0627\u062F\u0645\u06CC\u0646 \u0628\u0647 \u067E\u0646\u0644 \u062F\u0633\u062A\u0631\u0633\u06CC \u062F\u0627\u0631\u062F.");
      return;
    }
    await logEvent(env, { type: "admin_claimed", actor: from.id });
    await openPanel(env, msg.chat.id);
    await sendMessage(
      env,
      msg.chat.id,
      "\u{1F4A1} <b>\u0633\u0647 \u062A\u0646\u0638\u06CC\u0645 \u0645\u0647\u0645 \u062F\u0631 BotFather</b> (\u0628\u0631\u0627\u06CC \u062A\u062C\u0631\u0628\u0647\u0654 \u06A9\u0627\u0645\u0644):\n\u06F1. <b>Bot Settings \u2192 Guest Mode</b> \u0631\u0627 \u0631\u0648\u0634\u0646 \u06A9\u0646 \u062A\u0627 \u062F\u0631 \u0686\u062A\u200C\u0647\u0627\u06CC\u06CC \u06A9\u0647 \u0639\u0636\u0648\u0634 \u0646\u06CC\u0633\u062A\u06CC \u0647\u0645 \u062C\u0648\u0627\u0628 \u0628\u062F\u0647\u06CC.\n\u06F2. <b>Group Privacy</b> \u0631\u0627 \u062E\u0627\u0645\u0648\u0634 \u06A9\u0646 \u062A\u0627 \u062F\u0631 \u06AF\u0631\u0648\u0647\u200C\u0647\u0627 \u0647\u0645\u0647\u0654 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0631\u0627 \u0628\u0628\u06CC\u0646\u06CC.\n\u06F3. \u0647\u0631 <b>\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645\u06CC</b> \u06A9\u0647 \u0628\u0631\u0627\u06CC\u0645 \u0628\u0641\u0631\u0633\u062A\u06CC\u060C \u06CC\u0627\u062F \u0645\u06CC\u200C\u06AF\u06CC\u0631\u0645 \u0648 \u062F\u0631 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0648 \u062F\u06A9\u0645\u0647\u200C\u0647\u0627 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0645\u06CC\u200C\u06A9\u0646\u0645. \u{1F381}",
      { parse_mode: "HTML" }
    );
    try {
      await setMyCommands(env, [
        ...telegramMenuCommands("fa"),
        { command: "admin", description: "\u{1F6E0} \u0628\u0627\u0632\u06A9\u0631\u062F\u0646 \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A" }
      ], { type: "chat", chat_id: from.id });
    } catch {
    }
    return;
  }
  if (adminFlag) {
    await openPanel(env, msg.chat.id);
    return;
  }
  await sendMessage(env, msg.chat.id, "\u26D4\uFE0F \u0641\u0642\u0637 \u0627\u062F\u0645\u06CC\u0646 \u0628\u0647 \u067E\u0646\u0644 \u062F\u0633\u062A\u0631\u0633\u06CC \u062F\u0627\u0631\u062F.");
  const bucket = Math.floor(now() / 3600);
  const key = `admnotify:${from.id}:${bucket}`;
  const seen = await env.DB.prepare("SELECT value FROM counters WHERE key = ?").bind(key).first();
  if (!seen) {
    await env.DB.prepare(
      `INSERT INTO counters (key, value, window) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET value = value + 1`
    ).bind(key, now()).run();
    const uname = from.username ? `@${from.username}` : "\u2014";
    await notifyAdmin(env, `\u{1F6A8} \u062A\u0644\u0627\u0634 \u0628\u0631\u0627\u06CC \u0648\u0631\u0648\u062F \u0628\u0647 \u067E\u0646\u0644:
<b>${escHtml(fullName(from))}</b> (${uname}) <code>${from.id}</code>`);
  }
  void logEvent(env, { type: "admin_denied", actor: from.id });
}
async function openPanel(env, chatId) {
  const v = await viewHome(env);
  await sendMessage(env, chatId, v.text, { parse_mode: "HTML", reply_markup: { inline_keyboard: v.kb }, link_preview_options: { is_disabled: true } });
}
async function count(env, sql, ...args) {
  const r = await env.DB.prepare(sql).bind(...args).first();
  return r?.c ?? 0;
}
async function viewProviders(env) {
  let cfg = await getConfig(env);
  if (!cfg.providers || !Array.isArray(cfg.providers.list)) {
    const seed = [];
    if (env.JINX_BASE_URL && env.JINX_API_KEY) seed.push({ id: "p1", name: hostLabel(env.JINX_BASE_URL), baseUrl: String(env.JINX_BASE_URL).replace(/\/+$/, ""), apiKey: String(env.JINX_API_KEY), model: String(env.JINX_MODEL || cfg.agent?.model || "") });
    if (env.JINX_FALLBACK_URL && env.JINX_FALLBACK_KEY) seed.push({ id: "p2", name: hostLabel(env.JINX_FALLBACK_URL) + " (fb)", baseUrl: String(env.JINX_FALLBACK_URL).replace(/\/+$/, ""), apiKey: String(env.JINX_FALLBACK_KEY), model: String(env.JINX_FALLBACK_MODEL || "") });
    if (seed.length) cfg = await saveConfig(env, { providers: { list: seed, activeId: null } });
  }
  const { list, activeId } = providerListOf(cfg);
  const lines = list.map((p) => {
    const act = p.id === activeId;
    let host = String(p.baseUrl);
    try { host = new URL(p.baseUrl).host; } catch {}
    return `${act ? "✅" : "⚪️"} <b>${escHtml(String(p.name || host).slice(0, 26))}</b> — <code>${escHtml(host)}</code>
  ↳ مدل: <code>${escHtml(String(p.model || "—"))}</code> • کلید: <code>${escHtml(maskKey(p.apiKey))}</code>`;
  });
  const text = `🔌 <b>پرووایدرهای هوش مصنوعی</b>

${lines.join("\n") || "— هنوز پرووایدری ذخیره نشده —"}

${activeId ? "✅ پرووایدر علامت‌دار فعال است (تنظیمات پنل بر فایل .env اولویت دارد)." : "⚙️ فعلاً تنظیمات فایل <code>.env</code> فعال است."}

➕ <b>افزودن پرووایدر:</b> دکمهٔ زیر را بزن و سه خط بفرست:
<code>نام
آدرس (https://…/v1)
کلید API</code> (خط چهارم اختیاری: نام مدل)

🧠 با دکمهٔ «مدل‌ها» لیست مدل‌های هر پرووایدر را می‌بینی و یکی را انتخاب می‌کنی (اندپوینت رایگان <code>/models</code> — توکنی مصرف نمی‌شود).`;
  const kb = [];
  for (const p of list) {
    kb.push([
      { text: `${p.id === activeId ? "✅ " : "🔁 "}${String(p.name || "prov").slice(0, 16)}`, callback_data: `a:prov:use:${p.id}`, style: p.id === activeId ? "primary" : void 0 },
      { text: "🧠 مدل‌ها", callback_data: `a:prov:models:${p.id}` },
      { text: "🗑", callback_data: `a:prov:del:${p.id}`, style: "danger" }
    ]);
    kb.push([
      { text: "🔑 کلید", callback_data: `a:prov:key:${p.id}` },
      { text: "🩺 تست", callback_data: `a:prov:test:${p.id}` }
    ]);
  }
  kb.push([{ text: "➕ پرووایدر جدید", callback_data: "a:prov:add", style: "success" }]);
  if (activeId) kb.push([{ text: "♻️ بازگشت به .env", callback_data: "a:prov:off" }]);
  kb.push([await pbtn(env, "بازگشت", "panel.back", "a:home", "primary")]);
  return { text, kb };
}
async function provHandler(env, cb, act, arg, chatId, msgId, render) {
  const cfg = await getConfig(env);
  const pv = providerListOf(cfg);
  const savePv = (list, activeId) => saveConfig(env, { providers: { list, activeId } });
  const findById = (id) => pv.list.find((x) => x.id === id);
  if (!act || act === "view") return render(await viewProviders(env));
  if (act === "off") {
    await savePv(pv.list, null);
    await answerCallback(env, cb.id, "♻️ حالت .env فعال شد");
    return render(await viewProviders(env));
  }
  if (act === "add") return askInput(env, cb, "provider_add");
  if (act === "use") {
    const p = findById(arg);
    if (!p) return answerCallback(env, cb.id, "پیدا نشد", true);
    if (!p.model) {
      await answerCallback(env, cb.id, "⚠️ این پرووایدر مدل ندارد — ابتدا از «مدل‌ها» یکی انتخاب کن", true);
      return;
    }
    await savePv(pv.list, p.id);
    void logEvent(env, { type: "provider_switched", actor: cb.from.id, detail: { provider: p.name || p.id, model: p.model } });
    await answerCallback(env, cb.id, `✅ ${p.name || p.id} فعال شد`);
    return render(await viewProviders(env));
  }
  if (act === "del") {
    const p = findById(arg);
    if (!p) return answerCallback(env, cb.id, "پیدا نشد", true);
    try {
      await editMessageText(env, chatId, msgId, `🗑 <b>پرووایدر «${escHtml(String(p.name || p.id))}» حذف شود؟</b>`, {
        reply_markup: { inline_keyboard: [[{ text: "بله، حذف کن", callback_data: `a:prov:delok:${p.id}`, style: "danger" }, { text: "نه", callback_data: "a:prov", style: "primary" }]] }
      });
    } catch {}
    await answerCallback(env, cb.id);
    return;
  }
  if (act === "delok") {
    const rest = pv.list.filter((x) => x.id !== arg);
    await savePv(rest, pv.activeId === arg ? null : pv.activeId);
    await answerCallback(env, cb.id, "🗑 حذف شد");
    return render(await viewProviders(env));
  }
  if (act === "key") return askInput(env, cb, "provider_key:" + arg);
  if (act === "test") {
    const p = findById(arg);
    if (!p) return answerCallback(env, cb.id, "پیدا نشد", true);
    const t0 = Date.now();
    try {
      const res = await fetch(String(p.baseUrl).replace(/\/+$/, "") + "/models", { headers: { Authorization: "Bearer " + p.apiKey }, signal: AbortSignal.timeout(12e3) });
      await answerCallback(env, cb.id, `🩺 HTTP ${res.status} • ${Date.now() - t0}ms`, res.status >= 400);
    } catch (e) {
      await answerCallback(env, cb.id, `⚠️ ${String(e && e.message || e).slice(0, 90)}`, true);
    }
    return;
  }
  if (act === "models" || act === "mrefresh") {
    const p = findById(arg);
    if (!p) return answerCallback(env, cb.id, "پیدا نشد", true);
    await answerCallback(env, cb.id, "⏳ مدل‌ها دریافت می‌شوند…");
    let models = [];
    let err = null;
    try {
      const res = await fetch(String(p.baseUrl).replace(/\/+$/, "") + "/models", { headers: { Authorization: "Bearer " + p.apiKey }, signal: AbortSignal.timeout(15e3) });
      const j = await res.json().catch(() => null);
      const arr = Array.isArray(j && j.data) ? j.data : Array.isArray(j) ? j : [];
      models = arr.map((m) => String(m && m.id || "")).filter(Boolean).slice(0, 40);
      for (const m of arr) {
        try { PROV_CAPS_CACHE[provCapsKey(p.baseUrl, String(m && m.id || ""))] = { at: Date.now(), vision: !!(m && m.capabilities && m.capabilities.vision === true) }; } catch {}
      }
      if (!res.ok) err = "HTTP " + res.status;
      if (!err && !models.length) err = "مدلی در پاسخ نبود";
    } catch (e) {
      err = String(e && e.message || e).slice(0, 120);
    }
    if (err) {
      try {
        await editMessageText(env, chatId, msgId, `⚠️ <b>خطا در گرفتن مدل‌ها:</b> <code>${escHtml(err)}</code>`, {
          reply_markup: { inline_keyboard: [[{ text: "🔄 تلاش دوباره", callback_data: `a:prov:models:${p.id}` }], [{ text: "◀️ بازگشت", callback_data: "a:prov" }]] }
        });
      } catch {}
      return;
    }
    PROV_MODELS_CACHE[p.id] = { models, at: Date.now() };
    const cur = String(p.model || "");
    const rows = models.map((m, i) => [{ text: `${m === cur ? "✅ " : ""}${PROV_CAPS_CACHE[provCapsKey(p.baseUrl, m)]?.vision ? "👁 " : ""}${m.slice(0, 32)}`, callback_data: `a:pmdl:${p.id}:${i}` }]);
    rows.push([{ text: "🔄 بازخوانی", callback_data: `a:prov:models:${p.id}` }, { text: "◀️ پرووایدرها", callback_data: "a:prov" }]);
    try {
      await editMessageText(env, chatId, msgId, `🧠 <b>مدل‌های ${escHtml(String(p.name || p.id))}</b> — یکی را برای فعال‌سازی انتخاب کن:

⚡ انتخاب مدل، همین پرووایدر را فعال می‌کند.
👁 مدل‌های دارای ورودی تصویر (vision) با این نشان علامت خورده‌اند.

📂 ${models.length} مدل پیدا شد${cur ? ` • فعلی: <code>${escHtml(cur)}</code>` : ""}`, {
        reply_markup: { inline_keyboard: rows }
      });
    } catch {}
    return;
  }
  return render(await viewProviders(env));
}
async function viewHome(env) {
  const users = await count(env, "SELECT COUNT(*) c FROM users WHERE status='active'");
  const chats = await count(env, "SELECT COUNT(*) c FROM chats WHERE status='active'");
  const msgs = await count(env, "SELECT COUNT(*) c FROM messages");
  const tasks = await count(env, "SELECT COUNT(*) c FROM tasks WHERE status IN ('pending','running')");
  const text = `\u{1F6E0} <b>\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A ${process.env.JINX_BRAND_NAME || "Jinx Harness"}</b>

\u{1F465} \u06A9\u0627\u0631\u0628\u0631\u0627\u0646: <b>${users}</b> \u2022 \u{1F4AC} \u0686\u062A\u200C\u0647\u0627: <b>${chats}</b>
\u{1F4DC} \u067E\u06CC\u0627\u0645\u200C\u0647\u0627: <b>${msgs}</b> \u2022 \u23F0 \u062A\u0633\u06A9\u200C\u0647\u0627\u06CC \u0641\u0639\u0627\u0644: <b>${tasks}</b>

\u06CC\u06A9 \u0628\u062E\u0634 \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646:`;
  const kb = [
    [await pbtn(env, "\u0622\u0645\u0627\u0631 \u06A9\u0627\u0645\u0644", "panel.stats", "a:stats"), await pbtn(env, "\u062A\u0648\u06A9\u0646 \u0648 \u06A9\u0627\u0646\u062A\u06A9\u0633", "panel.stats", "a:tokens:24h", void 0, "\u{1F4C8}")],
    [await pbtn(env, "\u06A9\u0627\u0631\u0628\u0631\u0627\u0646", "panel.users", "a:users:p0"), await pbtn(env, "\u0645\u062F\u0644 \u0648 \u0634\u062E\u0635\u06CC\u062A", "panel.model", "a:model")],
    [await pbtn(env, "\u0627\u0628\u0632\u0627\u0631\u0647\u0627", "panel.tools", "a:tools"), await pbtn(env, "\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627", "panel.skills", "a:skills")],
    [await pbtn(env, "\u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC \u06F2\u06F4/\u06F7", "panel.schedule", "a:schedule"), await pbtn(env, "\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645", "panel.emoji", "a:emoji")],
    [await pbtn(env, "\u062F\u0633\u062A\u0631\u0633\u06CC \u0648 \u0633\u0647\u0645\u06CC\u0647", "panel.access", "a:access"), await pbtn(env, "\u0644\u0627\u06AF\u200C\u0647\u0627", "panel.logs", "a:logs:p0")],
    [await pbtn(env, "\u0628\u0631\u0627\u062F\u06A9\u0633\u062A", "panel.bcast", "a:bcast"), await pbtn(env, "\u067E\u0631\u0648\u0648\u0627\u06CC\u062F\u0631\u0647\u0627", "panel.model", "a:prov", void 0, "\u{1F50C}")],
    [await pbtn(env, "\u0633\u06CC\u0633\u062A\u0645", "panel.sys", "a:sys")]
  ];
  return { text, kb };
}
async function viewStats(env) {
  const cfg = await getConfig(env);
  const today0 = now() - 86400;
  const msgsToday = await count(env, "SELECT COUNT(*) c FROM messages WHERE ts > ?", today0);
  const banned = await count(env, "SELECT COUNT(*) c FROM users WHERE status='banned'");
  const done = await count(env, "SELECT COUNT(*) c FROM tasks WHERE status='done'");
  const failed = await count(env, "SELECT COUNT(*) c FROM tasks WHERE status IN ('failed','cancelled')");
  const errors = await count(env, "SELECT COUNT(*) c FROM events WHERE type LIKE '%error%'");
  const emojis = await count(env, "SELECT COUNT(*) c FROM emoji_lib");
  const runs = await count(env, "SELECT COUNT(*) c FROM events WHERE type='agent_run'");
  const tok24 = await queryUserTokenStats(env, { range: "24h" }).catch(() => null);
  const text = `\u{1F4CA} <b>\u0622\u0645\u0627\u0631 \u0632\u0646\u062F\u0647</b>

\u2022 \u067E\u06CC\u0627\u0645 \u06F2\u06F4 \u0633\u0627\u0639\u062A \u0627\u062E\u06CC\u0631: <b>${msgsToday}</b>
\u2022 \u0627\u062C\u0631\u0627\u06CC \u0627\u06CC\u062C\u0646\u062A: <b>${runs}</b>
\u2022 \u062A\u0648\u06A9\u0646 \u06F2\u06F4 \u0633\u0627\u0639\u062A \u0627\u062E\u06CC\u0631: <b>${fmtExact(tok24?.totals?.total || 0)}</b> (${fmtUsd(tok24?.totals?.costUsd || 0)})
\u2022 \u0641\u0634\u0631\u062F\u0647\u200C\u0633\u0627\u0632\u06CC \u0647\u0648\u0634\u0645\u0646\u062F: <b>${tok24?.compactions?.count || 0}\u00D7</b> (${fmtTok(tok24?.compactions?.savedTokens || 0)} \u0635\u0631\u0641\u0647\u200C\u062C\u0648\u06CC\u06CC)
\u2022 \u062A\u0633\u06A9 \u0627\u0646\u062C\u0627\u0645\u200C\u0634\u062F\u0647: <b>${done}</b> \u2022 \u0646\u0627\u0645\u0648\u0641\u0642: <b>${failed}</b>
\u2022 \u062E\u0637\u0627\u0647\u0627: <b>${errors}</b>
\u2022 \u06A9\u0627\u0631\u0628\u0631 \u0645\u0633\u062F\u0648\u062F: <b>${banned}</b>
\u2022 \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647: <b>${emojis}</b>

\u{1F9E0} \u0645\u062F\u0644: <code>${escHtml(cfg.agent.model)}</code>
\u{1F4AC} \u067E\u0627\u0633\u062E: <code>${cfg.agent.reply_mode}</code> \u2022 \u0627\u0633\u062A\u0631\u06CC\u0645: <code>${cfg.agent.stream ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}</code>`;
  return {
    text,
    kb: [
      [await pbtn(env, "\u06AF\u0632\u0627\u0631\u0634 \u062F\u0642\u06CC\u0642 \u062A\u0648\u06A9\u0646 \u0648 \u06A9\u0627\u0646\u062A\u06A9\u0633", "panel.stats", "a:tokens:24h", void 0, "\u{1F4C8}")],
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
    ]
  };
}
async function viewUsers(env, page) {
  const per = 8;
  const total = await count(env, "SELECT COUNT(*) c FROM users");
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(0, page), pages - 1);
  const r = await env.DB.prepare("SELECT * FROM users ORDER BY last_seen DESC LIMIT ? OFFSET ?").bind(per, p * per).all();
  const rows2 = r.results || [];
  const lines = rows2.map((u) => {
    const mark = u.status === "banned" ? "\u26D4\uFE0F" : "\u2705";
    return `${mark} <b>${escHtml(fullName(u))}</b> ${u.username ? `@${escHtml(u.username)}` : ""} <code>${u.user_id}</code> \u2014 ${u.msg_count} \u067E\u06CC\u0627\u0645`;
  });
  const text = `\u{1F465} <b>\u06A9\u0627\u0631\u0628\u0631\u0627\u0646</b> (\u0635\u0641\u062D\u0647 ${p + 1}/${pages})

${lines.join("\n") || "\u2014"}`;
  const kb = [];
  for (const u of rows2) {
    kb.push([{ text: `\u{1F464} ${escHtml(fullName(u)).slice(0, 24)} \u2014 ${u.user_id}`, callback_data: `a:user:${u.user_id}` }]);
  }
  const nav = [];
  if (p > 0) nav.push({ text: "\u23EA", callback_data: `a:users:p${p - 1}` });
  if (p < pages - 1) nav.push({ text: "\u23E9", callback_data: `a:users:p${p + 1}` });
  kb.push(nav, [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]);
  return { text, kb };
}
async function viewUser(env, userId) {
  const u = await env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first();
  if (!u) return { text: "\u06A9\u0627\u0631\u0628\u0631 \u06CC\u0627\u0641\u062A \u0646\u0634\u062F.", kb: [[await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:users:p0", "primary")]] };
  const banned = u.status === "banned";
  const tok24 = await queryUserTokenStats(env, { userId, range: "24h" }).catch(() => null);
  const tokAll = await queryUserTokenStats(env, { userId, range: "all" }).catch(() => null);
  const text = `\u{1F464} <b>${escHtml(fullName(u))}</b>

\u2022 \u0622\u06CC\u062F\u06CC: <code>${u.user_id}</code>
\u2022 \u06CC\u0648\u0632\u0631\u0646\u06CC\u0645: ${u.username ? `@${escHtml(u.username)}` : "\u2014"}
\u2022 \u0632\u0628\u0627\u0646: <code>${u.language_code || "\u2014"}</code> \u2022 \u067E\u0631\u0645\u06CC\u0648\u0645: ${u.is_premium ? "\u2705" : "\u2014"}
\u2022 \u0627\u0648\u0644\u06CC\u0646 \u067E\u06CC\u0627\u0645: <code>${new Date(u.first_seen * 1e3).toISOString().slice(0, 16).replace("T", " ")}</code>
\u2022 \u062A\u0639\u062F\u0627\u062F \u067E\u06CC\u0627\u0645: <b>${u.msg_count}</b>
\u2022 \u062A\u0648\u06A9\u0646 \u06F2\u06F4\u0633\u0627\u0639\u062A / \u06A9\u0644: <b>${fmtTok(tok24?.totals?.total || 0)}</b> / <b>${fmtTok(tokAll?.totals?.total || 0)}</b>
\u2022 \u0648\u0636\u0639\u06CC\u062A: ${banned ? "\u26D4\uFE0F \u0645\u0633\u062F\u0648\u062F" : "\u2705 \u0641\u0639\u0627\u0644"}`;
  const kb = [
    [{ text: "\u{1F4C8} \u06AF\u0632\u0627\u0631\u0634 \u0633\u0627\u0639\u062A\u06CC \u062A\u0648\u06A9\u0646 \u0648 \u06A9\u0627\u0646\u062A\u06A9\u0633", callback_data: `a:utok:${userId}:24h` }],
    banned ? [{ text: "\u2705 \u0631\u0641\u0639 \u0645\u0633\u062F\u0648\u062F\u06CC", callback_data: `a:unban:${userId}`, style: "success" }] : [{ text: "\u26D4\uFE0F \u0645\u0633\u062F\u0648\u062F\u0633\u0627\u0632\u06CC", callback_data: `a:ban:${userId}`, style: "danger" }],
    [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:users:p0", "primary")]
  ];
  return { text, kb };
}
async function viewModel(env) {
  const cfg = await getConfig(env);
  const provNow = activeProviderOf(cfg);
  const text = `\u{1F9E0} <b>\u0645\u062F\u0644 \u0648 \u067E\u0627\u0633\u062E\u200C\u062F\u0647\u06CC</b>

\u2022 \u0645\u062F\u0644: <code>${escHtml(provNow ? provNow.model || cfg.agent.model : cfg.agent.model)}</code>
\u2022 \u067E\u0631\u0648\u0648\u0627\u06CC\u062F\u0631 \u0641\u0639\u0627\u0644: <code>${escHtml(provNow ? provNow.name || provNow.baseUrl : ".env")}</code>
\u2022 \u062F\u0645\u0627: <code>${cfg.agent.temperature ?? "\u062E\u0648\u062F\u06A9\u0627\u0631"}</code>
\u2022 max_tokens: <code>${cfg.agent.max_tokens ?? "\u062E\u0648\u062F\u06A9\u0627\u0631"}</code>
\u2022 \u062D\u062F\u0627\u06A9\u062B\u0631 \u062A\u06A9\u0631\u0627\u0631 \u0627\u0628\u0632\u0627\u0631: <code>${cfg.agent.max_iterations}</code>
\u2022 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0632\u0645\u06CC\u0646\u0647: <code>${cfg.agent.context_messages}</code>
\u2022 \u0646\u0648\u0639 \u067E\u0627\u0633\u062E: <b>${cfg.agent.reply_mode === "rich" ? "\u067E\u06CC\u0627\u0645 \u063A\u0646\u06CC" : "HTML"}</b>
\u2022 \u0627\u0633\u062A\u0631\u06CC\u0645 \u0632\u0646\u062F\u0647: <b>${cfg.agent.stream ? "\u0631\u0648\u0634\u0646 \u2705" : "\u062E\u0627\u0645\u0648\u0634"}</b>`;
  const kb = [
    [await pbtn(env, "\u0645\u062F\u0644", "x.model", "a:edit:model", void 0, "\u{1F3F7}"), await pbtn(env, "\u062F\u0645\u0627", "x.temperature", "a:edit:temperature", void 0, "\u{1F321}")],
    [await pbtn(env, "max_tokens", "x.max_tokens", "a:edit:max_tokens", void 0, "\u{1F4CF}"), await pbtn(env, "\u062A\u06A9\u0631\u0627\u0631 \u0627\u0628\u0632\u0627\u0631", "x.max_iterations", "a:edit:max_iterations", void 0, "\u{1F501}")],
    [
      { text: `\u0646\u0648\u0639 \u067E\u0627\u0633\u062E: ${cfg.agent.reply_mode === "rich" ? "\u063A\u0646\u06CC" : "HTML"}`, callback_data: "a:toggle:reply_mode" },
      { text: `\u0627\u0633\u062A\u0631\u06CC\u0645: ${cfg.agent.stream ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}`, callback_data: "a:toggle:stream" }
    ],
    [await pbtn(env, "\u0632\u0645\u06CC\u0646\u0647", "x.context_messages", "a:edit:context_messages", void 0, "\u{1F4DA}"), await pbtn(env, "\u0634\u062E\u0635\u06CC\u062A", "x.persona", "a:persona", void 0, "\u{1F3AD}")],
    [await pbtn(env, "\u067E\u0631\u0648\u0648\u0627\u06CC\u062F\u0631\u0647\u0627", "panel.model", "a:prov", void 0, "\u{1F50C}")],
    [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
  ];
  return { text, kb };
}
async function viewPersona(env) {
  const cfg = await getConfig(env);
  const p = cfg.persona.system_prompt;
  const shown = p.length > 900 ? p.slice(0, 900) + "\n\u2026 (\u06A9\u0648\u062A\u0627\u0647 \u0634\u062F\u0647)" : p;
  const text = `\u{1F3AD} <b>\u0634\u062E\u0635\u06CC\u062A \u0631\u0628\u0627\u062A</b> (${p.length} \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631)

<blockquote expandable>${escHtml(shown)}</blockquote>`;
  return {
    text,
    kb: [
      [await pbtn(env, "\u0648\u06CC\u0631\u0627\u06CC\u0634", "x.persona_edit", "a:edit:persona", void 0, "\u270F\uFE0F"), { text: "\u267B\uFE0F \u0628\u0627\u0632\u0646\u0634\u0627\u0646\u06CC", callback_data: "a:persona:reset", style: "danger" }],
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:model", "primary")]
    ]
  };
}
async function viewTools(env) {
  const cfg = await getConfig(env);
  const hasBinding = !!env.BROWSER;
  const text = `\u{1F6E0} <b>\u0627\u0628\u0632\u0627\u0631\u0647\u0627</b>

` + (hasBinding ? "\u{1F4F8} \u0628\u0627\u06CC\u0646\u062F\u06CC\u0646\u06AF \u0645\u0631\u0648\u0631\u06AF\u0631: <b>\u0641\u0639\u0627\u0644</b> (Cloudflare Browser Rendering)\n\n" : "\u{1F4F8} \u0628\u0627\u06CC\u0646\u062F\u06CC\u0646\u06AF \u0645\u0631\u0648\u0631\u06AF\u0631: <b>\u063A\u06CC\u0631\u0641\u0639\u0627\u0644</b> \u2014 \u0631\u0648\u06CC \u067E\u0644\u0646 \u0631\u0627\u06CC\u06AF\u0627\u0646\u060C \u0627\u0628\u0632\u0627\u0631\u0647\u0627\u06CC \u0645\u0631\u0648\u0631\u06AF\u0631 \u0628\u0647 <code>open_url</code> \u0627\u0631\u062C\u0627\u0639 \u0645\u06CC\u200C\u062F\u0647\u0646\u062F. \u0628\u0627 \u0627\u0631\u062A\u0642\u0627 \u0628\u0647 Workers Paid \u0648 \u0641\u0639\u0627\u0644\u200C\u06A9\u0631\u062F\u0646 \u0628\u0627\u06CC\u0646\u062F\u06CC\u0646\u06AF\u060C \u0628\u062F\u0648\u0646 \u062A\u063A\u06CC\u06CC\u0631 \u06A9\u062F \u0641\u0639\u0627\u0644 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F.\n\n");
  const kb = [];
  let row = [];
  for (const [g, label] of TOOL_GROUPS) {
    const on = cfg.tools[g] !== false;
    row.push({ text: `${on ? "\u2705" : "\u26D4\uFE0F"} ${label}`, callback_data: `a:tool:${g}` });
    if (row.length === 2) {
      kb.push(row);
      row = [];
    }
  }
  if (row.length) kb.push(row);
  kb.push([await pbtn(env, "\u0645\u062D\u062F\u0648\u062F\u06CC\u062A\u200C\u0647\u0627", "x.limits", "a:limits", void 0, "\u{1F9F1}")], [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]);
  return { text, kb };
}
async function viewLimits(env) {
  const cfg = await getConfig(env);
  const L = cfg.limits;
  const text = `\u{1F9F1} <b>\u0645\u062D\u062F\u0648\u062F\u06CC\u062A\u200C\u0647\u0627\u06CC \u0627\u0628\u0632\u0627\u0631</b>

\u2022 \u0645\u062A\u0646 \u0633\u0627\u06CC\u062A: <code>${L.open_url_chars}</code> \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631
\u2022 \u0635\u0641\u062D\u0627\u062A \u062E\u0632\u06CC\u062F\u0646: <code>${L.crawl_pages}</code>
\u2022 \u062D\u062C\u0645 \u06A9\u062F: <code>${L.run_js_chars}</code> \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631
\u2022 \u062D\u062C\u0645 \u0641\u0627\u06CC\u0644: <code>${L.file_max_kb}</code>KB
\u2022 \u0639\u0645\u0644\u06CC\u0627\u062A \u0645\u0631\u0648\u0631\u06AF\u0631: <code>${L.browser_ops}</code>`;
  return {
    text,
    kb: [
      [await pbtn(env, "\u0645\u062A\u0646 \u0633\u0627\u06CC\u062A", "x.open_url_chars", "a:edit:open_url_chars", void 0, "\u{1F4C4}"), await pbtn(env, "\u0635\u0641\u062D\u0627\u062A \u062E\u0632\u06CC\u062F\u0646", "x.crawl_pages", "a:edit:crawl_pages", void 0, "\u{1F577}")],
      [await pbtn(env, "\u062D\u062C\u0645 \u06A9\u062F", "x.run_js_chars", "a:edit:run_js_chars", void 0, "\u{1F4CF}"), await pbtn(env, "\u062D\u062C\u0645 \u0641\u0627\u06CC\u0644", "x.file_max_kb", "a:edit:file_max_kb", void 0, "\u{1F4E6}")],
      [await pbtn(env, "\u0639\u0645\u0644\u06CC\u0627\u062A \u0645\u0631\u0648\u0631\u06AF\u0631", "x.browser_ops", "a:edit:browser_ops", void 0, "\u{1F4F8}"), await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:tools", "primary")]
    ]
  };
}
async function viewSchedule(env) {
  const cfg = await getConfig(env);
  const zone = env.TIMEZONE || "Asia/Tehran";
  const r = await env.DB.prepare(
    `SELECT id, type, status, run_at, attempts, payload FROM tasks ORDER BY (status IN ('pending','running')) DESC, run_at DESC LIMIT 12`
  ).all();
  const items = (r.results || []).map((t) => {
    let p = {};
    try {
      p = JSON.parse(t.payload);
    } catch {
    }
    const what = t.type === "reminder" ? String(p.message || "") : String(p.goal || "");
    const { dayKey, hhmm } = getLocalClock(t.run_at, zone);
    const icon = t.status === "pending" ? "\u23F3" : t.status === "running" ? "\u{1F3C3}" : t.status === "done" ? "\u2705" : t.status === "cancelled" ? "\u{1F6AB}" : "\u274C";
    return `${icon} <code>#${t.id}</code> [${t.type}] ${escHtml(what.slice(0, 60))} \u2192 <code>${dayKey} ${hhmm}</code>`;
  });
  const text = `\u23F0 <b>\u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC \u0648 \u06F2\u06F4/\u06F7</b> · ${escHtml(zone)}

<b>\u062D\u0627\u0644\u062A \u062E\u0648\u062F\u0645\u062E\u062A\u0627\u0631:</b> ${cfg.autonomous.enabled ? "\u0631\u0648\u0634\u0646 \u2705" : "\u062E\u0627\u0645\u0648\u0634"} (\u0647\u0631 ${cfg.autonomous.interval_min} \u062F\u0642\u06CC\u0642\u0647)
<blockquote expandable>${escHtml(cfg.autonomous.prompt.slice(0, 300))}</blockquote>

` + (items.join("\n") || "\u2014");
  return {
    text,
    kb: [
      [{ text: `\u062D\u0627\u0644\u062A \u062E\u0648\u062F\u0645\u062E\u062A\u0627\u0631: ${cfg.autonomous.enabled ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}`, callback_data: "a:toggle:autonomous", style: cfg.autonomous.enabled ? "success" : void 0 }],
      [await pbtn(env, "\u0641\u0627\u0635\u0644\u0647", "x.autonomous_interval", "a:edit:autonomous_interval", void 0, "\u23F1"), await pbtn(env, "\u067E\u0631\u0627\u0645\u067E\u062A \u062E\u0648\u062F\u0645\u062E\u062A\u0627\u0631", "x.autonomous_prompt", "a:edit:autonomous_prompt", void 0, "\u270F\uFE0F")],
      [await pbtn(env, "\u067E\u0627\u06A9\u200C\u0633\u0627\u0632\u06CC \u0627\u0646\u062C\u0627\u0645\u200C\u0634\u062F\u0647\u200C\u0647\u0627", "x.cleanup", "a:tasks:cleanup", "danger", "\u{1F9F9}")],
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
    ]
  };
}
async function viewEmoji(env) {
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const list = await listEmoji(env);
  const binds = await listBindings(env);
  const adminRow = await env.DB.prepare("SELECT is_premium FROM users WHERE user_id = ?").bind(snap.admin_id ?? 0).first();
  const ownerPremium = adminRow?.is_premium ? "\u2705 \u062F\u06CC\u062F\u0647 \u0634\u062F" : "\u2753 (\u0627\u0648\u0644\u06CC\u0646 \u067E\u06CC\u0627\u0645 \u0627\u062F\u0645\u06CC\u0646 \u0645\u0634\u062E\u0635 \u0645\u06CC\u200C\u06A9\u0646\u062F)";
  const sample = list.slice(0, 24).map((e) => `${e.alt} \u2192 <code>${e.custom_emoji_id.slice(0, 10)}\u2026</code>`).join("  ");
  const effects = await env.DB.prepare("SELECT * FROM effects_lib LIMIT 10").all();
  const effList = (effects.results || []).map((e) => `\u2022 <code>${escHtml(String(e.effect_id).slice(0, 14))}\u2026</code> ${e.label ? escHtml(e.label) : "(\u0628\u06CC\u200C\u0646\u0627\u0645)"}`).join("\n") || "\u2014 \u0647\u0646\u0648\u0632 \u0627\u0641\u06A9\u062A\u06CC \u06CC\u0627\u062F \u0646\u06AF\u0631\u0641\u062A\u0647\u200C\u0627\u0645. \u06CC\u06A9 \u067E\u06CC\u0627\u0645 \u0628\u0627 \u0627\u0641\u06A9\u062A \u0628\u0631\u0627\u06CC\u0645 \u0628\u0641\u0631\u0633\u062A!";
  const packs = await env.DB.prepare("SELECT * FROM emoji_packs ORDER BY added_at DESC LIMIT 8").all();
  const packList = (packs.results || []).map((p) => `\u2022 <b>${escHtml(p.name)}</b>${p.description ? ` \u2014 ${escHtml(String(p.description).slice(0, 60))}` : ""}`).join("\n") || "\u2014";
  const bindList = binds.slice(0, 14).map((b) => `\u2022 <code>${escHtml(b.slot)}</code> \u2192 ${b.alt}${b.pack ? ` <i>(${escHtml(b.pack)})</i>` : ""}`).join("\n") || "\u2014 \u0647\u0646\u0648\u0632 \u0627\u0633\u0644\u0627\u062A\u06CC \u0628\u0627\u06CC\u0646\u062F \u0646\u0634\u062F\u0647\u061B \u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0631\u0627 \u0628\u0627\u0632 \u06A9\u0646.";
  const text = `\u{1F3A8} <b>\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0648 \u0627\u0641\u06A9\u062A\u200C\u0647\u0627</b>

\u{1F451} \u067E\u0631\u0645\u06CC\u0648\u0645 \u0635\u0627\u062D\u0628 \u0628\u0627\u062A: <b>${ownerPremium}</b>
` + (adminRow?.is_premium ? "\u2705 \u0637\u0628\u0642 \u0642\u0648\u0627\u0646\u06CC\u0646 Bot API\u060C \u0686\u0648\u0646 \u0635\u0627\u062D\u0628\u0650 \u0628\u0627\u062A \u067E\u0631\u0645\u06CC\u0648\u0645 \u062F\u0627\u0631\u06CC\u060C \u0631\u0628\u0627\u062A \u0645\u062C\u0627\u0632 \u0628\u0647 \u0627\u0631\u0633\u0627\u0644 \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u062F\u0631 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0648 \u0622\u06CC\u06A9\u0648\u0646 \u062F\u06A9\u0645\u0647\u200C\u0647\u0627\u0633\u062A.\n\n" : "\u2139\uFE0F \u0642\u0648\u0627\u0646\u06CC\u0646 Bot API: \u0628\u0627\u062A\u200C\u0647\u0627 \u062F\u0631 \u0635\u0648\u0631\u062A\u06CC \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u0646\u062F \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0628\u0641\u0631\u0633\u062A\u0646\u062F \u06A9\u0647 \u0635\u0627\u062D\u0628\u0650 \u0628\u0627\u062A \u062A\u0644\u06AF\u0631\u0627\u0645 \u067E\u0631\u0645\u06CC\u0648\u0645 \u062F\u0627\u0634\u062A\u0647 \u0628\u0627\u0634\u062F (\u06CC\u0627 \u06CC\u0648\u0632\u0631\u0646\u06CC\u0645 \u0627\u0636\u0627\u0641\u0647\u200C\u0627\u06CC \u0627\u0632 Fragment \u062E\u0631\u06CC\u062F\u0647 \u0628\u0627\u0634\u062F).\n\n") + `\u{1F916} <b>\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0647\u0648\u0634\u0645\u0646\u062F</b> \u2014 \u062F\u06A9\u0645\u0647\u0654 \xAB\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0627\u06CC\u0645\u0648\u062C\u06CC\xBB \u06CC\u06A9 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u062A\u0627\u0632\u0647 \u0628\u0627 \u0627\u06CC\u062C\u0646\u062A\u0650 \u062A\u0646\u0638\u06CC\u0645 \u0628\u0627\u0632 \u0645\u06CC\u200C\u06A9\u0646\u062F: \u0644\u06CC\u0646\u06A9 \u067E\u06A9 \u0631\u0627 \u0645\u06CC\u200C\u062F\u0647\u06CC\u060C \u062A\u0648\u0636\u06CC\u062D \u0645\u06CC\u200C\u062F\u0647\u06CC \u0627\u06CC\u0646 \u067E\u06A9 \u0686\u06CC\u0647 \u0648 \u06A9\u062C\u0627 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0628\u0634\u0647\u060C \u0627\u06CC\u0645\u0648\u062C\u06CC\u200C\u0647\u0627 \u0631\u0627 \u0645\u06CC\u200C\u0641\u0631\u0633\u062A\u06CC \u0648 \u0645\u06CC\u200C\u06AF\u0648\u06CC\u06CC \u0647\u0631 \u06A9\u062F\u0627\u0645 \u0628\u0631\u0627\u06CC \u06A9\u062F\u0627\u0645 \u062F\u06A9\u0645\u0647/\u0628\u062E\u0634 \u0628\u0627\u0634\u062F \u2014 \u0627\u06CC\u062C\u0646\u062A \u062E\u0648\u062F\u0634 \u062F\u0642\u06CC\u0642 \u0628\u0627\u06CC\u0646\u062F \u0645\u06CC\u200C\u06A9\u0646\u062F (\u067E\u0646\u0644\u060C \u06A9\u06CC\u0628\u0648\u0631\u062F\u060C \u0645\u0646\u0648\u060C \u0646\u0634\u0627\u0646\u06AF\u0631 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646\u060C \u2026).

\u{1F517} <b>\u067E\u06A9\u200C\u0647\u0627\u06CC \u062B\u0628\u062A\u200C\u0634\u062F\u0647:</b>
${packList}

\u{1F39B} <b>\u0628\u0627\u06CC\u0646\u062F\u0647\u0627\u06CC \u0641\u0639\u0627\u0644:</b> <b>${binds.length}</b>
${bindList}

\u{1F4DA} \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647 (\u0647\u0627\u0631\u0648\u0633\u062A): <b>${list.length}</b> \u0627\u06CC\u0645\u0648\u062C\u06CC
${sample || "\u2014"}

-density \u0627\u0631\u062A\u0642\u0627\u06CC \u062E\u0648\u062F\u06A9\u0627\u0631: <code>${cfg.premium.emoji_density}</code> \u0627\u06CC\u0645\u0648\u062C\u06CC \u062F\u0631 \u0647\u0631 \u067E\u06CC\u0627\u0645

\u2728 <b>\u0627\u0641\u06A9\u062A\u200C\u0647\u0627\u06CC \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647</b> (\u0627\u0632 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0627\u062F\u0645\u06CC\u0646):
${effList}

\u0627\u0641\u06A9\u062A \u062E\u0648\u0634\u200C\u0622\u0645\u062F: <code>${cfg.effects.welcome ? "\u0641\u0639\u0627\u0644" : "\u062E\u0627\u0645\u0648\u0634"}</code> \u2022 \u0627\u0641\u06A9\u062A \u067E\u0627\u06CC\u0627\u0646 \u06A9\u0627\u0631: <code>${cfg.effects.done ? "\u0641\u0639\u0627\u0644" : "\u062E\u0627\u0645\u0648\u0634"}</code>`;
  const effBtns = [
    { text: `\u062E\u0648\u0634\u200C\u0622\u0645\u062F: ${cfg.effects.welcome ? "\u2705" : "\u2716"}`, callback_data: "a:effect:welcome" },
    { text: `\u067E\u0627\u06CC\u0627\u0646 \u06A9\u0627\u0631: ${cfg.effects.done ? "\u2705" : "\u2716"}`, callback_data: "a:effect:done" }
  ];
  return {
    text,
    kb: [
      [await pbtn(env, "\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0627\u06CC\u0645\u0648\u062C\u06CC", "x.setup_chat", "a:emoji:chat", "success", "\u{1F916}")],
      [await pbtn(env, "\u062A\u0633\u062A \u0646\u0645\u0627\u06CC\u0634", "x.emoji_test", "a:emoji:test", void 0, "\u{1F9EA}"), await pbtn(env, "\u0686\u06AF\u0627\u0644\u06CC", "x.emoji_density", "a:edit:emoji_density", void 0, "\u{1F39A}")],
      effBtns,
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
    ]
  };
}
async function viewAccess(env) {
  const cfg = await getConfig(env);
  const text = `\u2699\uFE0F <b>\u062F\u0633\u062A\u0631\u0633\u06CC \u0648 \u0633\u0647\u0645\u06CC\u0647</b>

\u2022 \u062D\u0627\u0644\u062A \u062F\u0633\u062A\u0631\u0633\u06CC: <b>${cfg.access_mode === "everyone" ? "\u0647\u0645\u0647" : "\u0641\u0642\u0637 \u0627\u062F\u0645\u06CC\u0646"}</b>
\u2022 \u062A\u0639\u0645\u06CC\u0631: <b>${cfg.maintenance ? "\u0631\u0648\u0634\u0646 \u{1F6A7}" : "\u062E\u0627\u0645\u0648\u0634"}</b>
\u2022 \u0633\u0647\u0645\u06CC\u0647 \u067E\u06CC\u0627\u0645: <code>${cfg.quota.msgs_per_hour}</code>/\u0633\u0627\u0639\u062A (\u0627\u062F\u0645\u06CC\u0646 \u0646\u0627\u0645\u062D\u062F\u0648\u062F)
\u2022 \u0628\u0648\u062F\u062C\u0647 \u0627\u0628\u0632\u0627\u0631: <code>${cfg.quota.tool_calls_per_day}</code>/\u0631\u0648\u0632 \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631\u0628\u0631
\u2022 \u0633\u0642\u0641 \u062A\u0648\u06A9\u0646 \u0631\u0648\u0632\u0627\u0646\u0647: <code>${cfg.quota.tokens_per_day ? fmtExact(cfg.quota.tokens_per_day) : "\u0646\u0627\u0645\u062D\u062F\u0648\u062F"}</code>
\u2022 \u0631\u0641\u062A\u0627\u0631 \u06AF\u0631\u0648\u0647: <b>${cfg.group_mode === "mentions" ? "\u0641\u0642\u0637 \u0645\u0646\u0634\u0646" : cfg.group_mode === "always" ? "\u0647\u0645\u0647 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627" : "\u062E\u0627\u0645\u0648\u0634"}</b>`;
  return {
    text,
    kb: [
      [{ text: `\u062F\u0633\u062A\u0631\u0633\u06CC: ${cfg.access_mode === "everyone" ? "\u0647\u0645\u0647" : "\u0641\u0642\u0637 \u0627\u062F\u0645\u06CC\u0646"}`, callback_data: "a:toggle:access_mode" }],
      [{ text: `\u062A\u0639\u0645\u06CC\u0631: ${cfg.maintenance ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}`, callback_data: "a:toggle:maintenance", style: cfg.maintenance ? "danger" : void 0 }],
      [{ text: `\u06AF\u0631\u0648\u0647: ${cfg.group_mode === "mentions" ? "\u0645\u0646\u0634\u0646" : cfg.group_mode === "always" ? "\u0647\u0645\u0647" : "\u062E\u0627\u0645\u0648\u0634"}`, callback_data: "a:cycle:group_mode" }],
      [await pbtn(env, "\u0633\u0647\u0645\u06CC\u0647 \u067E\u06CC\u0627\u0645", "x.msgs_per_hour", "a:edit:msgs_per_hour", void 0, "\u23F3"), await pbtn(env, "\u0628\u0648\u062F\u062C\u0647 \u0627\u0628\u0632\u0627\u0631", "x.tool_budget", "a:edit:tool_budget", void 0, "\u{1F9EE}")],
      [{ text: "\u26A1 \u0633\u0642\u0641 \u062A\u0648\u06A9\u0646 \u0631\u0648\u0632\u0627\u0646\u0647 \u06A9\u0627\u0631\u0628\u0631", callback_data: "a:edit:tokens_per_day" }],
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
    ]
  };
}
async function viewLogs(env, page) {
  const per = 12;
  const total = await count(env, "SELECT COUNT(*) c FROM events");
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(0, page), pages - 1);
  const r = await env.DB.prepare("SELECT ts, type, actor, detail FROM events ORDER BY ts DESC LIMIT ? OFFSET ?").bind(per, p * per).all();
  const lines = (r.results || []).map((e) => {
    let d = "";
    try {
      d = JSON.stringify(JSON.parse(e.detail)).slice(0, 80);
    } catch {
      d = String(e.detail).slice(0, 80);
    }
    return `\u2022 <code>${new Date(e.ts * 1e3).toISOString().slice(11, 16)}</code> <b>${escHtml(e.type)}</b> ${d}`;
  });
  const text = `\u{1F4CB} <b>\u0644\u0627\u06AF \u0631\u062E\u062F\u0627\u062F\u0647\u0627</b> (\u0635\u0641\u062D\u0647 ${p + 1}/${pages})

${lines.join("\n") || "\u2014"}`;
  const kb = [];
  const nav = [];
  if (p > 0) nav.push({ text: "\u23EA", callback_data: `a:logs:p${p - 1}` });
  if (p < pages - 1) nav.push({ text: "\u23E9", callback_data: `a:logs:p${p + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]);
  return { text, kb };
}
async function viewSys(env) {
  let hook = "\u2014";
  try {
    const info = await getWebhookInfo(env);
    hook = `${info?.url ? "\u2705" : "\u26A0\uFE0F"} <code>${escHtml(String(info?.url || "\u0633\u062A \u0646\u0634\u062F\u0647"))}</code>` + (info?.pending_update_count ? ` (\u062F\u0631 \u0635\u0641: ${info.pending_update_count})` : "") + (info?.last_error_message ? `
\u26A0\uFE0F ${escHtml(String(info.last_error_message)).slice(0, 120)}` : "");
  } catch (e) {
    hook = `\u26A0\uFE0F ${escHtml(String(e instanceof Error ? e.message : e)).slice(0, 120)}`;
  }
  const text = `\u{1F504} <b>\u0633\u06CC\u0633\u062A\u0645</b>

\u2022 \u0647\u0648\u06A9: ${hook}`;
  return {
    text,
    kb: [
      [await pbtn(env, "\u062A\u0646\u0638\u06CC\u0645 \u0645\u062C\u062F\u062F \u0647\u0648\u06A9", "x.hook", "a:sys:rehook", void 0, "\u{1FA9D}"), await pbtn(env, "\u062F\u0633\u062A\u0648\u0631\u0647\u0627", "x.cmds", "a:sys:cmds", void 0, "\u2318")],
      [{ text: "\u{1FA7A} \u062A\u0633\u062A \u0633\u0644\u0627\u0645\u062A \u06A9\u0627\u0645\u0644 (/doctor)", callback_data: "a:sys:doctor", style: "success" }],
      [await pbtn(env, "\u062A\u0633\u062A \u067E\u06CC\u0627\u0645 \u063A\u0646\u06CC", "x.rich_test", "a:sys:rich", void 0, "\u{1F48E}"), await pbtn(env, "\u062A\u0633\u062A \u0627\u0633\u062A\u0631\u06CC\u0645", "x.stream_test", "a:sys:stream", void 0, "\u26A1")],
      [await pbtn(env, "\u062A\u0633\u062A \u067E\u06CC\u0627\u0645 \u0645\u0648\u0642\u062A", "x.eph_test", "a:sys:eph", void 0, "\u{1F47B}"), await pbtn(env, "\u062E\u0631\u0648\u062C\u06CC \u062A\u0646\u0638\u06CC\u0645\u0627\u062A", "x.export", "a:sys:export", void 0, "\u{1F4E4}")],
      [{ text: "\u267B\uFE0F \u0631\u06CC\u0633\u062A \u06A9\u0634", callback_data: "a:sys:cache" }, { text: "\u{1F451} \u0631\u06CC\u0633\u062A \u0627\u062F\u0645\u06CC\u0646", callback_data: "a:sys:resetadmin", style: "danger" }],
      [await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]
    ]
  };
}
async function askInput(env, cb, field) {
  let meta = FIELD_META[field] || { title: field, example: "\u2014" };
  if (String(field).startsWith("provider_key")) meta = { title: "\u06A9\u0644\u06CC\u062F API \u062C\u062F\u06CC\u062F \u0628\u0631\u0627\u06CC \u067E\u0631\u0648\u0648\u0627\u06CC\u062F\u0631", example: "coa_\u2026 / sk_\u2026" };
  await setPendingAdmin(env, { chat_id: cb.message.chat.id, action: "await_input", field, ts: now() });
  const cur = await currentFor(env, field);
  const text = `\u270F\uFE0F <b>\u0648\u0631\u0648\u062F\u06CC \u062C\u062F\u06CC\u062F \u0628\u062E\u0648\u0627\u0647</b>

\u2022 \u0645\u0648\u0631\u062F: <b>${escHtml(meta.title)}</b>
\u2022 \u0645\u0642\u062F\u0627\u0631 \u0641\u0639\u0644\u06CC: <code>${escHtml(String(cur ?? "\u2014")).slice(0, 300)}</code>
\u2022 \u0645\u062B\u0627\u0644: <code>${escHtml(meta.example)}</code>

\u062D\u0627\u0644\u0627 \u0645\u0642\u062F\u0627\u0631 \u062C\u062F\u06CC\u062F \u0631\u0627 \u0628\u0647\u200C\u0635\u0648\u0631\u062A \u06CC\u06A9 \u067E\u06CC\u0627\u0645 \u0628\u0641\u0631\u0633\u062A (\u06CC\u0627 /cancel \u0628\u0631\u0627\u06CC \u0627\u0646\u0635\u0631\u0627\u0641).`;
  try {
    await editMessageText(env, cb.message.chat.id, cb.message.message_id, text, {
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [[await pbtn(env, "\u0627\u0646\u0635\u0631\u0627\u0641", "x.cancel", "a:home", "danger", "\u2716\uFE0F")]] }
    });
    await answerCallback(env, cb.id, "\u0645\u0646\u062A\u0638\u0631 \u0645\u0642\u062F\u0627\u0631 \u062C\u062F\u06CC\u062F\u2026");
  } catch {
  }
}
async function currentFor(env, field) {
  const cfg = await getConfig(env);
  const get = (o, k) => o?.[k];
  switch (field) {
    case "model":
      return cfg.agent.model;
    case "temperature":
      return cfg.agent.temperature ?? "auto";
    case "max_tokens":
      return cfg.agent.max_tokens ?? "auto";
    case "max_iterations":
      return cfg.agent.max_iterations;
    case "context_messages":
      return cfg.agent.context_messages;
    case "msgs_per_hour":
      return cfg.quota.msgs_per_hour;
    case "tool_budget":
      return cfg.quota.tool_calls_per_day;
    case "tokens_per_day":
      return cfg.quota.tokens_per_day || 0;
    case "open_url_chars":
      return cfg.limits.open_url_chars;
    case "crawl_pages":
      return cfg.limits.crawl_pages;
    case "run_js_chars":
      return cfg.limits.run_js_chars;
    case "file_max_kb":
      return cfg.limits.file_max_kb;
    case "browser_ops":
      return cfg.limits.browser_ops;
    case "emoji_density":
      return cfg.premium.emoji_density;
    case "autonomous_interval":
      return cfg.autonomous.interval_min;
    case "persona":
      return cfg.persona.system_prompt.slice(0, 120) + "\u2026";
    case "autonomous_prompt":
      return cfg.autonomous.prompt.slice(0, 120) + "\u2026";
    default:
      void get;
      return "\u2014";
  }
}
async function handleAdminInput(env, msg, pending) {
  const raw = (msg.text || "").trim();
  const field = pending.field;
  const done = async (okText, reopen) => {
    await setPendingAdmin(env, null);
    await sendMessage(env, msg.chat.id, okText, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    const v2 = await reopenView(env, reopen);
    if (v2) await sendMessage(env, msg.chat.id, v2.text, { parse_mode: "HTML", reply_markup: { inline_keyboard: v2.kb }, link_preview_options: { is_disabled: true } });
  };
  if (field === "persona") {
    if (raw.length < 40) {
      await sendMessage(env, msg.chat.id, "\u26A0\uFE0F \u067E\u0631\u0627\u0645\u067E\u062A \u062E\u06CC\u0644\u06CC \u06A9\u0648\u062A\u0627\u0647 \u0627\u0633\u062A (\u062D\u062F\u0627\u0642\u0644 \u06F4\u06F0 \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631). \u062F\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062A \u06CC\u0627 /cancel.");
      return;
    }
    await saveConfig(env, { persona: { system_prompt: raw } });
    await done("\u2705 \u0634\u062E\u0635\u06CC\u062A \u062C\u062F\u06CC\u062F \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F.", "persona");
    return;
  }
  if (field === "autonomous_prompt") {
    await saveConfig(env, { autonomous: { prompt: raw } });
    await done("\u2705 \u067E\u0631\u0627\u0645\u067E\u062A \u062D\u0627\u0644\u062A \u062E\u0648\u062F\u0645\u062E\u062A\u0627\u0631 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F.", "schedule");
    return;
  }
  if (field === "broadcast") {
    if (raw.length < 3) return;
    await setPendingAdmin(env, { chat_id: msg.chat.id, action: "await_confirm", field: "broadcast", content: raw, ts: now() });
    await sendMessage(
      env,
      msg.chat.id,
      `\u{1F4E2} <b>\u067E\u06CC\u0634\u200C\u0646\u0645\u0627\u06CC\u0634 \u0628\u0631\u0627\u062F\u06A9\u0633\u062A</b> \u2014 \u0628\u0631\u0627\u06CC \u0647\u0645\u0647\u0654 \u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0641\u0639\u0627\u0644 \u0627\u0631\u0633\u0627\u0644 \u0634\u0648\u062F\u061F

<blockquote>${escHtml(raw.slice(0, 700))}</blockquote>`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [await pbtn(env, "\u0627\u0631\u0633\u0627\u0644 \u0628\u0647 \u0647\u0645\u0647", "x.send", "a:bcast:go", "success", "\u{1F680}")],
            [await pbtn(env, "\u0644\u063A\u0648", "x.cancel", "a:bcast:abort", "danger", "\u2716\uFE0F")]
          ]
        }
      }
    );
    return;
  }
  if (field === "webhook_url") {
    if (!/^https:\/\/.+/i.test(raw)) {
      await sendMessage(env, msg.chat.id, "\u26A0\uFE0F \u0622\u062F\u0631\u0633 \u0628\u0627\u06CC\u062F https \u0628\u0627\u0634\u062F. \u062F\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062A \u06CC\u0627 /cancel.");
      return;
    }
    try {
      await setWebhook(env, raw);
      await env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES ('webhook_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).bind(JSON.stringify(raw)).run();
      await done(`\u2705 \u0647\u0648\u06A9 \u0633\u062A \u0634\u062F: <code>${escHtml(raw)}</code>`, "sys");
    } catch (e) {
      await sendMessage(env, msg.chat.id, `\u26A0\uFE0F \u062E\u0637\u0627 \u062F\u0631 setWebhook: <code>${escHtml(String(e instanceof Error ? e.message : e)).slice(0, 200)}</code>`);
    }
    return;
  }
  if (field === "provider_add") {
    const parts = raw.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length < 3) {
      await sendMessage(env, msg.chat.id, "⚠️ سه خط لازم است: نام / آدرس / کلید. دوباره بفرست یا /cancel.");
      return;
    }
    let [name, baseUrl, apiKey, model] = parts;
    if (!/^https?:\/\/.+/i.test(baseUrl)) {
      await sendMessage(env, msg.chat.id, "⚠️ آدرس باید با http(s) شروع شود. دوباره بفرست یا /cancel.");
      return;
    }
    apiKey = apiKey.split(/\s+/)[0];
    if (!/^[\w.\-]{6,}$/.test(apiKey)) {
      await sendMessage(env, msg.chat.id, "⚠️ کلید API نامعتبر به نظر می‌رسد. دوباره بفرست یا /cancel.");
      return;
    }
    baseUrl = baseUrl.replace(/\/+$/, "");
    const cfg2 = await getConfig(env);
    const pv2 = providerListOf(cfg2);
    const id = "p" + Date.now().toString(36).slice(-6);
    const entry = { id, name: String(name || hostLabel(baseUrl)).slice(0, 32), baseUrl, apiKey, model: model && /^[\w.\-\/:]{2,80}$/.test(model) ? model : "" };
    await saveConfig(env, { providers: { list: [...pv2.list, entry], activeId: pv2.activeId } });
    void logEvent(env, { type: "provider_added", actor: msg.from?.id, detail: { name: entry.name, baseUrl } });
    await done(`✅ پرووایدر <b>${escHtml(entry.name)}</b> ذخیره شد.\nبرای فعال‌سازی، دکمهٔ «مدل‌ها» را بزن و یک مدل انتخاب کن.`, "prov");
    return;
  }
  if (field.startsWith("provider_key:")) {
    const id = field.slice("provider_key:".length);
    const key = raw.trim().split(/\s+/)[0];
    if (!/^[\w.\-]{6,}$/.test(key)) {
      await sendMessage(env, msg.chat.id, "⚠️ کلید نامعتبر است. دوباره بفرست یا /cancel.");
      return;
    }
    const cfg2 = await getConfig(env);
    const pv2 = providerListOf(cfg2);
    const p = pv2.list.find((x) => x.id === id);
    if (!p) {
      await setPendingAdmin(env, null);
      await sendMessage(env, msg.chat.id, "⚠️ پرووایدر پیدا نشد.");
      return;
    }
    p.apiKey = key;
    await saveConfig(env, { providers: { list: pv2.list, activeId: pv2.activeId } });
    await done("✅ کلید به‌روزرسانی شد.", "prov");
    return;
  }
  if (field === "model") {
    const m = raw.trim();
    if (!/^[\w.\-]{2,64}$/.test(m)) {
      await sendMessage(env, msg.chat.id, "\u26A0\uFE0F \u0646\u0627\u0645 \u0645\u062F\u0644 \u0646\u0627\u0645\u0639\u062A\u0628\u0631 \u0627\u0633\u062A. \u0641\u0642\u0637 \u062D\u0631\u0648\u0641/\u0631\u0642\u0645/\u0646\u0642\u0637\u0647/\u062E\u0637 \u062A\u06CC\u0631\u0647. \u062F\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062A \u06CC\u0627 /cancel.");
      return;
    }
    await saveConfig(env, { agent: { model: m } });
    await done(`\u2705 \u0645\u062F\u0644 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F: <code>${escHtml(m)}</code>`, "model");
    return;
  }
  const v = num(raw);
  if (v == null) {
    await sendMessage(env, msg.chat.id, "\u26A0\uFE0F \u0639\u062F\u062F \u0646\u0627\u0645\u0639\u062A\u0628\u0631 \u0627\u0633\u062A. \u062F\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062A \u06CC\u0627 /cancel.");
    return;
  }
  const patch = {};
  switch (field) {
    case "temperature": {
      const t = /auto/i.test(raw) ? null : Math.max(0, Math.min(2, v));
      patch.agent = { temperature: t };
      break;
    }
    case "max_tokens": {
      const t = /auto/i.test(raw) ? null : Math.max(256, Math.min(2e5, v));
      patch.agent = { max_tokens: t };
      break;
    }
    case "max_iterations":
      patch.agent = { max_iterations: Math.max(2, Math.min(80, v)) };
      break;
    case "context_messages":
      patch.agent = { context_messages: Math.max(5, Math.min(100, v)) };
      break;
    case "msgs_per_hour":
      patch.quota = { msgs_per_hour: Math.max(0, Math.min(1e4, v)) };
      break;
    case "tool_budget":
      patch.quota = { tool_calls_per_day: Math.max(0, Math.min(1e5, v)) };
      break;
    case "tokens_per_day":
      patch.quota = { tokens_per_day: Math.max(0, Math.min(1e9, Math.round(v))) };
      break;
    case "open_url_chars":
      patch.limits = { open_url_chars: Math.max(500, Math.min(4e4, v)) };
      break;
    case "crawl_pages":
      patch.limits = { crawl_pages: Math.max(1, Math.min(15, v)) };
      break;
    case "run_js_chars":
      patch.limits = { run_js_chars: Math.max(1e3, Math.min(6e4, v)) };
      break;
    case "file_max_kb":
      patch.limits = { file_max_kb: Math.max(16, Math.min(4096, v)) };
      break;
    case "browser_ops":
      patch.limits = { browser_ops: Math.max(4, Math.min(60, v)) };
      break;
    case "emoji_density":
      patch.premium = { emoji_density: Math.max(0, Math.min(20, v)) };
      break;
    case "autonomous_interval":
      patch.autonomous = { interval_min: Math.max(5, Math.min(1440, v)) };
      break;
    default:
      await sendMessage(env, msg.chat.id, "\u26A0\uFE0F \u0641\u06CC\u0644\u062F \u0646\u0627\u0634\u0646\u0627\u062E\u062A\u0647. /cancel \u0628\u0641\u0631\u0633\u062A.");
      return;
  }
  await saveConfig(env, patch);
  await done(`\u2705 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F: <code>${escHtml(raw.slice(0, 80))}</code>`, viewForField(field));
}
function viewForField(field) {
  if (field.startsWith("open_url") || field.startsWith("crawl") || field.startsWith("run_js") || field.startsWith("file_") || field.startsWith("browser")) return "limits";
  if (field.startsWith("msg") || field.startsWith("tool_budget") || field === "tokens_per_day") return "access";
  if (field.startsWith("emoji")) return "emoji";
  if (field.startsWith("autonomous")) return "schedule";
  if (field === "persona") return "persona";
  return "model";
}
async function reopenView(env, key) {
  switch (key) {
    case "stats":
      return viewStats(env);
    case "users":
      return viewUsers(env, 0);
    case "model":
      return viewModel(env);
    case "persona":
      return viewPersona(env);
    case "tools":
      return viewTools(env);
    case "limits":
      return viewLimits(env);
    case "schedule":
      return viewSchedule(env);
    case "emoji":
      return viewEmoji(env);
    case "skills":
      return viewSkills(env);
    case "access":
      return viewAccess(env);
    case "sys":
      return viewSys(env);
    case "prov":
      return viewProviders(env);
    default:
      return viewHome(env);
  }
}
async function viewSkills(env) {
  const { skillCatalog: skillCatalog2 } = await import("../skills/index.js");
  const list = await skillCatalog2(env);
  const bundled = list.filter((s) => s.source === "bundled");
  const custom = list.filter((s) => s.source === "custom");
  const lines = list.slice(0, 45).map((s) => {
    const tag = s.source === "custom" ? `\u{1F527} v${s.version ?? 1}` : "\u{1F4DA}";
    return `${tag} <code>${escHtml(s.id)}</code> \u2014 ${escHtml(String(s.title).slice(0, 48))}`;
  });
  const text = `\u{1F9E9} <b>\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627</b>

\u{1F4DA} \u06A9\u062A\u0627\u0628\u062E\u0627\u0646\u0647\u0654 \u062F\u0627\u062E\u0644\u06CC: <b>${bundled.length}</b> \u2022 \u{1F527} \u0646\u0635\u0628\u200C\u0634\u062F\u0647: <b>${custom.length}</b>

` + lines.join("\n") + (list.length > 45 ? `
<i>(+${list.length - 45} \u0645\u0648\u0631\u062F \u062F\u06CC\u06AF\u0631)</i>` : "") + `

<b>\u0646\u0635\u0628 \u0627\u0633\u06A9\u06CC\u0644 \u062C\u062F\u06CC\u062F:</b> \u062F\u0631 \u0647\u0645\u06CC\u0646 \u0686\u062A \u0628\u0647 \u0645\u0646 \u0628\u06AF\u0648 \xAB\u0627\u06CC\u0646 \u0627\u0633\u06A9\u06CC\u0644 \u0631\u0627 \u0646\u0635\u0628 \u06A9\u0646\xBB \u0648 \u0641\u0627\u06CC\u0644 SKILL.md \u0631\u0627 \u0628\u0641\u0631\u0633\u062A (\u06CC\u0627 \u0645\u062A\u0646\u0634 \u0631\u0627) \u2014 \u0628\u0627 install_skill \u0646\u0635\u0628 \u0645\u06CC\u200C\u0634\u0648\u062F \u0648 \u0628\u0631\u0627\u06CC \u0647\u0645\u0647\u0654 \u0686\u062A\u200C\u0647\u0627 \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0627\u0633\u062A. \u062D\u0630\u0641 \u0647\u0645 \u0628\u0627 uninstall_skill \u0627\u0646\u062C\u0627\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F.
<i>\u0627\u06CC\u062C\u0646\u062A \u0642\u0628\u0644 \u0627\u0632 \u0647\u0631 \u06A9\u0627\u0631 \u062A\u062E\u0635\u0635\u06CC\u060C \u0627\u0633\u06A9\u06CC\u0644 \u0645\u062A\u0646\u0627\u0638\u0631 \u0631\u0627 \u062E\u0648\u062F\u0634 \u067E\u06CC\u062F\u0627 \u0648 \u0644\u0648\u062F \u0645\u06CC\u200C\u06A9\u0646\u062F.</i>`;
  return {
    text,
    kb: [[await pbtn(env, "\u0628\u0627\u0632\u06AF\u0634\u062A", "panel.back", "a:home", "primary")]]
  };
}
async function handleAdminCallback(env, cb) {
  const snap = await getSnapshot(env);
  if (cb.from.id !== snap.admin_id) {
    await answerCallback(env, cb.id, "\u26D4\uFE0F \u0641\u0642\u0637 \u0627\u062F\u0645\u06CC\u0646");
    return;
  }
  const chatId = cb.message.chat.id;
  const msgId = cb.message.message_id;
  const data = (cb.data || "").slice(2);
  const [view, act, arg] = data.split(":");
  const cfg = await getConfig(env);
  const render = async (v) => {
    if (!v) return;
    try {
      await editMessageText(env, chatId, msgId, v.text, {
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: v.kb }
      });
    } catch {
    }
  };
  const reopen = async (key) => render(await reopenView(env, key));
  if (view === "edit") {
    if (act === "persona") {
      await askInput(env, cb, "persona");
    } else if (act === "autonomous_prompt") {
      await askInput(env, cb, "autonomous_prompt");
    } else if (act === "broadcast") {
      await askInput(env, cb, "broadcast");
    } else {
      await askInput(env, cb, act);
    }
    return;
  }
  switch (view) {
    case "home":
      return reopen("home");
    case "stats":
      return reopen("stats");
    case "tokens": {
      const rangeKey = act || "24h";
      const rep = await renderAdminTokensReport(env, { range: rangeKey, fa: true });
      const kb = [...rep.replyMarkup.inline_keyboard];
      kb.splice(1, 0, [{ text: "\u{1F48E} \u0627\u0631\u0633\u0627\u0644 \u06AF\u0632\u0627\u0631\u0634 \u063A\u0646\u06CC (Rich)", callback_data: `a:tokensrich:${rangeKey}` }]);
      return render({ text: rep.fallbackHtml, kb });
    }
    case "tokensrich": {
      const rangeKey = act || "24h";
      const rep = await renderAdminTokensReport(env, { range: rangeKey, fa: true });
      await sendRichMessage(env, chatId, { html: rep.richHtml, is_rtl: true }, { reply_markup: rep.replyMarkup }).catch(async () => {
        await sendMessage(env, chatId, rep.fallbackHtml, { parse_mode: "HTML", reply_markup: rep.replyMarkup, link_preview_options: { is_disabled: true } });
      });
      await answerCallback(env, cb.id, "\u{1F48E} \u06AF\u0632\u0627\u0631\u0634 \u063A\u0646\u06CC \u0627\u0631\u0633\u0627\u0644 \u0634\u062F");
      return;
    }
    case "utok": {
      const uid = Number(act) || 0;
      const rangeKey = arg || "24h";
      const uRow = await env.DB.prepare("SELECT first_name, last_name, username FROM users WHERE user_id = ?").bind(uid).first().catch(() => null);
      const uName = uRow ? [uRow.first_name, uRow.last_name].filter(Boolean).join(" ").trim() || (uRow.username ? "@" + uRow.username : `User ${uid}`) : `User ${uid}`;
      const rep = await renderUserTokensReport(env, {
        userId: uid,
        userLabel: `مصرف توکن ${uName}`,
        range: rangeKey,
        fa: true,
        cfg,
        cbPrefix: `a:utok:${uid}`,
        backCb: "a:tokens:24h"
      });
      const kb = [...rep.replyMarkup.inline_keyboard];
      kb.splice(1, 0, [{ text: "\u{1F48E} \u0627\u0631\u0633\u0627\u0644 \u06AF\u0632\u0627\u0631\u0634 \u063A\u0646\u06CC (Rich)", callback_data: `a:utokrich:${uid}:${rangeKey}` }]);
      return render({ text: rep.fallbackHtml, kb });
    }
    case "utokrich": {
      const uid = Number(act) || 0;
      const rangeKey = arg || "24h";
      const uRow = await env.DB.prepare("SELECT first_name, last_name, username FROM users WHERE user_id = ?").bind(uid).first().catch(() => null);
      const uName = uRow ? [uRow.first_name, uRow.last_name].filter(Boolean).join(" ").trim() || (uRow.username ? "@" + uRow.username : `User ${uid}`) : `User ${uid}`;
      const rep = await renderUserTokensReport(env, {
        userId: uid,
        userLabel: `مصرف توکن ${uName}`,
        range: rangeKey,
        fa: true,
        cfg,
        cbPrefix: `a:utok:${uid}`,
        backCb: "a:tokens:24h"
      });
      await sendRichMessage(env, chatId, { html: rep.richHtml, is_rtl: true }, { reply_markup: rep.replyMarkup }).catch(async () => {
        await sendMessage(env, chatId, rep.fallbackHtml, { parse_mode: "HTML", reply_markup: rep.replyMarkup, link_preview_options: { is_disabled: true } });
      });
      await answerCallback(env, cb.id, "\u{1F48E} \u06AF\u0632\u0627\u0631\u0634 \u063A\u0646\u06CC \u0627\u0631\u0633\u0627\u0644 \u0634\u062F");
      return;
    }
    case "users":
      return render(await viewUsers(env, act === "p" ? Number(arg) || 0 : 0));
    case "model":
      return reopen("model");
    case "persona":
      if (act === "reset") {
        const { DEFAULT_PERSONA: DEFAULT_PERSONA2 } = await import("../lib/settings.js");
        await saveConfig(env, { persona: { system_prompt: DEFAULT_PERSONA2 } });
        await answerCallback(env, cb.id, "\u267B\uFE0F \u0628\u0627\u0632\u0646\u0634\u0627\u0646\u06CC \u0634\u062F");
        return reopen("persona");
      }
      return reopen("persona");
    case "tools":
      return reopen("tools");
    case "skills":
      return reopen("skills");
    case "limits":
      return reopen("limits");
    case "schedule":
      return reopen("schedule");
    case "emoji":
      if (act === "chat") {
        const { openSetupChat: openSetupChat2 } = await import("../ai/concierge.js");
        return openSetupChat2(env, cb);
      }
      if (act === "test") return emojiTest(env, cb, chatId);
      return reopen("emoji");
    case "access":
      return reopen("access");
    case "logs":
      return render(await viewLogs(env, act === "p" ? Number(arg) || 0 : 0));
    case "sys":
      return sysHandler(env, cb, act, arg, chatId, msgId, render);
    case "bcast":
      if (act === "go") return broadcastGo(env, cb, chatId, msgId);
      if (act === "abort") {
        await setPendingAdmin(env, null);
        await answerCallback(env, cb.id, "\u0644\u063A\u0648 \u0634\u062F");
        return reopen("home");
      }
      return;
    case "ban": {
      await env.DB.prepare("UPDATE users SET status = ? WHERE user_id = ?").bind("banned", Number(act)).run();
      await answerCallback(env, cb.id, "\u26D4\uFE0F \u0645\u0633\u062F\u0648\u062F \u0634\u062F");
      void logEvent(env, { type: "user_banned", actor: cb.from.id, detail: { user: Number(act) } });
      return render(await viewUser(env, Number(act)));
    }
    case "unban": {
      await env.DB.prepare("UPDATE users SET status = ? WHERE user_id = ?").bind("active", Number(act)).run();
      await answerCallback(env, cb.id, "\u2705 \u0631\u0641\u0639 \u0634\u062F");
      void logEvent(env, { type: "user_unbanned", actor: cb.from.id, detail: { user: Number(act) } });
      return render(await viewUser(env, Number(act)));
    }
    case "user":
      return render(await viewUser(env, Number(act)));
    case "tool": {
      const tools = { ...cfg.tools };
      tools[arg] = !(tools[arg] !== false);
      await saveConfig(env, { tools });
      await answerCallback(env, cb.id, "\u0630\u062E\u06CC\u0631\u0647 \u0634\u062F");
      return reopen("tools");
    }
    case "toggle": {
      if (act === "reply_mode") await saveConfig(env, { agent: { reply_mode: cfg.agent.reply_mode === "rich" ? "html" : "rich" } });
      if (act === "stream") await saveConfig(env, { agent: { stream: !cfg.agent.stream } });
      if (act === "autonomous") await saveConfig(env, { autonomous: { enabled: !cfg.autonomous.enabled } });
      if (act === "access_mode") await saveConfig(env, { access_mode: cfg.access_mode === "everyone" ? "admin_only" : "everyone" });
      if (act === "maintenance") await saveConfig(env, { maintenance: !cfg.maintenance });
      await answerCallback(env, cb.id, "\u2705");
      return reopen(viewForToggle(act));
    }
    case "cycle":
      if (act === "group_mode") {
        const next = cfg.group_mode === "mentions" ? "always" : cfg.group_mode === "always" ? "off" : "mentions";
        await saveConfig(env, { group_mode: next });
        await answerCallback(env, cb.id, "\u2705");
        return reopen("access");
      }
      return;
    case "effect": {
      const list = (await env.DB.prepare("SELECT effect_id FROM effects_lib LIMIT 20").all()).results || [];
      const ids = [null, ...list.map((x) => String(x.effect_id))];
      const current = act === "welcome" ? cfg.effects.welcome : cfg.effects.done;
      const idx = ids.findIndex((x) => x === current);
      const nextVal = ids[(idx + 1) % ids.length];
      await saveConfig(env, { effects: { [act]: nextVal } });
      await answerCallback(env, cb.id, "\u2705");
      return reopen("emoji");
    }
    case "tasks":
      if (act === "cleanup") {
        await env.DB.prepare("DELETE FROM tasks WHERE status IN ('done','failed','cancelled')").run();
        await answerCallback(env, cb.id, "\u{1F9F9} \u067E\u0627\u06A9 \u0634\u062F");
        return reopen("schedule");
      }
      return;
    case "prov":
      return provHandler(env, cb, act, arg, chatId, msgId, render);
    case "pmdl": {
      const cached = PROV_MODELS_CACHE[act];
      const idx = Number(arg);
      if (!cached || !Array.isArray(cached.models) || !(idx >= 0) || idx >= cached.models.length) {
        await answerCallback(env, cb.id, "⚠️ لیست مدل‌ها منقضی شد — دوباره «مدل‌ها» را بزن", true);
        return;
      }
      const modelId = cached.models[idx];
      const cfgP = await getConfig(env);
      const pvP = providerListOf(cfgP);
      const p = pvP.list.find((x) => x.id === act);
      if (!p) {
        await answerCallback(env, cb.id, "پرووایدر پیدا نشد", true);
        return;
      }
      p.model = modelId;
      await saveConfig(env, { providers: { list: pvP.list, activeId: p.id } });
      void logEvent(env, { type: "provider_switched", actor: cb.from.id, detail: { provider: p.name || p.id, model: modelId } });
      await answerCallback(env, cb.id, `✅ ${modelId} فعال شد${PROV_CAPS_CACHE[provCapsKey(p.baseUrl, modelId)]?.vision ? " (👁 vision)" : ""}`);
      return render(await viewProviders(env));
    }
    default:
      return;
  }
}
function viewForToggle(act) {
  if (act === "reply_mode" || act === "stream") return "model";
  if (act === "autonomous") return "schedule";
  if (act === "access_mode" || act === "maintenance" || act === "group_mode") return "access";
  return "home";
}
async function sysHandler(env, cb, act, arg, chatId, msgId, render) {
  const snap = await getSnapshot(env);
  switch (act) {
    case "rehook": {
      const row = await env.DB.prepare("SELECT value FROM settings WHERE key='webhook_url'").first();
      let url = null;
      try {
        url = row ? JSON.parse(row.value) : null;
      } catch {
        url = row?.value ?? null;
      }
      if (!url) {
        await askInput(env, cb, "webhook_url");
        return;
      }
      try {
        await setWebhook(env, url);
        await answerCallback(env, cb.id, "\u{1FA9D} \u0647\u0648\u06A9 \u0633\u062A \u0634\u062F");
      } catch (e) {
        await answerCallback(env, cb.id, `\u062E\u0637\u0627: ${String(e instanceof Error ? e.message : e).slice(0, 80)}`, true);
      }
      return render(await viewSys(env));
    }
    case "cmds": {
      try {
        await setMyCommands(env, telegramMenuCommands("fa"));
        await answerCallback(env, cb.id, "\u2318 \u062F\u0633\u062A\u0648\u0631\u0647\u0627 \u0633\u062A \u0634\u062F\u0646\u062F");
      } catch (e) {
        await answerCallback(env, cb.id, `\u062E\u0637\u0627: ${String(e instanceof Error ? e.message : e).slice(0, 80)}`, true);
      }
      return;
    }
    case "doctor": {
      await answerCallback(env, cb.id, "\u{1FA7A} \u062F\u0631 \u062D\u0627\u0644 \u0628\u0631\u0631\u0633\u06CC \u0633\u0644\u0627\u0645\u062A\u2026");
      const cfg = await getConfig(env);
      const diag = await runDoctorDiagnostics(env, cfg, { skipNetwork: false });
      const rep = renderDoctorReport(diag, true);
      await sendRichMessage(env, chatId, { html: rep.richHtml, is_rtl: true }).catch(async () => {
        await sendMessage(env, chatId, rep.fallbackHtml, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      });
      return;
    }
    case "rich": {
      const lib = await premiumMap(env);
      const md = premiumize(
        '# \u067E\u06CC\u0627\u0645 \u063A\u0646\u06CC \u2014 \u062A\u0633\u062A\n\n\u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645 \u0628\u0627 **Bot API 10.1+** \u0627\u0631\u0633\u0627\u0644 \u0634\u062F\u0647 \u0627\u0633\u062A.\n\n| \u0642\u0627\u0628\u0644\u06CC\u062A | \u0648\u0636\u0639\u06CC\u062A |\n|---|---|\n| \u062C\u062F\u0648\u0644 | \u2705 |\n| \u06A9\u062F | \u2705 |\n| \u0631\u06CC\u0627\u0636\u06CC | \u2705 |\n\n```js\nconsole.log("hello from the agent");\n```\n\n\u0641\u0631\u0645\u0648\u0644: $E = mc^2$\n\n> \u0627\u06CC\u0646 \u06CC\u06A9 \u0646\u0642\u0644\u200C\u0642\u0648\u0644 \u0627\u0633\u062A.\n\n||\u0627\u0633\u067E\u0648\u06CC\u0644\u0631 \u0647\u0645 \u062F\u0627\u0631\u06CC\u0645||',
        "rich",
        lib,
        4
      );
      await sendRichMessage(env, chatId, { markdown: md, is_rtl: true }, {}).catch(async (e) => {
        await sendMessage(env, chatId, `\u26A0\uFE0F \u062E\u0637\u0627 \u062F\u0631 \u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0627\u0645 \u063A\u0646\u06CC: <code>${escHtml(String(e instanceof Error ? e.message : e)).slice(0, 200)}</code>`, { parse_mode: "HTML" });
      });
      await answerCallback(env, cb.id, "\u{1F48E} \u0627\u0631\u0633\u0627\u0644 \u0634\u062F");
      return;
    }
    case "stream": {
      const dId = Date.now() % 2147483647 || 1;
      const think = await resolveSlot(env, "status.thinking");
      const thinkRich = think.customEmojiId ? [{ type: "custom_emoji", custom_emoji_id: think.customEmojiId, alternative_text: think.alt }, " \u062F\u0631 \u062D\u0627\u0644 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646\u2026 (\u062A\u0633\u062A \u0627\u0633\u062A\u0631\u06CC\u0645)"] : `${think.alt} \u062F\u0631 \u062D\u0627\u0644 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646\u2026 (\u062A\u0633\u062A \u0627\u0633\u062A\u0631\u06CC\u0645)`;
      await sendRichDraft(env, chatId, dId, { statusRich: thinkRich }, { can_stop: true });
      await sleep(1600);
      await sendRichDraft(env, chatId, dId, { markdown: "\u0627\u06CC\u0646 \u0645\u062A\u0646 \u0628\u0647\u200C\u0635\u0648\u0631\u062A **\u0632\u0646\u062F\u0647** \u0627\u0633\u062A\u0631\u06CC\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F\u2026", is_rtl: true }, { can_stop: true });
      await sleep(1600);
      await sendRichDraft(env, chatId, dId, { markdown: "\u0627\u06CC\u0646 \u0645\u062A\u0646 \u0628\u0647\u200C\u0635\u0648\u0631\u062A **\u0632\u0646\u062F\u0647** \u0627\u0633\u062A\u0631\u06CC\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F\u2026 \u0648 \u0647\u0645\u06CC\u0646\u200C\u062C\u0627 \u062A\u0645\u0627\u0645 \u0645\u06CC\u200C\u0634\u0648\u062F. \u2728", is_rtl: true }, { can_stop: true });
      await sleep(1200);
      await sendRichMessage(env, chatId, { markdown: "\u2705 \u062A\u0633\u062A \u0627\u0633\u062A\u0631\u06CC\u0645 \u0631\u0633\u0645\u06CC (`sendMessageDraft` / `sendRichMessageDraft`) \u0628\u0627 \u0645\u0648\u0641\u0642\u06CC\u062A \u0627\u0646\u062C\u0627\u0645 \u0634\u062F \u2014 \u062F\u06A9\u0645\u0647\u0654 \u062A\u0648\u0642\u0641 \u0647\u0645 \u06A9\u0627\u0631 \u0645\u06CC\u200C\u06A9\u0646\u062F.", is_rtl: true }, {});
      await answerCallback(env, cb.id, "\u26A1 \u062A\u0633\u062A \u0634\u062F");
      return;
    }
    case "eph": {
      try {
        await ephemeral(env, chatId, "\u{1F47B} \u0627\u06CC\u0646 \u06CC\u06A9 \u067E\u06CC\u0627\u0645 \u0645\u0648\u0642\u062A \u0627\u0633\u062A \u2014 \u0641\u0642\u0637 \u062A\u0648 \u0645\u06CC\u200C\u0628\u06CC\u0646\u06CC \u0648 \u0628\u0639\u062F \u0627\u0632 \u0645\u062F\u062A\u06CC \u0645\u062D\u0648 \u0645\u06CC\u200C\u0634\u0648\u062F. (Ephemeral Messages \u2014 Bot API 10.2+)", snap.admin_id, cb.id);
        await answerCallback(env, cb.id, "\u{1F47B} \u0627\u0631\u0633\u0627\u0644 \u0634\u062F");
      } catch (e) {
        await answerCallback(env, cb.id, `\u062E\u0637\u0627: ${String(e instanceof Error ? e.message : e).slice(0, 80)}`, true);
      }
      return;
    }
    case "export": {
      const cfg2 = await getConfig(env);
      const counts = {
        users: await count(env, "SELECT COUNT(*) c FROM users WHERE status='active'"),
        messages: await count(env, "SELECT COUNT(*) c FROM messages"),
        tasks: await count(env, "SELECT COUNT(*) c FROM tasks")
      };
      const payload = JSON.stringify({ config: cfg2, counts, exported_at: (/* @__PURE__ */ new Date()).toISOString() }, null, 2);
      await sendDocument(env, chatId, {
        name: `jinx-settings-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`,
        data: new TextEncoder().encode(payload),
        mime: "application/json"
      }, "\u{1F4E4} \u062E\u0631\u0648\u062C\u06CC \u062A\u0646\u0638\u06CC\u0645\u0627\u062A");
      await answerCallback(env, cb.id, "\u{1F4E4} \u0627\u0631\u0633\u0627\u0644 \u0634\u062F");
      return;
    }
    case "cache": {
      bustCache();
      bustEmojiCache();
      await answerCallback(env, cb.id, "\u267B\uFE0F \u06A9\u0634 \u067E\u0627\u06A9 \u0634\u062F");
      return;
    }
    case "resetadmin":
      if (arg === "yes") {
        await setAdminId(env, null);
        await setPendingAdmin(env, null);
        await logEvent(env, { type: "admin_reset", actor: cb.from.id });
        await answerCallback(env, cb.id, "\u{1F451} \u0627\u062F\u0645\u06CC\u0646 \u0631\u06CC\u0633\u062A \u0634\u062F \u2014 \u0627\u0648\u0644\u06CC\u0646 /admin \u0628\u0639\u062F\u06CC \u0627\u062F\u0645\u06CC\u0646 \u062C\u062F\u06CC\u062F \u0627\u0633\u062A");
        return;
      }
      try {
        await editMessageText(env, chatId, msgId, "\u{1F451} <b>\u0631\u06CC\u0633\u062A \u0627\u062F\u0645\u06CC\u0646\u061F</b> \u0628\u0639\u062F \u0627\u0632 \u0627\u06CC\u0646\u060C \u0627\u0648\u0644\u06CC\u0646 \u06A9\u0633\u06CC \u06A9\u0647 /admin \u0628\u0641\u0631\u0633\u062A\u062F \u0627\u062F\u0645\u06CC\u0646 \u0645\u06CC\u200C\u0634\u0648\u062F. \u0645\u0637\u0645\u0626\u0646\u06CC\u061F", {
          reply_markup: { inline_keyboard: [[{ text: "\u0628\u0644\u0647\u060C \u0631\u06CC\u0633\u062A \u06A9\u0646", callback_data: "a:sys:resetadmin:yes", style: "danger" }, { text: "\u0646\u0647", callback_data: "a:sys", style: "primary" }]] }
        });
      } catch {
      }
      await answerCallback(env, cb.id);
      return;
    default:
      return render(await viewSys(env));
  }
  void arg;
}
async function broadcastGo(env, cb, chatId, msgId) {
  const snap = await getSnapshot(env);
  const pending = snap.pending_admin;
  if (!pending || pending.field !== "broadcast" || !pending.content) {
    await answerCallback(env, cb.id, "\u0645\u0646\u0642\u0636\u06CC \u0634\u062F \u2014 \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u06A9\u0646");
    return;
  }
  const content = pending.content;
  await setPendingAdmin(env, null);
  await answerCallback(env, cb.id, "\u{1F680} \u062F\u0631 \u062D\u0627\u0644 \u0627\u0631\u0633\u0627\u0644\u2026");
  const r = await env.DB.prepare("SELECT user_id FROM users WHERE status='active' AND is_bot=0").all();
  const targets = (r.results || []).map((x) => x.user_id);
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < targets.length; i++) {
    const uid2 = targets[i];
    try {
      await sendMessage(env, uid2, content, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      sent++;
    } catch {
      try {
        await sendMessage(env, uid2, content, {});
        sent++;
      } catch {
        failed++;
      }
    }
    if (i % 25 !== 24) await sleep(55);
  }
  await logEvent(env, { type: "broadcast", actor: cb.from.id, detail: { sent, failed, total: targets.length } });
  try {
    await editMessageText(env, chatId, msgId, `\u{1F4E2} <b>\u0628\u0631\u0627\u062F\u06A9\u0633\u062A \u0627\u0646\u062C\u0627\u0645 \u0634\u062F</b>

\u2022 \u0627\u0631\u0633\u0627\u0644\u200C\u0634\u062F\u0647: <b>${sent}</b>
\u2022 \u0646\u0627\u0645\u0648\u0641\u0642: <b>${failed}</b>`, { parse_mode: "HTML" });
  } catch {
  }
}
async function emojiTest(env, cb, chatId) {
  const lib = await premiumMap(env);
  const list = await listEmoji(env);
  if (!lib.size) {
    await answerCallback(env, cb.id, "\u0647\u0646\u0648\u0632 \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645\u06CC \u06CC\u0627\u062F \u0646\u06AF\u0631\u0641\u062A\u0647\u200C\u0627\u0645 \u2014 \u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0631\u0627 \u0628\u0627\u0632 \u06A9\u0646 \u06CC\u0627 \u0628\u0631\u0627\u06CC\u0645 \u0628\u0641\u0631\u0633\u062A!", true);
    return;
  }
  const alts = [...lib.keys()].slice(0, 20);
  const line = alts.map((a) => a).join(" ");
  const think = await resolveSlot(env, "status.thinking");
  const thinkLead = think.customEmojiId ? `![${think.alt}](tg://emoji?id=${think.customEmojiId})` : think.alt;
  const md = premiumize(
    `# \u0646\u0645\u0627\u06CC\u0634 \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645

\u0627\u06CC\u0646 \u062E\u0637 \u0628\u0627 \u0646\u0633\u062E\u0647\u200C\u0647\u0627\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647 \u0627\u0631\u0633\u0627\u0644 \u0634\u062F\u0647 \u0627\u0633\u062A:

${line}

\u0646\u0634\u0627\u0646\u06AF\u0631 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646 \u0647\u0645\u200C\u0627\u06A9\u0646\u0648\u0646: ${thinkLead} \u200C

> \u0627\u06AF\u0631 \u0628\u0627\u0644\u0627 \u0627\u06CC\u0645\u0648\u062C\u06CC\u200C\u0647\u0627\u06CC \u0648\u06CC\u0698\u0647 \u0645\u06CC\u200C\u0628\u06CC\u0646\u06CC\u060C \u06CC\u0639\u0646\u06CC \u0635\u0627\u062D\u0628\u0650 \u0628\u0627\u062A \u067E\u0631\u0645\u06CC\u0648\u0645 \u062F\u0627\u0631\u062F \u0648 \u0631\u0628\u0627\u062A \u0628\u0647\u200C\u062F\u0631\u0633\u062A\u06CC \u0627\u0632 \`custom_emoji\` \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0645\u06CC\u200C\u06A9\u0646\u062F.`,
    "rich",
    new Map(alts.map((a) => [a, lib.get(a)])),
    20
  );
  const demoBtns = [];
  let row = [];
  for (const a of alts.slice(0, 4)) {
    row.push({ text: "\u062F\u06A9\u0645\u0647", icon_custom_emoji_id: lib.get(a), callback_data: "a:emoji", style: "primary" });
    if (row.length === 2) {
      demoBtns.push(row);
      row = [];
    }
  }
  if (row.length) demoBtns.push(row);
  await sendRichMessage(env, chatId, { markdown: md, is_rtl: true }, { reply_markup: { inline_keyboard: demoBtns } });
  await answerCallback(env, cb.id, `\u{1F9EA} ${list.length} \u0627\u06CC\u0645\u0648\u062C\u06CC \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647`);
}
var TOOL_GROUPS = [
  ["web_search", "\u{1F50D} \u062C\u0633\u062A\u062C\u0648\u06CC \u0648\u0628"],
  ["open_url", "\u{1F310} \u0628\u0627\u0632\u06A9\u0631\u062F\u0646 \u0633\u0627\u06CC\u062A"],
  ["http_request", "\u{1F517} \u062F\u0631\u062E\u0648\u0627\u0633\u062A API"],
  ["crawl", "\u{1F577} \u062E\u0632\u06CC\u062F\u0646 \u0633\u0627\u06CC\u062A"],
  ["browser", "\u{1F4F8} \u0645\u0631\u0648\u0631\u06AF\u0631 \u0648\u0627\u0642\u0639\u06CC"],
  ["run_js", "\u26A1 \u0627\u062C\u0631\u0627\u06CC \u06A9\u062F"],
  ["files", "\u{1F4E6} \u0641\u0627\u06CC\u0644\u200C\u0633\u0627\u0632\u06CC"],
  ["memory", "\u{1F9E0} \u062D\u0627\u0641\u0638\u0647"],
  ["data", "\u{1F5C4} \u062F\u0627\u062F\u0647\u200C\u0647\u0627"],
  ["schedule", "\u23F0 \u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC"],
  ["telegram", "\u2709\uFE0F \u067E\u06CC\u0627\u0645\u200C\u0631\u0633\u0627\u0646\u06CC"],
  ["agents", "\u{1F916} \u0632\u06CC\u0631\u0627\u06CC\u062C\u0646\u062A\u200C\u0647\u0627"]
];
var FIELD_META = {
  model: { title: "\u0646\u0627\u0645 \u0645\u062F\u0644 (OpenAI-compatible)", example: "gpt-4o-mini / deepseek-chat / llama-3.1 / \u2026" },
  temperature: { title: "\u062F\u0645\u0627\u06CC \u0645\u062F\u0644 (\u0639\u062F\u062F \u06F0 \u062A\u0627 \u06F2\u060C \u06CC\u0627 \xABauto\xBB)", example: "0.7 \u06CC\u0627 auto" },
  max_tokens: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u062A\u0648\u06A9\u0646 \u067E\u0627\u0633\u062E (\u06CC\u0627 \xABauto\xBB)", example: "4096 \u06CC\u0627 auto" },
  max_iterations: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u062A\u06A9\u0631\u0627\u0631 \u0627\u0628\u0632\u0627\u0631 \u062F\u0631 \u0647\u0631 \u067E\u0627\u0633\u062E (\u06F2 \u062A\u0627 \u06F8\u06F0)", example: "36" },
  context_messages: { title: "\u062A\u0639\u062F\u0627\u062F \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0632\u0645\u06CC\u0646\u0647 (\u06F5 \u062A\u0627 \u06F1\u06F0\u06F0)", example: "30" },
  msgs_per_hour: { title: "\u0633\u0647\u0645\u06CC\u0647 \u067E\u06CC\u0627\u0645 \u062F\u0631 \u0633\u0627\u0639\u062A \u0628\u0631\u0627\u06CC \u06A9\u0627\u0631\u0628\u0631\u0627\u0646 (\u06F0 = \u0646\u0627\u0645\u062D\u062F\u0648\u062F)", example: "20" },
  tool_budget: { title: "\u0628\u0648\u062F\u062C\u0647 \u0627\u0628\u0632\u0627\u0631 \u062F\u0631 \u0631\u0648\u0632 \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631\u0628\u0631 (\u06F0 = \u0646\u0627\u0645\u062D\u062F\u0648\u062F)", example: "200" },
  tokens_per_day: { title: "\u0633\u0642\u0641 \u062A\u0648\u06A9\u0646 \u06F2\u06F4 \u0633\u0627\u0639\u062A\u0647 \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631\u0628\u0631 (\u06F0 = \u0646\u0627\u0645\u062D\u062F\u0648\u062F)", example: "250000" },
  open_url_chars: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631 \u0645\u062A\u0646 \u0633\u0627\u06CC\u062A", example: "12000" },
  crawl_pages: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u0635\u0641\u062D\u0627\u062A \u062E\u0632\u06CC\u062F\u0646", example: "12" },
  run_js_chars: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u06A9\u0627\u0631\u0627\u06A9\u062A\u0631 \u06A9\u062F", example: "16000" },
  file_max_kb: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u062D\u062C\u0645 \u0641\u0627\u06CC\u0644 (KB)", example: "512" },
  browser_ops: { title: "\u062D\u062F\u0627\u06A9\u062B\u0631 \u0639\u0645\u0644\u06CC\u0627\u062A \u0645\u0631\u0648\u0631\u06AF\u0631 \u062F\u0631 \u0647\u0631 \u0627\u062C\u0631\u0627", example: "20" },
  emoji_density: { title: "\u0686\u06AF\u0627\u0644\u06CC \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u062F\u0631 \u0647\u0631 \u067E\u06CC\u0627\u0645 (\u06F0 \u062A\u0627 \u06F2\u06F0)", example: "3" },
  autonomous_interval: { title: "\u0641\u0627\u0635\u0644\u0647\u0654 \u062D\u0627\u0644\u062A \u062E\u0648\u062F\u0645\u062E\u062A\u0627\u0631 (\u062F\u0642\u06CC\u0642\u0647\u060C \u062D\u062F\u0627\u0642\u0644 \u06F5)", example: "30" },
  webhook_url: { title: "\u0622\u062F\u0631\u0633 \u06A9\u0627\u0645\u0644 \u0647\u0648\u06A9", example: "https://jinx-ai.<subdomain>.workers.dev/webhook" },
  broadcast: { title: "\u0645\u062A\u0646 \u0628\u0631\u0627\u062F\u06A9\u0633\u062A (HTML \u0645\u062C\u0627\u0632 \u0627\u0633\u062A)", example: "\u0633\u0644\u0627\u0645 \u0628\u0647 \u0647\u0645\u0647! <b>\u062E\u0628\u0631 \u062C\u062F\u06CC\u062F\u2026</b>" }
};
var num = (s) => {
  const v = Number(s.trim().replace(/[,_٫]/g, "."));
  return Number.isFinite(v) ? v : null;
};

export {
  claimOrOpen,
  handleAdminCallback,
  handleAdminInput
};

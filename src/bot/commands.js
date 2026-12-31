import { pauseProject } from "../lib/project-runs.js";
import { currentThread, isPrivate } from "../lib/studio.js";
import { studioCommand } from "./studio.js";
// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/commands.js

import { handleRemind, handleTaskCallback, showTasks } from "./tasks.js";
import { activeProviderOf, chat, jinxAliasOf } from "../ai/client.js";
import { renderCommandsMarkdown } from "../core/command-registry.js";
import { renderDoctorReport, runDoctorDiagnostics } from "../core/doctor.js";
import { addPinnedNote, exportChatHistory, listPinnedNotes, removePinnedNote, undoLastTurn } from "../core/export.js";
import { getUserPrefs, renderModePicker, resolveUserLang, updateUserPrefs } from "../core/prefs.js";
import {
  checkBackgroundTokenBudget,
  createMission,
  createWatcher,
  deleteWatcher,
  flushDigestForUser,
  getAutonomyPrefs,
  getAutonomousOverview,
  listMissions,
  listWatchers,
  parseHHMM,
  resolveHeartbeatToken,
  saveAutonomyPrefs,
  toggleWatcher,
  updateMissionStatus
} from "../lib/autonomous.js";
import { compactStoredChatHistory } from "../lib/compact.js";
import { premiumize } from "../lib/format.js";
import { deleteDocument, listDocuments, searchKnowledge } from "../lib/knowledge.js";
import { logEvent } from "../lib/log.js";
import { detectModelContext } from "../lib/model-context.js";
import { asciiDigits } from "../lib/schedule.js";
import { getConfig, getSnapshot, setPendingAdmin } from "../lib/settings.js";
import { premiumMap, slotBtn } from "../lib/slots.js";
import { answerCallback, deleteMessage, editMessageText, sendDocument, sendMessage, sendRichMessage } from "../lib/tg.js";
import { barOf, fmtExact, fmtTok, queryUserTokenStats, recordCompactionEvent, renderAdminTokensReport, renderUserTokensReport } from "../lib/tokens.js";
import { escHtml, now } from "../lib/util.js";
import { JinxSec } from "../security/jinx-sec.js";

async function pbtn(env, label, slot, data, style, fallbackAlt) {
  return slotBtn(env, label, slot, data, style, fallbackAlt);
}
async function rows(env, ...btns) {
  const out = [];
  let row = [];
  for (const b of btns) {
    if (!b) {
      if (row.length) out.push(row);
      row = [];
      continue;
    }
    row.push(b);
    if (row.length >= 2) {
      out.push(row);
      row = [];
    }
  }
  if (row.length) out.push(row);
  void env;
  return out;
}
async function handleCommand(env, msg, text, admin) {
  { const _secCmd = await JinxSec.handleCommand(env, msg, text, admin); if (_secCmd) return _secCmd; }
  const from = msg.from;
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const userPrefs = await getUserPrefs(env, from.id).catch(() => null);
  const lang = resolveUserLang(userPrefs, from.language_code, cfg.lang.default);
  const fa = lang.startsWith("fa");
  const [raw, ...rest] = text.slice(1).split(/\s+/);
  const cmd = (raw || "").split("@")[0].toLowerCase();
  const args = rest.join(" ");
  if (await studioCommand(env,msg,cmd,args,fa)) return;
  const thread = isPrivate(msg.chat,from) ? await currentThread(env,from.id) : null;
  const scope = thread?.scope ?? msg.chat.id;
  switch (cmd) {
    case "start": {
      const lib = await premiumMap(env);
      const name = from.first_name || "friend";
      const body = fa ? `# \u0633\u0644\u0627\u0645 ${name}! \u{1F44B}

\u0645\u0646 **${process.env.JINX_BRAND_NAME || "Jinx Harness"}** \u0647\u0633\u062A\u0645 \u2014 \u0627\u06CC\u062C\u0646\u062A \u062A\u0645\u0627\u0645\u200C\u0639\u06CC\u0627\u0631 \u06F2\u06F4/\u06F7.

- \u{1F9E9} \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631 \u062A\u062E\u0635\u0635\u06CC\u060C \u0627\u0633\u06A9\u06CC\u0644 \u062D\u0631\u0641\u0647\u200C\u0627\u06CC\u200C\u0627\u0634 \u0631\u0627 \u0644\u0648\u062F \u0645\u06CC\u200C\u06A9\u0646\u0645 \u0648 \u0637\u0628\u0642 \u0622\u0646 \u067E\u06CC\u0634 \u0645\u06CC\u200C\u0631\u0648\u0645
- \u{1F3D7} \u067E\u0631\u0648\u0698\u0647\u0654 \u06A9\u062F \u0648\u0627\u0642\u0639\u06CC: \u0645\u06CC\u200C\u0646\u0648\u06CC\u0633\u0645\u060C \u0627\u062C\u0631\u0627 \u0645\u06CC\u200C\u06AF\u06CC\u0631\u0645\u060C \u062A\u0633\u062A \u0645\u06CC\u200C\u06A9\u0646\u0645\u060C \u062A\u0627 \u0633\u0628\u0632 \u0634\u062F\u0646 \u062A\u06A9\u0631\u0627\u0631 \u0645\u06CC\u200C\u06A9\u0646\u0645
- \u{1F50D} \u0648\u0628 \u0631\u0627 \u062C\u0633\u062A\u062C\u0648 \u0648 \u0645\u06CC\u200C\u062E\u0648\u0627\u0646\u0645 \u0648 \u0633\u0627\u06CC\u062A\u200C\u0647\u0627 \u0631\u0627 \u0645\u06CC\u200C\u062E\u0632\u0645
- \u26A1 \u06A9\u062F \u0627\u062C\u0631\u0627 \u0645\u06CC\u200C\u06A9\u0646\u0645\u060C \u0641\u0627\u06CC\u0644 \u0645\u06CC\u200C\u0633\u0627\u0632\u0645 \u0648 \u0628\u0631\u0627\u06CC\u062A \u0622\u067E\u0644\u0648\u062F \u0645\u06CC\u200C\u06A9\u0646\u0645
- \u{1F9E0} \u0686\u06CC\u0632\u0647\u0627\u06CC\u06CC \u0631\u0627 \u062F\u0631\u0628\u0627\u0631\u0647\u0654 \u062A\u0648 \u0628\u0647\u200C\u062E\u0627\u0637\u0631 \u0645\u06CC\u200C\u0633\u067E\u0627\u0631\u0645
- \u23F0 \u06CC\u0627\u062F\u0622\u0648\u0631 \u0648 \u06A9\u0627\u0631\u0647\u0627\u06CC \u062E\u0648\u062F\u06A9\u0627\u0631 \u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC \u0645\u06CC\u200C\u06A9\u0646\u0645
- \u{1FA84} \u0647\u0631 \u062C\u0627 \u0645\u0646\u0634\u0646 \u06A9\u0646\u0645\u060C \u062C\u0648\u0627\u0628 \u0645\u06CC\u200C\u062F\u0647\u0645 (\u062D\u0627\u0644\u062A \u0645\u0647\u0645\u0627\u0646)

\u0647\u0631 \u0686\u0647 \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u06CC \u0628\u0646\u0648\u06CC\u0633 \u2014 \u06CC\u0627 \u0627\u0632 /menu \u0634\u0631\u0648\u0639 \u06A9\u0646.` : `# Hi ${name}! \u{1F44B}

I'm **${process.env.JINX_BRAND_NAME || "Jinx Harness"}** \u2014 a full-time 24/7 agent.

- \u{1F9E9} every specialized task starts by loading its professional skill playbook
- \u{1F3D7} real code projects: write \u2192 run \u2192 test \u2192 iterate until green
- \u{1F50D} I search & read the web, crawl sites
- \u26A1 run code, create files and upload them to you
- \u{1F9E0} remember things about you
- \u23F0 schedule reminders and autonomous jobs
- \u{1FA84} answer wherever you mention me (guest mode)

Just write anything \u2014 or start from /menu.`;
      const intro = fa ? "**✦ /work** برای تحقیق، اسناد و کارها · **⌘ /coder** برای پروژه، ویرایش و تست\n/chats · /spaces · /effort" :
        "**✦ /work** for research, documents and tasks · **⌘ /coder** for projects, editing and tests\n/chats · /spaces · /effort";
      const md = premiumize(intro + "\n\n" + body, "rich", lib, 3);
      const keyboard = msg.chat.type === "private" ? { reply_markup: await mainKeyboard(env, fa) } : {};
      await sendRichMessage(env, msg.chat.id, { markdown: md, is_rtl: fa }, {
        ...keyboard,
        message_effect_id: cfg.effects.welcome || void 0
      }).catch(async () => {
        await sendMessage(env, msg.chat.id, premiumize(intro + "\n\n" + body, "html", lib, 3), { parse_mode: "HTML", ...keyboard });
      });
      if (args) {
        void logEvent(env, { type: "start_payload", actor: from.id, detail: { payload: args.slice(0, 100) } });
      }
      return;
    }
    case "menu":
    case "settings":
      await openUserMenu(env, msg.chat.id, from, fa);
      return;
    case "skills": {
      await handleSkillsCommand(env, msg.chat.id, args, admin, fa);
      return;
    }
    case "remind":
      return handleRemind(env, msg, text.slice(1 + raw.length), cfg, admin, fa);
    case "tasks":
      return showTasks(env, msg, admin, fa);
    case "watch":
    case "watchers": {
      const subParts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (subParts[0] || "list").toLowerCase();
      if (sub === "add" || sub === "new") {
        const kind = (subParts[1] || "").toLowerCase();
        if (!["url", "rss", "json", "uptime", "webhook"].includes(kind)) {
          await say(env, msg.chat.id, fa
            ? "👁 <b>ساخت دیده‌بان ۲۴/۷ بدون مصرف توکن</b>\n\n• <code>/watch add url https://example.com</code>\n• <code>/watch add rss https://site.com/feed.xml</code>\n• <code>/watch add uptime https://mysite.ir</code>\n• <code>/watch add json https://api.site.com/price bitcoin.usd &lt; 60000</code>\n• <code>/watch add webhook نام-وب‌هوک</code>\n\nیا به زبان طبیعی همینجا به ربات بگو چه چیزی را پایش کند!"
            : "👁 <b>Create Zero-Token 24/7 Watcher</b>\n\n• <code>/watch add url https://example.com</code>\n• <code>/watch add rss https://site.com/feed.xml</code>\n• <code>/watch add uptime https://mysite.com</code>\n• <code>/watch add json https://api.site.com/price bitcoin.usd &lt; 60000</code>\n• <code>/watch add webhook my-hook-name</code>");
          return;
        }
        const isWh = kind === "webhook";
        if (isWh && msg.chat.type !== "private") {
          return say(env, msg.chat.id, fa ? "برای محافظت از کلید وب‌هوک، این دستور را در پیوی بات بفرست." : "Create the webhook in a private chat to keep its secret private.");
        }
        const targetUrl = isWh ? "" : (subParts[2] || "");
        const conditionExpr = isWh ? "" : subParts.slice(3).join(" ");
        const name = isWh ? (subParts.slice(2).join(" ") || "Inbound Webhook") : (targetUrl.replace(/^https?:\/\//i, "").slice(0, 48) || kind);
        const created = await createWatcher(env, {
          userId: from.id,
          chatId: msg.chat.id,
          name,
          kind,
          targetUrl,
          conditionExpr,
          intervalMin: kind === "uptime" ? 3 : 5
        });
        if (!created.ok) {
          await say(env, msg.chat.id, `❌ ${escHtml(created.error)}`);
          return;
        }
        const w = created.watcher;
        if (isWh) {
          const pubBase = String(env.PORTABLE_PUBLIC_URL || env.PORTABLE_WEBHOOK_URL || "").replace(/\/webhook\/?$/i, "").replace(/\/+$/, "");
          const fullUrl = pubBase ? `${pubBase}${w.webhook_path}` : w.webhook_path;
          await sendMessage(env, msg.chat.id, fa
            ? `🔗 <b>وب‌هوک ورودی ساخته شد</b> (<code>${escHtml(w.id)}</code>)\n\n• آدرس POST:\n<code>${escHtml(fullUrl)}</code>\n• کلید احراز هویت (Header <code>X-Webhook-Token</code> یا HMAC <code>X-Hub-Signature-256</code>):\n<code>${escHtml(w.webhook_secret)}</code>\n\n⚠️ این کلید فقط همین یک بار نمایش داده می‌شود.`
            : `🔗 <b>Inbound Webhook Created</b> (<code>${escHtml(w.id)}</code>)\n\n• POST URL:\n<code>${escHtml(fullUrl)}</code>\n• Secret (<code>X-Webhook-Token</code> or HMAC <code>X-Hub-Signature-256</code>):\n<code>${escHtml(w.webhook_secret)}</code>\n\n⚠️ Save this secret now — it won't be shown again.`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        } else {
          await sendMessage(env, msg.chat.id, fa
            ? `👁 <b>دیده‌بان ۲۴/۷ فعال شد</b> (<code>${escHtml(w.id)}</code>)\n• نوع: <code>${escHtml(w.kind)}</code> • بازه: <b>${Math.round(w.interval_sec / 60)} دقیقه</b>\n• هدف: <code>${escHtml(w.target_url)}</code>${w.condition_expr ? `\n• شرط: <code>${escHtml(w.condition_expr)}</code>` : ""}\n\n⚡ مصرف توکن در حالت بدون تغییر: <b>۰ توکن</b>`
            : `👁 <b>24/7 Watcher Active</b> (<code>${escHtml(w.id)}</code>)\n• Kind: <code>${escHtml(w.kind)}</code> • Every <b>${Math.round(w.interval_sec / 60)}m</b>\n• Target: <code>${escHtml(w.target_url)}</code>${w.condition_expr ? `\n• Condition: <code>${escHtml(w.condition_expr)}</code>` : ""}\n\n⚡ Zero LLM tokens spent when unchanged.`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        }
        return;
      }
      if ((sub === "pause" || sub === "resume") && subParts[1]) {
        const res = await toggleWatcher(env, subParts[1], sub === "resume", { userId: from.id, chatId: msg.chat.id, isAdmin: admin, reason: sub === "pause" ? "Paused via /watch" : null });
        await say(env, msg.chat.id, res.ok ? (sub === "resume" ? (fa ? `▶️ دیده‌بان <code>${escHtml(res.id)}</code> فعال شد.` : `▶️ Watcher <code>${escHtml(res.id)}</code> resumed.`) : (fa ? `⏸ دیده‌بان <code>${escHtml(res.id)}</code> متوقف شد.` : `⏸ Watcher <code>${escHtml(res.id)}</code> paused.`)) : (fa ? "❌ دیده‌بان پیدا نشد." : "❌ Watcher not found."));
        return;
      }
      if ((sub === "del" || sub === "delete" || sub === "rm") && subParts[1]) {
        const res = await deleteWatcher(env, subParts[1], { userId: from.id, chatId: msg.chat.id, isAdmin: admin });
        await say(env, msg.chat.id, res.ok ? (fa ? `🗑 دیده‌بان <code>${escHtml(res.id)}</code> حذف شد.` : `🗑 Watcher <code>${escHtml(res.id)}</code> deleted.`) : (fa ? "❌ دیده‌بان پیدا نشد." : "❌ Watcher not found."));
        return;
      }
      const list = await listWatchers(env, { userId: from.id, chatId: msg.chat.id, isAdmin: admin });
      if (!list.length) {
        await say(env, msg.chat.id, fa
          ? "👁 هنوز دیده‌بان ۲۴/۷ نداری.\n\nمی‌تونی با زبان طبیعی بگی (مثلاً: «هر وقت قیمت بیت‌کوین زیر ۶۰ هزار رفت خبرم کن») یا دستور بزنی:\n<code>/watch add uptime https://example.com</code>"
          : "👁 No 24/7 watchers yet.\n\nJust ask in plain language or run:\n<code>/watch add uptime https://example.com</code>");
        return;
      }
      const lines = list.slice(0, 12).map((w) => {
        const st = w.enabled ? "🟢" : "⏸";
        const err = w.consecutive_errors ? ` ⚠️(${w.consecutive_errors})` : "";
        return `${st} <code>${escHtml(w.id)}</code> [<b>${escHtml(w.kind)}</b>] ${escHtml(w.name)}${err}\n   ${w.kind === "webhook" ? `POST /hooks/${escHtml(w.id)}` : escHtml(w.target_url.slice(0, 60))} • 🔔 ${w.trigger_count}`;
      });
      const kbRows = list.slice(0, 6).map((w) => [
        { text: w.enabled ? `⏸ ${w.id}` : `▶️ ${w.id}`, callback_data: `u:w:${w.enabled ? "pause" : "resume"}:${w.id}` },
        { text: `🗑 ${w.id}`, callback_data: `u:w:del:${w.id}` }
      ]);
      await sendMessage(env, msg.chat.id, (fa ? "👁 <b>دیده‌بان‌های ۲۴/۷ بدون مصرف توکن</b>\n\n" : "👁 <b>Zero-Token 24/7 Watchers</b>\n\n") + lines.join("\n\n"), {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: kbRows },
        link_preview_options: { is_disabled: true }
      });
      return;
    }
    case "mission":
    case "missions": {
      const subParts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (subParts[0] || "list").toLowerCase();
      if ((sub === "add" || sub === "new") && subParts.length > 1) {
        const goal = subParts.slice(1).join(" ");
        const created = await createMission(env, {
          userId: from.id,
          chatId: msg.chat.id,
          title: goal.slice(0, 60),
          goal,
          schedule: { interval_min: 60 },
          timezone: env.TIMEZONE || "Asia/Tehran"
        });
        if (!created.ok) {
          await say(env, msg.chat.id, `❌ ${escHtml(created.error)}`);
          return;
        }
        await sendMessage(env, msg.chat.id, fa
          ? `🎯 <b>ماموریت ۲۴/۷ ساخته شد</b> (<code>${escHtml(created.mission.id)}</code>)\n• هدف: ${escHtml(created.mission.goal)}\n• حافظهٔ پیوسته بین هر بیدارشدن فعال است و در صورت نبود تغییر مهم سکوت (<code>[[SILENT]]</code>) می‌کند.`
          : `🎯 <b>Long-Horizon Mission Created</b> (<code>${escHtml(created.mission.id)}</code>)\n• Goal: ${escHtml(created.mission.goal)}\n• Persistent memory enabled across wake-ups; stays silent when nothing important changed.`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        return;
      }
      if ((sub === "pause" || sub === "resume" || sub === "done" || sub === "stop") && subParts[1]) {
        const targetStatus = sub === "pause" ? "paused" : sub === "resume" ? "active" : "completed";
        const res = await updateMissionStatus(env, subParts[1], targetStatus, { userId: from.id, chatId: msg.chat.id, isAdmin: admin });
        await say(env, msg.chat.id, res.ok ? (fa ? `✅ وضعیت ماموریت <code>${escHtml(res.id)}</code> به <b>${targetStatus}</b> تغییر کرد.` : `✅ Mission <code>${escHtml(res.id)}</code> → <b>${targetStatus}</b>.`) : (fa ? "❌ ماموریت پیدا نشد." : "❌ Mission not found."));
        return;
      }
      const list = await listMissions(env, { userId: from.id, chatId: msg.chat.id, isAdmin: admin });
      if (!list.length) {
        await say(env, msg.chat.id, fa
          ? "🎯 ماموریت ۲۴/۷ فعالی نداری.\nمثال:\n<code>/mission add هر روز صبح خبرهای جدید AI را بررسی کن و فقط موارد مهم را گزارش بده</code>"
          : "🎯 No active long-horizon missions.\nExample:\n<code>/mission add Track major Node.js security advisories daily and report only critical ones</code>");
        return;
      }
      const lines = list.slice(0, 12).map((m) => `${m.status === "active" ? "🟢" : "⏸"} <code>${escHtml(m.id)}</code> <b>${escHtml(m.title)}</b>\n   امروز: ${m.runs_today}/${m.max_runs_per_day} • <code>/mission pause ${escHtml(m.id)}</code>`);
      await sendMessage(env, msg.chat.id, (fa ? "🎯 <b>ماموریت‌های خودکار بلندمدت</b>\n\n" : "🎯 <b>Long-Horizon Missions</b>\n\n") + lines.join("\n\n"), { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "quiet":
    case "dnd": {
      const a = asciiDigits(args.trim());
      const prefs = await getAutonomyPrefs(env, from.id, msg.chat.id);
      if (a.toLowerCase() === "off" || a.toLowerCase() === "disable") {
        await saveAutonomyPrefs(env, from.id, msg.chat.id, { quiet_start: "", quiet_end: "" });
        await say(env, msg.chat.id, fa ? "🔔 ساعات سکوت غیرفعال شد." : "🔔 Quiet hours disabled.");
        return;
      }
      const rangeM = /^(\d{1,2}:\d{2})\s*[-–to]+\s*(\d{1,2}:\d{2})$/i.exec(a);
      if (rangeM && parseHHMM(rangeM[1]) !== null && parseHHMM(rangeM[2]) !== null) {
        await saveAutonomyPrefs(env, from.id, msg.chat.id, { quiet_start: rangeM[1], quiet_end: rangeM[2] });
        await say(env, msg.chat.id, fa
          ? `🌙 ساعات سکوت روی <b>${rangeM[1]} تا ${rangeM[2]}</b> (${escHtml(prefs.timezone)}) تنظیم شد.\nهشدارهای عادی به خلاصهٔ صبحگاهی (/digest) منتقل می‌شوند و فقط هشدارهای فوری (مثل قطعی سرور) بلافاصله ارسال می‌شوند.`
          : `🌙 Quiet hours set to <b>${rangeM[1]}–${rangeM[2]}</b> (${escHtml(prefs.timezone)}). Non-urgent alerts defer to /digest; urgent alerts still break through.`);
        return;
      }
      const capM = /^cap\s+(\d+)$/i.exec(a);
      if (capM) {
        const cap = Math.max(5000, Number(capM[1]));
        await saveAutonomyPrefs(env, from.id, msg.chat.id, { daily_bg_token_cap: cap });
        await say(env, msg.chat.id, fa ? `🛡 سقف توکن پس‌زمینه روزانه روی <b>${fmtExact(cap)}</b> تنظیم شد.` : `🛡 Daily background token cap set to <b>${fmtExact(cap)}</b>.`);
        return;
      }
      const budget = await checkBackgroundTokenBudget(env, from.id);
      const qLabel = prefs.quiet_start && prefs.quiet_end ? `${prefs.quiet_start} – ${prefs.quiet_end}` : (fa ? "خاموش" : "off");
      await sendMessage(env, msg.chat.id, fa
        ? `🌙 <b>تنظیمات سکوت و بودجهٔ ۲۴/۷</b>\n\n• ساعات سکوت: <b>${escHtml(qLabel)}</b> (${escHtml(prefs.timezone)})\n• زمان خلاصهٔ روزانه: <b>${escHtml(prefs.digest_time)}</b>\n• بودجهٔ توکن پس‌زمینه ۲۴ساعته: <code>${fmtExact(budget.used)} / ${fmtExact(budget.cap)}</code>\n\nتنظیم: <code>/quiet 23:00-07:30</code> • خاموش: <code>/quiet off</code> • سقف: <code>/quiet cap 200000</code>`
        : `🌙 <b>Quiet Hours & 24/7 Budget</b>\n\n• Quiet window: <b>${escHtml(qLabel)}</b> (${escHtml(prefs.timezone)})\n• Daily digest: <b>${escHtml(prefs.digest_time)}</b>\n• 24h background token cap: <code>${fmtExact(budget.used)} / ${fmtExact(budget.cap)}</code>\n\nSet: <code>/quiet 23:00-07:30</code> • Off: <code>/quiet off</code> • Cap: <code>/quiet cap 200000</code>`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "digest": {
      const subParts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (subParts[0] || "status").toLowerCase();
      if (sub === "now" || sub === "flush") {
        const r = await flushDigestForUser(env, from.id, msg.chat.id, { force: true });
        if (r.busy) {
          await say(env, msg.chat.id, fa ? "ارسال خلاصه در جریان است." : "Digest delivery is in progress.");
        } else if (!r.flushed) {
          await say(env, msg.chat.id, fa ? "📭 هیچ موردی در صف خلاصهٔ روزانه نیست." : "📭 Digest queue is empty.");
        }
        return;
      }
      if (sub === "time" && subParts[1] && parseHHMM(subParts[1]) !== null) {
        await saveAutonomyPrefs(env, from.id, msg.chat.id, { digest_time: subParts[1], digest_enabled: true });
        await say(env, msg.chat.id, fa ? `🌅 زمان ارسال خلاصهٔ روزانه روی <b>${escHtml(subParts[1])}</b> تنظیم شد.` : `🌅 Daily digest time set to <b>${escHtml(subParts[1])}</b>.`);
        return;
      }
      const prefs = await getAutonomyPrefs(env, from.id, msg.chat.id);
      const pending = await env.DB.prepare("SELECT COUNT(*) AS c FROM digest_queue WHERE user_id = ? AND chat_id = ? AND flushed_at IS NULL").bind(from.id, msg.chat.id).first().catch(() => ({ c: 0 }));
      await sendMessage(env, msg.chat.id, fa
        ? `🌅 <b>خلاصهٔ هوشمند روزانه</b>\n\n• زمان ارسال: <b>${escHtml(prefs.digest_time)}</b> (${escHtml(prefs.timezone)})\n• موارد در صف: <b>${Number(pending?.c) || 0}</b>\n\n• ارسال همین الان: <code>/digest now</code>\n• تغییر ساعت: <code>/digest time 08:30</code>`
        : `🌅 <b>Daily Briefing Digest</b>\n\n• Delivery time: <b>${escHtml(prefs.digest_time)}</b> (${escHtml(prefs.timezone)})\n• Queued items: <b>${Number(pending?.c) || 0}</b>\n\n• Send now: <code>/digest now</code>\n• Change time: <code>/digest time 08:30</code>`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "heartbeat":
    case "cron": {
      if (!admin) {
        await say(env, msg.chat.id, fa ? "⛔️ دستور /heartbeat مخصوص ادمین است." : "⛔️ /heartbeat is restricted to the admin.");
        return;
      }
      if (msg.chat.type !== "private" || msg.chat.id !== from.id) {
        await say(env, msg.chat.id, fa
          ? "برای دیدن تنظیمات کرون، دستور /heartbeat را در گفت‌وگوی خصوصی با ربات بفرست."
          : "Open a private chat with the bot and send /heartbeat to view cron settings.");
        return;
      }
      const ov = await getAutonomousOverview(env);
      const host = globalThis.__JINX_PORTABLE__?.stats?.();
      const hbToken = resolveHeartbeatToken(env);
      const basePath = globalThis.__JINX_PORTABLE__?.basePath || "";
      const pubBase = String(env.PORTABLE_PUBLIC_URL || env.PORTABLE_WEBHOOK_URL || "https://your-domain.com" + basePath).replace(/\/webhook\/?$/i, "").replace(/\/+$/, "");
      const cronCmd = `* * * * * curl -fsS -H "X-Heartbeat-Token: ${hbToken}" "${pubBase}/internal/heartbeat" >/dev/null 2>&1`;
      const lastHb = host?.lastHeartbeatAt ? `${Math.max(0, Math.round((Date.now() - host.lastHeartbeatAt) / 1000))}s ago` : (fa ? "هنوز دریافت نشده" : "none yet");
      await sendMessage(env, msg.chat.id, fa
        ? `💓 <b>موتور ۲۴/۷ و تپش هاست اشتراکی (cPanel)</b>\n\n• دیده‌بان‌های فعال: <b>${ov.watchersActive}/${ov.watchersTotal}</b>\n• ماموریت‌های فعال: <b>${ov.missionsActive}</b>\n• صف خلاصهٔ روزانه: <b>${ov.digestPending}</b>\n• تپش‌های دریافتی: <b>${host?.heartbeatCount ?? 0}</b> (آخرین: ${escHtml(lastHb)})\n\n🛠 <b>دستور یک‌خطی cPanel Cron Job (هر ۱ دقیقه):</b>\n<pre>${escHtml(cronCmd)}</pre>\n<i>این دستور حتی اگر Passenger روی هاست اشتراکی به خواب برود، موتور ۲۴/۷ را زنده و دقیق نگه می‌دارد.</i>`
        : `💓 <b>24/7 Autonomous Engine & Shared-Hosting Heartbeat</b>\n\n• Active watchers: <b>${ov.watchersActive}/${ov.watchersTotal}</b>\n• Active missions: <b>${ov.missionsActive}</b>\n• Digest queue: <b>${ov.digestPending}</b>\n• Heartbeats received: <b>${host?.heartbeatCount ?? 0}</b> (last: ${escHtml(lastHb)})\n\n🛠 <b>1-Line cPanel Cron Job (every minute):</b>\n<pre>${escHtml(cronCmd)}</pre>\n<i>Keeps the 24/7 autonomous engine alive even when shared-hosting Passenger sleeps.</i>`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "tokens":
    case "usage":
    case "context": {
      const argToken = args.trim().toLowerCase();
      if (admin && (argToken === "all" || argToken === "global" || argToken === "users")) {
        const rep = await renderAdminTokensReport(env, { range: "24h", fa });
        await sendRichMessage(env, msg.chat.id, { html: rep.richHtml, is_rtl: fa }, { reply_markup: rep.replyMarkup }).catch(async () => {
          await sendMessage(env, msg.chat.id, rep.fallbackHtml, { parse_mode: "HTML", reply_markup: rep.replyMarkup, link_preview_options: { is_disabled: true } });
        });
        return;
      }
      let targetUserId = from.id;
      let targetChatId = msg.chat.id;
      let targetLabel = "";
      if (admin && /^\d+$/.test(argToken)) {
        targetUserId = Number(argToken);
        targetChatId = null;
        const uRow = await env.DB.prepare("SELECT first_name, last_name, username FROM users WHERE user_id = ?").bind(targetUserId).first().catch(() => null);
        const nm = uRow ? [uRow.first_name, uRow.last_name].filter(Boolean).join(" ").trim() || (uRow.username ? "@" + uRow.username : `User ${targetUserId}`) : `User ${targetUserId}`;
        targetLabel = fa ? `گزارش توکن ${nm}` : `Token Report: ${nm}`;
      }
      const modelSpec = await detectModelContext(env, cfg, { provider: activeProviderOf(cfg) }).catch(() => null);
      const rep = await renderUserTokensReport(env, {
        userId: targetUserId,
        chatId: targetChatId,
        userLabel: targetLabel || void 0,
        range: "24h",
        fa,
        cfg,
        modelSpec,
        includeCompactBtn: targetUserId === from.id,
        cbPrefix: targetUserId === from.id ? "u:tok" : `a:utok:${targetUserId}`
      });
      await sendRichMessage(env, msg.chat.id, { html: rep.richHtml, is_rtl: fa }, { reply_markup: rep.replyMarkup }).catch(async () => {
        await sendMessage(env, msg.chat.id, rep.fallbackHtml, { parse_mode: "HTML", reply_markup: rep.replyMarkup, link_preview_options: { is_disabled: true } });
      });
      return;
    }
    case "compact": {
      const modelSpec = await detectModelContext(env, cfg, { provider: activeProviderOf(cfg) }).catch(() => ({ contextTokens: 32768, source: "fallback" }));
      const res = await compactStoredChatHistory(env, scope, modelSpec, {
        lang,
        summarizer: async (promptMsgs) => {
          const out = await chat(env, { messages: promptMsgs, stream: false, temperature: 0.15, max_tokens: 900 });
          return (out.message?.content || "").trim();
        }
      });
      if (!res.compacted) {
        await say(env, msg.chat.id, fa
          ? `🟢 تاریخچهٔ این چت خیلی سبک است (${res.messageCount} پیام • ~${fmtTok(res.tokensBefore)} توکن از ${fmtTok(res.contextLimit)}) و نیازی به فشرده‌سازی ندارد.`
          : `🟢 This chat history is already compact (${res.messageCount} messages • ~${fmtTok(res.tokensBefore)} / ${fmtTok(res.contextLimit)} tokens).`
        );
        return;
      }
      void recordCompactionEvent(env, {
        chatId: msg.chat.id,
        userId: from.id,
        model: modelSpec.model || cfg.agent.model || env.JINX_MODEL || "",
        stage: 2,
        strategy: res.strategy,
        tokensBefore: res.tokensBefore,
        tokensAfter: res.tokensAfter,
        contextLimit: res.contextLimit,
        fillPctBefore: res.contextLimit > 0 ? Number(((res.tokensBefore / res.contextLimit) * 100).toFixed(1)) : 0,
        messagesCompacted: res.messagesCompacted
      });
      const richBody = fa
        ? `<h3>🗜 فشرده‌سازی هوشمند کانتکس انجام شد</h3><table bordered striped compact><tr><th>پیام‌های فشرده‌شده</th><td><b>${res.messagesCompacted}</b> پیام (با حفظ <b>${res.keptRecent}</b> پیام اخیر)</td></tr><tr><th>مصرف کانتکس</th><td><code>${fmtExact(res.tokensBefore)}</code> ← <b>${fmtExact(res.tokensAfter)}</b> توکن</td></tr><tr><th>صرفه‌جویی</th><td><mark>-${res.savedPct}%</mark> (${fmtTok(res.savedTokens)} توکن آزاد شد)</td></tr><tr><th>روش</th><td><code>${escHtml(res.strategy)}</code></td></tr></table>`
        : `<h3>🗜 Smart Context Compaction Complete</h3><table bordered striped compact><tr><th>Messages Compacted</th><td><b>${res.messagesCompacted}</b> messages (kept last <b>${res.keptRecent}</b> verbatim)</td></tr><tr><th>Context Footprint</th><td><code>${fmtExact(res.tokensBefore)}</code> → <b>${fmtExact(res.tokensAfter)}</b> tokens</td></tr><tr><th>Saved</th><td><mark>-${res.savedPct}%</mark> (${fmtTok(res.savedTokens)} tokens freed)</td></tr><tr><th>Strategy</th><td><code>${escHtml(res.strategy)}</code></td></tr></table>`;
      const plainBody = fa
        ? `🗜 <b>فشرده‌سازی هوشمند کانتکس انجام شد</b>\n\n• پیام‌های فشرده‌شده: <b>${res.messagesCompacted}</b> (حفظ ${res.keptRecent} پیام اخیر)\n• کانتکس: <code>${fmtExact(res.tokensBefore)}</code> ← <b>${fmtExact(res.tokensAfter)}</b> توکن\n• صرفه‌جویی: <b>-${res.savedPct}%</b> (${fmtTok(res.savedTokens)} توکن)\n• روش: <code>${escHtml(res.strategy)}</code>`
        : `🗜 <b>Smart Context Compaction Complete</b>\n\n• Compacted: <b>${res.messagesCompacted}</b> messages (kept ${res.keptRecent})\n• Context: <code>${fmtExact(res.tokensBefore)}</code> → <b>${fmtExact(res.tokensAfter)}</b> tokens\n• Saved: <b>-${res.savedPct}%</b> (${fmtTok(res.savedTokens)} tokens)\n• Strategy: <code>${escHtml(res.strategy)}</code>`;
      await sendRichMessage(env, msg.chat.id, { html: richBody, is_rtl: fa }).catch(async () => {
        await sendMessage(env, msg.chat.id, plainBody, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      });
      return;
    }
    case "mode":
    case "style":
    case "lang": {
      const prefs = await getUserPrefs(env, from.id);
      const picker = renderModePicker(prefs, fa);
      await sendMessage(env, msg.chat.id, picker.text, {
        parse_mode: "HTML",
        reply_markup: picker.reply_markup,
        link_preview_options: { is_disabled: true }
      });
      return;
    }
    case "export": {
      const fmtArg = args.trim().toLowerCase();
      if (!fmtArg) {
        const kb = {
          inline_keyboard: [[
            { text: "📝 Markdown (.md)", callback_data: "u:export:md" },
            { text: "🌐 HTML (.html)", callback_data: "u:export:html" },
            { text: "📦 JSON (.json)", callback_data: "u:export:json" }
          ]]
        };
        await sendMessage(env, msg.chat.id, fa
          ? "📤 <b>خروجی تاریخچهٔ گفتگو</b>\n\nفرمت دلخواهت را انتخاب کن (یا مستقیم <code>/export md</code> / <code>/export html</code> / <code>/export json</code> بزن):"
          : "📤 <b>Export Chat History</b>\n\nChoose a format (or run <code>/export md</code> / <code>/export html</code> / <code>/export json</code>):", {
          parse_mode: "HTML",
          reply_markup: kb
        });
        return;
      }
      const res = await exportChatHistory(env, scope, {
        format: fmtArg,
        chatTitle: msg.chat.title || from.first_name || ""
      });
      if (!res.ok) {
        await say(env, msg.chat.id, fa ? "📭 تاریخچه‌ای برای خروجی گرفتن وجود ندارد." : "📭 No messages to export yet.");
        return;
      }
      const caption = fa
        ? `📤 خروجی ${res.count} پیام (${res.format.toUpperCase()})`
        : `📤 Exported ${res.count} messages (${res.format.toUpperCase()})`;
      await sendDocument(env, msg.chat.id, { name: res.filename, data: new TextEncoder().encode(res.content), mime: res.mime }, caption);
      void logEvent(env, { type: "chat_exported", actor: from.id, detail: { chat: msg.chat.id, format: res.format, count: res.count } });
      return;
    }
    case "undo":
    case "back": {
      const res = await undoLastTurn(env, scope);
      if (!res.ok) {
        await say(env, msg.chat.id, fa ? "📭 پیامی در تاریخچه برای برگشت وجود ندارد." : "📭 Nothing to undo in this chat.");
        return;
      }
      void logEvent(env, { type: "turn_undone", actor: from.id, detail: { chat: msg.chat.id, removed: res.removed } });
      const prev = res.preview ? `\n<i>«${escHtml(res.preview)}${res.preview.length >= 90 ? "…" : ""}»</i>` : "";
      await sendMessage(env, msg.chat.id, fa
        ? `↩️ آخرین نوبت گفتگو (${res.removed} پیام) از حافظهٔ کوتاه‌مدت حذف شد.${prev}`
        : `↩️ Rewound the last turn (${res.removed} message(s) removed from short-term history).${prev}`, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true }
      });
      return;
    }
    case "pin": {
      const replied = msg.reply_to_message?.text || msg.reply_to_message?.caption || "";
      const noteText = args.trim() || replied.trim();
      if (!noteText) {
        await say(env, msg.chat.id, fa
          ? "📌 برای سنجاق کردن، روی هر پیامی ریپلای کن و <code>/pin</code> بزن، یا بنویس:\n<code>/pin همیشه خروجی‌ها را به زبان فارسی و خلاصه بنویس</code>"
          : "📌 Reply to any message with <code>/pin</code>, or write:\n<code>/pin Always answer with TypeScript examples</code>");
        return;
      }
      const res = await addPinnedNote(env, scope, from.id, noteText);
      if (!res.ok) {
        await say(env, msg.chat.id, fa ? "⚠️ ذخیرهٔ نکته ناموفق بود." : "⚠️ Could not save pinned note.");
        return;
      }
      await sendMessage(env, msg.chat.id, fa
        ? `📌 <b>نکته سنجاق شد</b> (<code>#${res.id}</code>)\nاین نکته حتی بعد از فشرده‌سازی کانتکس هم حفظ می‌شود.\n\n<i>${escHtml(res.content.slice(0, 220))}</i>`
        : `📌 <b>Pinned note saved</b> (<code>#${res.id}</code>)\nThis note stays preserved even after context compaction.\n\n<i>${escHtml(res.content.slice(0, 220))}</i>`, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true }
      });
      return;
    }
    case "pins": {
      const pins = await listPinnedNotes(env, scope, 12);
      if (!pins.length) {
        await say(env, msg.chat.id, fa
          ? "📌 هنوز نکته‌ای سنجاق نکرده‌ای. با <code>/pin متن نکته</code> یا ریپلای روی پیام مهم اضافه‌اش کن."
          : "📌 No pinned notes yet. Add one with <code>/pin your note</code> or reply to a message with /pin.");
        return;
      }
      const lines = pins.map((p, idx) => `${idx + 1}. <code>#${p.id}</code> — ${escHtml(String(p.content || "").slice(0, 140))}`);
      const kbRows = pins.slice(0, 8).map((p) => [{
        text: `${fa ? "🗑 حذف" : "🗑 Unpin"} #${p.id}`,
        callback_data: `u:unpin:${p.id}`
      }]);
      await sendMessage(env, msg.chat.id, (fa ? "📌 <b>نکته‌های سنجاق‌شده این چت:</b>\n\n" : "📌 <b>Pinned notes in this chat:</b>\n\n") + lines.join("\n"), {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: kbRows },
        link_preview_options: { is_disabled: true }
      });
      return;
    }
    case "doctor":
    case "health": {
      if (!admin) {
        await say(env, msg.chat.id, fa ? "⛔️ دستور /doctor مخصوص ادمین است." : "⛔️ /doctor is restricted to the admin.");
        return;
      }
      const diag = await runDoctorDiagnostics(env, cfg, { skipNetwork: false });
      const rep = renderDoctorReport(diag, fa);
      await sendRichMessage(env, msg.chat.id, { html: rep.richHtml, is_rtl: fa }).catch(async () => {
        await sendMessage(env, msg.chat.id, rep.fallbackHtml, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      });
      return;
    }
    case "status": {
      const r1 = await env.DB.prepare("SELECT COUNT(*) c FROM messages WHERE chat_id = ?").bind(scope).first();
      const r2 = await env.DB.prepare("SELECT COUNT(*) c FROM memories WHERE chat_id = ?").bind(scope).first();
      const r3 = await env.DB.prepare("SELECT COUNT(*) c FROM tasks WHERE chat_id = ? AND status IN ('pending','running')").bind(msg.chat.id).first();
      const tok24 = await queryUserTokenStats(env, { userId: from.id, chatId: msg.chat.id, range: "24h" }).catch(() => null);
      const modelSpec = await detectModelContext(env, cfg, { provider: activeProviderOf(cfg), skipFetch: true }).catch(() => ({ contextTokens: 32768 }));
      const ctxLimit = Number(tok24?.latestCtx?.context_limit) || modelSpec.contextTokens || 32768;
      const ctxUsed = Math.max(Number(tok24?.latestCtx?.context_tokens) || 0, tok24?.storedHistoryTokens || 0);
      const ctxRatio = ctxLimit > 0 ? Math.min(1, ctxUsed / ctxLimit) : 0;
      const ctxPct = Number((ctxRatio * 100).toFixed(1));
      let lines = fa ? `\u{1F4CA} <b>\u0648\u0636\u0639\u06CC\u062A \u0627\u06CC\u0646 \u0686\u062A</b>

\u2022 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627: <b>${r1?.c ?? 0}</b>
\u2022 \u062D\u0627\u0641\u0638\u0647\u200C\u0647\u0627\u06CC \u0628\u0644\u0646\u062F\u0645\u062F\u062A: <b>${r2?.c ?? 0}</b>
\u2022 \u062A\u0633\u06A9 \u0641\u0639\u0627\u0644: <b>${r3?.c ?? 0}</b>
\u2022 \u06A9\u0627\u0646\u062A\u06A9\u0633 \u0645\u062F\u0644: <code>[${barOf(ctxRatio, 10)}] ${ctxPct}%</code> (${fmtTok(ctxUsed)} / ${fmtTok(ctxLimit)})
\u2022 \u062A\u0648\u06A9\u0646 \u06F2\u06F4 \u0633\u0627\u0639\u062A \u0627\u062E\u06CC\u0631: <b>${fmtTok(tok24?.totals?.total || 0)}</b> (/tokens)` : `\u{1F4CA} <b>This chat</b>

\u2022 Messages: <b>${r1?.c ?? 0}</b>
\u2022 Memories: <b>${r2?.c ?? 0}</b>
\u2022 Active tasks: <b>${r3?.c ?? 0}</b>
\u2022 Context window: <code>[${barOf(ctxRatio, 10)}] ${ctxPct}%</code> (${fmtTok(ctxUsed)} / ${fmtTok(ctxLimit)})
\u2022 24h tokens: <b>${fmtTok(tok24?.totals?.total || 0)}</b> (/tokens)`;
      const host = globalThis.__JINX_PORTABLE__?.stats?.();
      if (admin && host) {
        const up = host.uptimeSec > 86400 ? `${Math.floor(host.uptimeSec / 86400)}d ${Math.floor(host.uptimeSec % 86400 / 3600)}h` : `${Math.floor(host.uptimeSec / 3600)}h ${Math.floor(host.uptimeSec % 3600 / 60)}m`;
        lines += fa ? `

\u{1F5A5} <b>\u0633\u0631\u0648\u0631 (\u0647\u0627\u0633\u062A \u0634\u062E\u0635\u06CC)</b>

\u2022 \u0646\u0633\u062E\u0647: <code>${escHtml(host.version)}</code> (${host.mode === "webhook" ? "webhook" : "long-polling"})
\u2022 \u0622\u067E\u062A\u0627\u06CC\u0645: <b>${up}</b> \u2022 RAM: <b>${host.rssMB}MB</b>
\u2022 \u062F\u06CC\u062A\u0627\u0628\u06CC\u0633: <b>${(host.dbBytes / 1048576).toFixed(1)}MB</b> (${escHtml(host.engine)})` : `

\u{1F5A5} <b>Host (self-hosted)</b>

\u2022 Version: <code>${escHtml(host.version)}</code> (${host.mode})
\u2022 Uptime: <b>${up}</b> \u2022 RAM: <b>${host.rssMB}MB</b>
\u2022 Database: <b>${(host.dbBytes / 1048576).toFixed(1)}MB</b> (${escHtml(host.engine)})`;
      }
      await sendMessage(env, msg.chat.id, lines, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "memory": {
      const r = await env.DB.prepare(
        "SELECT kind, content FROM memories WHERE chat_id = ? ORDER BY ts DESC LIMIT 6"
      ).bind(scope).all();
      const mems = r.results || [];
      const kb = {
        inline_keyboard: [
          [
            await pbtn(env, fa ? "\u0641\u0631\u0627\u0645\u0648\u0634\u06CC \u0647\u0645\u0647" : "Forget all", "x.memwipe", "u:memclear:yes" + (thread ? ":" + thread.id : ""), "danger", "\u{1F5D1}"),
            { text: fa ? "\u0628\u0633\u062A\u0646" : "Close", callback_data: "u:memclear:no" }
          ]
        ]
      };
      const body = mems.length ? (fa ? "\u{1F9E0} <b>\u0686\u06CC\u0632\u0647\u0627\u06CC\u06CC \u06A9\u0647 \u062F\u0631\u0628\u0627\u0631\u0647\u0654 \u0627\u06CC\u0646 \u0686\u062A \u0628\u0647\u200C\u062E\u0627\u0637\u0631 \u062F\u0627\u0631\u0645:</b>\n\n" : "\u{1F9E0} <b>What I remember about this chat:</b>\n\n") + mems.map((m) => `\u2022 <i>[${m.kind}]</i> ${m.content.slice(0, 150)}`).join("\n") : fa ? "\u{1F9E0} \u0647\u0646\u0648\u0632 \u0686\u06CC\u0632\u06CC \u0628\u0647\u200C\u062E\u0627\u0637\u0631 \u0646\u062F\u0627\u0631\u0645. \u0647\u0631 \u0686\u06CC\u0632 \u0645\u0647\u0645\u06CC \u0631\u0627 \u0628\u06AF\u0648 \u062A\u0627 \u06CC\u0627\u062F\u0645 \u0628\u0645\u0627\u0646\u062F." : "\u{1F9E0} Nothing stored yet. Tell me anything worth remembering.";
      await sendMessage(env, msg.chat.id, body, { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } });
      return;
    }
    case "kb":
    case "docs":
    case "archive": {
      const subParts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (subParts[0] || "").toLowerCase();
      if ((sub === "del" || sub === "delete" || sub === "rm") && subParts[1]) {
        const res = await deleteDocument(env, { chatId: scope, userId: from.id, docId: subParts[1], filename: subParts.slice(1).join(" ") });
        await sendMessage(
          env,
          msg.chat.id,
          res.ok
            ? (fa ? `🗑 سند <b>${escHtml(res.filename)}</b> (<code>${escHtml(res.deleted)}</code>) و ${res.chunksRemoved} بخش ایندکس‌شدهٔ آن حذف شد.` : `🗑 Deleted <b>${escHtml(res.filename)}</b> (<code>${escHtml(res.deleted)}</code>) and ${res.chunksRemoved} indexed chunks.`)
            : `❌ ${escHtml(res.error || "Not found")}`,
          { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
        );
        return;
      }
      if (sub === "search" || sub === "find" || (sub && sub !== "list")) {
        const q = (sub === "search" || sub === "find") ? subParts.slice(1).join(" ").trim() : args.trim();
        if (!q) {
          await sendMessage(env, msg.chat.id, fa ? "🔍 مثال: <code>/kb search شرط فسخ قرارداد</code>" : "🔍 Usage: <code>/kb search cancellation clause</code>", { parse_mode: "HTML" });
          return;
        }
        const res = await searchKnowledge(env, { chatId: scope, userId: from.id, query: q, limit: 5, expandNeighbors: false });
        if (!res.hits || !res.hits.length) {
          await sendMessage(env, msg.chat.id, fa ? `🔍 هیچ بخشی برای «${escHtml(q)}» در آرشیو اسناد پیدا نشد.` : `🔍 No matching passages found for "${escHtml(q)}".`, { parse_mode: "HTML" });
          return;
        }
        const lines = res.hits.map((h, idx) =>
          `<b>${idx + 1}. 📄 ${escHtml(h.citation)}</b> <i>(${escHtml(h.signals.join("+"))})</i>\n<blockquote>${escHtml(h.text.slice(0, 320))}${h.text.length > 320 ? "…" : ""}</blockquote>`
        );
        const header = fa
          ? `📚 <b>نتایج جست‌وجوی هیبریدی مغز دوم</b> (${res.hits.length} مورد • ۰ توکن LLM • موتور <code>${escHtml(res.engine)}</code>)\n\n`
          : `📚 <b>Second-Brain Hybrid Search</b> (${res.hits.length} hits • 0 LLM tokens • <code>${escHtml(res.engine)}</code>)\n\n`;
        await sendMessage(env, msg.chat.id, header + lines.join("\n\n"), { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        return;
      }
      const docs = await listDocuments(env, { chatId: scope, userId: from.id, limit: 20 });
      if (!docs.length) {
        await sendMessage(
          env,
          msg.chat.id,
          fa
            ? "📚 <b>مغز دوم (آرشیو هوشمند اسناد)</b>\n\nهنوز سندی ایندکس نشده است. هر فایل <b>PDF، Word (DOCX)، Excel (XLSX)، PowerPoint (PPTX)، Markdown یا CSV</b> را همینجا بفرست تا به‌صورت خودکار و دائمی روی SQLite ایندکس شود و هفته‌ها بعد هم با ذکر صفحه و بند بتوانی از آن بپرسی!"
            : "📚 <b>Second Brain (Personal Document Archive)</b>\n\nNo documents archived yet. Drop any <b>PDF, DOCX, XLSX, PPTX, Markdown, or CSV</b> here — it is automatically indexed in SQLite Hybrid Search for permanent, cited recall!",
          { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
        );
        return;
      }
      const totalChunks = docs.reduce((a, d) => a + (d.chunkCount || 0), 0);
      const totalPages = docs.reduce((a, d) => a + (d.pageCount || 0), 0);
      const rowsTxt = docs.map((d) =>
        `• <b>${escHtml(d.filename)}</b> [<code>${escHtml(d.id)}</code>]\n  ${escHtml(d.format.toUpperCase())} • ${d.pageCount}p • ${d.chunkCount} chunks • ${d.sizeKb}KB${d.tags.length ? " • #" + escHtml(d.tags.join(" #")) : ""}`
      );
      const head = fa
        ? `📚 <b>مغز دوم — آرشیو اسناد ایندکس‌شده</b>\n${docs.length} سند • ${totalPages} صفحه • ${totalChunks} قطعهٔ جست‌وجوپذیر\n\n`
        : `📚 <b>Second Brain — Archived Documents</b>\n${docs.length} docs • ${totalPages} pages • ${totalChunks} searchable chunks\n\n`;
      const foot = fa
        ? "\n\n🔍 جست‌وجوی فوری (۰ توکن): <code>/kb عبارت</code>\n🗑 حذف سند: <code>/kb del doc_id</code>"
        : "\n\n🔍 Instant search (0 tokens): <code>/kb query</code>\n🗑 Delete: <code>/kb del doc_id</code>";
      await sendMessage(env, msg.chat.id, head + rowsTxt.join("\n\n") + foot, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    case "help": {
      const lib = await premiumMap(env);
      const body = fa ? `## \u0686\u0647 \u06A9\u0627\u0631\u0647\u0627\u06CC\u06CC \u0627\u0632 \u0645\u0646 \u0633\u0627\u062E\u062A\u0647 \u0627\u0633\u062A\u061F

| \u062A\u0648\u0627\u0646\u0627\u06CC\u06CC | \u062A\u0648\u0636\u06CC\u062D |
|---|---|
| \u{1F9E9} \u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627 | \u0631\u0648\u0634\u200C\u06A9\u0627\u0631 \u0645\u0647\u0646\u062F\u0633\u06CC\u200C\u0634\u062F\u0647 \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631 \u062A\u062E\u0635\u0635\u06CC \u2014 \u062E\u0648\u062F\u0645 \u0644\u0648\u062F\u0634 \u0645\u06CC\u200C\u06A9\u0646\u0645 |
| \u{1F3D7} \u067E\u0631\u0648\u0698\u0647\u0654 \u06A9\u062F \u0648\u0627\u0642\u0639\u06CC | \u0645\u06CC\u200C\u0646\u0648\u06CC\u0633\u0645\u060C \u0627\u062C\u0631\u0627 \u0645\u06CC\u200C\u06AF\u06CC\u0631\u0645\u060C \u062E\u0631\u0648\u062C\u06CC \u0631\u0627 \u0645\u06CC\u200C\u0628\u06CC\u0646\u0645\u060C \u062A\u0633\u062A \u0645\u06CC\u200C\u06A9\u0646\u0645\u060C \u0627\u0635\u0644\u0627\u062D \u0645\u06CC\u200C\u06A9\u0646\u0645 |
| \u{1F50D} \u062C\u0633\u062A\u062C\u0648\u06CC \u0648\u0628 | \u0646\u062A\u0627\u06CC\u062C \u0632\u0646\u062F\u0647 \u0628\u0627 \u0645\u0646\u0628\u0639 |
| \u{1F310} \u062E\u0648\u0627\u0646\u062F\u0646 \u0633\u0627\u06CC\u062A | \u0645\u062A\u0646 \u062A\u0645\u06CC\u0632 + \u0644\u06CC\u0646\u06A9\u200C\u0647\u0627 |
| \u{1F577} \u062E\u0632\u06CC\u062F\u0646 \u0633\u0627\u06CC\u062A | \u0686\u0646\u062F \u0635\u0641\u062D\u0647\u200C\u0627\u06CC\u060C \u0633\u0627\u062E\u062A\u0627\u0631\u0645\u0646\u062F |
| \u{1F4F8} \u0645\u0631\u0648\u0631\u06AF\u0631 \u0648\u0627\u0642\u0639\u06CC | \u0627\u0633\u06A9\u0631\u06CC\u0646\u200C\u0634\u0627\u062A/\u0627\u0633\u06A9\u0631\u0648\u0644 (\u0646\u06CC\u0627\u0632\u0645\u0646\u062F \u067E\u0644\u0646 \u067E\u0648\u0644\u06CC \u06A9\u0644\u0648\u062F\u0641\u0644\u0631) |
| \u26A1 \u0627\u062C\u0631\u0627\u06CC \u06A9\u062F | \u062C\u0627\u0648\u0627\u0627\u0633\u06A9\u0631\u06CC\u067E\u062A \u062F\u0631 \u0633\u0646\u062F\u0628\u0627\u06A9\u0633 |
| \u{1F4E6} \u0633\u0627\u062E\u062A \u0641\u0627\u06CC\u0644 | \u0647\u0631 \u067E\u0633\u0648\u0646\u062F\u06CC + \u0622\u067E\u0644\u0648\u062F \u062F\u0631 \u062A\u0644\u06AF\u0631\u0627\u0645 |
| \u{1F9E0} \u062D\u0627\u0641\u0638\u0647 \u0628\u0644\u0646\u062F\u0645\u062F\u062A | \u0648\u0627\u0642\u0639\u06CC\u062A\u200C\u0647\u0627 \u0648 \u0633\u0644\u06CC\u0642\u0647\u200C\u0647\u0627\u06CC \u062A\u0648 |
| \u23F0 \u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC | \u06CC\u0627\u062F\u0622\u0648\u0631 \u0648 \u06A9\u0627\u0631 \u06F2\u06F4/\u06F7 \u062E\u0648\u062F\u06A9\u0627\u0631 |
| \u{1FA84} \u062D\u0627\u0644\u062A \u0645\u0647\u0645\u0627\u0646 | \u062C\u0648\u0627\u0628 \u062F\u0631 \u0647\u0631 \u0686\u062A\u06CC \u06A9\u0647 \u0645\u0646\u0634\u0646 \u0634\u0648\u0645 |

> \u0646\u06A9\u062A\u0647: \u062F\u0631 \u06AF\u0631\u0648\u0647\u200C\u0647\u0627 \u0645\u0646\u0634\u0646\u0645 \u06A9\u0646 \u06CC\u0627 \u0631\u0648\u06CC \u067E\u06CC\u0627\u0645\u062A \u0631\u06CC\u067E\u0644\u0627\u06CC \u0628\u062F\u0647 \u062A\u0627 \u062C\u0648\u0627\u0628\u062A \u0631\u0627 \u0628\u062F\u0647\u0645.` : `## What can I do?

| Ability | Detail |
|---|---|
| \u{1F9E9} Skills | engineered playbooks per task class \u2014 loaded automatically |
| \u{1F3D7} Real code projects | write \u2192 run \u2192 read output \u2192 fix \u2192 test \u2192 ship as .zip |
| \u{1F50D} Web search | live results with sources |
| \u{1F310} Read sites | clean text + links |
| \u{1F577} Crawl sites | multi-page, structured |
| \u{1F4F8} Real browser | screenshot/scroll (needs CF paid plan) |
| \u26A1 Run code | JavaScript sandbox |
| \u{1F4E6} Create files | any extension + upload to Telegram |
| \u{1F9E0} Long-term memory | facts & preferences |
| \u23F0 Scheduling | reminders + 24/7 jobs |
| \u{1FA84} Guest mode | answer wherever mentioned |

> Tip: in groups, mention me or reply to your message and I'll answer right away.`;
      const fullHelp = body + "\n\n" + renderCommandsMarkdown(fa, admin);
      await sendRichMessage(env, msg.chat.id, { markdown: premiumize(fullHelp, "rich", lib, 2), is_rtl: fa }).catch(async () => {
        await sendMessage(env, msg.chat.id, premiumize(fullHelp, "html", lib, 2), { parse_mode: "HTML" });
      });
      return;
    }
    case "stop": {
      const { setCancellation: setCancellation2 } = await import("../lib/settings.js");
      await setCancellation2(env, msg.chat.id, 120);
      if (await pauseProject(env,thread)) {
        return say(env,msg.chat.id,fa ? "⏸ اجرای پروژه متوقف شد. برای ادامه /run را باز کن." : "⏸ Project paused. Resume with /run.");
      }
      await say(env, msg.chat.id, fa ? "\u23F9 \u062A\u0644\u0627\u0634 \u0645\u06CC\u200C\u06A9\u0646\u0645 \u0647\u0645\u06CC\u0646\u062C\u0627 \u0645\u062A\u0648\u0642\u0641 \u0634\u0648\u0645." : "\u23F9 Trying to stop right here.");
      return;
    }
    case "cancel": {
      const snap2 = await getSnapshot(env);
      if (admin && snap2.pending_admin?.chat_id === msg.chat.id) {
        await setPendingAdmin(env, null);
        await say(env, msg.chat.id, fa ? "\u2705 \u0639\u0645\u0644\u06CC\u0627\u062A \u0644\u063A\u0648 \u0634\u062F." : "\u2705 Operation cancelled.");
        return;
      }
      const { setCancellation: setCancellation2 } = await import("../lib/settings.js");
      await setCancellation2(env, msg.chat.id, 120);
      await say(env, msg.chat.id, fa ? "\u2705 \u0644\u063A\u0648 \u0634\u062F." : "\u2705 Cancelled.");
      return;
    }
    case "admin": {
      const { claimOrOpen: claimOrOpen2 } = await import("./admin.js");
      await claimOrOpen2(env, msg, admin);
      return;
    }
    case "endsetup":
    case "endchat": {
      const { getOpenSession: getOpenSession2 } = await import("../ai/concierge.js");
      const sess = await getOpenSession2(env, msg.chat.id).catch(() => null);
      if (sess) {
        await env.DB.prepare(`UPDATE setup_sessions SET status = 'closed' WHERE id = ?`).bind(sess.id).run();
        await say(env, msg.chat.id, fa ? "\u2705 \u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0628\u0633\u062A\u0647 \u0634\u062F \u2014 \u0627\u0632 \u062D\u0627\u0644\u0627 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC\u062A \u0628\u0647 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u0635\u0644\u06CC \u0645\u06CC\u200C\u0631\u0633\u062F." : "\u2705 Setup chat closed \u2014 back to the main chat.");
        void logEvent(env, { type: "setup_chat_closed", actor: from.id, detail: { chat: msg.chat.id } });
      } else {
        await say(env, msg.chat.id, fa ? "\u0686\u062A \u062A\u0646\u0638\u06CC\u0645\u06CC \u0628\u0627\u0632 \u0646\u06CC\u0633\u062A." : "No setup chat is open.");
      }
      return;
    }
    case "new":
    case "clear":
    case "reset": {
      const kb = { inline_keyboard: [[{ text: fa ? "\u0628\u0644\u0647\u060C \u067E\u0627\u06A9 \u06A9\u0646" : "Yes, wipe it", callback_data: "u:clear:yes", style: "danger" }, { text: fa ? "\u0646\u0647" : "No", callback_data: "u:clear:no" }]] };
      await sendMessage(env, msg.chat.id, fa ? "\u{1F9F9} \u06A9\u0644 \u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u0627\u06CC\u0646 \u0686\u062A \u067E\u0627\u06A9 \u0634\u0648\u062F\u061F (\u062D\u0627\u0641\u0638\u0647\u0654 \u0628\u0644\u0646\u062F\u0645\u062F\u062A \u062D\u0641\u0638 \u0645\u06CC\u200C\u0634\u0648\u062F)" : "\u{1F9F9} Wipe this chat history? (long-term memory stays)", { reply_markup: kb });
      return;
    }
    case "about": {
      const lib = await premiumMap(env);
      const host = globalThis.__JINX_PORTABLE__?.stats?.();
      const infra = host ? fa ? "\u{1F5A5} \u0632\u06CC\u0631\u0633\u0627\u062E\u062A: \u0647\u0627\u0633\u062A \u0634\u062E\u0635\u06CC (Node \u2014 \u0628\u062F\u0648\u0646 \u0645\u062D\u062F\u0648\u062F\u06CC\u062A \u06A9\u0644\u0648\u062F\u0641\u0644\u0631)" : "\u{1F5A5} Infra: self-hosted Node (no Cloudflare limits)" : fa ? "\u2601\uFE0F \u0632\u06CC\u0631\u0633\u0627\u062E\u062A: Cloudflare Workers + D1 + Cron" : "\u2601\uFE0F Infra: Cloudflare Workers + D1 + Cron";
      const body = fa ? `**${process.env.JINX_BRAND_NAME || "Jinx Harness"}** \u2014 \u0627\u06CC\u062C\u0646\u062A \u062A\u0644\u06AF\u0631\u0627\u0645\u06CC \u06F2\u06F4/\u06F7

- \u{1F9E0} \u0645\u062F\u0644: \`${jinxAliasOf(env)}\`
- ${infra}
- \u{1F9E9} Bot API 10.3: \u067E\u06CC\u0627\u0645 \u063A\u0646\u06CC\u060C \u0627\u0633\u062A\u0631\u06CC\u0645 \u0631\u0633\u0645\u06CC\u060C \u062D\u0627\u0644\u062A \u0645\u0647\u0645\u0627\u0646\u060C \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645
${admin && snap.admin_id ? "- \u{1F451} \u0627\u062F\u0645\u06CC\u0646: <code>" + snap.admin_id + "</code>" : ""}` : `**${process.env.JINX_BRAND_NAME || "Jinx Harness"}** \u2014 the 24/7 Telegram agent

- \u{1F9E0} Model: \`${jinxAliasOf(env)}\`
- ${infra}
- \u{1F9E9} Bot API 10.3: rich messages, official streaming, guest mode, premium emoji
${admin && snap.admin_id ? "- \u{1F451} Admin: <code>" + snap.admin_id + "</code>" : ""}`;
      await sendRichMessage(env, msg.chat.id, { markdown: premiumize(body, "rich", lib, 2), is_rtl: fa }).catch(async () => {
        await sendMessage(env, msg.chat.id, premiumize(body, "html", lib, 2), { parse_mode: "HTML" });
      });
      return;
    }
    default:
      await say(env, msg.chat.id, fa ? "\u{1F914} \u0627\u06CC\u0646 \u062F\u0633\u062A\u0648\u0631 \u0631\u0627 \u0646\u0645\u06CC\u200C\u0634\u0646\u0627\u0633\u0645. /help \u0631\u0627 \u0627\u0645\u062A\u062D\u0627\u0646 \u06A9\u0646." : "\u{1F914} Unknown command. Try /help.");
  }
}
async function handleUiLabel(env, msg, text, admin) {
  const t = text.trim();
  const label = t.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const map = {
    "Work": "/work", "Coder": "/coder", "Chats": "/chats", "گفتگوها": "/chats",
    "\u062A\u0633\u06A9\u200C\u0647\u0627": "/tasks",
    "Tasks": "/tasks",
    "\u062D\u0627\u0641\u0638\u0647": "/memory",
    "Memory": "/memory",
    "\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627": "/skills",
    "Skills": "/skills",
    "\u062F\u0631\u0628\u0627\u0631\u0647": "/about",
    "About": "/about",
    "\u0631\u0627\u0647\u0646\u0645\u0627": "/help",
    "Help": "/help"
  };
  const target = Object.hasOwn(map,label) ? map[label] : null;
  if (!target) return false;
  await handleCommand(env, msg, target, admin);
  return true;
}
async function mainKeyboard(env, fa) {
  const btn = async (t, slot, style) => {
    const b = await slotBtn(env, t, slot, "kb:none", style);
    delete b.callback_data;
    return b;
  };
  return {
    keyboard: [
      [{ text: "✦ Work" }, { text: "⌘ Coder" }, { text: fa ? "💬 گفتگوها" : "💬 Chats" }],
      [await btn(fa ? "\u062A\u0633\u06A9\u200C\u0647\u0627" : "Tasks", "keyboard.tasks"), await btn(fa ? "\u062D\u0627\u0641\u0638\u0647" : "Memory", "keyboard.memory")],
      [await btn(fa ? "\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627" : "Skills", "keyboard.skills"), await btn(fa ? "\u062F\u0631\u0628\u0627\u0631\u0647" : "About", "keyboard.about", "primary")],
      [await btn(fa ? "\u0631\u0627\u0647\u0646\u0645\u0627" : "Help", "keyboard.help")]
    ],
    is_persistent: true,
    resize_keyboard: true,
    input_field_placeholder: fa ? "\u0628\u0631\u0627\u06CC \u0645\u0646 \u0628\u0646\u0648\u06CC\u0633\u2026" : "Write to me\u2026"
  };
}
async function openUserMenu(env, chatId, from, fa) {
  const scope = chatId === from.id ? (await currentThread(env, from.id)).scope : chatId;
  const cfg = await getConfig(env);
  const lib = await premiumMap(env);
  const memCount = await env.DB.prepare("SELECT COUNT(*) c FROM memories WHERE chat_id = ?").bind(scope).first();
  const taskCount = await env.DB.prepare("SELECT COUNT(*) c FROM tasks WHERE chat_id = ? AND status IN ('pending','running')").bind(chatId).first();
  const body = fa ? `\u{1F39B} <b>\u0645\u0646\u0648\u06CC ${process.env.JINX_BRAND_NAME || "Jinx Harness"}</b>

\u2022 \u0645\u062F\u0644: <code>${jinxAliasOf(env)}</code>
\u2022 \u062D\u0627\u0641\u0638\u0647\u200C\u0647\u0627: <code>${memCount?.c ?? 0}</code> \u2022 \u062A\u0633\u06A9\u200C\u0647\u0627: <code>${taskCount?.c ?? 0}</code>
\u2022 \u067E\u0627\u0633\u062E \u063A\u0646\u06CC: <code>${cfg.agent.reply_mode === "rich" ? "\u0631\u0648\u0634\u0646" : "HTML"}</code> \u2022 \u0627\u0633\u062A\u0631\u06CC\u0645: <code>${cfg.agent.stream ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}</code>` : `\u{1F39B} <b>${process.env.JINX_BRAND_NAME || "Jinx Harness"} menu</b>

\u2022 Model: <code>${jinxAliasOf(env)}</code>
\u2022 Memories: <code>${memCount?.c ?? 0}</code> \u2022 Tasks: <code>${taskCount?.c ?? 0}</code>
\u2022 Rich replies: <code>${cfg.agent.reply_mode}</code> \u2022 Streaming: <code>${cfg.agent.stream ? "on" : "off"}</code>`;
  const kb = {
    inline_keyboard: [
      ...(chatId === from.id ? [
        [{ text: "✦ Work", callback_data: "st:0:work" }, { text: "⌘ Coder", callback_data: "st:0:coder" }],
        [{ text: fa ? "گفتگوها":"Chats", callback_data:"st:0:chats" }, { text:fa ? "محیط‌ها":"Spaces", callback_data:"st:0:spaces" },
          { text:fa ? "⚡ تلاش":"⚡ Effort", callback_data:"st:0:effort" }]
      ] : []),
      [
        await pbtn(env, fa ? "\u06AF\u0641\u062A\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F" : "New chat", "menu.newchat", chatId === from.id ? "st:0:new" : "u:clear:ask"),
        await pbtn(env, fa ? "\u062A\u0633\u06A9\u200C\u0647\u0627\u06CC \u0645\u0646" : "My tasks", "menu.tasks", "u:tasks")
      ],
      [
        await pbtn(env, fa ? "\u062D\u0627\u0641\u0638\u0647\u0654 \u0645\u0646" : "My memory", "menu.memory", "u:memory"),
        await pbtn(env, fa ? "\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627" : "Skills", "menu.skills", "u:skills")
      ],
      [
        await pbtn(env, fa ? "\u0645\u0635\u0631\u0641 \u062A\u0648\u06A9\u0646 \u0648 \u06A9\u0627\u0646\u062A\u06A9\u0633" : "Tokens & Context", "panel.stats", "u:tok:24h", void 0, "\u{1F4CA}"),
        await pbtn(env, fa ? "\u0633\u0628\u06A9 \u067E\u0627\u0633\u062E \u0648 \u0632\u0628\u0627\u0646" : "Style & Lang", "panel.model", "u:mode", void 0, "\u{1F39B}")
      ],
      [
        await pbtn(env, fa ? "\u062E\u0631\u0648\u062C\u06CC \u06AF\u0641\u062A\u06AF\u0648" : "Export chat", "x.export", "u:export:md", void 0, "\u{1F4E4}"),
        await pbtn(env, fa ? "\u0631\u0627\u0647\u0646\u0645\u0627" : "Help", "menu.help", "u:help")
      ]
    ]
  };
  await sendMessage(env, chatId, premiumize(body, "html", lib, 1), { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } });
}
async function handleUserCallback(env, cb) {
  const data = cb.data || "";
  const chatId = cb.message?.chat?.id;
  const from = cb.from;
  if (!chatId) return;
  const fa = (from.language_code || "fa").startsWith("fa");
  const cfg = await getConfig(env);
  const thread = isPrivate(cb.message?.chat,from) ? await currentThread(env,from.id) : null;
  const scope = thread?.scope ?? chatId;
  if (thread && data.startsWith("u:clear:")) return studioCommand(env,{chat:cb.message.chat,from},"clear","",fa);
  if (data === "u:memclear:yes" + (thread ? ":" + thread.id : "")) {
    await env.DB.prepare("DELETE FROM memories WHERE chat_id = ?").bind(scope).run();
    await answerCallback(env, cb.id, fa ? "\u{1F9E0} \u062D\u0627\u0641\u0638\u0647 \u067E\u0627\u06A9 \u0634\u062F." : "\u{1F9E0} Memory wiped.");
    return;
  }
  if (data === "u:memclear:no") {
    await deleteMessage(env, chatId, cb.message.message_id).catch(() => {
    });
    return;
  }
  if (data === "u:clear:ask") {
    try {
      await editMessageText(env, chatId, cb.message.message_id, fa ? "\u{1F9F9} \u062A\u0627\u0631\u06CC\u062E\u0686\u0647 \u067E\u0627\u06A9 \u0634\u0648\u062F\u061F" : "\u{1F9F9} Wipe history?", {
        reply_markup: {
          inline_keyboard: [
            [{ text: fa ? "\u0628\u0644\u0647" : "Yes", callback_data: "u:clear:yes", style: "danger" }, { text: fa ? "\u0646\u0647" : "No", callback_data: "u:clear:no" }]
          ]
        }
      });
    } catch {
    }
    return;
  }
  if (data === "u:clear:yes") {
    await env.DB.prepare("DELETE FROM messages WHERE chat_id = ?").bind(scope).run();
    void logEvent(env, { type: "history_cleared", actor: from.id, detail: { chat: chatId } });
    await answerCallback(env, cb.id, fa ? "\u2705 \u062A\u0627\u0631\u06CC\u062E\u0686\u0647 \u067E\u0627\u06A9 \u0634\u062F." : "\u2705 History wiped.");
    try {
      await editMessageText(env, chatId, cb.message.message_id, fa ? "\u2705 \u067E\u0627\u06A9 \u0634\u062F \u2014 \u0627\u0632 \u0635\u0641\u0631 \u0634\u0631\u0648\u0639 \u06A9\u0646!" : "\u2705 Done \u2014 start fresh!");
    } catch {
    }
    return;
  }
  if (data === "u:clear:no") {
    try {
      await editMessageText(env, chatId, cb.message.message_id, fa ? "\u062E\u06CC\u0644\u06CC \u062E\u0628\u060C \u062F\u0633\u062A \u0646\u062E\u0648\u0631\u062F." : "OK, untouched.");
    } catch {
    }
    return;
  }
  if (data === "u:tasks" || data.startsWith("u:tasks:")) {
    return handleTaskCallback(env, cb, cfg);
  }
  if (data === "u:memory") {
    const r = await env.DB.prepare("SELECT kind, content FROM memories WHERE chat_id = ? ORDER BY ts DESC LIMIT 8").bind(scope).all();
    const mems = r.results || [];
    const body = mems.length ? (fa ? "\u{1F9E0} <b>\u062D\u0627\u0641\u0638\u0647\u0654 \u0645\u0646 \u062F\u0631\u0628\u0627\u0631\u0647\u0654 \u062A\u0648:</b>\n\n" : "\u{1F9E0} <b>What I remember:</b>\n\n") + mems.map((m) => `\u2022 <i>[${m.kind}]</i> ${m.content.slice(0, 140)}`).join("\n") : fa ? "\u{1F9E0} \u0686\u06CC\u0632\u06CC \u0630\u062E\u06CC\u0631\u0647 \u0646\u06A9\u0631\u062F\u0647\u200C\u0627\u0645." : "\u{1F9E0} Nothing stored yet.";
    try {
      await editMessageText(env, chatId, cb.message.message_id, body, { link_preview_options: { is_disabled: true } });
    } catch {
    }
    return;
  }
  if (data === "u:skills") {
    const { skillCatalog: skillCatalog2 } = await import("../skills/index.js");
    const list = await skillCatalog2(env);
    const body = list.length ? (fa ? "\u{1F9E9} <b>\u06A9\u062A\u0627\u0628\u062E\u0627\u0646\u0647\u0654 \u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627:</b>\n\n" : "\u{1F9E9} <b>Skill library:</b>\n\n") + list.map((s) => `${s.source === "custom" ? "\u{1F527}" : "\u{1F4DA}"} <code>${escHtml(s.id)}</code>`).join(" \xB7 ") : fa ? "\u{1F9E9} \u0647\u0646\u0648\u0632 \u0627\u0633\u06A9\u06CC\u0644\u06CC \u0645\u0648\u062C\u0648\u062F \u0646\u06CC\u0633\u062A." : "\u{1F9E9} No skills yet.";
    try {
      await editMessageText(env, chatId, cb.message.message_id, body, { link_preview_options: { is_disabled: true } });
    } catch {
    }
    return;
  }
  if (data.startsWith("u:tok:")) {
    const rangeKey = data.slice(6) || "24h";
    const modelSpec = await detectModelContext(env, cfg, { provider: activeProviderOf(cfg), skipFetch: true }).catch(() => null);
    const rep = await renderUserTokensReport(env, {
      userId: from.id,
      chatId,
      range: rangeKey,
      fa,
      cfg,
      modelSpec,
      includeCompactBtn: true,
      cbPrefix: "u:tok"
    });
    try {
      await editMessageText(env, chatId, cb.message.message_id, rep.fallbackHtml, {
        parse_mode: "HTML",
        reply_markup: rep.replyMarkup,
        link_preview_options: { is_disabled: true }
      });
    } catch {
      await sendRichMessage(env, chatId, { html: rep.richHtml, is_rtl: fa }, { reply_markup: rep.replyMarkup }).catch(async () => {
        await sendMessage(env, chatId, rep.fallbackHtml, { parse_mode: "HTML", reply_markup: rep.replyMarkup, link_preview_options: { is_disabled: true } });
      });
    }
    return;
  }
  if (data === "u:compact:run") {
    const modelSpec = await detectModelContext(env, cfg, { provider: activeProviderOf(cfg), skipFetch: true }).catch(() => ({ contextTokens: 32768, source: "fallback" }));
    const res = await compactStoredChatHistory(env, scope, modelSpec, {
      lang: fa ? "fa" : "en",
      summarizer: async (promptMsgs) => {
        const out = await chat(env, { messages: promptMsgs, stream: false, temperature: 0.15, max_tokens: 900 });
        return (out.message?.content || "").trim();
      }
    });
    if (!res.compacted) {
      await answerCallback(env, cb.id, fa ? "🟢 کانتکس همین الان هم سبک است." : "🟢 Context is already compact.", true);
      return;
    }
    void recordCompactionEvent(env, {
      chatId,
      userId: from.id,
      model: modelSpec.model || cfg.agent.model || env.JINX_MODEL || "",
      stage: 2,
      strategy: res.strategy,
      tokensBefore: res.tokensBefore,
      tokensAfter: res.tokensAfter,
      contextLimit: res.contextLimit,
      fillPctBefore: res.contextLimit > 0 ? Number(((res.tokensBefore / res.contextLimit) * 100).toFixed(1)) : 0,
      messagesCompacted: res.messagesCompacted
    });
    await answerCallback(env, cb.id, fa ? `🗜 فشرده شد! -${res.savedPct}% (${fmtTok(res.savedTokens)} توکن آزاد شد)` : `🗜 Compacted! -${res.savedPct}% (${fmtTok(res.savedTokens)} freed)`, true);
    const rep = await renderUserTokensReport(env, { userId: from.id, chatId, range: "24h", fa, cfg, modelSpec, includeCompactBtn: true, cbPrefix: "u:tok" });
    await editMessageText(env, chatId, cb.message.message_id, rep.fallbackHtml, {
      parse_mode: "HTML",
      reply_markup: rep.replyMarkup,
      link_preview_options: { is_disabled: true }
    }).catch(() => {});
    return;
  }
  if (data === "u:mode") {
    const prefs = await getUserPrefs(env, from.id);
    const picker = renderModePicker(prefs, fa);
    await editMessageText(env, chatId, cb.message.message_id, picker.text, {
      parse_mode: "HTML",
      reply_markup: picker.reply_markup,
      link_preview_options: { is_disabled: true }
    }).catch(async () => {
      await sendMessage(env, chatId, picker.text, { parse_mode: "HTML", reply_markup: picker.reply_markup });
    });
    return;
  }
  if (data.startsWith("u:mode:style:")) {
    const style = data.slice(13);
    const next = await updateUserPrefs(env, from.id, { style });
    const nextFa = resolveUserLang(next, from.language_code, cfg.lang.default).startsWith("fa");
    const picker = renderModePicker(next, nextFa);
    await answerCallback(env, cb.id, nextFa ? "✅ سبک پاسخ ذخیره شد" : "✅ Style saved");
    await editMessageText(env, chatId, cb.message.message_id, picker.text, {
      parse_mode: "HTML",
      reply_markup: picker.reply_markup,
      link_preview_options: { is_disabled: true }
    }).catch(() => {});
    return;
  }
  if (data.startsWith("u:mode:lang:")) {
    const langChoice = data.slice(12);
    const next = await updateUserPrefs(env, from.id, { lang: langChoice });
    const nextFa = resolveUserLang(next, from.language_code, cfg.lang.default).startsWith("fa");
    const picker = renderModePicker(next, nextFa);
    await answerCallback(env, cb.id, nextFa ? "✅ زبان ذخیره شد" : "✅ Language saved");
    await editMessageText(env, chatId, cb.message.message_id, picker.text, {
      parse_mode: "HTML",
      reply_markup: picker.reply_markup,
      link_preview_options: { is_disabled: true }
    }).catch(() => {});
    return;
  }
  if (data.startsWith("u:unpin:")) {
    const pinId = Number(data.slice(8));
    if (pinId > 0) {
      const removed = await removePinnedNote(env, scope, pinId);
      await answerCallback(env, cb.id, removed ? (fa ? "🗑 نکته حذف شد" : "🗑 Unpinned") : (fa ? "یافت نشد" : "Not found"));
      const pins = await listPinnedNotes(env, scope, 12);
      const body = pins.length
        ? (fa ? "📌 <b>نکته‌های سنجاق‌شده این چت:</b>\n\n" : "📌 <b>Pinned notes in this chat:</b>\n\n") +
          pins.map((p, idx) => `${idx + 1}. <code>#${p.id}</code> — ${escHtml(String(p.content || "").slice(0, 140))}`).join("\n")
        : (fa ? "📌 همهٔ نکته‌های سنجاق‌شده حذف شدند." : "📌 No pinned notes left.");
      const kbRows = pins.slice(0, 8).map((p) => [{ text: `${fa ? "🗑 حذف" : "🗑 Unpin"} #${p.id}`, callback_data: `u:unpin:${p.id}` }]);
      await editMessageText(env, chatId, cb.message.message_id, body, {
        parse_mode: "HTML",
        reply_markup: kbRows.length ? { inline_keyboard: kbRows } : void 0,
        link_preview_options: { is_disabled: true }
      }).catch(() => {});
    }
    return;
  }
  if (data.startsWith("u:export:")) {
    const fmt = data.slice(9) || "md";
    const res = await exportChatHistory(env, scope, { format: fmt, chatTitle: cb.message?.chat?.title || from.first_name || "" });
    if (!res.ok) {
      await answerCallback(env, cb.id, fa ? "📭 تاریخچه‌ای وجود ندارد" : "📭 No history to export", true);
      return;
    }
    await answerCallback(env, cb.id, fa ? `📤 در حال ارسال ${res.format.toUpperCase()}…` : `📤 Sending ${res.format.toUpperCase()}…`);
    const caption = fa ? `📤 خروجی ${res.count} پیام (${res.format.toUpperCase()})` : `📤 Exported ${res.count} messages (${res.format.toUpperCase()})`;
    await sendDocument(env, chatId, { name: res.filename, data: new TextEncoder().encode(res.content), mime: res.mime }, caption);
    return;
  }
  if (data.startsWith("u:w:")) {
    const isAdmin = (await getSnapshot(env)).admin_id === from.id;
    const [, , action, wid] = data.split(":");
    if (wid) {
      if (action === "pause" || action === "resume") {
        const res = await toggleWatcher(env, wid, action === "resume", { userId: from.id, chatId, isAdmin, reason: action === "pause" ? "Paused via button" : null });
        await answerCallback(env, cb.id, res.ok ? (action === "resume" ? (fa ? "▶️ فعال شد" : "▶️ Resumed") : (fa ? "⏸ متوقف شد" : "⏸ Paused")) : (fa ? "یافت نشد" : "Not found"));
      } else if (action === "del") {
        const res = await deleteWatcher(env, wid, { userId: from.id, chatId, isAdmin });
        await answerCallback(env, cb.id, res.ok ? (fa ? "🗑 حذف شد" : "🗑 Deleted") : (fa ? "یافت نشد" : "Not found"));
      }
      const list = await listWatchers(env, { userId: from.id, chatId, isAdmin });
      const body = list.length
        ? (fa ? "👁 <b>دیده‌بان‌های ۲۴/۷ بدون مصرف توکن</b>\n\n" : "👁 <b>Zero-Token 24/7 Watchers</b>\n\n") +
          list.slice(0, 12).map((w) => `${w.enabled ? "🟢" : "⏸"} <code>${escHtml(w.id)}</code> [<b>${escHtml(w.kind)}</b>] ${escHtml(w.name)} • 🔔 ${w.trigger_count}`).join("\n")
        : (fa ? "👁 هیچ دیده‌بانی باقی نماند." : "👁 No watchers left.");
      const kbRows = list.slice(0, 6).map((w) => [
        { text: w.enabled ? `⏸ ${w.id}` : `▶️ ${w.id}`, callback_data: `u:w:${w.enabled ? "pause" : "resume"}:${w.id}` },
        { text: `🗑 ${w.id}`, callback_data: `u:w:del:${w.id}` }
      ]);
      await editMessageText(env, chatId, cb.message.message_id, body, {
        parse_mode: "HTML",
        reply_markup: kbRows.length ? { inline_keyboard: kbRows } : void 0,
        link_preview_options: { is_disabled: true }
      }).catch(() => {});
    }
    return;
  }
  if (data === "u:help") {
    await answerCallback(env, cb.id, fa ? "\u2139\uFE0F /help \u0631\u0627 \u0628\u0641\u0631\u0633\u062A" : "\u2139\uFE0F Send /help");
    return;
  }
  void cfg;
}
async function say(env, chatId, text) {
  try {
    await sendMessage(env, chatId, text, { link_preview_options: { is_disabled: true } });
  } catch {
  }
}
async function handleSkillsCommand(env, chatId, args, admin, fa) {
  const parts = String(args || "").trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || "").toLowerCase();
  if (!sub || sub === "list") {
    await sendSkillsList(env, chatId, fa, admin);
    return;
  }
  if (sub === "info" || sub === "show") {
    const id = (parts[1] || "").trim().toLowerCase();
    if (!id) {
      await say(env, chatId, fa ? "استفاده: <code>/skills info skill-id</code>" : "Usage: <code>/skills info skill-id</code>");
      return;
    }
    const { getSkillWithMeta } = await import("../skills/index.js");
    const meta = await getSkillWithMeta(env, id);
    if (!meta || !meta.skill) {
      await say(env, chatId, fa ? `❌ اسکیل <code>${escHtml(id)}</code> پیدا نشد.` : `❌ Skill <code>${escHtml(id)}</code> not found.`);
      return;
    }
    const s = meta.skill;
    const badge = meta.source === "github" ? "🐙 GitHub" : meta.source === "custom" ? "🔧 Custom" : "📦 Bundled";
    const lines = [
      `🧩 <b>${escHtml(s.title)}</b> (<code>${escHtml(s.id)}</code>)`,
      `• ${fa ? "منبع" : "Source"}: ${badge}${meta.repo ? ` — <code>${escHtml(meta.repo)}</code>` : ""}`,
      meta.commit_sha ? `• Commit: <code>${escHtml(meta.commit_sha.slice(0, 12))}</code>` : "",
      meta.source_url ? `• URL: ${escHtml(meta.source_url)}` : "",
      `• ${fa ? "توضیح" : "Description"}: ${escHtml(s.description)}`,
      s.when ? `• ${fa ? "زمان استفاده" : "Triggers"}: ${escHtml(s.when.slice(0, 260))}` : "",
      `• ${fa ? "حجم دستورالعمل" : "Playbook size"}: ${s.body.length} chars`,
      meta.resources?.length ? `• ${fa ? "فایل‌های مرجع" : "Companion files"} (${meta.resources.length}): ${meta.resources.map((r) => `<code>${escHtml(r.path)}</code>`).join(", ")}` : ""
    ].filter(Boolean);
    await sendMessage(env, chatId, lines.join("\n"), { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    return;
  }
  if (sub === "install" || sub === "add") {
    if (!admin) {
      await say(env, chatId, fa ? "⛔️ نصب اسکیل از گیت‌هاب فقط برای مالک/ادمین ربات فعال است." : "⛔️ Installing skills from GitHub is restricted to the bot owner/admin.");
      return;
    }
    const url = parts[1] || "";
    const subpath = parts[2] || "";
    if (!url) {
      await say(env, chatId, fa
        ? "استفاده:\n<code>/skills install https://github.com/owner/repo</code>\nیا:\n<code>/skills install owner/repo subpath</code>"
        : "Usage:\n<code>/skills install https://github.com/owner/repo</code>\nor:\n<code>/skills install owner/repo subpath</code>");
      return;
    }
    const { installSkillFromGitHub } = await import("../skills/github.js");
    try {
      const res = await installSkillFromGitHub(env, url, { subpath, authorChat: chatId });
      if (res.multi_skill_repo) {
        const choices = res.available_skills.slice(0, 15).map((x) => `• <code>${escHtml(x.subpath)}</code> (${escHtml(x.id)})`).join("\n");
        await sendMessage(env, chatId, fa
          ? `🐙 <b>مخزن چنداسکیله شناسایی شد</b> (<code>${escHtml(res.repo)}</code>)\n\n${choices}\n\nبرای نصب یکی از آن‌ها بزن:\n<code>/skills install ${escHtml(res.repo)} &lt;subpath&gt;</code>`
          : `🐙 <b>Multi-skill repository detected</b> (<code>${escHtml(res.repo)}</code>)\n\n${choices}\n\nInstall one with:\n<code>/skills install ${escHtml(res.repo)} &lt;subpath&gt;</code>`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        return;
      }
      if (res.blocked) {
        await sendMessage(env, chatId, `🛡 <b>${fa ? "نصب توسط ممیزی امنیتی مسدود شد" : "Blocked by security audit"}</b>\n\n${escHtml(res.error)}`, { parse_mode: "HTML" });
        return;
      }
      const auditTag = res.security_audit?.severity === "warnings" ? "⚠️ warnings" : "✅ clean";
      await sendMessage(env, chatId, fa
        ? `✅ <b>اسکیل با موفقیت از گیت‌هاب نصب شد</b>\n• شناسه: <code>${escHtml(res.installed)}</code>\n• عنوان: ${escHtml(res.title)}\n• منبع: <code>${escHtml(res.source)}</code>\n• فایل‌های مرجع: <b>${res.resources_count}</b> • امنیت: ${auditTag}\n\nاز الان در تمام چت‌ها آمادهٔ استفاده است.`
        : `✅ <b>Skill installed from GitHub</b>\n• ID: <code>${escHtml(res.installed)}</code>\n• Title: ${escHtml(res.title)}\n• Source: <code>${escHtml(res.source)}</code>\n• Companion files: <b>${res.resources_count}</b> • Audit: ${auditTag}\n\nReady to use bot-wide.`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    } catch (e) {
      await say(env, chatId, `❌ ${escHtml(e instanceof Error ? e.message : String(e))}`);
    }
    return;
  }
  if (sub === "update" || sub === "upgrade") {
    if (!admin) {
      await say(env, chatId, fa ? "⛔️ به‌روزرسانی اسکیل فقط برای ادمین فعال است." : "⛔️ Updating skills is restricted to the admin.");
      return;
    }
    const id = (parts[1] || "").trim().toLowerCase();
    if (!id) {
      await say(env, chatId, fa ? "استفاده: <code>/skills update skill-id</code>" : "Usage: <code>/skills update skill-id</code>");
      return;
    }
    const { updateGitHubSkill } = await import("../skills/github.js");
    try {
      const res = await updateGitHubSkill(env, id);
      if (res.blocked) {
        await sendMessage(env, chatId, `🛡 ${escHtml(res.error)}`, { parse_mode: "HTML" });
        return;
      }
      await say(env, chatId, res.updated
        ? (fa ? `🔄 اسکیل <code>${escHtml(id)}</code> از گیت‌هاب به‌روزرسانی شد (${res.resources_count} فایل مرجع).` : `🔄 Skill <code>${escHtml(id)}</code> updated from GitHub (${res.resources_count} companion files).`)
        : (fa ? `✅ اسکیل <code>${escHtml(id)}</code> همین الان آخرین نسخه است.` : `✅ Skill <code>${escHtml(id)}</code> is already up to date.`));
    } catch (e) {
      await say(env, chatId, `❌ ${escHtml(e instanceof Error ? e.message : String(e))}`);
    }
    return;
  }
  if (sub === "remove" || sub === "uninstall" || sub === "del") {
    if (!admin) {
      await say(env, chatId, fa ? "⛔️ حذف اسکیل فقط برای ادمین فعال است." : "⛔️ Removing skills is restricted to the admin.");
      return;
    }
    const id = (parts[1] || "").trim().toLowerCase();
    if (!id) {
      await say(env, chatId, fa ? "استفاده: <code>/skills remove skill-id</code>" : "Usage: <code>/skills remove skill-id</code>");
      return;
    }
    const { removeSkill } = await import("../skills/index.js");
    const ok = await removeSkill(env, id);
    await say(env, chatId, ok
      ? (fa ? `🗑 اسکیل <code>${escHtml(id)}</code> حذف شد.` : `🗑 Skill <code>${escHtml(id)}</code> removed.`)
      : (fa ? `❌ اسکیل سفارشی/گیت‌هابی <code>${escHtml(id)}</code> پیدا نشد (اسکیل‌های داخلی قابل حذف نیستند).` : `❌ Custom/GitHub skill <code>${escHtml(id)}</code> not found (bundled skills cannot be removed).`));
    return;
  }
  await sendSkillsList(env, chatId, fa, admin);
}
async function sendSkillsList(env, chatId, fa, admin = false) {
  const { skillCatalog: skillCatalog2 } = await import("../skills/index.js");
  const list = await skillCatalog2(env);
  if (!list.length) {
    await say(env, chatId, fa ? "\u{1F9E9} \u0647\u0646\u0648\u0632 \u0627\u0633\u06A9\u06CC\u0644\u06CC \u0646\u0635\u0628 \u0646\u0634\u062F\u0647." : "\u{1F9E9} No skills installed yet.");
    return;
  }
  const lines = list.map((s) => {
    const icon = s.source === "github" ? "🐙" : s.source === "custom" ? "🔧" : "📦";
    const meta = s.source === "github" && s.repo ? ` <i>(${escHtml(s.repo)}${s.resources_count ? ` · ${s.resources_count} ref` : ""})</i>` : "";
    return `${icon} <code>${escHtml(s.id)}</code> — ${escHtml(s.title)}${meta}`;
  });
  const footer = admin
    ? (fa
      ? "\n\n🐙 <b>نصب اسکیل از گیت‌هاب:</b>\n<code>/skills install https://github.com/owner/repo</code>\n• <code>/skills info &lt;id&gt;</code> • <code>/skills update &lt;id&gt;</code> • <code>/skills remove &lt;id&gt;</code>\nیا فقط لینک گیت‌هاب اسکیل را همینجا بفرست تا خودم رسمی نصبش کنم."
      : "\n\n🐙 <b>Install from GitHub:</b>\n<code>/skills install https://github.com/owner/repo</code>\n• <code>/skills info &lt;id&gt;</code> • <code>/skills update &lt;id&gt;</code> • <code>/skills remove &lt;id&gt;</code>\nOr just paste any GitHub skill URL in chat.")
    : (fa
      ? "\n\n🔗 فقط کارت را بنویس — خودم اسکیل مناسب را پیدا و لود می‌کنم. (<code>/skills info &lt;id&gt;</code>)"
      : "\n\n🔗 Just describe your task — I find and load the right skill automatically. (<code>/skills info &lt;id&gt;</code>)");
  const body = (fa
    ? `🧩 <b>کتابخانهٔ مهندسی‌شدهٔ اسکیل‌ها</b> (${list.length})\n\n`
    : `🧩 <b>Engineered Skill Library</b> (${list.length})\n\n`) + lines.join("\n") + footer;
  await sendMessage(env, chatId, body, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
}

export {
  handleCommand,
  handleUiLabel,
  handleUserCallback,
  now,
  pbtn,
  rows
};

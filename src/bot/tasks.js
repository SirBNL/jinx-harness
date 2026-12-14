import { evaluateAccess } from "../core/access.js";
import { getUserPrefs, resolveUserLang } from "../core/prefs.js";
import { asciiDigits, computeNext, getLocalClock } from "../lib/schedule.js";
import { isAdmin } from "../lib/settings.js";
import { cancelTask, postponeTask, scheduleTask } from "../lib/tasks.js";
import { answerCallback, editMessageText, sendMessage } from "../lib/tg.js";
import { escHtml, jsonTry, now } from "../lib/util.js";

const PAGE_SIZE = 5;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const FA_DAYS = ["دوشنبه", "سهشنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه", "یکشنبه"];
const DURATIONS = { s: 1, ثانیه: 1, m: 60, h: 3600, d: 86400, دقیقه: 60, ساعت: 3600, روز: 86400 };

export function parseReminder(args, from, zone) {
  const raw = args.trim();
  const normalized = asciiDigits(raw).replace(/ي/g, "ی").replace(/ك/g, "ک");
  const duration = /^(\d+)\s*(s|m|h|d|ثانیه|دقیقه|ساعت|روز)(?:\s+دیگر)?\s+/i.exec(normalized);
  let when;
  let length;
  if (duration) {
    const seconds = Number(duration[1]) * DURATIONS[duration[2].toLowerCase()];
    if (!Number.isSafeInteger(seconds) || seconds < 5) return null;
    when = { delay_sec: seconds };
    length = duration[0].length;
  } else {
    const clock = /^(?:(daily|هر[ ‌]?روز|weekly\s+[a-z]{3}|هر\s+[آ-ی‌]+(?:\s+شنبه)?)\s+)?(\d{1,2}:\d{2})\s+/i.exec(normalized);
    if (!clock) return null;
    const prefix = (clock[1] || "").toLowerCase().replace(/[\s‌]/g, "");
    const time = clock[2];
    if (!prefix) {
      when = { unix: computeNext({ daily: time }, from, zone) };
    } else if (prefix === "daily" || prefix === "هرروز") {
      when = { daily: time };
    } else {
      const dow = prefix.startsWith("weekly") ? DAYS.indexOf(prefix.slice(6)) + 1 : FA_DAYS.indexOf(prefix.slice(2)) + 1;
      if (!dow) return null;
      when = { weekly: { dow, time } };
    }
    length = clock[0].length;
  }
  // Normalize only the schedule. Keep the original digits, line breaks and
  // spacing of the reminder, even if they look like another command.
  const message = raw.slice(length);
  if (!message || !computeNext(when, from, zone)) return null;
  return { when, message };
}

function help(fa) {
  return fa
    ? "⏰ <b>یادآور برای همین گفتگو</b>\n\n<code>/remind ۲۰ دقیقه استراحت</code>\n<code>/remind ۱۸:۳۰ تماس با خانه</code>\n<code>/remind هر روز ۰۹:۰۰ مرور برنامه</code>\n<code>/remind هر دوشنبه ۱۰:۰۰ جلسه</code>\n\nبرای تغییر زمان یا لغو /tasks را بزن."
    : "⏰ <b>Remind this chat</b>\n\n<code>/remind 20m Take a break</code>\n<code>/remind 18:30 Call home</code>\n<code>/remind daily 09:00 Review plans</code>\n<code>/remind weekly mon 10:00 Team meeting</code>\n\nUse /tasks to postpone or cancel.";
}

function localTime(sec, zone) {
  const { dayKey, hhmm } = getLocalClock(sec, zone);
  const seconds = sec % 60 ? ":" + String(sec % 60).padStart(2, "0") : "";
  return `<code>${dayKey} ${hhmm}${seconds}</code>`;
}

function button(text, data) {
  return { text, callback_data: "u:tasks:" + data };
}

export async function handleRemind(env, msg, args, cfg, admin, fa) {
  const chatId = msg.chat.id;
  const zone = env.TIMEZONE || "Asia/Tehran";
  if (cfg.tools.schedule === false) {
    return sendMessage(env, chatId, fa ? "زمان‌بندی غیرفعال است." : "Scheduling is disabled.");
  }
  const parsed = parseReminder(args, now(), zone);
  if (!parsed) return sendMessage(env, chatId, help(fa));
  const gate = await evaluateAccess(env, {
    user: msg.from, chat: msg.chat, cfg, admin, lang: fa ? "fa" : "en", checkQuota: true
  });
  if (!gate.allowed) {
    if (gate.replyText) await sendMessage(env, chatId, gate.replyText);
    return;
  }
  const task = await scheduleTask(env, {
    type: "reminder", userId: msg.from.id, chatId, when: parsed.when, messageId: msg.message_id,
    payload: { message: parsed.message, plain: true }
  });
  if (task.duplicate) return;
  if (task.error) return sendMessage(env, chatId, help(fa));
  const title = fa ? "یادآور ثبت شد" : "Reminder scheduled";
  const repeat = task.recurring ? (fa ? " · تکرارشونده" : " · recurring") : "";
  const text = `⏰ <b>${title}</b> #${task.task_id}${repeat}\n${localTime(task.run_at, zone)} · ${escHtml(zone)}\n${escHtml(parsed.message.slice(0, 240))}`;
  return sendMessage(env, chatId, text, {
    reply_markup: { inline_keyboard: [[button(fa ? "مدیریت یادآورها" : "Manage tasks", "page:0")]] },
    link_preview_options: { is_disabled: true }
  });
}

async function taskPage(env, chatId, userId, admin, fa, page = 0) {
  const zone = env.TIMEZONE || "Asia/Tehran";
  const { results } = await env.DB.prepare(
    `SELECT id, type, user_id, status, run_at, payload FROM tasks WHERE chat_id=?
     AND status IN ('pending','running') ORDER BY run_at, id LIMIT ? OFFSET ?`
  ).bind(chatId, PAGE_SIZE + 1, page * PAGE_SIZE).all();
  if (!results.length && page) return taskPage(env, chatId, userId, admin, fa);
  if (!results.length) return {
    text: fa ? "📭 کار فعالی نداری. برای ساخت یادآور /remind را بزن." : "📭 No active tasks. Use /remind to add one.",
    reply_markup: { inline_keyboard: [] }
  };
  const lines = [`📋 <b>${fa ? "کارهای فعال" : "Active tasks"}</b> · ${escHtml(zone)}`];
  const keyboard = [];
  for (const task of results.slice(0, PAGE_SIZE)) {
    const p = jsonTry(task.payload, {}) || {};
    const reminder = task.type === "reminder";
    const detail = String((reminder ? p.message : p.goal) || "").replace(/\s+/g, " ").slice(0, 110);
    const running = task.status === "running";
    const state = running ? (fa ? "در حال اجرا" : "Running") : localTime(task.run_at, zone);
    const repeat = p.recurring ? " 🔁" : "";
    lines.push(`${reminder ? "⏰" : "🤖"} <b>#${task.id}</b>  ${state}${repeat}\n${escHtml(detail)}`);
    if (task.user_id !== userId && !admin) continue;
    const suffix = `:${task.id}:${task.run_at}:${page}`;
    const controls = [];
    if (!running) {
      controls.push(button(`#${task.id} ${fa ? "۱۰ دقیقه بعدتر" : "+10m"}`, "10" + suffix));
      controls.push(button(`#${task.id} ${fa ? "۱ ساعت بعدتر" : "+1h"}`, "60" + suffix));
    }
    controls.push(button((fa ? "لغو #" : "Cancel #") + task.id, "ask" + suffix));
    keyboard.push(controls);
  }
  const nav = [];
  if (page) nav.push(button(fa ? "قبلی" : "Previous", "page:" + (page - 1)));
  nav.push(button(fa ? "تازه‌سازی" : "Refresh", "page:" + page));
  if (results.length > PAGE_SIZE) nav.push(button(fa ? "بعدی" : "Next", "page:" + (page + 1)));
  keyboard.push(nav);
  return { text: lines.join("\n\n"), reply_markup: { inline_keyboard: keyboard } };
}

export async function showTasks(env, msg, admin, fa) {
  const { text, reply_markup } = await taskPage(env, msg.chat.id, msg.from.id, admin, fa);
  return sendMessage(env, msg.chat.id, text, { reply_markup, link_preview_options: { is_disabled: true } });
}

export async function handleTaskCallback(env, cb, cfg) {
  const chat = cb.message.chat;
  const user = cb.from;
  const admin = await isAdmin(env, user.id);
  const prefs = await getUserPrefs(env, user.id).catch(() => null);
  const lang = resolveUserLang(prefs, user.language_code, cfg.lang.default);
  const fa = lang.startsWith("fa");
  const gate = await evaluateAccess(env, { user, chat, cfg, admin, lang });
  if (!gate.allowed || (chat.type !== "private" && cfg.group_mode === "off")) return;
  const edit = ({ text, reply_markup }) => editMessageText(env, chat.id, cb.message.message_id, text, {
    reply_markup, link_preview_options: { is_disabled: true }
  }).catch(e => { if (!/message is not modified/i.test(e.message)) throw e; });
  const page = /^u:tasks(?::page:(\d{1,6}))?$/.exec(cb.data);
  if (page) return edit(await taskPage(env, chat.id, user.id, admin, fa, Number(page[1] || 0)));
  const action = /^u:tasks:(10|60|ask|cancel):(\d+):(\d+):(\d{1,6})$/.exec(cb.data);
  if (!action) return;
  const [, op, id, expectedAt, index] = action;
  const target = { id: Number(id), expectedAt: Number(expectedAt), chatId: chat.id, userId: user.id, admin };
  const stale = () => answerCallback(env, cb.id, fa
    ? "این کار تغییر کرده یا اجازهٔ ویرایشش را نداری. /tasks را بزن."
    : "Task changed or unavailable to you. Open /tasks again.", true);
  if (op === "ask") {
    const task = await env.DB.prepare(
      `SELECT payload FROM tasks WHERE id=? AND chat_id=? AND run_at=? AND (user_id=? OR ?=1)
       AND status IN ('pending','running')`
    ).bind(target.id, chat.id, target.expectedAt, user.id, admin ? 1 : 0).first();
    if (!task) return stale();
    const p = jsonTry(task.payload, {}) || {};
    const body = fa ? `کار #${id} و تمام تکرارهایش لغو شود؟` : `Cancel task #${id} and all future runs?`;
    return edit({
      text: body + "\n" + escHtml(String(p.message || p.goal || "").slice(0, 160)),
      reply_markup: { inline_keyboard: [[
        button(fa ? "بله، لغو شود" : "Yes, cancel", `cancel:${id}:${expectedAt}:${index}`),
        button(fa ? "بازگشت" : "Go back", "page:" + index)
      ]] }
    });
  }
  const changed = op === "cancel"
    ? await cancelTask(env, target)
    : await postponeTask(env, { ...target, minutes: Number(op) });
  if (!changed) return stale();
  const result = await taskPage(env, chat.id, user.id, admin, fa, Number(index));
  const notice = op === "cancel"
    ? (fa ? `کار #${id} لغو شد.` : `Cancelled #${id}.`)
    : (fa ? `کار #${id} به اندازهٔ ${op} دقیقه عقب افتاد.` : `Postponed #${id} by ${op} minutes.`);
  return edit({ ...result, text: "✅ " + notice + "\n\n" + result.text });
}

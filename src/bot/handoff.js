import { randomBytes } from "node:crypto";
import { botIdentity } from "../lib/channels.js";
import { getSnapshot } from "../lib/settings.js";
import { answerCallback, answerGuestQuery, editMessageText, sendRawText } from "../lib/tg.js";
import { hitToolBudget } from "../lib/users.js";
import { now } from "../lib/util.js";
import { dispatchMedia, mediaPeer, mediaWire, parseMedia } from "./media.js";

async function showCard(env, userId, token, payload) {
  const fa = payload.lang.startsWith("fa");
  const prompt = payload.media
    ? (fa ? `این درخواست را برای @${payload.media.peer} بفرستم و نتیجه را همین‌جا تحویل بدهم؟`
      : `Send this request to @${payload.media.peer} and deliver the result here?`)
    : (fa ? "پیام مهمان را در همین پیوی دریافت می‌کنی؟" : "Receive the guest message here in private?");
  const preview = payload.media ? payload.media.wire : payload.summary;
  const card = await sendRawText(env, userId, prompt + "\n\n" + preview, {
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[
      { text: fa ? "تأیید" : "Confirm", callback_data: "handoff:yes:" + token },
      { text: fa ? "لغو" : "Cancel", callback_data: "handoff:no:" + token }
    ]] }
  });
  await env.DB.prepare("UPDATE private_handoffs SET card_id=? WHERE token=? AND user_id=?")
    .bind(card.message_id, token, userId).run();
}

// A guest update gives no right to send into its chat, even if type=private.
// Return a fixed, non-sensitive receipt for the single answerGuestQuery.
export async function queuePrivate(env, userId, payload, guest) {
  const token = randomBytes(16).toString("hex");
  const fa = payload.lang.startsWith("fa");
  await env.DB.prepare("INSERT INTO private_handoffs(token,user_id,payload,expires) VALUES (?,?,?,?)")
    .bind(token, userId, JSON.stringify(payload), now() + 600).run();
  try {
    await showCard(env, userId, token, payload);
    return { html: fa ? "درخواست تأیید را به پیوی‌ات فرستادم. تا ۱۰ دقیقه فرصت داری." : "Check your DMs to confirm within 10 minutes." };
  } catch (e) {
    if (!guest) {
      await env.DB.prepare("DELETE FROM private_handoffs WHERE token=?").bind(token).run();
      throw e;
    }
    const me = await botIdentity(env);
    const url = me?.username && `https://t.me/${me.username}?start=dm_${token}`;
    return {
      html: fa ? "پیوی بات را باز کن و تا ۱۰ دقیقه روی Start بزن تا درخواست را تأیید کنی." : "Open the bot and press Start within 10 minutes to review the request.",
      replyMarkup: url ? { inline_keyboard: [[{ text: fa ? "ادامه در پیوی" : "Continue in private", url }]] } : undefined
    };
  }
}

export async function resumePrivate(env, msg, token, lang) {
  const row = await env.DB.prepare("UPDATE private_handoffs SET card_id=-1 WHERE token=? AND user_id=? AND expires>? AND card_id IS NULL RETURNING payload")
    .bind(token, msg.from.id, now()).first();
  if (!row) return sendRawText(env, msg.from.id, lang.startsWith("fa") ? "این لینک معتبر نیست یا قبلاً باز شده." : "Invalid, expired or already opened link.");
  try {
    await showCard(env, msg.from.id, token, JSON.parse(row.payload));
  } catch (e) {
    await env.DB.prepare("UPDATE private_handoffs SET card_id=NULL WHERE token=? AND card_id=-1").bind(token).run();
    throw e;
  }
}

export async function confirmPrivate(env, cb, deliverDM) {
  const [, choice, token] = cb.data.split(":");
  const userId = cb.from?.id;
  if (!userId || cb.from.is_bot || cb.message?.chat?.type !== "private" || cb.message.chat.id !== userId ||
      !["yes", "no"].includes(choice) || !/^[a-f0-9]{32}$/.test(token)) return;
  const { config, admin_id } = await getSnapshot(env);
  if (config.tools.telegram === false || (userId !== admin_id && (config.maintenance || config.access_mode === "admin_only"))) return;
  // DELETE ... RETURNING atomically claims the decision across duplicate taps.
  const row = await env.DB.prepare(`DELETE FROM private_handoffs WHERE token=? AND user_id=? AND card_id=? AND expires>?
    AND EXISTS (SELECT 1 FROM users WHERE user_id=? AND status='active') RETURNING payload`)
    .bind(token, userId, cb.message.message_id, now(), userId).first();
  if (!row) return answerCallback(env, cb.id, cb.from.language_code === "fa" ? "منقضی یا استفاده شده" : "Expired or already used");
  await answerCallback(env, cb.id).catch(() => {});
  const payload = JSON.parse(row.payload);
  const fa = payload.lang.startsWith("fa");
  let status = fa ? "لغو شد." : "Cancelled.";
  if (choice === "yes") {
    const ok = await (payload.media ? dispatchMedia(env, userId, payload.media) : deliverDM(env, userId, payload.dm)).catch(() => false);
    if (!ok) status = fa ? "ارسال انجام نشد." : "Delivery failed.";
    else if (payload.media) status = fa ? "درخواست ارسال شد. منتظر پاسخ بات رسانه هستم." : "Request sent. Waiting for the media bot.";
    else status = fa ? "پیام تحویل شد." : "Delivered.";
  }
  await editMessageText(env, userId, cb.message.message_id, status).catch(() => {});
}

// Run before the LLM. No prompt, chat ID, user profile or Telegram message
// is forwarded to the peer. The card displays exactly what will be shared.
export async function tryMedia(env, msg, lang, cfg, admin) {
  if (cfg.tools.telegram === false) return false;
  const text = msg.text || msg.caption || "";
  const quoted = msg.reply_to_message?.text || msg.reply_to_message?.caption || "";
  const link = quoted.match(/https?:\/\/(?:www\.|m\.)?instagram\.com\/[^\s]+/i);
  const request = parseMedia(text + (link && !/https?:\/\//i.test(text) && !/^\/(track|lyrics)\b/i.test(text) ? " " + link[0] : ""));
  if (!request) return false;
  const peer = await mediaPeer(env);
  if (!peer && !/^\/(?:reel|track|lyrics|identify)\b/i.test(text)) return false;
  const fa = lang.startsWith("fa");
  const guest = !!msg.guest_query_id;
  let receipt;
  if (!peer) {
    receipt = { html: fa ? "بات رسانه در دسترس نیست. تنظیمات JINX_MEDIA_BOT را بررسی کن." : "Media bot unavailable. Check JINX_MEDIA_BOT." };
  } else if (request.invalid) {
    receipt = { html: fa ? "یک لینک ریلز یا نام آهنگ بفرست. نمونه‌ها\n/reel URL\n/identify URL\n/track Placebo\n/lyrics Placebo" :
      "Send one Instagram link or a track title.\n/reel URL\n/identify URL\n/track Placebo\n/lyrics Placebo" };
  } else if (!(await hitToolBudget(env, msg.from.id, admin)).ok) {
    receipt = { html: fa ? "سهمیهٔ ابزارها تمام شده." : "Daily tool limit reached." };
  } else {
    const media = { ...request, peer, lang, wire: mediaWire(env, request) };
    receipt = await queuePrivate(env, msg.from.id, { lang, media }, guest);
    if (!guest) return true;
  }
  if (guest) await answerGuestQuery(env, msg.guest_query_id, { title: cfg.persona.name, ...receipt });
  else await sendRawText(env, msg.from.id, receipt.html);
  return true;
}

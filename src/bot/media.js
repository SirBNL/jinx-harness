import { botIdentity } from "../lib/channels.js";
import { sendRawText, tg } from "../lib/tg.js";
import { now } from "../lib/util.js";
import { getSnapshot } from "../lib/settings.js";
import { logEvent } from "../lib/log.js";

const actions = ["reel", "identify", "track", "lyrics"];
const link = /https?:\/\/(?:www\.|m\.)?instagram\.com\/(reels?|p|tv)\/([a-z0-9_-]{1,100})(?=\/|[?#\s،؟.,)]|$)/i;

// Only a canonical public link or a short title can leave Jinx. Never derive
// the peer, commands or destination user from a model/tool response.
export function parseMedia(text) {
  const clean = text.trim().replace(/^@[a-z0-9_]+\s+/i, "").replace(/\s+@[a-z0-9_]+$/i, "")
    .replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/‌/g, " ").trim();
  const cmd = clean.match(/^\/(reel|identify|track|lyrics)(?:@\w+)?(?:\s+|$)/i);
  if (!cmd && clean.startsWith("/")) return null;
  let kind = cmd?.[1].toLowerCase();
  const url = clean.match(link);
  if (url) {
    if (!kind && /اسم (?:این )?(?:آهنگ|اهنگ|موزیک|ترک)|چه (?:آهنگ|موزیک)|(?:آهنگ|اهنگ|موزیک|ترک).*?(?:چیه|پیدا|تشخیص|کیه)|identify|what(?:'s| is)? (?:the )?(?:song|music|track)|shazam/i.test(clean)) kind = "identify";
    if (!kind && (/دانلود|بفرست|بگیر|download|send (?:me )?(?:the |this )?(?:video|reel)/i.test(clean) || clean.startsWith(url[0]) && !/\s/.test(clean))) kind = "reel";
    if (!kind) return null;
    if (!["reel", "identify"].includes(kind) || (clean.match(/https?:\/\//ig) || []).length !== 1) return { invalid: true };
    return { kind, query: `https://www.instagram.com/${url[1].toLowerCase() === "reels" ? "reel" : url[1].toLowerCase()}/${url[2]}/` };
  }
  let query = clean.slice(cmd?.[0].length || 0).trim();
  if (!kind) {
    query = query.replace(/^(?:(?:لطفا[ً]?|برام|می شه|میشه|برو|می ?خوام|please|can you)\s+)+/i, "");
    const lyrics = /^(?:لیریکس?(?: آهنگ| ترک)?|متن (?:آهنگ|اهنگ|ترانه|موزیک|ترک)|(?:send me |get me |find )?lyrics(?: for| of)?)\s+/i;
    const track = /^(?:(?:دانلود|فایل)\s+)?(?:آهنگ|اهنگ|موزیک|ترک)\s+|^(?:send|download|play|find|get) (?:me )?(?:the )?(?:track|song)\s+/i;
    if (lyrics.test(query)) {
      kind = "lyrics";
      query = query.replace(lyrics, "").replace(/^(?:آهنگ|اهنگ|ترک|موزیک)\s+/, "");
    } else if (track.test(query) && /می ?خوام|بفرست|بده|دانلود|پیدا کن|\b(?:send|download|play|find|get) /i.test(clean)) {
      kind = "track";
      query = query.replace(track, "");
    } else return null;
    query = query.replace(/(?:\s+(?:رو|را|برام|واسم|لطفا|بفرست|بفرستی|بده|بگو|می ?خوام|دانلود کن|پیدا کن|please))+[.؟!]*$/i, "").trim();
  }
  if (!["track", "lyrics"].includes(kind) || !query || query.length > 200 ||
      /[\x00-\x1f\u202a-\u202e\u2066-\u2069@]|^\/|:\/\//.test(query)) return { invalid: true };
  return { kind, query };
}

export async function mediaPeer(env) {
  if (env.JINX_MEDIA_BOT === "off") return null;
  const me = await botIdentity(env);
  // Other self-hosted instances must opt in to sharing with a third party.
  const peer = String(env.JINX_MEDIA_BOT ?? (me?.username?.toLowerCase() === "jinxagent" ? "forjinxfbot" : ""))
    .trim().replace(/^@/, "").toLowerCase();
  if (!me || !/^[a-z][a-z0-9_]{3,31}$/.test(peer) || peer === me.username.toLowerCase() ||
      (env.JINX_MEDIA_BOT_ID && !/^[1-9]\d{0,15}$/.test(env.JINX_MEDIA_BOT_ID))) return null;
  return peer;
}

export function mediaWire(env, { kind, query }) {
  // Plain title/link matches search bots. Commands require helper support.
  return env.JINX_MEDIA_PROTOCOL === "commands" || ["lyrics", "identify"].includes(kind)
    ? `/${kind} ${query}` : query;
}

async function canReceive(env, id) {
  const { config, admin_id } = await getSnapshot(env);
  if (config.tools.telegram === false || (id !== admin_id && (config.maintenance || config.access_mode === "admin_only"))) return false;
  const user = await env.DB.prepare("SELECT status FROM users WHERE user_id = ?").bind(id).first();
  return user?.status === "active";
}

function manual(env, row, reason) {
  const fa = row.lang.startsWith("fa");
  return sendRawText(env, row.user_id, reason, {
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[
      { text: fa ? "کپی جست‌وجو" : "Copy query", copy_text: { text: row.query } },
      { text: "@" + row.peer, url: "https://t.me/" + row.peer }
    ]] }
  });
}

export async function dispatchMedia(env, userId, request) {
  const { peer, kind, query, lang } = request;
  if (!actions.includes(kind) || request.wire !== mediaWire(env, request) || peer !== await mediaPeer(env) || !await canReceive(env, userId)) return false;
  const fa = lang.startsWith("fa");
  try {
    // Resolve a configured pin before sharing the query. A username may be
    // reassigned. Send to the checked numeric ID when pinning is enabled.
    let target = "@" + peer;
    if (env.JINX_MEDIA_BOT_ID) {
      const pinned = Number(env.JINX_MEDIA_BOT_ID);
      if (!Number.isSafeInteger(pinned) || pinned === userId) throw new Error("Invalid peer ID");
      const chat = await tg(env, "getChat", { chat_id: pinned });
      if (chat.type !== "private" || chat.id !== pinned || chat.username?.toLowerCase() !== peer) throw new Error("Peer mismatch");
      target = pinned;
    }
    const sent = await sendRawText(env, target, request.wire);
    const id = sent?.chat?.id;
    if (sent?.chat?.type !== "private" || !id || !sent.message_id ||
        (env.JINX_MEDIA_BOT_ID && String(id) !== env.JINX_MEDIA_BOT_ID)) throw new Error("Unexpected media peer");
    await env.DB.prepare(`INSERT INTO media_requests(peer_id,message_id,user_id,kind,query,peer,lang,expires)
      VALUES (?,?,?,?,?,?,?,?)`).bind(id, sent.message_id, userId, kind, query, peer, lang, now() + 120).run();
    return true;
  } catch (e) {
    await logEvent(env, { type: "media_send_error", actor: userId, detail: { code: e.code || "dispatch" } });
    if (env.JINX_MEDIA_BOT_ID) return false;
    await manual(env, { ...request, user_id: userId }, fa
      ? "ارتباط با بات رسانه برقرار نشد. می‌تونی مستقیم امتحان کنی."
      : "Could not reach the media bot. You can try it directly.").catch(() => {});
    return false;
  }
}

// A Telegram reply is the correlation key. Guessing by recency can leak one
// user's result to another even when only one request is currently pending.
export async function handleMediaReply(env, msg) {
  const id = msg.from?.id;
  const replyId = msg.reply_to_message?.message_id;
  if (!msg.from?.is_bot || msg.chat?.type !== "private" || msg.chat.id !== id || !replyId ||
      msg.forward_origin || msg.has_protected_content || msg.via_bot) return;
  const row = await env.DB.prepare("SELECT * FROM media_requests WHERE peer_id=? AND message_id=? AND expires>?")
    .bind(id, replyId, now()).first();
  if (!row || row.peer !== msg.from.username?.toLowerCase() || row.peer !== await mediaPeer(env) ||
      (env.JINX_MEDIA_BOT_ID && String(id) !== env.JINX_MEDIA_BOT_ID) || !await canReceive(env, row.user_id)) return;

  const menu = msg.reply_markup?.inline_keyboard?.flat().filter(b => b.callback_data);
  const text = msg.text?.trim();
  const audio = row.kind === "track" && (msg.audio || msg.document?.mime_type?.startsWith("audio/"));
  const video = row.kind === "reel" && (msg.video || msg.document?.mime_type?.startsWith("video/"));
  const answer = ["lyrics", "identify"].includes(row.kind) && text && !menu?.length &&
    !/^(?:searching|processing|please wait|در حال|صبر کن|🔍|⏳)/i.test(text);
  if (!audio && !video && !answer && !menu?.length) return;
  const claim = await env.DB.prepare("DELETE FROM media_requests WHERE peer_id=? AND message_id=? AND expires>?")
    .bind(id, replyId, now()).run();
  if (!claim.meta.changes) return;
  const fa = row.lang.startsWith("fa");
  try {
    if (audio || video) {
      // Reuse only the file ID received by this bot. No ads or foreign callbacks.
      const field = msg.audio ? "audio" : msg.video ? "video" : "document";
      const method = { audio: "sendAudio", video: "sendVideo", document: "sendDocument" }[field];
      await tg(env, method, { chat_id: row.user_id, [field]: msg[field].file_id });
    } else if (answer) {
      await sendRawText(env, row.user_id, text, { link_preview_options: { is_disabled: true } });
    } else {
      const choices = menu.slice(0, 5).map(b => String(b.text).slice(0, 100)).join("\n");
      await manual(env, row, (fa
        ? "بات رسانه منوی انتخاب فرستاد. جست‌وجو را کپی کن و در خود بات نتیجه یا Lyrics را انتخاب کن."
        : "The media bot returned a menu. Copy the query and choose the result or Lyrics in that bot.") + "\n\n" + choices);
    }
  } catch {
    await manual(env, row, fa ? "تحویل نتیجه انجام نشد." : "Result delivery failed.").catch(() => {});
  }
}

export async function expireDeliveries(env) {
  await env.DB.prepare("DELETE FROM private_handoffs WHERE expires<=?").bind(now()).run();
  const expired = await env.DB.prepare("SELECT * FROM media_requests WHERE expires<=? ORDER BY expires LIMIT 20").bind(now()).all();
  for (const row of expired.results) {
    const removed = await env.DB.prepare("DELETE FROM media_requests WHERE peer_id=? AND message_id=?").bind(row.peer_id, row.message_id).run();
    if (removed.meta.changes && await canReceive(env, row.user_id) && row.peer === await mediaPeer(env)) {
      await manual(env, row, row.lang.startsWith("fa")
        ? "پاسخ قابل تطبیق از بات رسانه نرسید. می‌تونی مستقیم امتحان کنی."
        : "No matching reply arrived from the media bot. You can try it directly.").catch(() => {});
    }
  }
}

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/channels.js

import { getChat, getChatMember, getMe } from "./tg.js";
import { JinxSec } from "../security/jinx-sec.js";

async function botIdentity(env) {
  const tokenId = Number(String(env.BOT_TOKEN || "").split(":")[0]);
  if (identCache && (!tokenId || identCache.ident.id === tokenId) && Date.now() - identCache.at < 6e4 && identCache.ident) return identCache.ident;
  let ident = null;
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'bot_username'").first();
    if (r?.value) {
      const v = JSON.parse(r.value);
      if (v?.id && (!tokenId || Number(v.id) === tokenId)) ident = { id: Number(v.id), username: String(v.username || "") };
    }
  } catch {
  }
  if (!ident?.id) {
    try {
      const me = await getMe(env);
      if (me?.id) {
        ident = { id: Number(me.id), username: String(me.username || "") };
        await env.DB.prepare(
          `INSERT INTO settings (key, value) VALUES ('bot_username', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        ).bind(JSON.stringify({ id: ident.id, username: ident.username })).run();
      }
    } catch {
    }
  }
  identCache = ident ? { at: Date.now(), ident } : null;
  return ident;
}
function bustChannelCache() {
  identCache = null;
}
async function botMembershipIn(env, chatId) {
  const me = await botIdentity(env);
  if (!me?.id) return null;
  try {
    const m = await getChatMember(env, chatId, me.id);
    if (!m?.status) return null;
    const r = m;
    return {
      status: String(m.status),
      rights: {
        status: String(m.status),
        is_anonymous: !!r.is_anonymous,
        can_post_messages: r.can_post_messages !== false,
        can_edit_messages: !!r.can_edit_messages,
        can_delete_messages: !!r.can_delete_messages,
        can_pin_messages: !!r.can_pin_messages,
        can_invite_users: !!r.can_invite_users,
        can_change_info: !!r.can_change_info,
        can_promote_members: !!r.can_promote_members,
        can_restrict_members: !!r.can_restrict_members,
        can_manage_video_calls: !!r.can_manage_video_calls
      }
    };
  } catch {
    return null;
  }
}
async function userAuthorityOver(env, chatId, userId) {
  if (!userId) return null;
  try {
    const m = await getChatMember(env, chatId, userId);
    if (m?.status === "creator") return "creator";
    if (m?.status === "administrator") return "administrator";
    return null;
  } catch {
    return null;
  }
}
var liveAuthCache = /* @__PURE__ */ new Map();
async function liveAuthorityStillValid(env, chatId, userId, { fresh = false } = {}) {
  if (!userId) return { ok: false, at: 0 };
  const key = chatId + ":" + userId;
  const nowMs = Date.now();
  const ttlMs = Math.max(0, Number(env.JINX_LIVE_AUTH_TTL_MS ?? 45e3));
  const hit = liveAuthCache.get(key);
  if (!fresh && hit && hit.ok && nowMs - hit.at < ttlMs) return hit;
  const ok = await userAuthorityOver(env, chatId, userId) !== null;
  const rec = { ok, at: nowMs };
  if (liveAuthCache.size > 512) liveAuthCache.clear();
  liveAuthCache.set(key, rec);
  return rec;
}
async function ensureManageable(env, chatId, userId, isOwner, need, options) {
  const bot = await botMembershipIn(env, chatId);
  if (!bot) {
    return { ok: false, error: `I am not a member of chat ${chatId} (or it is not visible to me), so I cannot act on it.` };
  }
  if (bot.status !== "administrator" && bot.status !== "member") {
    return { ok: false, error: `I am not an administrator in that chat (status: ${bot.status}) \u2014 the user must add me there and promote me first.` };
  }
  const flag = RIGHT_FLAG[need];
  const isAdmin2 = bot.status === "administrator";
  const postOk = need === "post" ? isAdmin2 ? bot.rights.can_post_messages !== false : bot.status === "member" : true;
  if (need !== "post" && !isAdmin2) {
    return { ok: false, error: `This action needs administrator rights in that chat; my status there is only "${bot.status}".` };
  }
  if (need !== "post" && !bot.rights[flag]) {
    return { ok: false, error: `I am an admin there, but the "${need}" right is switched OFF for me \u2014 ask the user to enable it in the chat's admin settings.` };
  }
  if (need === "post" && !postOk) {
    return { ok: false, error: `I cannot post there: the "post messages" right is switched OFF for me \u2014 ask the user to enable it in the channel's admin settings.` };
  }
  // v2.1.1 security: no god-bypass — the bot admin gets channel authority
  // only through the same doors as everyone else (ACL or live ownership),
  // unless the operator explicitly opts back in with JINX_ADMIN_ALL_CHATS=1.
  const adminOverride = /^(1|true|yes)$/i.test(String(env.JINX_ADMIN_ALL_CHATS || ""));
  if (!isOwner || !adminOverride) {
    const secAuth = await JinxSec.chatAuthority(env, chatId, userId);
    const registered = secAuth !== null || await JinxSec.chatRegistered(env, chatId);
    if (registered) {
      const needManage = need !== "post";
      const levelOk = secAuth === "owner" || secAuth === "grant-admin" || (!needManage && secAuth === "grant-poster");
      if (!levelOk) {
        return {
          ok: false,
          error: `Backend access list: user ${userId} is not authorized for ${needManage ? "managing" : "posting to"} chat ${chatId}. Only the person who added the bot to this chat, or someone they explicitly granted access to, may direct it.`
        };
      }
      const live = await liveAuthorityStillValid(env, chatId, userId, options);
      if (!live.ok) {
        return {
          ok: false,
          error: `Live check failed: user ${userId} is registered for chat ${chatId} in the backend access list, but Telegram no longer lists them as a creator/administrator of that chat. Tell the user their admin status in that chat was revoked or lost; they must be re-promoted by the channel owner (or the channel owner must /claim it and re-grant access).`
        };
      }
      return { ok: true, bot, user_status: secAuth };
    }
    const authority = await userAuthorityOver(env, chatId, userId);
    if (!authority) {
      return {
        ok: false,
        error: `The requesting user (id ${userId}) is not a creator/administrator of chat ${chatId}, so I must not act on it on their behalf. Only someone who manages that chat may direct me there \u2014 say so to the user.`
      };
    }
    return { ok: true, bot, user_status: authority };
  }
  return { ok: true, bot, user_status: "owner-override" };
}
async function knownChannels(env, limit = 12) {
  const r = await env.DB.prepare(
    `SELECT chat_id, title, username, status FROM chats WHERE type = 'channel' ORDER BY (status = 'active') DESC, chat_id LIMIT ?`
  ).bind(limit).all();
  return (r.results || []).map((c) => ({ chat_id: c.chat_id, title: c.title ?? null, username: c.username ?? null, status: c.status || "active" }));
}
async function resolveChatRef(env, ref) {
  const s = String(ref || "").trim();
  if (!s) return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^@\w{3,64}$/.test(s) || /^https?:\/\/t\.me\//i.test(s)) {
    const handle = s.replace(/^https?:\/\/t\.me\//i, "").replace(/^@/, "").split("?")[0];
    try {
      const info = await getChat(env, "@" + handle);
      if (info?.id) return Number(info.id);
    } catch {
    }
    const row = await env.DB.prepare("SELECT chat_id FROM chats WHERE username = ?").bind(handle).first();
    if (row) return row.chat_id;
    return null;
  }
  return null;
}
var identCache = null;
var RIGHT_FLAG = {
  post: "can_post_messages",
  edit: "can_edit_messages",
  delete: "can_delete_messages",
  pin: "can_pin_messages",
  change_info: "can_change_info",
  invite: "can_invite_users"
};

export {
  botIdentity,
  botMembershipIn,
  bustChannelCache,
  ensureManageable,
  knownChannels,
  liveAuthorityStillValid,
  resolveChatRef,
  userAuthorityOver
};

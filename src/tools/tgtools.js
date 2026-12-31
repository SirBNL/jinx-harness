// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/tgtools.js

import { botMembershipIn, ensureManageable, knownChannels, liveAuthorityStillValid, resolveChatRef, userAuthorityOver } from "../lib/channels.js";
import { getAdminId } from "../lib/settings.js";
import { premiumMap, resolveSlot } from "../lib/slots.js";
import { deleteMessage, editMessageText, editMessageWidgetData, editSharedWidgetData, getChat, pinChatMessage, sendMessage, sendWidget, setChatDescription, setChatTitle, unpinAllChatMessages, unpinChatMessage } from "../lib/tg.js";
import { upsertChat } from "../lib/users.js";
import { escHtml } from "../lib/util.js";
import { getWidgetTemplate, templateCatalog } from "../lib/widget-templates.js";
import { JinxSec } from "../security/jinx-sec.js";

async function widgetSizeCheck(html) {
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > 32768) {
    return { ok: false, bytes, problem: `HTML is ${bytes} bytes \u2014 the hard limit is 32768. Cut it down (drop data: images, shorten markup, fewer elements).` };
  }
  try {
    const zlib = await import("node:zlib");
    const compressed = zlib.deflateSync(Buffer.from(html, "utf8"), { level: 9 }).length;
    if (compressed > 4096) {
      return {
        ok: false,
        bytes,
        compressed,
        problem: `Compressed size ${compressed} bytes > 4096 (Telegram compresses with zlib level 9 and refuses anything over 4 KB \u2014 that is \u224812-20 KB of ordinary markup). Trim at least ${compressed - 3800} bytes: drop data: images (they barely compress), shorten class names, remove repeated inline styles, delete unused elements. Re-send after cutting \u2014 the tool re-checks.`
      };
    }
    return { ok: true, bytes, compressed };
  } catch {
    return { ok: true, bytes };
  }
}
async function canTarget(ctx, chatId) {
  if (chatId === ctx.chat.id) return true;
  const admin = await getAdminId(ctx.env);
  if (admin && chatId === admin) return true;
  const known = await ctx.env.DB.prepare("SELECT chat_id, type FROM chats WHERE chat_id = ?").bind(chatId).first();
  if (!known) return false;
  // v2.1.1 security: the bot admin is NOT a bypass for channels/groups —
  // channels other people own are off-limits to everyone who does not
  // manage them (JINX_ADMIN_ALL_CHATS=1 restores operator god-mode).
  const groupish = known.type === "channel" || known.type === "group" || known.type === "supergroup";
  const adminOverride = /^1|true|yes$/i.test(String(ctx.env.JINX_ADMIN_ALL_CHATS || ""));
  if (ctx.admin && (!groupish || adminOverride)) {
    return true;
  }
  const secAuth = await JinxSec.chatAuthority(ctx.env, chatId, ctx.user?.id ?? 0);
  if (secAuth) {
    if (ctx.admin && !groupish) return true;
    // v2.1.1 security: registered authority is re-verified LIVE — losing
    // creator/admin status in that chat revokes access immediately.
    return (await liveAuthorityStillValid(ctx.env, chatId, ctx.user?.id ?? 0)).ok;
  }
  if (await JinxSec.chatRegistered(ctx.env, chatId)) return false;
  return await userAuthorityOver(ctx.env, chatId, ctx.user?.id ?? 0) !== null;
}
// Include the original private dialogue in interactive answers. Telegram
// limits callback_data to 64 bytes, including any multibyte characters.
function scopedData(thread, data) {
  let result = thread ? "sq:" + thread.id + ":" : "";
  for (const char of data) {
    if (Buffer.byteLength(result + char) > 64) break;
    result += char;
  }
  return result;
}
async function buildButtons(ctx, buttons, chatId) {
  const lib = await premiumMap(ctx.env);
  const rows2 = [];
  let count2 = 0;
  for (const rowSpec of Array.isArray(buttons) ? buttons : [buttons]) {
    if (count2 >= 20) break;
    const row = [];
    for (const b of Array.isArray(rowSpec) ? rowSpec : [rowSpec]) {
      if (!b || typeof b !== "object" || !b.text || count2 >= 20) continue;
      const data = String(b.data || b.callback_data || "").slice(0, 64);
      if (/^(?:st|sq|a|s|u|x|handoff):/.test(data)) continue;
      const url = b.url ? String(b.url) : void 0;
      if (url && !/^https?:\/\/\S+$/i.test(url)) continue;
      if (!data && !url && !b.web_app) continue;
      let iconId;
      if (b.icon_slot) iconId = (await resolveSlot(ctx.env, String(b.icon_slot))).customEmojiId ?? void 0;
      else if (b.icon) iconId = lib.get(String(b.icon)) ?? void 0;
      const btn = { text: String(b.text).slice(0, 60) };
      if (iconId) btn.icon_custom_emoji_id = iconId;
      if (b.style && ["danger", "success", "primary"].includes(String(b.style))) btn.style = String(b.style);
      if (url) btn.url = url;
      else btn.callback_data = scopedData(chatId === ctx.chat.id ? ctx.studio : null, data);
      row.push(btn);
      count2++;
      if (row.length >= 4) break;
    }
    if (row.length) rows2.push(row);
  }
  return rows2.length ? { inline_keyboard: rows2 } : void 0;
}
var tgTools = [
  {
    meta: {
      name: "send_message",
      group: "telegram",
      emoji: "\u2709\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "send_message",
          description: 'Proactively send a message to a chat (HTML parse mode). Allowed targets: the current chat, the admin, the other private chats of the bot owner, or a channel/group the REQUESTING USER manages (verified live on every call). The bot owner is NOT a bypass for channels: unless the operator set JINX_ADMIN_ALL_CHATS=1, the owner must manage the target channel just like anyone else \u2014 if a tool result says not allowed, tell the user plainly and do not retry. This is also how you POST to a channel. Use for scheduled/autonomous outputs and admin notifications \u2014 NOT for spam. Optional "buttons" adds an interactive inline keyboard: an array of rows, each row an array of {text, data (callback key, \u226464 bytes), url?, style? ("danger"|"success"|"primary"), icon_slot? or icon? (premium emoji)}; pressing a data-button wakes you with a [button] event, so use this for actionable notifications.',
          parameters: {
            type: "object",
            properties: {
              chat_id: { type: "integer" },
              text: { type: "string", description: "Message text (HTML parse mode)" },
              buttons: {
                type: "array",
                description: 'Rows of buttons, e.g. [[{text:"Open",url:"https://\u2026"},{text:"Run",data:"calc:run",style:"success"}]]',
                items: { type: "object" }
              }
            },
            required: ["chat_id", "text"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const chatId = Number(args.chat_id);
      const text = String(args.text || "");
      if (!chatId || !text) return { error: "chat_id and text required" };
      if (!await canTarget(ctx, chatId)) {
        return { error: "Not allowed: this user does not manage the target chat. A channel or group may only be messaged by its live creator/administrator or by someone on the backend access list of that chat. Tell the user they must own or manage that chat (or be granted access) before you can post there." };
      }
      let reply_markup;
      if (args.buttons) {
        reply_markup = await buildButtons(ctx, args.buttons, chatId);
        if (!reply_markup) return { error: "buttons present but none valid \u2014 each needs {text, data|url}." };
      }
      try {
        const msg = await sendMessage(ctx.env, chatId, text, { parse_mode: "HTML", ...reply_markup ? { reply_markup } : {} });
        return { sent: true, message_id: msg?.message_id ?? null, chat_id: chatId, buttons: reply_markup ? "attached" : "none" };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
  },
  {
    meta: {
      name: "ask_user",
      group: "telegram",
      emoji: "\u2753",
      spec: {
        type: "function",
        function: {
          name: "ask_user",
          description: "Ask the user a CLARIFYING question with tappable option buttons, then END YOUR TURN and wait. Use ONLY when the request is genuinely ambiguous AND a wrong guess would waste a lot of work (two very different deliverables, missing critical parameter). Do NOT use it when a reasonable default exists \u2014 state your assumption and proceed. When the user picks an option you receive a [button] event with the chosen text; a typed reply works too.",
          parameters: {
            type: "object",
            properties: {
              question: { type: "string", description: "The question, short and concrete (plain text, no HTML)" },
              options: {
                type: "array",
                description: '2-6 tappable answer options, e.g. ["\u0641\u0642\u0637 \u0645\u062A\u0646", "\u0641\u0627\u06CC\u0644 PDF", "\u0647\u0631 \u062F\u0648"]',
                items: { type: "string" }
              }
            },
            required: ["question", "options"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot use ask_user \u2014 make a sensible assumption instead and note it in the answer." };
      }
      const question = String(args.question || "").trim().slice(0, 600);
      const options = (Array.isArray(args.options) ? args.options : []).map((o) => String(o || "").trim().slice(0, 60)).filter(Boolean).slice(0, 6);
      if (!question) return { error: "question required" };
      if (options.length < 2) return { error: 'Pass 2-6 options (a yes/no question needs ["\u0628\u0644\u0647","\u062E\u06CC\u0631"]).' };
      const seed = ctx.state.askSeq = (ctx.state.askSeq || 0) + 1;
      const rows2 = [options.map((text, i) => ({ text, callback_data: scopedData(ctx.studio, `q:${seed}:${i}`) }))];
      try {
        await sendMessage(ctx.env, ctx.chat.id, `\u2753 <b>${escHtml(question)}</b>`, {
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: rows2 },
          link_preview_options: { is_disabled: true }
        });
        return {
          asked: true,
          options,
          note: "Question delivered with option buttons. END THIS TURN NOW \u2014 reply with at most one short sentence (or an empty wrap-up), no more tools. When the user picks an option you get a [button] event carrying the chosen text; a typed answer arrives as a normal message. Continue the task from there with full context."
        };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
  },
  {
    meta: {
      name: "verify_channel",
      group: "telegram",
      emoji: "\u{1F6E1}",
      spec: {
        type: "function",
        function: {
          name: "verify_channel",
          description: 'Verify the channel-management setup, LIVE against Telegram. Call with NO arguments right after a user says they added you to their channel and made you admin: it returns every channel I am in (from the chats I know), and for each one: my admin status + full rights there, and whether THE REQUESTING USER is creator/administrator of it (only they may direct me to act on it). Pass chat_id (numeric, e.g. -100\u2026) or username ("@name") to check one specific chat. Report the rights to the user in their language and state exactly what I can and cannot do there yet.',
          parameters: {
            type: "object",
            properties: {
              chat_id: { type: "integer", description: "Optional: one specific chat (channel id, e.g. -100123\u2026)" },
              username: { type: "string", description: "Optional: public @username of the channel" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const userId = ctx.user?.id ?? 0;
      const isOwner = !!ctx.admin;
      let targets;
      const explicit = Number(args.chat_id) || (args.username ? await resolveChatRef(ctx.env, String(args.username)) : 0) || 0;
      if (explicit) {
        let title = null;
        let username = null;
        try {
          const info = await getChat(ctx.env, explicit);
          title = info?.title ?? null;
          username = info?.username ? "@" + info.username : null;
          if (info?.username || info?.title) {
            await upsertChat(ctx.env, { id: explicit, type: info?.type || "channel", title, username: info?.username ?? null }).catch(() => {
            });
          }
        } catch {
        }
        const row = await ctx.env.DB.prepare("SELECT title, username, status FROM chats WHERE chat_id = ?").bind(explicit).first();
        targets = [{ chat_id: explicit, title: title ?? row?.title ?? null, username: username ?? (row?.username ? "@" + row.username : null), status: row?.status || "active", source: "ref" }];
      } else {
        targets = [];
        for (const c of await knownChannels(ctx.env)) {
          const secAuth = isOwner ? "owner-bypass" : await JinxSec.chatAuthority(ctx.env, c.chat_id, userId);
          if (!isOwner && !secAuth && await JinxSec.chatRegistered(ctx.env, c.chat_id)) continue;
          targets.push({ ...c, username: c.username ? "@" + c.username : null, source: "list" });
        }
        if (!targets.length) {
          return {
            channels: [],
            hint: "I am not in any channel yet. The user must open their channel \u2192 Administrators \u2192 Add Admin \u2192 add me (post messages ON at minimum), then tell me here in chat. (Owner: use /panel or just ask me to message a chat I am a member of.)"
          };
        }
      }
      const out = [];
      for (const t of targets.slice(0, 12)) {
        const tSecAuth = await JinxSec.chatAuthority(ctx.env, t.chat_id, userId);
        if (!isOwner && !tSecAuth && await JinxSec.chatRegistered(ctx.env, t.chat_id)) {
          out.push({ chat_id: t.chat_id, title: t.title ?? null, username: null, chat_status: "unknown", you: { status: "restricted", rights: null }, user: { id: userId, authority: null, can_direct_me: false }, note: "no_access: you are not on the backend access list for this chat" });
          continue;
        }
        const bot = await botMembershipIn(ctx.env, t.chat_id);
        let userAuth = tSecAuth;
        if (!userAuth && !(await JinxSec.chatRegistered(ctx.env, t.chat_id))) userAuth = await userAuthorityOver(ctx.env, t.chat_id, userId);
        out.push({
          chat_id: t.chat_id,
          title: t.title,
          username: t.username,
          chat_status: t.status,
          you: bot ? { status: bot.status, rights: bot.rights } : { status: "not_a_member", rights: null },
          user: { id: userId, authority: userAuth, can_direct_me: !!bot && !!userAuth && (await liveAuthorityStillValid(ctx.env, t.chat_id, userId)).ok }
        });
      }
      return {
        checked: out.length,
        channels: out,
        note: "can_direct_me=true \u2192 I may act on that channel at the requesting user's command (posting via send_message, scheduling via set_reminder with chat_id, housekeeping via channel_action), and their authority is re-verified LIVE on every call \u2014 a user who loses creator/admin status in the channel loses access immediately. can_direct_me=false \u2192 the user must be (or become) a live creator/administrator of the channel, or be on that chat's backend access list, then have me re-check."
      };
    }
  },
  {
    meta: {
      name: "channel_action",
      group: "telegram",
      emoji: "\u{1F9F9}",
      spec: {
        type: "function",
        function: {
          name: "channel_action",
          description: "Housekeeping on a channel/group the user manages and where I am admin: pin, unpin, unpin_all, delete, edit (my own posts), set_description, set_title. Each call checks LIVE that I hold the matching admin right AND the user holds authority over the chat \u2014 the result says exactly what is missing when denied.",
          parameters: {
            type: "object",
            properties: {
              chat_id: { type: "integer", description: "The channel/chat id (e.g. -100123\u2026)" },
              action: { type: "string", enum: ["pin", "unpin", "unpin_all", "delete", "edit", "set_description", "set_title"] },
              message_id: { type: "integer", description: "For pin/unpin/delete/edit: the target message id" },
              text: { type: "string", description: "For edit/set_description/set_title: the new text" },
              notify: { type: "boolean", description: "pin: also notify members (default false)" }
            },
            required: ["chat_id", "action"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const chatId = Number(args.chat_id);
      const action = String(args.action || "");
      if (!chatId) return { error: "chat_id required" };
      const needMap = {
        pin: "pin",
        unpin: "pin",
        unpin_all: "pin",
        delete: "delete",
        edit: "edit",
        set_description: "change_info",
        set_title: "change_info"
      };
      const need = needMap[action];
      if (!need) return { error: `Unknown action "${action}". Use pin | unpin | unpin_all | delete | edit | set_description | set_title.` };
      const gate = await ensureManageable(ctx.env, chatId, ctx.user?.id ?? 0, !!ctx.admin, need);
      if (!gate.ok) return { error: gate.error };
      const messageId = Number(args.message_id) || 0;
      const text = args.text != null ? String(args.text) : "";
      try {
        switch (action) {
          case "pin": {
            if (!messageId) return { error: "pin needs message_id" };
            await pinChatMessage(ctx.env, chatId, messageId, !!args.notify);
            return { done: true, action, chat_id: chatId, message_id: messageId };
          }
          case "unpin": {
            await unpinChatMessage(ctx.env, chatId, messageId || void 0);
            return { done: true, action, chat_id: chatId, message_id: messageId || null };
          }
          case "unpin_all": {
            await unpinAllChatMessages(ctx.env, chatId);
            return { done: true, action, chat_id: chatId };
          }
          case "delete": {
            if (!messageId) return { error: "delete needs message_id" };
            await deleteMessage(ctx.env, chatId, messageId);
            return { done: true, action, chat_id: chatId, message_id: messageId };
          }
          case "edit": {
            if (!messageId || !text) return { error: "edit needs message_id and text" };
            await editMessageText(ctx.env, chatId, messageId, text.slice(0, 4e3), { parse_mode: "HTML" });
            return { done: true, action, chat_id: chatId, message_id: messageId };
          }
          case "set_description": {
            await setChatDescription(ctx.env, chatId, text.slice(0, 255) || void 0);
            return { done: true, action, chat_id: chatId, description: text.slice(0, 255) };
          }
          case "set_title": {
            if (!text) return { error: "set_title needs text" };
            await setChatTitle(ctx.env, chatId, text.slice(0, 128));
            return { done: true, action, chat_id: chatId, title: text.slice(0, 128) };
          }
          default:
            return { error: `Unhandled action ${action}` };
        }
      } catch (e) {
        return { error: `Telegram refused ${action} on chat ${chatId}: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
  },
  {
    meta: {
      name: "get_chat_info",
      group: "telegram",
      emoji: "\u{1F4AC}",
      spec: {
        type: "function",
        function: {
          name: "get_chat_info",
          description: "Get info about a chat the bot is a member of (or the current chat): title, type, username, description, member count (groups).",
          parameters: {
            type: "object",
            properties: {
              chat_id: { type: "integer", description: "Default: current chat" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const chatId = Number(args.chat_id) || ctx.chat.id;
      if (!await canTarget(ctx, chatId)) return { error: "Not allowed: unknown chat." };
      try {
        const info = await getChat(ctx.env, chatId);
        return {
          id: info?.id,
          type: info?.type,
          title: info?.title ?? null,
          username: info?.username ? "@" + info.username : null,
          description: info?.description ?? null,
          member_count: info?.member_count ?? null
        };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
  },
  // ── v8.5 — native message widgets (Bot API 10.4) ─────────────────────
  {
    meta: {
      name: "send_widget",
      group: "telegram",
      emoji: "\u{1F9E9}",
      spec: {
        type: "function",
        function: {
          name: "send_widget",
          description: "Send a NATIVE INTERACTIVE WIDGET \u2014 a mini-HTML app rendered INSIDE the message bubble by Telegram itself (Bot API 10.4). TWO WAYS: (1) READY-MADE TEMPLATES (preferred, zero HTML): pass template + data \u2014 built from a tested library, state-driven, live-updatable via edit_widget_data. Templates:\n" + templateCatalog() + "\n(2) CUSTOM HTML: write the whole document yourself (inline CSS/JS; NO network/fetch, NO forms, data: images only; taps, canvas 2D, flex/grid, transitions, --tg-theme-* vars and the TelegramWidget SDK all work). Load the telegram-widgets skill FIRST for the profile-1 allowlists. HARD SIZE LIMITS (pre-checked locally, enforced by Telegram): HTML \u2264 32768 bytes AND zlib-9 compressed \u2264 4096 bytes. PRIVATE chats only (Bot API 10.4 production limit; groups and channels are refused by Telegram). The HTML never changes after sending; state changes only via edit_widget_data. allow_queries:true lets the widget's buttons reach you as [widget] events (answer FAST via answer_widget); is_shared:true gives one live state shared by every copy the bot sends (you get a widget_id; sent widgets are protected content \u2014 they can't be forwarded or copied).",
          parameters: {
            type: "object",
            properties: {
              template: { type: "string", enum: ["plan", "progress", "stats", "countdown", "poll", "status"], description: "Ready-made template id \u2014 pass data, not html" },
              data: { type: "object", description: "Template payload (see template list; e.g. {title, steps:[{title,status}]} for plan)" },
              html: { type: "string", description: "CUSTOM widget: the complete HTML document (mutually exclusive with template)" },
              chat_id: { type: "integer", description: "Target chat (default: current chat)" },
              caption: { type: "string", description: "Optional caption below the widget (HTML parse mode)" },
              width: { type: "integer", description: "Width anchor in CSS px, 0=auto (default 0)" },
              height: { type: "integer", description: "Height anchor in CSS px clamped [50,600], 0=auto (default 0)" },
              allow_queries: { type: "boolean", description: "Let the widget send request() calls back to you on tap (default false; poll template forces true)" },
              is_shared: { type: "boolean", description: "Shared widget: one live state for all copies/forwards; returns widget_id (default false; poll template forces true)" },
              chat_data: { type: "string", description: "Custom HTML only: initial chat state \u22641024 bytes" },
              public_data: { type: "string", description: "Custom HTML only: initial shared state \u22641024 bytes" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      let html = String(args.html || "");
      let tplNote = "";
      let tplChatData;
      let tplPublicData;
      let tplHeight;
      let tplAllowQueries;
      let tplIsShared;
      if (args.template) {
        const tpl = getWidgetTemplate(String(args.template));
        if (!tpl) {
          return { error: `Unknown template "${String(args.template)}" \u2014 available: plan, progress, stats, countdown, poll, status (or pass custom html).` };
        }
        const built = tpl.build(args.data && typeof args.data === "object" ? args.data : {});
        html = built.html;
        tplChatData = built.chat_data;
        tplPublicData = built.public_data;
        tplHeight = built.height;
        tplAllowQueries = built.allow_queries;
        tplIsShared = built.is_shared;
        tplNote = ` (template "${tpl.id}")`;
      }
      if (!html.trim()) return { error: "Pass template + data (ready-made widget) or html (custom widget) \u2014 one of the two is required." };
      const chatId = Number(args.chat_id) || ctx.chat.id;
      if (!await canTarget(ctx, chatId)) return { error: "Not allowed to send widgets to that chat." };
      {
        let tgtType = null;
        if (chatId === ctx.chat.id) tgtType = ctx.chat.type;
        else if (chatId > 0) tgtType = "private";
        else { try { tgtType = (await getChat(ctx.env, chatId))?.type ?? null; } catch {} }
        if (tgtType !== "private") {
          return { error: "Bot API 10.4 (production): widgets can be sent to PRIVATE chats only \u2014 Telegram refuses group/supergroup/channel targets for now. Deliver a rich document or plain message instead, and keep widgets for the private chat." };
        }
      }
      const size = await widgetSizeCheck(html);
      if (!size.ok) return { error: `WIDGET TOO LARGE \u2014 ${size.problem}`, size };
      const chatData = args.chat_data != null ? String(args.chat_data).slice(0, 1024) : tplChatData;
      const publicData = args.public_data != null ? String(args.public_data).slice(0, 1024) : tplPublicData;
      try {
        const msg = await sendWidget(ctx.env, chatId, html, {
          ...args.caption != null ? { caption: String(args.caption).slice(0, 1e3) } : {},
          ...args.width != null ? { width: Number(args.width) || 0 } : {},
          height: args.height != null ? Number(args.height) || 0 : tplHeight ?? 0,
          ...args.allow_queries || tplAllowQueries ? { allow_queries: true } : {},
          ...args.is_shared || tplIsShared ? { is_shared: true } : {},
          ...chatData != null ? { chat_data: chatData } : {},
          ...publicData != null ? { public_data: publicData } : {}
        });
        const w = msg?.widget;
        return {
          sent: true,
          ...args.template ? { template: String(args.template) } : {},
          message_id: msg?.message_id ?? null,
          chat_id: chatId,
          size: { html_bytes: size.bytes, compressed_bytes: size.compressed ?? null },
          ...w?.id ? { widget_id: String(w.id), is_shared: true, note: "SHARED widget created \u2014 keep the widget_id: edit its live state for every carrier with edit_widget_data(widget_id, public_data\u2026)." } : {},
          ...args.allow_queries && !w?.id ? { note: "Widget sent with allow_queries \u2014 taps arrive as [widget] events; answer them FAST with answer_widget, then update state with edit_widget_data." } : {},
          ...tplChatData && !w?.id ? { state_note: `Live state lives in chat_data of message ${msg?.message_id} \u2014 update it with edit_widget_data(chat_id:${chatId}, message_id:${msg?.message_id}, chat_data:\u2026).` } : {}
        };
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        const hint = /TOO_LARGE/i.test(m) ? " Over Telegram's size limit (32768 B HTML / 4096 B compressed) \u2014 cut data: images and repeated styles, shorten markup." : /HTML_INVALID/i.test(m) ? " The HTML must be plain UTF-8 text (never compressed/binary)." : /NOT_ALLOWED/i.test(m) ? " Widgets cannot go there (channels are not allowed; the bot needs media-send rights in that chat)." : "";
        return { error: `Telegram refused the widget${tplNote}: ${m}.${hint}` };
      }
    }
  },
  {
    meta: {
      name: "answer_widget",
      group: "telegram",
      emoji: "\u26A1",
      spec: {
        type: "function",
        function: {
          name: "answer_widget",
          description: "Answer a [widget] event (a tap inside a widget you sent with allow_queries) \u2014 the widget shows the result to that user. You have ~12 seconds before it times out: call this FIRST, before any other tool. `data` is the answer text for the user (\u22641024 bytes; omit for an empty ack). The answer does NOT change widget state \u2014 also call edit_widget_data for that, and include the new state in the answer so it renders instantly.",
          parameters: {
            type: "object",
            properties: {
              widget_query_id: { type: "string", description: "The id from the [widget] event" },
              data: { type: "string", description: "Answer text for the user (\u22641024 bytes)" }
            },
            required: ["widget_query_id"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const id = String(args.widget_query_id || "");
      if (!id) return { error: "widget_query_id required \u2014 it is in the [widget] event" };
      let data;
      if (args.data != null) {
        data = "";
        let bytes = 0;
        for (const char of String(args.data)) {
          bytes += Buffer.byteLength(char);
          if (bytes > 1024) break;
          data += char;
        }
      }
      try {
        if (!await ctx.answerWidget?.(id, data)) {
          return { answered: false, error: "No matching unanswered widget query in this turn." };
        }
        return { answered: true };
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (/too old|timeout|invalid/i.test(m)) {
          return { answered: false, error: `Query already answered or expired: ${m}`, note: "Continue the task \u2014 edit_widget_data still works and is what actually changes the widget." };
        }
        return { error: m };
      }
    }
  },
  {
    meta: {
      name: "edit_widget_data",
      group: "telegram",
      emoji: "\u{1F39B}",
      spec: {
        type: "function",
        function: {
          name: "edit_widget_data",
          description: `Silently update a sent widget's STATE (the HTML itself is fixed forever). Targets: a message (chat_id + message_id, or inline_message_id) \u2192 its chat_data (this message's chat) and/or public_data (this message / its shared object); or a SHARED widget by widget_id \u2192 public_data updates EVERY message and forward carrying it (max 1 edit/second per object). State is opaque text (usually compact JSON, \u22641024 bytes). Put a revision counter in it ("r":N, raised every edit) so widgets can ignore stale states. Edits are silent \u2014 no "edited" badge.`,
          parameters: {
            type: "object",
            properties: {
              chat_id: { type: "integer", description: "Message target: chat id" },
              message_id: { type: "integer", description: "Message target: message id" },
              inline_message_id: { type: "string", description: "Message target: inline message id (via-bot widget)" },
              widget_id: { type: "string", description: "Shared-widget target: the widget_id from send_widget" },
              chat_data: { type: "string", description: "New chat state (\u22641024 bytes)" },
              public_data: { type: "string", description: "New shared state (\u22641024 bytes)" },
              cache_time: { type: "integer", description: "Shared object: live-poll period 4\u20133600 s (optional)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const hasMsg = args.chat_id != null && args.message_id != null;
      const hasInline = args.inline_message_id != null;
      const hasWidget = args.widget_id != null;
      if (!hasMsg && !hasInline && !hasWidget) {
        return { error: "Provide either chat_id + message_id, or inline_message_id, or widget_id (from the send_widget result / a [widget] event)." };
      }
      if (args.chat_data == null && args.public_data == null) {
        return { error: "Nothing to change \u2014 pass chat_data and/or public_data (\u22641024 bytes each)." };
      }
      const chatData = args.chat_data != null ? String(args.chat_data).slice(0, 1024) : void 0;
      const publicData = args.public_data != null ? String(args.public_data).slice(0, 1024) : void 0;
      if (hasWidget && publicData == null) {
        return { error: "A shared-widget edit needs public_data (chat_data belongs to individual messages \u2014 target those by chat_id+message_id instead)." };
      }
      try {
        if (hasWidget) {
          await editSharedWidgetData(ctx.env, String(args.widget_id), publicData, args.cache_time != null ? Math.max(4, Math.min(3600, Number(args.cache_time) || 30)) : void 0);
          return { edited: true, widget_id: String(args.widget_id), scope: "every carrier of this shared widget" };
        }
        await editMessageWidgetData(ctx.env, {
          ...hasMsg ? { chat_id: Number(args.chat_id), message_id: Number(args.message_id) } : { inline_message_id: String(args.inline_message_id) },
          ...chatData != null ? { chat_data: chatData } : {},
          ...publicData != null ? { public_data: publicData } : {}
        });
        return { edited: true, scope: "this message" };
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (/not modified/i.test(m)) return { edited: true, note: "State identical \u2014 Telegram treats it as done." };
        if (/FLOOD/i.test(m)) return { error: `Flood limit: ${m} \u2014 shared objects accept 1 edit/second; message edits count against sendMessage limits. Wait and retry.` };
        return { error: `Telegram refused the state edit: ${m}` };
      }
    }
  }
];

export {
  tgTools
};

import { currentThread, isPrivate, setPending } from "../lib/studio.js";
import { studioCallback, studioInput } from "./studio.js";
// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/dispatcher.js

import { confirmPrivate, resumePrivate, tryMedia } from "./handoff.js";
import { handleMediaReply } from "./media.js";
import { evaluateAccess } from "../core/access.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { getUserPrefs, resolveUserLang } from "../core/prefs.js";
import { botIdentity, userAuthorityOver } from "../lib/channels.js";
import { premiumize } from "../lib/format.js";
import { errText, logEvent, notifyAdmin } from "../lib/log.js";
import { getSnapshot, isAdmin, setCancellation } from "../lib/settings.js";
import { widgetChat } from "../lib/serialize.js";
import { answerWidgetQuery, sendMessage } from "../lib/tg.js";
import { escHtml } from "../lib/util.js";
import { harvest, upsertChat, upsertUser } from "../lib/users.js";
import { JinxSec } from "../security/jinx-sec.js";

async function handleUpdate(env, update, resume) {
  try {
    if (resume && (update.message || update.callback_query)) {
      const msg2 = update.message ?? update.callback_query.message;
      const from = (update.message?.from ?? update.callback_query.from) || null;
      if (msg2 && from && !from.is_bot) {
        const { runAgent: runAgent2 } = await import("../ai/agent.js");
        return await runAgent2(env, {
          chat: msg2.chat,
          user: from,
          text: "",
          source: msg2.chat.type === "private" ? "private" : "group",
          replyToMessageId: msg2.chat.type !== "private" ? msg2.message_id : void 0,
          resume
        });
      }
    }
    if (update.stopped_message_generation) {
      const chatId = update.stopped_message_generation.chat.id;
      await setCancellation(env, chatId, 180);
      void logEvent(env, { type: "generation_stopped", detail: { chat: chatId, draft_id: update.stopped_message_generation.draft_id } });
      return;
    }
    if (update.callback_query?.data?.startsWith("handoff:")) {
      return await confirmPrivate(env, update.callback_query, JinxSec.deliverGuestDM);
    }
    if (update.callback_query) {
      const { handleAdminCallback: handleAdminCallback2 } = await import("./admin.js");
      const { handleUserCallback: handleUserCallback2 } = await import("./commands.js");
      const data = update.callback_query.data || "";
      const studioAction = data.startsWith("st:");
      if (studioAction) {
        const { answerCallback } = await import("../lib/tg.js");
        await answerCallback(env, update.callback_query.id).catch(() => {});
      }
      let cbRes = void 0;
      try {
        if (studioAction || data.startsWith("u:") || data.startsWith("s:")) {
          const { from: user, message } = update.callback_query;
          const chat = message?.chat;
          if (!chat || !user?.id) return;
          const { config: cfg, admin_id } = await getSnapshot(env);
          if (chat.type !== "private" && cfg.group_mode === "off") return;
          const gate = await evaluateAccess(env, { user, chat, cfg, admin: admin_id === user.id });
          if (!gate.allowed) return;
        }
        if (studioAction) return await studioCallback(env, update.callback_query);
        if (data.startsWith("a:")) await handleAdminCallback2(env, update.callback_query);
        else if (data.startsWith("u:")) await handleUserCallback2(env, update.callback_query);
        else if (data.startsWith("s:")) await onSetupCallback(env, update.callback_query);
        else if (data.startsWith("x:")) cbRes = await JinxSec.onCallback(env, update.callback_query);
        else cbRes = await onAiButton(env, update.callback_query);
      } finally {
        try {
          const { answerCallback: answerCallback2 } = await import("../lib/tg.js");
          if (!studioAction) await answerCallback2(env, update.callback_query.id);
        } catch {
        }
      }
      return cbRes;
    }
    if (update.my_chat_member) {
      await onMyChatMember(env, update.my_chat_member);
      return;
    }
    if (update.widget_query || update.shared_widget_query) {
      return await onWidgetQuery(env, update);
    }
    if (update.guest_message) {
      const { handleGuest: handleGuest2 } = await import("./guest.js");
      await handleGuest2(env, update.guest_message);
      return;
    }
    if (update.edited_message?.from?.is_bot) return await handleMediaReply(env, update.edited_message);
    const msg = update.message;
    if (!msg) return;
    return await onMessage(env, msg);
  } catch (e) {
    console.error("handleUpdate error", e);
    void logEvent(env, { type: "dispatcher_error", detail: { error: errText(e) } });
  }
}
async function onSetupCallback(env, cb) {
  const data = cb.data || "";
  if (data === "s:setup:close") {
    const { closeSetupChat: closeSetupChat2 } = await import("../ai/concierge.js");
    await closeSetupChat2(env, cb);
    return;
  }
}
function pressedButtonText(cb) {
  const data = cb.data || "";
  const kb = cb.message?.reply_markup?.inline_keyboard;
  if (!Array.isArray(kb)) return null;
  for (const row of kb) {
    if (!Array.isArray(row)) continue;
    for (const b of row) {
      if (b && typeof b === "object" && b.callback_data === data && typeof b.text === "string") {
        return b.text;
      }
    }
  }
  return null;
}
async function onAiButton(env, cb) {
  if (!cb.message) return;
  const chat2 = cb.message.chat;
  const from = cb.from;
  if (from.is_bot) return;
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const admin = await isAdmin(env, from.id);
  const gate = await evaluateAccess(env, {
    user: from,
    chat: chat2,
    cfg,
    admin,
    lang: from.language_code || cfg.lang.default,
    checkQuota: true,
    checkTokenBudget: true,
    silentDeny: true
  });
  if (!gate.allowed) {
    if (!gate.silent && gate.toastText) {
      try {
        const { answerCallback: ac } = await import("../lib/tg.js");
        await ac(env, cb.id, gate.toastText);
      } catch {}
    }
    return;
  }
  const scoped = /^sq:(\d+):/.exec(cb.data);
  if (scoped) {
    if (!isPrivate(chat2,from)) return;
    if (String((await currentThread(env,from.id)).id) !== scoped[1]) {
      return studioCallback(env,{...cb,data:"st:" + scoped[1] + ":home"});
    }
  } else if (isPrivate(chat2,from) && !(await currentThread(env,from.id)).legacy) {
    // Buttons predating the workspace migration belong to the first Work chat.
    return sendMessage(env,chat2.id, (from.language_code || cfg.lang.default).startsWith("fa")
      ? "این دکمه مربوط به گفتگوی دیگری است. /chats" : "This button belongs to another chat. /chats");
  }
  const data = (cb.data || "").slice(scoped?.[0].length || 0, 64);
  const label = pressedButtonText(cb);
  void logEvent(env, { type: "ai_button", actor: from.id, detail: { chat: chat2.id, data, ...label ? { label } : {} } });
  const { runAgent: runAgent2 } = await import("../ai/agent.js");
  return await runAgent2(env, {
    chat: chat2,
    user: from,
    text: `[button] The user just pressed an inline button you created in this chat (callback data: "${data}"${label ? `, button text: "${label}"` : ""}). ` + (label ? `The pressed option reads: "${label}" \u2014 that is the user's choice. ` : "") + `This is the event you designed it for \u2014 handle it now: reveal the answer, continue the flow, run a tool, or take the next step. Reply in the user's language.`,
    source: chat2.type === "private" ? "private" : "group",
    replyToMessageId: chat2.type !== "private" ? cb.message.message_id : void 0
  });
}
async function onWidgetQuery(env, update) {
  const query = update.widget_query ?? update.shared_widget_query;
  const chat = widgetChat(update);
  const user = query.from;
  if (!chat?.id || !query.id || user.is_bot) return;
  const shared = !update.widget_query || !(query.chat ?? query.message?.chat);
  const { config: cfg, admin_id } = await getSnapshot(env);
  if (cfg.tools.telegram === false || (chat.type !== "private" && cfg.group_mode === "off")) return;
  const gate = await evaluateAccess(env, {
    user, chat, cfg, admin: user.id === admin_id, lang: user.language_code || cfg.lang.default,
    checkQuota: true, checkTokenBudget: true, silentDeny: true
  });
  if (!gate.allowed) {
    if (!gate.silent && gate.toastText) await answerWidgetQuery(env, query.id, gate.toastText).catch(() => {});
    return;
  }
  const data = String(query.data ?? "").slice(0, 64);
  const messageId = query.message_id ?? query.message?.message_id;
  void logEvent(env, {
    type: shared ? "shared_widget_query" : "widget_query", actor: user.id,
    detail: { ...(!shared && { chat: chat.id }), data, widget_id: query.widget_id }
  });

  // The tool and the timeout share one response slot. A fast turn without
  // a tool call can also acknowledge immediately instead of waiting 12s.
  let answered = false;
  const answer = async (id, value) => {
    if (id !== String(query.id) || answered) return false;
    answered = true;
    await answerWidgetQuery(env, query.id, value);
    return true;
  };
  const acknowledge = () => answer(String(query.id)).catch(() => {});
  const guard = setTimeout(acknowledge, 12000);
  guard.unref?.();
  try {
    const { runAgent } = await import("../ai/agent.js");
    const target = shared
      ? `Shared widget ${query.widget_id}. The forward's chat is private. Count events per widget and user. Use edit_widget_data(widget_id="${query.widget_id}", public_data=…) for shared state.`
      : `Message ${messageId ?? "?"}. Use edit_widget_data(chat_id=${chat.id}, message_id=${messageId ?? "?"}) for updated state.`;
    return await runAgent(env, {
      chat, user, answerWidget: answer,
      text: `[widget] ${target} User ${user.id} tapped the widget. Request data: ${JSON.stringify(data)}.
Answer FIRST with answer_widget(widget_query_id="${query.id}", data=…) within 12 seconds (1024 bytes max). Then update state if needed. Reply in the user's language in one short line.`,
      source: chat.type === "private" ? "private" : "group",
      replyToMessageId: chat.type !== "private" ? messageId : undefined
    });
  } finally {
    clearTimeout(guard);
    await acknowledge();
  }
}
async function onMessage(env, msg) {
  const from = msg.from;
  if (!from) return;
  if (from.is_bot) return handleMediaReply(env, msg);
  const addressed = msg.text?.trim().match(/^\/\w+@(\w+)(?:\s|$)/);
  if (addressed && (await botIdentity(env))?.username?.toLowerCase() !== addressed[1].toLowerCase()) return;
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const admin = await isAdmin(env, from.id);
  const userPrefs = await getUserPrefs(env, from.id).catch(() => null);
  const lang = resolveUserLang(userPrefs, from.language_code, cfg.lang.default);
  await harvest(env, msg).catch(() => 0);
  const newChat = await upsertChat(env, msg.chat).catch(() => false);
  const isNewUser = await upsertUser(env, from, true).catch(() => false);
  if (newChat && msg.chat.type !== "private") {
    void logEvent(env, { type: "new_chat", actor: from.id, detail: { chat: msg.chat.id, title: msg.chat.title } });
  }
  if (isNewUser && cfg.notify_admin.new_user && snap.admin_id !== from.id) {
    const uname = from.username ? `@${from.username}` : "\u2014";
    void notifyAdmin(env, `\u{1F464} \u06A9\u0627\u0631\u0628\u0631 \u062C\u062F\u06CC\u062F: <b>${escHtml((from.first_name || "").slice(0, 60))}</b> (${uname}) <code>${from.id}</code>`);
  }
  const accessGate = await evaluateAccess(env, {
    user: from,
    chat: msg.chat,
    cfg,
    admin,
    lang,
    checkQuota: false,
    checkTokenBudget: false
  });
  if (!accessGate.allowed) {
    if (!accessGate.silent && accessGate.replyText) {
      await say2(env, msg.chat.id, accessGate.replyText);
    }
    return;
  }
  if (msg.chat.type === "group" || msg.chat.type === "supergroup") {
    if (cfg.group_mode === "off") return;
    if (cfg.group_mode === "mentions" && !await mentionedUs(env, msg)) return;
  }
  const text = (msg.text || "").trim();
  const caption = (msg.caption || "").trim();
  if (msg.chat.type === "private" && msg.chat.id === from.id) {
    const start = text.match(/^\/start(?:@\w+)?\s+dm_([a-f0-9]{32})$/i);
    if (start) return resumePrivate(env, msg, start[1], lang);
    if (/^\/(?:reel|track|lyrics|identify)(?:@\w+)?(?:\s|$)/i.test(text)) {
      const gate = await evaluateAccess(env, { user: from, chat: msg.chat, lang, cfg, admin, checkQuota: true, checkTokenBudget: true });
      if (!gate.allowed) return gate.replyText && say2(env, from.id, gate.replyText);
      if (await tryMedia(env, msg, lang, cfg, admin)) return;
    }
  }
  if (text === "بایست" && !msg.via_bot) return setCancellation(env, msg.chat.id, 120);
  const studio = isPrivate(msg.chat,from) ? await currentThread(env,from.id) : null;
  if (text.startsWith("/")) {
    if (studio?.pending) await setPending(env,studio);
    const { handleCommand: handleCommand2 } = await import("./commands.js");
    await handleCommand2(env, msg, text, admin);
    return;
  }
  if (studio && await studioInput(env,msg,studio,lang.startsWith("fa"),admin,cfg)) return;
  {
    const { handleUiLabel: handleUiLabel2 } = await import("./commands.js");
    if (await handleUiLabel2(env, msg, text, admin)) return;
  }
  const pending = snap.pending_admin;
  if (admin && pending && pending.chat_id === msg.chat.id && pending.action === "await_input") {
    const { handleAdminInput: handleAdminInput2 } = await import("./admin.js");
    await handleAdminInput2(env, msg, pending);
    return;
  }
  {
    const { getOpenSession: getOpenSession2 } = await import("../ai/concierge.js");
    const sess = await getOpenSession2(env, msg.chat.id).catch(() => null);
    if (sess) {
      const { handleSetupMessage: handleSetupMessage2 } = await import("../ai/concierge.js");
      await handleSetupMessage2(env, msg, sess.id);
      return;
    }
  }
  const __jxMedia = await __JINX_V9__.collectMedia(env, studio ? { ...msg, studio } : msg, lang).catch(() => null);
  if (__jxMedia && __jxMedia.deferred) return;
  const __jxImgs = (__jxMedia && __jxMedia.images) || [];
  const __jxHead = (__jxMedia && __jxMedia.fileText) || "";
  let usable = (text || caption || "").trim();
  if (__jxHead) usable = usable ? usable + "\n\n" + __jxHead : __jxHead;
  if (!usable && __jxMedia && __jxMedia.text) usable = __jxMedia.text;
  if (!usable && !__jxImgs.length && !((__jxMedia && __jxMedia.attachments && __jxMedia.attachments.length) || 0)) {
    if (msg.chat.type === "private") {
      const lib = await (await import("../lib/users.js")).emojiMap(env);
      const note = lang.startsWith("fa") ? "\u{1F44B} \u0645\u062A\u0646\u060C \u0639\u06A9\u0633\u060C \u0641\u0627\u06CC\u0644\u060C PDF \u0648 \u0648\u06CC\u0633 \u0628\u0641\u0631\u0633\u062A \u062A\u0627 \u06A9\u0627\u0631 \u06A9\u0646\u06CC\u0645 \u{1F4CE} \u2014 \u0641\u0647\u0631\u0633\u062A \u06A9\u0627\u0645\u0644: /menu" : "Send text, a photo, a file, a PDF or a voice note to get started \u{1F4CE} \u2014 /menu for the full list.";
      await sendMessage(env, msg.chat.id, premiumize(note, "html", lib, 1), { parse_mode: "HTML" });
    }
    return;
  }
  const quotaGate = await evaluateAccess(env, {
    user: from,
    chat: msg.chat,
    cfg,
    admin,
    lang,
    checkQuota: true,
    checkTokenBudget: true
  });
  if (!quotaGate.allowed) {
    if (!quotaGate.silent && quotaGate.replyText) {
      await say2(env, msg.chat.id, quotaGate.replyText);
    }
    return;
  }
  if (studio?.kind === "work" && await tryMedia(env, msg, lang, cfg, admin)) return;
  const { clearCancellation: clearCancellation2 } = await import("../lib/settings.js");
  await clearCancellation2(env, msg.chat.id).catch(() => {
  });
  if (!admin && msg.chat.type === "private") {
    const _secOnb = await JinxSec.onboarding(env, from.id, msg.chat.id, usable || (__jxImgs.length ? "[photo]" : ""), false);
    if (_secOnb) return _secOnb;
  }
  const { runAgent: runAgent2 } = await import("../ai/agent.js");
  const __jxRun = await runAgent2(env, {
    chat: msg.chat,
    user: from,
    text: usable,
    lang,
    images: __jxImgs.length ? __jxImgs : void 0,
    source: msg.chat.type === "private" ? "private" : "group",
    replyToMessageId: msg.chat.type === "private" ? void 0 : msg.message_id,
    attachments: (__jxMedia && __jxMedia.attachments) || void 0
  });
  if (studio?.kind === "work" && !__jxRun?.checkpoint) {
    try { void __JINX_V9__.autoExtract(env, studio.scope, from.id); } catch {}
  }
  return __jxRun;
}
async function mentionedUs(env, msg) {
  const text = (msg.text || "") + " " + (msg.caption || "");
  const me = await botIdentity(env);
  const botId = me?.id;
  if (botId && msg.reply_to_message?.from?.id === botId) return true;
  const username = me?.username?.toLowerCase();
  if (username && text.toLowerCase().match(/@[a-z0-9_]+/g)?.includes("@" + username)) return true;
  return !!botId && [...(msg.entities || []), ...(msg.caption_entities || [])]
    .some(e => e.type === "text_mention" && e.user?.id === botId);
}
async function say2(env, chatId, text) {
  try {
    await sendMessage(env, chatId, text, { link_preview_options: { is_disabled: true } });
  } catch {
  }
}
async function onMyChatMember(env, m) {
  const status = m.new_chat_member.status;
  const chatId = m.chat.id;
  if (m.chat.type === "private") {
    void logEvent(env, { type: "private_membership", detail: { chat: chatId, status } });
    return;
  }
  const { upsertChat: upsertChat2 } = await import("../lib/users.js");
  await upsertChat2(env, m.chat).catch(() => {
  });
  if (m.chat.type === "channel") {
    if (status === "administrator" || status === "member") {
      await env.DB.prepare("UPDATE chats SET status = 'active' WHERE chat_id = ?").bind(chatId).run();
      const adderRole = m.from && !m.from.is_bot ? await userAuthorityOver(env, chatId, m.from.id).catch(() => null) : null;
      await JinxSec.recordOwnership(env, chatId, m.chat, m.from, adderRole).catch(() => {});
      void logEvent(env, { type: "added_to_channel", detail: { chat: chatId, title: m.chat.title, by: m.from?.id } });
      const { notifyAdmin: notifyAdmin2 } = await import("../lib/log.js");
      const { sendMessage: sm } = await import("../lib/tg.js");
      const { emojiMap: emojiMap3 } = await import("../lib/users.js");
      const lib = await emojiMap3(env);
      const title = m.chat.title || "\u06A9\u0627\u0646\u0627\u0644";
      void notifyAdmin2(env, `\u{1F4E2} \u0645\u0646 \u0627\u062F\u0645\u06CC\u0646 \u06A9\u0627\u0646\u0627\u0644 <b>${escHtml(title.slice(0, 80))}</b> \u0634\u062F\u0645${m.chat.username ? ` (@${m.chat.username})` : ""} <code>${chatId}</code>
\u0635\u0627\u062D\u0628 \u06A9\u0627\u0646\u0627\u0644 \u062F\u0631 \u0686\u062A \u062E\u0635\u0648\u0635\u06CC \u0628\u0647\u0645 \u0645\u06CC\u200C\u06AF\u0648\u06CC\u062F \u062A\u0627 \u0641\u0639\u0627\u0644\u0634 \u06A9\u0646\u0645.`);
      if (m.from?.id && !m.from.is_bot) {
        const dm = `\u2705 \u0645\u0646 \u0627\u062F\u0645\u06CC\u0646 <b>${escHtml(title.slice(0, 80))}</b> \u0634\u062F\u0645.

\u0628\u0631\u0627\u06CC \u0641\u0639\u0627\u0644\u200C\u0633\u0627\u0632\u06CC\u060C \u0647\u0645\u06CC\u0646\u200C\u062C\u0627 \u062F\u0631 \u0686\u062A \u0628\u0647\u0645 \u0628\u06AF\u0648 (\u0645\u062B\u0644\u0627\u064B \xAB\u06A9\u0627\u0646\u0627\u0644\u0645 \u0631\u0648 \u0686\u06A9 \u06A9\u0646\xBB) \u2014 \u062F\u0633\u062A\u0631\u0633\u06CC\u200C\u0647\u0627\u06CC\u0645 \u0631\u0627 \u0632\u0646\u062F\u0647 \u0628\u0631\u0631\u0633\u06CC \u0645\u06CC\u200C\u06A9\u0646\u0645\u061B \u0628\u0639\u062F \u0647\u0631 \u06A9\u0627\u0631\u06CC \u0628\u062E\u0648\u0627\u0647\u06CC \u0631\u0648\u06CC \u06A9\u0627\u0646\u0627\u0644 \u0627\u0646\u062C\u0627\u0645 \u0645\u06CC\u200C\u062F\u0647\u0645: \u0627\u0631\u0633\u0627\u0644 \u067E\u0633\u062A\u060C \u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC \u0648 \u06A9\u0631\u0648\u0646 \u0631\u0648\u0632\u0627\u0646\u0647/\u0647\u0641\u062A\u06AF\u06CC\u060C \u067E\u06CC\u0646/\u0648\u06CC\u0631\u0627\u06CC\u0634/\u062D\u0630\u0641 \u0648\u2026.`;
        try {
          await sm(env, m.from.id, premiumize(dm, "html", lib, 2), { parse_mode: "HTML" });
        } catch {
        }
      }
    } else if (status === "left" || status === "kicked") {
      await env.DB.prepare("UPDATE chats SET status = 'removed' WHERE chat_id = ?").bind(chatId).run();
      await JinxSec.clearChatAuth(env, chatId).catch(() => {});
      void logEvent(env, { type: "removed_from_chat", detail: { chat: chatId, status } });
    }
    return;
  }
  if (status === "member" || status === "administrator") {
    await env.DB.prepare("UPDATE chats SET status = 'active' WHERE chat_id = ?").bind(chatId).run();
    void logEvent(env, { type: "added_to_chat", detail: { chat: chatId, title: m.chat.title } });
    const { getSnapshot: getSnapshot2 } = await import("../lib/settings.js");
    const snap = await getSnapshot2(env);
    const lib = await (await import("../lib/users.js")).emojiMap(env);
    const welcome = "\u{1F44B} \u0633\u0644\u0627\u0645! \u0645\u0646 <b>" + (process.env.JINX_BRAND_NAME || "Jinx Harness") + "</b> \u0647\u0633\u062A\u0645 \u2014 \u062F\u0633\u062A\u06CC\u0627\u0631 \u0627\u06CC\u062C\u0646\u062A\u06CC\u06A9 \u06F2\u06F4/\u06F7.\n\u062F\u0631 \u06AF\u0631\u0648\u0647 \u0645\u0646\u0634\u0646\u0645 \u06A9\u0646 \u06CC\u0627 \u0631\u0648\u06CC \u067E\u06CC\u0627\u0645\u062A \u0631\u06CC\u067E\u0644\u0627\u06CC \u0628\u062F\u0647 \u062A\u0627 \u062C\u0648\u0627\u0628\u062A \u0631\u0627 \u0628\u062F\u0647\u0645 \u0648 \u0647\u0631 \u06A9\u0627\u0631\u06CC \u0628\u062E\u0648\u0627\u0647\u06CC \u0627\u0646\u062C\u0627\u0645 \u0628\u062F\u0647\u0645.";
    const { sendMessage: sm } = await import("../lib/tg.js");
    await sm(env, chatId, premiumize(welcome, "html", lib, 2), {
      parse_mode: "HTML",
      message_effect_id: snap.config.effects.welcome || void 0
    }).catch(() => {
    });
  } else if (status === "left" || status === "kicked") {
    await env.DB.prepare("UPDATE chats SET status = 'removed' WHERE chat_id = ?").bind(chatId).run();
    void logEvent(env, { type: "removed_from_chat", detail: { chat: chatId, status } });
  }
}

export {
  handleUpdate
};

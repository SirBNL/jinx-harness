// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/tg.js

import { uid } from "./util.js";

function apiBase(env) {
  return (env.TELEGRAM_API_BASE || "https://api.telegram.org") + "/bot" + env.BOT_TOKEN;
}
async function callRaw(env, method, payload) {
  const res = await fetch(`${apiBase(env)}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000)
  });
  const json = await res.json().catch(() => ({}));
  if (!json?.ok) {
    const code = json?.error_code ?? res.status;
    const desc = json?.description ?? `HTTP ${res.status}`;
    const ra = json?.parameters?.retry_after;
    throw new TgError(desc, code, ra);
  }
  return json.result;
}
async function tg(env, method, payload = {}) {
  try {
    return await callRaw(env, method, payload);
  } catch (e) {
    if (e instanceof TgError && e.retry_after != null && e.retry_after <= 12) {
      await new Promise((r) => setTimeout(r, (e.retry_after + 0.3) * 1e3));
      return await callRaw(env, method, payload);
    }
    throw e;
  }
}
async function tgUpload(env, method, params, file) {
  const form = new FormData();
  const clean = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === void 0 || v === null) continue;
    clean[k] = v;
  }
  for (const [k, v] of Object.entries(clean)) form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  form.append(
    file.field,
    new Blob([file.data], { type: file.mime || "application/octet-stream" }),
    file.name
  );
  const res = await fetch(`${apiBase(env)}/${method}`, { method: "POST", body: form, signal: AbortSignal.timeout(120000) });
  const json = await res.json().catch(() => ({}));
  if (!json?.ok) throw new TgError(json?.description ?? `HTTP ${res.status}`, json?.error_code ?? res.status, json?.parameters?.retry_after);
  return json.result;
}
async function sendMessage(env, chatId, text, opts = {}) {
  const { ephemeral: ephemeral2, ...rest } = opts;
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: rest.parse_mode ?? "HTML",
    ...rest,
    ...ephemeral2 ? { ephemeral_message_parameters: { receiver_user_id: ephemeral2.receiver_user_id, callback_query_id: ephemeral2.callback_query_id, replace_callback_query_message: !!ephemeral2.replace } } : {}
  });
}
async function sendRawText(env, chatId, text, opts = {}) {
  const { ephemeral: ephemeral2, ...rest } = opts;
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    ...rest,
    ...ephemeral2 ? { ephemeral_message_parameters: { receiver_user_id: ephemeral2.receiver_user_id, callback_query_id: ephemeral2.callback_query_id, replace_callback_query_message: !!ephemeral2.replace } } : {}
  });
}
async function sendRichMessage(env, chatId, rich, opts = {}) {
  const { ephemeral: ephemeral2, ...rest } = opts;
  return tg(env, "sendRichMessage", {
    chat_id: chatId,
    rich_message: {
      ...rich.markdown != null ? { markdown: rich.markdown } : {},
      ...rich.html != null ? { html: rich.html } : {},
      ...rich.blocks != null ? { blocks: rich.blocks } : {},
      ...rich.media != null ? { media: rich.media } : {},
      is_rtl: rich.is_rtl || void 0
    },
    ...rest,
    ...ephemeral2 ? { ephemeral_message_parameters: { receiver_user_id: ephemeral2.receiver_user_id, callback_query_id: ephemeral2.callback_query_id, replace_callback_query_message: !!ephemeral2.replace } } : {}
  });
}
async function sendDraft(env, chatId, draftId2, text, opts = {}) {
  return tg(env, "sendMessageDraft", {
    chat_id: chatId,
    draft_id: draftId2,
    text,
    can_stop: opts.can_stop ?? true,
    keep_on_stop: opts.keep_on_stop ?? true,
    ...opts.parse_mode ? { parse_mode: opts.parse_mode } : {}
  });
}
async function sendRichDraft(env, chatId, draftId2, rich, opts = {}) {
  const rm = {};
  if (rich.statusRich != null) {
    rm.blocks = [{ type: "thinking", text: rich.statusRich }];
  } else if (rich.status != null) {
    rm.blocks = [{ type: "thinking", text: rich.status }];
  } else if (rich.markdown != null) {
    rm.markdown = rich.markdown;
    if (rich.is_rtl) rm.is_rtl = true;
  }
  return tg(env, "sendRichMessageDraft", {
    chat_id: chatId,
    draft_id: draftId2,
    rich_message: rm,
    can_stop: opts.can_stop ?? true,
    keep_on_stop: opts.keep_on_stop ?? true
  });
}
async function editMessageText(env, chatId, messageId, text, opts = {}) {
  return tg(env, "editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: opts.parse_mode ?? "HTML",
    link_preview_options: opts.link_preview_options ?? { is_disabled: true },
    ...opts.reply_markup ? { reply_markup: opts.reply_markup } : {}
  });
}
async function editMessageReplyMarkup(env, chatId, messageId, replyMarkup) {
  return tg(env, "editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    ...replyMarkup ? { reply_markup: replyMarkup } : { reply_markup: { inline_keyboard: [] } }
  });
}
async function answerCallback(env, id, text, showAlert = false) {
  return tg(env, "answerCallbackQuery", { callback_query_id: id, text, show_alert: showAlert });
}
async function sendChatAction(env, chatId, action = "typing") {
  return tg(env, "sendChatAction", { chat_id: chatId, action }).catch(() => false);
}
async function sendDocument(env, chatId, file, caption, replyMarkup) {
  return tgUpload(
    env,
    "sendDocument",
    { chat_id: chatId, caption, parse_mode: caption ? "HTML" : void 0, ...replyMarkup ? { reply_markup: replyMarkup } : {} },
    { field: "document", name: file.name, data: file.data, mime: file.mime }
  );
}
async function sendPhoto(env, chatId, file, caption, replyMarkup) {
  return tgUpload(
    env,
    "sendPhoto",
    { chat_id: chatId, caption, parse_mode: caption ? "HTML" : void 0, ...replyMarkup ? { reply_markup: replyMarkup } : {} },
    { field: "photo", name: file.name, data: file.data, mime: file.mime }
  );
}
async function sendPhotoByUrl(env, chatId, url, caption, replyMarkup) {
  return tg(env, "sendPhoto", {
    chat_id: chatId,
    photo: url,
    caption,
    parse_mode: caption ? "HTML" : void 0,
    ...replyMarkup ? { reply_markup: replyMarkup } : {}
  });
}
async function sendPhotoGroup(env, chatId, urls, caption) {
  return tg(env, "sendMediaGroup", {
    chat_id: chatId,
    media: urls.slice(0, 10).map((u, i) => ({
      type: "photo",
      media: u,
      ...i === 0 && caption ? { caption, parse_mode: "HTML" } : {}
    }))
  });
}
async function answerGuestQuery(env, guestQueryId, answer) {
  const build = (rich) => ({
    guest_query_id: guestQueryId,
    result: {
      type: "article",
      id: uid().replace(/-/g, "").slice(0, 64),
      title: answer.title,
      ...(answer.replyMarkup ? { reply_markup: answer.replyMarkup } : {}),
      description: answer.description,
      input_message_content: rich ? { rich_message: { markdown: answer.markdown, ...answer.isRtl ? { is_rtl: true } : {} } } : { message_text: answer.html ?? "", parse_mode: "HTML" }
    }
  });
  try {
    return await tg(env, "answerGuestQuery", build(answer.markdown != null));
  } catch (e) {
    if (answer.markdown != null && answer.html != null && e instanceof TgError) {
      return await tg(env, "answerGuestQuery", build(false));
    }
    throw e;
  }
}
async function deleteMessage(env, chatId, messageId) {
  return tg(env, "deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => false);
}
async function getChat(env, chatId) {
  return tg(env, "getChat", { chat_id: chatId });
}
async function getChatMember(env, chatId, userId) {
  return tg(env, "getChatMember", { chat_id: chatId, user_id: userId });
}
async function pinChatMessage(env, chatId, messageId, notify = false) {
  return tg(env, "pinChatMessage", { chat_id: chatId, message_id: messageId, disable_notification: !notify });
}
async function unpinChatMessage(env, chatId, messageId) {
  return tg(env, "unpinChatMessage", { chat_id: chatId, ...messageId ? { message_id: messageId } : {} });
}
async function unpinAllChatMessages(env, chatId) {
  return tg(env, "unpinAllChatMessages", { chat_id: chatId });
}
async function setChatDescription(env, chatId, text) {
  return tg(env, "setChatDescription", { chat_id: chatId, ...text != null ? { description: String(text).slice(0, 255) } : {} });
}
async function setChatTitle(env, chatId, text) {
  return tg(env, "setChatTitle", { chat_id: chatId, title: String(text).slice(0, 128) });
}
async function getMe(env) {
  return tg(env, "getMe", {});
}
async function sendWidget(env, chatId, html, opts = {}) {
  return tg(env, "sendWidget", {
    chat_id: chatId,
    html,
    ...opts.caption != null ? { caption: opts.caption, parse_mode: "HTML" } : {},
    ...opts.width != null ? { width: Math.max(0, Math.min(600, Math.round(opts.width))) } : {},
    ...opts.height != null ? { height: Math.max(0, Math.min(600, Math.round(opts.height))) } : {},
    ...opts.allow_queries ? { allow_queries: true } : {},
    ...opts.is_shared ? { is_shared: true } : {},
    ...opts.chat_data != null ? { chat_data: opts.chat_data } : {},
    ...opts.public_data != null ? { public_data: opts.public_data } : {}
  });
}
async function sendSharedWidget(env, chatId, widgetId, opts = {}) {
  return tg(env, "sendSharedWidget", {
    chat_id: chatId,
    widget_id: widgetId,
    ...opts.chat_data != null ? { chat_data: opts.chat_data } : {}
  });
}
async function answerWidgetQuery(env, widgetQueryId, data) {
  return tg(env, "answerWidgetQuery", {
    widget_query_id: widgetQueryId,
    ...data != null ? { data } : {}
  });
}
async function editMessageWidgetData(env, args) {
  return tg(env, "editMessageWidgetData", {
    ...args.chat_id != null ? { chat_id: args.chat_id } : {},
    ...args.message_id != null ? { message_id: args.message_id } : {},
    ...args.inline_message_id != null ? { inline_message_id: args.inline_message_id } : {},
    ...args.chat_data != null ? { chat_data: args.chat_data } : {},
    ...args.public_data != null ? { public_data: args.public_data } : {}
  });
}
async function editSharedWidgetData(env, widgetId, publicData, cacheTimeSec) {
  return tg(env, "editSharedWidgetData", {
    widget_id: widgetId,
    public_data: publicData,
    ...cacheTimeSec != null ? { cache_time: cacheTimeSec } : {}
  });
}
async function getWebhookInfo(env) {
  return tg(env, "getWebhookInfo", {});
}
async function setWebhook(env, url) {
  return tg(env, "setWebhook", {
    url,
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: [
      "message",
      "edited_message",
      "callback_query",
      "my_chat_member",
      "guest_message",
      "stopped_message_generation",
      "widget_query",
      "shared_widget_query"
    ],
    drop_pending_updates: false
  });
}
async function setMyCommands(env, commands, scope) {
  return tg(env, "setMyCommands", { commands, ...scope ? { scope } : {} });
}
async function ephemeral(env, chatId, text, receiverUserId, callbackQueryId) {
  return sendMessage(env, chatId, text, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ephemeral: { receiver_user_id: receiverUserId, callback_query_id: callbackQueryId, replace: false }
  });
}
var TgError = class extends Error {
  code;
  retry_after;
  constructor(description, code, retryAfter) {
    super(`Telegram: ${description} (code ${code})`);
    this.code = code;
    this.retry_after = retryAfter;
  }
};

export {
  TgError,
  answerCallback,
  answerGuestQuery,
  answerWidgetQuery,
  deleteMessage,
  editMessageReplyMarkup,
  editMessageText,
  editMessageWidgetData,
  editSharedWidgetData,
  ephemeral,
  getChat,
  getChatMember,
  getMe,
  getWebhookInfo,
  pinChatMessage,
  sendChatAction,
  sendDocument,
  sendDraft,
  sendMessage,
  sendPhoto,
  sendPhotoByUrl,
  sendPhotoGroup,
  sendRawText,
  sendRichDraft,
  sendRichMessage,
  sendSharedWidget,
  sendWidget,
  setChatDescription,
  setChatTitle,
  setMyCommands,
  setWebhook,
  tg,
  tgUpload,
  unpinAllChatMessages,
  unpinChatMessage
};

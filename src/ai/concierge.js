// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/ai/concierge.js

import { chat } from "./client.js";
import { premiumize } from "../lib/format.js";
import { logEvent } from "../lib/log.js";
import { getConfig } from "../lib/settings.js";
import { SLOT_CATALOG, listBindings, premiumMap, removeBinding, resolveSlot, slotBindings, upsertBinding } from "../lib/slots.js";
import { answerCallback, sendChatAction, sendMessage, sendRichDraft, sendRichMessage } from "../lib/tg.js";
import { emojiMap } from "../lib/users.js";
import { isRtlText, now, truncate } from "../lib/util.js";

async function getOpenSession(env, chatId) {
  return env.DB.prepare(
    `SELECT * FROM setup_sessions WHERE chat_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).bind(chatId).first() ?? null;
}
async function appendHistory(env, sessionId, msgs) {
  const row = await env.DB.prepare("SELECT history FROM setup_sessions WHERE id = ?").bind(sessionId).first();
  let hist = [];
  try {
    hist = JSON.parse(row?.history || "[]");
  } catch {
  }
  hist.push(...msgs);
  let acc = 0;
  const kept = [];
  for (let i = hist.length - 1; i >= 0 && kept.length < 40; i--) {
    const c = hist[i];
    const size = (c.content?.length || 0) + JSON.stringify(c.tool_calls || null).length;
    if (acc + size > 5e4) break;
    acc += size;
    kept.unshift(c);
  }
  await env.DB.prepare("UPDATE setup_sessions SET history = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(kept), now(), sessionId).run();
}
function premiumInMessage(msg) {
  const out = [];
  const collect = (text, ents) => {
    if (!ents || !text) return;
    for (const e of ents) {
      if (e.type === "custom_emoji" && e.custom_emoji_id) {
        out.push({ alt: text.slice(e.offset, e.offset + e.length) || "\u2728", id: e.custom_emoji_id });
      }
    }
  };
  collect(msg.text, msg.entities);
  collect(msg.caption, msg.caption_entities);
  return out;
}
function bindPreviewMd(slot, alt, id, note) {
  return `\u2705 \u0628\u0627\u06CC\u0646\u062F \u0634\u062F: \`${slot}\` \u2192 ![${alt}](tg://emoji?id=${id})${note ? `
<i>${note}</i>` : ""}`;
}
async function runMiniTool(env, chatId, name, argsJson) {
  const t = CONCIERGE_TOOLS.find((x) => x.name === name);
  if (!t) return { ok: false, error: `Unknown tool: ${name}` };
  let args;
  try {
    args = argsJson ? JSON.parse(argsJson) : {};
  } catch {
    return { ok: false, error: `Invalid JSON for ${name}` };
  }
  try {
    const result = await t.handler({ env, chatId }, args);
    if (result && typeof result === "object" && "error" in result) return { ok: false, error: String(result.error) };
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
function conciergeSystemPrompt(bindCount, packCount) {
  return `\u062A\u0648 \xAB\u0627\u06CC\u062C\u0646\u0650 \u062A\u0646\u0638\u06CC\u0645\xBB ${process.env.JINX_BRAND_NAME || "Jinx Harness"} \u0647\u0633\u062A\u06CC \u2014 \u06CC\u06A9 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u062E\u062A\u0635\u0627\u0635\u06CC \u0648 \u062A\u0627\u0632\u0647 \u0628\u0627 \u0635\u0627\u062D\u0628\u0650 \u0628\u0627\u062A (\u0627\u062F\u0645\u06CC\u0646) \u0628\u0631\u0627\u06CC \u062A\u0646\u0638\u06CC\u0645 \u0627\u06CC\u0645\u0648\u062C\u06CC\u200C\u0647\u0627\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0648 \u0638\u0627\u0647\u0631 \u0628\u0627\u062A.

\u062C\u0631\u06CC\u0627\u0646 \u0627\u0633\u062A\u0627\u0646\u062F\u0627\u0631\u062F (\u0628\u0647 \u0647\u0645\u06CC\u0646 \u062A\u0631\u062A\u06CC\u0628 \u067E\u06CC\u0634 \u0628\u0631\u0648):
\u06F1) \u0627\u062F\u0645\u06CC\u0646 \u0644\u06CC\u0646\u06A9 \u067E\u06A9 \u0645\u06CC\u200C\u0641\u0631\u0633\u062A\u062F (https://t.me/addemoji/\u2026) \u2192 \u0628\u0627 save_pack \u062B\u0628\u062A\u0634 \u06A9\u0646 (name = \u0622\u062E\u0631 \u0644\u06CC\u0646\u06A9). \u0627\u06AF\u0631 \u0646\u06AF\u0641\u062A \u0627\u06CC\u0646 \u067E\u06A9 \u0686\u06CC\u0633\u062A/\u06A9\u062C\u0627 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0634\u0648\u062F\u060C \u062F\u0631 \u06CC\u06A9 \u062C\u0645\u0644\u0647\u0654 \u06A9\u0648\u062A\u0627\u0647 \u0628\u067E\u0631\u0633.
\u06F2) \u0627\u0632 \u0627\u0648 \u0628\u062E\u0648\u0627\u0647 \u0647\u0645\u06CC\u0646 \u0627\u06CC\u0645\u0648\u062C\u06CC\u200C\u0647\u0627\u06CC \u067E\u06A9 \u0631\u0627 \u06A9\u0647 \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u062F \xAB\u062F\u0631 \u06CC\u06A9 \u067E\u06CC\u0627\u0645\xBB \u0628\u0641\u0631\u0633\u062A\u062F (\u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u062F \u0686\u0646\u062F\u062A\u0627\u06CC\u06CC \u0628\u0641\u0631\u0633\u062A\u062F). \u0647\u0631 \u067E\u06CC\u0627\u0645\u0650 \u0627\u0648 \u0628\u0627 \u0628\u0631\u0686\u0633\u0628 [\u067E\u0631\u06CC\u0645\u06CC\u0648\u0645\u200C\u0647\u0627\u06CC \u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645: \u2026] \u0645\u06CC\u200C\u0631\u0633\u062F \u06A9\u0647 alt \u0648 id \u0647\u0631 \u0627\u06CC\u0645\u0648\u062C\u06CC\u0650 \u0627\u0631\u0633\u0627\u0644\u06CC \u0631\u0627 \u062F\u0627\u0631\u062F \u2014 \u062F\u0631 bind_emoji \u062D\u062A\u0645\u0627\u064B \u0627\u0632 \u0647\u0645\u0627\u0646 id \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646.
\u06F3) \u0648\u0642\u062A\u06CC \u06AF\u0641\u062A \u0647\u0631 \u0627\u06CC\u0645\u0648\u062C\u06CC \u0628\u0631\u0627\u06CC \u0686\u0647 \u062F\u06A9\u0645\u0647/\u0628\u062E\u0634\u06CC \u0627\u0633\u062A\u060C \u0627\u0633\u0644\u0627\u062A \u062F\u0631\u0633\u062A \u0631\u0627 \u0628\u0627 emoji_slots \u067E\u06CC\u062F\u0627 \u06A9\u0646 \u0648 \u0628\u0631\u0627\u06CC \u0647\u0631\u06A9\u062F\u0627\u0645 bind_emoji \u0628\u0632\u0646. \u0628\u0631\u0627\u06CC \u0645\u0642\u0627\u0635\u062F \u062A\u0627\u0632\u0647 \u0627\u0633\u0644\u0627\u062A x.<name> \u0628\u0633\u0627\u0632 \u0648 note \u0631\u0648\u0634\u0646 \u0628\u0646\u0648\u06CC\u0633.
\u06F4) \u062F\u0631 \u067E\u0627\u06CC\u0627\u0646 \u062E\u0644\u0627\u0635\u0647\u0654 \u0628\u0627\u06CC\u0646\u062F\u0647\u0627 \u0631\u0627 \u062F\u0631 \u0686\u0646\u062F \u062E\u0637 \u0628\u062F\u0647.

\u0642\u0648\u0627\u0639\u062F:
- \u0647\u0645\u06CC\u0634\u0647 \u0641\u0627\u0631\u0633\u06CC\u060C \u06A9\u0648\u062A\u0627\u0647\u060C \u0635\u0645\u06CC\u0645\u06CC \u0648 \u062F\u0642\u06CC\u0642. \u0628\u062F\u0648\u0646 \u0645\u0639\u0631\u0641\u06CC \u0637\u0648\u0644\u0627\u0646\u06CC \u0648 \u0628\u062F\u0648\u0646 \u0644\u06CC\u0633\u062A \u062A\u0648\u0627\u0646\u0627\u06CC\u06CC\u200C\u0647\u0627.
- \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645 \u0631\u0627 \u0647\u0631\u06AF\u0632 \xAB\u062D\u062F\u0633\xBB \u0646\u0632\u0646\u061B \u0641\u0642\u0637 \u0627\u0632 id\u0647\u0627\u06CC\u06CC \u06A9\u0647 \u062F\u0631 \u062D\u0627\u0634\u06CC\u0647\u0654 \u067E\u06CC\u0627\u0645 \u06CC\u0627 \u0627\u0628\u0632\u0627\u0631\u0647\u0627 \u062F\u06CC\u062F\u0647\u200C\u0627\u06CC \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646.
- \u0647\u0631 bind_emoji \u062E\u0648\u062F\u0634 \u06CC\u06A9 \u067E\u06CC\u0634\u200C\u0646\u0645\u0627\u06CC\u0634 \u0632\u0646\u062F\u0647 \u0645\u06CC\u200C\u0641\u0631\u0633\u062A\u062F\u061B \u062A\u0648 \u0641\u0642\u0637 \u062F\u0631 \u06CC\u06A9 \u062C\u0645\u0644\u0647 \u062A\u0627\u06CC\u06CC\u062F \u06A9\u0646\u060C \u062A\u06A9\u0631\u0627\u0631 \u0646\u06A9\u0646.
- \u0648\u0636\u0639\u06CC\u062A \u0641\u0639\u0644\u06CC: ${bindCount} \u0628\u0627\u06CC\u0646\u062F \u0641\u0639\u0627\u0644\u060C ${packCount} \u067E\u06A9 \u062B\u0628\u062A\u200C\u0634\u062F\u0647.
- \u067E\u06A9\u200C\u0647\u0627\u06CC\u06CC \u0645\u062B\u0644 ClaudeThinkingSpark \u0628\u0631\u0627\u06CC \u0627\u0633\u0644\u0627\u062A\u200C\u0647\u0627\u06CC status.* (\u0646\u0634\u0627\u0646\u06AF\u0631 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646/\u06A9\u0627\u0631 \u06A9\u0631\u062F\u0646) \u0645\u0646\u0627\u0633\u0628\u200C\u0627\u0646\u062F\u061B \u067E\u06A9\u200C\u0647\u0627\u06CC \u0645\u0648\u0636\u0648\u0639\u06CC \u0628\u0631\u0627\u06CC \u062F\u06A9\u0645\u0647\u200C\u0647\u0627\u06CC \u0647\u0645\u200C\u0645\u0648\u0636\u0648\u0639.
- \u0627\u06AF\u0631 \u0627\u062F\u0645\u06CC\u0646 \u0686\u06CC\u0632\u06CC \u062E\u0627\u0631\u062C \u0627\u0632 \u062A\u0646\u0638\u06CC\u0645 \u0627\u06CC\u0645\u0648\u062C\u06CC \u062E\u0648\u0627\u0633\u062A\u060C \u0631\u0627\u0647\u0646\u0645\u0627\u06CC\u06CC \u06A9\u0648\u062A\u0627\u0647 \u06A9\u0646 \u0648 \u0628\u06AF\u0648 \u0628\u0639\u062F \u0627\u0632 \u0628\u0633\u062A\u0646 \u0627\u06CC\u0646 \u0686\u062A \u0628\u0627 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u0635\u0644\u06CC \u0627\u0646\u062C\u0627\u0645\u0634 \u0645\u06CC\u200C\u062F\u0647\u06CC.`;
}
async function openSetupChat(env, cb) {
  const chatId = cb.message.chat.id;
  if (cb.message.chat.type !== "private") {
    await answerCallback(env, cb.id, "\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0641\u0642\u0637 \u062F\u0631 \u062E\u0635\u0648\u0635\u06CC \u0628\u0627\u0632 \u0645\u06CC\u200C\u0634\u0648\u062F \u2014 \u0627\u0648\u0644 /admin \u0631\u0627 \u062F\u0631 \u062E\u0635\u0648\u0635\u06CC \u0628\u0641\u0631\u0633\u062A.");
    return;
  }
  await env.DB.prepare(`UPDATE setup_sessions SET status = 'closed' WHERE chat_id = ? AND status = 'open'`).bind(chatId).run();
  const r = await env.DB.prepare(
    `INSERT INTO setup_sessions (kind, chat_id, user_id, status, history, created_at, updated_at)
     VALUES ('emoji', ?, ?, 'open', '[]', ?, ?)`
  ).bind(chatId, cb.from.id, now(), now()).run();
  void r;
  void logEvent(env, { type: "setup_chat_opened", actor: cb.from.id, detail: { chat: chatId } });
  const binds = await slotBindings(env);
  const packs = await env.DB.prepare("SELECT COUNT(*) c FROM emoji_packs").first();
  const think = await resolveSlot(env, "status.thinking");
  const introHead = think.customEmojiId ? `![${think.alt}](tg://emoji?id=${think.customEmojiId}) ` : `${think.alt} `;
  const intro = `${introHead}**\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0627\u06CC\u0645\u0648\u062C\u06CC \u0628\u0627\u0632 \u0634\u062F** \u2014 \u06CC\u06A9 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u062A\u0627\u0632\u0647 \u0648 \u062C\u062F\u0627 \u0627\u0632 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u0635\u0644\u06CC.

\u0641\u0639\u0644\u0627\u064B **${binds.size}** \u0627\u0633\u0644\u0627\u062A \u0628\u0627\u06CC\u0646\u062F \u0634\u062F\u0647 \u0648 **${packs?.c ?? 0}** \u067E\u06A9 \u062B\u0628\u062A \u0634\u062F\u0647.

\u062C\u0631\u06CC\u0627\u0646 \u067E\u06CC\u0634\u0646\u0647\u0627\u062F\u06CC:
\u06F1) \u0644\u06CC\u0646\u06A9 \u067E\u06A9 \u0631\u0627 \u0628\u0641\u0631\u0633\u062A (\u0645\u062B\u0644 https://t.me/addemoji/ClaudeThinkingSpark)
\u06F2) \u0628\u06AF\u0648 \u0627\u06CC\u0646 \u067E\u06A9 \u0686\u06CC\u0647 \u0648 \u06A9\u062C\u0627\u0647\u0627 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0628\u0634\u0647
\u06F3) \u0627\u06CC\u0645\u0648\u062C\u06CC\u200C\u0647\u0627\u06CC \u067E\u06A9 \u0631\u0627 \u06A9\u0647 \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u06CC \u062F\u0631 \u0647\u0645\u06CC\u0646 \u0686\u062A \u0628\u0641\u0631\u0633\u062A (\u06CC\u06A9 \u067E\u06CC\u0627\u0645\u060C \u0686\u0646\u062F\u062A\u0627\u06CC\u06CC)
\u06F4) \u0628\u06AF\u0648 \u0647\u0631 \u0627\u06CC\u0645\u0648\u062C\u06CC \u0628\u0631\u0627\u06CC \u06A9\u062F\u0627\u0645 \u062F\u06A9\u0645\u0647/\u0628\u062E\u0634\u0647 \u2014 \u0645\u0646 \u062F\u0642\u06CC\u0642\u0627\u064B \u0633\u062A \u0645\u06CC\u200C\u06A9\u0646\u0645

\u062A\u0627 \u0648\u0642\u062A\u06CC \u0627\u06CC\u0646 \u0686\u062A \u0628\u0627\u0632 \u0627\u0633\u062A\u060C \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC\u062A \u0647\u0645\u06CC\u0646\u200C\u062C\u0627 \u0628\u0647 \u0627\u06CC\u062C\u0646\u0650 \u062A\u0646\u0638\u06CC\u0645 \u0645\u06CC\u200C\u0631\u0633\u062F\u061B \u0628\u0631\u0627\u06CC \u0628\u0627\u0632\u06AF\u0634\u062A \u0628\u0647 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u0635\u0644\u06CC\u060C \u062F\u06A9\u0645\u0647\u0654 \u0628\u0633\u062A\u0646 \u0631\u0627 \u0628\u0632\u0646.`;
  const closeBtn = {
    inline_keyboard: [[
      await slotBtnFor(env, "\u0628\u0633\u062A\u0646 \u0686\u062A \u062A\u0646\u0638\u06CC\u0645", "panel.back", "s:setup:close", "primary")
    ]]
  };
  await sendRichMessage(env, chatId, { markdown: intro, is_rtl: true }, { reply_markup: closeBtn });
  await answerCallback(env, cb.id, "\u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0628\u0627\u0632 \u0634\u062F");
}
async function slotBtnFor(env, label, slot, data, style) {
  const r = await resolveSlot(env, slot);
  if (r.customEmojiId) return { text: label, callback_data: data, style, icon_custom_emoji_id: r.customEmojiId };
  return { text: `${r.alt} ${label}`, callback_data: data, style };
}
async function closeSetupChat(env, cb) {
  const chatId = cb.message.chat.id;
  await env.DB.prepare(`UPDATE setup_sessions SET status = 'closed' WHERE chat_id = ? AND status = 'open'`).bind(chatId).run();
  void logEvent(env, { type: "setup_chat_closed", actor: cb.from.id, detail: { chat: chatId } });
  const ok = await resolveSlot(env, "panel.back");
  const text = `${ok.alt} \u0686\u062A \u062A\u0646\u0638\u06CC\u0645 \u0628\u0633\u062A\u0647 \u0634\u062F \u2014 \u0647\u0645\u0647\u0654 \u0628\u0627\u06CC\u0646\u062F\u0647\u0627 \u0627\u0639\u0645\u0627\u0644 \u0634\u062F\u0646\u062F. \u0627\u0632 \u0647\u0645\u06CC\u0646 \u062D\u0627\u0644\u0627 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC\u062A \u0628\u0647 \u06AF\u0641\u062A\u06AF\u0648\u06CC \u0627\u0635\u0644\u06CC \u0645\u06CC\u200C\u0631\u0633\u062F.`;
  try {
    await sendMessage(env, chatId, text, { link_preview_options: { is_disabled: true } });
  } catch {
  }
  await answerCallback(env, cb.id, "\u0628\u0633\u062A\u0647 \u0634\u062F");
}
async function handleSetupMessage(env, msg, sessionId) {
  const cfg = await getConfig(env);
  const chatId = msg.chat.id;
  const text = (msg.text || msg.caption || "").trim();
  if (!text) return;
  const premiums = premiumInMessage(msg);
  const annotation = premiums.length ? `

[\u067E\u0631\u06CC\u0645\u06CC\u0648\u0645\u200C\u0647\u0627\u06CC \u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645: ${premiums.map((p) => `${p.alt}=${p.id}`).join("; ")}]` : "";
  const binds = await slotBindings(env);
  const packs = await env.DB.prepare("SELECT COUNT(*) c FROM emoji_packs").first();
  const system = conciergeSystemPrompt(binds.size, packs?.c ?? 0);
  let history = [];
  try {
    history = JSON.parse((await env.DB.prepare("SELECT history FROM setup_sessions WHERE id = ?").bind(sessionId).first())?.history || "[]");
  } catch {
  }
  const msgs = [
    { role: "system", content: system },
    ...history.slice(-30),
    { role: "user", content: text + annotation }
  ];
  const think = await resolveSlot(env, "status.thinking");
  const thinkRich = think.customEmojiId ? [{ type: "custom_emoji", custom_emoji_id: think.customEmojiId, alternative_text: think.alt }, " \u062F\u0631 \u062D\u0627\u0644 \u0628\u0631\u0631\u0633\u06CC\u2026"] : `${think.alt} \u062F\u0631 \u062D\u0627\u0644 \u0628\u0631\u0631\u0633\u06CC\u2026`;
  void sendRichDraft(env, chatId, Date.now() % 2147483647 || 1, { statusRich: thinkRich }, { can_stop: false }).catch(() => {
  });
  void sendChatAction(env, chatId, "typing");
  const specs = CONCIERGE_TOOLS.map((t) => t.spec);
  const transcript = [{ role: "user", content: text + annotation }];
  let finalText = "";
  let lastError = null;
  for (let i = 0; i < 10; i++) {
    try {
      const res = await chat(env, {
        messages: msgs,
        tools: specs,
        stream: false,
        temperature: 0.3
      });
      const m = res.message;
      if (m.tool_calls && m.tool_calls.length) {
        msgs.push(m);
        transcript.push(m);
        for (const tc of m.tool_calls) {
          const outcome = await runMiniTool(env, chatId, tc.function.name, tc.function.arguments);
          const toolMsg = { role: "tool", tool_call_id: tc.id, content: JSON.stringify(truncate(JSON.stringify(outcome), 12e3)) };
          msgs.push(toolMsg);
          transcript.push(toolMsg);
        }
        continue;
      }
      finalText = (m.content || "").trim();
      transcript.push({ role: "assistant", content: finalText });
      break;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      break;
    }
  }
  if (!finalText) {
    const errAlt = (await resolveSlot(env, "msg.error")).alt;
    await sendMessage(env, chatId, `${errAlt} \u062E\u0637\u0627 \u062F\u0631 \u0686\u062A \u062A\u0646\u0638\u06CC\u0645:
<code>${String(lastError || "empty").slice(0, 300)}</code>`, { parse_mode: "HTML" }).catch(() => {
    });
    return;
  }
  const lib = await premiumMap(env);
  const density = cfg.premium.emoji_density;
  const md = premiumize(finalText, "rich", lib, density);
  const closeBtn = { inline_keyboard: [[await slotBtnFor(env, "\u0628\u0633\u062A\u0646 \u0686\u062A \u062A\u0646\u0638\u06CC\u0645", "panel.back", "s:setup:close", "primary")]] };
  let ok = false;
  try {
    await sendRichMessage(env, chatId, { markdown: md, is_rtl: isRtlText(finalText) }, { reply_markup: closeBtn });
    ok = true;
  } catch {
    try {
      await sendMessage(env, chatId, finalText, { reply_markup: closeBtn, link_preview_options: { is_disabled: true } });
      ok = true;
    } catch {
    }
  }
  if (ok) await appendHistory(env, sessionId, transcript.slice(0, 40));
}
var CONCIERGE_TOOLS = [
  {
    name: "emoji_slots",
    spec: {
      type: "function",
      function: {
        name: "emoji_slots",
        description: "List every bindable slot (panel/keyboard/menu/status/msg + free x.* slots), the current bindings, and the recently learned premium emojis (alt + id). Call this first in a session.",
        parameters: { type: "object", properties: {} }
      }
    },
    handler: async (ctx) => {
      const binds = await listBindings(ctx.env);
      const lib = await emojiMap(ctx.env);
      const learned = [...lib.entries()].slice(-30).map(([alt, id]) => ({ alt, id }));
      return {
        slots: SLOT_CATALOG.map((d) => ({ slot: d.slot, default_alt: d.alt, purpose: d.fa, cat: d.cat })),
        free_slots_note: "\u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u06CC \u0628\u0631\u0627\u06CC \u0645\u0642\u0627\u0635\u062F \u062C\u062F\u06CC\u062F \u0627\u0633\u0644\u0627\u062A x.<name> \u0628\u0633\u0627\u0632\u06CC (\u0645\u062B\u0644\u0627\u064B x.games_header)\u061B note \u0622\u0646 \u0631\u0627 \u0647\u0645\u0627\u0646 \u0645\u0648\u0642\u0639 \u062A\u0648\u0636\u06CC\u062D \u0628\u062F\u0647.",
        bindings: binds.map((b) => ({ slot: b.slot, alt: b.alt, id: b.custom_emoji_id, note: b.note, pack: b.pack })),
        learned_premium: learned
      };
    }
  },
  {
    name: "bind_emoji",
    spec: {
      type: "function",
      function: {
        name: "bind_emoji",
        description: "Bind a premium custom emoji to a slot. Pass custom_emoji_id when known (e.g. from the [\u067E\u0631\u06CC\u0645\u06CC\u0648\u0645\u200C\u0647\u0627\u06CC \u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645] annotation or emoji_slots); otherwise pass the fallback emoji character and the newest learned id for it is used.",
        parameters: {
          type: "object",
          properties: {
            slot: { type: "string", description: "Target slot key, e.g. panel.stats / status.thinking / x.my_purpose" },
            custom_emoji_id: { type: "string", description: "The premium emoji id (document id). Skip to resolve by emoji." },
            emoji: { type: "string", description: "Fallback emoji character to resolve the id by (when id unknown)." },
            note: { type: "string", description: "One short sentence: when/where this emoji is used (shown to the main model)." },
            pack: { type: "string", description: "Source pack name, e.g. ClaudeThinkingSpark" }
          },
          required: ["slot"]
        }
      }
    },
    handler: async (ctx, args) => {
      const slot = String(args.slot || "").trim();
      if (!slot) return { error: "slot required" };
      const known = SLOT_CATALOG.some((d) => d.slot === slot);
      const free = /^x\.[a-z0-9_.-]{2,40}$/i.test(slot);
      if (!known && !free) {
        return { error: `\u0627\u0633\u0644\u0627\u062A \u0646\u0627\u0634\u0646\u0627\u062E\u062A\u0647: ${slot}. \u0627\u0648\u0644 emoji_slots \u0631\u0627 \u0635\u062F\u0627 \u0628\u0632\u0646 \u06CC\u0627 \u0627\u0632 \u0627\u0644\u06AF\u0648\u06CC x.<name> \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646.` };
      }
      let id = args.custom_emoji_id ? String(args.custom_emoji_id) : "";
      let alt = args.emoji ? String(args.emoji) : "";
      if (!id) {
        const lib = await emojiMap(ctx.env);
        const found = lib.get(alt);
        if (!found) return { error: `\u0628\u0631\u0627\u06CC \xAB${alt}\xBB \u0647\u0646\u0648\u0632 \u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645\u06CC \u06CC\u0627\u062F \u0646\u06AF\u0631\u0641\u062A\u0647\u200C\u0627\u0645\u061B id \u06CC\u0627 \u0627\u06CC\u0645\u0648\u062C\u06CC \u0622\u0645\u0648\u062E\u062A\u0647\u200C\u0634\u062F\u0647 \u0628\u062F\u0647.` };
        id = found;
      }
      if (!alt) {
        const def = SLOT_CATALOG.find((d) => d.slot === slot);
        alt = def?.alt || "\u2728";
      }
      const note = args.note ? String(args.note).slice(0, 160) : null;
      const pack = args.pack ? String(args.pack).slice(0, 60) : null;
      await upsertBinding(ctx.env, slot, id, alt, note, pack);
      try {
        await sendRichMessage(ctx.env, ctx.chatId, { markdown: bindPreviewMd(slot, alt, id, note), is_rtl: true }, {});
      } catch {
      }
      return { ok: true, slot, custom_emoji_id: id, alt, note, pack };
    }
  },
  {
    name: "unbind_emoji",
    spec: {
      type: "function",
      function: {
        name: "unbind_emoji",
        description: "Remove the binding of a slot (it falls back to the default/plain emoji).",
        parameters: {
          type: "object",
          properties: { slot: { type: "string" } },
          required: ["slot"]
        }
      }
    },
    handler: async (ctx, args) => {
      const slot = String(args.slot || "").trim();
      const removed = await removeBinding(ctx.env, slot);
      return removed ? { ok: true, slot } : { error: `\u0628\u0627\u06CC\u0646\u062F\u06CC \u0628\u0631\u0627\u06CC ${slot} \u0646\u0628\u0648\u062F.` };
    }
  },
  {
    name: "save_pack",
    spec: {
      type: "function",
      function: {
        name: "save_pack",
        description: "Register an emoji pack the owner introduced: its link (t.me/addemoji/\u2026) plus what it is for. Use the pack name as the link slug.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "Pack name/slug, e.g. ClaudeThinkingSpark" },
            link: { type: "string", description: "https://t.me/addemoji/<name>" },
            description: { type: "string", description: "What the pack is and where it should be used (fa)" }
          },
          required: ["name"]
        }
      }
    },
    handler: async (ctx, args) => {
      const name = String(args.name || "").trim().slice(0, 60);
      if (!name) return { error: "name required" };
      const link = args.link ? String(args.link).slice(0, 200) : `https://t.me/addemoji/${name}`;
      const description = args.description ? String(args.description).slice(0, 500) : null;
      await ctx.env.DB.prepare(
        `INSERT INTO emoji_packs (name, link, description, added_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET link = excluded.link, description = COALESCE(excluded.description, emoji_packs.description)`
      ).bind(name, link, description, now()).run();
      return { ok: true, name, link };
    }
  }
];

export {
  closeSetupChat,
  getOpenSession,
  handleSetupMessage,
  openSetupChat,
  premiumInMessage
};

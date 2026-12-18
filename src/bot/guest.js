import { runAgent } from "../ai/agent.js";
import { evaluateAccess } from "../core/access.js";
import { getSnapshot } from "../lib/settings.js";
import { answerGuestQuery } from "../lib/tg.js";
import { harvest, upsertUser } from "../lib/users.js";
import { escHtml, now, pickLang } from "../lib/util.js";
import { tryMedia } from "./handoff.js";

export async function handleGuest(env, msg) {
  const { from, guest_query_id: guestQueryId } = msg;
  const text = (msg.text || msg.caption || "").trim();
  if (!from?.id || from.is_bot || msg.sender_chat || !guestQueryId || !text) return;
  const { config: cfg, admin_id } = await getSnapshot(env);
  const lang = pickLang(from.language_code, cfg.lang.default);
  const admin = admin_id === from.id;
  const gate = await evaluateAccess(env, {
    user: from, chat: msg.chat, lang, cfg, admin, checkTokenBudget: true, silentDeny: true
  });
  if (!gate.allowed) {
    if (!gate.silent && gate.replyText) await answerGuestQuery(env, guestQueryId, { title: cfg.persona.name, html: escHtml(gate.replyText) });
    return;
  }
  const limit = cfg.quota.msgs_per_hour > 0 ? cfg.quota.msgs_per_hour : 20;
  const key = `guest:${from.id}:${Math.floor(now() / 3600)}`;
  const quota = await env.DB.prepare(`INSERT INTO counters (key,value,window) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET value=value+1 WHERE value<?`).bind(key, now(), limit).run();
  if (!quota.meta.changes) {
    return answerGuestQuery(env, guestQueryId, { title: cfg.persona.name,
      html: lang.startsWith("fa") ? "سهمیهٔ ساعتی مهمان تمام شده." : "Hourly guest limit reached." });
  }
  await harvest(env, msg).catch(() => 0);
  await upsertUser(env, from, true);
  if (await tryMedia(env, msg, lang, cfg, admin)) return;
  return runAgent(env, { chat: msg.chat, user: from, text, source: "guest", guestQueryId });
}

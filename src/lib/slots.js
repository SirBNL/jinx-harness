// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/slots.js

import { emojiMap } from "./users.js";
import { now } from "./util.js";

function bustSlotCache() {
  slotCache = null;
}
async function slotBindings(env) {
  if (slotCache && Date.now() - slotCache.at < 3e4) return slotCache.map;
  const r = await env.DB.prepare("SELECT * FROM emoji_bindings").all();
  const map = /* @__PURE__ */ new Map();
  for (const row of r.results || []) map.set(row.slot, row);
  slotCache = { at: Date.now(), map };
  return map;
}
async function listBindings(env) {
  const r = await env.DB.prepare("SELECT * FROM emoji_bindings ORDER BY slot").all();
  return r.results || [];
}
async function upsertBinding(env, slot, customEmojiId, alt, note, pack) {
  await env.DB.prepare(
    `INSERT INTO emoji_bindings (slot, custom_emoji_id, alt, note, pack, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(slot) DO UPDATE SET
       custom_emoji_id = excluded.custom_emoji_id,
       alt = excluded.alt,
       note = COALESCE(excluded.note, emoji_bindings.note),
       pack = COALESCE(excluded.pack, emoji_bindings.pack),
       updated_at = excluded.updated_at`
  ).bind(slot, customEmojiId, alt, note ?? null, pack ?? null, now()).run();
  bustSlotCache();
}
async function removeBinding(env, slot) {
  const r = await env.DB.prepare("DELETE FROM emoji_bindings WHERE slot = ?").bind(slot).run();
  bustSlotCache();
  return (r.meta?.changes ?? 0) > 0;
}
function poolIndex(slot, poolLen) {
  if (poolLen <= 1) return 0;
  const day = Math.floor(Date.now() / 864e5);
  let h = 0;
  for (let i = 0; i < slot.length; i++) h = (h << 5) - h + slot.charCodeAt(i) | 0;
  return Math.abs(h + day) % poolLen;
}
async function resolveSlot(env, slot, fallbackAlt) {
  const def = SLOT_MAP.get(slot);
  const canonical = fallbackAlt ?? def?.alt ?? "\u2699\uFE0F";
  const alt = def?.pool?.length ? def.pool[poolIndex(slot, def.pool.length)] : canonical;
  const binds = await slotBindings(env);
  const b = binds.get(slot);
  if (b) return { customEmojiId: b.custom_emoji_id, alt: b.alt || alt };
  const lib = await emojiMap(env);
  const id = lib.get(canonical);
  if (id) return { customEmojiId: id, alt };
  return { customEmojiId: null, alt };
}
async function premiumMap(env) {
  const lib = await emojiMap(env);
  const binds = await slotBindings(env);
  for (const b of binds.values()) lib.set(b.alt, b.custom_emoji_id);
  return lib;
}
async function slotBtn(env, label, slot, data, style, fallbackAlt) {
  const r = await resolveSlot(env, slot, fallbackAlt);
  if (r.customEmojiId) return { text: label, callback_data: data, style, icon_custom_emoji_id: r.customEmojiId };
  return { text: `${r.alt} ${label}`, callback_data: data, style };
}
var SLOT_CATALOG = [
  // ── admin panel buttons ──
  { slot: "panel.stats", alt: "\u{1F4CA}", pool: ["\u{1F4CA}", "\u{1F4C8}", "\u{1F4A0}", "\u{1F9EE}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0622\u0645\u0627\u0631 \u06A9\u0627\u0645\u0644\xBB \u062F\u0631 \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A", en: "Admin panel button \u201CFull stats\u201D", cat: "panel" },
  { slot: "panel.users", alt: "\u{1F465}", pool: ["\u{1F465}", "\u{1F9D1}\u200D\u{1F91D}\u200D\u{1F9D1}", "\u{1F464}", "\u{1FAC2}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u06A9\u0627\u0631\u0628\u0631\u0627\u0646\xBB \u062F\u0631 \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A", en: "Admin panel button \u201CUsers\u201D", cat: "panel" },
  { slot: "panel.model", alt: "\u{1F9E0}", pool: ["\u{1F9E0}", "\u{1F916}", "\u{1F9EC}", "\u{1FA84}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0645\u062F\u0644 \u0648 \u0634\u062E\u0635\u06CC\u062A\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CModel & persona\u201D", cat: "panel" },
  { slot: "panel.tools", alt: "\u{1F6E0}\uFE0F", pool: ["\u{1F6E0}\uFE0F", "\u2699\uFE0F", "\u{1F527}", "\u{1F9F0}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0627\u0628\u0632\u0627\u0631\u0647\u0627\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CTools\u201D", cat: "panel" },
  { slot: "panel.schedule", alt: "\u23F0", pool: ["\u23F0", "\u{1F570}\uFE0F", "\u23F3", "\u{1F514}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC \u06F2\u06F4/\u06F7\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201C24/7 schedule\u201D", cat: "panel" },
  { slot: "panel.emoji", alt: "\u{1F3A8}", pool: ["\u{1F3A8}", "\u2728", "\u{1F308}", "\u{1F3AD}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u0631\u0645\u06CC\u0648\u0645\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CPremium emoji\u201D", cat: "panel" },
  { slot: "panel.skills", alt: "\u{1F9E9}", pool: ["\u{1F9E9}", "\u{1F4DA}", "\u{1F393}", "\u{1F4D0}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CSkills\u201D", cat: "panel" },
  { slot: "panel.access", alt: "\u{1F510}", pool: ["\u{1F510}", "\u{1F6E1}\uFE0F", "\u{1F5DD}\uFE0F", "\u{1F50F}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062F\u0633\u062A\u0631\u0633\u06CC \u0648 \u0633\u0647\u0645\u06CC\u0647\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CAccess & quota\u201D", cat: "panel" },
  { slot: "panel.logs", alt: "\u{1F4CB}", pool: ["\u{1F4CB}", "\u{1F9FE}", "\u{1F4DC}", "\u{1F5D2}\uFE0F"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0644\u0627\u06AF\u200C\u0647\u0627\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CLogs\u201D", cat: "panel" },
  { slot: "panel.bcast", alt: "\u{1F4E2}", pool: ["\u{1F4E2}", "\u{1F4E3}", "\u{1F4E1}", "\u{1F5FC}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0628\u0631\u0627\u062F\u06A9\u0633\u062A\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CBroadcast\u201D", cat: "panel" },
  { slot: "panel.sys", alt: "\u{1F504}", pool: ["\u{1F504}", "\u267B\uFE0F", "\u{1FA7A}", "\u{1F39B}\uFE0F"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0633\u06CC\u0633\u062A\u0645\xBB \u062F\u0631 \u067E\u0646\u0644", en: "Admin panel button \u201CSystem\u201D", cat: "panel" },
  { slot: "panel.back", alt: "\u2B05\uFE0F", pool: ["\u2B05\uFE0F", "\u21A9\uFE0F", "\u{1F519}", "\u25C0\uFE0F"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0628\u0627\u0632\u06AF\u0634\u062A\xBB (\u0647\u0645\u0647\u0654 \u0646\u0645\u0627\u0647\u0627)", en: "\u201CBack\u201D button (all views)", cat: "panel" },
  // ── persistent reply keyboard (private chats) ──
  { slot: "keyboard.tasks", alt: "\u{1F4CB}", pool: ["\u{1F4CB}", "\u{1F5C2}\uFE0F", "\u{1F4CC}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062A\u0633\u06A9\u200C\u0647\u0627\xBB \u062F\u0631 \u06A9\u06CC\u0628\u0648\u0631\u062F \u0627\u0635\u0644\u06CC", en: "Reply-keyboard button \u201CTasks\u201D", cat: "keyboard" },
  { slot: "keyboard.memory", alt: "\u{1F9E0}", pool: ["\u{1F9E0}", "\u{1F4AD}", "\u{1F5C3}\uFE0F"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062D\u0627\u0641\u0638\u0647\xBB \u062F\u0631 \u06A9\u06CC\u0628\u0648\u0631\u062F \u0627\u0635\u0644\u06CC", en: "Reply-keyboard button \u201CMemory\u201D", cat: "keyboard" },
  { slot: "keyboard.skills", alt: "\u{1F9E9}", pool: ["\u{1F9E9}", "\u{1F4DA}", "\u{1F393}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627\xBB \u062F\u0631 \u06A9\u06CC\u0628\u0648\u0631\u062F \u0627\u0635\u0644\u06CC", en: "Reply-keyboard button \u201CSkills\u201D", cat: "keyboard" },
  { slot: "keyboard.about", alt: "\u2139\uFE0F", pool: ["\u2139\uFE0F", "\u{1FAAA}", "\u{1F31F}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062F\u0631\u0628\u0627\u0631\u0647\xBB \u062F\u0631 \u06A9\u06CC\u0628\u0648\u0631\u062F \u0627\u0635\u0644\u06CC", en: "Reply-keyboard button \u201CAbout\u201D", cat: "keyboard" },
  { slot: "keyboard.help", alt: "\u2753", pool: ["\u2753", "\u{1F4A1}", "\u{1F64B}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0631\u0627\u0647\u0646\u0645\u0627\xBB \u062F\u0631 \u06A9\u06CC\u0628\u0648\u0631\u062F \u0627\u0635\u0644\u06CC", en: "Reply-keyboard button \u201CHelp\u201D", cat: "keyboard" },
  // ── user inline menu (/menu) ──
  { slot: "menu.newchat", alt: "\u{1F9F9}", pool: ["\u{1F9F9}", "\u{1F331}", "\u2728", "\u{1F195}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u06AF\u0641\u062A\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F\xBB \u062F\u0631 \u0645\u0646\u0648\u06CC \u06A9\u0627\u0631\u0628\u0631", en: "Menu button \u201CNew chat\u201D", cat: "menu" },
  { slot: "menu.tasks", alt: "\u{1F4CB}", pool: ["\u{1F4CB}", "\u{1F3AF}", "\u{1F4CC}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062A\u0633\u06A9\u200C\u0647\u0627\u06CC \u0645\u0646\xBB \u062F\u0631 \u0645\u0646\u0648\u06CC \u06A9\u0627\u0631\u0628\u0631", en: "Menu button \u201CMy tasks\u201D", cat: "menu" },
  { slot: "menu.memory", alt: "\u{1F9E0}", pool: ["\u{1F9E0}", "\u{1F4AD}", "\u{1F5C3}\uFE0F"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u062D\u0627\u0641\u0638\u0647\u0654 \u0645\u0646\xBB \u062F\u0631 \u0645\u0646\u0648\u06CC \u06A9\u0627\u0631\u0628\u0631", en: "Menu button \u201CMy memory\u201D", cat: "menu" },
  { slot: "menu.skills", alt: "\u{1F9E9}", pool: ["\u{1F9E9}", "\u{1F4DA}", "\u{1F393}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0627\u0633\u06A9\u06CC\u0644\u200C\u0647\u0627\xBB \u062F\u0631 \u0645\u0646\u0648\u06CC \u06A9\u0627\u0631\u0628\u0631", en: "Menu button \u201CSkills\u201D", cat: "menu" },
  { slot: "menu.help", alt: "\u2753", pool: ["\u2753", "\u{1F4A1}", "\u{1F64B}"], fa: "\u062F\u06A9\u0645\u0647\u0654 \xAB\u0631\u0627\u0647\u0646\u0645\u0627\xBB \u062F\u0631 \u0645\u0646\u0648\u06CC \u06A9\u0627\u0631\u0628\u0631", en: "Menu button \u201CHelp\u201D", cat: "menu" },
  // ── generation status (drafts / thinking indicator) ──
  { slot: "status.thinking", alt: "\u2728", pool: ["\u2728", "\u{1F300}", "\u{1F4AD}", "\u{1F52E}"], fa: "\u0646\u0634\u0627\u0646\u06AF\u0631 \xAB\u062F\u0631 \u062D\u0627\u0644 \u0641\u06A9\u0631 \u06A9\u0631\u062F\u0646\xBB \u2014 \u0627\u0648\u0644\u06CC\u0646 \u0644\u062D\u0638\u0647\u0654 \u062A\u0648\u0644\u06CC\u062F \u067E\u0627\u0633\u062E (\u0645\u062B\u0644\u0627\u064B \u067E\u06A9 ClaudeThinkingSpark)", en: "\u201CThinking\u201D indicator shown while the model reasons (e.g. the ClaudeThinkingSpark pack)", cat: "status" },
  { slot: "status.web", alt: "\u{1F50D}", pool: ["\u{1F50D}", "\u{1F50E}", "\u{1F310}", "\u{1F4E1}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u062F\u0631 \u062D\u0627\u0644 \u062C\u0633\u062A\u062C\u0648/\u062E\u0648\u0627\u0646\u062F\u0646 \u0648\u0628\xBB", en: "Status while web tools run", cat: "status" },
  { slot: "status.browser", alt: "\u{1F9ED}", pool: ["\u{1F9ED}", "\u{1F5A5}\uFE0F", "\u{1F6F0}\uFE0F", "\u{1F310}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0645\u0631\u0648\u0631\u06AF\u0631 \u0648\u0627\u0642\u0639\u06CC\xBB", en: "Status while browser tools run", cat: "status" },
  { slot: "status.code", alt: "\u26A1", pool: ["\u26A1", "\u{1F4BB}", "\u{1F525}", "\u{1F9D1}\u200D\u{1F4BB}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u062F\u0631 \u062D\u0627\u0644 \u0627\u062C\u0631\u0627\u06CC \u06A9\u062F\xBB", en: "Status while run_js executes", cat: "status" },
  { slot: "status.files", alt: "\u{1F4E6}", pool: ["\u{1F4E6}", "\u{1F4E4}", "\u{1F5C3}\uFE0F", "\u{1F4E5}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0633\u0627\u062E\u062A/\u0627\u0631\u0633\u0627\u0644 \u0641\u0627\u06CC\u0644\xBB", en: "Status while file tools run", cat: "status" },
  { slot: "status.memory", alt: "\u{1F9E0}", pool: ["\u{1F9E0}", "\u{1F4AD}", "\u{1F5C3}\uFE0F"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u062D\u0627\u0641\u0638\u0647\xBB", en: "Status while memory tools run", cat: "status" },
  { slot: "status.data", alt: "\u{1F5C4}\uFE0F", pool: ["\u{1F5C4}\uFE0F", "\u{1F4CA}", "\u{1F9EE}", "\u{1F5C3}\uFE0F"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u062F\u0627\u062F\u0647\xBB", en: "Status while data tools run", cat: "status" },
  { slot: "status.schedule", alt: "\u23F0", pool: ["\u23F0", "\u23F3", "\u{1F514}", "\u{1F570}\uFE0F"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0632\u0645\u0627\u0646\u200C\u0628\u0646\u062F\u06CC\xBB", en: "Status while schedule tools run", cat: "status" },
  { slot: "status.telegram", alt: "\u2709\uFE0F", pool: ["\u2709\uFE0F", "\u{1F4E8}", "\u{1F4EE}", "\u{1F4E1}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0627\u0645\xBB", en: "Status while telegram tools run", cat: "status" },
  { slot: "status.widget", alt: "\u{1F9E9}", pool: ["\u{1F9E9}", "\u{1FA84}", "\u{1F3D7}\uFE0F", "\u2728"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0633\u0627\u062E\u062A/\u0627\u0631\u0633\u0627\u0644 \u0648\u06CC\u062C\u062A\xBB", en: "Status while widget tools run", cat: "status" },
  { slot: "status.skills", alt: "\u{1F9E9}", pool: ["\u{1F9E9}", "\u{1F4DA}", "\u{1F4D0}", "\u{1F393}"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u0628\u0627\u0631\u06AF\u0630\u0627\u0631\u06CC \u0627\u0633\u06A9\u06CC\u0644\xBB", en: "Status while skill tools run", cat: "status" },
  { slot: "status.workspace", alt: "\u{1F5C2}\uFE0F", pool: ["\u{1F5C2}\uFE0F", "\u{1F3D7}\uFE0F", "\u{1F9EA}", "\u{1F6E0}\uFE0F"], fa: "\u0648\u0636\u0639\u06CC\u062A \xAB\u067E\u0631\u0648\u0698\u0647/\u0648\u0631\u06A9\u200C\u0627\u0633\u067E\u06CC\u0633\xBB", en: "Status while workspace tools run", cat: "status" },
  { slot: "status.work", alt: "\u2699\uFE0F", pool: ["\u2699\uFE0F", "\u{1F300}", "\u{1F527}", "\u{1F39B}\uFE0F"], fa: "\u0648\u0636\u0639\u06CC\u062A \u0633\u0627\u06CC\u0631 \u06A9\u0627\u0631\u0647\u0627 (\u067E\u06CC\u0634\u200C\u0641\u0631\u0636)", en: "Fallback status icon", cat: "status" },
  // ── fixed bot messages ──
  { slot: "msg.welcome", alt: "\u{1F44B}", pool: ["\u{1F44B}", "\u{1F917}", "\u{1F31F}", "\u{1F680}"], fa: "\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u06CC\u0627\u0645 \u062E\u0648\u0634\u200C\u0622\u0645\u062F (/start)", en: "Welcome message (/start)", cat: "msg" },
  { slot: "msg.error", alt: "\u26A0\uFE0F", pool: ["\u26A0\uFE0F", "\u{1F6A8}", "\u2757", "\u{1F6D1}"], fa: "\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u06CC\u0627\u0645 \u062E\u0637\u0627", en: "Error message icon", cat: "msg" },
  { slot: "msg.stop", alt: "\u23F9\uFE0F", pool: ["\u23F9\uFE0F", "\u{1F6D1}", "\u26D4"], fa: "\u0627\u06CC\u0645\u0648\u062C\u06CC \u067E\u06CC\u0627\u0645 \u062A\u0648\u0642\u0641", en: "Stop message icon", cat: "msg" }
];
var SLOT_MAP = new Map(SLOT_CATALOG.map((d) => [d.slot, d]));
var TOOL_SLOT = {
  web_search: "status.web",
  open_url: "status.web",
  http_request: "status.web",
  crawl_site: "status.web",
  browser_navigate: "status.browser",
  browser_screenshot: "status.browser",
  browser_scroll: "status.browser",
  browser_click: "status.browser",
  browser_type: "status.browser",
  browser_extract_text: "status.browser",
  run_js: "status.code",
  create_file: "status.files",
  send_file: "status.files",
  send_photo: "status.files",
  remember: "status.memory",
  recall: "status.memory",
  get_user_info: "status.memory",
  kb_search: "status.memory",
  kb_read: "status.memory",
  kb_ingest: "status.memory",
  kb_list: "status.memory",
  kb_delete: "status.memory",
  save_data: "status.data",
  query_data: "status.data",
  set_reminder: "status.schedule",
  create_job: "status.schedule",
  list_tasks: "status.schedule",
  cancel_task: "status.schedule",
  send_message: "status.telegram",
  get_chat_info: "status.telegram",
  ask_user: "status.telegram",
  verify_channel: "status.telegram",
  channel_action: "status.telegram",
  send_widget: "status.widget",
  answer_widget: "status.widget",
  edit_widget_data: "status.widget",
  search_skills: "status.skills",
  load_skill: "status.skills",
  install_skill: "status.skills",
  uninstall_skill: "status.skills",
  export_skill: "status.skills",
  project_create: "status.workspace",
  write_files: "status.workspace",
  read_files: "status.workspace",
  list_files: "status.workspace",
  search_code: "status.workspace",
  delete_files: "status.workspace",
  move_file: "status.workspace",
  run_project: "status.workspace",
  run_tests: "status.workspace",
  export_project: "status.workspace",
  // ── v8 agentic brain ──
  plan: "status.work",
  update_plan: "status.work"
};
var slotCache = null;

export {
  SLOT_CATALOG,
  TOOL_SLOT,
  listBindings,
  premiumMap,
  removeBinding,
  resolveSlot,
  slotBindings,
  slotBtn,
  upsertBinding
};

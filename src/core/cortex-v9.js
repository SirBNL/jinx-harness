// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/core/cortex-v9.js
import { ingestDocument, parseDocumentBytes } from "../lib/knowledge.js";

var __JINX_V9__ = (function () {
  "use strict";
  // ═══════════════ JINX V9 "CORTEX" — memory v2 / media intake / harness extras ═══════════════
  // Architecture: Mem0-style extract+reconcile pipeline, Letta-style tiering (core profile
  // always in context vs relevance-scored archive), Zep-style temporal invalidation
  // (superseded facts keep history). No external deps: lexical hybrid scoring on SQLite.
  const v9now = () => Math.floor(Date.now() / 1000);
  const FA_ = (s) => String(s == null ? "" : s);

  // ── lexical utils ─────────────────────────────────────────────
  const STOP = new Set(["the", "a", "an", "and", "or", "of", "in", "on", "to", "is", "are", "was", "were", "for", "with", "that", "this", "it", "its", "as", "at", "by", "from", "be", "been", "has", "have", "had", "not", "but", "you", "your", "i", "my", "me", "we", "they", "he", "she", "will", "can", "do", "does", "did", "if", "then", "so", "what", "which", "who", "when", "how", "all", "any", "some", "more", "most", "other", "into", "over", "under", "about", "after", "before", "between", "out", "up", "down", "again", "further", "once", "here", "there", "where", "why", "no", "yes", "ok", "just", "also", "very", "much", "many", "such", "own", "same", "than", "too", "s", "t", "re", "ve", "ll", "d", "m", "o", "y", "\u0631\u0627", "\u0628\u0627", "\u0647\u0627\u06cc", "\u0627\u0646\u062F", "\u0627\u0633\u062A", "\u0628\u0648\u062F", "\u0634\u062F", "\u06A9\u0646", "\u0645\u06CC", "\u0627\u06CC\u0646", "\u0622\u0646", "\u06CC\u06A9", "\u062A\u0627", "\u0627\u0632", "\u06A9\u0647", "\u0648", "\u062F\u0631", "\u0628\u0647", "\u0647\u0645", "\u0628\u0631\u0627\u06CC", "\u0647\u0633\u062A", "\u0647\u0633\u062A\u0646\u062F", "\u0645\u0646", "\u062A\u0648", "\u062E\u0648\u062F", "\u062F\u0627\u0631\u0645", "\u0645\u06CC\u200C"]);
  function v9toks(s) {
    return FA_(s).toLowerCase().replace(/[\u200c]/g, " ").split(/[^a-z0-9\u0600-\u06FF\u06F0-\u06F9]+/).filter((t) => t.length >= 2 && !STOP.has(t));
  }
  function v9bigrams(arr) {
    const out = new Set();
    for (let i = 0; i + 1 < arr.length; i++) out.add(arr[i] + "\u0001" + arr[i + 1]);
    return out;
  }
  function v9jac(a, b) {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    return inter / (a.size + b.size - inter);
  }
  function v9lineOf(content, idx) {
    let line = 1;
    for (let i = 0; i < idx && i < content.length; i++) if (content.charCodeAt(i) === 10) line++;
    return line;
  }
  function v9fuzzyLocate(content, oldS) {
    try {
      const norm = (x) => x.replace(/\s+/g, " ").trim().toLowerCase();
      const key = norm(oldS).slice(0, 40);
      if (!key) return null;
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) if (norm(lines[i]).includes(key.slice(0, 24))) return { line: i + 1 };
      return null;
    } catch { return null; }
  }

  // ── schema (idempotent ALTERs; catches duplicate-column) ───────
  let __schemaOk = false;
  function ensureMemSchema(env) {
    if (__schemaOk) return;
    const alters = [
      "ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'chat'",
      "ALTER TABLE memories ADD COLUMN importance INTEGER DEFAULT 5",
      "ALTER TABLE memories ADD COLUMN valid_from INTEGER",
      "ALTER TABLE memories ADD COLUMN valid_until INTEGER",
      "ALTER TABLE memories ADD COLUMN superseded_by INTEGER",
      "ALTER TABLE memories ADD COLUMN hits INTEGER DEFAULT 0",
      "ALTER TABLE memories ADD COLUMN last_hit_at INTEGER",
      "ALTER TABLE memories ADD COLUMN source TEXT DEFAULT 'agent'"
    ];
    for (const a of alters) {
      try { env.DB.prepare(a).bind().run().catch(() => {}); } catch {}
    }
    try { env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(chat_id, scope, ts DESC)").bind().run().catch(() => {}); } catch {}
    __schemaOk = true;
  }

  // ── WRITE path: extract-then-reconcile (Mem0-style, agent-driven ops) ──
  async function writeMemory(env, o) {
    ensureMemSchema(env);
    const content = FA_(o.content).trim().slice(0, 600);
    if (!content) return { error: "content required" };
    const KINDS = ["fact", "preference", "note", "profile", "episodic"];
    const kind = KINDS.includes(o.kind) ? String(o.kind) : "fact";
    const hasKind = KINDS.includes(o.kind);
    const scope = o.scope === "user" ? "user" : "chat";
    const ownerId = o.chatId;
    const importance = Math.max(1, Math.min(10, Math.round(Number(o.importance) || (kind === "profile" ? 8 : 5))));
    const mode = ["add", "update", "refresh"].includes(o.mode) ? String(o.mode) : "add";
    const t = v9now();
    const rows = await env.DB.prepare(
      "SELECT id, content, kind, COALESCE(importance,5) AS importance FROM memories WHERE chat_id = ? AND scope = ? AND (valid_until IS NULL OR valid_until > ?) ORDER BY ts DESC LIMIT 90"
    ).bind(ownerId, scope, t).all().catch(() => ({ results: [] }));
    const list = rows.results || [];
    const nB = v9bigrams(v9toks(content));
    let best = null, bestSim = 0;
    for (const r of list) {
      const sim = v9jac(nB, v9bigrams(v9toks(r.content)));
      if (sim > bestSim) { bestSim = sim; best = r; }
    }
    if (mode === "update") {
      let target = null;
      if (o.updateOf != null) target = list.find((r) => Number(r.id) === Number(o.updateOf)) || null;
      if (!target && best && bestSim >= 0.5) target = best;
      if (!target) return { error: "update target not found among this scope's valid memories — if this is genuinely a new fact, call remember with mode:'add'" };
      const effKind = hasKind ? kind : (KINDS.includes(target.kind) ? String(target.kind) : kind);
      const effImp = Math.max(1, Math.min(10, Math.round(Number(o.importance) || (target.importance != null ? Number(target.importance) : (effKind === "profile" ? 8 : 5)))));
      await env.DB.prepare(
        "INSERT INTO memories (chat_id, user_id, kind, content, ts, scope, importance, valid_from, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(ownerId, o.userId != null ? o.userId : null, effKind, content, t, scope, effImp, t, o.source || "agent").run();
      const mx = await env.DB.prepare("SELECT MAX(id) AS m FROM memories").first().catch(() => null);
      const newId = mx && mx.m != null ? Number(mx.m) : 0;
      await env.DB.prepare("UPDATE memories SET valid_until = ?, superseded_by = ? WHERE id = ?").bind(t, newId, target.id).run();
      return { stored: true, mode: "update", retired_id: target.id, new_id: newId, kind: effKind, scope, importance: effImp, content, note: "Old value retired (kept in history), new value active." };
    }
    if (bestSim >= 0.86) {
      await env.DB.prepare("UPDATE memories SET ts = ?, importance = MAX(COALESCE(importance,5), ?), hits = COALESCE(hits,0) + 1 WHERE id = ?").bind(t, importance, best.id).run();
      return { stored: true, deduped: true, refreshed_id: best.id, note: "Same fact already stored — timestamp and importance refreshed." };
    }
    if (bestSim >= 0.6 && mode === "add") {
      const similar = [];
      for (const r of list) {
        const sim = v9jac(nB, v9bigrams(v9toks(r.content)));
        if (sim >= 0.5) similar.push({ id: r.id, content: FA_(r.content).slice(0, 200), similarity: Math.round(sim * 100) + "%" });
        if (similar.length >= 3) break;
      }
      return {
        needs_decision: true, similar,
        note: "A similar memory already exists. If this REPLACES or CORRECTS it \u2192 call remember again with mode:'update' and update_of:<id>. If it is a genuinely distinct fact \u2192 call again with mode:'refresh'."
      };
    }
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM memories WHERE chat_id = ?").bind(ownerId).first().catch(() => null);
    if ((cnt && cnt.c ? cnt.c : 0) >= 400) {
      await env.DB.prepare("DELETE FROM memories WHERE id IN (SELECT id FROM memories WHERE chat_id = ? AND valid_until IS NOT NULL ORDER BY ts ASC LIMIT 40)").bind(ownerId).run().catch(() => {});
      await env.DB.prepare("DELETE FROM memories WHERE id IN (SELECT id FROM memories WHERE chat_id = ? AND kind IN ('note','episodic') AND COALESCE(hits,0) = 0 AND ts < ? ORDER BY ts ASC LIMIT 20)").bind(ownerId, t - 45 * 86400).run().catch(() => {});
    }
    await env.DB.prepare(
      "INSERT INTO memories (chat_id, user_id, kind, content, ts, scope, importance, valid_from, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(ownerId, o.userId != null ? o.userId : null, kind, content, t, scope, importance, t, o.source || "agent").run();
    return { stored: true, kind, scope, importance, content };
  }

  // ── SEARCH path: hybrid lexical + importance + recency, temporal-aware ──
  async function searchMemory(env, o) {
    ensureMemSchema(env);
    const t = v9now();
    const rows = await env.DB.prepare(
      "SELECT id, kind, content, ts, scope, COALESCE(importance,5) AS importance, valid_until, superseded_by, COALESCE(hits,0) AS hits FROM memories WHERE ((chat_id = ? AND scope = 'chat') OR (chat_id = ? AND scope = 'user')) ORDER BY ts DESC LIMIT 600"
    ).bind(o.chatId, o.userId || 0).all().catch(() => ({ results: [] }));
    const qt = v9toks(o.query || "");
    const qb = v9bigrams(qt);
    const qset = new Set(qt);
    const scored = (rows.results || []).map((r) => {
      const rt = v9toks(r.content);
      let rel = 0;
      if (qset.size) { let m = 0; for (const x of rt) if (qset.has(x)) m++; rel = m / Math.sqrt(rt.length + 4); }
      const bj = v9jac(qb, v9bigrams(rt));
      const recency = Math.exp(-(t - r.ts) / (14 * 86400));
      return { r, s: 0.55 * Math.max(rel, bj) + 0.25 * (r.importance / 10) + 0.2 * recency };
    }).sort((a, b) => b.s - a.s);
    const valid = scored.filter((x) => !x.r.valid_until);
    const limit = Math.min(20, Math.max(1, Number(o.limit) || 8));
    const items = valid.slice(0, limit).map((x) => ({
      id: x.r.id, kind: x.r.kind, content: x.r.content,
      scope: x.r.scope === "user" ? "user (cross-chat)" : "chat",
      importance: x.r.importance,
      age: x.r.ts ? Math.max(1, Math.round((t - x.r.ts) / 86400)) + "d ago" : "?",
      score: Number(x.s.toFixed(3))
    }));
    for (const it of items) env.DB.prepare("UPDATE memories SET hits = COALESCE(hits,0)+1, last_hit_at = ? WHERE id = ?").bind(t, it.id).run().catch(() => {});
    const ret = { matches: items };
    if (o.includeInvalidated) {
      const inval = scored.filter((x) => !!x.r.valid_until).slice(0, 4).map((x) => ({ id: x.r.id, content: x.r.content, superseded_by: x.r.superseded_by }));
      if (inval.length) ret.superseded = inval;
    }
    if (!items.length) ret.note = "No memories matched. If the user expects you to know something, ask them to state it once \u2014 then remember it.";
    return ret;
  }

  // ── INJECTION path: tiered (core profile always + relevance-ranked) ──
  async function smartMemories(env, chatId, userId, queryText) {
    ensureMemSchema(env);
    const t = v9now();
    const rows = await env.DB.prepare(
      "SELECT id, kind, content, ts, scope, COALESCE(importance,5) AS importance, COALESCE(hits,0) AS hits FROM memories WHERE ((chat_id = ? AND scope = 'chat') OR (chat_id = ? AND scope = 'user')) AND (valid_until IS NULL OR valid_until > ?) ORDER BY ts DESC LIMIT 500"
    ).bind(chatId, userId || 0, t).all().catch(() => ({ results: [] }));
    const list = rows.results || [];
    if (!list.length) return [];
    const profile = list.filter((m) => m.kind === "profile").sort((a, b) => b.importance - a.importance || b.ts - a.ts).slice(0, 6);
    const rest = list.filter((m) => m.kind !== "profile");
    const qt = v9toks(queryText || "");
    const qset = new Set(qt);
    const qb = v9bigrams(qt);
    let picked;
    if (qset.size >= 2) {
      picked = rest.map((m) => {
        const rt = v9toks(m.content);
        let mcount = 0;
        for (const x of rt) if (qset.has(x)) mcount++;
        const rel = mcount / Math.sqrt(rt.length + 4);
        const bj = v9jac(qb, v9bigrams(rt));
        const recency = Math.exp(-(t - m.ts) / (14 * 86400));
        return { m, s: 0.6 * Math.max(rel, bj) + 0.25 * (m.importance / 10) + 0.15 * recency };
      }).filter((x) => x.s > 0.18).sort((a, b) => b.s - a.s).slice(0, 10).map((x) => x.m);
    } else {
      picked = rest.sort((a, b) => (b.importance + Math.min(3, b.hits)) - (a.importance + Math.min(3, a.hits)) || b.ts - a.ts).slice(0, 8);
    }
    const out = profile.concat(picked).slice(0, 14);
    for (const m of out) env.DB.prepare("UPDATE memories SET hits = COALESCE(hits,0)+1, last_hit_at = ? WHERE id = ?").bind(t, m.id).run().catch(() => {});
    return out.map((m) => ({ id: m.id, kind: m.kind, content: m.content, ts: m.ts, scope: m.scope, importance: m.importance }));
  }

  // ── sleep-time consolidation: merge dupes, decay stale, prune low-value ──
  async function consolidateMemories(env) {
    ensureMemSchema(env);
    const t = v9now();
    const stats = { merged: 0, decayed: 0, pruned: 0, chats: 0 };
    const chats = await env.DB.prepare("SELECT DISTINCT chat_id FROM memories LIMIT 300").all().catch(() => ({ results: [] }));
    for (const ch of (chats.results || [])) {
      stats.chats++;
      const rows = await env.DB.prepare(
        "SELECT id, content, kind, ts, scope, COALESCE(importance,5) AS importance, COALESCE(hits,0) AS hits, valid_until FROM memories WHERE chat_id = ? ORDER BY ts DESC LIMIT 300"
      ).bind(ch.chat_id).all().catch(() => ({ results: [] }));
      const list = rows.results || [];
      const removed = new Set();
      for (let i = 0; i < list.length; i++) {
        if (removed.has(list[i].id) || list[i].valid_until) continue;
        const bi = v9bigrams(v9toks(list[i].content));
        for (let k = i + 1; k < Math.min(list.length, i + 25); k++) {
          if (removed.has(list[k].id) || list[k].valid_until) continue;
          if (list[k].scope !== list[i].scope) continue;
          if (v9jac(bi, v9bigrams(v9toks(list[k].content))) >= 0.88) {
            await env.DB.prepare("UPDATE memories SET importance = MAX(COALESCE(importance,5), ?), hits = COALESCE(hits,0) + ? WHERE id = ?").bind(list[k].importance, list[k].hits, list[i].id).run().catch(() => {});
            await env.DB.prepare("UPDATE memories SET valid_until = ?, superseded_by = ? WHERE id = ?").bind(t, list[i].id, list[k].id).run().catch(() => {});
            removed.add(list[k].id);
            stats.merged++;
          }
        }
      }
      const dr = await env.DB.prepare(
        "UPDATE memories SET importance = MAX(1, ROUND(COALESCE(importance,5) * 0.85)) WHERE chat_id = ? AND valid_until IS NULL AND COALESCE(hits,0) = 0 AND ts < ? AND kind != 'profile'"
      ).bind(ch.chat_id, t - 30 * 86400).run().catch(() => null);
      if (dr) stats.decayed++;
      const pr = await env.DB.prepare(
        "DELETE FROM memories WHERE chat_id = ? AND kind IN ('episodic','note') AND valid_until IS NULL AND COALESCE(hits,0) = 0 AND COALESCE(importance,5) <= 3 AND ts < ?"
      ).bind(ch.chat_id, t - 90 * 86400).run().catch(() => null);
      if (pr) stats.pruned++;
    }
    return stats;
  }

  // ── background auto-extraction (Mem0 pipeline, one tiny LLM call / 20 min) ──
  async function autoExtract(env, chatId, userId) {
    try {
      const cfgRaw = await env.DB.prepare("SELECT value FROM settings WHERE key = 'config'").first().catch(() => null);
      let cfg = {};
      try { cfg = JSON.parse((cfgRaw && cfgRaw.value) || "{}"); } catch {}
      if (cfg.memory && cfg.memory.auto_extract === false) return 0;
      const t = v9now();
      const last = await env.DB.prepare("SELECT value FROM settings WHERE key = 'v9_mem_extract_ts'").first().catch(() => null);
      let lastTs = 0;
      try { lastTs = Number(JSON.parse((last && last.value) || "0")) || 0; } catch {}
      if (t - lastTs < 1200) return 0;
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('v9_mem_extract_ts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(t)).run().catch(() => {});
      const rows = await env.DB.prepare("SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 10").bind(chatId).all().catch(() => ({ results: [] }));
      const msgs = ((rows.results || []).slice().reverse()).filter((m) => m.content && m.role !== "tool");
      if (msgs.length < 4) return 0;
      const transcript = msgs.map((m) => (m.role === "user" ? "U: " : "A: ") + FA_(m.content).slice(0, 700)).join("\n").slice(0, 6500);
      let key = "", base = "", model = "";
      try {
        const pv = cfg.providers;
        if (pv && Array.isArray(pv.list) && pv.activeId) {
          const pp = pv.list.find((x) => x && x.id === pv.activeId);
          if (pp && pp.baseUrl && pp.apiKey) {
            base = String(pp.baseUrl).replace(/\/+$/, "");
            key = String(pp.apiKey);
            model = pp.model ? String(pp.model) : "";
          }
        }
      } catch {}
      if (!key) key = env.JINX_API_KEY || FA_((env.JINX_API_KEYS || "").split(",")[0]).trim();
      if (!base) base = FA_(env.JINX_BASE_URL).replace(/\/+$/, "");
      if (!model) model = (cfg.agent && cfg.agent.model) || env.JINX_MODEL || "";
      if (!key || !base || !model) return 0;
      const res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model, max_tokens: 500, temperature: 0,
          messages: [
            { role: "system", content: "You maintain long-term memory for a Telegram assistant. Extract DURABLE facts worth remembering about the user (name, preferences, ongoing projects, decisions, constraints). Ignore small talk, transient questions, and content the assistant merely quoted. Output ONLY a JSON array (max 5 items) like [{\"content\":\"...\",\"kind\":\"fact|preference|note|profile\",\"importance\":1-10}]. Output [] if nothing durable. Each content <= 200 chars, written in the language of the fact itself." },
            { role: "user", content: transcript }
          ]
        })
      }).catch(() => null);
      if (!res || !res.ok) return 0;
      const j = await res.json().catch(() => null);
      let txt = (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
      txt = txt.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
      const mArr = txt.match(/\[[\s\S]*\]/);
      if (!mArr) return 0;
      let cands = [];
      try { cands = JSON.parse(mArr[0]); } catch { return 0; }
      let stored = 0;
      for (const c of (Array.isArray(cands) ? cands : []).slice(0, 5)) {
        if (!c || !c.content) continue;
        const r = await writeMemory(env, { chatId, userId: userId != null ? userId : null, scope: "chat", content: FA_(c.content).slice(0, 400), kind: c.kind, importance: c.importance, mode: "add", source: "auto" }).catch(() => null);
        if (r && (r.stored || r.deduped)) stored++;
      }
      return stored;
    } catch { return 0; }
  }

  // ── cron maintenance gate (every 20h) ──
  async function cronMaintenance(env, cfg) {
    try {
      const t = v9now();
      const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'v9_maint_ts'").first().catch(() => null);
      let last = 0;
      try { last = Number(JSON.parse((row && row.value) || "0")) || 0; } catch {}
      if (t - last < 20 * 3600) return;
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('v9_maint_ts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(t)).run().catch(() => {});
      const st = await consolidateMemories(env);
      console.log("[v9] memory maintenance:", JSON.stringify(st));
    } catch (e) { try { console.error("[v9] maintenance failed", e); } catch {} }
  }

  // ── MEDIA INTAKE: documents / photos / voice / audio / video ──
  const TEXT_EXTS = new Set(["txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "xml", "yml", "yaml", "toml", "ini", "cfg", "conf", "env", "log", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "kt", "c", "h", "cpp", "hpp", "cs", "php", "sql", "sh", "bash", "zsh", "ps1", "html", "htm", "css", "scss", "vue", "svelte", "dart", "swift", "lua", "pl", "r", "m", "proto", "graphql", "tf", "hcl", "dockerfile", "makefile", "gitignore", "properties"]);
  function v9extOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(FA_(name));
    return m ? m[1].toLowerCase() : "";
  }
  function v9bytesToLatin(u8) {
    let s = "";
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return s;
  }
  function sniffText(name, mime, u8) {
    const ext = v9extOf(name);
    const m = FA_(mime).toLowerCase();
    const isText = m.startsWith("text/") || m === "application/json" || m.includes("javascript") || m.includes("xml") || m.includes("yaml") || TEXT_EXTS.has(ext) || (!m && TEXT_EXTS.has(ext));
    if (!isText) return null;
    const probe = u8.subarray(0, Math.min(2048, u8.length));
    let nuls = 0;
    for (let i = 0; i < probe.length; i++) if (probe[i] === 0) nuls++;
    if (nuls > 4) return null;
    try { return new TextDecoder("utf-8", { fatal: false }).decode(u8); } catch { return null; }
  }
  function pdfInflate(u8) {
    try {
      if (typeof require === "function") {
        const z = require("zlib");
        if (z && z.inflateSync) {
          try { return z.inflateSync(u8); } catch { try { return z.inflateRawSync(u8); } catch { return null; } }
        }
      }
    } catch {}
    return null;
  }
  function pdfUnescape(s) {
    return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, g) => {
      if (g === "n") return "\n";
      if (g === "r") return "\r";
      if (g === "t") return "\t";
      if (g === "b" || g === "f") return "";
      if (g === "(" || g === ")" || g === "\\") return g;
      return String.fromCharCode(parseInt(g, 8));
    });
  }
  function pdfOpsToText(seg) {
    const out = [];
    const re = /\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|\[((?:\\.|[^\]])*)\]\s*TJ/g;
    let m;
    while ((m = re.exec(seg))) {
      if (m[1] !== undefined) out.push(pdfUnescape(m[1]));
      else if (m[2] !== undefined) {
        const parts = [];
        const pre = /\(((?:\\.|[^\\()])*)\)/g;
        let p;
        while ((p = pre.exec(m[2]))) parts.push(pdfUnescape(p[1]));
        out.push(parts.join(""));
      }
    }
    return out.join(" ");
  }
  function pdfExtractText(u8) {
    try {
      const latin = v9bytesToLatin(u8);
      const chunks = [];
      const re = /stream\r?\n/g;
      let m;
      while ((m = re.exec(latin))) {
        const start = m.index + m[0].length;
        const end = latin.indexOf("endstream", start);
        if (end < 0) break;
        re.lastIndex = end;
        const dictStart = Math.max(0, m.index - 700);
        const dict = latin.slice(dictStart, m.index);
        let text = null;
        if (/FlateDecode/.test(dict)) {
          let dStart = start, dEnd = end;
          while (dEnd > dStart && (u8[dEnd - 1] === 10 || u8[dEnd - 1] === 13 || u8[dEnd - 1] === 32)) dEnd--;
          const inf = pdfInflate(u8.subarray(dStart, dEnd));
          if (!inf) continue;
          text = v9bytesToLatin(inf);
        } else if (/\/Filter/.test(dict)) {
          continue;
        } else {
          text = latin.slice(start, end);
        }
        if (!text || !/(Tj|TJ)/.test(text)) continue;
        const piece = pdfOpsToText(text);
        if (piece.trim()) chunks.push(piece);
        if (chunks.join(" ").length > 60000) break;
      }
      return chunks.join("\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    } catch { return ""; }
  }
  async function tryASR(env, buf, name, mime) {
    try {
      const base = FA_(env.ASR_BASE_URL).replace(/\/+$/, "");
      const key = FA_(env.ASR_API_KEY);
      if (!base || !key) return null;
      const fd = new FormData();
      fd.append("file", new Blob([buf], { type: mime || "audio/ogg" }), name);
      fd.append("model", env.ASR_MODEL || "whisper-1");
      const r = await fetch(base + "/audio/transcriptions", { method: "POST", headers: { Authorization: "Bearer " + key }, body: fd });
      if (!r.ok) return null;
      const j = await r.json().catch(() => null);
      return j && j.text ? String(j.text) : null;
    } catch { return null; }
  }
  function v9fmtKB(n) { return Math.max(1, Math.round(n / 1024)) + "KB"; }
  function v9b64(u8) {
    if (typeof Buffer !== "undefined" && Buffer.from) return Buffer.from(u8).toString("base64");
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const V9_IMG_DOC_RE = /^image\/(jpe?g|png|webp|gif)$/i;
  function v9uniqueName(atts, name) {
    if (!atts.some((a) => a.name === name)) return name;
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let i = 2;
    while (atts.some((a) => a.name === stem + "-" + i + ext)) i++;
    return stem + "-" + i + ext;
  }
  async function v9getFile(env, fileId) {
    try {
      const r = await fetch((env.TELEGRAM_API_BASE || "https://api.telegram.org") + "/bot" + env.BOT_TOKEN + "/getFile", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file_id: fileId })
      });
      if (!r.ok) return null;
      return await r.json().catch(() => null);
    } catch { return null; }
  }
  async function finishMedia(env, refs, caption, fa, msg) {
    const attachments = [];
    const notes = [];
    const images = [];
    let extraText = "";
    for (const r of refs) {
      try {
        const sz = Number(r.size || 0);
        if (sz > 20 * 1024 * 1024) {
          notes.push(fa ? "\u26A0\uFE0F \u00AB" + r.name + "\u00BB \u0628\u0632\u0631\u06AF\u200C\u062A\u0631 \u0627\u0632 \u06F2\u06F0 \u0645\u06AF\u0627\u0628\u0627\u06CC\u062A \u0627\u0633\u062A \u0648 \u0642\u0627\u0628\u0644 \u062F\u0627\u0646\u0644\u0648\u062F \u0646\u06CC\u0633\u062A." : "File too large (>20MB).");
          continue;
        }
        const gf = await v9getFile(env, r.file_id);
        if (!gf || !gf.result || !gf.result.file_path) {
          notes.push(fa ? "\u26A0\uFE0F \u00AB" + r.name + "\u00BB \u062F\u0627\u0646\u0644\u0648\u062F \u0646\u0634\u062F." : "Download failed for " + r.name + ".");
          continue;
        }
        const furl = (env.TELEGRAM_API_BASE || "https://api.telegram.org") + "/file/bot" + env.BOT_TOKEN + "/" + gf.result.file_path;
        const dl = await fetch(furl).catch(() => null);
        if (!dl || !dl.ok) {
          notes.push(fa ? "\u26A0\uFE0F \u00AB" + r.name + "\u00BB \u062F\u0627\u0646\u0644\u0648\u062F \u0646\u0634\u062F (HTTP " + (dl ? dl.status : "?") + ")." : "Download failed (HTTP).");
          continue;
        }
        const buf = new Uint8Array(await dl.arrayBuffer().catch(() => new ArrayBuffer(0)));
        if (!buf.length) continue;
        const name = v9uniqueName(attachments, r.name);
        attachments.push({ name, data: buf, mime: r.mime || "application/octet-stream" });
        if (r.kind === "document") {
          const ext = v9extOf(name);
          if (V9_IMG_DOC_RE.test(r.mime || "") || ["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) {
            if (images.length < 3 && buf.length <= 9e6) images.push({ mime: r.mime || "image/jpeg", b64: v9b64(buf) });
            notes.push(fa ? "\u{1F5BC} \u062A\u0635\u0648\u06CC\u0631 \u00AB" + name + "\u00BB (" + v9fmtKB(buf.length) + ") \u062F\u0631 session \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F." : "Image " + name + " (" + v9fmtKB(buf.length) + ") stored in session.");
          } else {
            // v2.6 Second-Brain Auto-Ingest: parse PDF (with ToUnicode CMap), DOCX, XLSX, PPTX, MD, CSV, HTML, Code/Text & index permanently in SQLite!
            let kbRes = null;
            if (env && env.DB && msg && msg.chat && msg.chat.id && msg.studio?.kind !== "coder") {
              kbRes = await ingestDocument(env, {
                chatId: msg.studio?.scope ?? msg.chat.id,
                userId: msg.from && msg.from.id != null ? msg.from.id : null,
                scope: "chat",
                filename: name,
                mime: r.mime || "",
                data: buf
              }).catch(() => null);
            }
            if (kbRes && kbRes.ok) {
              const fmtTag = String(kbRes.format || ext || "doc").toUpperCase();
              if (kbRes.charCount <= 6000) {
                const parsedSmall = parseDocumentBytes({ filename: name, mime: r.mime || "", data: buf });
                const fullTxt = parsedSmall.pages.map((p) => p.text).join("\n\n").slice(0, 6500);
                extraText += "\n\n" + (fa
                  ? `\u{1F4DA} \u0641\u0627\u06CC\u0644 \u00AB${name}\u00BB (${fmtTag} \u00B7 ${kbRes.pageCount} \u0635\u0641\u062D\u0647) \u062F\u0631 \u0622\u0631\u0634\u06CC\u0648 \u0645\u063A\u0632 \u062F\u0648\u0645 \u0627\u06CC\u0646\u062F\u06A9\u0633 \u0634\u062F (doc_id: ${kbRes.docId}):`
                  : `\u{1F4DA} Indexed "${name}" (${fmtTag} · ${kbRes.pageCount}p) in Second Brain (doc_id: ${kbRes.docId}):`) +
                  `\n<file name="${name}" doc_id="${kbRes.docId}">\n${fullTxt}\n</file>`;
              } else {
                const outlineLines = (kbRes.outline || []).slice(0, 16).map((o) => `  - p.${o.page} [chunk ${o.chunkIndex}]: ${o.title}`).join("\n");
                extraText += "\n\n" + (fa
                  ? `\u{1F4DA} \u0633\u0646\u062F \u0628\u0632\u0631\u06AF \u00AB${name}\u00BB \u0628\u0647\u200C\u0635\u0648\u0631\u062A \u062F\u0627\u0626\u0645\u06CC \u062F\u0631 \u0645\u063A\u0632 \u062F\u0648\u0645 \u0627\u06CC\u0646\u062F\u06A9\u0633 \u0634\u062F (${kbRes.deduped ? "\u0642\u0628\u0644\u0627\u064B \u0627\u06CC\u0646\u062F\u06A9\u0633 \u0634\u062F\u0647 \u0628\u0648\u062F" : "\u0627\u06CC\u0646\u062F\u06A9\u0633 \u062C\u062F\u06CC\u062F"}):`
                  : `\u{1F4DA} Large document "${name}" permanently indexed in Second Brain (${kbRes.deduped ? "already indexed" : "newly indexed"}):`) +
                  `\n<indexed_document doc_id="${kbRes.docId}" filename="${name}" format="${fmtTag}" pages="${kbRes.pageCount}" chunks="${kbRes.chunkCount}" chars="${kbRes.charCount}">\n` +
                  `Preview: ${kbRes.summary}\n` +
                  (outlineLines ? `Outline:\n${outlineLines}\n` : "") +
                  `Instruction: Full document is indexed in SQLite Hybrid Search (${kbRes.fts5 ? "FTS5+Fuzzy+ConceptVector" : "Hybrid-SQLite"}). Use kb_search(query, doc_id="${kbRes.docId}") or kb_read(doc_id="${kbRes.docId}", page=...) to inspect exact sections and cite pages.\n</indexed_document>`;
              }
            } else if (kbRes && kbRes.scanned) {
              notes.push(fa ? "\u{1F4C4} \u00AB" + name + "\u00BB: PDF \u0627\u0633\u062A \u0627\u0645\u0627 \u0645\u062A\u0646 \u0642\u0627\u0628\u0644 \u0627\u0633\u062A\u062E\u0631\u0627\u062C \u0646\u062F\u0627\u0634\u062A (\u0627\u062D\u062A\u0645\u0627\u0644\u0627\u064B \u0627\u0633\u06A9\u0646/\u062A\u0635\u0648\u06CC\u0631\u06CC) \u2014 \u0641\u0627\u06CC\u0644 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F." : "PDF had no extractable text (likely scanned/image-only) — stored as session file.");
            } else if (ext === "pdf") {
              const txt = pdfExtractText(buf);
              if (txt && txt.replace(/\s+/g, "").length > 40) {
                extraText += "\n\n" + (fa ? "\u{1F4CE} \u0645\u062D\u062A\u0648\u0627\u06CC \u0627\u0633\u062A\u062E\u0631\u0627\u062C\u200C\u0634\u062F\u0647\u0654 \u00AB" + name + "\u00BB:" : "Extracted content of " + name + ":") + '\n<file name="' + name + '">\n' + txt.slice(0, 12000) + "\n</file>";
              } else {
                notes.push(fa ? "\u{1F4C4} \u00AB" + name + "\u00BB: PDF \u0627\u0633\u062A \u0627\u0645\u0627 \u0645\u062A\u0646 \u0642\u0627\u0628\u0644 \u0627\u0633\u062A\u062E\u0631\u0627\u062C \u0646\u062F\u0627\u0634\u062A (\u0627\u062D\u062A\u0645\u0627\u0644\u0627\u064B \u0627\u0633\u06A9\u0646/\u062A\u0635\u0648\u06CC\u0631\u06CC) \u2014 \u0641\u0627\u06CC\u0644 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F." : "PDF had no extractable text (likely scanned) — stored as file.");
              }
            } else {
              const txt = sniffText(name, r.mime, buf);
              if (txt !== null) {
                extraText += "\n\n" + (fa ? "\u{1F4CE} \u0645\u062D\u062A\u0648\u0627\u06CC \u00AB" + name + "\u00BB:" : "Content of " + name + ":") + '\n<file name="' + name + '">\n' + txt.slice(0, 12000) + "\n</file>";
              } else {
                notes.push(fa ? "\u{1F4E6} \u00AB" + name + "\u00BB (" + v9fmtKB(buf.length) + ") \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F \u2014 \u0641\u0631\u0645\u062A \u0645\u062A\u0646\u06CC \u0646\u06CC\u0633\u062A." : name + " (" + v9fmtKB(buf.length) + ") stored — not a text format.");
              }
            }
          }
        } else if (r.kind === "photo") {
          if (images.length < 3 && buf.length <= 9e6) images.push({ mime: "image/jpeg", b64: v9b64(buf) });
          notes.push(fa ? "\u{1F5BC} \u0639\u06A9\u0633 \u00AB" + name + "\u00BB (" + v9fmtKB(buf.length) + ") \u062F\u0631 session \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F." : "Photo " + name + " (" + v9fmtKB(buf.length) + ") stored in session.");
        } else if (r.kind === "voice" || r.kind === "audio") {
          const asrText = await tryASR(env, buf, name, r.mime);
          if (asrText) extraText += "\n\n" + (fa ? "\u{1F399} \u0645\u062A\u0646 " + (r.kind === "voice" ? "\u0648\u06CC\u0633" : "\u0635\u062F\u0627") + " \u00AB" + name + "\u00BB:" : "Transcript of " + name + ":") + '\n"' + asrText.slice(0, 4000) + '"';
          else notes.push(fa ? "\u{1F399} " + (r.kind === "voice" ? "\u0648\u06CC\u0633" : "\u0641\u0627\u06CC\u0644 \u0635\u0648\u062A\u06CC") + " \u00AB" + name + "\u00BB \u062F\u0631\u06CC\u0627\u0641\u062A \u0648 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F \u2014 \u062A\u0628\u062F\u06CC\u0644 \u06AF\u0641\u062A\u0627\u0631 \u0628\u0647 \u0645\u062A\u0646 " + (env.ASR_BASE_URL ? "\u062E\u0637\u0627 \u062F\u0627\u062F" : "\u062A\u0646\u0638\u06CC\u0645 \u0646\u0634\u062F\u0647 \u0627\u0633\u062A (ASR_BASE_URL)") + "." : "Voice stored — ASR not configured.");
        } else if (r.kind === "video" || r.kind === "video_note") {
          notes.push(fa ? "\u{1F3AC} \u0648\u06CC\u062F\u06CC\u0648 \u00AB" + name + "\u00BB (" + v9fmtKB(buf.length) + ") \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F \u2014 \u067E\u0631\u062F\u0627\u0632\u0634 \u062A\u0635\u0648\u06CC\u0631\u06CC \u0648\u06CC\u062F\u06CC\u0648 \u067E\u0634\u062A\u06CC\u0628\u0627\u0646\u06CC \u0646\u0645\u06CC\u200C\u0634\u0648\u062F." : "Video stored — no video processing.");
        }
      } catch (e) {
        notes.push(fa ? "\u26A0\uFE0F \u067E\u0631\u062F\u0627\u0632\u0634 \u06CC\u06A9\u06CC \u0627\u0632 \u0641\u0627\u06CC\u0644\u200C\u0647\u0627 \u062E\u0637\u0627 \u062F\u0627\u062F." : "A file failed to process.");
      }
    }
    const head = fa
      ? "\u{1F4CE} " + attachments.length + " \u0641\u0627\u06CC\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u0648 \u062F\u0631 session \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F (" + attachments.map((a) => a.name).join(", ") + ")."
      : attachments.length + " file(s) received and stored in this session (" + attachments.map((a) => a.name).join(", ") + ").";
    const base = caption && caption.trim() ? caption.trim() : (fa ? "\u0641\u0627\u06CC\u0644(\u0647\u0627\u06CC) \u067E\u06CC\u0648\u0633\u062A \u0631\u0627 \u0628\u0631\u0631\u0633\u06CC \u06A9\u0646 \u0648 \u06A9\u0627\u0631\u06CC \u06A9\u0647 \u0644\u0627\u0632\u0645 \u0627\u0633\u062A \u0627\u0646\u062C\u0627\u0645 \u0628\u062F\u0647." : "Review the attached file(s) and do what is needed.");
    const fileText = head + (notes.length ? "\n" + notes.join("\n") : "") + extraText;
    const text = base + "\n\n" + fileText;
    return { text, fileText, attachments, images };
  }
  const mediaGroups = new Map();
  async function collectMedia(env, msg, lang) {
    try {
      const doc = msg.document || null;
      const photoArr = Array.isArray(msg.photo) && msg.photo.length ? msg.photo : null;
      const voice = msg.voice || null;
      const audio = msg.audio || null;
      const video = msg.video || null;
      const vnote = msg.video_note || null;
      if (!doc && !photoArr && !voice && !audio && !video && !vnote) return null;
      const fa = !lang || String(lang).startsWith("fa");
      const refs = [];
      if (doc) refs.push({ kind: "document", file_id: doc.file_id, name: FA_(doc.file_name || "file.bin"), mime: doc.mime_type || "", size: doc.file_size || 0 });
      if (photoArr) { const p = photoArr[photoArr.length - 1]; refs.push({ kind: "photo", file_id: p.file_id, name: "photo.jpg", mime: "image/jpeg", size: p.file_size || 0 }); }
      if (voice) refs.push({ kind: "voice", file_id: voice.file_id, name: "voice.ogg", mime: voice.mime_type || "audio/ogg", size: voice.file_size || 0 });
      if (audio) refs.push({ kind: "audio", file_id: audio.file_id, name: FA_(audio.file_name || "audio.mp3"), mime: audio.mime_type || "audio/mpeg", size: audio.file_size || 0 });
      if (video) refs.push({ kind: "video", file_id: video.file_id, name: FA_(video.file_name || "video.mp4"), mime: video.mime_type || "video/mp4", size: video.file_size || 0 });
      if (vnote) refs.push({ kind: "video_note", file_id: vnote.file_id, name: "video_note.mp4", mime: "video/mp4", size: vnote.file_size || 0 });
      const gid = msg.media_group_id;
      if (gid) {
        let g = mediaGroups.get(gid);
        if (!g) { g = { refs: [], caption: "", resolves: [], timer: null }; mediaGroups.set(gid, g); }
        g.refs.push(...refs);
        if (!g.caption && msg.caption) g.caption = msg.caption;
        if (g.refs.length >= 10) {
          mediaGroups.delete(gid);
          return await finishMedia(env, g.refs, g.caption, fa, msg);
        }
        return await new Promise((resolve) => {
          g.resolves.push(resolve);
          clearTimeout(g.timer);
          g.timer = setTimeout(async () => {
            const gg = mediaGroups.get(gid);
            mediaGroups.delete(gid);
            if (!gg) return resolve(null);
            const bundle = await finishMedia(env, gg.refs, gg.caption, fa, msg);
            for (let i = 0; i < gg.resolves.length; i++) {
              try { gg.resolves[i](i === 0 ? bundle : { deferred: true }); } catch {}
            }
          }, 1700);
        });
      }
      return await finishMedia(env, refs, msg.caption || "", fa, msg);
    } catch (e) {
      return { error: "media intake failed: " + (e && e.message ? e.message : String(e)) };
    }
  }

  // ── edit_files core (pure; DB plumbing lives in the workspace tool) ──
  function applyEdits(content, e) {
    const oldS = FA_(e.old_string);
    const newS = FA_(e.new_string == null ? "" : e.new_string);
    if (!oldS) return { error: "old_string required" };
    if (oldS === newS) return { error: "old_string and new_string are identical" };
    let count2 = 0, idx = -1, pos = 0;
    for (;;) {
      const f = content.indexOf(oldS, pos);
      if (f < 0) break;
      count2++;
      idx = f;
      pos = f + oldS.length;
      if (count2 > 60) break;
    }
    if (count2 === 0) {
      const hint = v9fuzzyLocate(content, oldS);
      return {
        error: "old_string NOT FOUND in this file." +
          (hint ? " Closest whitespace-insensitive match is at line " + hint.line + " — likely an indentation mismatch; copy the exact text (with indentation) from read_files." : " Copy the exact text (with indentation) from read_files output.")
      };
    }
    if (count2 > 1 && !e.replace_all) {
      return { error: "old_string matches " + count2 + " times. Make it unique (add surrounding context lines) or set replace_all:true. First match is at line " + v9lineOf(content, idx) + "." };
    }
    const out = e.replace_all ? content.split(oldS).join(newS) : content.slice(0, idx) + newS + content.slice(idx + oldS.length);
    return { content: out, info: { replaced: e.replace_all ? count2 : 1, chars: oldS.length + "\u2192" + newS.length } };
  }

  // ── live tool progress line ──
  const TOOL_EMOJI = { web_search: "\u{1F50D}", search_images: "\u{1F5BC}", open_url: "\u{1F310}", read_urls: "\u{1F4D6}", crawl_site: "\u{1F577}", http_request: "\u{1F310}", run_js: "\u2699\uFE0F", run_project: "\u25B6\uFE0F", run_tests: "\u{1F9EA}", edit_files: "\u270F\uFE0F", write_files: "\u{1F4DD}", read_files: "\u{1F4C4}", create_file: "\u{1F4DD}", remember: "\u{1F9E0}", recall: "\u{1F4AD}", delegate: "\u{1F916}", plan: "\u{1F5FA}", update_plan: "\u{1F5FA}", verify_answer: "\u2705", send_widget: "\u{1F9E9}", send_photo: "\u{1F5BC}", send_file: "\u{1F4E4}", browser_navigate: "\u{1F5A5}", browser_click: "\u{1F5B1}", set_reminder: "\u23F0", create_job: "\u{1F4C5}" };
  function toolStatusLine(name, args) {
    try {
      const e = TOOL_EMOJI[name] || "\u26A1";
      let arg = "";
      if (args && typeof args === "object") {
        for (const k of ["query", "city", "expression", "content", "path", "entry", "name", "prompt", "url", "task", "timezone"]) {
          if (args[k]) { arg = ": \u00AB" + String(args[k]).slice(0, 42).replace(/\n+/g, " ") + "\u00BB"; break; }
        }
        if (!arg && Array.isArray(args.edits)) arg = ": " + args.edits.length + " edit(s)";
      }
      return e + " " + name + arg + "\u2026";
    } catch { return "\u26A1 " + name; }
  }

  // ── self tests (JINX_PATCH_TEST=1) ──
  function d1Wrap(db) {
    const make = (sql, args) => ({
      async run() {
        const s = db.prepare(sql);
        try { s.bind(args); s.step(); return { success: true }; } finally { s.free(); }
      },
      async first() {
        const s = db.prepare(sql);
        try { s.bind(args); if (s.step()) return s.getAsObject(); return null; } finally { s.free(); }
      },
      async all() {
        const s = db.prepare(sql);
        const out = [];
        try { s.bind(args); while (s.step()) out.push(s.getAsObject()); } finally { s.free(); }
        return { results: out };
      }
    });
    return {
      prepare(sql) {
        const direct = make(sql, []);
        return {
          bind(...args) { return make(sql, args); },
          run: direct.run,
          first: direct.first,
          all: direct.all
        };
      }
    };
  }
  async function runSelfTests() {
    const results = [];
    const T = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail ? String(detail).slice(0, 220) : "" });
    try {
      const tk = v9toks("User's name is Sara and she prefers concise answers");
      T("toks: filters stopwords", tk.includes("sara") && tk.includes("prefers") && !tk.includes("the"), JSON.stringify(tk));
      const j = v9jac(v9bigrams(v9toks("user name is sara")), v9bigrams(v9toks("user name is sara johnson")));
      T("jaccard: partial similarity band", j > 0.4 && j < 0.9, j.toFixed(3));
      const e1 = applyEdits("function add(a, b) {\n  return a + b;\n}\n", { old_string: "return a + b;", new_string: "return Number(a) + Number(b);" });
      T("edit: unique replace ok", e1.content && e1.content.includes("Number(a)"), JSON.stringify(e1).slice(0, 120));
      const e2 = applyEdits("x = 1;\nx = 1;\n", { old_string: "x = 1;", new_string: "x = 2;" });
      T("edit: multi-match rejected", !!e2.error && /matches 2 times/.test(e2.error), e2.error);
      const e3 = applyEdits("x = 1;\nx = 1;\n", { old_string: "x = 1;", new_string: "x = 2;", replace_all: true });
      T("edit: replace_all ok", e3.content === "x = 2;\nx = 2;\n", JSON.stringify(e3.content));
      const e4 = applyEdits("let y = 2;", { old_string: "let y =   3;", new_string: "z" });
      T("edit: not-found has hint", !!e4.error && /NOT FOUND/.test(e4.error), e4.error);
      const pdfPlain = "%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Length 44 >>\nstream\nBT (Hello ) Tj (Jinx V9) Tj ET\nendstream\nendstream\n%%EOF";
      const t1 = pdfExtractText(new TextEncoder().encode(pdfPlain));
      T("pdf: uncompressed extraction", t1.includes("Hello") && t1.includes("Jinx V9"), JSON.stringify(t1));
      let t2 = "";
      try {
        if (typeof require === "function") {
          const z = require("zlib");
          const payload = "BT [(Gr)-2(eet)5(ings)] TJ (from) Tj (deflate) Tj ET";
          const comp = z.deflateSync(Buffer.from(payload, "latin1"));
          const head = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length " + comp.length + " >>\nstream\n", "latin1");
          const tail = Buffer.from("\nendstream\nendobj\n%%EOF", "latin1");
          const pdf2 = Buffer.concat([head, comp, tail]);
          t2 = pdfExtractText(new Uint8Array(pdf2));
        }
      } catch {}
      T("pdf: flate extraction", t2.includes("Greetings") && t2.includes("deflate"), JSON.stringify(t2));
      const sqljsPath = process.env.JINX_TEST_SQLJS;
      if (sqljsPath) {
        const initSqlJs = require(sqljsPath);
        const SQL = await initSqlJs();
        const db = new SQL.Database();
        db.run("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);");
        db.run("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, role TEXT, content TEXT, ts INTEGER);");
        db.run("CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, user_id INTEGER, kind TEXT DEFAULT 'fact', content TEXT NOT NULL, ts INTEGER NOT NULL);");
        db.run("CREATE TABLE ws_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, name TEXT, updated_at INTEGER);");
        db.run("CREATE TABLE ws_files (project_id INTEGER, path TEXT, content TEXT, size INTEGER, updated_at INTEGER, PRIMARY KEY (project_id, path));");
        const env = { DB: d1Wrap(db) };
        ensureMemSchema(env);
        const cols = db.exec("PRAGMA table_info(memories)")[0].values.map((r) => r[1]);
        T("schema: v2 columns added", ["scope", "importance", "valid_until", "superseded_by", "hits", "source"].every((c) => cols.includes(c)), cols.join(","));
        const w1 = await writeMemory(env, { chatId: 42, userId: 42, scope: "chat", content: "User's name is Sara", kind: "profile", importance: 9 });
        T("write: profile stored", !!w1.stored, JSON.stringify(w1));
        const w2 = await writeMemory(env, { chatId: 42, userId: 42, scope: "chat", content: "User's name is Sara Johnson" });
        T("write: similar triggers decision", !!w2.needs_decision && w2.similar && w2.similar.length > 0, JSON.stringify(w2).slice(0, 160));
        const newId = (w1.new_id != null ? w1.new_id : (w2.similar && w2.similar[0] ? w2.similar[0].id : null));
        const w3 = await writeMemory(env, { chatId: 42, userId: 42, scope: "chat", content: "User's name is Sara Johnson", mode: "update", updateOf: newId });
        T("write: update supersedes", !!w3.stored && w3.retired_id === newId, JSON.stringify(w3));
        await writeMemory(env, { chatId: 42, userId: 42, scope: "chat", content: "Prefers concise answers in Persian", kind: "preference", importance: 7 });
        await writeMemory(env, { chatId: 42, userId: 42, scope: "chat", content: "Working on Jinx Harness deployment", kind: "fact", importance: 6 });
        const s1 = await searchMemory(env, { chatId: 42, userId: 42, query: "name sara" });
        T("search: finds current, not superseded", s1.matches && s1.matches.length >= 1 && s1.matches.some((m) => /Sara Johnson/.test(m.content)) && !s1.matches.some((m) => m.content === "User's name is Sara"), JSON.stringify(s1.matches && s1.matches.map((m) => m.content)).slice(0, 180));
        const s2 = await searchMemory(env, { chatId: 42, userId: 42, query: "name sara", includeInvalidated: true });
        T("search: history when asked", !!s2.superseded && s2.superseded.some((m) => m.content === "User's name is Sara"), JSON.stringify(s2.superseded));
        const sm = await smartMemories(env, 42, 42, "what is her name again?");
        T("smart: profile injected first", sm.length >= 2 && sm[0].kind === "profile" && /Sara Johnson/.test(sm[0].content), JSON.stringify(sm.map((m) => m.kind)).slice(0, 120));
        const smq = await smartMemories(env, 42, 42, "deployment status");
        T("smart: relevance filter works", smq.every((m) => m.kind === "profile" || /deploy|Jinx|concise|Persian|Sara/i.test(m.content)), JSON.stringify(smq.map((m) => m.content)).slice(0, 200));
        const cons = await consolidateMemories(env);
        T("consolidate: runs clean", cons && typeof cons.merged === "number", JSON.stringify(cons));
        const rowsAfter = await env.DB.prepare("SELECT COUNT(*) AS c FROM memories WHERE chat_id = 42 AND valid_until IS NULL").bind().first();
        T("consolidate: valid count sane", rowsAfter && rowsAfter.c >= 3, JSON.stringify(rowsAfter));
      } else {
        T("sql.js db tests", false, "JINX_TEST_SQLJS not set — skipped");
      }
    } catch (e) {
      T("unexpected crash", false, e && e.stack ? e.stack.slice(0, 300) : String(e));
    }
    const fail = results.filter((r) => !r.ok).length;
    const summary = "JINX V9 SELF-TESTS: " + (results.length - fail) + "/" + results.length + " passed\n" + results.map((r) => (r.ok ? "PASS" : "FAIL") + "  " + r.name + (r.detail ? " \u2014 " + r.detail : "")).join("\n");
    return { fail, summary };
  }

  return {
    writeMemory, searchMemory, smartMemories, consolidateMemories, autoExtract, cronMaintenance,
    collectMedia, pdfExtractText, sniffText, applyEdits, toolStatusLine, ensureMemSchema, runSelfTests
  };
})();

export {
  __JINX_V9__
};

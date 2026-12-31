// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/ai/client.js

import { activeProviderOf } from "../core/config.js";
import { tg } from "../lib/tg.js";


function stripThink(raw) {
  let s = raw ?? "";
  if (!s) return { content: "", thinking: "" };
  const think = [];
  s = s.replace(PAIRED_THINK, (_m, a, b) => {
    think.push(a ?? b ?? "");
    return "";
  });
  const openLead = s.match(/^\s*<think(?:ing)?>([\s\S]*)$/i) || s.match(/^\s*<reasoning>([\s\S]*)$/i);
  if (openLead) {
    think.push(openLead[1]);
    s = "";
  } else {
    const openTail = s.match(/<think(?:ing)?>([\s\S]*)$/i) || s.match(/<reasoning>([\s\S]*)$/i);
    if (openTail) {
      think.push(openTail[1]);
      s = s.slice(0, s.length - openTail[0].length);
    }
  }
  if (!think.length && PARTIAL_THINK.test(s)) {
    return { content: "", thinking: "" };
  }
  return { content: s.replace(/^\s+/, "").replace(/\s+$/, ""), thinking: think.join("\n").trim() };
}
function mayContainThink(s) {
  if (!s) return false;
  return /<think|<reasoning/i.test(s) || /^\s*</.test(s);
}
function endpoint(env, p) {
  return (p?.baseUrl || env.JINX_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "") + "/chat/completions";
}
function fallbackProvider(env) {
  const url = env.JINX_FALLBACK_URL;
  const model = env.JINX_FALLBACK_MODEL;
  const key = env.JINX_FALLBACK_KEY;
  if (!url || !model || !key) return null;
  return { baseUrl: String(url).replace(/\/+$/, ""), apiKey: String(key), model: String(model) };
}
function failoverable(e) {
  if (e instanceof ProviderError) return !e.filtered && !(e.status === 400 && /tool (call|message)/i.test(String(e.body || "")));
  if (e instanceof StreamFailure) return e.kind === "network" || e.kind === "idle";
  return false;
}
function intVar(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 500 ? Math.floor(n) : dflt;
}
function timeouts(env) {
  return {
    idleMs: intVar(env.JINX_IDLE_TIMEOUT_MS, 9e4),
    totalMs: intVar(env.JINX_CALL_TIMEOUT_MS, 3e5),
    hardMs: intVar(env.JINX_TOTAL_HARD_MS, 9e5)
  };
}
function jinxAliasOf(env) {
  const a = env && env.JINX_ALIAS;
  return typeof a === "string" && a.trim() ? a.trim() : (env && env.JINX_MODEL || "AI");
}
// ─── Panel provider registry — admin-switchable AI providers (v9.1) ───
function providerListOf(cfg) {
  const pv = cfg && cfg.providers;
  if (!pv || !Array.isArray(pv.list)) return { list: [], activeId: null };
  return { list: pv.list.filter((p) => p && p.baseUrl && p.apiKey), activeId: pv.activeId || null };
}
function hostLabel(u) {
  try {
    const h = new URL(u).host;
    return h.split(".")[0].slice(0, 20);
  } catch {
    return String(u).slice(0, 24);
  }
}
function maskKey(k) {
  k = String(k || "");
  return k.length <= 10 ? k.slice(0, 2) + "****" : k.slice(0, 6) + "…" + k.slice(-4);
}
var PROV_MODELS_CACHE = {};
// ─── v9.2 — vision input: user photos/documents reach the model ───
var PROV_CAPS_CACHE = {};
function provCapsKey(baseUrl, model) {
  let host = String(baseUrl || "");
  try { host = new URL(host).host; } catch {}
  return host + "|" + String(model || "");
}
async function modelSeesImages(env, cfg) {
  try {
    const prov = activeProviderOf(cfg);
    const baseUrl = (prov ? prov.baseUrl : String(env.JINX_BASE_URL || "")).replace(/\/+$/, "");
    const apiKey = prov ? prov.apiKey : env.JINX_API_KEY;
    const model = String(prov && prov.model || cfg && cfg.agent && cfg.agent.model || "");
    if (!baseUrl || !apiKey || !model) return false;
    const ck = provCapsKey(baseUrl, model);
    const hit = PROV_CAPS_CACHE[ck];
    if (hit && Date.now() - hit.at < 36e5) return hit.vision === true;
    let vision = null;
    try {
      const res = await fetch(baseUrl + "/models", { headers: { Authorization: "Bearer " + apiKey }, signal: AbortSignal.timeout(12e3) });
      if (res.ok) {
        const j = await res.json().catch(() => null);
        const arr = Array.isArray(j && j.data) ? j.data : Array.isArray(j) ? j : [];
        const m = arr.find((x) => x && String(x.id) === model);
        if (m && m.capabilities && typeof m.capabilities.vision === "boolean") vision = m.capabilities.vision;
        else if (m && Array.isArray(m.input_modalities)) vision = m.input_modalities.some((s) => String(s).toLowerCase() === "image");
      }
    } catch {}
    if (vision == null) vision = !/mercur/i.test(model) && /(deepseek|glm|gemini|gpt-?4o|gpt-?5|claude|fable|sonnet|haiku|opus|grok|kimi|qwen|llama|minimax|mimo|vision|-vl|vl-)/i.test(model);
    PROV_CAPS_CACHE[ck] = { at: Date.now(), vision: !!vision };
    return !!vision;
  } catch {
    return false;
  }
}
async function tgDownloadFile(env, fileId, maxBytes) {
  const info = await tg(env, "getFile", { file_id: fileId });
  const fp = info && info.file_path;
  if (!fp) return null;
  const base = (env.TELEGRAM_API_BASE || "https://api.telegram.org") + "/file/bot" + env.BOT_TOKEN;
  const res = await fetch(base + "/" + encodeURI(fp), { signal: AbortSignal.timeout(45e3) });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || (maxBytes && buf.length > maxBytes)) return null;
  return { b64: buf.toString("base64"), bytes: buf.length };
}
var IMG_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
var TXT_EXT_RE = /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|js|mjs|cjs|ts|jsx|tsx|py|rb|go|rs|java|c|h|cpp|hpp|cs|php|sql|sh|bash|zsh|ps1|ini|toml|log|tex|srt|vtt|css)$/i;
async function extractIncomingMedia(env, msg) {
  const out = { images: [], texts: [] };
  try {
    if (Array.isArray(msg.photo) && msg.photo.length) {
      const best = msg.photo[msg.photo.length - 1];
      if (best && best.file_id && (!best.file_size || best.file_size <= 9e6)) {
        const f = await tgDownloadFile(env, best.file_id, 9e6);
        if (f) out.images.push({ mime: "image/jpeg", b64: f.b64 });
      }
    }
    const doc = msg.document;
    if (doc && doc.file_id && (!doc.file_size || doc.file_size <= 6e6)) {
      const mt = String(doc.mime_type || "");
      const fn = String(doc.file_name || "");
      const isImg = /^image\/(jpe?g|png|webp|gif)$/i.test(mt) || (!mt && IMG_EXT_RE.test(fn));
      if (isImg) {
        const f = await tgDownloadFile(env, doc.file_id, 6e6);
        if (f) out.images.push({ mime: mt || "image/jpeg", b64: f.b64 });
      } else if (/^text\//i.test(mt) || /application\/(json|xml|x-yaml|javascript|typescript|x-sh|sql)/i.test(mt) || TXT_EXT_RE.test(fn)) {
        const f = await tgDownloadFile(env, doc.file_id, 9e5);
        if (f) {
          let t = "";
          try { t = Buffer.from(f.b64, "base64").toString("utf-8"); } catch {}
          if (t && t.trim()) out.texts.push({ name: fn.slice(0, 80) || "file.txt", text: t });
        }
      }
    }
  } catch {}
  return out;
}
function reqWithoutImages(req) {
  if (!req || !Array.isArray(req.messages)) return req;
  let changed = false;
  const messages = req.messages.map((m) => {
    if (m && Array.isArray(m.content)) {
      changed = true;
      const t = m.content.filter((p) => p && p.type === "text").map((p) => String(p.text || "")).join("\n").trim();
      return { ...m, content: t || "[an image was attached, but this fallback model cannot see images]" };
    }
    return m;
  });
  return changed ? { ...req, messages } : req;
}
// ─── Jinx key pool — round-robin (LRU) with cooldown, mirrors the gateway ───
var JINX_KEY_POOL = { cfg: "", keys: [] };
function jinxPoolKeys(env) {
  const raw = env && env.JINX_API_KEYS ? String(env.JINX_API_KEYS) : "";
  if (!raw.trim()) return [];
  if (JINX_KEY_POOL.cfg !== raw) {
    JINX_KEY_POOL.cfg = raw;
    JINX_KEY_POOL.keys = [...new Set(raw.split(",").map((k) => k.trim()).filter(Boolean))].map((key, idx) => ({ key, idx, cooldownUntil: 0, errorCount: 0, lastUsedAt: 0 }));
  }
  return JINX_KEY_POOL.keys;
}
function jinxPoolOrder(env) {
  const now = Date.now();
  return jinxPoolKeys(env).filter((k) => k.cooldownUntil <= now).sort((a, b) => (a.lastUsedAt || 0) - (b.lastUsedAt || 0));
}
function jinxPoolClientError(e) {
  return e instanceof ProviderError && e.status != null && [400, 404, 405, 409, 413, 422].includes(e.status);
}
function jinxPoolFail(env, k, e) {
  const status = e && typeof e.status === "number" ? e.status : null;
  k.errorCount++;
  let ms;
  if (status === 429) ms = Math.min(600000, 30000 * Math.pow(2, Math.min(k.errorCount - 1, 5)));
  else if (status === 402) {
    ms = 6 * 3600000;
    try {
      const t402 = Date.now();
      if (!k.__n402 || t402 - k.__n402 > 86400000) {
        k.__n402 = t402;
        void (async () => {
          try {
            const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'admin_id'").first().catch(() => null);
            let adminId = 0;
            try { adminId = Number(JSON.parse((r && r.value) || "0")) || 0; } catch {}
            if (adminId) {
              await fetch(`${env.TELEGRAM_API_BASE || "https://api.telegram.org"}/bot${env.BOT_TOKEN}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ chat_id: adminId, text: "\u26A0\uFE0F \u06CC\u06A9\u06CC \u0627\u0632 \u06A9\u0644\u06CC\u062F\u0647\u0627\u06CC \u067E\u0631\u0648\u0648\u0627\u06CC\u062F\u0631 \u0628\u0647 \u0633\u0642\u0641 \u067E\u0644\u0646 \u0631\u0627\u06CC\u06AF\u0627\u0646 \u0631\u0633\u06CC\u062F (HTTP 402) \u0648 \u062A\u0627 \u06F6 \u0633\u0627\u0639\u062A \u0627\u0632 \u0686\u0631\u062E\u0634 \u062E\u0627\u0631\u062C \u0634\u062F. \u0627\u06AF\u0631 \u0647\u0645\u0647\u0654 \u06A9\u0644\u06CC\u062F\u0647\u0627 \u0647\u0645\u06CC\u0646 \u0648\u0636\u0639\u06CC\u062A \u0631\u0627 \u062F\u0627\u0634\u062A\u0647 \u0628\u0627\u0634\u0646\u062F\u060C \u0631\u0628\u0627\u062A \u062A\u0627 \u062A\u0645\u062F\u06CC\u062F \u067E\u0644\u0646 \u067E\u0627\u0633\u062E \u0646\u0645\u06CC\u200C\u062F\u0647\u062F." })
              }).catch(() => {});
            }
          } catch {}
        })();
      }
    } catch {}
  }
  else if (status === 401 || status === 403) ms = 3600000;
  else ms = 15000;
  k.cooldownUntil = Date.now() + ms;
}
var repairToolHistory = function (list) {
  if (!Array.isArray(list)) return list;
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (m && m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      out.push(m);
      var answered = {};
      var j = i + 1;
      while (j < list.length && list[j] && list[j].role === "tool") {
        var tm = list[j];
        if (tm.tool_call_id && !answered[tm.tool_call_id]) {
          answered[tm.tool_call_id] = true;
          out.push(tm.content == null || tm.content === "" ? { ...tm, content: "(no output)" } : tm);
        }
        j++;
      }
      for (var k2 = 0; k2 < m.tool_calls.length; k2++) {
        var tc = m.tool_calls[k2];
        if (tc && tc.id && !answered[tc.id]) out.push({ role: "tool", tool_call_id: tc.id, content: "(result unavailable)" });
      }
      i = j - 1;
      continue;
    }
    if (m && m.role === "tool") continue;
    out.push(m);
  }
  return out;
};
function buildBody(env, req, model) {
  const body = {
    model,
    messages: repairToolHistory(req.messages.map((m) => {
      const out = { role: m.role, content: m.content };
      if (m.tool_calls) out.tool_calls = m.tool_calls;
      if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
      if (m.name) out.name = m.name;
      return out;
    }))
  };
  if (req.tools?.length) body.tools = req.tools;
  if (req.stream) { body.stream = true; body.stream_options = { include_usage: true }; }
  if (req.temperature != null) body.temperature = req.temperature;
  if (req.max_tokens != null) body.max_tokens = req.max_tokens;
  // Only send vendor-specific fields to compatible model families. All
  // models also get local iteration, history and validation budgets.
  if (req.effort && /(?:^|\/)(?:gpt-5(?:[.-]|$)|o[134](?:-|$))/i.test(model)) {
    body.reasoning_effort = req.effort === "max" ? "high" : req.effort;
    delete body.temperature;
    if (body.max_tokens != null) {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }
  } else if (/deepseek/i.test(String(model))) {
    body.reasoning_effort = req.effort === "max" ? "max" : "high";
  }
  return body;
}
function headers(env, p) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${p && p.apiKey || env.JINX_API_KEY}`
  };
}
function assembleToolCalls(pieces) {
  const out = [];
  for (const idx of [...pieces.keys()].sort((a, b) => a - b)) {
    const p = pieces.get(idx);
    out.push({ index: idx, id: p.id, type: "function", function: { name: p.name, arguments: p.args } });
  }
  return out;
}
async function guardedFetch(env, req, body, opts, p) {
  const { idleMs, totalMs, hardMs } = timeouts(env);
  const startedAt = Date.now();
  const hardAt = Math.min(req.deadlineAt || Infinity, startedAt + hardMs);
  if (hardAt <= startedAt) throw new StreamFailure("total", "Model call deadline already expired");
  const ac = new AbortController();
  let reason = null;
  const fail = (fallbackKind, why, partial = "") => {
    if (!reason) reason = fallbackKind;
    const kind = reason === "external" ? fallbackKind : reason;
    return new StreamFailure(kind, why, partial);
  };
  const onExternal = () => {
    reason = "external";
    ac.abort();
  };
  if (req.signal) {
    if (req.signal.aborted) {
      reason = "external";
      ac.abort();
    } else {
      req.signal.addEventListener("abort", onExternal, { once: true });
    }
  }
  let idleTimer = null;
  const armIdle = () => {
    if (!opts.idle) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      reason = "idle";
      ac.abort();
    }, idleMs);
  };
  let totalTimer = null;
  let totalAt = Math.min(startedAt + totalMs, hardAt);
  const armTotal = () => {
    if (totalTimer) clearTimeout(totalTimer);
    totalTimer = setTimeout(() => {
      reason = "total";
      ac.abort();
    }, Math.max(0, totalAt - Date.now()));
  };
  const lease = () => {
    const next = Math.min(Date.now() + totalMs, hardAt);
    if (next > totalAt) {
      totalAt = next;
      armTotal();
    }
  };
  const done = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
    if (req.signal) req.signal.removeEventListener("abort", onExternal);
  };
  armIdle();
  armTotal();
  try {
    const res = await fetch(endpoint(env, p), {
      method: "POST",
      headers: headers(env, p),
      body: JSON.stringify(body),
      signal: ac.signal
    });
    return { res, done, poke: () => {
      armIdle();
      lease();
    }, fail };
  } catch (e) {
    done();
    if (reason === "external") throw e;
    if (reason === "idle") throw fail("idle", `No data from the model for ${Math.round(idleMs / 1e3)}s (stalled stream)`);
    if (reason === "total") throw fail("total", `Model call exceeded its time budget (${Math.round((Date.now() - startedAt) / 1e3)}s, progress lease expired)`);
    throw fail("network", `Network error calling the model: ${e instanceof Error ? e.message : String(e)}`);
  }
}
async function streamOnce(env, body, req, p) {
  const { res, done, poke, fail } = await guardedFetch(env, req, body, { idle: true }, p);
  // Some OpenAI-compatible servers return a normal JSON completion even
  // when asked to stream. Consume that response without a second model call.
  if (!res.ok || !res.body || /^application\/json\b/i.test(res.headers.get("content-type") || "")) {
    return readCompletion(res, req, done, fail);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const acc = { content: "", cleanContent: "", cleanLen: 0, thinkLen: 0, reasoning: null, toolCalls: [], usage: void 0, finish: void 0 };
  const reasoning = new ReasoningSink();
  const toolPieces = /* @__PURE__ */ new Map();
  let toolCallStarted = false;
  let lastToolIdx = -1;
  const refreshClean = () => {
    const split = mayContainThink(acc.content) ? stripThink(acc.content) : { content: acc.content, thinking: "" };
    if (split.thinking.length > acc.thinkLen) {
      reasoning.push([{ type: "thinking", data: split.thinking.slice(acc.thinkLen), index: THINK_IDX }]);
      acc.thinkLen = split.thinking.length;
    }
    acc.cleanContent = split.content;
    if (acc.cleanContent.length > acc.cleanLen) {
      const piece = acc.cleanContent.slice(acc.cleanLen);
      acc.cleanLen = acc.cleanContent.length;
      req.onContentDelta?.(piece, acc.cleanContent);
    }
  };
  const handleChunk = (json) => {
    if (json && typeof json === "object" && json.error) {
      throw new ProviderError(500, JSON.stringify(json.error));
    }
    const choice = json?.choices?.[0];
    if (choice?.finish_reason === "content_filter") throw new ProviderError(400, "content_filter");
    const delta = choice?.delta;
    if (delta) {
      if (typeof delta.content === "string" && delta.content) {
        acc.content += delta.content;
        refreshClean();
      }
      if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
        reasoning.push([{ type: "text", data: delta.reasoning_content, index: RCONTENT_IDX }]);
      }
      if (typeof delta.reasoning === "string" && delta.reasoning) {
        reasoning.push([{ type: "text", data: delta.reasoning, index: RSTRING_IDX }]);
      }
      if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length) {
        reasoning.push(delta.reasoning_details);
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length) {
        if (!toolCallStarted) {
          toolCallStarted = true;
          try { req.onToolCallStart?.(); } catch {}
        }
        for (const tc of delta.tool_calls) {
          let i;
          if (typeof tc.index === "number") {
            i = tc.index;
            // Some gateways reset index: 0 for a second distinct tool call with a new id
            const existing = toolPieces.get(i);
            if (existing && tc.id && existing.id && existing.id !== tc.id) {
              i = Math.max(...toolPieces.keys()) + 1;
            }
          } else if (tc.id) {
            const existingEntry = [...toolPieces.entries()].find(([, v]) => v.id === tc.id);
            i = existingEntry ? existingEntry[0] : (lastToolIdx >= 0 ? lastToolIdx + 1 : 0);
          } else {
            i = lastToolIdx >= 0 ? lastToolIdx : 0;
          }
          lastToolIdx = i;
          let p2 = toolPieces.get(i);
          if (!p2) {
            p2 = { id: "", name: "", args: "" };
            toolPieces.set(i, p2);
          }
          if (tc.id) p2.id = tc.id;
          if (tc.function?.name) p2.name = tc.function.name;
          if (typeof tc.function?.arguments === "string") p2.args += tc.function.arguments;
        }
      }
    }
    if (choice?.finish_reason) acc.finish = choice.finish_reason;
    if (json?.usage) acc.usage = json.usage;
  };
  let complete = false;
  function readLine(line) {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") { complete = true; return; }
    if (!payload) return;
    let chunk;
    try { chunk = JSON.parse(payload); }
    catch { throw new Error("Invalid JSON in model stream"); }
    handleChunk(chunk);
  }
  try {
    while (!complete) {
      const { done: eof, value } = await reader.read();
      if (eof) {
        readLine((buf + decoder.decode()).trim());
        break;
      }
      poke();
      buf += decoder.decode(value, { stream: true });
      let nl;
      while (!complete && (nl = buf.indexOf("\n")) !== -1) {
        readLine(buf.slice(0, nl).trim());
        buf = buf.slice(nl + 1);
      }
    }
    if (!acc.finish && !complete) throw new Error("Model stream ended before completion");
    if (!acc.finish && !acc.content && !toolPieces.size) throw new Error("Empty model stream");
  } catch (e) {
    if (e instanceof ProviderError || req.signal?.aborted) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw fail("network", `Stream died mid-generation: ${why}`, acc.cleanContent);
  } finally {
    done();
    void reader.cancel().catch(() => {});
  }
  acc.reasoning = reasoning.toArray();
  acc.toolCalls = assembleToolCalls(toolPieces);
  const message = {
    role: "assistant",
    content: acc.cleanContent || null,
    tool_calls: acc.toolCalls.length ? acc.toolCalls : null,
    ...acc.reasoning ? { reasoning_details: acc.reasoning } : {}
  };
  return { message, usage: acc.usage, finish_reason: acc.finish };
}
async function once(env, body, req, p) {
  const { res, done, fail } = await guardedFetch(env, req, body, { idle: false }, p);
  return readCompletion(res, req, done, fail);
}
async function readCompletion(res, req, done, fail) {
  let txt;
  try {
    txt = await res.text();
  } catch (e) {
    done();
    if (req.signal?.aborted) throw e;
    throw fail("network", `Response body lost: ${e instanceof Error ? e.message : String(e)}`);
  }
  done();
  if (!res.ok) throw new ProviderError(res.status, txt);
  let json;
  try {
    json = JSON.parse(txt);
  } catch {
    throw new ProviderError(res.status, "invalid JSON");
  }
  if (json?.error) throw new ProviderError(500, JSON.stringify(json.error));
  if (json?.choices?.[0]?.finish_reason === "content_filter") throw new ProviderError(400, "content_filter");
  const msg = json?.choices?.[0]?.message;
  if (!msg) throw new ProviderError(res.status, "no message in response");
  const split = stripThink(msg.content ?? "");
  const extraReasoning = [];
  if (split.thinking) extraReasoning.push({ type: "thinking", data: split.thinking, index: THINK_IDX });
  if (typeof msg.reasoning_content === "string" && msg.reasoning_content) {
    extraReasoning.push({ type: "text", data: msg.reasoning_content, index: RCONTENT_IDX });
  }
  if (typeof msg.reasoning === "string" && msg.reasoning) {
    extraReasoning.push({ type: "text", data: msg.reasoning, index: RSTRING_IDX });
  }
  const details = [...Array.isArray(msg.reasoning_details) ? msg.reasoning_details : [], ...extraReasoning];
  const message = {
    role: "assistant",
    content: split.content || null,
    tool_calls: msg.tool_calls ?? null,
    ...details.length ? { reasoning_details: details } : {},
    ...msg.tool_call_id ? { tool_call_id: msg.tool_call_id } : {}
  };
  return { message, usage: json?.usage, finish_reason: json?.choices?.[0]?.finish_reason };
}
async function chat(env, req, model) {
  const cfgPr = await (await import("../lib/settings.js")).getConfig(env);
  const prov = activeProviderOf(cfgPr);
  const mdl = model || prov && prov.model || cfgPr.agent.model;
  const run = async (p, usedModel, input = req) => {
    const body = buildBody(env, input, usedModel);
    const request = () => req.stream ? streamOnce(env, body, input, p) : once(env, body, input, p);
    let out;
    try { out = await request(); }
    catch (error) {
      if (!body.reasoning_effort || error.filtered || ![400,422].includes(error.status) ||
          !/reasoning[_ ]effort/i.test(error.body) || req.signal?.aborted) throw error;
      delete body.reasoning_effort;
      out = await request();
    }
    return { ...out, model: usedModel || mdl };
  };
  const primary = async () => {
    if (prov || !jinxPoolKeys(env).length) return run(prov, mdl);
    const pool = jinxPoolOrder(env);
    // buildRuntimeEnv also sets JINX_API_KEY to the first pool key. Do
    // not accidentally retry it when every configured key is cooling down.
    let lastErr;
    for (const cand of pool.slice(0, 6)) {
      cand.lastUsedAt = Date.now();
      try {
        const result = await run({ apiKey: cand.key }, mdl);
        cand.errorCount = 0;
        return result;
      } catch (e) {
        if (req.signal?.aborted || !failoverable(e) || jinxPoolClientError(e)) throw e;
        jinxPoolFail(env, cand, e);
        lastErr = e;
        console.warn(`[jinx] pool key #${cand.idx + 1} unavailable (${e.status || e.kind})`);
      }
    }
    throw lastErr ?? new ProviderError(429, "All provider keys are cooling down");
  };
  try {
    return await primary();
  } catch (e) {
    const fb = fallbackProvider(env);
    if (!fb || req.signal?.aborted || !failoverable(e) || jinxPoolClientError(e)) throw e;
    if (fb.baseUrl === (prov?.baseUrl || env.JINX_BASE_URL || "").replace(/\/+$/, "") && fb.model === mdl &&
        (fb.apiKey === (prov?.apiKey || env.JINX_API_KEY) || (!prov && jinxPoolKeys(env).some(k => k.key === fb.apiKey)))) throw e;
    console.warn(`[jinx] primary provider unavailable (${e.status || e.kind}), trying fallback model`);

    try {
      return await run(fb, fb.model, reqWithoutImages(req));
    } catch (e2) {
      if (e2.filtered || req.signal?.aborted) throw e2;
      if (e instanceof StreamFailure && e2 instanceof StreamFailure) {
        throw e2.partial.length > e.partial.length ? e2 : e;
      }
      throw e;
    }
  }
}
var ProviderError = class extends Error {
  status;
  body;
  constructor(status, body) {
    const filtered = /\bcontent_filter(?:_error)?\b/i.test(body);
    if (filtered) body = "content_filter";
    super(`AI provider error ${status}: ${body.slice(0, 300)}`);
    this.filtered = filtered;
    this.status = status;
    this.body = body;
  }
};
var StreamFailure = class extends Error {
  kind;
  /** Content received before the failure — deliverable as a truncated answer. */
  partial;
  constructor(kind, msg, partial = "") {
    super(msg);
    this.kind = kind;
    this.partial = partial;
  }
};
var THINK_IDX = 9990;
var RCONTENT_IDX = 9991;
var RSTRING_IDX = 9992;
var PAIRED_THINK = /<think(?:ing)?>([\s\S]*?)<\/think(?:ing)?>|<reasoning>([\s\S]*?)<\/reasoning>/gi;
var PARTIAL_THINK = /^\s*<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?|r(?:e(?:a(?:s(?:o(?:n(?:i(?:n(?:g)?)?)?)?)?)?)?)?)?$/i;
var ReasoningSink = class {
  pieces = /* @__PURE__ */ new Map();
  push(list) {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw;
      const idx = typeof r.index === "number" ? r.index : 0;
      let p = this.pieces.get(idx);
      if (!p) {
        p = { type: r.type || "text", _data: "" };
        this.pieces.set(idx, p);
      }
      if (r.format) p.format = r.format;
      if (typeof r.data === "string") p._data += r.data;
    }
  }
  toArray() {
    if (!this.pieces.size) return null;
    return [...this.pieces.keys()].sort((a, b) => a - b).map((i) => {
      const { _data, ...rest } = this.pieces.get(i);
      return { ...rest, data: _data };
    });
  }
};

export {
  PROV_CAPS_CACHE,
  PROV_MODELS_CACHE,
  ProviderError,
  StreamFailure,
  activeProviderOf,
  chat,
  hostLabel,
  jinxAliasOf,
  maskKey,
  modelSeesImages,
  provCapsKey,
  providerListOf,
  stripThink
};

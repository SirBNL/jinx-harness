// Jinx Harness — Intelligent Model Context Window Detector & Multi-Script Token Estimator
// Resolves model context limits via: (1) explicit override, (2) runtime overflow learning,
// (3) live provider /models metadata (cached in RAM + SQLite), (4) curated model family catalog,
// and (5) safe conservative fallback. Also provides BPE-calibrated multi-script token counting
// (Persian/Arabic, Latin, Code/JSON, CJK/Emoji, multimodal images, tool schemas).

const MODEL_META_CACHE = new Map(); // key: host|model -> { spec, at }
const LEARNED_LIMITS = new Map();   // key: host|model -> { contextTokens, learnedAt }
const META_TTL_MS = 6 * 3600 * 1000;
const DB_CACHE_KEY = "model_context_cache_v1";

// Curated catalog of model context windows, output caps, and approximate USD per 1M tokens.
// Ordered from most specific to most general.
const MODEL_CATALOG = [
  // OpenAI GPT-5 & GPT-4.1 family
  { re: /\bgpt-?5(?:[-._]|$)/i, ctx: 400000, out: 128000, inUsd: 1.25, outUsd: 10.0 },
  { re: /\bgpt-?4\.1(?:-mini|-nano)?\b/i, ctx: 1047576, out: 32768, inUsd: 2.0, outUsd: 8.0 },
  { re: /\bo[34](?:-mini|-pro)?\b/i, ctx: 200000, out: 100000, inUsd: 1.1, outUsd: 4.4 },
  { re: /\bo1(?:-mini|-preview|-pro)?\b/i, ctx: 200000, out: 100000, inUsd: 15.0, outUsd: 60.0 },
  { re: /\bgpt-?4o-mini\b/i, ctx: 128000, out: 16384, inUsd: 0.15, outUsd: 0.6 },
  { re: /\bgpt-?4o\b/i, ctx: 128000, out: 16384, inUsd: 2.5, outUsd: 10.0 },
  { re: /\bgpt-?4-turbo\b/i, ctx: 128000, out: 4096, inUsd: 10.0, outUsd: 30.0 },
  { re: /\bgpt-?4-32k\b/i, ctx: 32768, out: 4096, inUsd: 60.0, outUsd: 120.0 },
  { re: /\bgpt-?4\b/i, ctx: 8192, out: 4096, inUsd: 30.0, outUsd: 60.0 },
  { re: /\bgpt-?3\.5\b/i, ctx: 16385, out: 4096, inUsd: 0.5, outUsd: 1.5 },

  // Anthropic Claude family
  { re: /claude[-._]?(?:opus|sonnet|haiku)[-._]?4(?:[-._][567])?/i, ctx: 200000, out: 64000, inUsd: 3.0, outUsd: 15.0 },
  { re: /claude[-._]?4/i, ctx: 200000, out: 64000, inUsd: 3.0, outUsd: 15.0 },
  { re: /claude[-._]?3[._-]?7/i, ctx: 200000, out: 64000, inUsd: 3.0, outUsd: 15.0 },
  { re: /claude[-._]?3[._-]?5[-._]?haiku/i, ctx: 200000, out: 8192, inUsd: 0.8, outUsd: 4.0 },
  { re: /claude[-._]?3[._-]?5/i, ctx: 200000, out: 8192, inUsd: 3.0, outUsd: 15.0 },
  { re: /claude[-._]?3/i, ctx: 200000, out: 4096, inUsd: 3.0, outUsd: 15.0 },
  { re: /claude/i, ctx: 200000, out: 8192, inUsd: 3.0, outUsd: 15.0 },

  // Google Gemini family
  { re: /gemini[-._]?3/i, ctx: 1048576, out: 65536, inUsd: 1.25, outUsd: 10.0 },
  { re: /gemini[-._]?2\.5[-._]?flash/i, ctx: 1048576, out: 65536, inUsd: 0.15, outUsd: 0.6 },
  { re: /gemini[-._]?2\.5[-._]?pro/i, ctx: 1048576, out: 65536, inUsd: 1.25, outUsd: 10.0 },
  { re: /gemini[-._]?2\.0/i, ctx: 1048576, out: 8192, inUsd: 0.1, outUsd: 0.4 },
  { re: /gemini[-._]?1\.5[-._]?pro/i, ctx: 2097152, out: 8192, inUsd: 1.25, outUsd: 5.0 },
  { re: /gemini[-._]?1\.5/i, ctx: 1048576, out: 8192, inUsd: 0.075, outUsd: 0.3 },
  { re: /gemini/i, ctx: 1048576, out: 8192, inUsd: 0.3, outUsd: 1.2 },
  { re: /gemma[-._]?3/i, ctx: 128000, out: 8192, inUsd: 0.1, outUsd: 0.2 },

  // DeepSeek family
  { re: /deepseek[-._]?(?:r1|reasoner)/i, ctx: 128000, out: 32768, inUsd: 0.55, outUsd: 2.19 },
  { re: /deepseek[-._]?(?:v3|chat|coder)/i, ctx: 128000, out: 8192, inUsd: 0.27, outUsd: 1.1 },
  { re: /deepseek/i, ctx: 64000, out: 8192, inUsd: 0.27, outUsd: 1.1 },

  // Qwen / Alibaba family
  { re: /qwen[-._]?3(?:[-._]?\d+b)?/i, ctx: 131072, out: 32768, inUsd: 0.2, outUsd: 0.8 },
  { re: /qwq[-._]?32b/i, ctx: 131072, out: 32768, inUsd: 0.2, outUsd: 0.6 },
  { re: /qwen[-._]?2\.5[-._]?(?:72b|coder|max|plus)/i, ctx: 131072, out: 8192, inUsd: 0.3, outUsd: 0.9 },
  { re: /qwen/i, ctx: 32768, out: 8192, inUsd: 0.2, outUsd: 0.6 },

  // xAI Grok family
  { re: /grok[-._]?4/i, ctx: 256000, out: 32768, inUsd: 3.0, outUsd: 15.0 },
  { re: /grok[-._]?3[-._]?mini/i, ctx: 131072, out: 16384, inUsd: 0.3, outUsd: 0.5 },
  { re: /grok[-._]?[23]/i, ctx: 131072, out: 16384, inUsd: 3.0, outUsd: 15.0 },

  // Meta Llama family
  { re: /llama[-._]?4[-._]?scout/i, ctx: 1048576, out: 16384, inUsd: 0.15, outUsd: 0.5 },
  { re: /llama[-._]?4/i, ctx: 1048576, out: 16384, inUsd: 0.2, outUsd: 0.6 },
  { re: /llama[-._]?3\.[123]/i, ctx: 131072, out: 8192, inUsd: 0.18, outUsd: 0.6 },
  { re: /llama[-._]?3\b/i, ctx: 8192, out: 4096, inUsd: 0.1, outUsd: 0.3 },

  // Mistral family
  { re: /mistral[-._]?(?:large|medium|small|nemo)/i, ctx: 128000, out: 8192, inUsd: 0.2, outUsd: 0.6 },
  { re: /codestral/i, ctx: 256000, out: 8192, inUsd: 0.3, outUsd: 0.9 },
  { re: /mixtral/i, ctx: 32768, out: 4096, inUsd: 0.24, outUsd: 0.24 },

  // Moonshot Kimi / Zhipu GLM / MiniMax / Cohere / Mercury
  { re: /kimi[-._]?k2/i, ctx: 131072, out: 16384, inUsd: 0.6, outUsd: 2.5 },
  { re: /moonshot[-._]?v1[-._]?128k/i, ctx: 128000, out: 8192, inUsd: 0.6, outUsd: 2.0 },
  { re: /moonshot[-._]?v1[-._]?32k/i, ctx: 32768, out: 8192, inUsd: 0.3, outUsd: 1.0 },
  { re: /moonshot[-._]?v1[-._]?8k/i, ctx: 8192, out: 4096, inUsd: 0.15, outUsd: 0.5 },
  { re: /glm[-._]?4/i, ctx: 128000, out: 8192, inUsd: 0.5, outUsd: 2.0 },
  { re: /minimax/i, ctx: 200000, out: 16384, inUsd: 0.3, outUsd: 1.2 },
  { re: /command[-._]?r/i, ctx: 128000, out: 4096, inUsd: 0.5, outUsd: 1.5 },
  { re: /mercury/i, ctx: 128000, out: 16384, inUsd: 0.25, outUsd: 1.0 }
];

function cacheKeyOf(baseUrl, model) {
  let host = String(baseUrl || "default");
  try {
    host = new URL(host).host || host;
  } catch {
  }
  return `${host.toLowerCase()}|${String(model || "").trim().toLowerCase()}`;
}

function positiveInt(v, min = 1024, max = 10_000_000) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const f = Math.floor(n);
  return f >= min && f <= max ? f : null;
}

function parsePerMillionPrice(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  // OpenRouter returns price per single token (e.g. "0.0000025" = $2.5/1M).
  // Some providers return price per 1M already (e.g. 2.5).
  if (n === 0) return 0;
  return n < 0.01 ? Number((n * 1_000_000).toFixed(6)) : Number(n.toFixed(6));
}

function lookupCatalog(model) {
  const m = String(model || "").trim();
  if (!m) return null;
  // Explicit token hint in model name like "-32k", "-128k", "-1m"
  for (const entry of MODEL_CATALOG) {
    if (entry.re.test(m)) {
      return {
        contextTokens: entry.ctx,
        maxOutputTokens: entry.out,
        promptCostPer1M: entry.inUsd,
        completionCostPer1M: entry.outUsd,
        source: "catalog"
      };
    }
  }
  const suffixK = m.match(/[-_:/](\d{1,4})k\b/i);
  if (suffixK) {
    const k = Number(suffixK[1]);
    if (k >= 4 && k <= 2048) {
      return {
        contextTokens: k * 1024,
        maxOutputTokens: Math.min(16384, Math.floor(k * 256)),
        promptCostPer1M: 0,
        completionCostPer1M: 0,
        source: "catalog"
      };
    }
  }
  const suffixM = m.match(/[-_:/](\d)m\b/i);
  if (suffixM) {
    const mb = Number(suffixM[1]);
    if (mb >= 1 && mb <= 4) {
      return {
        contextTokens: mb * 1000000,
        maxOutputTokens: 32768,
        promptCostPer1M: 0,
        completionCostPer1M: 0,
        source: "catalog"
      };
    }
  }
  return null;
}

function parseContextLimitFromError(errOrMsg) {
  const msg = errOrMsg instanceof Error ? errOrMsg.message : String(errOrMsg || "");
  if (!msg) return null;
  const patterns = [
    /maximum context length is\s*([\d,_]+)\s*tokens/i,
    /context(?:_|\s)+length(?:\s+limit)?\s*(?:is|of|:|=)\s*([\d,_]+)/i,
    /context(?:_|\s)+window\s*(?:is|of|:|=)\s*([\d,_]+)/i,
    /exceeds?\s+(?:the\s+)?(?:maximum\s+)?(?:limit|context|window|token limit)\s*(?:of\s*)?([\d,_]+)/i,
    /max(?:imum)?\s+(?:input\s+)?tokens?\s*(?:is|of|:|=)\s*([\d,_]+)/i,
    /prompt is too long:\s*[\d,_]+\s*tokens\s*>\s*([\d,_]+)\s*maximum/i,
    /tokens\s*>\s*([\d,_]+)\s*(?:max|limit|maximum)/i
  ];
  for (const re of patterns) {
    const m = msg.match(re);
    if (m && m[1]) {
      const n = positiveInt(m[1].replace(/[,_]/g, ""), 2048, 4_000_000);
      if (n) return n;
    }
  }
  return null;
}

function learnContextFromError(baseUrl, model, errOrMsg) {
  const limit = parseContextLimitFromError(errOrMsg);
  if (!limit) return null;
  const key = cacheKeyOf(baseUrl, model);
  LEARNED_LIMITS.set(key, { contextTokens: limit, learnedAt: Date.now() });
  const existing = MODEL_META_CACHE.get(key);
  if (existing) {
    MODEL_META_CACHE.set(key, {
      at: Date.now(),
      spec: {
        ...existing.spec,
        contextTokens: limit,
        source: "learned"
      }
    });
  }
  return limit;
}

function extractModelEntryMeta(entry) {
  if (!entry || typeof entry !== "object") return null;
  const ctx = positiveInt(
    entry.context_length ??
    entry.context_window ??
    entry.max_model_len ??
    entry.input_token_limit ??
    entry.inputTokenLimit ??
    entry.max_input_tokens ??
    entry.max_context_length ??
    entry.top_provider?.context_length ??
    entry.limits?.context ??
    entry.architecture?.context_length
  );
  const out = positiveInt(
    entry.max_completion_tokens ??
    entry.max_output_tokens ??
    entry.output_token_limit ??
    entry.outputTokenLimit ??
    entry.top_provider?.max_completion_tokens ??
    entry.limits?.output,
    256,
    512000
  );
  const promptCostPer1M = parsePerMillionPrice(entry.pricing?.prompt ?? entry.pricing?.input);
  const completionCostPer1M = parsePerMillionPrice(entry.pricing?.completion ?? entry.pricing?.output);
  if (!ctx && !out && promptCostPer1M == null) return null;
  return {
    contextTokens: ctx,
    maxOutputTokens: out,
    promptCostPer1M,
    completionCostPer1M
  };
}

async function readDbModelCache(env, key) {
  try {
    if (!env?.DB) return null;
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(DB_CACHE_KEY).first();
    if (!row?.value) return null;
    const map = JSON.parse(row.value);
    const hit = map?.[key];
    if (hit && hit.spec && Date.now() - Number(hit.at || 0) < 24 * 3600 * 1000) {
      return hit.spec;
    }
  } catch {
  }
  return null;
}

async function writeDbModelCache(env, key, spec) {
  try {
    if (!env?.DB) return;
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(DB_CACHE_KEY).first().catch(() => null);
    let map = {};
    if (row?.value) {
      try { map = JSON.parse(row.value) || {}; } catch {}
    }
    // Keep at most 40 cached models to keep settings row tiny
    const keys = Object.keys(map);
    if (keys.length >= 40) {
      keys.sort((a, b) => (map[a]?.at || 0) - (map[b]?.at || 0));
      for (const old of keys.slice(0, keys.length - 30)) delete map[old];
    }
    map[key] = { at: Date.now(), spec };
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(DB_CACHE_KEY, JSON.stringify(map)).run();
  } catch {
  }
}

async function queryProviderModelsMeta(baseUrl, apiKey, model) {
  if (!baseUrl || !apiKey || !model) return null;
  const cleanBase = String(baseUrl).replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanBase}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    const target = String(model).trim().toLowerCase();
    const exact = list.find((x) => x && String(x.id || x.name || "").trim().toLowerCase() === target);
    const loose = exact || list.find((x) => {
      const id = String(x?.id || x?.name || "").trim().toLowerCase();
      return id && (id.endsWith("/" + target) || target.endsWith("/" + id));
    });
    return extractModelEntryMeta(loose);
  } catch {
    return null;
  }
}

function resolveModelSpecSync(env, cfg, opts = {}) {
  const model = String(opts.model || cfg?.agent?.model || env?.JINX_MODEL || "").trim();
  const baseUrl = String(opts.baseUrl || env?.JINX_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const key = cacheKeyOf(baseUrl, model);

  // 1. Explicit manual override via env or admin settings
  const overrideCtx = positiveInt(opts.overrideContext ?? cfg?.agent?.context_window ?? env?.JINX_CONTEXT_WINDOW);
  const catalog = lookupCatalog(model);
  if (overrideCtx) {
    return {
      model,
      contextTokens: overrideCtx,
      maxOutputTokens: positiveInt(cfg?.agent?.max_tokens, 256, 512000) || catalog?.maxOutputTokens || Math.min(16384, Math.floor(overrideCtx * 0.2)),
      promptCostPer1M: catalog?.promptCostPer1M ?? 0,
      completionCostPer1M: catalog?.completionCostPer1M ?? 0,
      source: "override"
    };
  }

  // 2. Runtime-learned limit from provider overflow errors
  const learned = LEARNED_LIMITS.get(key);
  if (learned) {
    return {
      model,
      contextTokens: learned.contextTokens,
      maxOutputTokens: catalog?.maxOutputTokens || Math.min(16384, Math.floor(learned.contextTokens * 0.2)),
      promptCostPer1M: catalog?.promptCostPer1M ?? 0,
      completionCostPer1M: catalog?.completionCostPer1M ?? 0,
      source: "learned"
    };
  }

  // 3. RAM cache (populated by live /models query)
  const hit = MODEL_META_CACHE.get(key);
  if (hit && Date.now() - hit.at < META_TTL_MS) {
    return { model, ...hit.spec };
  }

  // 4. Built-in model family catalog
  if (catalog) {
    return { model, ...catalog };
  }

  // 5. Safe fallback for unknown tool-capable models (exact lower limits are learned automatically via /models or overflow errors)
  return {
    model,
    contextTokens: 128000,
    maxOutputTokens: 8192,
    promptCostPer1M: 0,
    completionCostPer1M: 0,
    source: "fallback"
  };
}

async function detectModelContext(env, cfg, opts = {}) {
  const prov = opts.provider || null;
  const model = String(opts.model || prov?.model || cfg?.agent?.model || env?.JINX_MODEL || "").trim();
  const baseUrl = String(opts.baseUrl || prov?.baseUrl || env?.JINX_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const apiKey = String(opts.apiKey || prov?.apiKey || env?.JINX_API_KEY || "");
  const key = cacheKeyOf(baseUrl, model);

  // Explicit override wins immediately
  const overrideCtx = positiveInt(opts.overrideContext ?? cfg?.agent?.context_window ?? env?.JINX_CONTEXT_WINDOW);
  if (overrideCtx) {
    return resolveModelSpecSync(env, cfg, { model, baseUrl, overrideContext: overrideCtx });
  }

  // Learned runtime error limit wins over stale guesses
  const learned = LEARNED_LIMITS.get(key);
  if (learned) {
    return resolveModelSpecSync(env, cfg, { model, baseUrl });
  }

  // RAM cache hit
  const hit = MODEL_META_CACHE.get(key);
  if (hit && Date.now() - hit.at < META_TTL_MS) {
    return { model, ...hit.spec };
  }

  // SQLite persistent cache hit
  const dbHit = await readDbModelCache(env, key);
  if (dbHit && dbHit.contextTokens) {
    MODEL_META_CACHE.set(key, { at: Date.now(), spec: dbHit });
    return { model, ...dbHit };
  }

  const catalog = lookupCatalog(model);

  // Live provider /models probe (skipped in offline/unit mode when opts.skipFetch is set)
  if (!opts.skipFetch && baseUrl && apiKey && model) {
    const remote = await queryProviderModelsMeta(baseUrl, apiKey, model);
    if (remote && remote.contextTokens) {
      const spec = {
        contextTokens: remote.contextTokens,
        maxOutputTokens: remote.maxOutputTokens || catalog?.maxOutputTokens || Math.min(16384, Math.floor(remote.contextTokens * 0.2)),
        promptCostPer1M: remote.promptCostPer1M ?? catalog?.promptCostPer1M ?? 0,
        completionCostPer1M: remote.completionCostPer1M ?? catalog?.completionCostPer1M ?? 0,
        source: "provider_api"
      };
      MODEL_META_CACHE.set(key, { at: Date.now(), spec });
      void writeDbModelCache(env, key, spec);
      return { model, ...spec };
    }
  }

  const fallbackSpec = catalog || {
    contextTokens: 128000,
    maxOutputTokens: 8192,
    promptCostPer1M: 0,
    completionCostPer1M: 0,
    source: "fallback"
  };
  MODEL_META_CACHE.set(key, { at: Date.now(), spec: fallbackSpec });
  return { model, ...fallbackSpec };
}

// ─── Multi-script BPE-aware token estimator ──────────────────────────────────
// Standard chars/4 under-counts Persian/Arabic by >2x and vastly over-counts base64 images.
function estimateStringTokens(text) {
  if (!text) return 0;
  const s = typeof text === "string" ? text : String(text);
  const len = s.length;
  if (!len) return 0;

  let rtl = 0;      // Persian / Arabic / Hebrew
  let cjk = 0;      // CJK / Emoji / high Unicode
  let codeSym = 0;  // JSON/code punctuation that tokenizes densely
  let latin = 0;

  // Fast linear scan (no regex allocations on large buffers)
  const step = len > 40000 ? 4 : 1;
  for (let i = 0; i < len; i += step) {
    const cp = s.charCodeAt(i);
    if (cp >= 0x0590 && cp <= 0x06FF || (cp >= 0x0750 && cp <= 0x077F) || (cp >= 0xFB50 && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF)) {
      rtl++;
    } else if (cp >= 0x2E80) {
      cjk++;
    } else if (
      cp === 0x7B || cp === 0x7D || cp === 0x5B || cp === 0x5D ||
      cp === 0x3A || cp === 0x3B || cp === 0x22 || cp === 0x27 ||
      cp === 0x3C || cp === 0x3E || cp === 0x2F || cp === 0x5C ||
      cp === 0x28 || cp === 0x29 || cp === 0x3D
    ) {
      codeSym++;
    } else {
      latin++;
    }
  }

  const mult = step;
  const tokens =
    (rtl * mult) / 1.75 +
    (cjk * mult) / 1.15 +
    (codeSym * mult) / 1.6 +
    (latin * mult) / 3.85;
  return Math.max(1, Math.ceil(tokens));
}

// Weak keys keep cached work scoped to live transcripts and registered
// schemas. Never keep a global map of users' message strings.
const textEstimates = new WeakMap();
const schemaEstimates = new WeakMap();
function estimateMessageTokens(msg) {
  if (!msg || typeof msg !== "object") return 0;
  let total = 4; // message framing overhead
  if (msg.name) total += estimateStringTokens(msg.name) + 1;

  const c = msg.content;
  if (typeof c === "string") {
    const cached = textEstimates.get(msg);
    if (cached?.text === c) total += cached.tokens;
    else {
      const tokens = estimateStringTokens(c);
      textEstimates.set(msg, { text: c, tokens });
      total += tokens;
    }
  } else if (Array.isArray(c)) {
    for (const part of c) {
      if (!part) continue;
      if (part.type === "text") {
        total += estimateStringTokens(part.text || "");
      } else if (part.type === "image_url" || part.type === "input_image") {
        // Vision models charge ~765-1105 tokens per image regardless of base64 string size
        total += 1100;
      } else {
        total += estimateStringTokens(JSON.stringify(part));
      }
    }
  } else if (c && typeof c === "object") {
    total += estimateStringTokens(JSON.stringify(c));
  }

  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      total += 12;
      if (tc?.function?.name) total += estimateStringTokens(tc.function.name);
      if (tc?.function?.arguments) total += estimateStringTokens(tc.function.arguments);
    }
  }
  if (msg.tool_call_id) total += 4;
  return total;
}

function estimateToolsTokens(specs) {
  if (!Array.isArray(specs) || !specs.length) return 0;
  let total = 16;
  for (const s of specs) {
    try {
      // Registry entries are immutable by convention. MCP refresh replaces
      // the spec object, so a changed schema receives a fresh estimate.
      let tokens = schemaEstimates.get(s);
      if (tokens === undefined) {
        tokens = estimateStringTokens(JSON.stringify(s));
        if (s && typeof s === "object") schemaEstimates.set(s, tokens);
      }
      total += tokens;
    } catch {
      total += 80;
    }
  }
  return total;
}

function estimateTranscriptTokens(msgs, specs, calibration = 1) {
  let total = 3; // assistant priming
  if (Array.isArray(msgs)) {
    for (const m of msgs) total += estimateMessageTokens(m);
  }
  if (Array.isArray(specs) && specs.length) {
    total += estimateToolsTokens(specs);
  }
  const factor = Number.isFinite(calibration) && calibration >= 0.55 && calibration <= 1.85 ? calibration : 1;
  return Math.ceil(total * factor);
}

function estimateCostUsd(spec, promptTokens, completionTokens, cachedTokens = 0) {
  if (!spec) return 0;
  const inRate = Number(spec.promptCostPer1M) || 0;
  const outRate = Number(spec.completionCostPer1M) || 0;
  if (!inRate && !outRate) return 0;
  const cached = Math.min(Math.max(0, Number(cachedTokens) || 0), Math.max(0, Number(promptTokens) || 0));
  const uncachedPrompt = Math.max(0, (Number(promptTokens) || 0) - cached);
  // Cached prompt tokens typically cost ~25% of full input price across OpenAI/Anthropic/Gemini/DeepSeek
  const usd =
    (uncachedPrompt * inRate) / 1_000_000 +
    (cached * inRate * 0.25) / 1_000_000 +
    (Math.max(0, Number(completionTokens) || 0) * outRate) / 1_000_000;
  return Number(usd.toFixed(6));
}

function resetModelContextCachesForTests() {
  MODEL_META_CACHE.clear();
  LEARNED_LIMITS.clear();
}

export {
  detectModelContext,
  estimateCostUsd,
  estimateMessageTokens,
  estimateStringTokens,
  estimateToolsTokens,
  estimateTranscriptTokens,
  learnContextFromError,
  lookupCatalog,
  parseContextLimitFromError,
  resetModelContextCachesForTests,
  resolveModelSpecSync
};

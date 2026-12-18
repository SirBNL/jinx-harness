// Jinx Harness v2.5.1 — Agent Tool-Call Guard, Inline Salvage, Leak Prevention & Serialized Draft Controller
// Pure, dependency-free helpers so every edge case is directly unit-testable.

/**
 * Scan from `startIdx` (pointing at `{`) to find the matching closing `}` while respecting JSON strings/escapes.
 * Returns the end index (exclusive) if balanced, or -1 if truncated/unclosed.
 */
function findBalancedJsonEnd(text, startIdx) {
  if (!text || text[startIdx] !== "{") return -1;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function isAllowedName(name, allowedTools) {
  if (!name || typeof name !== "string") return false;
  if (!allowedTools) return true;
  if (allowedTools instanceof Set) return allowedTools.has(name);
  if (Array.isArray(allowedTools)) return allowedTools.includes(name);
  return true;
}

const KNOWN_HEAVY_TOOLS = new Set([
  "write_files",
  "edit_files",
  "create_file",
  "project_create",
  "export_project",
  "run_js",
  "run_project",
  "run_tests",
  "send_widget",
  "send_file",
  "send_message"
]);

/**
 * Detect whether `text` contains a leaked inline tool-call JSON payload or raw JSON-escaped code/HTML vomit.
 * Safe to call repeatedly during streaming (fast, no catastrophic regexes).
 */
function detectLeakedToolPayload(text, allowedTools = null) {
  const s = String(text || "");
  if (!s) return { leaked: false, toolName: null, cutIndex: -1, reason: "" };

  // 1. Explicit XML-style tool call tags emitted by some open-weight / proxy models
  const tagRe = /<(?:tool_call|function_call|invoke)\b|<\|tool_call/i;
  const tagM = tagRe.exec(s);
  if (tagM) {
    const nameM = /"(?:name|tool)"\s*:\s*"([a-zA-Z0-9_.-]+)"/.exec(s.slice(tagM.index, tagM.index + 240));
    return {
      leaked: true,
      toolName: nameM ? nameM[1] : null,
      cutIndex: tagM.index,
      reason: "xml_tool_tag"
    };
  }

  // 2. Inline JSON tool call: {"name":"write_files","arguments":...} or {"tool":"...","arguments":...}
  const inlineToolRe = /\{\s*"(?:name|tool)"\s*:\s*"([a-zA-Z0-9_.-]+)"\s*,\s*"(?:arguments|args|parameters)"\s*:/g;
  let m;
  while ((m = inlineToolRe.exec(s)) !== null) {
    const toolName = m[1];
    if (isAllowedName(toolName, allowedTools) || KNOWN_HEAVY_TOOLS.has(toolName)) {
      // Walk back to include an opening ```json fence right before it if present
      let cut = m.index;
      const before = s.slice(Math.max(0, cut - 24), cut);
      const fenceM = /```(?:json|javascript|js)?[ \t]*\r?\n[ \t]*$/i.exec(before);
      if (fenceM) cut -= fenceM[0].length;
      return {
        leaked: true,
        toolName,
        cutIndex: Math.max(0, cut),
        reason: "inline_tool_json"
      };
    }
  }

  // 3. Direct write_files / edit_files argument object leaked without wrapper: {"files":[{"path":"...","content":"...
  const filesArgRe = /\{\s*"files"\s*:\s*\[\s*\{\s*"path"\s*:\s*"[^"\n]{1,160}"\s*,\s*"content"\s*:/;
  const fm = filesArgRe.exec(s);
  if (fm) {
    return {
      leaked: true,
      toolName: "write_files",
      cutIndex: fm.index,
      reason: "inline_files_args"
    };
  }

  // 4. Raw JSON-escaped HTML/code continuation fragment (e.g. `</p>\n <section class=\"services\"`)
  // Outside legitimate fenced code blocks, literal `\"` + literal `\n` + HTML tags/attributes is a guaranteed JSON string leak.
  const withoutFences = s.replace(/```[\s\S]*?```/g, "");
  if (withoutFences.length >= 160) {
    const escQuotes = (withoutFences.match(/\\"/g) || []).length;
    const escNewlines = (withoutFences.match(/\\n/g) || []).length;
    const htmlOrCode = /<(?:!doctype|html|head|body|section|div|article|header|footer|nav|main|script|style|p|h[1-6]|span)\b|class=\\"|href=\\"|src=\\"/i.test(withoutFences);
    if ((escQuotes >= 6 && escNewlines >= 4 && htmlOrCode) || (escQuotes >= 14 && escNewlines >= 10)) {
      const firstEsc = Math.min(
        s.indexOf('\\"') >= 0 ? s.indexOf('\\"') : s.length,
        s.indexOf("\\n") >= 0 ? s.indexOf("\\n") : s.length
      );
      // Try to back up to the start of the corrupted line/fragment
      const lineStart = s.lastIndexOf("\n", Math.max(0, firstEsc - 1));
      return {
        leaked: true,
        toolName: "write_files",
        cutIndex: lineStart >= 0 ? lineStart : Math.max(0, firstEsc - 60),
        reason: "escaped_json_fragment"
      };
    }
  }

  return { leaked: false, toolName: null, cutIndex: -1, reason: "" };
}

/**
 * Extract COMPLETE valid inline tool calls emitted in `text` (for allowed tools),
 * and detect if any inline tool call was truncated/malformed or leaked raw escaped JSON.
 */
function extractInlineToolCalls(text, allowedTools = null) {
  const s = String(text || "");
  if (!s) return { calls: [], cleanText: "", truncatedTool: null, hasLeakedToolPayload: false };

  const calls = [];
  const spansToRemove = [];
  let truncatedTool = null;
  let seq = 0;

  // Match inline JSON tool call envelopes anywhere in text (including inside <tool_call> or ```json)
  const startRe = /\{\s*"(?:name|tool)"\s*:\s*"([a-zA-Z0-9_.-]+)"\s*,\s*"(?:arguments|args|parameters)"\s*:/g;
  let m;
  let scanFrom = 0;

  while (scanFrom < s.length) {
    startRe.lastIndex = scanFrom;
    m = startRe.exec(s);
    if (!m) break;

    const toolName = m[1];
    if (!isAllowedName(toolName, allowedTools)) {
      scanFrom = m.index + m[0].length;
      continue;
    }

    const endIdx = findBalancedJsonEnd(s, m.index);
    if (endIdx < 0) {
      truncatedTool = toolName;
      break;
    }

    const rawObjStr = s.slice(m.index, endIdx);
    let parsed = null;
    try {
      parsed = JSON.parse(rawObjStr);
    } catch {
      truncatedTool = toolName;
      break;
    }

    const rawArgs = parsed.arguments ?? parsed.args ?? parsed.parameters ?? {};
    let argsStr;
    if (typeof rawArgs === "string") {
      try {
        JSON.parse(rawArgs);
        argsStr = rawArgs;
      } catch {
        truncatedTool = toolName;
        break;
      }
    } else if (rawArgs && typeof rawArgs === "object") {
      argsStr = JSON.stringify(rawArgs);
    } else {
      argsStr = "{}";
    }

    seq++;
    calls.push({
      id: `call_inline_${Date.now().toString(36)}_${seq}`,
      type: "function",
      function: { name: toolName, arguments: argsStr }
    });

    // Expand removal span to cover optional surrounding <tool_call>...</tool_call> or ```json...```
    let spanStart = m.index;
    let spanEnd = endIdx;
    const before = s.slice(Math.max(0, spanStart - 32), spanStart);
    const openWrap = /(?:<(?:tool_call|function_call)\b[^>]*>\s*|```(?:json|js|javascript)?[ \t]*\r?\n[ \t]*)$/i.exec(before);
    if (openWrap) spanStart -= openWrap[0].length;

    const after = s.slice(spanEnd, Math.min(s.length, spanEnd + 32));
    const closeWrap = /^\s*(?:<\/(?:tool_call|function_call)>|\r?\n?[ \t]*```)/i.exec(after);
    if (closeWrap) spanEnd += closeWrap[0].length;

    spansToRemove.push([spanStart, spanEnd]);
    scanFrom = spanEnd;
  }

  // Reconstruct clean prose without extracted tool JSON spans
  let cleanText = s;
  if (spansToRemove.length) {
    let out = "";
    let cursor = 0;
    for (const [a, b] of spansToRemove) {
      if (a > cursor) out += s.slice(cursor, a);
      cursor = Math.max(cursor, b);
    }
    if (cursor < s.length) out += s.slice(cursor);
    cleanText = out.replace(/\n{3,}/g, "\n\n").trim();
  }

  // After stripping valid extracted calls, check if any residual leaked/truncated payload remains
  const residual = detectLeakedToolPayload(cleanText, allowedTools);
  const hasLeakedToolPayload = Boolean(truncatedTool || residual.leaked);
  if (!truncatedTool && residual.toolName) truncatedTool = residual.toolName;

  return {
    calls,
    cleanText,
    truncatedTool,
    hasLeakedToolPayload
  };
}

/**
 * Strip any leaked inline tool-call / escaped-JSON tail from text so raw JSON NEVER leaks to Telegram drafts or replies.
 */
function stripLeakedToolTail(text, allowedTools = null) {
  const s = String(text || "");
  if (!s) return "";
  const det = detectLeakedToolPayload(s, allowedTools);
  if (!det.leaked) return s;
  if (det.cutIndex <= 0) return "";
  return s.slice(0, det.cutIndex).trimEnd();
}

/**
 * Validate tool-call arguments JSON and produce actionable recovery instructions when truncated or malformed.
 */
function diagnoseToolArgsError(toolName, rawArgs, finishReason = "") {
  const raw = typeof rawArgs === "string" ? rawArgs : "";
  if (!raw.trim()) return { ok: true, args: {} };
  try {
    const parsed = JSON.parse(raw);
    return { ok: true, args: parsed && typeof parsed === "object" ? parsed : {} };
  } catch (e) {
    const parseErr = e instanceof Error ? e.message : String(e);
    const likelyTruncated =
      finishReason === "length" ||
      raw.length >= 2500 ||
      /unterminated|unexpected end|end of json/i.test(parseErr);

    if (toolName === "write_files") {
      return {
        ok: false,
        truncated: likelyTruncated,
        error:
          `write_files arguments JSON was ${likelyTruncated ? "TRUNCATED by the output token limit" : "malformed"} ` +
          `(${raw.length} chars; ${parseErr}). ` +
          `RECOVERY REQUIRED: Write ONE concise, complete file per write_files call (keep each file under ~220 lines / 8 KB). ` +
          `For a website/app, split across separate calls: e.g. call 1 -> index.html, call 2 -> styles.css, call 3 -> app.js, then check_syntax -> export_project. ` +
          `Never stuff multiple huge files into a single write_files call.`
      };
    }

    return {
      ok: false,
      truncated: likelyTruncated,
      error:
        `Invalid${likelyTruncated ? " (truncated)" : ""} JSON arguments for ${toolName} (${raw.length} chars; ${parseErr}). ` +
        `Retry with smaller, valid JSON arguments (split large payloads across multiple calls).`
    };
  }
}

const DELIVERABLE_REQUEST_RE =
  /(?:\bzip\b|\.zip\b|فایل\s*زیپ|زیپ|سایت|وب[\u200c\s]?سایت|لندینگ|پروژه|اپلیکیشن|بنویس|بساز|بفرست|تحویل|خروجی|خب\s*چیشد|تموم\s*نشد|ادامه\s*بده|build\s+(?:a|me|the)\s+(?:site|website|app|project)|export|send\s+(?:me\s+)?(?:a\s+)?(?:zip|file))/i;

const ZIP_OR_FILE_REQUEST_RE =
  /(?:\bzip\b|\.zip\b|فایل\s*زیپ|زیپ|فایل(?:ش)?\s*(?:رو|را)?\s*(?:بفرست|تحویل|بده)|تحویلش\s*بد|export|archive|downloadable|send\s+(?:me\s+)?(?:a\s+)?(?:zip|file))/i;

const PREMATURE_PROMISE_RE =
  /(?:الان\s+دارم\s+(?:کاملش|می[\u200c\s]?سازم|می[\u200c\s]?نویسم|آماده|انجام)|در\s+حال\s+(?:نوشتن|ساخت|تکمیل|آماده[\u200c\s]?سازی)|تا\s+zip\s+واقعی|در\s+نوبت\s+بعد|فقط\s+(?:بنویس|بگو)\s*[«"']?ادامه\s*بده|اگر\s+(?:بنویسی|بگویی|بگی)\s*[«"']?(?:ادامه\s*بده|از\s*نو)|سهم\s+ابزار|بودجه(?:ٔ)?\s+ابزار|i'?m\s+(?:building|writing|creating|working\s+on)\s+it\s+now|working\s+on\s+it\s+right\s+now|will\s+deliver\s+the\s+zip|just\s+(?:say|reply)\s+["']?continue)/i;

const BOOKKEEPING_TOOLS = new Set([
  "plan",
  "update_plan",
  "search_skills",
  "load_skill",
  "read_skill_resource",
  "project_snapshot",
  "list_files",
  "project_symbols",
  "kb_list"
]);

const DELIVERY_GRACE_TOOLS = new Set([
  "export_project",
  "send_file",
  "send_photo",
  "send_widget",
  "update_plan"
]);

/**
 * True when every tool call in a turn is pure planning/discovery/bookkeeping so it shouldn't cannibalize
 * the core coding/research/delivery iteration budget.
 */
function isBookkeepingTurn(toolCalls) {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return false;
  return toolCalls.every((tc) => BOOKKEEPING_TOOLS.has(tc?.function?.name));
}

/**
 * Detect when the model is about to exit the tool loop with a short "I'm working on it now..." or
 * "just say continue" promise while the user explicitly asked for a deliverable and no delivery tool has succeeded yet.
 */
function isPrematureWorkingPromise(text, opts = {}) {
  const s = String(text || "").trim();
  if (!s || s.length > 1400) return false;
  if (opts.hadDeliveryTool) return false;
  if (!DELIVERABLE_REQUEST_RE.test(String(opts.userText || ""))) return false;
  if (!PREMATURE_PROMISE_RE.test(s)) return false;
  // Don't interrupt if the model is clearly reporting a real hard error
  if (/\b(?:insufficient_quota|429|rate limit|unauthorized|401|403|permission denied)\b/i.test(s)) return false;
  return true;
}

/**
 * Autonomous Completion Gate: blocks premature plain-text exit when the user requested a file/ZIP
 * and the agent either created/wrote workspace files without calling export_project/send_file,
 * or ended with a "say continue / I'm building it now" promise.
 */
function checkCompletionGate({ content, userText = "", createdProject = false, wroteWorkspaceFiles = false, deliveredViaTool = false }) {
  if (deliveredViaTool) return { block: false, reason: "", nudge: "" };
  const s = String(content || "").trim();
  if (!s) return { block: false, reason: "", nudge: "" };
  if (/\b(?:insufficient_quota|429|unauthorized|401|403|permission denied)\b/i.test(s)) {
    return { block: false, reason: "", nudge: "" };
  }

  const wantsZip = ZIP_OR_FILE_REQUEST_RE.test(String(userText || ""));
  if (wantsZip && wroteWorkspaceFiles) {
    return {
      block: true,
      reason: "unexported_workspace",
      nudge:
        "[system] COMPLETION GATE: You have written files in the project workspace and the user explicitly requested a downloadable ZIP/file, " +
        "but you have NOT called export_project (or send_file) yet! Do NOT ask the user to say 'continue'. " +
        "Finish any remaining files, run check_syntax if needed, and call export_project RIGHT NOW in this turn so the user receives the real ZIP."
    };
  }

  if (wantsZip && createdProject && isPrematureWorkingPromise(s, { userText, hadDeliveryTool: false })) {
    return {
      block: true,
      reason: "empty_project_promise",
      nudge:
        "[system] COMPLETION GATE: You created the project workspace but wrote ZERO files and tried to end your turn asking the user to continue! " +
        "You STILL have tool budget right now. Write the project files now (1-2 concise files per write_files call), run check_syntax, and call export_project BEFORE giving your final reply."
    };
  }

  if (isPrematureWorkingPromise(s, { userText, hadDeliveryTool: false })) {
    return {
      block: true,
      reason: "premature_promise",
      nudge:
        "[system] COMPLETION GATE: STOP announcing that you are working on it or asking the user to say 'continue' — ending your turn with plain text halts execution and delivers NOTHING. " +
        "Execute the required tools RIGHT NOW (project_create -> write_files with 1-2 concise files per call -> check_syntax -> export_project), and only reply to the user AFTER the deliverable has actually been sent."
    };
  }

  return { block: false, reason: "", nudge: "" };
}

/**
 * Classify LLM provider / network errors so we retry genuine transient/rate-limit hiccups
 * and fail fast with honest, accurate diagnostics on hard quota/auth errors (NEVER lying about "tool budget").
 */
function classifyProviderError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  const status = typeof err?.status === "number" ? err.status : (() => {
    const m = /AI provider error (\d{3})\b/i.exec(msg);
    return m ? Number(m[1]) : 0;
  })();

  if (err?.filtered || /\bcontent_filter(?:_error)?\b/i.test(msg)) {
    return {
      kind: "content_filter", status, retriable: false, resetHint: "",
      userFa: "سرویس مدل برای این درخواست پاسخی نداد. اگر فکر می‌کنی اشتباهی شده، درخواستت را روشن‌تر بنویس.",
      userEn: "The model provider declined this request. If that seems unexpected, please clarify what you need."
    };
  }
  if (
    status === 402 ||
    /insufficient_quota|free usage is used up|billing|out of credits|credit balance|quota exceeded|exceeded your current quota/i.test(msg)
  ) {
    const resetM = /resets?\s+(?:at\s+)?([^\n."]{4,45})/i.exec(msg);
    return {
      kind: "quota",
      retriable: false,
      status: status || 429,
      resetHint: resetM ? resetM[1].trim() : "",
      userFa:
        "⚠️ سهمیهٔ کلید API پرووایدر مدل فعلی تمام شده است" +
        (resetM ? ` (ریست: ${resetM[1].trim()})` : "") +
        ". این خطا از سمت سرویس مدل است نه جینکس — از /panel پرووایدر یا مدل دیگری انتخاب کن.",
      userEn:
        "⚠️ Your active AI model provider's API quota/credits ran out" +
        (resetM ? ` (resets ${resetM[1].trim()})` : "") +
        ". Switch provider or model in /panel and retry."
    };
  }

  if (status === 401 || status === 403 || /invalid api key|incorrect api key|unauthorized|authentication failed/i.test(msg)) {
    return {
      kind: "auth",
      retriable: false,
      status: status || 401,
      resetHint: "",
      userFa: "🔐 کلید API پرووایدر فعلی نامعتبر یا منقضی است. از /panel کلید را بررسی یا تعویض کن.",
      userEn: "🔐 Active AI provider API key is invalid or unauthorized. Update it in /panel."
    };
  }

  if (status === 429 || /rate.?limit|too many requests/i.test(msg)) {
    return {
      kind: "rate_limit",
      retriable: true,
      status: 429,
      resetHint: "",
      userFa: "⏳ سرویس مدل موقتاً محدودیت سرعت (Rate Limit 429) برگرداند. چند ثانیه بعد دوباره امتحان کن یا از /panel مدل دیگری بزن.",
      userEn: "⏳ The AI provider returned a temporary rate limit (HTTP 429). Retry shortly or switch model in /panel."
    };
  }

  if (
    status >= 500 ||
    status === 408 ||
    /StreamFailure|stalled stream|timeout|network|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|terminated/i.test(msg)
  ) {
    return {
      kind: "transient",
      retriable: true,
      status: status || 503,
      resetHint: "",
      userFa: "🌐 ارتباط با سرور مدل قطع یا ناپایدار شد. دوباره پیام بده تا از ادامهٔ فایل‌های ذخیره‌شده ادامه دهم.",
      userEn: "🌐 Connection to the AI provider dropped mid-request. Retry to resume from saved workspace files."
    };
  }

  return {
    kind: "fatal",
    retriable: false,
    status: status || 0,
    resetHint: "",
    userFa: `❌ خطای سرویس مدل: ${msg.slice(0, 220)}`,
    userEn: `❌ Model provider error: ${msg.slice(0, 220)}`
  };
}

/**
 * Rolling loop/thrash detector for autonomous multi-wave runs.
 * Flags identical repeated tool calls (3x) or consecutive failures on the same tool (4x),
 * and reports whether recent iterations made real forward progress (safe to auto-continue).
 */
function createLoopGuard() {
  const recent = [];
  let nudgedLoops = 0;

  const fingerprint = (name, argsStr) => {
    const clean = String(argsStr || "").replace(/\s+/g, " ").trim();
    return `${name}::${clean.slice(0, 180)}::${clean.length}`;
  };

  return {
    record(name, argsStr, ok) {
      recent.push({ name: String(name || ""), fp: fingerprint(name, argsStr), ok: !!ok });
      if (recent.length > 24) recent.shift();
    },
    checkStuck() {
      if (recent.length < 3) return { stuck: false, reason: "", nudge: "" };
      const last = recent[recent.length - 1];
      // 3 identical tool+args calls in a row
      const tail3 = recent.slice(-3);
      if (tail3.every((r) => r.fp === last.fp)) {
        nudgedLoops++;
        return {
          stuck: true,
          reason: "identical_repeat",
          nudge:
            `[system] LOOP DETECTED: You called "${last.name}" with the exact same arguments 3 times in a row. ` +
            `STOP repeating it. Inspect the actual output/error, change your approach, or move immediately to the next step.`
        };
      }
      // 4 consecutive failed calls on the same tool
      if (recent.length >= 4) {
        const tail4 = recent.slice(-4);
        if (tail4.every((r) => !r.ok && r.name === last.name)) {
          nudgedLoops++;
          return {
            stuck: true,
            reason: "failure_thrash",
            nudge:
              `[system] FAILURE LOOP DETECTED: "${last.name}" failed 4 times consecutively. ` +
              `STOP retrying the same pattern — read the exact error message, reduce payload size or inspect the state, and try a different approach.`
          };
        }
      }
      return { stuck: false, reason: "", nudge: "" };
    },
    hasRecentProgress() {
      if (!recent.length) return false;
      const tail = recent.slice(-6);
      const okCount = tail.filter((r) => r.ok).length;
      const uniqueFps = new Set(tail.map((r) => r.fp)).size;
      return okCount >= 2 && uniqueFps >= 2 && nudgedLoops < 3;
    }
  };
}

/**
 * Serialized, race-free Telegram draft controller.
 * Ensures status/partial draft HTTP calls execute strictly in order, deduplicates rapid identical statuses,
 * and freezes permanently once final message delivery begins so stale drafts can NEVER pop up after delivery.
 */
function createDraftController({ enabled, sendStatusFn, sendPartialFn, minStatusGapMs = 1500 }) {
  let closed = false;
  let chain = Promise.resolve();
  let lastStatusKey = "";
  let lastStatusAt = 0;
  let lastPartialText = "";
  let shown = false;

  const enqueue = (task) => {
    if (!enabled || closed) return Promise.resolve();
    chain = chain
      .catch(() => {})
      .then(async () => {
        if (!enabled || closed) return;
        await task();
      })
      .catch(() => {});
    return chain;
  };

  return {
    isShown: () => shown,
    isClosed: () => closed,
    pushStatus(slot, text, opts = {}) {
      if (!enabled || closed) return Promise.resolve();
      const clean = String(text || "").trim();
      if (!clean) return Promise.resolve();
      const key = `${slot}:${clean}`;
      const nowMs = Date.now();
      if (!opts.force && key === lastStatusKey && nowMs - lastStatusAt < 8000) {
        return Promise.resolve();
      }
      if (!opts.force && opts.fromSubStatus && nowMs - lastStatusAt < minStatusGapMs) {
        return Promise.resolve();
      }
      lastStatusKey = key;
      lastStatusAt = nowMs;
      return enqueue(async () => {
        shown = true;
        await sendStatusFn(slot, clean);
      });
    },
    pushPartial(text) {
      if (!enabled || closed) return Promise.resolve();
      const clean = String(text || "").trim();
      if (!clean || clean === lastPartialText) return Promise.resolve();
      lastPartialText = clean;
      // Clear lastStatusKey because draft now shows prose instead of status
      lastStatusKey = "";
      return enqueue(async () => {
        shown = true;
        await sendPartialFn(clean);
      });
    },
    async close() {
      closed = true;
      await chain.catch(() => {});
    }
  };
}

export {
  BOOKKEEPING_TOOLS,
  DELIVERY_GRACE_TOOLS,
  checkCompletionGate,
  classifyProviderError,
  createDraftController,
  createLoopGuard,
  detectLeakedToolPayload,
  diagnoseToolArgsError,
  extractInlineToolCalls,
  findBalancedJsonEnd,
  isBookkeepingTurn,
  isPrematureWorkingPromise,
  stripLeakedToolTail
};

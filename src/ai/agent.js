// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/ai/agent.js

import { StreamFailure, activeProviderOf, chat, modelSeesImages, stripThink } from "./client.js";
import {
  DELIVERY_GRACE_TOOLS,
  checkCompletionGate,
  classifyProviderError,
  createDraftController,
  createLoopGuard,
  detectLeakedToolPayload,
  diagnoseToolArgsError,
  extractInlineToolCalls,
  isBookkeepingTurn,
  stripLeakedToolTail
} from "./guard.js";
import { buildSystemPrompt, isSocialTurn, statusText } from "./prompts.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { getUserPrefs, stylePromptDirective } from "../core/prefs.js";
import { analyzeContextBudget, isContextOverflow, smartCompactTranscript } from "../lib/compact.js";
import { mdToTgHtml, premiumize } from "../lib/format.js";
import { buildAmbientArchiveSummary } from "../lib/knowledge.js";
import { logEvent, notifyAdmin } from "../lib/log.js";
import { detectModelContext, estimateMessageTokens, estimateTranscriptTokens, learnContextFromError } from "../lib/model-context.js";
import { composeRichDoc, harvestUrls, hasImageRefs, imageUrlsOf, splitImageRefs, stripImagesForFallback } from "../lib/richmedia.js";
import { clearCancellation, getSnapshot, isCancelled } from "../lib/settings.js";
import { TOOL_SLOT, premiumMap, resolveSlot, slotBindings } from "../lib/slots.js";
import { sendChatAction, sendDocument, sendDraft, sendMessage, sendPhotoByUrl, sendRawText, sendRichDraft, sendRichMessage, answerGuestQuery } from "../lib/tg.js";
import { BACKGROUND_SOURCES, recordCompactionEvent, recordTokenUsage } from "../lib/tokens.js";
import { draftId, escHtml, isRtlText, now, pickLang, sleep, truncate } from "../lib/util.js";
import { JinxSec } from "../security/jinx-sec.js";
import { catalogLines } from "../skills/index.js";
import { coderPrompt, effortPrompt, reportText, studioAllows, verifyEdits } from "./studio.js";
import { currentThread, isPrivate, limits, nameThread, projectRevision, threadFor } from "../lib/studio.js";
import { turnButtons } from "../bot/studio-buttons.js";
import { PARALLEL_SAFE_TOOLS, enabledToolSpecs, executeTool } from "../tools/index.js";

function wrapCountingDb(db, ledger) {
  const count2 = () => {
    ledger.used++;
  };
  const wrapStmt = (stmt) => ({
    __d1: stmt,
    bind: (...a) => wrapStmt(stmt.bind(...a)),
    first: async (...a) => {
      count2();
      return stmt.first(...a);
    },
    all: async (...a) => {
      count2();
      return stmt.all(...a);
    },
    run: async (...a) => {
      count2();
      return stmt.run(...a);
    },
    raw: async (...a) => {
      count2();
      return stmt.raw(...a);
    }
  });
  return {
    ...db,
    prepare: (sql) => wrapStmt(db.prepare(sql)),
    batch: async (stmts) => {
      count2();
      return db.batch(stmts.map((s) => s?.__d1 ?? s));
    }
  };
}
function sanitizeRichMedia(html) {
  return html.replace(
    /<(img|video|audio|tg-document)\b([^>]*?)(?:\/>|>)(?:([\s\S]*?)<\/\1\s*>)?/gi,
    (_full, tagRaw, attrs) => {
      const tag = String(tagRaw).toLowerCase();
      const srcM = /src\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      let src = (srcM?.[1] ?? srcM?.[2] ?? "").trim();
      if (!/^https?:\/\/\S+$/i.test(src)) return "";
      src = src.replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;").replace(/"/g, "&quot;");
      const spoiler = /\btg-spoiler\b/i.test(attrs) ? " tg-spoiler" : "";
      return tag === "img" ? `<img src="${src}"${spoiler}/>` : `<${tag} src="${src}"${spoiler}></${tag}>`;
    }
  );
}
function hasUnclosedFence(text) {
  let open = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) open = !open;
  }
  return open;
}
function closeOpenFences(text) {
  return hasUnclosedFence(text) ? text + "\n```" : text;
}
function trimOverlap(acc, next) {
  const max = Math.min(240, acc.length, next.length);
  for (let n = max; n >= 24; n--) {
    if (acc.slice(-n) === next.slice(0, n)) return next.slice(n);
  }
  return next;
}
function stitch(acc, next) {
  if (!acc) return next;
  const head = acc.slice(0, 40);
  if (next.length >= acc.length * 0.8 && next.startsWith(head)) return next;
  return acc + trimOverlap(acc, next);
}
function slugify(title) {
  const s = title.toLowerCase().replace(/[^\u0600-\u06FF_a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return s || "jinx-page";
}
function splitForTelegram(text, max = 3e3) {
  const out = [];
  let buf = "";
  const push = () => {
    if (buf.trim()) out.push(buf);
    buf = "";
  };
  for (const para of text.split(/\n\n/)) {
    if (para.length > max) {
      push();
      for (const line of para.split("\n")) {
        if (line.length > max) {
          push();
          for (let i = 0; i < line.length; i += max) out.push(line.slice(i, i + max));
        } else if (buf.length + line.length + 1 > max) {
          push();
          buf = line;
        } else {
          buf = buf ? buf + "\n" + line : line;
        }
      }
    } else if (buf.length + para.length + 2 > max) {
      push();
      buf = para;
    } else {
      buf = buf ? buf + "\n\n" + para : para;
    }
  }
  push();
  return out.length ? out : [""];
}
async function historyFromDb(env, chatId, limit) {
  const rows2 = await env.DB.prepare(
    `SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user','assistant') AND content IS NOT NULL ORDER BY ts DESC, id DESC LIMIT ?`
  ).bind(chatId, limit).all();
  return (rows2.results || []).reverse().map((r) => {
    let text = stripThink(r.content || "").content;
    if (r.role === "assistant" && text) {
      text = stripLeakedToolTail(text);
    }
    return { role: r.role, content: text };
  }).filter((m) => m.content && m.content.trim());
}
async function memoriesFor(env, chatId, userId, queryText) {
  try { return await __JINX_V9__.smartMemories(env, chatId, userId, queryText); } catch { return []; }
}
function faDigits(s) {
  return s.replace(/\d/g, (d) => "\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9"[+d]);
}
function runDeadlineMs(env) {
  const n = Number(env.JINX_RUN_DEADLINE_MS);
  return Number.isFinite(n) && n >= 6e4 ? n : 12 * 60 * 1e3;
}
function checkpointWindowMs(env) {
  const n = Number(env.JINX_CHECKPOINT_MS);
  return Number.isFinite(n) && n >= 500 ? n : 4 * 60 * 1e3;
}
async function runAgent(env, req) {
  const subreqEarly = { used: 0 };
  const runEnv = { ...env, DB: wrapCountingDb(env.DB, subreqEarly) };
  env = runEnv;
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const resume = req.resume;
  const interactive = req.source === "private" && !req.answerWidget && isPrivate(req.chat, req.user);
  const studio = interactive ? (resume?.threadId
    ? await threadFor(env, req.user.id, resume.threadId)
    : await currentThread(env, req.user.id)) : null;
  if (studio?.kind === "coder" && cfg.tools.workspace === false) {
    await sendMessage(env, req.chat.id, (req.lang || req.user.language_code || cfg.lang.default).startsWith("fa")
      ? "کدنویسی غیرفعال است. با /work به محیط کار برگرد." : "Coding is disabled. Use /work to return to Work.");
    return { ok: false, error: "Workspace disabled" };
  }
  if (interactive && !studio) return { ok: false, error: "Conversation unavailable" };
  const coder = studio?.kind === "coder";
  const scope = studio?.scope ?? req.chat.id;
  const budget = studio && limits(studio, cfg);
  const lang = req.lang || pickLang(req.user?.language_code, cfg.lang.default);
  const admin = !!req.user && snap.admin_id === req.user.id;
  const hasBrowser = cfg.tools.browser !== false; // v3: the local fetch+render engine works without env.BROWSER
  const fa = lang.startsWith("fa");
  const ctx = {
    studio,
    env,
    chat: req.chat,
    user: req.user,
    admin,
    source: req.source,
    answerWidget: req.answerWidget,
    files: /* @__PURE__ */ new Map(),
    state: { ...resume?.codeState },
    toolCalls: resume?.toolCalls ?? 0,
    taskId: req.taskId,
    lang,
    signal: void 0,
    // wired below, once runAbort exists
    deadlineAt: void 0,
    onStatus: void 0
  };
  if (req.attachments && req.attachments.length) {
    for (const __jat of req.attachments) {
      try { ctx.files.set(__jat.name, { name: __jat.name, data: __jat.data, mime: __jat.mime }); } catch {}
    }
  }
  if (resume?.files?.length) {
    for (const [name, f] of resume.files) {
      if (f && f.name && f.data) ctx.files.set(name, f);
    }
  }
  if (resume?.plan?.length) ctx.state.plan = resume.plan;
  if (resume?.planWidget) ctx.state.planWidget = resume.planWidget;
  if (resume?.planTitle) ctx.state.planTitle = resume.planTitle;
  if (resume?.askSeq) ctx.state.askSeq = resume.askSeq;
  const isBgJob = BACKGROUND_SOURCES.includes(req.source);
  let history = [];
  if (!resume) {
    if (isBgJob) {
      history = req.jobHistory || [];
    } else if (req.source === "private" || req.source === "group") {
      history = await historyFromDb(env, scope, budget?.history ?? cfg.agent.context_messages);
    }
  }
  const userPrefs = !resume && req.user?.id ? await getUserPrefs(env, req.user.id).catch(() => null) : null;
  const userStyleDirective = userPrefs ? stylePromptDirective(userPrefs) : "";
  const guest = req.source === "guest";
  const social = !coder && isSocialTurn(env, req);
  const system = resume ? "" : coder ? await coderPrompt(env, studio, userStyleDirective) : buildSystemPrompt(env, {
    work: studio?.kind === "work",
    social,
    user: req.user,
    chat: req.chat,
    // v3: guests get their OWN small memory (scope 'guest', keyed by person, never
    // mixed into private-chat memory which reads scopes 'chat'/'user' only)
    memories: req.source === "guest" ? await JinxSec.guestMemoriesFor(env, req.user?.id ?? 0) : await memoriesFor(env, scope, req.user?.id ?? void 0, req.text),
    guest: req.source === "guest",
    jobGoal: req.jobGoal,
    settings: cfg,
    hasBrowser,
    userStyleDirective,
    bindings: social || guest ? [] : Array.from((await slotBindings(env)).values()),
    // v8.5 — show the model WHICH emoji carry premium versions, so it can
    // deliberately pick them (the fix for "can't use premium emoji right").
    premiumAlts: !social && !guest && cfg.premium.custom_emoji ? Array.from((await premiumMap(env)).keys()).slice(0, 40) : [],
    skillCatalog: social || guest ? [] : await catalogLines(env).catch(() => []),
    knowledgeDocs: social || req.source === "guest" ? [] : await buildAmbientArchiveSummary(env, { chatId: scope, userId: req.user?.id ?? null, limit: 8 }).catch(() => []),
    toolGroups: social ? [] : Object.entries(cfg.tools).filter(([k, on]) => on && (!studio || !["workspace","run_js"].includes(k))).map(([name]) => name)
  });
  const bgPromptTurn = req.source === "autonomous" || req.source === "mission"
    ? "[Proactive 24/7 wake-up] Evaluate the trigger or mission goal using tools as needed. If nothing warrants interrupting the user right now, reply with EXACTLY: [[SILENT]]"
    : "[Scheduled wake-up] Continue pursuing the job goal. Use tools as needed. Reply with plain text ONLY when the job is complete or blocked.";
  let userTurn = resume ? null : isBgJob ? { role: "user", content: bgPromptTurn } : req.text || Array.isArray(req.images) && req.images.length ? { role: "user", content: req.text } : null;
  if (userTurn && !isBgJob && Array.isArray(req.images) && req.images.length) {
    const sees = await modelSeesImages(env, cfg);
    if (sees) {
      const parts = [{ type: "text", text: req.text && req.text.trim() ? req.text : "The user sent image(s) without a caption. Look at them carefully, briefly state what they show, and offer relevant help. Reply in the user's language (default: Persian)." }];
      for (const im of req.images.slice(0, 3)) if (im && im.b64) parts.push({ type: "image_url", image_url: { url: "data:" + (im.mime || "image/jpeg") + ";base64," + im.b64 } });
      userTurn = { role: "user", content: parts };
    } else {
      userTurn = { role: "user", content: (req.text && req.text.trim() ? req.text + "\n\n" : "") + "[System note: the user attached " + req.images.length + " image(s), but the active AI model cannot process images. Tell the user kindly (in their language) that image understanding needs a vision-capable model, and that the admin can switch models from the panel. Never pretend to see the image.]" };
    }
  }
  const historyText = String(req.text || (Array.isArray(req.images) && req.images.length ? "[📷 " + req.images.length + " image(s) attached]" : ""));
  const instructions = guest || social ? system : system + (studio && !coder ? "\n" + effortPrompt(studio) : "") + "\n\n" + JinxSec.systemNote();
  const msgs = resume ? resume.msgs : [{ role: "system", content: instructions }, ...history];
  if (userTurn) msgs.push(userTurn);
  if (msgs.length === 1) return { ok: false, iterations: 0, toolCalls: 0, error: "nothing to send" };
  if (!resume && (req.source === "private" || req.source === "group")) {
    if (studio) await nameThread(env, studio, historyText);
    const userRow = await env.DB.prepare("INSERT INTO messages (chat_id, user_id, role, content, ts, meta) VALUES (?, ?, ?, ?, ?, ?)").bind(scope, req.user?.id ?? null, "user", historyText.slice(0, 8e3), now(), JSON.stringify({ source: req.source, message_id: req.replyToMessageId ?? null })).run();
    if (studio?.plan_only) ctx.state.turnId = userRow.meta.last_row_id;
  }
  const verifiedUrls = /* @__PURE__ */ new Set([...resume?.verifiedUrls || [], ...harvestUrls(req.text || "")]);
  const privateChat = req.chat.type === "private";
  const canDraft = privateChat && cfg.agent.stream && req.source !== "guest" && !isBgJob;
  const draftSeed = resume?.draftSeed ?? now();
  const dId = draftId(req.chat.id, draftSeed);
  let typingTimer = null;
  let tickerTimer = null;
  let phase = "think";
  let nextThinkRefresh = 25e3;
  const startedAt = Date.now();
  const totalStartedAt = resume?.totalStartedAt ?? startedAt;
  const SUBREQ_LIMIT = (() => {
    const n = Number(env.JINX_SUBREQ_LIMIT);
    return Number.isFinite(n) && n >= 20 ? n : 36;
  })();
  subreqEarly.used += 12;
  subreqEarly.limit = SUBREQ_LIMIT;
  const subreq = subreqEarly;
  const subBudgetLeft = () => subreq.used < SUBREQ_LIMIT;
  let uiSends = 0;
  let lastDraftAt = 0;
  let lastDraftPush = 0;
  let lastDraftLen = 0;
  const draftDue = (text) => {
    const minGap = uiSends < 5 ? 1600 : uiSends < 11 ? 4500 : 2e4;
    const enoughNew = lastDraftLen === 0 ? text.length >= 36 : text.length - lastDraftLen >= 64;
    if (Date.now() - lastDraftPush >= minGap && enoughNew) {
      lastDraftPush = Date.now();
      lastDraftLen = text.length;
      return true;
    }
    return false;
  };
  const runAbort = new AbortController();
  let cancelCache = { at: 0, val: false };
  const checkCancelled = async () => {
    if (runAbort.signal.aborted) return true;
    if (req.taskRun && !await req.taskRun.isCurrent()) return true;
    if (Date.now() - cancelCache.at < 12e3) return cancelCache.val;
    cancelCache = { at: Date.now(), val: await isCancelled(env, req.chat.id).catch(() => false) };
    if (cancelCache.val) subreq.used++;
    return cancelCache.val;
  };
  ctx.signal = runAbort.signal;
  ctx.deadlineAt = startedAt + runDeadlineMs(env) - 9e4;
  ctx.subreq = subreq;
  const stopTyping = () => {
    if (typingTimer) {
      clearInterval(typingTimer);
      typingTimer = null;
    }
    if (tickerTimer) {
      clearInterval(tickerTimer);
      tickerTimer = null;
    }
  };
  const startTyping = () => {
    if (req.source === "guest" || isBgJob) return;
    const sendTyping = () => {
      if (canDraft && lastDraftAt && Date.now() - lastDraftAt < 3e4) return;
      if (!subBudgetLeft()) return;
      subreq.used++;
      void sendChatAction(env, req.chat.id, "typing");
    };
    sendTyping();
    typingTimer = setInterval(sendTyping, 4200);
  };
  const composeStatus = async (slot, text) => {
    const r = await resolveSlot(env, slot);
    return {
      rich: r.customEmojiId ? [{ type: "custom_emoji", custom_emoji_id: r.customEmojiId, alternative_text: r.alt }, ` ${text}`] : `${r.alt} ${text}`,
      plain: `${r.alt} ${text}`
    };
  };
  const prettyDraft = (partial) => stripLeakedToolTail(stripThink(partial).content, ctx.allowedTools)
    .replace(/!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, (_m, alt) => alt ? `\u{1F5BC} ${alt}` : "\u{1F5BC}")
    .replace(/<img\b[^>]*>/gi, "\u{1F5BC}");
  const draftCtrl = createDraftController({
    enabled: canDraft,
    minStatusGapMs: 2500,
    sendStatusFn: async (slot, text) => {
      if (subreq.used >= SUBREQ_LIMIT) return;
      const c = await composeStatus(slot, text);
      uiSends++;
      subreq.used++;
      lastDraftAt = Date.now();
      if (cfg.agent.reply_mode === "rich") {
        await sendRichDraft(env, req.chat.id, dId, { statusRich: c.rich }, { can_stop: true, keep_on_stop: true });
      } else {
        await sendDraft(env, req.chat.id, dId, c.plain, { can_stop: true, keep_on_stop: true, parse_mode: "HTML" });
      }
    },
    sendPartialFn: async (cleanView) => {
      if (subreq.used >= SUBREQ_LIMIT) return;
      uiSends++;
      subreq.used++;
      lastDraftAt = Date.now();
      const view = cleanView.length > 3800 ? "\u2026" + cleanView.slice(-3700) : cleanView;
      if (cfg.agent.reply_mode === "rich") {
        await sendRichDraft(env, req.chat.id, dId, { markdown: view, is_rtl: isRtlText(view) }, { can_stop: true, keep_on_stop: true });
      } else {
        await sendDraft(env, req.chat.id, dId, view, { can_stop: true, keep_on_stop: true });
      }
    }
  });
  const showStatus = (slot, text, opts = {}) => draftCtrl.pushStatus(slot, text, opts);
  const showPartial = (partial) => {
    if (!canDraft || draftCtrl.isClosed()) return Promise.resolve();
    const clean = prettyDraft(partial);
    if (!clean.trim() || !draftDue(clean)) return Promise.resolve();
    return draftCtrl.pushPartial(clean);
  };
  let lastSubLine = 0;
  ctx.onStatus = (line) => {
    if (!canDraft || draftCtrl.isClosed()) return;
    const t = Date.now();
    if (t - lastSubLine < 3500) return;
    lastSubLine = t;
    void showStatus("status.work", line, { fromSubStatus: true });
  };
  if (req.source !== "guest") {
    startTyping();
    tickerTimer = setInterval(() => {
      void (async () => {
        try {
          if (await checkCancelled()) {
            runAbort.abort();
            return;
          }
        } catch {
        }
        if (!canDraft || draftCtrl.isClosed() || phase !== "think" || !draftCtrl.isShown()) return;
        const elapsed = Date.now() - totalStartedAt;
        if (elapsed >= nextThinkRefresh) {
          nextThinkRefresh = elapsed + 25e3;
          const sec = Math.round(elapsed / 1e3);
          await showStatus("status.thinking", fa ? `\u062F\u0627\u0631\u0645 \u0641\u06A9\u0631 \u0645\u06CC\u200C\u06A9\u0646\u0645\u2026 ${faDigits(String(sec))}\u062B` : `Thinking\u2026 ${sec}s`);
        }
      })();
    }, 5e3);
  }
  if (canDraft) {
    await showStatus(
      resume ? "status.work" : "status.thinking",
      resume ? fa ? `\u0627\u062F\u0627\u0645\u0647\u0654 \u06A9\u0627\u0631\u2026 (\u0631\u0627\u0646\u062F ${faDigits(String((resume.rounds || 0) + 1))})` : `Continuing\u2026 (round ${(resume.rounds || 0) + 1})` : fa ? "\u062F\u0627\u0631\u0645 \u0641\u06A9\u0631 \u0645\u06CC\u200C\u06A9\u0646\u0645\u2026" : "Thinking\u2026",
      { force: true }
    );
  }
  // A guest chat ID can collide with an unrelated private conversation.
  const guestTools = new Set(["web_search", "open_url", "read_urls", "search_images", "remember", "recall", "dm_send"]);
  // A background job or an old widget must never select the most recently
  // edited private project on its own.
  const toolMode = studio || (req.chat.type === "private" ? { kind: "work" } : null);
  const specs = social ? [] : enabledToolSpecs(cfg, hasBrowser)
    .filter(spec => (!guest || guestTools.has(spec.function.name)) && studioAllows(toolMode, spec.function.name));
  ctx.allowedTools = new Set(specs.map((s) => s.function.name));
  const maxIter = Math.min(80, budget?.steps ?? 80, req.maxIterationsOverride ?? cfg.agent.max_iterations);
  let iterations = resume?.iterations ?? 0;
  let autoWaves = resume?.autoWaves ?? 0;
  const MAX_AUTO_WAVES = studio ? 0 : 3;
  let bookkeepingCreditsUsed = resume?.bookkeepingCreditsUsed ?? 0;
  const MAX_BOOKKEEPING_CREDITS = studio ? 0 : 12;
  let createdProject = resume?.createdProject ?? false;
  let wroteWorkspaceFiles = resume?.wroteWorkspaceFiles ?? false;
  let deliveredViaTool = resume?.deliveredViaTool ?? false;
  const origUserText = resume?.origUserText ?? (req.text || "");
  const loopGuard = createLoopGuard();
  let exitReason = "completed";
  let lastProviderErrInfo = null;
  let pacingWarned = false;
  let deliveryGraceUsed = 0;
  const MAX_DELIVERY_GRACE = 2;
  let finalMsg = null;
  let stopped = false;
  let lastError = null;
  let maxTokensOverride = void 0;
  let lengthRemedied = false;
  let emptyNudged = false;
  let deliveryNudged = false;
  let inlineLeakRetries = 0;
  let promiseNudges = 0;
  let truncated = false;
  const activeProv = activeProviderOf(cfg);
  let modelSpec = await detectModelContext(env, cfg, { provider: activeProv }).catch(() => ({
    model: activeProv?.model || cfg.agent.model || env.JINX_MODEL || "",
    contextTokens: 32768,
    maxOutputTokens: 8192,
    promptCostPer1M: 0,
    completionCostPer1M: 0,
    source: "fallback"
  }));
  let tokenCalibration = 1;
  let compactionCount = 0;
  const MAX_COMPACTIONS = 4;
  let stitched = resume?.stitched ?? "";
  let continuationRounds = resume?.continuationRounds ?? 0;
  const ckptWindowMs = checkpointWindowMs(env);
  const ckptRounds = resume?.rounds ?? 0;
  const canResume = !!env.CHAT_WORKER && !req.answerWidget && (req.source === "private" || req.source === "group") && !req.guestQueryId && !req.taskId;
  let checkpointOut = null;
  const packCheckpoint = (overrides = {}) => {
    const trimmed = msgs.map((m) => {
      if (m.role === "tool" && typeof m.content === "string" && m.content.length > 6e3) {
        return { ...m, content: m.content.slice(0, 6e3) + "\u2026[checkpoint-truncated]" };
      }
      if (m.role === "assistant") {
        const content = typeof m.content === "string" && m.content.length > 8e3 ? m.content.slice(0, 8e3) + "\u2026[checkpoint-truncated]" : m.content;
        const tool_calls = m.tool_calls?.map((tc) => ({
          ...tc,
          function: {
            ...tc.function,
            arguments: tc.function.arguments.length > 8e3 ? tc.function.arguments.slice(0, 8e3) + "\u2026[truncated]" : tc.function.arguments
          }
        }));
        if (content !== m.content || tool_calls) return { ...m, content, ...tool_calls ? { tool_calls } : {} };
      }
      return m;
    });
    let packed = trimmed;
    const jsonLen = () => JSON.stringify(packed).length;
    if (jsonLen() > 9e4) {
      let cut = -1;
      for (let i = packed.length - 1; i >= 1; i--) {
        const m = packed[i];
        if (m.role === "user" && !(typeof m.content === "string" && m.content.startsWith("[system]"))) {
          cut = i;
          break;
        }
      }
      if (cut > 0) packed = [packed[0], ...packed.slice(cut)];
      if (jsonLen() > 9e4 && packed.length > 21) {
        let start = Math.max(1, packed.length - 20);
        while (start < packed.length - 1 && packed[start] && packed[start].role === "tool") start++;
        if (packed[start] && packed[start].role !== "tool") packed = [packed[0], ...packed.slice(start)];
      }
    }
    const files = [];
    let budget = 11e4 - jsonLen();
    for (const [name, f] of ctx.files) {
      const size = f?.data?.length || 0;
      if (!size || size > 64 * 1024 || size > budget) continue;
      files.push([name, f]);
      budget -= size;
    }
    return {
      msgs: packed,
      threadId: studio?.id,
      codeState: coder ? {
        turnId: ctx.state.turnId, baseSnapshot: ctx.state.baseSnapshot, changed: ctx.state.changed, repairs: ctx.state.repairs
      } : undefined,
      iterations: overrides.iterations ?? iterations,
      autoWaves: overrides.autoWaves ?? autoWaves,
      bookkeepingCreditsUsed: overrides.bookkeepingCreditsUsed ?? bookkeepingCreditsUsed,
      createdProject,
      wroteWorkspaceFiles,
      deliveredViaTool,
      origUserText,
      toolCalls: ctx.toolCalls,
      stitched,
      continuationRounds,
      draftSeed,
      totalStartedAt,
      rounds: ckptRounds + 1,
      verifiedUrls: [...verifiedUrls].slice(-200),
      ...Array.isArray(ctx.state.plan) && ctx.state.plan.length ? { plan: ctx.state.plan } : {},
      ...ctx.state.planWidget ? { planWidget: ctx.state.planWidget } : {},
      ...ctx.state.planTitle ? { planTitle: String(ctx.state.planTitle) } : {},
      ...ctx.state.askSeq ? { askSeq: ctx.state.askSeq } : {},
      ...files.length ? { files } : {}
    };
  };
  const summarizeForCompaction = async (promptMsgs) => {
    if (runAbort.signal.aborted) return "";
    const estSumPrompt = estimateTranscriptTokens(promptMsgs);
    const sumRes = await chat(env, {
      messages: promptMsgs,
      stream: false,
      temperature: 0.15,
      max_tokens: 1100,
      signal: runAbort.signal,
      deadlineAt: Math.min(ctx.deadlineAt || Infinity, Date.now() + 35000)
    });
    const sumText = (sumRes.message?.content || "").trim();
    void recordTokenUsage(env, {
      userId: req.user?.id ?? 0,
      chatId: req.chat.id,
      model: sumRes.model || modelSpec.model || cfg.agent.model || env.JINX_MODEL || "",
      modelSpec,
      source: isBgJob ? req.source : "compact",
      usage: sumRes.usage,
      estimatedPrompt: estSumPrompt,
      estimatedCompletion: estimateMessageTokens(sumRes.message),
      contextTokens: sumRes.usage?.prompt_tokens || estSumPrompt,
      contextLimit: modelSpec.contextTokens
    });
    return sumText;
  };
  const callModel = async (o = {}) => {
    phase = "think";
    nextThinkRefresh = Date.now() - startedAt + 2e4;
    const useStream = cfg.agent.stream && req.source !== "guest";
    const modes = useStream ? [true, true, false] : [false];
    const delays = [1200, 3000];
    const rateLimitDelays = [2500, 6000];
    let lastErr = null;
    let lastErrInfo = null;
    let bestPartial = "";
    const activeSpecs = o.withoutTools
      ? void 0
      : o.onlyTools && specs.length
        ? specs.filter((s) => o.onlyTools.has(s.function.name))
        : specs.length
          ? specs
          : void 0;
    const estPromptRaw = estimateTranscriptTokens(msgs, activeSpecs, 1);
    for (let a = 0; a < modes.length; a++) {
      if (a > 0) {
        if (runAbort.signal.aborted) throw lastErr;
        if (ctx.deadlineAt && Date.now() > ctx.deadlineAt) break;
        if (ctx.deadlineAt && ctx.deadlineAt - Date.now() < 45e3) break;
        const isRl = lastErrInfo?.kind === "rate_limit";
        if (canDraft) {
          await showStatus(
            "status.thinking",
            isRl
              ? (fa ? "محدودیت سرعت موقت مدل؛ تلاش مجدد…" : "Provider rate-limited; retrying…")
              : (fa ? "\u0627\u062A\u0635\u0627\u0644 \u0646\u0627\u067E\u0627\u06CC\u062F\u0627\u0631 \u0628\u0648\u062F\u061B \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u0645\u06CC\u200C\u06A9\u0646\u0645\u2026" : "Unstable connection; retrying\u2026")
          );
        }
        const waitTable = isRl ? rateLimitDelays : delays;
        await sleep(waitTable[Math.min(a - 1, waitTable.length - 1)] + Math.random() * 500);
      }
      try {
        subreq.used++;
        let turnHasToolCalls = false;
        let turnLeakedTool = false;
        const out = await chat(env, {
          messages: msgs,
          tools: activeSpecs,
          effort: studio?.effort,
          stream: modes[a],
          temperature: coder ? Math.min(0.25, cfg.agent.temperature) : cfg.agent.temperature,
          max_tokens: o.maxTokens !== void 0 ? o.maxTokens : cfg.agent.max_tokens,
          signal: runAbort.signal,
          deadlineAt: ctx.deadlineAt,
          onToolCallStart: () => {
            turnHasToolCalls = true;
            phase = "tool";
          },
          onContentDelta: (_piece, acc) => {
            if (turnHasToolCalls || turnLeakedTool) return;
            const candidate = stitched + acc;
            const leak = detectLeakedToolPayload(candidate, ctx.allowedTools);
            if (leak.leaked) {
              turnLeakedTool = true;
              phase = "tool";
              if (canDraft) {
                const statusLabel = leak.toolName ? statusText(leak.toolName, lang) : (fa ? "در حال اجرای ابزار…" : "Running tool…");
                void showStatus(TOOL_SLOT[leak.toolName] || "status.work", statusLabel);
              }
              return;
            }
            phase = "content";
            void showPartial(candidate);
          }
        });
        const actualPrompt = Number(out.usage?.prompt_tokens ?? out.usage?.input_tokens ?? 0) || 0;
        if (actualPrompt > 200 && estPromptRaw > 200) {
          const ratio = actualPrompt / estPromptRaw;
          tokenCalibration = Math.max(0.55, Math.min(1.85, tokenCalibration * 0.4 + ratio * 0.6));
        }
        const usedModel = out.model || modelSpec.model || cfg.agent.model || env.JINX_MODEL || "";
        void recordTokenUsage(env, {
          userId: req.user?.id ?? 0,
          chatId: req.chat.id,
          model: usedModel,
          modelSpec,
          source: req.source || "private",
          usage: out.usage,
          estimatedPrompt: Math.ceil(estPromptRaw * tokenCalibration),
          estimatedCompletion: estimateMessageTokens(out.message),
          contextTokens: actualPrompt || Math.ceil(estPromptRaw * tokenCalibration),
          contextLimit: modelSpec.contextTokens
        });
        return out;
      } catch (e) {
        lastErr = e;
        const errInfo = classifyProviderError(e);
        lastErrInfo = errInfo;
        if (runAbort.signal.aborted) throw e;
        if (e instanceof StreamFailure && e.partial.length > bestPartial.length) bestPartial = e.partial;
        if (e instanceof StreamFailure && e.partial.trim().length >= 2e3) {
          return { message: { role: "assistant", content: e.partial }, finish_reason: "partial" };
        }
        const retriable = e instanceof StreamFailure || errInfo.retriable;
        if (!retriable) throw e;
      }
    }
    if (bestPartial.trim().length >= 400) {
      return { message: { role: "assistant", content: bestPartial }, finish_reason: "partial" };
    }
    throw lastErr;
  };
  try {
    loop: while (iterations < maxIter) {
      if (req.source !== "guest" && await checkCancelled()) {
        exitReason = "cancelled";
        stopped = true;
        break;
      }
      if (Date.now() - startedAt > runDeadlineMs(env)) {
        exitReason = "deadline";
        lastError = `run deadline exceeded (${Math.round(runDeadlineMs(env) / 6e4)} min)`;
        break;
      }
      if (iterations >= 1 && ckptRounds < MAX_CKPT_ROUNDS && canResume && !runAbort.signal.aborted && (Date.now() - startedAt > ckptWindowMs || subreq.used >= SUBREQ_LIMIT)) {
        exitReason = "checkpoint";
        checkpointOut = packCheckpoint();
        break;
      }
      iterations++;
      const ctxBudget = analyzeContextBudget(msgs, modelSpec, {
        specs,
        calibration: tokenCalibration,
        maxOutputTokens: maxTokensOverride ?? cfg.agent.max_tokens
      });
      if (ctxBudget.stage >= 1 && compactionCount < MAX_COMPACTIONS) {
        if (canDraft) {
          await showStatus(
            "status.work",
            fa
              ? `\u{1F5DC} \u0641\u0634\u0631\u062F\u0647\u200C\u0633\u0627\u0632\u06CC \u0647\u0648\u0634\u0645\u0646\u062F \u06A9\u0627\u0646\u062A\u06A9\u0633 (${faDigits(String(Math.round(ctxBudget.fillPct)))}\u066A \u067E\u0631)\u2026`
              : `\u{1F5DC} Smart context compaction (${Math.round(ctxBudget.fillPct)}% full)\u2026`
          );
        }
        const cmpRes = await smartCompactTranscript(msgs, modelSpec, {
          specs,
          calibration: tokenCalibration,
          maxOutputTokens: maxTokensOverride ?? cfg.agent.max_tokens,
          lang,
          checkpointSeq: compactionCount,
          summarizer: summarizeForCompaction
        });
        if (cmpRes.compacted) {
          compactionCount++;
          void recordCompactionEvent(env, {
            chatId: req.chat.id,
            userId: req.user?.id ?? 0,
            model: modelSpec.model || cfg.agent.model || env.JINX_MODEL || "",
            stage: cmpRes.stage,
            strategy: cmpRes.strategy,
            tokensBefore: cmpRes.tokensBefore,
            tokensAfter: cmpRes.tokensAfter,
            contextLimit: cmpRes.contextLimit,
            fillPctBefore: cmpRes.fillPctBefore,
            messagesCompacted: cmpRes.messagesCompacted
          });
          if (canDraft) {
            await showStatus(
              "status.work",
              fa
                ? `\u2705 \u06A9\u0627\u0646\u062A\u06A9\u0633 \u0641\u0634\u0631\u062F\u0647 \u0634\u062F (${faDigits(String(Math.round(cmpRes.fillPctBefore)))}\u066A \u2190 ${faDigits(String(Math.round(cmpRes.fillPctAfter)))}\u066A)`
                : `\u2705 Context compacted (${Math.round(cmpRes.fillPctBefore)}% \u2192 ${Math.round(cmpRes.fillPctAfter)}%)`
            );
          }
        }
      }
      let res;
      try {
        res = await callModel(maxTokensOverride !== void 0 ? { maxTokens: maxTokensOverride } : {});
      } catch (e) {
        if (isContextOverflow(e) && compactionCount < MAX_COMPACTIONS && !runAbort.signal.aborted) {
          const learnedLimit = learnContextFromError(activeProv?.baseUrl || env.JINX_BASE_URL, modelSpec.model || cfg.agent.model || env.JINX_MODEL, e);
          if (learnedLimit) {
            modelSpec = { ...modelSpec, contextTokens: learnedLimit, source: "learned" };
          }
          const cmpRes = await smartCompactTranscript(msgs, modelSpec, {
            specs,
            calibration: tokenCalibration,
            maxOutputTokens: maxTokensOverride ?? cfg.agent.max_tokens,
            lang,
            checkpointSeq: compactionCount,
            forceStage: 3,
            summarizer: summarizeForCompaction
          });
          if (cmpRes.compacted) {
            compactionCount++;
            void recordCompactionEvent(env, {
              chatId: req.chat.id,
              userId: req.user?.id ?? 0,
              model: modelSpec.model || cfg.agent.model || env.JINX_MODEL || "",
              stage: cmpRes.stage,
              strategy: `overflow:${cmpRes.strategy}`,
              tokensBefore: cmpRes.tokensBefore,
              tokensAfter: cmpRes.tokensAfter,
              contextLimit: cmpRes.contextLimit,
              fillPctBefore: cmpRes.fillPctBefore,
              messagesCompacted: cmpRes.messagesCompacted
            });
            iterations--;
            continue;
          }
        }
        if (runAbort.signal.aborted || req.source !== "guest" && await checkCancelled()) {
          exitReason = "cancelled";
          stopped = true;
          break loop;
        }
        if (stitched.trim()) {
          truncated = true;
          finalMsg = { role: "assistant", content: stitched };
          break loop;
        }
        lastProviderErrInfo = classifyProviderError(e);
        lastError = e instanceof Error ? e.message : String(e);
        exitReason = "provider_error";
        if (/too many subrequests/i.test(lastError) && canResume && iterations >= 1 && ckptRounds < MAX_CKPT_ROUNDS) {
          exitReason = "checkpoint";
          checkpointOut = packCheckpoint();
        }
        break loop;
      }
      const m = res.message;
      // Salvage inline tool calls emitted in content text (common with OpenAI-compatible gateways/models)
      // and intercept raw truncated/escaped tool-call JSON before it can trigger continuation spam or reach Telegram!
      if ((!m.tool_calls || !m.tool_calls.length) && m.content) {
        const inline = extractInlineToolCalls(m.content, ctx.allowedTools);
        if (inline.calls.length > 0 && !inline.truncatedTool) {
          m.tool_calls = inline.calls;
          m.content = inline.cleanText || null;
        } else if (inline.hasLeakedToolPayload) {
          stitched = "";
          continuationRounds = 0;
          if (inlineLeakRetries < 2 && iterations < maxIter) {
            inlineLeakRetries++;
            const badTool = inline.truncatedTool || "write_files";
            if (canDraft) {
              await showStatus("status.work", fa ? "تنظیم مجدد فراخوانی ابزار…" : "Retrying tool call cleanly…");
            }
            msgs.push({
              role: "user",
              content:
                `[system] ERROR: Your previous reply leaked raw/truncated tool JSON (${badTool}) into plain text instead of invoking the native tool cleanly (and hit the output limit). ` +
                `NEVER write tool JSON or raw escaped HTML/code in chat text. ` +
                `Call the native ${badTool} tool directly with ONE concise file per call (keep each file under ~220 lines / 8 KB — e.g. call 1: index.html, call 2: styles.css, call 3: app.js), then run check_syntax and export_project.`
            });
            continue;
          }
          const cleanLead = stripLeakedToolTail(m.content, ctx.allowedTools).trim();
          finalMsg = {
            ...m,
            content: cleanLead && cleanLead.length >= 20 && !detectLeakedToolPayload(cleanLead, ctx.allowedTools).leaked
              ? cleanLead + "\n\n" + (fa ? "⚠️ خروجی ابزار وسط تولید قطع شد و فایل کامل ذخیره نشد. لطفاً دوباره بگو «بساز» تا فایل‌ها را مرحله‌به‌مرحله و تمیز در ZIP تحویل بدهم." : "⚠️ The tool call was truncated mid-output and could not be saved. Say \"retry\" and I will write the files cleanly one by one into a ZIP.")
              : (fa ? "⚠️ فراخوانی ابزار ساخت فایل به سقف طول خروجی مدل خورد و ناتمام ماند (خروجی خام ارسال نشد). دوباره بگو «ادامه بده» تا فایل‌ها را تکی و کامل بسازم و ZIP بفرستم." : "⚠️ The file-writing tool call hit the model's output limit and was discarded cleanly. Reply \"retry\" and I will write each file one at a time and deliver the ZIP.")
          };
          break loop;
        }
      }
      if (m.tool_calls && m.tool_calls.length) {
        // Validate tool_calls JSON BEFORE pushing to msgs so truncated 8192-token broken arguments don't bloat prompt history
        const sanitizedToolCalls = [];
        const preDiagnosed = new Map();
        for (const tc of m.tool_calls) {
          const diag = diagnoseToolArgsError(tc.function?.name, tc.function?.arguments, res.finish_reason);
          preDiagnosed.set(tc.id, diag);
          if (!diag.ok) {
            sanitizedToolCalls.push({
              ...tc,
              function: { ...tc.function, arguments: "{}" }
            });
          } else {
            sanitizedToolCalls.push(tc);
          }
        }
        msgs.push({
          ...m,
          content: m.content ? stripLeakedToolTail(m.content, ctx.allowedTools) || null : null,
          tool_calls: sanitizedToolCalls
        });
        if (res.finish_reason === "length" && maxTokensOverride === void 0) {
          const targetOut = Math.min(16384, modelSpec.maxOutputTokens || 16384);
          if (cfg.agent.max_tokens != null && cfg.agent.max_tokens < targetOut) {
            maxTokensOverride = targetOut;
          }
        }
        let quotaNudged = false;
        let deferredBurst = false;
        const isParallelSafe = (t) => PARALLEL_SAFE_TOOLS.has(t.function.name);
        for (let k = 0; k < m.tool_calls.length; ) {
          if (req.source !== "guest" && await checkCancelled()) {
            stopped = true;
            break loop;
          }
          const tc = m.tool_calls[k];
          if (!deferredBurst && iterations >= 1 && ckptRounds < MAX_CKPT_ROUNDS && canResume && !runAbort.signal.aborted && subreq.used >= (DELIVERY_TOOLS.has(tc.function.name) ? SUBREQ_LIMIT + 8 : SUBREQ_LIMIT)) {
            deferredBurst = true;
            for (let d = k; d < m.tool_calls.length; d++) {
              msgs.push({
                role: "tool",
                tool_call_id: m.tool_calls[d].id,
                content: JSON.stringify({
                  deferred: true,
                  note: "Deferred: this invocation's capacity budget is exhausted. Re-issue this exact tool call now \u2014 it will run in a fresh execution context."
                })
              });
            }
            break;
          }
          if (deferredBurst) break;
          let j = k;
          if (isParallelSafe(m.tool_calls[k])) {
            while (j < m.tool_calls.length && isParallelSafe(m.tool_calls[j])) j++;
          } else {
            j = k + 1;
          }
          const seg = m.tool_calls.slice(k, j);
          const runOneTool = async (t) => {
            const diag = preDiagnosed.get(t.id);
            if (diag && !diag.ok) {
              return { ok: false, truncated: diag.truncated, error: diag.error };
            }
            subreq.used += 2;
            if (coder && t.function.name === "export_project") {
              const repair = await verifyEdits(ctx, executeTool, maxIter - iterations);
              if (repair) return { ok: false, verification: true, error: repair };
            }
            return executeTool(ctx, t.function.name, t.function.arguments);
          };
          if (seg.length >= 2) {
            if (canDraft) {
              phase = "tool";
              await showStatus(
                TOOL_SLOT[tc.function.name] || "status.work",
                fa ? `${statusText(tc.function.name, lang)} \u2014 ${faDigits(String(seg.length))} \u0627\u0628\u0632\u0627\u0631 \u0628\u0627 \u0647\u0645 (${k + 1}\u2013${j}/${m.tool_calls.length})` : `${statusText(tc.function.name, lang)} \u2014 ${seg.length} in parallel (${k + 1}\u2013${j}/${m.tool_calls.length})`
              );
            }
            const settled = await Promise.allSettled(seg.map(runOneTool));
            for (let s = 0; s < seg.length; s++) {
              const t = seg[s];
              const r = settled[s];
              const outcome = r.status === "fulfilled" ? r.value : { ok: false, error: r.reason instanceof Error ? r.reason.message : String(r.reason) };
              loopGuard.record(t.function.name, t.function.arguments, outcome.ok);
              if (outcome.ok && t.function.name === "project_create") createdProject = true;
              if (outcome.ok && (t.function.name === "write_files" || t.function.name === "edit_files" || t.function.name === "create_file")) wroteWorkspaceFiles = true;
              if (outcome.ok && DELIVERY_TOOLS.has(t.function.name)) deliveredViaTool = true;
              try {
                for (const u of harvestUrls(JSON.stringify(outcome))) verifiedUrls.add(u);
              } catch {
              }
              msgs.push({ role: "tool", tool_call_id: t.id, content: JSON.stringify(truncate(JSON.stringify(outcome), 24e3)) });
              if (outcome.quota && !quotaNudged) {
                quotaNudged = true;
                msgs.push({ role: "user", content: "[system] Tool quota is exhausted for today. Finish with what you have \u2014 apologize briefly." });
              }
            }
          } else {
            if (canDraft) {
              phase = "tool";
              await showStatus(TOOL_SLOT[tc.function.name] || "status.work", `${statusText(tc.function.name, lang)} (${k + 1}/${m.tool_calls.length})`);
            }
            const outcome = await runOneTool(tc);
            if (guest && ctx.state.privateReceipt) {
              await answerGuestQuery(env, req.guestQueryId, { title: cfg.persona.name, ...ctx.state.privateReceipt });
              return { ok: true, pending: true, iterations, toolCalls: ctx.toolCalls };
            }
            loopGuard.record(tc.function.name, tc.function.arguments, outcome.ok);
            if (outcome.ok && tc.function.name === "project_create") createdProject = true;
            if (outcome.ok && (tc.function.name === "write_files" || tc.function.name === "edit_files" || tc.function.name === "create_file")) wroteWorkspaceFiles = true;
            if (outcome.ok && DELIVERY_TOOLS.has(tc.function.name)) deliveredViaTool = true;
            try {
              for (const u of harvestUrls(JSON.stringify(outcome))) verifiedUrls.add(u);
            } catch {
            }
            msgs.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(truncate(JSON.stringify(outcome), 24e3)) });
            if (!outcome.ok && !outcome.verification && DELIVERY_TOOLS.has(tc.function.name) && !deliveryNudged) {
              deliveryNudged = true;
              msgs.push({
                role: "user",
                content: "[system] IMPORTANT: that delivery just FAILED \u2014 the user has NOT received the file/photo/message. Do NOT tell the user it was sent. Retry the delivery now if the error suggests a retry can work (a re-issued call runs with a fresh capacity budget), otherwise tell the user explicitly that the delivery failed and you will send it on their next message."
              });
            }
            if (outcome.quota && !quotaNudged) {
              quotaNudged = true;
              msgs.push({ role: "user", content: "[system] Tool quota is exhausted for today. Finish with what you have \u2014 apologize briefly." });
            }
          }
          k = j;
        }
        // Planning/skill/discovery bookkeeping turns do not eat core coding/delivery iteration budget (up to 12 free turns)
        if (!deferredBurst && isBookkeepingTurn(m.tool_calls) && bookkeepingCreditsUsed < MAX_BOOKKEEPING_CREDITS) {
          bookkeepingCreditsUsed++;
          iterations = Math.max(0, iterations - 1);
        }
        // Loop / thrash self-correction
        const stuck = loopGuard.checkStuck();
        if (stuck.stuck) {
          msgs.push({ role: "user", content: stuck.nudge });
        }
        // Gentle final-wave pacing cue so the agent finishes and exports before the wave ceiling
        if (!pacingWarned && iterations >= maxIter - 3 && (autoWaves >= MAX_AUTO_WAVES || !canResume) && !deliveredViaTool) {
          pacingWarned = true;
          msgs.push({
            role: "user",
            content: studio ? "[system] A few steps remain. Finish the requested work, verify and give an accurate summary." : "[system] PACING: Only a few steps remain in this final wave. Finish essential edits now, run check_syntax if needed, and call export_project / send_file immediately so the user receives the complete deliverable."
          });
        }
        // Reset partial streaming counters for the next turn after tools complete
        lastDraftLen = 0;
        if (req.taskRun) await req.taskRun.saveProgress(msgs);
        continue;
      }
      const content = (m.content || "").trim();
      const hadReasoning = !!m.reasoning_details?.length;
      if (!content && res.finish_reason === "length") {
        if (!lengthRemedied && maxTokensOverride === void 0) {
          lengthRemedied = true;
          const base = cfg.agent.max_tokens ?? 8192;
          maxTokensOverride = Math.min(32768, Math.max(base, 1024) * 2);
          msgs.push({
            role: "user",
            content: "[system] The previous attempt used up its entire output budget while reasoning. Reason briefly now and give the final answer concisely."
          });
          continue;
        }
        lastError = `The model used up its entire token budget on internal reasoning (finish_reason=length)` + (maxTokensOverride != null || cfg.agent.max_tokens != null ? ` \u2014 max_tokens=${maxTokensOverride ?? cfg.agent.max_tokens}. Raise it in the admin panel (\u{1F9E0} Model) or ask again.` : ".");
        break loop;
      }
      if (!content && !m.tool_calls?.length && hadReasoning && !emptyNudged) {
        emptyNudged = true;
        msgs.push({
          role: "user",
          content: "[system] Your previous reply contained only internal reasoning and no answer. Reply with the actual answer to the user now."
        });
        continue;
      }
      if (content && (res.finish_reason === "length" || res.finish_reason === "partial")) {
        const merged = stitch(stitched, content);
        const mergedLeak = detectLeakedToolPayload(merged, ctx.allowedTools);
        if (mergedLeak.leaked) {
          stitched = "";
          continuationRounds = 0;
          if (inlineLeakRetries < 2 && iterations < maxIter) {
            inlineLeakRetries++;
            msgs.push({
              role: "user",
              content:
                `[system] ERROR: Your previous output leaked raw escaped JSON/code instead of calling write_files cleanly. ` +
                `Do NOT continue pasting raw JSON. Call write_files with ONE concise file per call (<=220 lines per file), then run check_syntax and export_project.`
            });
            continue;
          }
          finalMsg = {
            ...m,
            content: fa
              ? "⚠️ پاسخ به سقف طول خروجی خورد و خروجی خام مسدود شد. لطفاً بگو «دوباره بساز» تا فایل‌ها را مرحله‌به‌مرحله بسازم و ZIP بفرستم."
              : "⚠️ Output hit the length limit while generating code and raw leaked output was blocked. Say \"retry\" to build and send the ZIP step by step."
          };
          break loop;
        }
        const giantDoc = hasUnclosedFence(merged) || merged.length >= 4e3;
        const budgetLeft = (ctx.deadlineAt ?? Infinity) - Date.now();
        if (giantDoc && continuationRounds < MAX_CONTINUATIONS && budgetLeft >= 12e4 && !runAbort.signal.aborted) {
          continuationRounds++;
          stitched = merged;
          if (maxTokensOverride === void 0 && cfg.agent.max_tokens != null) {
            lengthRemedied = true;
            maxTokensOverride = Math.min(32768, Math.max(cfg.agent.max_tokens, 1024) * 2);
          }
          msgs.push({ role: "assistant", content: stitched });
          msgs.push({ role: "user", content: CONTINUATION_NUDGE });
          if (canDraft) {
            await showStatus("status.work", fa ? `\u062E\u0631\u0648\u062C\u06CC \u0628\u0644\u0646\u062F \u0627\u0633\u062A\u061B \u0627\u062F\u0627\u0645\u0647 \u0645\u06CC\u200C\u062F\u0647\u0645\u2026 (${faDigits(String(continuationRounds))})` : `Long output \u2014 continuing\u2026 (${continuationRounds})`);
          }
          continue;
        }
        truncated = true;
        finalMsg = { ...m, content: merged };
        break loop;
      }
      if (coder && ctx.state.changed && !ctx.state.checked) {
        const repair = await verifyEdits(ctx, executeTool, maxIter - iterations);
        if (repair) {
          msgs.push({ role: "user", content: repair });
          continue;
        }
      }
      // Autonomous Completion Gate: block premature plain-text exit when ZIP/files were requested but unexported, or when model asks user to say "continue"
      if (
        !isBgJob &&
        req.source !== "guest" &&
        !studio?.plan_only && promiseNudges < 2
      ) {
        const gate = checkCompletionGate({
          content,
          userText: origUserText,
          createdProject,
          wroteWorkspaceFiles,
          deliveredViaTool
        });
        if (gate.block) {
          promiseNudges++;
          if (iterations < maxIter) {
            msgs.push({ role: "assistant", content });
            msgs.push({ role: "user", content: gate.nudge });
            continue;
          }
          // On the final iteration of a wave, break with finalMsg=null so Auto-Wave Continuation or Delivery Grace Window takes over seamlessly!
          if (wroteWorkspaceFiles && !deliveredViaTool) {
            break loop;
          }
        }
      }
      finalMsg = stitched && content !== stitched ? { ...m, content: stitch(stitched, content) } : m;
      break loop;
    }
    // If the loop exited because it hit maxIter (not a provider error or cancellation):
    if (!finalMsg && !stopped && !checkpointOut && exitReason === "completed") {
      exitReason = "max_iterations";
      // 1. Seamless Auto-Wave Continuation: keep working automatically across waves without ever asking the user to say "continue"!
      if (
        canResume &&
        !runAbort.signal.aborted &&
        autoWaves < MAX_AUTO_WAVES &&
        ckptRounds < MAX_CKPT_ROUNDS &&
        loopGuard.hasRecentProgress() &&
        !deliveredViaTool
      ) {
        const nextWave = autoWaves + 1;
        if (canDraft) {
          await showStatus(
            "status.work",
            fa
              ? `در حال ادامهٔ خودکار مرحلهٔ ${faDigits(String(nextWave + 1))}…`
              : `Continuing seamlessly (wave ${nextWave + 1})…`,
            { force: true }
          );
        }
        checkpointOut = packCheckpoint({ iterations: 0, autoWaves: nextWave });
        exitReason = "checkpoint";
      } else if (
        wroteWorkspaceFiles &&
        !deliveredViaTool &&
        deliveryGraceUsed < MAX_DELIVERY_GRACE &&
        !runAbort.signal.aborted &&
        !isBgJob &&
        req.source !== "guest"
      ) {
        // 2. Guaranteed Delivery Grace Window: up to 2 focused turns with ONLY delivery tools so completed workspaces NEVER stop 1 step before export_project!
        if (canDraft) {
          await showStatus(
            "status.work",
            fa ? "بسته‌بندی و تحویل فایل خروجی…" : "Packaging & delivering output…",
            { force: true }
          );
        }
        msgs.push({
          role: "user",
          content:
            "[system] FINAL DELIVERY PHASE: Your coding iterations are complete and your files are saved in the workspace. " +
            "Call export_project (or send_file) RIGHT NOW to deliver the downloadable archive/files to the user (and update_plan if you had a plan), then give a concise summary of what you built and delivered. Do NOT ask the user to say 'continue'."
        });
        while (deliveryGraceUsed < MAX_DELIVERY_GRACE && !runAbort.signal.aborted) {
          deliveryGraceUsed++;
          let gRes;
          try {
            gRes = await callModel({
              onlyTools: DELIVERY_GRACE_TOOLS,
              ...maxTokensOverride !== void 0 ? { maxTokens: maxTokensOverride } : {}
            });
          } catch (ge) {
            lastProviderErrInfo = classifyProviderError(ge);
            lastError = ge instanceof Error ? ge.message : String(ge);
            exitReason = "provider_error";
            break;
          }
          const gm = gRes.message;
          if ((!gm.tool_calls || !gm.tool_calls.length) && gm.content) {
            const gInline = extractInlineToolCalls(gm.content, DELIVERY_GRACE_TOOLS);
            if (gInline.calls.length > 0 && !gInline.truncatedTool) {
              gm.tool_calls = gInline.calls;
              gm.content = gInline.cleanText || null;
            }
          }
          if (gm.tool_calls && gm.tool_calls.length) {
            msgs.push({
              ...gm,
              content: gm.content ? stripLeakedToolTail(gm.content, DELIVERY_GRACE_TOOLS) || null : null
            });
            for (const gtc of gm.tool_calls) {
              if (!DELIVERY_GRACE_TOOLS.has(gtc.function?.name)) {
                msgs.push({
                  role: "tool",
                  tool_call_id: gtc.id,
                  content: JSON.stringify({
                    ok: false,
                    error: "Only delivery tools (export_project, send_file, send_photo, send_widget, update_plan) are allowed during final delivery phase."
                  })
                });
                continue;
              }
              if (canDraft) {
                await showStatus(TOOL_SLOT[gtc.function.name] || "status.work", statusText(gtc.function.name, lang));
              }
              const diag = diagnoseToolArgsError(gtc.function?.name, gtc.function?.arguments, gRes.finish_reason);
              const outcome = diag.ok
                ? await executeTool(ctx, gtc.function.name, gtc.function.arguments)
                : { ok: false, truncated: diag.truncated, error: diag.error };
              if (outcome.ok && DELIVERY_TOOLS.has(gtc.function.name)) deliveredViaTool = true;
              msgs.push({ role: "tool", tool_call_id: gtc.id, content: JSON.stringify(truncate(JSON.stringify(outcome), 16e3)) });
            }
            continue;
          }
          if ((gm.content || "").trim()) {
            finalMsg = gm;
          }
          break;
        }
      }
    }
    if (checkpointOut) {
      void logEvent(env, {
        type: "agent_run",
        actor: req.user?.id,
        detail: { chat: req.chat.id, source: req.source, iterations, tools: ctx.toolCalls, how: "checkpoint", round: checkpointOut.rounds, autoWave: checkpointOut.autoWaves ?? autoWaves }
      });
      return { ok: true, continued: true, iterations, toolCalls: ctx.toolCalls, checkpoint: checkpointOut };
    }
    if (!finalMsg && !stopped && req.source !== "job" && !runAbort.signal.aborted) {
      if (/too many subrequests/i.test(lastError || "") && canResume && iterations >= 1 && ckptRounds < MAX_CKPT_ROUNDS) {
        const ckpt = packCheckpoint();
        void logEvent(env, {
          type: "agent_run",
          actor: req.user?.id,
          detail: { chat: req.chat.id, source: req.source, iterations, tools: ctx.toolCalls, how: "checkpoint", round: ckpt.rounds, reason: "subrequest-cap" }
        });
        return { ok: true, continued: true, iterations, toolCalls: ctx.toolCalls, checkpoint: ckpt };
      }
      // ONLY force a plain-text budget-exhausted wrap-up when the step budget genuinely ran out — NEVER lie on a provider API/quota error!
      if (exitReason === "max_iterations") {
        try {
          msgs.push({
            role: "user",
            content: "[system] The step/tool budget is exhausted. Give your best FINAL answer to the user NOW, in plain text, without any more tool calls. If any file/zip/photo delivery reported an error or was deferred, tell the user EXPLICITLY that it has not been delivered yet \u2014 NEVER claim a delivery that did not happen."
          });
          const forced = await callModel({ withoutTools: true, ...maxTokensOverride !== void 0 ? { maxTokens: maxTokensOverride } : {} });
          if ((forced.message.content || "").trim()) finalMsg = forced.message;
        } catch {
        }
      }
    }
    if (coder && !stopped && ctx.state.changed && !ctx.state.checked && finalMsg) {
      await verifyEdits(ctx, executeTool, 0);
    }
    // Freeze draft streaming & drain any in-flight draft call BEFORE final delivery so stale drafts never pop up after delivery
    stopTyping();
    await draftCtrl.close();
    const isAdminPrivateChat = !!(snap.admin_id && snap.admin_id === req.chat.id);
    if (req.taskRun && !await req.taskRun.isCurrent()) {
      return { ok: true, stopped: true, iterations, toolCalls: ctx.toolCalls };
    }
    if (stopped || (!guest && await checkCancelled())) {
      if (!guest) {
        await clearCancellation(env, req.chat.id).catch(() => {});
        try {
          const stopAlt = (await resolveSlot(env, "msg.stop")).alt;
          await sendMessage(env, req.chat.id, `${stopAlt} ${fa ? "\u0645\u062A\u0648\u0642\u0641 \u0634\u062F." : "Stopped."}`, { link_preview_options: { is_disabled: true } });
        } catch {
        }
      }
      return { ok: true, stopped: true, iterations, toolCalls: ctx.toolCalls };
    }
    if (!finalMsg && req.taskRun) {
      if (exitReason === "provider_error") {
        return { ok: false, error: lastError || "Provider failed", iterations, toolCalls: ctx.toolCalls };
      }
      await req.taskRun.saveProgress(msgs);
      return { ok: true, continued: true, iterations, toolCalls: ctx.toolCalls };
    }
    if (!finalMsg) {
      const errMsg = lastError || "Model returned no content";
      if (req.guestQueryId) {
        const message = lastProviderErrInfo?.kind === "content_filter"
          ? (fa ? lastProviderErrInfo.userFa : lastProviderErrInfo.userEn)
          : (fa ? "پاسخ آماده نشد. کمی بعد دوباره امتحان کن." : "I couldn't finish the reply. Please try again later.");
        await answerGuestQuery(env, req.guestQueryId, { title: cfg.persona.name, html: escHtml(message) }).catch(() => {});
      }
      if (lastProviderErrInfo?.kind !== "content_filter" && cfg.notify_admin.errors && !isAdminPrivateChat) void notifyAdmin(env, `\u26A0\uFE0F Agent error in chat ${req.chat.id}:\n<code>${escHtml(errMsg.slice(0, 300))}</code>`);
      if (req.source !== "guest") {
        try {
          const errAlt = (await resolveSlot(env, "msg.error")).alt;
          const savedWorkspaceNote = wroteWorkspaceFiles
            ? (fa
              ? "\n\n💾 فایل‌هایی که تا اینجا ساختم در پروژه ذخیره شده‌اند — به محض تعویض مدل یا ریست سهمیه، فقط بگو «زیپش کن» تا بدون ساخت دوباره تحویل بدهم."
              : "\n\n💾 Files written so far are safely saved in the workspace — once the model provider is back, just reply \"export\" to package and deliver them.")
            : "";
          const userFacingErr = exitReason === "provider_error" && lastProviderErrInfo
            ? `${escHtml(fa ? lastProviderErrInfo.userFa : lastProviderErrInfo.userEn)}${escHtml(savedWorkspaceNote)}`
            : fa
              ? `${errAlt} \u062E\u0637\u0627 \u062F\u0631 \u067E\u0631\u062F\u0627\u0632\u0634:\n<code>${escHtml(errMsg.slice(0, 300))}</code>${escHtml(savedWorkspaceNote)}`
              : `${errAlt} Processing error:\n<code>${escHtml(errMsg.slice(0, 300))}</code>${escHtml(savedWorkspaceNote)}`;
          await sendMessage(
            env,
            req.chat.id,
            userFacingErr,
            { link_preview_options: { is_disabled: true } }
          );
        } catch {
        }
      }
      void logEvent(env, { type: "agent_error", actor: req.user?.id, detail: { chat: req.chat.id, error: errMsg, exitReason, providerKind: lastProviderErrInfo?.kind || null } });
      return { ok: false, iterations, toolCalls: ctx.toolCalls, error: errMsg };
    }
    const rawFinal = stripLeakedToolTail((finalMsg.content || "").trim(), ctx.allowedTools).trim();
    const evidence = reportText(ctx.state.report, fa);
    const closedText = closeOpenFences(rawFinal) + (evidence ? "\n\n**" +
      (fa ? "نتیجهٔ بررسی محیط" : "Workspace checks") + "**\n" +
      evidence.split("\n").slice(0, ctx.state.report.partial ? 3 : 2).join(" · ") : "");
    const finalText = closedText + (truncated ? "\n\n" + (fa ? "_\u067E\u0627\u0633\u062E \u0628\u0647 \u0633\u0642\u0641 \u0637\u0648\u0644 \u0631\u0633\u06CC\u062F \u0648 \u0646\u06CC\u0645\u0647\u200C\u06A9\u0627\u0631\u0647 \u0645\u0627\u0646\u062F \u2014 \u0628\u06AF\u0648 \xAB\u0627\u062F\u0627\u0645\u0647 \u0628\u062F\u0647\xBB \u062A\u0627 \u06A9\u0627\u0645\u0644\u0634 \u06A9\u0646\u0645._" : '_The answer hit the length limit \u2014 say "continue" and I will finish it._') : "");
    if (isBgJob && (/^\s*(?:\[\[SILENT\]\]|\[\[NOOP\]\]|SILENT|NOOP)\s*$/i.test(finalText) || (finalText.includes("[[SILENT]]") && finalText.length < 48))) {
      void logEvent(env, {
        type: "agent_run",
        actor: req.user?.id,
        detail: { chat: req.chat.id, source: req.source, iterations, tools: ctx.toolCalls, how: "silent" }
      });
      return { ok: true, silent: true, finalText: "", iterations, toolCalls: ctx.toolCalls };
    }
    if (!finalText && !ctx.toolCalls) {
      return { ok: false, iterations, toolCalls: 0, error: "empty response" };
    }
    if (!finalText.trim() && ctx.toolCalls > 0) {
      void logEvent(env, {
        type: "agent_run",
        actor: req.user?.id,
        detail: { chat: req.chat.id, source: req.source, iterations, tools: ctx.toolCalls, how: "tools-only" }
      });
      return { ok: true, finalText: "", iterations, toolCalls: ctx.toolCalls };
    }
    const lib = cfg.premium.custom_emoji ? await premiumMap(env) : /* @__PURE__ */ new Map();
    const density = cfg.premium.emoji_density;
    const effect = privateChat && cfg.effects.done && ctx.toolCalls > 0 ? cfg.effects.done : null;
    const replyParams = req.replyToMessageId && req.chat.type !== "private" ? { reply_parameters: { message_id: req.replyToMessageId, allow_sending_without_reply: true } } : {};
    if (studio?.plan_only && ctx.state.turnId && !truncated) {
      ctx.state.revision = await projectRevision(env,studio.project_id);
    }
    if (studio) replyParams.reply_markup = turnButtons(studio, fa, ctx.state);
    let delivered = false;
    let partialSent = false;
    let deliveredHow = "";
    const HTML_FENCE = /(^|\n)[ \t]*```html[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*(?=\n|$)/;
    const fence = req.guestQueryId ? null : finalText.match(HTML_FENCE);
    const prosePre = fence ? finalText.slice(0, fence.index ?? 0) : finalText;
    const prosePost = fence ? finalText.slice((fence.index ?? 0) + fence[0].length) : "";
    const fenceRaw = fence ? fence[2].trim() : null;
    const fenceHtml = fenceRaw ? sanitizeRichMedia(fenceRaw) : null;
    const standalonePage = !!(fenceRaw && STANDALONE_PAGE.test(fenceRaw));
    const segsPre = splitImageRefs(prosePre);
    const segsPost = splitImageRefs(prosePost);
    const proseHasImages = hasImageRefs(segsPre) || hasImageRefs(segsPost);
    const rtl = isRtlText(fence ? (prosePre + " " + prosePost).trim() || finalText : finalText);
    if (req.guestQueryId) {
      const guestText = finalText.replace(/!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, (_m, alt, url) => alt ? `[\u{1F5BC} ${alt}](${url})` : `[\u{1F5BC}](${url})`).replace(/```html\n/g, "```\n");
      try {
        await answerGuestQuery(env, req.guestQueryId, {
          title: cfg.persona.name,
          description: truncate(guestText.replace(/[#*>`|]/g, " ").replace(/\s+/g, " "), 120),
          markdown: premiumize(guestText, "rich", lib, density),
          html: mdToTgHtml(premiumize(guestText, "html", lib, density)),
          isRtl: rtl
        });
        delivered = true;
        deliveredHow = "rich";
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    } else if (standalonePage && fenceHtml) {
      try {
        const proseHtml = [
          composeRichDoc(segsPre, verifiedUrls),
          composeRichDoc(segsPost, verifiedUrls)
        ].filter(Boolean).join("\n");
        const proseMd = [
          stripImagesForFallback(segsPre, verifiedUrls),
          stripImagesForFallback(segsPost, verifiedUrls)
        ].filter((s) => s && s.trim()).join("\n\n");
        if (proseMd.trim()) {
          try {
            await sendRichMessage(env, req.chat.id, { html: premiumize(proseHtml, "html", lib, density), is_rtl: rtl }, {
              ...replyParams,
              message_effect_id: effect
            });
            partialSent = true;
          } catch {
            await sendRichMessage(env, req.chat.id, { markdown: premiumize(proseMd, "rich", lib, density), is_rtl: rtl }, {
              ...replyParams,
              message_effect_id: effect
            });
            partialSent = true;
          }
        }
        const title = (/<title[^>]*>\s*([^<]{1,80}?)\s*<\/title>/i.exec(fenceRaw)?.[1] || "").trim();
        const fname = slugify(title || "jinx-page") + ".html";
        const caption = `\u{1F4C4} <b>${escHtml(title || fname)}</b>\n` + (fa ? "\u0635\u0641\u062D\u0647\u0654 HTML \u0622\u0645\u0627\u062F\u0647 \u0627\u0633\u062A \u2014 \u062F\u0631 \u0645\u0631\u0648\u0631\u06AF\u0631 \u0628\u0627\u0632 \u06A9\u0646." : "HTML page ready \u2014 open it in a browser.");
        await sendDocument(
          env,
          req.chat.id,
          { name: fname, data: new TextEncoder().encode(fenceHtml), mime: "text/html; charset=utf-8" },
          caption
        );
        delivered = true;
        deliveredHow = "html-file";
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        if (partialSent) {
          delivered = true;
          deliveredHow = "html-prose-only";
        }
      }
    } else if (proseHasImages || fenceHtml) {
      const doc = [
        composeRichDoc(segsPre, verifiedUrls),
        fenceHtml ?? "",
        composeRichDoc(segsPost, verifiedUrls)
      ].filter(Boolean).join("\n");
      if (doc.length <= RICH_DOC_MAX) {
        try {
          await sendRichMessage(env, req.chat.id, { html: premiumize(doc, "html", lib, density), is_rtl: rtl }, {
            ...replyParams,
            message_effect_id: effect
          });
          delivered = true;
          deliveredHow = "rich-html";
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
        }
      }
      if (!delivered) {
        try {
          const stripped = [
            stripImagesForFallback(segsPre, verifiedUrls),
            stripImagesForFallback(segsPost, verifiedUrls)
          ].filter((s) => s && s.trim()).join("\n\n");
          if (stripped.trim()) {
            await sendRichMessage(env, req.chat.id, { markdown: premiumize(stripped, "rich", lib, density), is_rtl: rtl }, {
              ...replyParams,
              message_effect_id: effect
            });
            partialSent = true;
          }
          const urls = [...imageUrlsOf(segsPre, verifiedUrls), ...imageUrlsOf(segsPost, verifiedUrls)].slice(0, 10);
          if (urls.length >= 2) {
            const { sendPhotoGroup: sendPhotoGroup2 } = await import("../lib/tg.js");
            await sendPhotoGroup2(env, req.chat.id, urls).catch(async () => {
              for (const u of urls) await sendPhotoByUrl(env, req.chat.id, u).catch(() => {
              });
            });
          } else {
            for (const u of urls) await sendPhotoByUrl(env, req.chat.id, u).catch(() => {
            });
          }
          if (fenceHtml) {
            if (fenceHtml.length <= RICH_DOC_MAX) {
              await sendRichMessage(env, req.chat.id, { markdown: "```html\n" + fenceHtml + "\n```" }, {
                message_effect_id: effect
              });
            } else {
              await sendDocument(
                env,
                req.chat.id,
                { name: "jinx-document.html", data: new TextEncoder().encode(fenceHtml), mime: "text/html; charset=utf-8" },
                fa ? "\u{1F4C4} \u0633\u0646\u062F \u062A\u0639\u0627\u0645\u0644\u06CC \u0628\u0632\u0631\u06AF \u2014 \u0628\u0647\u200C\u062E\u0627\u0637\u0631 \u062D\u062C\u0645 \u0628\u0647\u200C\u0635\u0648\u0631\u062A \u0641\u0627\u06CC\u0644." : "\u{1F4C4} Large interactive document (file due to size)."
              );
            }
          }
          delivered = true;
          deliveredHow = "rich-media-fallback";
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          if (partialSent) {
            delivered = true;
            deliveredHow = "rich-media-partial";
          }
        }
      }
    }
    if (!guest && !delivered) {
      const trySend = async (mode) => {
        try {
          if (mode.startsWith("rich")) {
            const md = mode === "rich+prem" ? premiumize(finalText, "rich", lib, density) : finalText;
            await sendRichMessage(env, req.chat.id, { markdown: md, is_rtl: rtl }, {
              ...replyParams,
              message_effect_id: effect
            });
          } else {
            const htmlSrc = mode === "html+prem" ? premiumize(finalText, "html", lib, density) : finalText;
            const rendered = mdToTgHtml(htmlSrc);
            if (rendered.length > 4096) {
              throw new Error(`HTML message length ${rendered.length} exceeds Telegram 4096-char limit`);
            }
            await sendMessage(env, req.chat.id, rendered, {
              parse_mode: "HTML",
              ...replyParams,
              message_effect_id: effect,
              link_preview_options: { is_disabled: false }
            });
          }
          deliveredHow = mode;
          return true;
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          return false;
        }
      };
      if (cfg.agent.reply_mode === "rich") {
        delivered = await trySend("rich+prem") || await trySend("rich") || await trySend("html");
      } else {
        delivered = await trySend("html+prem") || await trySend("html") || await trySend("rich");
      }
    }
    if (!guest && !delivered && finalText) {
      try {
        const chunks = splitForTelegram(finalText, 3400);
        let sent = 0;
        for (let c = 0; c < chunks.length && c < 24; c++) {
          const piece = chunks[c] || " ";
          const chunkReply = c === 0 ? replyParams : {};
          try {
            const htmlPiece = mdToTgHtml(piece);
            if (htmlPiece.length <= 4096) {
              await sendMessage(env, req.chat.id, htmlPiece, {
                parse_mode: "HTML",
                ...chunkReply,
                link_preview_options: { is_disabled: true }
              });
            } else {
              await sendRawText(env, req.chat.id, piece, {
                ...chunkReply,
                link_preview_options: { is_disabled: true }
              });
            }
            sent++;
          } catch (e) {
            lastError = e instanceof Error ? e.message : String(e);
            try {
              await sendRawText(env, req.chat.id, piece, {
                ...chunkReply,
                link_preview_options: { is_disabled: true }
              });
              sent++;
            } catch (e2) {
              lastError = e2 instanceof Error ? e2.message : String(e2);
            }
          }
        }
        if (sent > 0) {
          delivered = true;
          deliveredHow = "chunked-html";
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }
    if (!delivered) {
      const errDetail = lastError || "unknown delivery failure";
      void logEvent(env, { type: "deliver_error", actor: req.user?.id, detail: { chat: req.chat.id, error: errDetail } });
      if (!guest && cfg.notify_admin.errors && !isAdminPrivateChat) {
        void notifyAdmin(env, `\u26A0\uFE0F Reply in chat ${req.chat.id} could not be delivered by ANY method (${escHtml(errDetail.slice(0, 160))}).`);
      }
    }
    if (req.source === "private" || req.source === "group" || (isBgJob && delivered)) {
      await env.DB.prepare("INSERT INTO messages (chat_id, user_id, role, content, ts, meta) VALUES (?, ?, ?, ?, ?, ?)").bind(scope, null, "assistant", finalText.slice(0, 12e3), now(), JSON.stringify({ source: req.source, tools: ctx.toolCalls, via: deliveredHow })).run();
    }
    if ((guest || isBgJob) && !delivered) {
      return { ok: false, deliveryFailed: true, iterations, toolCalls: ctx.toolCalls };
    }
    void logEvent(env, {
      type: "agent_run",
      actor: req.user?.id,
      detail: { chat: req.chat.id, source: req.source, iterations, tools: ctx.toolCalls, how: deliveredHow }
    });
    return { ok: true, finalText, iterations, toolCalls: ctx.toolCalls };
  } finally {
    stopTyping();
    await draftCtrl.close().catch(() => {});
    try {
      const b = ctx.state.browser;
      if (b?.close) void Promise.resolve(b.close()).catch(() => {
      });
    } catch {
    }
  }
}
var DELIVERY_TOOLS = /* @__PURE__ */ new Set(["send_file", "export_project", "send_photo", "send_message", "ask_user"]);
var STANDALONE_PAGE = /<!doctype\s+html|<html[\s>]|<script\b/i;
var RICH_DOC_MAX = 2e4;
var MAX_CONTINUATIONS = 4;
var CONTINUATION_NUDGE = "[system] Your previous reply was cut off mid-output by a token/length limit. Continue EXACTLY where you stopped: output ONLY the remaining continuation \u2014 no repetition, no re-introduction, no summary \u2014 through to the natural end of the answer.";
var MAX_CKPT_ROUNDS = 20;

export {
  closeOpenFences,
  hasUnclosedFence,
  runAgent,
  sanitizeRichMedia,
  splitForTelegram
};

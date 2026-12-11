// Jinx Harness v2.2 — Intelligent Model-Aware Multi-Stage Context Compaction Engine
// Stage 0 (<72%): healthy, untouched
// Stage 1 (72%-82%): structural micro-compaction (strip stale reasoning, dedupe tool outputs, JSON-aware shrinking)
// Stage 2 (82%-90%): semantic rolling checkpoint compaction (LLM-assisted with deterministic extractive fallback)
// Stage 3 (>=90% or API overflow): emergency sliding-window compaction preserving atomic tool pairs & pinned rules

import {
  estimateMessageTokens,
  estimateStringTokens,
  estimateTranscriptTokens
} from "./model-context.js";

const CHECKPOINT_TAG = "[CONTEXT CHECKPOINT";
const DEFAULT_THRESHOLDS = {
  micro: 0.72,
  semantic: 0.82,
  critical: 0.90,
  targetAfterMicro: 0.65,
  targetAfterSemantic: 0.55,
  targetAfterEmergency: 0.50
};

function compactThreshold(env) {
  const n = Number(env?.JINX_COMPACT_KB);
  return Number.isFinite(n) && n >= 40 ? Math.floor(n) * 1024 : 160 * 1024;
}

function transcriptBytes(msgs) {
  let total = 32;
  for (const m of msgs) {
    total += 48;
    if (typeof m.content === "string") total += m.content.length;
    else if (m.content) total += JSON.stringify(m.content).length;
    if (m.tool_calls) {
      for (const tc of m.tool_calls) total += (tc.function?.arguments?.length || 0) + 64;
    }
  }
  return total;
}

function isContextOverflow(err2) {
  const msg = err2 instanceof Error ? err2.message : String(err2 || "");
  return /context length|context window|too many tokens|maximum context|prompt is too long|reduce the length|input is too long|exceeds.*token limit|request too large|status.*413/i.test(msg);
}

function isCheckpointMessage(m) {
  return !!(m && (m.role === "system" || m.role === "assistant") && typeof m.content === "string" && m.content.startsWith(CHECKPOINT_TAG));
}

function isPinnedSecurityNote(m) {
  return !!(m && m.role === "system" && typeof m.content === "string" && !isCheckpointMessage(m));
}

function analyzeContextBudget(msgs, modelSpec, opts = {}) {
  const contextTokens = Math.max(4096, Number(modelSpec?.contextTokens) || 32768);
  const requestedOut = Number(opts.maxOutputTokens || modelSpec?.maxOutputTokens) || 4096;
  const reservedOutput = Math.min(requestedOut, Math.max(1024, Math.floor(contextTokens * 0.22)));
  const usableInput = Math.max(2048, contextTokens - reservedOutput);
  const tokens = estimateTranscriptTokens(msgs, opts.specs, opts.calibration || 1);
  const fillPct = Number(((tokens / usableInput) * 100).toFixed(1));
  const ratio = tokens / usableInput;

  const microAt = opts.microRatio ?? DEFAULT_THRESHOLDS.micro;
  const semanticAt = opts.semanticRatio ?? DEFAULT_THRESHOLDS.semantic;
  const criticalAt = opts.criticalRatio ?? DEFAULT_THRESHOLDS.critical;

  let stage = 0;
  let status = "healthy";
  if (ratio >= criticalAt) {
    stage = 3;
    status = "critical";
  } else if (ratio >= semanticAt) {
    stage = 2;
    status = "semantic";
  } else if (ratio >= microAt) {
    stage = 1;
    status = "micro";
  }

  return {
    tokens,
    contextTokens,
    reservedOutput,
    usableInput,
    remainingTokens: Math.max(0, usableInput - tokens),
    fillPct,
    ratio,
    stage,
    status
  };
}

// Group transcript messages into atomic units so assistant(tool_calls) + its tool replies
// are NEVER split apart during compaction (preventing HTTP 400 broken tool history).
function groupAtomicUnits(msgs) {
  const units = [];
  let i = 0;
  while (i < msgs.length) {
    const m = msgs[i];
    if (m && m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const group = [m];
      let j = i + 1;
      while (j < msgs.length && msgs[j] && msgs[j].role === "tool") {
        group.push(msgs[j]);
        j++;
      }
      units.push({ kind: "tool_exchange", messages: group, startIdx: i, endIdx: j - 1 });
      i = j;
      continue;
    }
    if (i === 0 && m && m.role === "system") {
      units.push({ kind: "root_system", messages: [m], startIdx: i, endIdx: i });
    } else if (isCheckpointMessage(m)) {
      units.push({ kind: "checkpoint", messages: [m], startIdx: i, endIdx: i });
    } else if (isPinnedSecurityNote(m)) {
      units.push({ kind: "pinned_system", messages: [m], startIdx: i, endIdx: i });
    } else {
      units.push({ kind: m?.role || "other", messages: [m], startIdx: i, endIdx: i });
    }
    i++;
  }
  return units;
}

// Structural JSON-aware compaction for bulky tool results.
function shrinkToolContent(raw, maxChars = 1100) {
  if (typeof raw !== "string" || raw.length <= maxChars) return { text: raw, changed: false };
  const origLen = raw.length;
  const origTok = estimateStringTokens(raw);

  // Unwrap double-encoded JSON string (agent.js often stores JSON.stringify(truncate(JSON.stringify(outcome))))
  let parsed = null;
  try {
    const first = JSON.parse(raw);
    if (typeof first === "string") {
      try { parsed = JSON.parse(first); } catch { parsed = null; }
    } else if (first && typeof first === "object") {
      parsed = first;
    }
  } catch {
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const compactObj = {};
    const priorityKeys = ["ok", "error", "status", "statusCode", "url", "finalUrl", "path", "file", "name", "id", "title", "count", "total", "summary", "message"];
    for (const k of priorityKeys) {
      if (k in parsed) {
        const v = parsed[k];
        compactObj[k] = typeof v === "string" && v.length > 260 ? v.slice(0, 260) + "…" : v;
      }
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (k in compactObj) continue;
      if (Array.isArray(v)) {
        const sample = v.slice(0, 2).map((item) => {
          if (typeof item === "string") return item.slice(0, 120);
          if (item && typeof item === "object") {
            const s = JSON.stringify(item);
            return s.length > 160 ? s.slice(0, 160) + "…" : item;
          }
          return item;
        });
        compactObj[k] = { _compacted_array: v.length, sample };
      } else if (typeof v === "string") {
        if (v.length > 320) {
          compactObj[k] = v.slice(0, 200) + ` …[${v.length} chars]… ` + v.slice(-80);
        } else {
          compactObj[k] = v;
        }
      } else if (typeof v === "number" || typeof v === "boolean" || v === null) {
        compactObj[k] = v;
      } else if (typeof v === "object") {
        const s = JSON.stringify(v);
        compactObj[k] = s.length > 200 ? s.slice(0, 200) + "…" : v;
      }
      if (JSON.stringify(compactObj).length > maxChars - 120) break;
    }
    compactObj._compacted = `trimmed from ~${origTok} tok (${origLen} chars)`;
    const out = JSON.stringify(compactObj);
    if (out.length < origLen) return { text: out, changed: true };
  }

  const head = Math.max(200, Math.floor(maxChars * 0.65));
  const tail = Math.max(80, Math.floor(maxChars * 0.25));
  const out = raw.slice(0, head) + `\n…[compacted tool output: ~${origTok} tok → ~${estimateStringTokens(raw.slice(0, head + tail))} tok]…\n` + raw.slice(-tail);
  return { text: out, changed: out.length < origLen };
}

function contentPreview(content, maxLen = 280) {
  if (typeof content === "string") {
    const clean = content.replace(/\s+/g, " ").trim();
    return clean.length > maxLen ? clean.slice(0, maxLen) + "…" : clean;
  }
  if (Array.isArray(content)) {
    const texts = content.filter((p) => p?.type === "text").map((p) => String(p.text || "")).join(" ");
    const imgs = content.filter((p) => p?.type === "image_url" || p?.type === "input_image").length;
    const base = (texts + (imgs ? ` [${imgs} image(s)]` : "")).replace(/\s+/g, " ").trim();
    return base.length > maxLen ? base.slice(0, maxLen) + "…" : base;
  }
  return "";
}

// Stage 1: Zero-LLM-call micro-compaction
function microCompactInPlace(msgs, opts = {}) {
  const protectUnits = Math.max(2, Number(opts.protectUnits) || 4);
  const maxToolChars = Number(opts.maxToolChars) || 1100;
  const maxAsstChars = Number(opts.maxAsstChars) || 2600;
  const units = groupAtomicUnits(msgs);
  if (units.length <= protectUnits + 1) return { changed: false, touched: 0 };

  const cutoffUnit = Math.max(1, units.length - protectUnits);
  let touched = 0;

  // Deduplicate identical bulky tool outputs — keep the newest occurrence intact
  const seenToolOutputs = new Set();
  for (let u = units.length - 1; u >= 1; u--) {
    const unit = units[u];
    for (const m of unit.messages) {
      if (m.role !== "tool" || typeof m.content !== "string" || m.content.length < 400) continue;
      const sig = `${m.content.length}:${m.content.slice(0, 120)}:${m.content.slice(-80)}`;
      if (seenToolOutputs.has(sig) && u < cutoffUnit) {
        m.content = JSON.stringify({
          _compacted: "duplicate earlier tool result (a fresher identical result appears later in the conversation)",
          original_chars: m.content.length
        });
        touched++;
      } else {
        seenToolOutputs.add(sig);
      }
    }
  }

  for (let u = 1; u < cutoffUnit; u++) {
    const unit = units[u];
    if (unit.kind === "root_system" || unit.kind === "pinned_system" || unit.kind === "checkpoint") continue;
    for (const m of unit.messages) {
      if (m.reasoning_details) {
        delete m.reasoning_details;
        touched++;
      }
      if (m.role === "tool" && typeof m.content === "string" && m.content.length > maxToolChars) {
        const res = shrinkToolContent(m.content, maxToolChars);
        if (res.changed) {
          m.content = res.text;
          touched++;
        }
      } else if (m.role === "assistant" && typeof m.content === "string" && m.content.length > maxAsstChars) {
        const origTok = estimateStringTokens(m.content);
        m.content =
          m.content.slice(0, Math.floor(maxAsstChars * 0.72)) +
          `\n…[compacted earlier reply: ~${origTok} tok; full text already delivered]…\n` +
          m.content.slice(-Math.floor(maxAsstChars * 0.18));
        touched++;
      }
    }
  }

  return { changed: touched > 0, touched };
}

// Deterministic extractive checkpoint builder (zero network, instant, preserves entities/URLs/paths/goals)
function buildExtractiveCheckpoint(spanUnits, prevCheckpointText, checkpointSeq = 1, maxChars = 3200) {
  const userGoals = [];
  const keyFindings = [];
  const toolFacts = [];
  const urls = new Set();
  const paths = new Set();

  const harvestEntities = (text) => {
    if (!text) return;
    for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) {
      if (urls.size < 12) urls.add(m[0].slice(0, 120));
    }
    for (const m of text.matchAll(/(?:^|[\s`"'(])([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8})\b/g)) {
      if (paths.size < 14) paths.add(m[1]);
    }
  };

  for (const unit of spanUnits) {
    for (const m of unit.messages) {
      const txt = typeof m.content === "string" ? m.content : contentPreview(m.content, 500);
      harvestEntities(txt);
      if (m.role === "user" && txt && !txt.startsWith("[system]")) {
        userGoals.push(contentPreview(txt, 220));
      } else if (m.role === "assistant") {
        if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
          const names = m.tool_calls.map((tc) => tc.function?.name).filter(Boolean);
          if (names.length) toolFacts.push(`called ${names.join(", ")}`);
        }
        if (txt && txt.trim()) {
          keyFindings.push(contentPreview(txt, 240));
        }
      } else if (m.role === "tool" && txt) {
        const hasErr = /"ok"\s*:\s*false|"error"\s*:/i.test(txt);
        if (hasErr) toolFacts.push(`tool error: ${contentPreview(txt, 140)}`);
      }
    }
  }

  const parts = [`${CHECKPOINT_TAG} #${checkpointSeq} — compacted ${spanUnits.reduce((a, u) => a + u.messages.length, 0)} earlier messages]`];
  if (prevCheckpointText) {
    const prevBody = prevCheckpointText.replace(/^\[CONTEXT CHECKPOINT[^\]]*\]\s*/i, "").trim();
    if (prevBody) parts.push("Prior summary:\n" + prevBody.slice(0, 1000));
  }
  if (userGoals.length) {
    parts.push("User requests & goals:\n" + userGoals.slice(-5).map((g) => `- ${g}`).join("\n"));
  }
  if (keyFindings.length) {
    parts.push("Key conclusions & delivered info:\n" + keyFindings.slice(-5).map((f) => `- ${f}`).join("\n"));
  }
  if (toolFacts.length) {
    parts.push("Tool activity:\n" + [...new Set(toolFacts)].slice(-8).map((t) => `- ${t}`).join("\n"));
  }
  if (paths.size) {
    parts.push("Referenced files/paths: " + [...paths].join(", "));
  }
  if (urls.size) {
    parts.push("Referenced URLs: " + [...urls].slice(0, 8).join(", "));
  }

  const joined = parts.join("\n\n");
  return joined.length > maxChars ? joined.slice(0, maxChars - 24) + "\n…[checkpoint trimmed]" : joined;
}

function buildSemanticSummaryPrompt(spanUnits, prevCheckpointText, lang = "en") {
  const transcriptLines = [];
  let charBudget = 16000;
  for (const unit of spanUnits) {
    for (const m of unit.messages) {
      const role = m.role === "tool" ? "TOOL" : m.role === "assistant" ? "ASSISTANT" : "USER";
      let body = contentPreview(m.content, 900);
      if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
        const calls = m.tool_calls.map((tc) => `${tc.function?.name || "tool"}(${String(tc.function?.arguments || "").slice(0, 140)})`).join("; ");
        body = `${body ? body + " | " : ""}ToolCalls: ${calls}`;
      }
      if (!body) continue;
      const line = `[${role}] ${body}`;
      if (charBudget - line.length < 0) break;
      charBudget -= line.length;
      transcriptLines.push(line);
    }
    if (charBudget <= 0) break;
  }

  const sys = `You are a precision context-compaction engine for an AI agent. Compress the earlier conversation span into a dense, lossless operational checkpoint so the agent can seamlessly continue without losing facts, decisions, IDs, file paths, URLs, user preferences, or errors.

Output ONLY these 4 concise sections (no preamble, no meta commentary):
1. Goal & Requirements: what the user wants and any strict constraints.
2. Confirmed Facts & Decisions: verified facts, numbers, choices already agreed upon.
3. State & Artifacts: exact file paths, URLs, IDs, tool outcomes, errors already seen (so they aren't repeated).
4. Open Items: what still needs to be done next.

Keep it dense, factual, under 650 words. Preserve exact identifiers, code names, URLs, and numbers verbatim. Match the primary language of the conversation (${lang.startsWith("fa") ? "Persian or bilingual technical terms" : "English"}).`;

  const user =
    (prevCheckpointText ? `PREVIOUS CHECKPOINT TO MERGE:\n${prevCheckpointText}\n\n` : "") +
    `EARLIER CONVERSATION SPAN TO COMPACT:\n${transcriptLines.join("\n")}`;

  return [
    { role: "system", content: sys },
    { role: "user", content: user }
  ];
}

// Replace msgs array contents cleanly in-place while preserving reference
function replaceMsgsInPlace(msgs, nextMsgs) {
  msgs.splice(0, msgs.length, ...nextMsgs);
}

// Reconstruct transcript from [rootSystem, checkpoint, pinnedSystems, recentUnits]
function assembleCompactedTranscript(rootSystem, checkpointMsg, pinnedSystems, recentUnits) {
  const out = [];
  if (rootSystem) out.push(rootSystem);
  if (checkpointMsg) out.push(checkpointMsg);
  for (const ps of pinnedSystems) out.push(ps);
  for (const u of recentUnits) {
    for (const m of u.messages) out.push(m);
  }
  return out;
}

// Full intelligent multi-stage compaction pipeline.
// Mutates `msgs` in place when compaction triggers and returns detailed telemetry.
async function smartCompactTranscript(msgs, modelSpec, opts = {}) {
  const beforeBudget = analyzeContextBudget(msgs, modelSpec, opts);
  const forceStage = Number(opts.forceStage) || 0;
  const effectiveStage = Math.max(beforeBudget.stage, forceStage);

  if (effectiveStage === 0) {
    return {
      compacted: false,
      stage: 0,
      strategy: "none",
      tokensBefore: beforeBudget.tokens,
      tokensAfter: beforeBudget.tokens,
      savedTokens: 0,
      savedPct: 0,
      fillPctBefore: beforeBudget.fillPct,
      fillPctAfter: beforeBudget.fillPct,
      contextLimit: beforeBudget.contextTokens,
      usableInput: beforeBudget.usableInput,
      messagesCompacted: 0
    };
  }

  const checkpointSeq = (Number(opts.checkpointSeq) || 0) + 1;
  let strategy = "micro";
  let stageUsed = 1;
  let messagesCompacted = 0;

  // Stage 1: Structural micro-compaction always runs first (fast, free, lossless-first)
  const microRes = microCompactInPlace(msgs, {
    protectUnits: effectiveStage >= 3 ? 2 : 4,
    maxToolChars: effectiveStage >= 3 ? 600 : 1100,
    maxAsstChars: effectiveStage >= 3 ? 1400 : 2600
  });
  messagesCompacted += microRes.touched;

  let midBudget = analyzeContextBudget(msgs, modelSpec, opts);

  // If Stage 1 was sufficient and we weren't forced into semantic/emergency
  if (effectiveStage === 1 && midBudget.ratio <= DEFAULT_THRESHOLDS.targetAfterMicro) {
    const savedTokens = Math.max(0, beforeBudget.tokens - midBudget.tokens);
    return {
      compacted: microRes.changed || savedTokens > 0,
      stage: 1,
      strategy: "micro",
      tokensBefore: beforeBudget.tokens,
      tokensAfter: midBudget.tokens,
      savedTokens,
      savedPct: beforeBudget.tokens > 0 ? Number(((savedTokens / beforeBudget.tokens) * 100).toFixed(1)) : 0,
      fillPctBefore: beforeBudget.fillPct,
      fillPctAfter: midBudget.fillPct,
      contextLimit: beforeBudget.contextTokens,
      usableInput: beforeBudget.usableInput,
      messagesCompacted
    };
  }

  // Stage 2: Semantic Rolling Checkpoint Compaction (LLM-assisted with extractive fallback)
  if (effectiveStage >= 2 || midBudget.ratio > DEFAULT_THRESHOLDS.targetAfterMicro) {
    stageUsed = Math.max(stageUsed, 2);
    const units = groupAtomicUnits(msgs);
    const rootSystem = units[0]?.kind === "root_system" ? units[0].messages[0] : null;
    const bodyUnits = rootSystem ? units.slice(1) : units;

    const pinnedSystems = [];
    const prevCheckpoints = [];
    const convUnits = [];
    for (const u of bodyUnits) {
      if (u.kind === "pinned_system") {
        pinnedSystems.push(...u.messages);
      } else if (u.kind === "checkpoint") {
        prevCheckpoints.push(...u.messages);
      } else {
        convUnits.push(u);
      }
    }

    const keepRecentCount = effectiveStage >= 3 ? 2 : Math.min(4, Math.max(2, Math.floor(convUnits.length * 0.35)));
    if (convUnits.length > keepRecentCount + 1) {
      const splitAt = convUnits.length - keepRecentCount;
      const oldSpan = convUnits.slice(0, splitAt);
      const oldSpanTokens = oldSpan.reduce((acc, u) => acc + u.messages.reduce((a2, m) => a2 + estimateMessageTokens(m), 0), 0);
      if (oldSpan.length >= 2 && (oldSpanTokens >= 800 || effectiveStage >= 3)) {
        const recentUnits = convUnits.slice(splitAt);
        const prevCheckpointText = prevCheckpoints.map((m) => String(m.content || "")).join("\n\n").trim();

        let checkpointBody = "";
        if (typeof opts.summarizer === "function" && !opts.disableLlmSummary) {
          try {
            const promptMsgs = buildSemanticSummaryPrompt(oldSpan, prevCheckpointText, opts.lang || "fa");
            const sumText = await opts.summarizer(promptMsgs);
            if (typeof sumText === "string" && sumText.trim().length >= 40) {
              checkpointBody = `${CHECKPOINT_TAG} #${checkpointSeq} — semantic summary of ${oldSpan.reduce((a, u) => a + u.messages.length, 0)} earlier messages]\n\n${sumText.trim()}`;
              strategy = "llm_summary";
            }
          } catch {
            // Fall through seamlessly to extractive checkpoint
          }
        }

        if (!checkpointBody) {
          checkpointBody = buildExtractiveCheckpoint(oldSpan, prevCheckpointText, checkpointSeq);
          strategy = "extractive";
        }

        const checkpointMsg = { role: "system", content: checkpointBody };
        const nextMsgs = assembleCompactedTranscript(rootSystem, checkpointMsg, pinnedSystems, recentUnits);
        messagesCompacted += oldSpan.reduce((a, u) => a + u.messages.length, 0);
        replaceMsgsInPlace(msgs, nextMsgs);
        midBudget = analyzeContextBudget(msgs, modelSpec, opts);
      }
    }
  }

  // Stage 3: Emergency Sliding-Window Compaction if still above critical threshold or overflowed
  if (effectiveStage >= 3 || midBudget.ratio >= DEFAULT_THRESHOLDS.semantic) {
    stageUsed = 3;
    strategy = strategy === "llm_summary" ? "llm_summary+emergency" : "emergency";

    // Aggressively shrink bulky payloads in remaining messages (except root system & checkpoint)
    const targetTokens = Math.floor(beforeBudget.usableInput * DEFAULT_THRESHOLDS.targetAfterEmergency);
    const units = groupAtomicUnits(msgs);
    const rootSystem = units[0]?.kind === "root_system" ? units[0].messages[0] : null;
    const bodyUnits = rootSystem ? units.slice(1) : units;
    const pinnedSystems = [];
    const checkpoints = [];
    const convUnits = [];
    for (const u of bodyUnits) {
      if (u.kind === "pinned_system") pinnedSystems.push(...u.messages);
      else if (u.kind === "checkpoint") checkpoints.push(...u.messages);
      else convUnits.push(u);
    }

    // Keep dropping oldest remaining conversation units while preserving at least the last 1-2 units
    const dropped = [];
    while (convUnits.length > 2) {
      const candidate = assembleCompactedTranscript(rootSystem, checkpoints[checkpoints.length - 1] || null, pinnedSystems, convUnits);
      if (estimateTranscriptTokens(candidate, opts.specs, opts.calibration || 1) <= targetTokens) break;
      dropped.push(convUnits.shift());
    }

    if (dropped.length) {
      messagesCompacted += dropped.reduce((a, u) => a + u.messages.length, 0);
      const prevTxt = checkpoints.map((m) => String(m.content || "")).join("\n\n").trim();
      const mergedCp = buildExtractiveCheckpoint(dropped, prevTxt, checkpointSeq, 2200);
      checkpoints.splice(0, checkpoints.length, { role: "system", content: mergedCp });
    }

    // Shrink any remaining huge tool/user/assistant contents inside surviving units except last user turn
    for (let uIdx = 0; uIdx < convUnits.length; uIdx++) {
      const isLast = uIdx === convUnits.length - 1;
      for (const m of convUnits[uIdx].messages) {
        if (m.reasoning_details) delete m.reasoning_details;
        if (m.role === "tool" && typeof m.content === "string" && m.content.length > (isLast ? 3000 : 500)) {
          const shrunk = shrinkToolContent(m.content, isLast ? 3000 : 500);
          if (shrunk.changed) {
            m.content = shrunk.text;
            messagesCompacted++;
          }
        } else if (m.role === "assistant" && typeof m.content === "string" && m.content.length > (isLast ? 4000 : 1000)) {
          m.content = m.content.slice(0, isLast ? 3200 : 800) + "\n…[emergency compacted]";
          messagesCompacted++;
        }
      }
    }

    const finalNext = assembleCompactedTranscript(rootSystem, checkpoints[checkpoints.length - 1] || null, pinnedSystems, convUnits);
    replaceMsgsInPlace(msgs, finalNext);
    midBudget = analyzeContextBudget(msgs, modelSpec, opts);
  }

  const savedTokens = Math.max(0, beforeBudget.tokens - midBudget.tokens);
  return {
    compacted: savedTokens > 0 || messagesCompacted > 0,
    stage: stageUsed,
    strategy,
    tokensBefore: beforeBudget.tokens,
    tokensAfter: midBudget.tokens,
    savedTokens,
    savedPct: beforeBudget.tokens > 0 ? Number(((savedTokens / beforeBudget.tokens) * 100).toFixed(1)) : 0,
    fillPctBefore: beforeBudget.fillPct,
    fillPctAfter: midBudget.fillPct,
    contextLimit: beforeBudget.contextTokens,
    usableInput: beforeBudget.usableInput,
    messagesCompacted
  };
}

// Legacy synchronous API retained for backward compatibility with older callers/tests.
function compactTranscript(msgs, protect = 6) {
  if (msgs.length <= protect + 1) return false;
  const res = microCompactInPlace(msgs, {
    protectUnits: Math.max(2, Math.floor(protect / 2)),
    maxToolChars: 1400,
    maxAsstChars: 3500
  });
  return res.changed;
}

// Compact persisted chat history in SQLite on demand (/compact command).
async function compactStoredChatHistory(env, chatId, modelSpec, opts = {}) {
  const limit = Math.max(20, Number(opts.historyLimit) || 60);
  const rowsRes = await env.DB.prepare(
    `SELECT id, role, content, ts FROM messages WHERE chat_id = ? AND role IN ('user','assistant') AND content IS NOT NULL ORDER BY ts DESC LIMIT ?`
  ).bind(chatId, limit).all();
  const rows = (rowsRes.results || []).reverse();
  if (rows.length < 6) {
    const curTokens = rows.reduce((acc, r) => acc + estimateMessageTokens({ role: r.role, content: r.content }), 0);
    return {
      compacted: false,
      reason: "too_short",
      messageCount: rows.length,
      tokensBefore: curTokens,
      tokensAfter: curTokens,
      savedTokens: 0,
      savedPct: 0,
      contextLimit: modelSpec?.contextTokens || 32768
    };
  }

  const keepRecent = Math.min(6, Math.max(3, Math.floor(rows.length * 0.3)));
  const oldRows = rows.slice(0, rows.length - keepRecent);
  const recentRows = rows.slice(rows.length - keepRecent);

  const tokensBefore = rows.reduce((acc, r) => acc + estimateMessageTokens({ role: r.role, content: r.content }), 0);
  const oldUnits = oldRows.map((r, idx) => ({ kind: r.role, messages: [{ role: r.role, content: r.content }], startIdx: idx, endIdx: idx }));

  let summaryText = "";
  let strategy = "manual_extractive";
  if (typeof opts.summarizer === "function" && !opts.disableLlmSummary) {
    try {
      const promptMsgs = buildSemanticSummaryPrompt(oldUnits, "", opts.lang || "fa");
      const out = await opts.summarizer(promptMsgs);
      if (typeof out === "string" && out.trim().length >= 40) {
        summaryText = `${CHECKPOINT_TAG} #manual — compacted ${oldRows.length} messages]\n\n${out.trim()}`;
        strategy = "manual_llm";
      }
    } catch {
    }
  }
  if (!summaryText) {
    summaryText = buildExtractiveCheckpoint(oldUnits, "", "manual", 2800);
  }

  const summaryTokens = estimateMessageTokens({ role: "assistant", content: summaryText });
  const recentTokens = recentRows.reduce((acc, r) => acc + estimateMessageTokens({ role: r.role, content: r.content }), 0);
  const tokensAfter = summaryTokens + recentTokens;

  // Atomically replace compacted old rows with a single checkpoint row preserving timeline order
  const oldestTs = oldRows[oldRows.length - 1].ts;
  const ids = oldRows.map((r) => r.id);
  const placeholders = ids.map(() => "?").join(",");
  await env.DB.prepare(`DELETE FROM messages WHERE chat_id = ? AND id IN (${placeholders})`).bind(chatId, ...ids).run();
  await env.DB.prepare(
    `INSERT INTO messages (chat_id, user_id, role, content, ts, meta) VALUES (?, NULL, 'assistant', ?, ?, ?)`
  ).bind(chatId, summaryText, oldestTs, JSON.stringify({ compacted: true, strategy, compacted_count: oldRows.length })).run();

  const savedTokens = Math.max(0, tokensBefore - tokensAfter);
  return {
    compacted: true,
    strategy,
    messagesCompacted: oldRows.length,
    keptRecent: recentRows.length,
    tokensBefore,
    tokensAfter,
    savedTokens,
    savedPct: tokensBefore > 0 ? Number(((savedTokens / tokensBefore) * 100).toFixed(1)) : 0,
    contextLimit: modelSpec?.contextTokens || 32768
  };
}

export {
  CHECKPOINT_TAG,
  DEFAULT_THRESHOLDS,
  analyzeContextBudget,
  buildExtractiveCheckpoint,
  compactStoredChatHistory,
  compactThreshold,
  compactTranscript,
  groupAtomicUnits,
  isCheckpointMessage,
  isContextOverflow,
  microCompactInPlace,
  shrinkToolContent,
  smartCompactTranscript,
  transcriptBytes
};

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/ai/subagent.js

import { StreamFailure, chat } from "./client.js";
import { subagentPrompt } from "./prompts.js";
import { smartCompactTranscript } from "../lib/compact.js";
import { detectModelContext, estimateMessageTokens, estimateTranscriptTokens } from "../lib/model-context.js";
import { BACKGROUND_SOURCES, recordCompactionEvent, recordTokenUsage } from "../lib/tokens.js";
import { now, truncate } from "../lib/util.js";
import { SUBAGENT_FORBIDDEN, executeTool } from "../tools/index.js";

function specsFor(specs, allow) {
  const universe = specs.filter((s) => !FORBIDDEN().has(s.function.name));
  if (!allow || !allow.length) return universe;
  const set = new Set(allow.map(String));
  return universe.filter((s) => set.has(s.function.name));
}
async function runSubAgents(env, ctx, tasks, opts) {
  const cleaned = tasks.filter((t) => t && typeof t.goal === "string" && t.goal.trim()).slice(0, MAX_SUBAGENTS).map((t, i) => ({
    name: String(t.name || `agent-${i + 1}`).slice(0, 40),
    goal: t.goal.trim().slice(0, 4e3),
    tools: Array.isArray(t.tools) ? t.tools.map(String) : void 0,
    max_steps: Math.min(MAX_STEPS_CAP, Math.max(1, Number(t.max_steps) || DEFAULT_STEPS)),
    role: ROLES.has(String(t.role)) ? String(t.role) : void 0
  }));
  const reports = [];
  if (!cleaned.length) return { reports, aborted: false, timedOut: false };
  const ac = new AbortController();
  let timedOut = false;
  const onParentAbort = () => ac.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ac.abort();
    else opts.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const deadlineTimer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, Math.max(0, opts.deadlineAt - Date.now()));
  const started = now();
  const subModelSpec = await detectModelContext(env, {}, { skipFetch: true }).catch(() => ({ contextTokens: 32768, maxOutputTokens: 8192, source: "fallback" }));
  const SUBAGENT_SUBREQ_CEIL = (opts.subreq?.limit ?? 38) + 6;
  const budgetExhausted = () => !!opts.subreq && opts.subreq.used >= SUBAGENT_SUBREQ_CEIL;
  const runOne = async (task, idx) => {
    const specs = specsFor(opts.specs, task.tools);
    const subCtx = { ...ctx, isSubagent: true, allowedTools: new Set(specs.map((s) => s.function.name)) };
    const report = {
      name: task.name,
      goal: task.goal,
      ok: false,
      steps: 0,
      tool_calls: 0,
      tools_used: [],
      output: ""
    };
    const msgs = [
      { role: "system", content: subagentPrompt(task.name, task.goal, specs.map((s) => s.function.name), now() - started, task.role) },
      { role: "user", content: "Begin now. Work autonomously until the goal is met, then output your final report." }
    ];
    let nudgedEmpty = false;
    let subCmpSeq = 0;
    for (let step = 1; step <= task.max_steps; step++) {
      if (ac.signal.aborted) {
        report.error = timedOut ? "wall-clock budget exhausted before finishing" : "stopped by the user";
        break;
      }
      const subCmp = await smartCompactTranscript(msgs, subModelSpec, {
        specs,
        disableLlmSummary: true,
        checkpointSeq: subCmpSeq
      });
      if (subCmp.compacted) {
        subCmpSeq++;
        void recordCompactionEvent(env, {
          chatId: ctx.chat?.id ?? 0,
          userId: ctx.user?.id ?? 0,
          model: subModelSpec.model || env.JINX_MODEL || "",
          stage: subCmp.stage,
          strategy: `sub:${subCmp.strategy}`,
          tokensBefore: subCmp.tokensBefore,
          tokensAfter: subCmp.tokensAfter,
          contextLimit: subCmp.contextLimit,
          fillPctBefore: subCmp.fillPctBefore,
          messagesCompacted: subCmp.messagesCompacted
        });
      }
      if (budgetExhausted()) {
        report.error = "subrequest budget for this round exhausted \u2014 partial report; the orchestrator will continue in the next round";
        break;
      }
      try {
        report.steps = step;
        if (opts.subreq) opts.subreq.used++;
        const estPrompt = estimateTranscriptTokens(msgs, specs);
        const res = await chat(env, {
          messages: msgs,
          effort: ctx.studio?.effort,
          tools: specs.length ? specs : void 0,
          stream: false,
          temperature: opts.temperature,
          signal: ac.signal
        });
        const m = res.message;
        void recordTokenUsage(env, {
          userId: ctx.user?.id ?? 0,
          chatId: ctx.chat?.id ?? 0,
          model: res.model || subModelSpec.model || env.JINX_MODEL || "",
          modelSpec: subModelSpec,
          source: BACKGROUND_SOURCES.includes(ctx.source) ? ctx.source : "subagent",
          usage: res.usage,
          estimatedPrompt: estPrompt,
          estimatedCompletion: estimateMessageTokens(m),
          contextTokens: res.usage?.prompt_tokens || estPrompt,
          contextLimit: subModelSpec.contextTokens
        });
        if (m.tool_calls && m.tool_calls.length) {
          msgs.push(m);
          for (const tc of m.tool_calls) {
            if (ac.signal.aborted) break;
            opts.onProgress?.(`\u{1F916} ${task.name} (${idx + 1}/${cleaned.length}) \u2014 \u06AF\u0627\u0645 ${step}/${task.max_steps}: ${tc.function.name}`);
            if (opts.subreq) opts.subreq.used += 2;
            const outcome = await executeTool(subCtx, tc.function.name, tc.function.arguments);
            ctx.toolCalls++;
            report.tool_calls++;
            if (!report.tools_used.includes(tc.function.name)) report.tools_used.push(tc.function.name);
            msgs.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(truncate(JSON.stringify(outcome), 16e3)) });
          }
          continue;
        }
        const out = (m.content || "").trim();
        if (out) {
          report.output = truncate(out, REPORT_LIMIT);
          report.ok = true;
          break;
        }
        if (!nudgedEmpty) {
          nudgedEmpty = true;
          msgs.push({ role: "user", content: "[system] Your previous reply contained only internal reasoning. Output your final report now." });
          continue;
        }
        report.error = "sub-agent produced no final content";
        break;
      } catch (e) {
        if (ac.signal.aborted) {
          report.error = timedOut ? "wall-clock budget exhausted before finishing" : "stopped by the user";
          break;
        }
        const msg = e instanceof Error ? e.message : String(e);
        if (e instanceof StreamFailure || /error (4|5)\d\d|timeout|network|fetch failed/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        report.error = msg.slice(0, 300);
        break;
      }
    }
    if (report.ok) {
      opts.onProgress?.(`\u2705 ${task.name} \u2014 \u06AF\u0632\u0627\u0631\u0634 \u0622\u0645\u0627\u062F\u0647 \u0634\u062F (${report.tool_calls} \u0627\u0628\u0632\u0627\u0631)`);
    } else if (!report.output) {
      report.output = `Sub-agent "${task.name}" did not complete: ${report.error || `stopped after ${report.steps} steps`}. Partial work may exist in its transcript; treat this report as incomplete.`;
    }
    return report;
  };
  try {
    const settled = await Promise.all(cleaned.map((t, i) => runOne(t, i)));
    reports.push(...settled);
  } finally {
    clearTimeout(deadlineTimer);
    if (opts.signal) opts.signal.removeEventListener("abort", onParentAbort);
  }
  return { reports, aborted: !!opts.signal?.aborted, timedOut };
}
var FORBIDDEN = () => SUBAGENT_FORBIDDEN;
var MAX_SUBAGENTS = 6;
var DEFAULT_STEPS = 10;
var MAX_STEPS_CAP = 20;
var REPORT_LIMIT = 8e3;
var ROLES = /* @__PURE__ */ new Set(["researcher", "analyst", "builder", "critic", "writer"]);

export {
  MAX_SUBAGENTS,
  runSubAgents
};

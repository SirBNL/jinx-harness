import { studioAllows } from "../ai/studio.js";
// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/agents.js

import { MAX_SUBAGENTS, runSubAgents } from "../ai/subagent.js";
import { logEvent } from "../lib/log.js";
import { getConfig } from "../lib/settings.js";
import { enabledToolSpecs } from "./index.js";

var agentTools = [
  {
    meta: {
      name: "delegate",
      group: "agents",
      emoji: "\u{1F916}",
      spec: {
        type: "function",
        function: {
          name: "delegate",
          description: `Spawn 2-5 SUB-AGENTS that work IN PARALLEL, each with its own tool loop, then return their reports to you for synthesis. Use this for any big job: multi-topic research, building several artifacts at once, comparing many options deeply, heavy computation splits. HOW: split the task into INDEPENDENT, self-contained sub-goals (no ordering between them), give each agent a precise goal with concrete success criteria and expected output, then synthesize all reports into the final answer. Give each a ROLE for specialization: "researcher" (multi-source with citations), "analyst" (numbers/tables/computation), "builder" (working code, runs it), "critic" (adversarially verifies claims \u2014 use in a SECOND wave to check the first wave's findings), "writer" (structure + language polish). WAVES: for critical work, wave 1 = researchers/analysts/builders, wave 2 = one or two critics verifying the key claims. Sub-agents cannot message the user, schedule, ask questions, plan, or spawn further agents \u2014 you stay the orchestrator and deliver the result. Sub-agents run simultaneously, so 4 agents \xD7 8 steps take roughly the time of ONE agent.`,
          parameters: {
            type: "object",
            properties: {
              agents: {
                type: "array",
                description: `The sub-agents to spawn (${MAX_SUBAGENTS} max), e.g. [{name:"market-researcher", role:"researcher", goal:"Find 2024-2026 market size numbers for X with sources; output a table", tools:["web_search","read_urls","open_url"], max_steps:8}]`,
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string", description: 'Short label shown in progress (e.g. "stats-researcher")' },
                    role: {
                      type: "string",
                      enum: ["researcher", "analyst", "builder", "critic", "writer"],
                      description: "Specialization preset \u2014 tunes the agent's method and report format"
                    },
                    goal: {
                      type: "string",
                      description: "COMPLETE self-contained goal \u2014 the sub-agent sees ONLY this text. Include: what to investigate/build, how many sources/steps are expected, and what the report must contain."
                    },
                    tools: {
                      type: "array",
                      items: { type: "string" },
                      description: "Optional allow-list of tool names (default: all research/compute tools except delivery)"
                    },
                    max_steps: { type: "number", description: "Max tool rounds for this agent (default 8, max 20)" }
                  },
                  required: ["goal"]
                }
              }
            },
            required: ["agents"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot run sub-agents \u2014 ask the user to open a private chat with the bot." };
      }
      const raw = Array.isArray(args.agents) ? args.agents : [];
      if (!raw.length) return { error: `agents[] is required \u2014 pass 1-${MAX_SUBAGENTS} sub-agent specs, each with a goal.` };
      const cfg = await getConfig(ctx.env);
      const specs = enabledToolSpecs(cfg, !!ctx.env.BROWSER)
        .filter(t => (!ctx.allowedTools || ctx.allowedTools.has(t.function.name)) && studioAllows(ctx.studio, t.function.name, true));
      const deadlineAt = Math.min(
        ctx.deadlineAt ?? Date.now() + 8 * 6e4,
        Date.now() + 9 * 6e4
      );
      const { reports, aborted, timedOut } = await runSubAgents(ctx.env, ctx, raw, {
        specs,
        signal: ctx.signal,
        deadlineAt,
        temperature: cfg.agent.temperature,
        onProgress: ctx.onStatus,
        subreq: ctx.subreq
        // v5c: draw from the shared subrequest budget
      });
      void logEvent(ctx.env, {
        type: "delegate",
        actor: ctx.user?.id,
        detail: {
          chat: ctx.chat.id,
          agents: reports.length,
          names: reports.map((r) => r.name),
          tool_calls: reports.reduce((a, r) => a + r.tool_calls, 0),
          ok_count: reports.filter((r) => r.ok).length,
          ...timedOut ? { timed_out: true } : {}
        }
      });
      return {
        delegated: reports.length,
        parallel: true,
        ...aborted ? { aborted: true } : {},
        ...timedOut ? { timed_out: true, note: "The wall-clock budget ran out \u2014 some reports are partial; synthesize what you have NOW." } : {},
        reports
      };
    }
  }
];

export {
  agentTools
};

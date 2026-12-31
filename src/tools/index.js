// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/index.js

import { beforeWrite, recordCodeResult, studioAllows, WRITES } from "../ai/studio.js";
import { diagnoseToolArgsError } from "../ai/guard.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { hitToolBudget } from "../lib/users.js";
import { JinxSec } from "../security/jinx-sec.js";
import { agentTools } from "./agents.js";
import { autonomousTools } from "./autonomous.js";
import { browserTools } from "./browser.js";
import { codeTools } from "./code.js";
import { crawlTools } from "./crawl.js";
import { dataTools } from "./data.js";
import { fileTools } from "./files.js";
import { knowledgeTools } from "./knowledge.js";
import { memoryTools } from "./memory.js";
import { planTools } from "./plan.js";
import { scheduleTools } from "./schedule.js";
import { skillTools } from "./skills.js";
import { tgTools } from "./tgtools.js";
import { verifyTools } from "./verify.js";
import { webTools } from "./web.js";
import { workspaceTools } from "./workspace.js";

function enabledToolSpecs(cfg, hasBrowser) {
  return ALL_TOOLS.filter(({meta}) => cfg.tools[meta.group] !== false)
    .filter(({meta}) => meta.group !== "browser" || hasBrowser)
    .filter(({meta}) => cfg.tools.run_js !== false || !["run_tests", "run_project"].includes(meta.name))
    .map(({meta}) => meta.spec);
}
async function executeTool(ctx, name, argsJson) {
  const item = BY_NAME.get(name);
  if (!item) return { ok: false, error: `Unknown tool: ${name}` };
  if (!studioAllows(ctx.studio, name, ctx.isSubagent) || (ctx.allowedTools && !ctx.allowedTools.has(name))) {
    return {
      ok: false,
      error: `Tool "${name}" is not available in this context` + (SUBAGENT_FORBIDDEN.has(name) ? " (sub-agents cannot deliver, schedule, plan or spawn)" : " (disabled by the bot owner)") + ". Continue with the tools you have."
    };
  }
  if (!ctx.admin) {
    const budget = await hitToolBudget(ctx.env, ctx.user?.id ?? 0, false);
    if (!budget.ok) {
      return { ok: false, quota: true, error: `Daily tool budget exhausted (${budget.reason}). Finish up with what you have.` };
    }
  }
  const diag = diagnoseToolArgsError(name, argsJson);
  if (!diag.ok) {
    return { ok: false, truncated: diag.truncated, error: diag.error };
  }
  const args = diag.args;
  const _secVeto = await JinxSec.gate(ctx, name, args);
  if (_secVeto) return _secVeto;
  ctx.toolCalls++;
  try { ctx.onStatus?.(__JINX_V9__.toolStatusLine(name, args)); } catch {}
  try {
    if (WRITES.has(name)) await beforeWrite(ctx);
    const result = await item.handler(ctx, args);
    recordCodeResult(ctx, name, args, result);
    if (result && typeof result === "object" && "error" in result) {
      return { ok: false, error: String(result.error) };
    }
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
var ALL_TOOLS = [
  ...webTools,
  ...crawlTools,
  ...browserTools,
  ...fileTools,
  ...codeTools,
  ...memoryTools,
  ...knowledgeTools,
  ...dataTools,
  ...scheduleTools,
  ...autonomousTools,
  ...tgTools,
  ...agentTools,
  ...skillTools,
  ...workspaceTools,
  ...planTools,
  ...verifyTools,
  ...JinxSec.googleTools,
  ...JinxSec.dmTools
];
var BY_NAME = new Map(ALL_TOOLS.map((t) => [t.meta.name, t]));
var SUBAGENT_FORBIDDEN = /* @__PURE__ */ new Set([
  "send_message",
  "send_photo",
  "send_file",
  "image_gen",
  // user-facing delivery = parent's job
  "send_widget",
  // v8.5: widget delivery = parent's job
  "answer_widget",
  "edit_widget_data",
  // widget taps wake the PARENT agent only
  "ask_user",
  // the parent is the conversation
  "set_reminder",
  "create_job",
  // side effects outlive the task
  "delegate",
  // depth 1 — no nested spawning
  "plan",
  "update_plan",
  // the parent owns the visible plan
  "verify_answer",
  // orchestration-level reflection
  "dm_send",
  // v3: DM consent belongs to the parent conversation
  "watch_create",
  "watch_toggle",
  "watch_delete",
  "mission_create",
  "mission_stop",
  "set_quiet_hours",
  "digest_flush",
  // v2.5: skill registry mutation & workspace rollback belong to the parent/owner
  "install_skill",
  "install_skill_from_github",
  "update_github_skill",
  "uninstall_skill",
  "project_rollback",
  // v2.6: archive mutations belong to parent; sub-agents can freely kb_search/kb_read/kb_list
  "kb_ingest",
  "kb_delete"
]);
var PARALLEL_SAFE_TOOLS = /* @__PURE__ */ new Set([
  "web_search",
  "open_url",
  "read_urls",
  "crawl_site",
  "search_images",
  "run_js",
  "recall",
  "get_user_info",
  "query_data",
  "list_tasks",
  "watch_list",
  "mission_list",
  "get_chat_info",
  "search_skills",
  "load_skill",
  "read_skill_resource",
  "read_files",
  "list_files",
  "search_code",
  "project_symbols",
  "check_syntax",
  "project_diff",
  "kb_search",
  "kb_read",
  "kb_list"
]);
// ── Jinx v2: MCP bridge (Model Context Protocol client) ──────────────
// Loads <root>/mcp-bridge.cjs if present; registers every tool from the
// owner-configured MCP servers as mcp_<server>_<tool>. Failure is
// non-fatal: the agent keeps its built-in toolset untouched.
try { require("../mcp-bridge.cjs").install({ ALL_TOOLS, BY_NAME, sec: { requestApproval: (c, n, a) => JinxSec.requestApproval(c, n, a) } }); } catch (e) { console.warn("[jinx-harness] MCP bridge skipped:", (e && e.message) || e); }

export {
  PARALLEL_SAFE_TOOLS,
  SUBAGENT_FORBIDDEN,
  enabledToolSpecs,
  executeTool
};

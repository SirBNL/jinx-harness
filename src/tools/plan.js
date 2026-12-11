// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/plan.js

import { editMessageWidgetData, sendWidget } from "../lib/tg.js";
import { getWidgetTemplate, planState } from "../lib/widget-templates.js";

function normalizePlan(raw) {
  if (!Array.isArray(raw)) return null;
  const steps = [];
  for (const s of raw.slice(0, MAX_STEPS)) {
    if (!s || typeof s !== "object") continue;
    const title = String(s.title || "").trim().slice(0, 160);
    if (!title) continue;
    const detail = String(s.detail || "").trim().slice(0, 500) || void 0;
    steps.push({ title, ...detail ? { detail } : {}, status: "pending" });
  }
  return steps.length >= 2 ? steps : null;
}
function renderPlan(plan) {
  const done = plan.filter((s) => s.status === "done").length;
  const skipped = plan.filter((s) => s.status === "skipped").length;
  const active = plan.find((s) => s.status === "active");
  const lines = plan.map((s, i) => {
    const mark = s.status === "done" ? "\u2713" : s.status === "active" ? "\u2192" : s.status === "skipped" ? "\u2013" : " ";
    const note = s.note ? `  ( ${s.note.slice(0, 200)} )` : "";
    const detail = s.detail ? ` \u2014 ${s.detail}` : "";
    return `${i + 1}. [${mark}] ${s.title}${detail}${note}`;
  });
  const head = `\u{1F4CB} PLAN \u2014 ${done}/${plan.length} done${skipped ? `, ${skipped} skipped` : ""}${active ? ` \xB7 NOW: ${active.title}` : ""}`;
  return head + "\n" + lines.join("\n");
}
function statusLine(plan) {
  const done = plan.filter((s) => s.status === "done").length;
  const active = plan.find((s) => s.status === "active") || plan.find((s) => s.status === "pending");
  return `\u{1F4CB} ${done}/${plan.length}${active ? " \u2014 " + active.title : ""}`;
}
async function syncPlanWidget(ctx, plan, title) {
  const ref = ctx.state.planWidget;
  if (!ref) return;
  try {
    ref.rev++;
    await editMessageWidgetData(ctx.env, {
      chat_id: ref.chat_id,
      message_id: ref.message_id,
      chat_data: planState(title, plan.map((s) => ({ title: s.title, status: STATUS_NUM[s.status] })), ref.rev)
    });
  } catch {
  }
}
async function sendPlanWidget(ctx, plan, title) {
  const tpl = getWidgetTemplate("plan");
  if (!tpl) return { error: "plan template unavailable" };
  const built = tpl.build({
    title,
    steps: plan.map((s) => ({ title: s.title, status: s.status }))
  });
  try {
    const msg = await sendWidget(ctx.env, ctx.chat.id, built.html, {
      chat_data: built.chat_data,
      height: built.height
    });
    if (!msg?.message_id) return { error: "no message id returned" };
    const ref = { chat_id: ctx.chat.id, message_id: msg.message_id, rev: 1 };
    ctx.state.planWidget = ref;
    return { ref };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
var MAX_STEPS = 12;
var STATUS_NUM = { pending: 0, active: 1, done: 2, skipped: 3 };
var planTools = [
  {
    meta: {
      name: "plan",
      group: "agents",
      emoji: "\u{1F4CB}",
      spec: {
        type: "function",
        function: {
          name: "plan",
          description: 'Create the task PLAN \u2014 a short checklist (3-8 steps) you commit to before starting any non-trivial task (research, building something, multi-part requests). The user sees LIVE progress: a widget card in the chat with a progress bar, ticking \u2713 per completed step and the active step spinning while you work (plus a checklist line in the status). Call this ONCE before starting work; then use update_plan as you complete each step \u2014 the widget updates instantly. Steps must be concrete, verifiable outcomes (not "think about X" but "collect 5 sources", "write + run the code", "verify tests green").',
          parameters: {
            type: "object",
            properties: {
              title: { type: "string", description: "Short plan title shown on the widget card (\u226480 chars, user language)" },
              steps: {
                type: "array",
                description: 'Ordered checklist, e.g. [{title:"Collect sources", detail:"5 recent sources with dates"},{title:"Write the report"}]',
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string", description: "Short step title (\u226480 chars)" },
                    detail: { type: "string", description: 'Optional: what "done" means for this step' }
                  },
                  required: ["title"]
                }
              },
              widget: { type: "boolean", description: "Send the live plan-tracking widget card (default true; falls back to the text status line when the chat cannot show widgets)" }
            },
            required: ["steps"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const plan = normalizePlan(args.steps);
      if (!plan) return { error: `steps[] with at least 2 titled steps required (max ${MAX_STEPS}).` };
      const title = String(args.title || (ctx.lang?.startsWith("fa") ? "\u0628\u0631\u0646\u0627\u0645\u0647\u0654 \u06A9\u0627\u0631" : "Task plan")).slice(0, 80);
      const prev = Array.isArray(ctx.state.plan) ? ctx.state.plan : [];
      const same = prev.length === plan.length && prev.every((p, i) => p.title === plan[i].title);
      if (same) {
        plan.forEach((s, i) => {
          s.status = prev[i].status;
          s.note = prev[i].note;
        });
      } else {
        plan[0].status = "active";
      }
      ctx.state.plan = plan;
      ctx.state.planTitle = title;
      ctx.onStatus?.(statusLine(plan));
      let widgetNote = "";
      const wantWidget = args.widget !== false;
      const existing = ctx.state.planWidget;
      if (wantWidget && ctx.chat.type === "private" && ctx.source !== "guest") {
        if (existing && same) {
          await syncPlanWidget(ctx, plan, title);
          widgetNote = "Live plan widget already in the chat \u2014 state refreshed.";
        } else {
          const r = await sendPlanWidget(ctx, plan, title);
          widgetNote = "ref" in r ? "LIVE plan widget sent \u2014 every update_plan now ticks it in real time." : ` (live widget unavailable here: ${r.error.slice(0, 120)} \u2014 progress shows in the status line instead)`;
        }
      }
      return {
        plan_created: true,
        steps: plan.length,
        checklist: renderPlan(plan),
        note: "Plan is live and the user watches progress" + (widgetNote.startsWith("LIVE") || widgetNote.startsWith("Live") ? " on the widget card." : ".") + ' Work step 1 now; call update_plan({step:1, status:"done"}) as you complete each step and mark the next active.'
      };
    }
  },
  {
    meta: {
      name: "update_plan",
      group: "agents",
      emoji: "\u{1F4CB}",
      spec: {
        type: "function",
        function: {
          name: "update_plan",
          description: 'Mark plan steps done/active/skipped (call right after finishing each step \u2014 the live widget ticks \u2713 instantly and the status line follows). Batch updates allowed: {updates:[{step:1,status:"done"},{step:2,status:"active"}]}. Add a short "note" for what was found/decided at that step.',
          parameters: {
            type: "object",
            properties: {
              step: { type: "integer", description: "Step number (1-based) \u2014 single update form" },
              status: { type: "string", enum: ["pending", "active", "done", "skipped"], description: "New status (single update form)" },
              note: { type: "string", description: 'Optional short outcome note, e.g. "found 6 sources, 2 with 2025 data"' },
              updates: {
                type: "array",
                description: 'Batch form: [{step:1, status:"done", note:"\u2026"}, {step:2, status:"active"}]',
                items: {
                  type: "object",
                  properties: {
                    step: { type: "integer" },
                    status: { type: "string", enum: ["pending", "active", "done", "skipped"] },
                    note: { type: "string" }
                  },
                  required: ["step", "status"]
                }
              }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const plan = Array.isArray(ctx.state.plan) ? ctx.state.plan : [];
      if (!plan.length) return { error: "No plan exists yet \u2014 call plan({steps:[\u2026]}) first." };
      const batch = Array.isArray(args.updates) && args.updates.length ? args.updates : args.step != null && args.status ? [{ step: args.step, status: args.status, note: args.note }] : [];
      if (!batch.length) return { error: "Pass {step, status} or {updates:[{step,status}]}" };
      const applied = [];
      for (const u of batch.slice(0, MAX_STEPS)) {
        const idx = Math.floor(Number(u?.step)) - 1;
        const status = String(u?.status || "");
        if (!(idx >= 0 && idx < plan.length)) {
          applied.push(`step ${u?.step}: no such step (1-${plan.length})`);
          continue;
        }
        if (!["pending", "active", "done", "skipped"].includes(status)) {
          applied.push(`step ${idx + 1}: bad status "${status}"`);
          continue;
        }
        plan[idx].status = status;
        if (u?.note) plan[idx].note = String(u.note).slice(0, 200);
        applied.push(`step ${idx + 1} \u2192 ${status}`);
      }
      if (!plan.some((s) => s.status === "active")) {
        const next = plan.find((s) => s.status === "pending");
        if (next) next.status = "active";
      }
      ctx.state.plan = plan;
      ctx.onStatus?.(statusLine(plan));
      await syncPlanWidget(ctx, plan, String(ctx.state.planTitle || "Task plan"));
      const done = plan.filter((s) => s.status === "done").length;
      const allDone = plan.every((s) => s.status === "done" || s.status === "skipped");
      return {
        updated: applied,
        checklist: renderPlan(plan),
        ...allDone ? { note: `All ${plan.length} steps complete \u2014 the widget just turned green. Deliver the final answer now (verify every requirement first).` } : { note: `${done}/${plan.length} done \u2014 continue with the active step.` }
      };
    }
  }
];

export {
  planTools
};

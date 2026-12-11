// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/code.js

import { truncate } from "../lib/util.js";
import { QuickJsError, QuickJsLoadError, execQuickJs } from "./quickjs.js";
import { SandboxError, runSandbox } from "./sandbox.js";

function safeJson(v) {
  try {
    return JSON.stringify(v, (_k, val) => typeof val === "bigint" ? Number(val) : val, 2) ?? "undefined";
  } catch {
    return String(v);
  }
}
var codeTools = [
  {
    meta: {
      name: "run_js",
      group: "run_js",
      emoji: "\u26A1",
      spec: {
        type: "function",
        function: {
          name: "run_js",
          description: "Run real JavaScript inside a WebAssembly sandbox (QuickJS). Full modern JS: classes, Date, RegExp, Map/Set, generators, JSON, Math, destructuring, template literals. Synchronous only \u2014 no top-level await, no timers, no network, no host APIs. End with `return value` for the result; print(...) logs progress (console.log also works). Fresh isolate per call with CPU and memory caps.",
          parameters: {
            type: "object",
            properties: {
              code: { type: "string", description: "JavaScript source. End with `return value`." }
            },
            required: ["code"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const cfg = await (await import("../lib/settings.js")).getConfig(ctx.env);
      const code = String(args.code ?? "");
      if (!code) return { error: "empty code" };
      if (code.length > cfg.limits.run_js_chars) {
        return { error: `Code too long (${code.length} > ${cfg.limits.run_js_chars} chars)` };
      }
      try {
        const out = await execQuickJs(code, { maxOps: 1e5, memLimitBytes: 64 * 1024 * 1024 });
        return {
          engine: out.engine,
          result: truncate(safeJson(out.result), 8e3) || "undefined",
          ...out.logs.length ? { logs: out.logs.slice(0, 40) } : {}
        };
      } catch (e) {
        if (e instanceof QuickJsLoadError) {
          try {
            const out = runSandbox(code, 4e5, 64);
            return {
              engine: "jinx-vm (fallback)",
              result: truncate(safeJson(out.result), 8e3) || "undefined",
              ...out.logs.length ? { logs: out.logs.slice(0, 40) } : {},
              note: "QuickJS/WASM unavailable in this runtime \u2014 used the fallback interpreter (reduced syntax support)."
            };
          } catch (e2) {
            const msg2 = e2 instanceof SandboxError ? e2.message : `internal sandbox error: ${e2 instanceof Error ? e2.message : String(e2)}`;
            return { error: msg2 };
          }
        }
        const msg = e instanceof QuickJsError ? e.message : `internal sandbox error: ${e instanceof Error ? e.message : String(e)}`;
        return { error: msg };
      }
    }
  }
];

export {
  codeTools
};

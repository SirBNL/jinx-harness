// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/quickjs.js

import quickjs_default from "./quickjs.wasm";
import { newQuickJSWASMModuleFromVariant, newVariant, src_default } from "../vendor/quickjs-emscripten.js";

let wasmLoader;
function setQuickJsLoader(loader) {
  wasmLoader = loader;
}
function setQuickJsModuleForTests(m) {
  testModuleOverride = m;
}
async function loadModule() {
  if (!modulePromise) {
    modulePromise = (async () => {
      try {
        return await newQuickJSWASMModuleFromVariant(cloudflareVariant);
      } catch {
        return await newQuickJSWASMModuleFromVariant(src_default);
      }
    })();
    modulePromise.catch(() => {
      modulePromise = null;
    });
  }
  return modulePromise;
}
function fmtErr(v) {
  if (v instanceof Error) {
    if (/interrupt/i.test(v.message)) return "execution budget exceeded (op limit reached)";
    return v.message;
  }
  if (v && typeof v === "object") {
    const anyV = v;
    if (typeof anyV.message === "string" && anyV.message) return anyV.message;
    if (typeof anyV.name === "string") {
      const n = anyV.name;
      if (/interrupt/i.test(n)) return "execution budget exceeded (op limit reached)";
      return `${n}`;
    }
    try {
      return JSON.stringify(v) ?? String(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}
async function execQuickJs(code, opts = {}) {
  let mod;
  try {
    mod = await loadModule();
  } catch (e) {
    throw new QuickJsLoadError(e);
  }
  const maxOps = opts.maxOps ?? 1e5;
  const maxLogs = opts.maxLogs ?? 60;
  const runtime = mod.newRuntime();
  try {
    runtime.setMemoryLimit(opts.memLimitBytes ?? 64 * 1024 * 1024);
    runtime.setMaxStackSize(512 * 1024);
    let ops = 0;
    runtime.setInterruptHandler(() => ++ops > maxOps);
    const ctx = runtime.newContext();
    try {
      const PROLOGUE = "globalThis.__logs = [];globalThis.print = (...a) => { globalThis.__logs.push(a.map(x => typeof x === 'string' ? x : (JSON.stringify(x) ?? String(x))).join(' ')); };globalThis.console = { log: (...a) => print(...a), info: (...a) => print(...a), warn: (...a) => print('\u26A0', ...a), error: (...a) => print('\u2716', ...a) };undefined";
      const boot = ctx.evalCode(PROLOGUE, "<bootstrap>");
      if (boot.error) {
        const dumped = ctx.dump(boot.error);
        boot.error.dispose();
        throw new QuickJsError(fmtErr(dumped));
      }
      ctx.dump(boot.value);
      boot.value.dispose();
      const wrapped = `(function () {
"use strict";
${code}
})()`;
      const r = ctx.evalCode(wrapped, "<sandbox>");
      if (r.error) {
        const dumped = ctx.dump(r.error);
        r.error.dispose();
        throw new QuickJsError(fmtErr(dumped));
      }
      const value = ctx.dump(r.value);
      r.value.dispose();
      let logs = [];
      const lr = ctx.evalCode("globalThis.__logs", "<logs>");
      if (!lr.error) {
        const logsVal = ctx.dump(lr.value);
        lr.value.dispose();
        if (Array.isArray(logsVal)) logs = logsVal.map((l) => String(l)).slice(0, maxLogs);
      }
      return { engine: "quickjs-wasm", result: value, logs };
    } finally {
      ctx.dispose();
    }
  } finally {
    runtime.dispose();
  }
}
var cloudflareVariant = newVariant(src_default, {
  // Hand the natively-imported WebAssembly.Module straight to Emscripten;
  // fetching wasm from URLs does not work inside Cloudflare Workers.
  // (In Node unit tests, tests/quickjs.test.mjs injects a compiled module via
  // setQuickJsModuleForTests() — bundlers turn the .wasm import into a path.)
  wasmModule: () => Promise.resolve(testModuleOverride ?? wasmLoader?.() ?? quickjs_default)
});
var testModuleOverride = null;
var modulePromise = null;
var QuickJsError = class extends Error {
};
var QuickJsLoadError = class extends Error {
  constructor(cause) {
    super(`QuickJS/WASM unavailable: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
};

export {
  QuickJsError,
  QuickJsLoadError,
  execQuickJs,
  setQuickJsLoader,
  setQuickJsModuleForTests
};

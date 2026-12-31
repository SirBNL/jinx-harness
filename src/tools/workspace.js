// Jinx Harness v2.5.0 — IDE-Grade Coding Workspace Tools
// Persistent SQLite workspace + surgical edits + line-numbered slices + static syntax/graph/cycle analyzer
// + codebase symbol indexer + git-like snapshots/diff/rollback + upgraded QuickJS test runner (describe/it/deepEqual/node:path).

import { __JINX_V9__ } from "../core/cortex-v9.js";
import { sendDocument } from "../lib/tg.js";
import { truncate } from "../lib/util.js";
import { makeZip } from "../lib/zip.js";
import { QuickJsLoadError, execQuickJs } from "./quickjs.js";

let _wsV25SchemaDb = null;

async function ensureWorkspaceV25Schema(env) {
  if (!env?.DB || _wsV25SchemaDb === env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS ws_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES ws_projects(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT '',
        files_json TEXT NOT NULL,
        file_count INTEGER NOT NULL DEFAULT 0,
        total_size INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`
    ).run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ws_snapshots_project ON ws_snapshots(project_id, id DESC)").run();
    _wsV25SchemaDb = env.DB;
  } catch {
  }
}

function normPath(p) {
  let s = String(p || "").trim().replace(/\\/g, "/");
  if (s.startsWith("/")) s = s.slice(1);
  const parts = [];
  for (const seg of s.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === ".." || seg === "__proto__") return "";
    if (seg.length > 120) return "";
    parts.push(seg.replace(/[^\p{L}\p{M}\p{N}_.@+()\-\[\] $]/gu, "_"));
  }
  return parts.join("/");
}

async function projectRow(env, id) {
  return env.DB.prepare("SELECT * FROM ws_projects WHERE id = ?").bind(id).first();
}

async function activeProject(ctx) {
  if (ctx.studio) {
    if (ctx.studio.kind !== "coder" || ctx.user?.id !== ctx.studio.owner_id || ctx.chat.id !== ctx.user.id) return null;
    return ctx.env.DB.prepare("SELECT id,name FROM ws_projects WHERE chat_id=? AND id=?")
      .bind(ctx.chat.id, ctx.studio.project_id).first();
  }
  const fromState = Number(ctx.state?.projectId);
  if (Number.isFinite(fromState) && fromState > 0) {
    const row2 = await projectRow(ctx.env, fromState);
    if (row2 && row2.chat_id === ctx.chat.id) return { id: row2.id, name: row2.name };
  }
  const row = await ctx.env.DB.prepare("SELECT id, name FROM ws_projects WHERE chat_id = ? ORDER BY updated_at DESC LIMIT 1").bind(ctx.chat.id).first();
  return row ? { id: row.id, name: row.name } : null;
}

async function touchProject(env, id) {
  await env.DB.prepare("UPDATE ws_projects SET updated_at = ? WHERE id = ?").bind(Date.now() / 1e3 | 0, id).run();
}

async function projectStats(env, id) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM ws_files WHERE project_id = ?").bind(id).first();
  return { files: r?.files ?? 0, bytes: r?.bytes ?? 0 };
}

async function allProjectFiles(env, id) {
  const r = await env.DB.prepare("SELECT path, content, size FROM ws_files WHERE project_id = ? ORDER BY path").bind(id).all();
  return r.results || [];
}

function resolveRelativeModule(fromPath, req, fileSet) {
  if (!req.startsWith(".")) return null;
  const idx = fromPath.lastIndexOf("/");
  const base = idx < 0 ? "" : fromPath.slice(0, idx);
  const raw = (base ? base + "/" : "") + req;
  const stack = [];
  for (const seg of raw.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!stack.length) return null;
      stack.pop();
      continue;
    }
    stack.push(seg);
  }
  const joined = stack.join("/");
  for (const cand of [joined, joined + ".js", joined + "/index.js", joined + ".json"]) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}

/**
 * Pure static analyzer: validates JS/JSON syntax, relative require() edges, circular deps,
 * orphan modules, unfinished placeholders, and dangerous primitives.
 */
function analyzeProjectStatic(fileMap, targetPaths = null) {
  const allPaths = Object.keys(fileMap).sort();
  const fileSet = new Set(allPaths);
  const scope = targetPaths && targetPaths.length
    ? targetPaths.filter((p) => fileSet.has(p))
    : allPaths;

  const syntaxErrors = [];
  const brokenImports = [];
  const warnings = [];
  const graph = new Map();
  const importedBy = new Map();
  for (const p of allPaths) {
    graph.set(p, []);
    importedBy.set(p, []);
  }

  const requireRe = /\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
  const builtinAllowed = new Set(["node:test", "node:test/runner", "test", "assert", "node:assert", "assert/strict", "node:assert/strict", "path", "node:path", "url", "node:url"]);
  const stubRe = /(?:\/\/\s*(?:TODO|FIXME|XXX|HACK)\b|\.\.\.\s*(?:rest of|remaining|more)\s+(?:file|code|implementation))/i;
  const secretRe = /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})\b/;

  for (const p of allPaths) {
    const content = String(fileMap[p] || "");
    const inScope = scope.includes(p);

    if (p.endsWith(".json")) {
      if (inScope) {
        try {
          JSON.parse(content);
        } catch (e) {
          syntaxErrors.push({ file: p, error: e instanceof Error ? e.message : String(e) });
        }
      }
      continue;
    }

    if (p.endsWith(".js") || p.endsWith(".cjs")) {
      // Syntax check using Function constructor (parses without executing)
      if (inScope) {
        try {
          // eslint-disable-next-line no-new-func
          new Function("module", "exports", "require", "__filename", "__dirname", content);
        } catch (e) {
          syntaxErrors.push({ file: p, error: e instanceof Error ? e.message : String(e) });
        }
      }

      // Parse require() dependencies across the whole project for accurate cycle & orphan detection
      const deps = [];
      let m;
      requireRe.lastIndex = 0;
      while ((m = requireRe.exec(content))) {
        const req = m[2];
        if (req.startsWith(".")) {
          const resolved = resolveRelativeModule(p, req, fileSet);
          if (!resolved) {
            if (inScope) brokenImports.push({ file: p, require: req, error: `Module "${req}" not found` });
          } else {
            deps.push(resolved);
            importedBy.get(resolved).push(p);
          }
        } else if (!builtinAllowed.has(req)) {
          if (inScope) {
            brokenImports.push({
              file: p,
              require: req,
              error: `External/unsupported require("${req}") — QuickJS workspace supports dependency-free JS + node:test/assert/path/url shims`
            });
          }
        }
      }
      graph.set(p, [...new Set(deps)]);

      if (inScope) {
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (stubRe.test(line)) {
            warnings.push({ file: p, line: i + 1, code: "stub_or_todo", detail: line.trim().slice(0, 120) });
          }
          if (secretRe.test(line)) {
            warnings.push({ file: p, line: i + 1, code: "hardcoded_secret", detail: "Possible hardcoded API token detected" });
          }
          if (/\beval\s*\(/.test(line)) {
            warnings.push({ file: p, line: i + 1, code: "unsafe_eval", detail: "Avoid eval() — use safe parsing or explicit dispatch" });
          }
        }
      }
    }
  }

  // Detect circular dependencies (DFS)
  const cycles = [];
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  const dfs = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) || []) {
      const st = state.get(next) || 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        if (idx >= 0) cycles.push([...stack.slice(idx), next].join(" → "));
      } else if (st === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const p of allPaths) {
    if ((state.get(p) || 0) === 0) dfs(p);
  }

  const orphans = allPaths.filter((p) =>
    p.endsWith(".js") &&
    !p.endsWith(".test.js") &&
    !/(?:^|\/)(?:index|main|cli|app|server)\.js$/i.test(p) &&
    (importedBy.get(p) || []).length === 0
  );

  return {
    ok: syntaxErrors.length === 0 && brokenImports.length === 0 && cycles.length === 0,
    files_checked: scope.length,
    syntax_errors: syntaxErrors,
    broken_imports: brokenImports,
    circular_dependencies: [...new Set(cycles)],
    orphan_modules: orphans,
    warnings: warnings.slice(0, 30)
  };
}

/**
 * Extract exported APIs, functions, classes, and top-level constants per file without an external AST dependency.
 */
function extractProjectSymbols(fileMap, filter = "") {
  const f = String(filter || "").toLowerCase();
  const out = [];
  for (const p of Object.keys(fileMap).sort()) {
    if (!p.endsWith(".js") && !p.endsWith(".cjs") && !p.endsWith(".mjs")) continue;
    if (f && !p.toLowerCase().includes(f)) continue;
    const lines = String(fileMap[p] || "").split("\n");
    const symbols = [];
    const exportsList = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;

      const fnM = /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(line);
      if (fnM) {
        symbols.push({ kind: "function", name: fnM[1], params: fnM[2].trim().slice(0, 80), line: ln });
        continue;
      }

      const clsM = /^\s*class\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (clsM) {
        symbols.push({ kind: "class", name: clsM[1], line: ln });
        continue;
      }

      const arrowM = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/.exec(line);
      if (arrowM) {
        symbols.push({ kind: "fn", name: arrowM[1], params: arrowM[2].trim().slice(0, 80), line: ln });
        continue;
      }

      const expPropM = /^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/.exec(line);
      if (expPropM) {
        exportsList.push(expPropM[1]);
      }

      const modExpObj = /^\s*module\.exports\s*=\s*\{([^}]+)\}/.exec(line);
      if (modExpObj) {
        for (const token of modExpObj[1].split(",")) {
          const name = token.split(":")[0].trim();
          if (/^[A-Za-z_$][\w$]*$/.test(name)) exportsList.push(name);
        }
      }
    }

    // Handle multi-line `module.exports = {\n  foo,\n  bar\n};`
    const full = String(fileMap[p] || "");
    const multiExp = /module\.exports\s*=\s*\{([\s\S]{1,1200}?)\}/m.exec(full);
    if (multiExp) {
      for (const part of multiExp[1].split(",")) {
        const name = part.replace(/\/\/.*$/gm, "").split(":")[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(name)) exportsList.push(name);
      }
    }

    out.push({
      file: p,
      lines: lines.length,
      exports: [...new Set(exportsList)],
      symbols: symbols.slice(0, 40)
    });
  }
  return out;
}

/**
 * Compute a concise unified diff between two snapshots (baseMap -> currMap).
 */
function computeUnifiedDiff(baseMap, currMap, maxDiffChars = 14000) {
  const allPaths = [...new Set([...Object.keys(baseMap), ...Object.keys(currMap)])].sort();
  const added = [];
  const deleted = [];
  const modified = [];
  const hunks = [];

  for (const p of allPaths) {
    const inBase = Object.prototype.hasOwnProperty.call(baseMap, p);
    const inCurr = Object.prototype.hasOwnProperty.call(currMap, p);
    if (!inBase && inCurr) {
      added.push(p);
      const lines = String(currMap[p] || "").split("\n");
      hunks.push(`--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${lines.length} @@\n` + lines.slice(0, 40).map((l) => "+" + l).join("\n") + (lines.length > 40 ? `\n... (+${lines.length - 40} more lines)` : ""));
      continue;
    }
    if (inBase && !inCurr) {
      deleted.push(p);
      hunks.push(`--- a/${p}\n+++ /dev/null\n@@ deleted (${String(baseMap[p] || "").split("\n").length} lines) @@`);
      continue;
    }
    if (baseMap[p] === currMap[p]) continue;

    modified.push(p);
    const a = String(baseMap[p] || "").split("\n");
    const b = String(currMap[p] || "").split("\n");
    // Fast prefix/suffix trim + LCS-bounded hunk builder
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length - 1;
    let endB = b.length - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) {
      endA--;
      endB--;
    }
    const ctxBefore = Math.max(0, start - 2);
    const ctxAfterA = Math.min(a.length - 1, endA + 2);
    const ctxAfterB = Math.min(b.length - 1, endB + 2);
    const outLines = [
      `--- a/${p}`,
      `+++ b/${p}`,
      `@@ -${ctxBefore + 1},${ctxAfterA - ctxBefore + 1} +${ctxBefore + 1},${ctxAfterB - ctxBefore + 1} @@`
    ];
    for (let i = ctxBefore; i < start; i++) outLines.push(" " + a[i]);
    for (let i = start; i <= endA; i++) outLines.push("-" + a[i]);
    for (let i = start; i <= endB; i++) outLines.push("+" + b[i]);
    for (let i = endB + 1; i <= ctxAfterB; i++) outLines.push(" " + b[i]);
    hunks.push(outLines.slice(0, 80).join("\n") + (outLines.length > 80 ? `\n... (${outLines.length - 80} more diff lines)` : ""));
  }

  return {
    changed: added.length + deleted.length + modified.length > 0,
    added,
    modified,
    deleted,
    diff: truncate(hunks.join("\n\n"), maxDiffChars)
  };
}

function formatWithLineNumbers(text, startLine = 1, endLine = 0) {
  const lines = String(text || "").split("\n");
  const total = lines.length;
  const from = Math.max(1, Number(startLine) || 1);
  const to = endLine > 0 ? Math.min(total, Number(endLine)) : total;
  const slice = lines.slice(from - 1, to);
  const width = String(to).length;
  const numbered = slice.map((l, idx) => `${String(from + idx).padStart(width, " ")}| ${l}`).join("\n");
  return { total_lines: total, range: `${from}-${to}`, content: numbered };
}

async function runInProject(files, entry, opts = {}) {
  const code = CJS_LOADER + `globalThis.__jinx.files = ${JSON.stringify(files)};return globalThis.__run(${JSON.stringify(entry)});`;
  try {
    const out = await execQuickJs(code, {
      maxOps: opts.maxOps ?? 6e5,
      memLimitBytes: 128 * 1024 * 1024,
      maxLogs: opts.maxLogs ?? 80
    });
    return { result: out.result, logs: out.logs };
  } catch (e) {
    if (e instanceof QuickJsLoadError) {
      return { error: "QuickJS/WASM unavailable in this runtime — project execution is disabled here (it works on Workers and the portable Node runtime)." };
    }
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function buildTestHarness(testFile) {
  return `
var __file = ${JSON.stringify(testFile)};
var queue = [];
var suiteStack = [];
var beforeEachStack = [];
var afterEachStack = [];
var __assertions = 0;

function __deepEq(a, b, seen) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return a.source === b.source && a.flags === b.flags;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  seen = seen || new Map();
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (!__deepEq(a[i], b[i], seen)) return false;
    return true;
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (var v of a) if (!b.has(v)) return false;
    return true;
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (var entry of a.entries()) {
      if (!b.has(entry[0]) || !__deepEq(entry[1], b.get(entry[0]), seen)) return false;
    }
    return true;
  }
  var ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (var j = 0; j < ka.length; j++) {
    var k = ka[j];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!__deepEq(a[k], b[k], seen)) return false;
  }
  return true;
}

function __fmt(v) {
  try { return JSON.stringify(v); } catch { return String(v); }
}

var assert = {
  equal: function (actual, expected, msg) {
    __assertions++;
    if (!__deepEq(actual, expected)) throw new Error((msg || 'equal') + ' → expected ' + __fmt(expected) + ' but got ' + __fmt(actual));
  },
  deepEqual: function (actual, expected, msg) {
    __assertions++;
    if (!__deepEq(actual, expected)) throw new Error((msg || 'deepEqual') + ' → expected ' + __fmt(expected) + ' but got ' + __fmt(actual));
  },
  notEqual: function (actual, expected, msg) {
    __assertions++;
    if (__deepEq(actual, expected)) throw new Error((msg || 'notEqual') + ' → both are ' + __fmt(actual));
  },
  ok: function (value, msg) {
    __assertions++;
    if (!value) throw new Error(msg || 'expected truthy, got ' + __fmt(value));
  },
  match: function (str, re, msg) {
    __assertions++;
    var r = re instanceof RegExp ? re : new RegExp(String(re));
    if (!r.test(String(str))) throw new Error((msg || 'match') + ' → ' + __fmt(str) + ' did not match ' + String(r));
  },
  doesNotMatch: function (str, re, msg) {
    __assertions++;
    var r = re instanceof RegExp ? re : new RegExp(String(re));
    if (r.test(String(str))) throw new Error((msg || 'doesNotMatch') + ' → ' + __fmt(str) + ' unexpectedly matched ' + String(r));
  },
  includes: function (haystack, needle, msg) {
    __assertions++;
    var ok = typeof haystack === 'string' ? haystack.indexOf(String(needle)) >= 0 : Array.isArray(haystack) ? haystack.indexOf(needle) >= 0 : false;
    if (!ok) throw new Error((msg || 'includes') + ' → ' + __fmt(haystack) + ' does not include ' + __fmt(needle));
  },
  closeTo: function (actual, expected, delta, msg) {
    __assertions++;
    var eps = delta == null ? 1e-6 : delta;
    if (typeof actual !== 'number' || Math.abs(actual - expected) > eps) {
      throw new Error((msg || 'closeTo') + ' → expected ' + expected + ' ± ' + eps + ', got ' + actual);
    }
  },
  fail: function (msg) { __assertions++; throw new Error(msg || 'fail'); },
  pass: function (msg) { __assertions++; if (msg) globalThis.print('✔ ' + msg); },
  throws: function (fn, pattern) {
    __assertions++;
    if (typeof fn !== 'function') throw new Error('throws(fn) — pass a function');
    try { fn(); } catch (err) {
      var m = String((err && err.message) || err);
      if (pattern !== undefined && pattern !== null) {
        var re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'));
        if (!re.test(m)) throw new Error('threw, but message does not match: ' + m);
      }
      return;
    }
    throw new Error('expected an exception, none was thrown');
  },
  doesNotThrow: function (fn, msg) {
    __assertions++;
    if (typeof fn !== 'function') throw new Error('doesNotThrow(fn) — pass a function');
    try { fn(); } catch (err) { throw new Error((msg || 'doesNotThrow') + ' — but it threw: ' + String((err && err.message) || err)); }
  }
};
assert.strictEqual = assert.equal;
assert.deepStrictEqual = assert.deepEqual;
assert.notStrictEqual = assert.notEqual;
assert.strict = assert;

function __register(name, fn) {
  if (typeof fn !== 'function') throw new Error('test("' + name + '", fn) — second argument must be a function');
  var fullName = suiteStack.length ? suiteStack.join(' › ') + ' › ' + String(name) : String(name);
  queue.push({
    name: fullName,
    fn: fn,
    befores: beforeEachStack.flat(),
    afters: afterEachStack.flat()
  });
}
function __describe(name, fn) {
  suiteStack.push(String(name));
  beforeEachStack.push([]);
  afterEachStack.push([]);
  try { fn(); } finally {
    suiteStack.pop();
    beforeEachStack.pop();
    afterEachStack.pop();
  }
}
function __beforeEach(fn) {
  if (!beforeEachStack.length) beforeEachStack.push([]);
  beforeEachStack[beforeEachStack.length - 1].push(fn);
}
function __afterEach(fn) {
  if (!afterEachStack.length) afterEachStack.push([]);
  afterEachStack[afterEachStack.length - 1].push(fn);
}

globalThis.test = __register;
globalThis.it = __register;
globalThis.describe = __describe;
globalThis.beforeEach = __beforeEach;
globalThis.afterEach = __afterEach;
__register.test = __register;
__register.it = __register;
__register.describe = __describe;
__register.beforeEach = __beforeEach;
__register.afterEach = __afterEach;
__register.default = __register;
globalThis.__jinxTestApi = __register;
globalThis.__jinxAssertApi = assert;

var loadError = null;
try {
  globalThis.__require('__harness__', __file);
} catch (e) {
  loadError = String((e && e.stack) || (e && e.message) || e);
}

var results = [];
if (loadError !== null) {
  results.push({ name: 'LOAD ERROR (' + __file + ')', ok: false, message: loadError.slice(0, 600), ms: 0 });
} else {
  for (var i = 0; i < queue.length; i++) {
    var item = queue[i];
    var t0 = Date.now();
    try {
      for (var b = 0; b < item.befores.length; b++) item.befores[b]();
      var r = item.fn(assert);
      if (r && typeof r.then === 'function') {
        results.push({ name: item.name, ok: false, message: 'async test functions are not supported in QuickJS sandbox — write synchronous tests', ms: Date.now() - t0 });
      } else {
        for (var a = item.afters.length - 1; a >= 0; a--) item.afters[a]();
        results.push({ name: item.name, ok: true, ms: Date.now() - t0 });
      }
    } catch (err) {
      try { for (var a2 = item.afters.length - 1; a2 >= 0; a2--) item.afters[a2](); } catch {}
      results.push({ name: item.name, ok: false, message: String((err && err.message) || err), ms: Date.now() - t0 });
    }
  }
}

delete globalThis.__jinxTestApi;
delete globalThis.__jinxAssertApi;
delete globalThis.test;
delete globalThis.it;
delete globalThis.describe;
delete globalThis.beforeEach;
delete globalThis.afterEach;
module.exports = { tests: results, assertions: __assertions };
`;
}

var MAX_FILES_PER_CALL = 40;
var MAX_FILE_CHARS = 22e4;
var MAX_FILES_PER_PROJECT = 500;
var MAX_PROJECT_BYTES = 4e6;
var MAX_RUN_SOURCES = 18e5;
var MAX_READ_FILES = 12;
var MAX_SEARCH_HITS = 80;

var CJS_LOADER = `
globalThis.__jinx = { files: {}, cache: {}, running: {} };
if (typeof globalThis.process === 'undefined') {
  globalThis.process = {
    argv: ['node', 'index.js'],
    platform: 'jinx-quickjs',
    version: 'v22.0.0',
    env: {},
    stdout: { write: function (s) { globalThis.print(s); return true; } },
    exit: function (code) {
      if (code) throw new Error('process.exit(' + code + ') — nonzero exit code');
      globalThis.print('process.exit(0)');
    }
  };
}
(function () {
  function dirname(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
  function has(k) { return Object.prototype.hasOwnProperty.call(globalThis.__jinx.files, k); }
  function normalizePosix(p) {
    const abs = p.startsWith('/');
    const stack = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (stack.length && stack[stack.length - 1] !== '..') stack.pop(); else if (!abs) stack.push('..'); continue; }
      stack.push(seg);
    }
    return (abs ? '/' : '') + stack.join('/') || (abs ? '/' : '.');
  }
  const PATH_SHIM = {
    sep: '/',
    posix: null,
    normalize: normalizePosix,
    join: function () { return normalizePosix(Array.prototype.slice.call(arguments).filter(Boolean).join('/')); },
    resolve: function () {
      let out = '';
      for (let i = arguments.length - 1; i >= 0; i--) {
        const s = String(arguments[i] || '');
        if (!s) continue;
        out = out ? s + '/' + out : s;
        if (s.startsWith('/')) break;
      }
      return normalizePosix('/' + out);
    },
    dirname: function (p) { const s = String(p || ''); const i = s.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : s.slice(0, i); },
    basename: function (p, ext) {
      const s = String(p || '').replace(/\\/+$/, '');
      const b = s.slice(s.lastIndexOf('/') + 1);
      return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
    },
    extname: function (p) {
      const b = PATH_SHIM.basename(p);
      const i = b.lastIndexOf('.');
      return i <= 0 ? '' : b.slice(i);
    },
    isAbsolute: function (p) { return String(p || '').startsWith('/'); }
  };
  PATH_SHIM.posix = PATH_SHIM;

  function resolve(from, req) {
    if (has(req)) return req;
    if (req.charAt(0) !== '.') return null;
    const base = dirname(from);
    const raw = (base ? base + '/' : '') + req;
    const stack = [];
    for (const seg of raw.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (!stack.length) return null; stack.pop(); continue; }
      stack.push(seg);
    }
    const joined = stack.join('/');
    const cands = [joined, joined + '.js', joined + '/index.js', joined + '.json'];
    for (const c of cands) if (has(c)) return c;
    return null;
  }
  function loadModule(path) {
    const cache = globalThis.__jinx.cache;
    if (Object.prototype.hasOwnProperty.call(cache, path)) return cache[path];
    if (globalThis.__jinx.running[path]) throw new Error('Circular dependency at ' + path + ' — restructure so dependencies point one way.');
    globalThis.__jinx.running[path] = true;
    try {
      if (path.slice(-5) === '.json') {
        cache[path] = JSON.parse(globalThis.__jinx.files[path]);
        return cache[path];
      }
      const mod = { exports: {} };
      const src = globalThis.__jinx.files[path];
      const fn = new Function('module', 'exports', 'require', '__filename', '__dirname', src);
      const localRequire = function (req) { return globalThis.__require(path, req); };
      fn(mod, mod.exports, localRequire, path, dirname(path));
      cache[path] = mod.exports;
      return cache[path];
    } finally {
      delete globalThis.__jinx.running[path];
    }
  }
  function SimpleURLSearchParams(init) {
    this._pairs = [];
    if (typeof init === 'string') {
      const raw = init.charAt(0) === '?' ? init.slice(1) : init;
      if (raw) {
        for (const part of raw.split('&')) {
          if (!part) continue;
          const eq = part.indexOf('=');
          const k = decodeURIComponent((eq < 0 ? part : part.slice(0, eq)).split('+').join(' '));
          const v = decodeURIComponent((eq < 0 ? '' : part.slice(eq + 1)).split('+').join(' '));
          this._pairs.push([k, v]);
        }
      }
    } else if (init && typeof init === 'object') {
      for (const k of Object.keys(init)) this._pairs.push([k, String(init[k])]);
    }
  }
  SimpleURLSearchParams.prototype.get = function (k) {
    for (let i = 0; i < this._pairs.length; i++) if (this._pairs[i][0] === k) return this._pairs[i][1];
    return null;
  };
  SimpleURLSearchParams.prototype.has = function (k) { return this.get(k) !== null; };
  SimpleURLSearchParams.prototype.append = function (k, v) { this._pairs.push([String(k), String(v)]); };
  SimpleURLSearchParams.prototype.set = function (k, v) {
    let found = false;
    const next = [];
    for (let i = 0; i < this._pairs.length; i++) {
      if (this._pairs[i][0] === k) {
        if (!found) { next.push([String(k), String(v)]); found = true; }
      } else next.push(this._pairs[i]);
    }
    if (!found) next.push([String(k), String(v)]);
    this._pairs = next;
  };
  SimpleURLSearchParams.prototype.toString = function () {
    return this._pairs.map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); }).join('&');
  };
  function SimpleURL(input, base) {
    let str = String(input || '').trim();
    if (base && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(str)) {
      const b = new SimpleURL(base);
      if (str.startsWith('/')) str = b.origin + str;
      else str = b.origin + normalizePosix(dirname(b.pathname || '/') + '/' + str);
    }
    const m = /^([a-zA-Z][a-zA-Z0-9+.-]*:)\\/\\/([^/?#]*)([^?#]*)(\\?[^#]*)?(#.*)?$/.exec(str);
    if (!m) throw new TypeError('Invalid URL: ' + str);
    this.protocol = m[1].toLowerCase();
    const authority = m[2];
    const atIdx = authority.lastIndexOf('@');
    const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
    const colon = hostPort.lastIndexOf(':');
    this.host = hostPort;
    this.hostname = (colon >= 0 ? hostPort.slice(0, colon) : hostPort).toLowerCase();
    this.port = colon >= 0 ? hostPort.slice(colon + 1) : '';
    this.origin = this.protocol + '//' + this.host;
    this.pathname = m[3] || '/';
    this.search = m[4] || '';
    this.hash = m[5] || '';
    this.searchParams = new SimpleURLSearchParams(this.search);
    this.href = this.origin + this.pathname + this.search + this.hash;
  }
  SimpleURL.prototype.toString = function () { return this.href; };
  if (typeof globalThis.URL === 'undefined') globalThis.URL = SimpleURL;
  if (typeof globalThis.URLSearchParams === 'undefined') globalThis.URLSearchParams = SimpleURLSearchParams;
  const URL_SHIM = { URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams };

  globalThis.__require = function (from, req) {
    const path = resolve(from, req);
    if (path === null) {
      if (req === 'node:test' || req === 'node:test/runner' || req === 'test') {
        if (globalThis.__jinxTestApi) return globalThis.__jinxTestApi;
      }
      if (req === 'assert' || req === 'node:assert' || req === 'assert/strict' || req === 'node:assert/strict') {
        if (globalThis.__jinxAssertApi) return globalThis.__jinxAssertApi;
      }
      if (req === 'path' || req === 'node:path') return PATH_SHIM;
      if (req === 'url' || req === 'node:url') return URL_SHIM;
      if (req.charAt(0) !== '.') {
        throw new Error("Cannot require '" + req + "' — dependency-free code only (no npm). Put shared code in local files and require('./…') it.");
      }
      throw new Error("Cannot find module '" + req + "' (required from " + from + ")");
    }
    return loadModule(path);
  };
  globalThis.__run = function (path) {
    if (!has(path)) throw new Error('Entry file not found: ' + path);
    return loadModule(path);
  };
})();
`;

var workspaceTools = [
  {
    meta: {
      name: "project_create",
      group: "workspace",
      emoji: "\u{1F5C2}",
      spec: {
        type: "function",
        function: {
          name: "project_create",
          description: "Create (or reopen) a persistent multi-file project for this chat — your IDE software workspace. Files and snapshots survive between messages and runs. Use for ANY coding task bigger than a snippet.",
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", description: 'Short slug, e.g. "todo-cli", "shop-api" (a-z, 0-9, dashes)' },
              description: { type: "string", description: "One line: what the project is" }
            },
            required: ["name"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") return { error: "Guest chats have no workspace — open a private chat with the bot." };
      const name = String(args.name || "").toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
      if (!name) return { error: 'Pick a project name (slug: letters, digits, dashes), e.g. "todo-cli".' };
      const now2 = Date.now() / 1e3 | 0;
      const existing = await ctx.env.DB.prepare("SELECT id, name FROM ws_projects WHERE chat_id = ? AND name = ?").bind(ctx.chat.id, name).first();
      let id;
      if (existing) {
        id = existing.id;
        if (args.description) {
          await ctx.env.DB.prepare("UPDATE ws_projects SET description = ?, updated_at = ? WHERE id = ?").bind(String(args.description).slice(0, 300), now2, id).run();
        } else {
          await touchProject(ctx.env, id);
        }
      } else {
        const r = await ctx.env.DB.prepare("INSERT INTO ws_projects (chat_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(ctx.chat.id, name, String(args.description || "").slice(0, 300), now2, now2).run();
        id = Number(r.meta?.last_row_id ?? 0);
      }
      ctx.state.projectId = id;
      const stats = await projectStats(ctx.env, id);
      return {
        project: name,
        project_id: id,
        ...(existing ? { reopened: true } : { created: true }),
        files: stats.files,
        total_kb: Math.round(stats.bytes / 102.4) / 10,
        note: "Workspace ready. Engineering loop: write_files → check_syntax → run_project / run_tests → project_snapshot → edit_files → project_diff → export_project."
      };
    }
  },
  {
    meta: {
      name: "write_files",
      group: "workspace",
      emoji: "\u{1F4DD}",
      spec: {
        type: "function",
        function: {
          name: "write_files",
          description: "Write NEW files into the active project. IMPORTANT: keep each write_files call compact (1–2 files, <=250 lines / ~8 KB total per call) so tool JSON NEVER hits output token limits — for multi-file websites/apps make sequential write_files calls (e.g. index.html, then styles.css, then app.js). For modifying EXISTING files, use edit_files. JavaScript files use CommonJS (require/module.exports). Complete production code, zero placeholders.",
          parameters: {
            type: "object",
            properties: {
              files: {
                type: "array",
                description: "Array of {path, content}",
                items: {
                  type: "object",
                  properties: {
                    path: { type: "string", description: 'Relative path, e.g. "src/core.js", "tests/core.test.js"' },
                    content: { type: "string", description: "Full file content" }
                  },
                  required: ["path", "content"]
                }
              }
            },
            required: ["files"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") return { error: "Guest chats have no workspace." };
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet — call project_create first." };
      const raw = Array.isArray(args.files) ? args.files : [];
      if (!raw.length) return { error: "Pass files: [{path, content}, …]" };
      if (raw.length > MAX_FILES_PER_CALL) {
        return { error: `Too many files in one call (${raw.length} > ${MAX_FILES_PER_CALL}). Split into several write_files calls.` };
      }
      const cleaned = [];
      for (const f of raw) {
        const path3 = normPath(f?.path);
        const content = String(f?.content ?? "");
        if (!path3) return { error: `Bad path: ${JSON.stringify(f?.path)} — relative paths only, no ".."` };
        if (content.length > MAX_FILE_CHARS) return { error: `File ${path3} too large (${content.length} > ${MAX_FILE_CHARS} chars) — split it.` };
        cleaned.push({ path: path3, content });
      }
      const current = await allProjectFiles(ctx.env, proj.id);
      if (current.length + cleaned.filter((c) => !current.some((x) => x.path === c.path)).length > MAX_FILES_PER_PROJECT) {
        return { error: `Project file cap (${MAX_FILES_PER_PROJECT}) would be exceeded — delete_files first or open a focused project.` };
      }
      const incoming = new Map(cleaned.map((c) => [c.path, Buffer.byteLength(c.content)]));
      if (incoming.size !== cleaned.length) return { error: "Duplicate project paths. Write each file once per call." };
      const keptBytes = current.reduce((a, x) => a + (incoming.has(x.path) ? 0 : x.size), 0);
      const incomingBytes = [...incoming.values()].reduce((a, b) => a + b, 0);
      if (keptBytes + incomingBytes > MAX_PROJECT_BYTES) {
        return { error: `Project size cap (~${Math.round(MAX_PROJECT_BYTES / 1e3)}KB) would be exceeded — slim it down or split the project.` };
      }
      const now2 = Date.now() / 1e3 | 0;
      const stmts = cleaned.map(
        (f) => ctx.env.DB.prepare(
          `INSERT INTO ws_files (project_id, path, content, size, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content, size = excluded.size, updated_at = excluded.updated_at`
        ).bind(proj.id, f.path, f.content, incoming.get(f.path), now2)
      );
      await ctx.env.DB.batch(stmts);
      await touchProject(ctx.env, proj.id);
      const stats = await projectStats(ctx.env, proj.id);
      return {
        project: proj.name,
        written: cleaned.map((f) => f.path),
        files_total: stats.files,
        total_kb: Math.round(stats.bytes / 102.4) / 10
      };
    }
  },
  {
    meta: {
      name: "read_files",
      group: "workspace",
      emoji: "\u{1F4D6}",
      spec: {
        type: "function",
        function: {
          name: "read_files",
          description: "Read files from the active project with exact line numbers (batch up to 12 per call). Supports optional start_line/end_line slicing for surgical reading of large files before edit_files.",
          parameters: {
            type: "object",
            properties: {
              paths: { type: "array", items: { type: "string" }, description: 'Relative paths, e.g. ["src/core.js","src/app.js"]' },
              start_line: { type: "number", description: "Optional 1-indexed start line (applies to each requested file)" },
              end_line: { type: "number", description: "Optional 1-indexed end line" },
              line_numbers: { type: "boolean", description: "Prefix lines with line numbers (default true)" }
            },
            required: ["paths"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const paths = (Array.isArray(args.paths) ? args.paths : [args.paths]).map(normPath).filter(Boolean).slice(0, MAX_READ_FILES);
      if (!paths.length) return { error: 'Pass paths: ["src/app.js", …]' };
      const selected = paths.map(() => "?").join(",");
      const rows2 = (await ctx.env.DB.prepare(
        `SELECT path,content FROM ws_files WHERE project_id=? AND path IN (${selected})`
      ).bind(proj.id, ...paths).all()).results;
      const byPath = new Map(rows2.map((r) => [r.path, r.content]));
      const withNumbers = args.line_numbers !== false;
      const startLine = Number(args.start_line) || 1;
      const endLine = Number(args.end_line) || 0;
      const out = {};
      const meta = {};
      for (const p of paths) {
        if (!byPath.has(p)) {
          out[p] = null;
          continue;
        }
        const raw = byPath.get(p);
        if (withNumbers) {
          const fmt = formatWithLineNumbers(raw, startLine, endLine);
          out[p] = truncate(fmt.content, 24000);
          meta[p] = { total_lines: fmt.total_lines, range: fmt.range };
        } else {
          const lines = raw.split("\n");
          const sliced = endLine > 0 ? lines.slice(Math.max(0, startLine - 1), endLine).join("\n") : startLine > 1 ? lines.slice(startLine - 1).join("\n") : raw;
          out[p] = truncate(sliced, 24000);
          meta[p] = { total_lines: lines.length };
        }
      }
      return { project: proj.name, meta, files: out };
    }
  },
  {
    meta: {
      name: "list_files",
      group: "workspace",
      emoji: "\u{1F5C2}",
      spec: {
        type: "function",
        function: {
          name: "list_files",
          description: "List the active project's files as a tree with sizes and line counts. Optionally filter by substring.",
          parameters: {
            type: "object",
            properties: {
              filter: { type: "string", description: 'Optional substring filter, e.g. "test"' }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet — project_create first." };
      const filter = args.filter ? String(args.filter).toLowerCase() : "";
      const rows2 = (await allProjectFiles(ctx.env, proj.id)).filter((r) => !filter || r.path.toLowerCase().includes(filter));
      if (!rows2.length) return { project: proj.name, files: 0, note: "Empty project — write_files to add files." };
      const tree = Object.create(null);
      for (const row of rows2) {
        const i = row.path.lastIndexOf("/");
        const dir = i < 0 ? "." : row.path.slice(0, i);
        const lineCount = row.content ? row.content.split("\n").length : 0;
        (tree[dir] ||= []).push(`${i < 0 ? row.path : row.path.slice(i + 1)} (${lineCount}L, ${row.size}b)`);
      }
      const stats = await projectStats(ctx.env, proj.id);
      return {
        project: proj.name,
        files: rows2.length,
        total_kb: Math.round(stats.bytes / 102.4) / 10,
        tree: Object.entries(tree).map(([dir, fs2]) => `${dir}/\n  ${fs2.join("\n  ")}`).join("\n")
      };
    }
  },
  {
    meta: {
      name: "project_symbols",
      group: "workspace",
      emoji: "\u{1F9ED}",
      spec: {
        type: "function",
        function: {
          name: "project_symbols",
          description: "Index all JavaScript modules in the active project and return their exports, classes, functions, parameters, and exact line numbers in ONE cheap call. Use this before navigating or refactoring a multi-file codebase.",
          parameters: {
            type: "object",
            properties: {
              filter: { type: "string", description: 'Optional path filter, e.g. "src/"' }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const rows2 = await allProjectFiles(ctx.env, proj.id);
      const map = Object.create(null);
      for (const r of rows2) map[r.path] = r.content;
      const modules = extractProjectSymbols(map, args.filter || "");
      return {
        project: proj.name,
        modules_indexed: modules.length,
        modules
      };
    }
  },
  {
    meta: {
      name: "check_syntax",
      group: "workspace",
      emoji: "\u{1F52C}",
      spec: {
        type: "function",
        function: {
          name: "check_syntax",
          description: "Run static analysis across the active project BEFORE executing: validates JS/JSON syntax, checks every relative require() target exists, detects circular dependencies, flags orphan modules, unfinished TODO/placeholder stubs, eval(), and hardcoded secrets.",
          parameters: {
            type: "object",
            properties: {
              paths: { type: "array", items: { type: "string" }, description: "Optional subset of file paths to check (default: entire project)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const rows2 = await allProjectFiles(ctx.env, proj.id);
      if (!rows2.length) return { project: proj.name, error: "Project is empty." };
      const map = Object.create(null);
      for (const r of rows2) map[r.path] = r.content;
      const target = Array.isArray(args.paths) ? args.paths.map(normPath).filter(Boolean) : null;
      const analysis = analyzeProjectStatic(map, target);
      return {
        project: proj.name,
        ...analysis,
        verdict: analysis.ok ? "STATIC CHECK CLEAN ✅" : "STATIC ISSUES FOUND ❌"
      };
    }
  },
  {
    meta: {
      name: "search_code",
      group: "workspace",
      emoji: "\u{1F50E}",
      spec: {
        type: "function",
        function: {
          name: "search_code",
          description: "Grep across ALL files of the active project (substring or regex) with context lines — locate callers, definitions, and references instantly.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Substring or regex to find" },
              regex: { type: "boolean", description: "Treat query as a regex (default false)" },
              context: { type: "number", description: "Context lines around hits (default 1, max 3)" }
            },
            required: ["query"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const query = String(args.query || "");
      if (!query) return { error: "Pass a query." };
      let re;
      try {
        re = args.regex ? new RegExp(query, "gm") : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gm");
      } catch {
        return { error: "Invalid regex." };
      }
      const context = Math.min(3, Math.max(0, Number(args.context) || 1));
      const hits = [];
      for (const row of await allProjectFiles(ctx.env, proj.id)) {
        const lines = row.content.split("\n");
        for (let i = 0; i < lines.length && hits.length < MAX_SEARCH_HITS; i++) {
          re.lastIndex = 0;
          if (!re.test(lines[i])) continue;
          const from = Math.max(0, i - context);
          const to = Math.min(lines.length - 1, i + context);
          hits.push({
            file: row.path,
            line: i + 1,
            snippet: lines.slice(from, to + 1).map((l, j) => `${from + j === i ? ">" : " "} ${from + j + 1}| ${l}`).join("\n")
          });
        }
      }
      return {
        project: proj.name,
        query,
        hits: hits.length,
        ...(hits.length ? { matches: hits } : { note: "No matches." }),
        ...(hits.length >= MAX_SEARCH_HITS ? { truncated: true } : {})
      };
    }
  },
  {
    meta: {
      name: "project_snapshot",
      group: "workspace",
      emoji: "\u{1F4F8}",
      spec: {
        type: "function",
        function: {
          name: "project_snapshot",
          description: "Save an immutable Git-like snapshot of the active project before risky refactors or after a green test milestone. Use with project_diff and project_rollback.",
          parameters: {
            type: "object",
            properties: {
              label: { type: "string", description: 'Short checkpoint label, e.g. "v1-green", "pre-refactor"' }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      await ensureWorkspaceV25Schema(ctx.env);
      const rows2 = await allProjectFiles(ctx.env, proj.id);
      const map = Object.create(null);
      let totalSize = 0;
      for (const r of rows2) {
        map[r.path] = r.content;
        totalSize += r.size;
      }
      const label = String(args.label || `snap-${Date.now()}`).trim().slice(0, 80);
      const ts = Date.now() / 1e3 | 0;
      const ins = await ctx.env.DB.prepare(
        "INSERT INTO ws_snapshots (project_id, label, files_json, file_count, total_size, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(proj.id, label, JSON.stringify(map), rows2.length, totalSize, ts).run();
      // Keep last 20 snapshots per project to bound SQLite storage
      await ctx.env.DB.prepare(
        "DELETE FROM ws_snapshots WHERE project_id = ? AND id NOT IN (SELECT id FROM ws_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 20)"
      ).bind(proj.id, proj.id).run().catch(() => {});
      return {
        project: proj.name,
        snapshot_id: Number(ins.meta?.last_row_id ?? 0),
        label,
        files: rows2.length,
        total_kb: Math.round(totalSize / 102.4) / 10
      };
    }
  },
  {
    meta: {
      name: "project_diff",
      group: "workspace",
      emoji: "\u{1F500}",
      spec: {
        type: "function",
        function: {
          name: "project_diff",
          description: "Show a real unified diff comparing the current workspace files against the latest (or a specific) snapshot. Use this to self-review every change before declaring a task or refactor complete.",
          parameters: {
            type: "object",
            properties: {
              snapshot_id: { type: "number", description: "Optional snapshot id (default: latest snapshot)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      await ensureWorkspaceV25Schema(ctx.env);
      const snap = args.snapshot_id
        ? await ctx.env.DB.prepare("SELECT * FROM ws_snapshots WHERE project_id = ? AND id = ?").bind(proj.id, Number(args.snapshot_id)).first()
        : await ctx.env.DB.prepare("SELECT * FROM ws_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 1").bind(proj.id).first();
      if (!snap) return { error: "No snapshots yet — call project_snapshot first before editing." };
      let baseMap = {};
      try { baseMap = JSON.parse(snap.files_json || "{}"); } catch {}
      const currRows = await allProjectFiles(ctx.env, proj.id);
      const currMap = Object.create(null);
      for (const r of currRows) currMap[r.path] = r.content;
      const diffRes = computeUnifiedDiff(baseMap, currMap);
      return {
        project: proj.name,
        against_snapshot: { id: snap.id, label: snap.label },
        ...diffRes
      };
    }
  },
  {
    meta: {
      name: "project_rollback",
      group: "workspace",
      emoji: "\u23EA",
      spec: {
        type: "function",
        function: {
          name: "project_rollback",
          description: "Atomically restore all workspace files to a previously saved snapshot (if a refactor broke tests or went down the wrong path).",
          parameters: {
            type: "object",
            properties: {
              snapshot_id: { type: "number", description: "Snapshot id to restore (default: latest snapshot)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      await ensureWorkspaceV25Schema(ctx.env);
      const snap = args.snapshot_id
        ? await ctx.env.DB.prepare("SELECT * FROM ws_snapshots WHERE project_id = ? AND id = ?").bind(proj.id, Number(args.snapshot_id)).first()
        : await ctx.env.DB.prepare("SELECT * FROM ws_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 1").bind(proj.id).first();
      if (!snap) return { error: "Snapshot not found." };
      let filesObj = {};
      try { filesObj = JSON.parse(snap.files_json || "{}"); } catch { return { error: "Corrupted snapshot JSON." }; }
      const ts = Date.now() / 1e3 | 0;
      const entries = Object.entries(filesObj);
      const stmts = [
        ctx.env.DB.prepare("DELETE FROM ws_files WHERE project_id = ?").bind(proj.id),
        ...entries.map(([p, content]) =>
          ctx.env.DB.prepare("INSERT INTO ws_files (project_id, path, content, size, updated_at) VALUES (?, ?, ?, ?, ?)")
            .bind(proj.id, p, String(content), Buffer.byteLength(String(content)), ts)
        )
      ];
      await ctx.env.DB.batch(stmts);
      await touchProject(ctx.env, proj.id);
      return {
        project: proj.name,
        restored_snapshot: { id: snap.id, label: snap.label },
        files_restored: entries.length
      };
    }
  },
  {
    meta: {
      name: "delete_files",
      group: "workspace",
      emoji: "\u{1F9F9}",
      spec: {
        type: "function",
        function: {
          name: "delete_files",
          description: "Delete files from the active project (batch).",
          parameters: {
            type: "object",
            properties: {
              paths: { type: "array", items: { type: "string" }, description: "Paths to delete" }
            },
            required: ["paths"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const paths = (Array.isArray(args.paths) ? args.paths : [args.paths]).map(normPath).filter(Boolean).slice(0, MAX_FILES_PER_CALL);
      if (!paths.length) return { error: 'Pass paths: ["old.js", …]' };
      await ctx.env.DB.batch(paths.map((p) => ctx.env.DB.prepare("DELETE FROM ws_files WHERE project_id = ? AND path = ?").bind(proj.id, p)));
      await touchProject(ctx.env, proj.id);
      return { project: proj.name, deleted: paths };
    }
  },
  {
    meta: {
      name: "move_file",
      group: "workspace",
      emoji: "\u{1F4E6}",
      spec: {
        type: "function",
        function: {
          name: "move_file",
          description: "Rename/move a file inside the active project.",
          parameters: {
            type: "object",
            properties: {
              from: { type: "string" },
              to: { type: "string" }
            },
            required: ["from", "to"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const from = normPath(args.from);
      const to = normPath(args.to);
      if (!from || !to) return { error: "Bad paths." };
      const row = await ctx.env.DB.prepare("SELECT content FROM ws_files WHERE project_id = ? AND path = ?").bind(proj.id, from).first();
      if (!row) return { error: `No file "${from}".` };
      const now2 = Date.now() / 1e3 | 0;
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("DELETE FROM ws_files WHERE project_id = ? AND path = ?").bind(proj.id, from),
        ctx.env.DB.prepare("INSERT OR REPLACE INTO ws_files (project_id, path, content, size, updated_at) VALUES (?, ?, ?, ?, ?)").bind(proj.id, to, row.content, row.content.length, now2)
      ]);
      await touchProject(ctx.env, proj.id);
      return { moved: `${from} → ${to}` };
    }
  },
  {
    meta: {
      name: "run_project",
      group: "workspace",
      emoji: "\u25B6\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "run_project",
          description: 'RUN the active project inside the QuickJS sandbox with a real CommonJS module loader (plus node:path / node:url shims): require("./x") resolves across project files, cycles are detected. Returns module.exports + console logs. Always run after every milestone.',
          parameters: {
            type: "object",
            properties: {
              entry: { type: "string", description: 'Entry file path, e.g. "src/index.js"' }
            },
            required: ["entry"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const entry = normPath(args.entry);
      if (!entry) return { error: 'Pass the entry path, e.g. run_project({entry:"src/index.js"}).' };
      const rows2 = await allProjectFiles(ctx.env, proj.id);
      const files = Object.create(null);
      let total = 0;
      for (const row of rows2) {
        files[row.path] = row.content;
        total += row.content.length;
      }
      if (!(entry in files)) return { error: `Entry "${entry}" not found. list_files shows what exists.` };
      if (total > MAX_RUN_SOURCES) return { error: `Project sources (~${Math.round(total / 1e3)}KB) exceed the single-run cap (~${Math.round(MAX_RUN_SOURCES / 1e3)}KB) — split it.` };
      const out = await runInProject(files, entry);
      if ("error" in out) return { project: proj.name, entry, error: out.error };
      const emptyish = (v) => v === void 0 || v === null || Array.isArray(v) && v.length === 0 || typeof v === "object" && Object.keys(v).length === 0;
      return {
        project: proj.name,
        entry,
        result: truncate(JSON.stringify(out.result, (_k, v) => typeof v === "bigint" ? Number(v) : v, 2) ?? String(out.result), 8e3) || "undefined",
        ...(emptyish(out.result) ? { note: "entry exported nothing on module.exports — the program output is in logs" } : {}),
        ...(out.logs.length ? { logs: out.logs.slice(0, 60) } : {})
      };
    }
  },
  {
    meta: {
      name: "run_tests",
      group: "workspace",
      emoji: "\u{1F9EA}",
      spec: {
        type: "function",
        function: {
          name: "run_tests",
          description: 'Run the project test suite: every *.test.js executes in a fresh sandbox with test()/describe()/it()/beforeEach()/afterEach() + structural deepEqual/equal/ok/throws/match/includes/closeTo assertions (and require("node:test")/require("assert")). Returns per-file pass/fail, timing, assertion counts, and failure details. Zero collected tests is an error, never green.',
          parameters: {
            type: "object",
            properties: {
              pattern: { type: "string", description: 'Optional substring filter, e.g. "core" → only matching test files' }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const pattern = args.pattern ? String(args.pattern).toLowerCase() : "";
      const rows2 = await allProjectFiles(ctx.env, proj.id);
      const files = Object.create(null);
      for (const row of rows2) files[row.path] = row.content;
      if (rows2.reduce((sum,row) => sum + row.content.length,0) > MAX_RUN_SOURCES)
        return { error: "Project exceeds the QuickJS source limit. Split it before running tests." };
      // Only a trusted scheduler context can advance through a suite.
      const offset = ctx.testBatch?.offset ?? 0;
      const limit = ctx.testBatch?.limit ?? 25;
      const testFiles = Object.keys(files).filter((p) => p.endsWith(".test.js") && (!pattern || p.toLowerCase().includes(pattern))).slice(offset, offset + limit);
      if (!testFiles.length) {
        return {
          project: proj.name,
          error: `No test files${pattern ? ` matching "${pattern}"` : ""}. Convention: tests/*.test.js using test("…", t => {…}) or describe/it — see the test-engineering skill.`
        };
      }
      const report = [];
      let totalPassed = 0;
      let totalFailed = 0;
      let totalAssertions = 0;
      for (const tf of testFiles) {
        const out = await runInProject({ ...files, __harness__: buildTestHarness(tf) }, "__harness__", { maxOps: 3e5, maxLogs: 40 });
        if ("error" in out) {
          report.push({ file: tf, passed: 0, failed: 1, failures: [out.error.slice(0, 500)] });
          totalFailed += 1;
          continue;
        }
        const res = out.result || {};
        const failures = [];
        let passed = 0;
        let failed = 0;
        for (const t of res.tests || []) {
          if (t.ok) passed++;
          else {
            failed++;
            failures.push(`${t.name}${t.message ? ` — ${t.message}` : ""}`);
          }
        }
        totalPassed += passed;
        totalFailed += failed;
        totalAssertions += Number(res.assertions || 0);
        report.push({
          file: tf,
          passed,
          failed,
          assertions: Number(res.assertions || 0),
          tests: (res.tests || []).length,
          ...(passed + failed === 0 ? { note: "no test() calls collected from this file — check the test convention" } : {}),
          ...(failures.length ? { failures: failures.slice(0, 10) } : {})
        });
      }
      const executed = totalPassed + totalFailed;
      const verdict = executed === 0 ? "NO TESTS EXECUTED ⚠️" : totalFailed === 0 ? "ALL GREEN ✅" : "FAILURES ❌";
      return {
        project: proj.name,
        verdict,
        summary: `${totalPassed} passed, ${totalFailed} failed, ${totalAssertions} assertions (${testFiles.length} file${testFiles.length > 1 ? "s" : ""})`,
        results: report,
        ...(executed === 0
          ? { error: 'Zero tests were collected. Test files must call test("name", fn) or describe/it at the top level in CommonJS.' }
          : totalFailed === 0
            ? {}
            : { next: "Read the exact failure, inspect the file via read_files, make one surgical edit_files fix, and re-run run_tests." })
      };
    }
  },
  {
    meta: {
      name: "export_project",
      group: "workspace",
      emoji: "\u{1F5DC}",
      spec: {
        type: "function",
        function: {
          name: "export_project",
          description: "Export the active project as a real .zip archive delivered to the user in chat (full folder structure preserved).",
          parameters: {
            type: "object",
            properties: {
              include_tests: { type: "boolean", description: "Include *.test.js files (default true)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") return { error: "Guest chats cannot receive files." };
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No project yet." };
      const includeTests = args.include_tests !== false;
      const rows2 = (await allProjectFiles(ctx.env, proj.id)).filter((r) => includeTests || !r.path.endsWith(".test.js"));
      if (!rows2.length) return { error: "Project is empty — nothing to export." };
      const enc = new TextEncoder();
      const zip = makeZip(rows2.map((row) => ({ path: row.path, data: enc.encode(row.content) })));
      const name = `${proj.name}.zip`;
      ctx.files.set(name, { name, data: zip, mime: "application/zip" });
      try {
        await sendDocument(ctx.env, ctx.chat.id, { name, data: zip, mime: "application/zip" }, `<b>${proj.name}</b> — ${rows2.length} فایل`);
        return { exported: name, files: rows2.length, size_kb: Math.round(zip.length / 102.4) / 10, sent: true };
      } catch (e) {
        return {
          exported: name,
          files: rows2.length,
          size_kb: Math.round(zip.length / 102.4) / 10,
          error: `DELIVERY FAILED — Telegram did NOT accept the zip, the user has NOT received it: ${e instanceof Error ? e.message : String(e)}. Do NOT tell the user it was sent. Re-issue export_project to retry.`
        };
      }
    }
  }
];

try {
  workspaceTools.push({
    meta: {
      name: "edit_files",
      group: "workspace",
      emoji: "\u270F\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "edit_files",
          description: "Surgical edits to EXISTING project files (IDE-style): each edit's old_string must match EXACTLY ONCE in the file (include 2-3 surrounding lines to disambiguate) and is replaced by new_string. NEVER rewrite a whole file via write_files to change a few lines. Applied all-or-nothing per call. After editing, run check_syntax / run_tests immediately.",
          parameters: {
            type: "object",
            properties: {
              edits: {
                type: "array",
                description: "1-10 edits, applied in order (all-or-nothing per call)",
                items: {
                  type: "object",
                  properties: {
                    path: { type: "string", description: "Project file path, e.g. src/util.js" },
                    old_string: { type: "string", description: "Exact existing text to replace — copy from read_files output (without line-number prefixes) including exact indentation" },
                    new_string: { type: "string", description: "Replacement text (empty string = deletion)" },
                    replace_all: { type: "boolean", description: "Replace every occurrence (default false: requires exactly 1 match)" }
                  },
                  required: ["path", "old_string", "new_string"]
                }
              }
            },
            required: ["edits"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const proj = await activeProject(ctx);
      if (!proj) return { error: "No active project — create one with project_create first." };
      const edits = Array.isArray(args.edits) ? args.edits : [];
      if (edits.length > 10) return { error: "Split the request into batches of up to 10 edits." };
      if (!edits.length) return { error: 'Pass edits: [{path, old_string, new_string}]' };
      const byPath = new Map();
      for (const e of edits) {
        const p = normPath(e == null ? "" : e.path);
        if (!p) return { error: "an edit is missing its path" };
        if (!byPath.has(p)) byPath.set(p, null);
      }
      for (const p of byPath.keys()) {
        const row = await ctx.env.DB.prepare("SELECT content FROM ws_files WHERE project_id = ? AND path = ?").bind(proj.id, p).first();
        if (!row) return { error: `File "${p}" not found — list_files shows what exists.` };
        if ((row.content || "").length > 200 * 1024) return { error: `File "${p}" is too large for surgical edits (200KB cap) — split it.` };
        byPath.set(p, row.content || "");
      }
      const results = [];
      for (const e of edits) {
        const p = normPath(e.path);
        const r = __JINX_V9__.applyEdits(byPath.get(p), e);
        if (r.error) results.push({ path: p, error: r.error });
        else {
          byPath.set(p, r.content);
          results.push({ path: p, ...r.info });
        }
      }
      const failed = results.filter((r) => r.error);
      if (!failed.length) {
        const updated = [...byPath.values()];
        if (updated.some(text => text.length > MAX_FILE_CHARS)) return { error: "Edited file exceeds the file limit." };
        const total = (await allProjectFiles(ctx.env,proj.id)).reduce((n,r) =>
          n + (byPath.has(r.path) ? Buffer.byteLength(byPath.get(r.path)) : r.size),0);
        if (total > MAX_PROJECT_BYTES) return { error: "Edits exceed the project size limit." };
        const now2 = Date.now() / 1e3 | 0;
        await ctx.env.DB.batch([...byPath.entries()].map(([p, c]) => ctx.env.DB.prepare(
          "INSERT INTO ws_files (project_id, path, content, size, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content, size = excluded.size, updated_at = excluded.updated_at"
        ).bind(proj.id, p, c, Buffer.byteLength(c), now2)));
        await touchProject(ctx.env, proj.id);
      }
      return {
        project: proj.name,
        applied: failed.length ? 0 : results.length,
        failed: failed.length,
        results,
        note: failed.length
          ? "Nothing was written (all-or-nothing). Fix the reported edits and retry — copy old_string EXACTLY from read_files (without the line-number gutter)."
          : "Edits applied. Run check_syntax and run_tests / run_project to verify."
      };
    }
  });
} catch (e) {
  try { console.error("[v9] edit_files registration failed", e); } catch {}
}

export {
  analyzeProjectStatic,
  computeUnifiedDiff,
  ensureWorkspaceV25Schema,
  extractProjectSymbols,
  formatWithLineNumbers,
  workspaceTools,
  normPath, MAX_FILES_PER_PROJECT, MAX_PROJECT_BYTES, MAX_FILE_CHARS
};

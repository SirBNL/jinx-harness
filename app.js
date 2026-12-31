#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Jinx Harness — startup file
//
//  Works in three environments, no build step, no npm install required:
//   • cPanel "Setup Node.js App" (Passenger) — pick this file as startup
//   • Shared hosting without Passenger — booted by index.cgi (gateway.cjs)
//   • VPS / local — `node app.js`
//
//  First run without configuration → a web setup wizard starts (open the
//  app URL). After portable/.env exists → the full agent boots.
//
//  Env knobs (portable/.env or real environment — see README.md):
//   BOT_TOKEN, ADMIN_ID, JINX_API_KEY, JINX_BASE_URL, JINX_MODEL,
//   JINX_BRAND_NAME, JINX_MAKER_NAME, JINX_PERSONA, JINX_ALIAS,
//   WEBHOOK_SECRET, TIMEZONE, DEFAULT_LANG, PORTABLE_PORT, PORTABLE_BASE_PATH,
//   JINX_MCP_SERVERS, JINX_MCP_TIMEOUT_MS        (MCP client — docs/MCP.md)
//   JINX_PUBLIC_URL                               (public CGI base — MCP OAuth)
// ═══════════════════════════════════════════════════════════════════════════
'use strict';

const path = require('node:path');
const fs = require('node:fs');

// Passenger/cron may start us from any cwd — always work from package root
process.chdir(__dirname);

const { readEnv, resolvePort, providerKey } = require('./portable/config.cjs');
if (process.argv.includes('--check')) {
  require('./check.js');
  return;
}

const hostEnv = { ...process.env };
const cfg = readEnv(__dirname);
const PORT = resolvePort(__dirname, process.env, cfg);
for (const [key, value] of Object.entries(cfg)) {
  if (!(key in process.env)) process.env[key] = value;
}
process.env.PORTABLE_PORT = String(PORT);
try {
  const dir = path.join(__dirname, 'portable', 'data');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'port.txt'), PORT + '\n');
} catch { /* best-effort */ }

// ── deploy probe (only trace of boot on cron-driven hosts) ─────────────────
try {
  fs.appendFileSync(
    path.join(__dirname, 'portable', 'data', 'boot.txt'),
    new Date().toISOString() + ' node=' + process.version + ' platform=' + process.platform +
    ' rss0=' + Math.round(process.memoryUsage().rss / 1048576) + 'MB\n'
  );
} catch { /* best-effort */ }

// ── mode selection ─────────────────────────────────────────────────────────
const configured = process.env.BOT_TOKEN?.trim() && providerKey(process.env) &&
  process.env.JINX_BASE_URL?.trim() && process.env.JINX_MODEL?.trim();

if (!configured) {
  // ── SETUP MODE: web wizard only, no Telegram, no agent ───────────────────
  console.log('[jinx-harness] no configuration found — setup wizard starting on port ' + PORT);
  const setup = require('./setup-server.cjs');
  setup.start({
    port: PORT,
    hostEnv,
    root: __dirname,
  });
  return;
}

// ── FULL BOOT ──────────────────────────────────────────────────────────────
console.log('[jinx-harness] v' + require('./package.json').version + ' booting — Node ' + process.version);
console.log('[jinx-harness] database: portable/data/jinx.db • panel: /admin?t=… • logs: portable/data/logs/');
console.log('[jinx-harness] MCP: JINX_MCP_SERVERS / portable/mcp.json — or just tell the agent to connect a server (mcp_connect, owner-approved) • docs/MCP.md');

// Shared hosts with a low RLIMIT_AS cannot reserve WebAssembly memory, which
// breaks Node's internal HTTP engine (undici/llhttp-wasm) on every fetch().
// On such hosts a pure-JS fetch shim is installed over node:https (same API:
// SSE streams, file upload, redirects, gzip, AbortSignal). Healthy hosts
// keep the native fetch untouched.
try {
  const shim = require('./fetch-shim.cjs');
  const wasmUnavailable = shim.wasmBroken();
  if (wasmUnavailable) globalThis.__JINX_WASM_UNAVAILABLE__ = true;
  if (wasmUnavailable || process.env.JINX_FORCE_FETCH_SHIM === '1') {
    globalThis.fetch = shim.fetch;
    console.log('[jinx-harness] pure-JS fetch shim installed ✓' + (wasmUnavailable ? ' (virtual memory cap — WASM unavailable)' : ' (JINX_FORCE_FETCH_SHIM=1)'));
    // Node 22: creating ANY Request/Response object lazily initializes
    // llhttp-WASM inside undici; on capped hosts that init OOMs once and
    // screams as an unhandled rejection. Native fetch is never used here, so
    // defuse that init into a never-settling promise: no reject, no waiters,
    // clean logs.
    try {
      const _instantiate = WebAssembly.instantiate;
      const isWasmOOM = (e) => /Wasm memory|Out of memory/i.test(String((e && e.message) || e));
      let defused = false;
      WebAssembly.instantiate = function (...a) {
        let p;
        try { p = _instantiate.apply(this, a); }
        catch (e) {
          if (isWasmOOM(e)) {
            if (!defused) { defused = true; console.log('[jinx-harness] llhttp-WASM unsupported on this host (expected) — native fetch off, shim active ✓'); }
            return new Promise(() => {});
          }
          throw e;
        }
        if (p && typeof p.catch === 'function') {
          return p.then(undefined, (e) => {
            if (isWasmOOM(e)) {
              if (!defused) { defused = true; console.log('[jinx-harness] llhttp-WASM unsupported on this host (expected) — native fetch off, shim active ✓'); }
              return new Promise(() => {});
            }
            throw e;
          });
        }
        return p;
      };
    } catch { /* best-effort */ }
  }
} catch (e) {
  console.warn('[jinx-harness] fetch-shim not loaded:', e && e.message);
}

require('./dist/portable.cjs');

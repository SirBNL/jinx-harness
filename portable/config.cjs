'use strict';

// Keep the CLI, CGI gateway, wizard and bundled runtime on the same parser.
// The wizard JSON-quotes multiline values. Manually quoted values also work.
const fs = require('node:fs');
const path = require('node:path');

function readEnv(root) {
  let file;
  try {
    file = fs.readFileSync(path.join(root, 'portable', '.env'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  const values = Object.create(null);
  for (const line of file.split(/\r?\n/)) {
    const match = /^\s*([\w.-]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try { value = JSON.parse(value); }
      catch { value = value.slice(1, -1); }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function resolvePort(root, env, file) {
  const raw = env.PORTABLE_PORT || env.PORT || file.PORTABLE_PORT;
  if (raw) {
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('PORTABLE_PORT must be an integer from 1 to 65535');
    }
    return port;
  }
  try {
    const saved = Number(fs.readFileSync(path.join(root, 'portable', 'data', 'port.txt'), 'utf8').trim());
    if (Number.isInteger(saved) && saved > 1024 && saved < 65536) return saved;
  } catch { /* first boot */ }
  let hash = 0x811c9dc5;
  const home = String(env.HOME || root);
  for (let i = 0; i < home.length; i++) {
    hash ^= home.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return 41000 + hash % 2000;
}

function providerKey(env) {
  return env.JINX_API_KEY?.trim() || env.JINX_API_KEYS?.split(',').map(s => s.trim()).find(Boolean) || '';
}

function hasPanelSecret(value) {
  const secret = String(value || '').trim();
  return !!secret && secret !== 'portable-local' && secret !== 'change-me-to-a-long-random-string';
}

module.exports = { readEnv, resolvePort, providerKey, hasPanelSecret };

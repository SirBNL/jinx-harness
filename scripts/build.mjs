#!/usr/bin/env node
// Builds dist/portable.cjs + dist/quickjs-*.wasm from recovered src/ (v2.1.1)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

fs.mkdirSync(DIST, { recursive: true });
for (const f of fs.readdirSync(DIST)) {
  if (f.endsWith('.wasm')) fs.unlinkSync(path.join(DIST, f));
}

const result = await esbuild.build({
  absWorkingDir: ROOT,
  entryPoints: [path.join(ROOT, 'src', 'portable', 'entry.js')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(DIST, 'portable.cjs'),
  external: ['../mcp-bridge.cjs', '../mcp-oauth.cjs', 'sql.js', 'node:sqlite'],
  loader: {
    '.sql': 'text',
    '.wasm': 'file',
  },
  assetNames: '[name]-[hash]',
  logLevel: 'info',
  metafile: true,
});

const outStat = fs.statSync(path.join(DIST, 'portable.cjs'));
console.log(`[build] dist/portable.cjs (${(outStat.size / 1024).toFixed(1)} KB) built cleanly from ${Object.keys(result.metafile.inputs).length} source inputs.`);

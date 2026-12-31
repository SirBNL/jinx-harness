#!/usr/bin/env node
// Builds dist/portable.cjs + dist/quickjs-*.wasm from the portable entry point.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const checkOnly = process.argv.includes("--check");

const result = await esbuild.build({
  absWorkingDir: ROOT,
  entryPoints: [path.join(ROOT, 'src', 'portable', 'entry.js')],
  bundle: true,
  write: false,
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

// A failed compilation must leave the working bundle and its WASM intact.
// Publish content-addressed assets first and replace the entry point last.
const outputs = result.outputFiles.sort((a, b) => Number(a.path.endsWith(".cjs")) - Number(b.path.endsWith(".cjs")));
if (!checkOnly) fs.mkdirSync(DIST, { recursive: true });
for (const file of outputs) {
  if (fs.existsSync(file.path) && fs.readFileSync(file.path).equals(file.contents)) continue;
  if (checkOnly) throw new Error(`Stale or missing ${path.relative(ROOT, file.path)}. Run npm run build.`);
  const temp = file.path + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temp, file.contents, { flag: "wx" });
    fs.renameSync(temp, file.path);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
console.log(`[build] ${checkOnly ? "Verified" : "Built"} ${outputs.length} files from ${Object.keys(result.metafile.inputs).length} inputs.`);

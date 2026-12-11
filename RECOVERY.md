# Jinx Harness v2.5.0 — Source Architecture & Build Guide

This repository contains the complete modular source tree, SQLite migrations, QuickJS WebAssembly sandbox, and reproducible zero-build portable bundle for **Jinx Harness v2.5.0**.

## Structure
- `src/` — Modular runtime (`ai/`, `bot/`, `core/`, `do/`, `lib/`, `portable/`, `security/`, `skills/`, `tools/`, `vendor/`)
- `portable/runtime.mjs` — Portable Node.js SQLite WAL adapter, Durable Object emulator, built-in Persian/English Admin Panel (`/admin`), `/internal/heartbeat`, and `/hooks/:id`
- `migrations/` — 7 sequential SQLite schema migrations (`0001_init.sql` through `0007_skills_and_coding_v25.sql`)
- `dist/portable.cjs` + `dist/quickjs-*.wasm` — Pre-built zero-dependency runtime ready for cPanel shared hosting and VPS deployments
- `scripts/build.mjs` — Reproducible `esbuild` bundler
- `test/` — Multi-layer static, unit, security, and end-to-end verification suites

## Build & Verify
```bash
npm install
npm run build   # compiles src/portable/entry.js -> dist/portable.cjs + dist/quickjs-*.wasm
npm test        # runs the full 10-layer verification suite
```

// Jinx Harness v2.5.0 — Engineered Skill: Database & SQL Systems Design

var databaseSqlDesign = {
  id: "database-sql-design",
  title: "Database & SQL Design — طراحی دیتابیس و بهینه‌سازی SQL",
  description: "Production relational schema design, indexing strategy, query optimization, N+1 elimination, safe migrations, transaction isolation, and SQLite WAL / PostgreSQL tuning.",
  when: 'Designing database schemas, writing complex SQL queries, adding indexes, fixing slow queries/N+1, writing migrations, or choosing data models — "دیتابیس طراحی کن", "کوئری SQL", "ایندکس", "مهاجرت دیتابیس", "کندی کوئری".',
  keywords: ["sql", "database", "db", "sqlite", "postgres", "postgresql", "mysql", "schema", "index", "migration", "query", "orm", "دیتابیس", "پایگاه داده", "کوئری", "اسکیما", "ایندکس"],
  body: `# Database & SQL Systems Design — Production Engineering Standard

Schema mistakes outlive code by years. Design from **real access patterns, invariants, and write concurrency** — never just a list of nouns.

## 1 — Access-Pattern-First Schema Modeling
Before writing \`CREATE TABLE\`, list the top 5–8 queries (reads + writes) with their expected cardinality and hot paths:
- **Enforce Invariants in the Database**: \`NOT NULL\`, \`UNIQUE\`, \`CHECK\`, \`FOREIGN KEY ... ON DELETE CASCADE/RESTRICT\`. Application code changes; database constraints protect data forever.
- **Primary Keys**: Use \`INTEGER PRIMARY KEY\` / \`BIGINT GENERATED ALWAYS AS IDENTITY\` for internal joins, or time-sortable UUIDv7 / prefixed random IDs (\`usr_...\`, \`inv_...\`) for public external handles. Avoid random UUIDv4 as clustered PKs on huge write-heavy tables.
- **Timestamps & Money**: Store timestamps as UTC Unix epoch integers or \`TIMESTAMPTZ\` (never local naive strings). Store money as integer minor units (\`amount_cents INTEGER\`) or exact \`NUMERIC(18,4)\` — NEVER \`FLOAT\`/\`REAL\`.
- **Normalization Rule**: Start at 3NF; denormalize ONLY for a proven read bottleneck and document the exact write-sync invariant (trigger, atomic transaction, or background rollup).

## 2 — Indexing Strategy (Precision Over Bloat)
Every index speeds up reads and slows down writes — justify each one:
- **Composite Index Column Order (ESR Rule)**: **E**quality predicates first → **S**ort (\`ORDER BY\`) → **R**ange predicates (\`>\`, \`<\`, \`BETWEEN\`). Example: \`WHERE tenant_id = ? AND status = 'open' ORDER BY created_at DESC\` → \`INDEX (tenant_id, status, created_at DESC)\`.
- **Partial Indexes**: Index only the hot subset, e.g. \`CREATE INDEX idx_jobs_due ON jobs(next_run_at) WHERE enabled = 1\`.
- **Covering Indexes**: Include frequently projected small columns to allow index-only scans when appropriate.
- **Always Verify with \`EXPLAIN QUERY PLAN\` / \`EXPLAIN (ANALYZE, BUFFERS)\`**: Look for \`SCAN TABLE\` on large tables, \`USE TEMP B-TREE FOR ORDER BY\`, and row-estimate mismatches.

## 3 — Query Performance & Concurrency
- **Kill N+1 Queries**: Replace per-row loops with \`JOIN\`, \`WHERE id IN (...)\`, CTEs, or window functions (\`ROW_NUMBER() OVER (PARTITION BY ...)\`).
- **Keyset Pagination over Deep \`OFFSET\`**: \`WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT 50\` stays O(log N) at page 10,000; \`OFFSET 500000\` scans and discards half a million rows.
- **Atomic Claim / Lock-Free Queue Pattern**: Prevent double-processing with \`UPDATE ... SET claimed_at = ? WHERE id = ? AND (claimed_at IS NULL OR claimed_at < ?) RETURNING *\` (or \`FOR UPDATE SKIP LOCKED\` in Postgres).
- **SQLite WAL Best Practices**: Set \`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;\`. Keep write transactions short; batch bulk inserts inside a single transaction.

## 4 — Safe Zero-Downtime Migrations (Expand-Contract)
1. **Expand**: Add new nullable column / new table / \`CREATE INDEX CONCURRENTLY\`.
2. **Backfill**: Populate in bounded chunks (1,000–5,000 rows/tx) so locks stay brief.
3. **Switch**: Deploy code reading/writing the new structure.
4. **Contract**: Drop deprecated columns/tables only after the old code is retired.
- Never rename/drop a live column in one destructive step on a production system.

## 5 — Security (Zero Exceptions)
- **100% Parameterized Queries**: Bind every user value (\`?\` / \`$1\`). Never interpolate variables into SQL strings. For dynamic sort columns or table names, map through an explicit allowlist dictionary.
- **Tenant / Owner Scoping**: Every user-facing \`SELECT\`/\`UPDATE\`/\`DELETE\` must include \`AND owner_id = ?\` (or tenant guard) in the \`WHERE\` clause.

## 6 — Deliverable Format
Provide: (1) Complete runnable DDL with constraints + named indexes, (2) Key queries with parameter bindings and \`EXPLAIN\` rationale, (3) Migration/rollback plan, and (4) Top 2 failure modes avoided.`
};

export {
  databaseSqlDesign
};

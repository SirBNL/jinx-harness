// Jinx Harness v2.5.0 — Engineered Skill: Staff Code Review

var codeReview = {
  id: "code-review",
  title: "Code Review — بررسی و ممیزی حرفه‌ای کد",
  description: "Staff-engineer code review protocol: severity-ranked findings (Blocker → Nit), correctness & invariants, security & injection, concurrency & state bugs, performance, and concrete drop-in fixes.",
  when: 'Reviewing code, PRs, diffs, snippets, or auditing a workspace before shipping — "کدم رو بررسی کن", "کد ریویو", "ایراد این کد چیه", "ممیزی کد", PR review.',
  keywords: ["code review", "review", "audit", "pr", "pull request", "diff", "quality", "inspect", "بررسی کد", "کد ریویو", "ممیزی کد", "نقد کد"],
  body: `# Code Review — Staff Engineer Audit Protocol

A great code review catches the bugs that pass casual reading: broken invariants, silent data loss, security holes, edge-case crashes, and leaky abstractions — while ignoring petty bikeshedding.

## 1 — Context & Evidence First
- If reviewing a workspace project: call \`project_diff\` (for recent changes), \`check_syntax\`, and \`project_symbols\` before commenting.
- Trace callers with \`search_code\` before claiming something is unused or safe.
- Read surrounding lines (\`read_files\`) — never judge an isolated 5-line snippet without checking its contract and callers.

## 2 — Seven-Layer Audit Checklist (In Priority Order)
1. **Correctness & Edge Cases**: Off-by-one bounds, null/undefined dereferences, NaN/Infinity, timezone/midnight wrap, empty collections, unhandled promise rejections, floating-point money math, mutation of caller-owned objects.
2. **Security & Trust Boundaries**: SQL/command/HTML injection, XSS, SSRF (private IPs/redirects), prototype pollution (\`__proto__\`), missing auth/ownership checks, hardcoded secrets, secret leakage in logs/errors, timing attacks on token comparison, unbounded body/loop sizes (DoS).
3. **Concurrency, Ordering & Idempotency**: Race conditions on read-modify-write, duplicate webhook/retry processing, non-atomic multi-step writes, stale cache invalidation, unclosed resources/timers.
4. **Error Handling & Observability**: Swallowed errors (\`catch {}\`), misleading status codes, partial failures leaving corrupted state, missing actionable error context.
5. **Performance & Resource Bounds**: O(N²) loops inside hot paths, N+1 DB queries, unbounded in-memory Maps/arrays (memory leaks), synchronous blocking I/O on request path, unnecessary re-renders/allocations.
6. **API & Data Contract**: Backward compatibility, naming clarity, parameter ordering traps, consistent return shapes, missing validation at public boundaries.
7. **Maintainability & Tests**: Tight coupling, circular imports, duplicated business rules, missing tests for newly added branches or error paths.

## 3 — Strict Severity Taxonomy
Tag every finding explicitly:
- **🔴 BLOCKER (Must Fix)**: Security vulnerability, data corruption, crash, broken contract, or logic bug.
- **🟠 MAJOR (Should Fix)**: Race condition, performance bottleneck, missing error handling, fragile coupling, or critical untested branch.
- **🟡 MINOR (Improvement)**: Clarity, naming, small duplication, or edge-case hardening.
- **⚪ NIT (Optional)**: Pure style preference (limit to ≤2 per review; never drown real bugs in nits).

## 4 — Actionable Output Format
Start with a 1-line **Verdict** (\`Approve\` / \`Approve with minor notes\` / \`Request changes — N blockers\`), then list findings sorted by severity:
- **Location**: \`path/file.js:line\` (or function name)
- **Severity & Issue**: Exact failure scenario (input → broken outcome), NOT vague adjectives ("this looks messy").
- **Concrete Fix**: Minimal drop-in code patch or exact structural change.
End with **2-3 Strengths** only if genuine (good invariant design, clean separation) — zero fake compliments.

## 5 — Anti-Patterns (Instant Fail)
- Inventing line numbers or complaining about code you didn't read.
- Flagging 12 formatting nits while missing an SQL injection or null crash.
- Giving vague advice ("consider improving error handling") without showing the exact failure mode and concrete fix.`
};

export {
  codeReview
};

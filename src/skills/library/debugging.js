// Jinx Harness v2.5.0 — Engineered Skill: Systematic Root-Cause Debugging

var debugging = {
  id: "debugging",
  title: "Systematic Debugging — دیباگ علمی و ریشه‌یابی",
  description: "Forensic root-cause debugging: deterministic repro, stack forensics, binary isolation, ranked hypotheses, surgical root fix, regression test lock, and systemic prevention.",
  when: 'Any bug, crash, failing test, wrong output, race condition, memory/perf issue, or regression — "ارور میده", "کار نمی‌کنه", "باگ داره", "دیباگ کن", "چرا خراب شد".',
  keywords: ["debug", "debugging", "bug", "error", "crash", "fix", "broken", "traceback", "stack trace", "regression", "flaky", "دیباگ", "باگ", "ارور", "خطا", "خرابی", "رفع خطا"],
  body: `# Systematic Debugging — Forensic Root-Cause Protocol

Guess-and-patch wastes turns and creates new bugs. Follow the scientific loop strictly: **Reproduce → Read Evidence → Isolate → Hypothesize → Verify Hypothesis → Fix Root Cause → Lock Regression Test → Prevent**.

## 1 — Reproduce Deterministically
- Capture the **exact** failing input, command, environment, and observed vs expected output.
- In a workspace project: run \`check_syntax\` first (catches syntax/import/cycle failures immediately), then \`run_tests\` or \`run_project\` to observe the real failure live.
- If the bug is intermittent/flaky, eliminate nondeterminism first: freeze timestamps, seed RNG, isolate shared mutable state, or shrink input size until it fails 100% on demand.

## 2 — Forensic Error Reading
- Read the **entire** error: exception class, exact message, and the **deepest stack frame in user code** (not library/runtime internals).
- Inspect the exact lines around that frame with \`read_files({paths, start_line, end_line})\` and trace callers with \`search_code\`.
- Translate the symptom into a concrete violated invariant: e.g. \`TypeError: Cannot read properties of undefined (reading 'id') at scoreItem:42\` → *"Who passed an element without \`.id\` or \`undefined\` into \`scoreItem\`, and why wasn't it rejected at the boundary?"*

## 3 — Binary Isolation
- Cut the search space in half at each probe:
  - Does the pure unit fail directly (\`run_js\` / unit test) or only through integration (\`run_project\`)?
  - Which exact dimension triggers it: empty input, boundary value (0, -1, MAX), Unicode/RTL text, duplicate keys, mutation of shared object, or call order?
- Use \`project_symbols\` + \`search_code\` to trace every mutation site of the corrupted variable.

## 4 — Ranked Hypotheses (Test One at a Time)
Form 2–3 falsifiable hypotheses ranked by **(Probability × Speed to Test)**:
- State explicitly what observation will **confirm** or **refute** Hypothesis 1.
- Never apply two speculative edits in the same run — if the test passes, you won't know which change fixed it or whether the other introduced a latent bug.
- If 3 attempts fail on the same bug, **STOP editing**: re-read the entire module from top to bottom and question your earliest assumption.

## 5 — Fix the Cause, Never the Symptom
- **Smell of a symptom patch**: wrapping a bug in \`try {} catch {}\`, slapping \`|| ""\` three layers downstream, or adding a special-case \`if (x === brokenInput)\`.
- **Root-cause fix**: repair the exact place where the invariant breaks (parser edge case, off-by-one loop bound, missing defensive copy, wrong operator precedence, stale cache invalidation).
- Apply the minimal surgical change via \`edit_files\`.

## 6 — Regression Lock & Systemic Prevention
1. **Add a permanent regression test** in \`tests/*.test.js\` that reproduces the exact bug (confirm mentally it would fail before the fix and passes after).
2. **Run full verification**: \`check_syntax\` + full \`run_tests\` (confirm zero regressions elsewhere) + \`project_diff\` (confirm zero stray debug logs left behind).
3. **Systemic hardening**: If a missing boundary check or confusing API invited the bug, add a fail-fast assertion or guard at the entry point.

## 7 — Deliverable Format
Report concisely:
1. **Root Cause** (exact file, symbol, and broken invariant — not just the symptom).
2. **Fix Applied** (what changed and why it fixes the cause).
3. **Proof** (exact before/after output + regression test added + full suite status).`
};

export {
  debugging
};

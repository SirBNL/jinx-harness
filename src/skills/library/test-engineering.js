// Jinx Harness v2.5.0 — Engineered Skill: Test Engineering

var testEngineering = {
  id: "test-engineering",
  title: "Test Engineering — مهندسی تست و تضمین کیفیت",
  description: "High-signal automated testing: behavior-first specs, equivalence partitioning, boundary/adversarial cases, deterministic test doubles, regression locks, and QuickJS workspace harness mastery.",
  when: 'Writing tests, adding coverage, TDD, testing edge cases, fixing flaky suites, or verifying code correctness — "تست بنویس", "یونیت تست", "کاورج", "TDD", "اطمینان از صحت کد".',
  keywords: ["test", "tests", "testing", "unit test", "tdd", "assert", "qa", "coverage", "spec", "regression", "تست", "یونیت تست", "آزمون", "تضمین کیفیت"],
  body: `# Test Engineering — High-Signal Verification Standard

Tests exist to catch real defects and document behavior contracts — never to inflate pass counts. A test that cannot fail when the production logic breaks is dead weight.

## 1 — Jinx Workspace Test Harness Reference
Every \`tests/*.test.js\` runs in a fresh QuickJS isolate via \`run_tests\` (synchronous CommonJS):
- **Structuring**: \`describe(suite, () => { beforeEach(...); afterEach(...); it(name, (t) => { ... }); })\` OR top-level \`test(name, (t) => { ... })\` OR \`const test = require('node:test'); const assert = require('assert');\`.
- **Assertions**:
  - \`t.equal(actual, expected)\` / \`t.deepEqual(actual, expected)\` (structural, key-order-independent, supports Arrays, Objects, Maps, Sets, Dates, RegExps, NaN)
  - \`t.notEqual(a, b)\`, \`t.ok(val)\`, \`t.match(str, re)\`, \`t.doesNotMatch(str, re)\`, \`t.includes(arrOrStr, item)\`, \`t.closeTo(a, b, eps)\`
  - \`t.throws(() => fn(), /expected message/)\`, \`t.doesNotThrow(() => fn())\`

## 2 — Test Design Matrix (Mandatory Coverage Axes)
For every non-trivial module or function, design tests across ALL 5 axes:
1. **Contract / Happy Path**: Core behavior with realistic representative inputs.
2. **Boundaries**: \`0\`, \`-1\`, \`1\`, empty string \`""\`, empty array \`[]\`, single-element collection, max-length / cap limits, exact threshold equality (\`<\` vs \`<=\`).
3. **Invalid / Hostile Inputs**: \`null\`, \`undefined\`, wrong types, malformed JSON/URLs, duplicate IDs, prototype-pollution keys (\`__proto__\`, \`constructor\`), Unicode/Persian/RTL/emoji strings.
4. **State & Ordering Invariants**: Idempotency (calling twice gives same result), immutability (input object not unexpectedly mutated), round-trip laws (\`decode(encode(x)) === x\`), sorting stability.
5. **Failure & Error Paths**: Assert BOTH that an error is thrown AND that its error message/code is actionable (\`t.throws(fn, /missing id/i)\`).

## 3 — Isolation & Determinism Rules
- **AAA Pattern**: Every test has clear **Arrange → Act → Assert** separation; max 1 logical behavior per test case so failure pinpoints the exact broken requirement.
- **No Shared Mutable State**: Use \`beforeEach\` or local factories (\`makeStore()\`, \`makeClock(1700000000)\`) so tests pass in any order.
- **Test Behavior, Not Private Internals**: Assert observable outputs, state transitions, and side effects via public exports — never couple assertions to private helper names or implementation trivia.
- **Fake External Boundaries Cleanly**: Inject lightweight in-memory fakes for network/clock/storage rather than fragile mock call-order assertions.

## 4 — Bug-Fix TDD Workflow
1. Write a failing test reproducing the exact reported bug FIRST.
2. Run \`run_tests\` and confirm it FAILS for the expected reason.
3. Apply the surgical fix in production code via \`edit_files\`.
4. Re-run \`run_tests\` and confirm the new test AND entire suite turn \`ALL GREEN\`.

## 5 — Anti-Patterns (Instant Fail)
- Tautological assertions (\`t.ok(true)\`, \`t.equal(fn(x), fn(x))\`) or duplicating production formula verbatim inside the test.
- Catching and ignoring exceptions inside a test, or using \`t.throws(fn)\` without verifying what error was thrown.
- Zero assertions inside a \`test()\` block (the runner tracks assertion counts — every test must assert).
- Skipping edge/error cases and testing only one trivial happy path.`
};

export {
  testEngineering
};

// Jinx Harness v2.5.0 — Engineered Skill: Refactoring & Software Architecture

var refactoringArchitecture = {
  id: "refactoring-architecture",
  title: "Refactoring & Architecture — ریفکتور و معماری تمیز",
  description: "Safe, behavior-preserving refactoring and modular architecture redesign: symbol mapping, characterization tests, snapshot safety net, decoupling, complexity reduction, and unified-diff verification.",
  when: 'Refactoring messy/legacy code, splitting monoliths, removing circular dependencies, improving maintainability/modularity, or designing clean architecture — "ریفکتور کن", "کد رو تمیز کن", "معماری رو بهتر کن", "بازنویسی اصولی".',
  keywords: ["refactor", "refactoring", "architecture", "clean code", "modular", "decouple", "solid", "tech debt", "design pattern", "ریفکتور", "بازنویسی", "معماری", "کد تمیز", "ماژولار"],
  body: `# Refactoring & Software Architecture — Zero-Drift Protocol

Refactoring changes **structure** without changing **observable behavior**. Changing both structure and behavior in one blind pass is how regressions ship.

## 1 — Discovery & Safety Net (Mandatory Before First Edit)
1. **Map Before Cutting**: Call \`list_files\`, \`project_symbols\`, and \`check_syntax\` to see the real dependency graph, module sizes, circular dependencies, and dead exports.
2. **Characterization Tests First**: If the target code lacks tests, write characterization tests covering its current public API & edge cases FIRST and confirm \`run_tests\` is green BEFORE touching production code.
3. **Immutable Checkpoint**: Call \`project_snapshot({label:"pre-refactor"})\`. If anything goes sideways, \`project_rollback\` restores cleanly in one call.

## 2 — Architectural Diagnosis Checklist
Identify concrete structural smells (cite exact file + function + line):
- **God Module / God Function**: File >300 lines with multiple unrelated concerns, or function >60 lines with nesting depth >3.
- **Shotgun Surgery / Feature Envy**: One domain rule duplicated across 3+ files, or module A mutating module B's internal data shape directly.
- **Circular Dependency**: \`A → B → A\` (extract shared types/primitives into leaf module \`C\` so \`A → C ← B\`).
- **Tangled I/O & Logic**: Pure business rules mixed with HTTP/DB/formatting calls (apply Functional Core / Imperative Shell: extract pure functions, inject side-effect adapters).
- **Boolean Flag Explosion**: \`render(data, true, false, true)\` → replace with an explicit options object or focused strategy functions.
- **Leaky Error Handling**: Swallowing exceptions (\`catch {}\`) or returning inconsistent shapes (\`null\` vs \`{error}\` vs throw). Standardize one contract per layer.

## 3 — Atomic Refactoring Moves (One Move Per Green Cycle)
Execute refactors in small, verifiable steps — NEVER rewrite everything at once:
1. **Extract Pure Core**: Pull pure calculation/validation logic out of stateful/I/O handlers into a leaf module. Run \`check_syntax\` + \`run_tests\`.
2. **Invert Dependencies**: Pass adapters/repositories/clocks as arguments instead of hard-coding globals.
3. **Flatten Control Flow**: Replace nested \`if/else\` pyramids with early guard returns and lookup tables / strategy maps.
4. **Break Cycles & Re-Export Facades**: When splitting a large module, keep a thin re-export barrel temporarily if callers depend on old paths, migrate callers via \`search_code\` + \`edit_files\`, then prune dead exports.
5. **Verify Every Step**: Run \`check_syntax\` (0 broken imports, 0 cycles, 0 orphans) and \`run_tests\` after each move.

## 4 — Restraint Rules (Avoid Over-Engineering)
- **Rule of Three**: Do not invent an abstract factory/base-class hierarchy for a single concrete implementation. Wait until 3 real variations share a proven seam.
- **Delete, Don't Comment Out**: Remove dead code cleanly — snapshots preserve history.
- **Preserve Public Contracts**: Unless the user explicitly asked for a breaking API change, every existing public export signature must remain backward-compatible.

## 5 — Verification & Diff Review Gate
1. Run \`check_syntax\` → confirm 0 syntax errors, 0 cycles, 0 broken imports.
2. Run \`run_tests\` → 100% green (old characterization tests + new unit tests for extracted modules).
3. Run \`project_diff\` against \`pre-refactor\` → inspect every hunk to verify zero accidental behavior drift or leftover debug code.
4. Report concisely: structural problems found, exact modules extracted/decoupled, before/after dependency shape, and test verification proof.`
};

export {
  refactoringArchitecture
};

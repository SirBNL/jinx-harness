// Jinx Harness v2.5.0 — Engineered Skill: Frontend Systems Engineering

var frontendEngineering = {
  id: "frontend-engineering",
  title: "Frontend Engineering — مهندسی حرفه‌ای فرانت‌اند",
  description: "Production React, TypeScript, CSS & browser UI engineering: component architecture, state machines, WCAG accessibility, responsive layout, RTL support, rendering performance, and zero-slop craft.",
  when: 'Building or fixing React/Vue/TypeScript/Tailwind apps, interactive UI components, dashboards, forms, responsive layouts, or fixing CSS/state/hydration bugs — "کامپوننت بساز", "فرانت‌اند", "ری‌اکت", "رابط کاربری", "داشبورد".',
  keywords: ["frontend", "react", "typescript", "tailwind", "css", "component", "dashboard", "spa", "hooks", "state", "responsive", "rtl", "فرانت‌اند", "فرانت", "ری‌اکت", "کامپوننت", "داشبورد", "رابط کاربری"],
  body: `# Frontend Systems Engineering — Production UI Standard

Great frontend code combines **predictable state architecture**, **rock-solid layout & accessibility**, and **deliberate visual restraint**.

## 1 — State & Data Flow Architecture
- **Derive, Don't Duplicate**: Never copy props or computed values into \`useState\` + \`useEffect\`. Compute derived values inline (or \`useMemo\` only when profiling shows real cost).
- **Explicit Async State Machines**: Model async UI as \`{ status: 'idle' | 'loading' | 'success' | 'error', data, error }\` — eliminate impossible boolean combos (\`isLoading && isError\`).
- **Race-Safe Fetching**: Always pass an \`AbortController\` (or \`cancelled\` flag) inside \`useEffect\` cleanup so stale responses never overwrite newer queries.
- **URL & Local Ownership**: Keep shareable filters/tabs/search in URL state; keep ephemeral UI (popover open, hover, draft text) local to the smallest owning component. Lift state only to the nearest common ancestor.

## 2 — Component & TypeScript Craft
- **Single-Responsibility Composition**: Split container/data logic from pure presentational components when a file crosses ~200 lines. Prefer composition (\`children\`, slots) over 15 boolean config props.
- **Strict Types**: Use discriminated unions for variants and events; avoid \`any\`. Handle empty, loading, error, partial, and overflow states explicitly in every data view.
- **Stable Keys & Pure Renders**: Never use array indices as keys for reorderable/filterable lists. Keep render paths pure (no side effects during render).

## 3 — Layout, Responsiveness & RTL Precision
- **Mobile-First & Zero Horizontal Overflow**: Verify layouts at \`375px\` (mobile), \`768px\` (tablet), and \`1440px\` (desktop). Use \`min-w-0\` on flex children and \`truncate\` / \`break-words\` on dynamic labels so long strings never break grids.
- **Logical CSS Properties for RTL/Persian**: Use \`ps-\`/\`pe-\`, \`ms-\`/\`me-\`, \`text-start\`/\`text-end\`, \`dir="rtl"\` so Persian and English interfaces flip cleanly without broken margins.
- **Visual Hierarchy (Anti-Slop)**:
  - Maximum 1 primary accent color + disciplined neutral scale; generous whitespace; crisp typographic contrast (H1 vs body vs muted metadata).
  - Never wrap every field in nested bordered cards or scatter decorative rounded pills everywhere. Align numbers with \`tabular-nums\`.

## 4 — Accessibility (WCAG AA Non-Negotiable)
- **Semantic HTML First**: Real \`<button type="button">\`, \`<a href>\`, \`<nav>\`, \`<main>\`, \`<label htmlFor>\`. Never attach \`onClick\` to a \`<div>\` without full keyboard + role support.
- **Keyboard & Focus**: Every interactive element has a visible \`:focus-visible\` ring; modals/drawers trap focus, close on \`Escape\`, and restore focus on close.
- **Contrast & Touch Targets**: Text contrast ≥ 4.5:1 (≥ 3:1 for large text/icons); touch targets ≥ 40×40px; icon-only buttons MUST carry \`aria-label\`.

## 5 — Security & Performance
- **Zero Raw HTML XSS**: Use safe framework bindings; never inject untrusted strings via \`dangerouslySetInnerHTML\` / \`innerHTML\` without strict sanitization. Validate external URLs (\`http:\`/\`https:\` only — block \`javascript:\`).
- **Performance**: Debounce live search inputs (~200–300ms), virtualize lists >200 rows, animate ONLY GPU-composited properties (\`transform\`, \`opacity\`), and respect \`prefers-reduced-motion\`.

## 6 — Verification Gate
Before delivering: check (1) all interactive states (idle/loading/empty/error/success), (2) zero TypeScript/syntax errors, (3) zero horizontal overflow on 375px & 1440px, (4) keyboard navigation works end-to-end.`
};

export {
  frontendEngineering
};

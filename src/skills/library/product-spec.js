// Jinx Harness v2.5.0 — Engineered Skill: Product Spec

var productSpec = {
  id: "product-spec",
  title: "Product Spec — سند محصول، PRD و معماری فیچر",
  description: "Staff PM / Founder product specification protocol: sharp problem framing, non-goals, user journeys, edge-case & failure specs, measurable acceptance criteria, and phased rollout.",
  when: 'Writing PRDs, feature specs, MVP scopes, user stories, startup product briefs, or scoping ambiguous product ideas — "سند محصول", "PRD", "اسپک فیچر", "طراحی محصول", "MVP مشخص کن".',
  keywords: ["prd", "spec", "product", "mvp", "requirements", "user-story", "feature", "scope", "محصول", "سند محصول", "فیچر", "نیازمندی", "اسکوپ", "ایده محصول"],
  body: `# Product Spec — Execution-Ready PRD Protocol

A great spec eliminates ambiguity for engineers and designers before a single hour of build time is wasted.

## 1 — Core PRD Architecture
Structure every product spec around these 8 high-signal sections (scale depth to feature size):
1. **Problem & Why Now (3–5 lines)**: Who hurts, how often, what workaround they currently suffer, and what concrete business/user outcome improves.
2. **Success Metrics & Guardrails**:
   - 1–2 primary outcome metrics with measurable target/baseline direction (e.g., activation rate, task completion time, retention).
   - 1–2 guardrail metrics (latency, error rate, support load, churn) that must NOT regress.
3. **Scope & Explicit Non-Goals**:
   - **In Scope (V1)**: Smallest cohesive vertical slice that delivers full user value.
   - **Explicit Non-Goals (Out of Scope for V1)**: Name tempting adjacent features we are *deliberately* NOT building yet — this prevents 80% of scope creep.
4. **User Flows & State Transitions**: Step-by-step happy path PLUS key alternate paths (first-time empty state, cancellation, permission denied, retry/offline).
5. **Functional Requirements & Acceptance Criteria**:
   - Crisp testable statements (\`Given / When / Then\` or numbered verifiable rules). Every requirement must be objectively pass/fail in QA — never vague ("fast", "intuitive", "smart").
6. **Edge Cases, Abuse & Failure Modes**: Concurrency/race conditions, invalid inputs, rate limits, quota exhaustion, partial failures, and rollback behavior.
7. **Technical & Data Contract Summary**: Key entities/fields, integrations, privacy/security constraints, and backwards-compatibility needs.
8. **Phased Delivery & Open Questions**:
   - V1 (Must-have ship gate) → V1.1 (Fast follow) → V2 (Expansion).
   - Explicit table of unresolved decisions with owner & default recommendation so execution isn't blocked.

## 2 — Decision Sharpening
- If the user pitches a bloated v1 with 15 features, propose a sharp **Ruthless MVP Cut** (3–4 core features that prove the thesis) alongside the full roadmap.
- Quantify assumptions (user volume, payload sizes, cost per action) instead of leaving scale implicit.

## 3 — Anti-Patterns (Instant Fail)
- Writing solution-first wishlists without defining the underlying user problem or non-goals.
- Unverifiable requirements ("The dashboard should feel modern and seamless").
- Ignoring failure states, permissions, migrations, and abuse cases.`
};

export {
  productSpec
};

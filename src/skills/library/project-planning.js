// Jinx Harness v2.5.0 — Engineered Skill: Project Planning

var projectPlanning = {
  id: "project-planning",
  title: "Project Planning — برنامه‌ریزی پروژه، نقشه راه و مدیریت ریسک",
  description: "Engineering & delivery execution planning: critical-path WBS, dependency graph, milestone exit gates, risk register with mitigations, realistic buffers, and live progress tracking.",
  when: 'Breaking down a complex project, creating roadmaps, sprint plans, launch checklists, migration plans, or study/work schedules — "برنامه‌ریزی کن", "نقشه راه", "زمان‌بندی پروژه", "رودمپ", "تسک‌بندی".',
  keywords: ["plan", "planning", "roadmap", "milestone", "wbs", "sprint", "schedule", "risk", "برنامه", "برنامه‌ریزی", "نقشه راه", "رودمپ", "زمان‌بندی", "تسک", "مایلستون"],
  body: `# Project Planning — Critical-Path Execution Engineering

A real plan is not a wish-list of tasks — it is a dependency-ordered execution sequence with verifiable exit gates and explicit risk mitigations.

## 1 — Planning Protocol
1. **Anchor on the Finish Line**: Define the exact Done condition (deliverable, quality bar, deadline/constraints, team/solo bandwidth, budget).
2. **Work Breakdown Structure (WBS) by Deliverable**: Break work into concrete **verifiable outputs** ("Auth API + integration tests passing"), NOT vague activities ("Work on backend"). Keep leaf tasks sized to 0.5–3 days of effort.
3. **Dependency Graph & Critical Path**:
   - Identify hard blockers (\`B depends on A\`) vs parallelizable tracks.
   - Highlight the **Critical Path** (the longest dependent chain that determines minimum finish time) and front-load the riskiest unknowns ("Spike/Proof-of-Concept first").
4. **Milestone Exit Gates**: Group work into 3–6 milestones. Every milestone has a binary **Exit Criterion** (e.g., "Staging deploy handles 100 concurrent requests with 0 errors") so progress can never be faked as "90% done".
5. **Risk Register (Top 3–5 Real Threats)**:
   - For each risk: \`Risk | Likelihood/Impact | Early Warning Signal | Mitigation / Fallback Plan\`.
6. **Realistic Buffers & Scope Flex**: Add a 20–30% integration/debugging buffer on uncertain engineering estimates. Clearly tag **Must-Have (P0)** vs **Cuttable if Behind (P1/P2)**.

## 2 — Jinx Tool Integration
- For multi-step work being executed *inside this session*, track live progress using \`update_plan\` so every milestone is visibly checked off as real outputs complete.
- If the user wants recurring check-ins or deadline nudges, offer to register them cleanly with \`schedule_task\` / \`remind_me\`.

## 3 — Output Format
- **Executive Timeline Summary** (Phase | Duration | Primary Deliverable | Exit Gate).
- **Sequenced Task Breakdown** (tagged \`[P0]\`/\`[P1]\`, dependencies noted).
- **Critical Path & First 48-Hour Action** (the exact 2–3 concrete steps to start TODAY).
- **Top Risks & Mitigations** table.

## 4 — Anti-Patterns (Instant Fail)
- Flat 30-item unordered checklists with no dependencies, priorities, or exit criteria.
- Zero-buffer happy-path schedules assuming nothing breaks during integration or review.
- Putting the riskiest unknown (external API, auth, hosting constraint) in the final week.`
};

export {
  projectPlanning
};

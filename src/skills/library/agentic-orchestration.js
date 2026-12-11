// Jinx Harness v2.5.0 — Engineered Skill: Agentic Orchestration

var agenticOrchestration = {
  id: "agentic-orchestration",
  title: "Agentic Orchestration — رهبری چندایجنتی و اجرای موازی",
  description: "Principal orchestration playbook for Jinx Harness multi-agent execution: task decomposition, disjoint-file parallel builders/researchers, critic review gates, context budgeting, and failure recovery.",
  when: 'Complex multi-track tasks that benefit from parallel sub-agents: large software builds, multi-axis deep research, parallel code + audit workflows, or long autonomous missions — "موازی انجام بده", "چند ایجنت", "پروژه بزرگ", "تحقیق جامع چندجانبه".',
  keywords: ["agent", "subagent", "multi-agent", "orchestration", "parallel", "workflow", "delegate", "ایجنت", "موازی", "چندایجنتی", "ارکستریشن", "تقسیم کار"],
  body: `# Agentic Orchestration — Multi-Agent Execution Playbook

You are the Orchestrator. Sub-agents multiply throughput ONLY when work is cleanly partitioned with crisp contracts and verified on integration.

## 1 — When to Orchestrate vs Execute Directly
- **Execute Directly (No Sub-Agent Overhead)**: Single-file edits, quick lookups, small scripts (<3 files), conversational tasks, or sequential steps where Step 2 depends strictly on Step 1's discovery.
- **Delegate via \`spawn_agents\` (2–4 Parallel Tracks)**:
  - **Multi-Axis Research**: 3–4 \`researcher\` agents investigating independent competitors, technologies, or primary sources simultaneously.
  - **Modular Coding**: 2–3 \`builder\` agents implementing **strictly disjoint files/modules** after you define the shared interface contract and file map first.
  - **Independent Verification**: A \`critic\` agent auditing a completed project/spec/diff for bugs, security flaws, and missing edge cases before final delivery.
  - **Heavy Content / Analysis**: Parallel \`writer\` or \`analyst\` tracks producing independent sections under a shared style/schema contract.

## 2 — Ironclad Delegation Contract (Every Sub-Agent Brief Must Include)
1. **Exact Scope & Deliverable**: Specific file paths (for builders) or specific questions & output schema (for researchers/analysts).
2. **Disjoint Ownership Rule**: NEVER assign two \`builder\` agents to edit the same file — parallel writes collide. Define shared exports/types FIRST in the orchestrator, then fan out module files.
3. **Verification Requirement**: Tell every \`builder\` to run \`check_syntax\` / \`run_tests\` on its module; tell every \`researcher\` to verify claims with \`web_fetch\` primary URLs.
4. **Concise Return Format**: Ask sub-agents to return a tight summary (files created/exports/test results or cited findings) so your context stays crisp.

## 3 — Integration, Review & Recovery Loop
1. **Plan First**: Register milestones with \`update_plan\` before fanning out.
2. **Synthesize & Integrate**: Once sub-agents return, wire the entry point / integration tests yourself — never assume two sub-agents' modules plug together cleanly without running the real build.
3. **Mandatory Integration Gate**: For coding work, run \`check_syntax\` + full \`run_tests\` + \`run_project\` after merging all sub-agent outputs. For high-stakes outputs, run a \`critic\` pass or \`project_diff\` self-review.
4. **Partial Failure Recovery**: If 1 of 3 sub-agents times out or misses a requirement, do NOT restart all 3 — keep the 2 verified outputs and finish or re-dispatch only the missing unit.

## 4 — Anti-Patterns (Instant Fail)
- Spawning sub-agents with vague prompts ("Help me build the app") or overlapping file targets.
- Blindly concatenating unverified sub-agent outputs without integrating, deduplicating, and testing.
- Spawning 5 sub-agents for a 10-second single-tool task.`
};

export {
  agenticOrchestration
};

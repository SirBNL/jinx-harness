// Jinx Harness v2.5.0 — Engineered Skill: Technical Documentation & READMEs

var documentation = {
  id: "documentation",
  title: "Technical Documentation — مستندسازی و README مهندسی",
  description: "High-signal engineering docs using the Diátaxis model: zero-hype READMEs, architecture docs, ADRs, runbooks, and copy-pasteable quickstarts that stay accurate.",
  when: 'Writing a README, ARCHITECTURE.md, API docs, changelog, ADR, onboarding guide, or developer runbook — "ریدمی بنویس", "داکیومنت", "مستندات فنی", "CHANGELOG", "راهنمای نصب".',
  keywords: ["docs", "documentation", "readme", "changelog", "adr", "runbook", "guide", "manual", "مستندات", "ریدمی", "داکیومنت", "راهنما"],
  body: `# Technical Documentation — Senior Engineer Craft

Good documentation respects the reader's time: they can decide if the tool fits in **15 seconds**, run it in **2 minutes**, and diagnose failures without reading source code.

## 1 — Pick ONE Diátaxis Mode (Don't Mix Them)
| Mode | Reader's Need | Structure |
| :--- | :--- | :--- |
| **README / Overview** | Evaluate & get running fast | 1-sentence value prop → Key capabilities → Architecture sketch → Quick Start (≤5 steps) → Config table → License/Links |
| **How-To Guide / Runbook** | Solve a specific task right now | Prerequisites → Numbered exact commands → Expected output → Rollback/troubleshooting |
| **Reference (API / CLI / Env)** | Look up exact facts | Concise tables: Name, Type, Default, Constraints, Example — zero storytelling |
| **Architecture / ADR** | Understand *why* it's built this way | Context → Decision → Alternatives rejected → Consequences & trade-offs |

## 2 — Anti-Slop & Resume-Grade README Rules
- **Lead with Concrete Engineering Substance**: State *what it is, what problem it solves, and its deployment/runtime constraints* in paragraph 1.
- **Zero Vanity Metrics & Hype**: NEVER boast about internal test counts ("185 tests green!"), vague buzzwords ("revolutionary", "blazing-fast", "next-gen", "super-powered"), or repetitive badge walls (≤3–4 meaningful badges max).
- **Verify Every Command & Symbol**: Before documenting a CLI flag, env var, file path, or route, verify it exists in the actual codebase (\`read_files\` / \`search_code\`). Broken quickstart commands destroy trust instantly.
- **Show Real Minimal Examples**: Every code block must be copy-pasteable with exact defaults, required env vars marked, and no hidden prerequisites.

## 3 — Scannability & Progressive Disclosure
- Short paragraphs (2–4 lines max), crisp tables for options/commands, collapsible \`<details>\` blocks for secondary reference tables so the main flow stays airy and effortless to scan.
- Include a clean Mermaid/ASCII/SVG architecture diagram when data flows across 3+ components.
- For Persian docs (\`README-FA.md\`): use \`dir="rtl"\` wrapper, standard Persian orthography (نیم‌فاصله), keep code blocks and CLI commands inside \`dir="ltr"\` blocks, and keep established technical terms (API, SQLite WAL, OAuth 2.0, cPanel) intact.

## 4 — Verification Gate
Check before delivering: (1) Can a new engineer run it from scratch using ONLY this doc? (2) Are all env vars, defaults, and failure modes accurate? (3) Zero filler intros, zero vanity test boasts, zero unverified claims.`
};

export {
  documentation
};

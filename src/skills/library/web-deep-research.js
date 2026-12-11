// Jinx Harness v2.5.0 — Engineered Skill: Web Deep Research

var webDeepResearch = {
  id: "web-deep-research",
  title: "Web Deep Research — تحقیق عمیق و راستی‌آزمایی وب",
  description: "Multi-engine investigative research protocol: query decomposition, triangulation across primary sources, contradiction resolution, freshness enforcement, and citation-locked synthesis.",
  when: 'Any task needing verified current facts, market/competitor landscape, technical comparison, regulatory/pricing lookup, literature survey, or fact-checking — "تحقیق کن", "مقایسه کن", "جدیدترین وضعیت", "منبع معتبر بیار".',
  keywords: ["research", "investigate", "compare", "benchmark", "report", "market", "fact-check", "sources", "تحقیق", "پژوهش", "بررسی", "مقایسه", "گزارش", "منبع", "راستی‌آزمایی", "بازار"],
  body: `# Web Deep Research — Investigative Protocol

Treat every web search as an evidentiary investigation. Never synthesize from memory when verifiable primary sources exist.

## 1 — Research Architecture (5-Phase Loop)
1. **Decompose Before Searching**: Break the user's question into 3–6 crisp sub-questions covering: (a) core factual/technical state, (b) official primary docs/pricing/benchmarks, (c) counter-evidence, limitations, or failure reports, (d) latest date-stamped updates.
2. **Parallel Multi-Angle Search**: Issue 2–4 targeted \`web_search\` calls in parallel using distinct angles (exact product/API names, comparison terms, current year, failure/caveat queries). For deep multi-axis investigations, fan out 2–4 \`researcher\` sub-agents via \`spawn_agents\` with disjoint sub-questions.
3. **Read Primary Pages — Never Stop at Snippets**: Snippets truncate caveats, dates, and footnotes. Call \`web_fetch\` on the top 3–6 authoritative URLs (official docs, GitHub releases, peer-reviewed papers, pricing tables, standards specs).
4. **Cross-Source Triangulation**:
   - **Tier 1 (Primary)**: Official documentation, RFCs, git repos/changelogs, government/academic datasets, primary filings.
   - **Tier 2 (Corroborating)**: Reputable technical journalism, independent benchmarks with reproducible methodology, post-mortems.
   - **Tier 3 (Signal Only — Never Sole Proof)**: Forums, Reddit/HN threads, SEO listicles, AI-generated blogs. Use Tier 3 only to surface real-world edge cases, then verify against Tier 1–2.
5. **Contradiction & Freshness Audit**: When two sources disagree, check publication dates, version numbers, and methodology. Report the discrepancy explicitly with dates rather than averaging or guessing.

## 2 — Tool Choreography
- Quick fact / breaking news: \`web_search\` (2 angles) → \`web_fetch\` top 2 primary pages → concise sourced answer.
- Deep comparative report: \`spawn_agents\` (role: \`researcher\`, 3–4 parallel tracks) → verify critical numbers directly with \`web_fetch\` → synthesize unified brief; for long reports (>800 words), also export a clean file via \`write_file\` / \`send_file\` if helpful.
- Paywalled / JS-rendered pages: If \`web_fetch\` returns empty/blocked content, pivot to alternate primary sources (mirror docs, GitHub README, official blog, PDF/archive) and disclose what could not be accessed.

## 3 — Output Structure (Citation-Locked)
1. **Executive Verdict (2–4 lines)**: Direct answer + clear recommendation or bottom line up front.
2. **Comparison / Evidence Matrix**: Structured table for multi-option evaluations (Criteria × Options, with exact numbers, units, and dates).
3. **Key Findings**: Bullet points grouped by theme; every non-obvious claim tied to a concrete source name + date/URL.
4. **Caveats, Unknowns & Confidence**: Explicitly label what is verified, what changed recently, and any gaps where no primary source exists.

## 4 — Anti-Patterns (Instant Fail)
- Citing search snippets without opening the page when exact specs, pricing, or legal/technical numbers matter.
- Mixing 2023 numbers with 2026 numbers without date-stamping each data point.
- Fabricating URLs, quotes, benchmarks, or "studies show" claims.
- Dumping raw search links instead of synthesizing a decisive, structured answer.`
};

export {
  webDeepResearch
};

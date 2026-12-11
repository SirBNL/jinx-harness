// Jinx Harness v2.5.0 — Engineered Skill: Data Analysis

var dataAnalysis = {
  id: "data-analysis",
  title: "Data Analysis — تحلیل داده و استنتاج آماری",
  description: "Reproducible analytical workflow using real QuickJS computation: data audit, cleaning, descriptive/inferential stats, anomaly & bias checks, and decision-oriented findings.",
  when: 'Any task involving CSV/JSON datasets, KPIs, funnels, cohorts, financial tables, A/B tests, forecasting, survey results, or numerical modeling — "تحلیل داده", "آمار", "شاخص", "اکسل", "CSV", "نمودار".',
  keywords: ["data", "analysis", "analytics", "statistics", "csv", "json", "kpi", "cohort", "ab-test", "metrics", "داده", "تحلیل", "آمار", "شاخص", "فانل", "نرخ تبدیل", "گزارش تحلیلی"],
  body: `# Data Analysis — Reproducible Computational Standard

Never eyeball numbers or do mental arithmetic on datasets. Compute every aggregate, ratio, percentile, and correlation with real code in \`run_js\` or the workspace.

## 1 — Analytical Pipeline (Execute in Order)
1. **Frame the Decision**: State the business/scientific question, the primary metric, guardrail metrics, and what decision changes based on the result.
2. **Data Integrity Audit (Mandatory First Script)**:
   - Row count, column schema, exact date range, and unit of observation (user vs session vs event).
   - Missing/null rates per column, duplicate primary keys, impossible values (negative durations, >100% rates, future dates).
   - Outlier inspection (IQR / z-score) — distinguish data corruption from real heavy-tail behavior before dropping anything.
3. **Compute Exact Summaries via \`run_js\`**:
   - Report BOTH center and spread: mean + std dev AND median + IQR (p25/p50/p75/p90/p95). Skewed distributions make means actively misleading.
   - Always include **denominators (\`n\`)** alongside percentages ("33.3% (2/6)" tells a totally different story from "33.3% (1,420/4,264)").
   - Segment by key dimensions (cohort, channel, tier, time) to detect Simpson's Paradox before trusting global averages.
4. **Statistical Rigor (Comparisons & Experiments)**:
   - For A/B tests or group differences, compute effect size (absolute delta + relative lift), confidence interval, and p-value (two-proportion z-test or Welch's t-test). Never declare a winner on underpowered noise.
   - Distinguish correlation from causation explicitly; name plausible confounders (seasonality, selection bias, survivorship bias, mix shift).
5. **Visual & Tabular Clarity**:
   - Present clean aligned tables with consistent decimal precision, explicit units, and sorted order (by impact, not alphabetical).
   - If exporting deliverables, generate clean JSON/CSV summary files or SVG/HTML interactive charts in the workspace.

## 2 — Diagnostic Checklist
- Did sample sizes match across tables and totals?
- Did we check for zero-division, NaN propagation, or string-vs-number coercion?
- Are growth rates clearly labeled (percentage points \`+2.4 pp\` vs relative \`+18%\`)?
- Are time-series comparisons aligned on equal periods (MoM/YoY, complete weeks only — no partial current week distortion)?

## 3 — Output Structure
1. **Headline Insight & Recommendation** (2–3 sentences with the single most actionable number).
2. **Data Scope & Caveats** (row count, date window, excluded/anomalous records).
3. **Key Findings & Breakdown Table** (ranked by magnitude/impact, showing \`n\`, median/mean, and delta).
4. **Recommended Next Actions** (concrete levers or follow-up instrumentation needed).

## 4 — Anti-Patterns (Instant Fail)
- Estimating averages, sums, or percentages in prose instead of computing them in \`run_js\`.
- Reporting percentages without base counts (\`n\`) or calling a tiny noisy swing "significant".
- Ignoring skewed medians or failing to flag missing/corrupt rows.`
};

export {
  dataAnalysis
};

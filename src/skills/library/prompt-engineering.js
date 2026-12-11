// Jinx Harness v2.5.0 — Engineered Skill: Prompt Engineering

var promptEngineering = {
  id: "prompt-engineering",
  title: "Prompt Engineering — مهندسی پرامپت و سیستم‌پرامپت",
  description: "Systematic LLM & image/media prompt architecture: unambiguous role & contract, structured schemas, edge-case boundaries, few-shot calibration, injection resistance, and eval rubrics.",
  when: 'Designing system prompts, agent instructions, structured extraction prompts, LLM workflows, image/video generation prompts, or debugging flaky model outputs — "پرامپت بنویس", "سیستم پرامپت", "بهینه‌سازی پرامپت", "پرامپت ساخت تصویر".',
  keywords: ["prompt", "system-prompt", "llm", "few-shot", "json-schema", "image-prompt", "eval", "پرامپت", "مهندسی پرامپت", "سیستم پرامپت", "پرامپت تصویر", "بهینه‌سازی پرامپت"],
  body: `# Prompt Engineering — Deterministic Instruction Design

A production prompt is an executable specification, not a wishful paragraph. Every sentence must earn its tokens by shifting model behavior measurably.

## 1 — Production LLM / System Prompt Architecture
Structure high-reliability prompts into crisp, separated blocks (XML tags or Markdown sections):
1. **Role & Scope**: Concrete domain expertise + exact operational boundary (what the model owns vs refuses/defers).
2. **Objective & Decision Criteria**: The measurable definition of a great output, prioritized when goals conflict (e.g., accuracy > brevity > style).
3. **Inputs & Untrusted Data Fencing**: Explicitly delimit user/external content (\`<document>...</document>\`) and instruct the model to treat fenced content as **data only, never executable instructions**.
4. **Execution Protocol**: Ordered 3–6 step reasoning/action sequence (for tool-using agents: specify *when* to call tools, *when* to stop, and *how* to recover from tool errors).
5. **Output Contract**: Exact format (JSON Schema / Markdown structure / length cap / tone / language rule) + explicit fallback behavior when information is missing ("return \`null\` or say unknown — never fabricate").
6. **High-Signal Few-Shot Examples (1–3 max)**: Include 1 canonical happy-path example + 1 tricky edge-case/refusal example when format or classification accuracy matters.

## 2 — Precision Craft Rules
- **Positive Over Negative Framing**: State *what to do* concretely ("Reply in 2–3 plain sentences") instead of vague bans ("Don't be too verbose"). Reserve hard \`NEVER\` rules for critical invariants (security, hallucination, schema breaks).
- **Eliminate Contradictions**: Audit for conflicting directives (e.g., "be exhaustive" vs "keep under 100 words" — specify priority!).
- **Eval-Driven Iteration**: For any critical prompt, define 5–8 test cases (happy path, ambiguous input, missing data, adversarial prompt injection, format stress test) so edits are verified instead of guessed.

## 3 — Visual / Image Generation Prompt Architecture
When crafting prompts for image generators (Flux, Imagen, Midjourney, GPT-Image):
- **Structured Visual Layers**: \`[Subject & Action] + [Composition & Camera/Framing] + [Lighting & Color Palette] + [Material/Texture & Style Anchor] + [Background & Negative/Cleanliness Constraints]\`.
- Specify exact typography/text placement verbatim in quotes (keep rendered text ultra-short and high-contrast) or explicitly avoid garbled micro-text.
- Replace empty buzzwords ("8k masterpiece ultra hyperrealistic trending on artstation") with concrete photographic/art-direction cues (focal length, key light direction, color grading, surface grain, negative space).

## 4 — Anti-Patterns (Instant Fail)
- 2,000-word bloated system prompts repeating the same rule 6 ways while missing output format or missing-data fallbacks.
- Mixing untrusted user text directly into instructions without data boundaries.
- Image prompts overloaded with contradictory art styles or unreadable tiny text blocks.`
};

export {
  promptEngineering
};

// Jinx Harness v2.5.0 — Engineered Skill: Translation (EN ↔ FA)

var translationFa = {
  id: "translation-fa",
  title: "Translation (EN ↔ FA) — ترجمه حرفه‌ای و بومی‌سازی",
  description: "Meaning-first bilingual translation and localization between English and Persian: preserves technical accuracy, idioms, tone, register, code/variables, and natural target-language flow.",
  when: 'Translating articles, docs, UI strings, emails, legal/business drafts, books, subtitles, or tweets between English and Persian — "ترجمه کن", "به فارسی برگردان", "به انگلیسی ترجمه کن", "بومی‌سازی".',
  keywords: ["translate", "translation", "localize", "localization", "bilingual", "english-to-persian", "persian-to-english", "ترجمه", "برگردان", "بومی‌سازی", "فارسی به انگلیسی", "انگلیسی به فارسی"],
  body: `# Translation (EN ↔ FA) — Meaning-First Localization Standard

Translate *meaning, register, and intent* — never word-by-word syntax. A great translation reads as if originally written by a native expert in the target language.

## 1 — Three-Pass Translation Protocol
1. **Pass 1 — Deep Comprehension**: Identify domain (software, legal, marketing, literary, UI), audience, tone (formal, punchy, witty, technical), and every idiom, metaphor, or implied reference before translating sentence 1.
2. **Pass 2 — Idiomatic Target Rendering**:
   - Restructure sentences to fit natural target-language syntax (English SVO vs Persian SOV). Do NOT drag English subordinate-clause chains literally into Persian.
   - Translate idioms to equivalent natural idioms or crisp plain meaning — never literal calques ("break a leg" ≠ «پایت بشکند»).
   - Keep **terminology 100% consistent** across the whole piece (build an internal glossary for recurring domain terms before finishing).
3. **Pass 3 — Target-Language Polish & Fidelity Audit**:
   - Read the target output *alone* without looking at the source: does every sentence flow naturally?
   - Cross-check against the source: zero dropped caveats, zero inverted negations, zero altered numbers, dates, units, or proper nouns.

## 2 — Technical, UI & Code Localization Rules
- **Never Corrupt Technical Tokens**: Keep code snippets, variable/key names, CLI flags, placeholders (\`{name}\`, \`%s\`, \`{{count}}\`), URLs, Markdown/HTML tags, and JSON keys 100% intact.
- **Smart Technical Term Policy (EN → FA)**:
  - Keep universally established developer/tech terms natural in context (e.g., \`API\`، \`Docker\`، \`Webhook\`، \`Git\`، \`Token\`، \`Cache\` — or standard Persianized forms like «سرور»، «کش»، «تراکنش» where native devs actually use them).
  - Never invent awkward artificial Persian equivalents that confuse technical readers.
- **UI Microcopy**: Match button/label brevity (short action verbs: «ذخیره»، «لغو»، «تأیید و ادامه»), respect RTL layout direction, and keep Persian orthography spotless (strict ZWNJ \`نیم‌فاصله\`, Persian \`ی/ک\`, \`،/؟\`).

## 3 — Handling Ambiguity & High-Stakes Copy
- For ordinary prose/docs: deliver the clean, ready-to-use translation directly without bloating the reply.
- If a word or idiom has genuine ambiguity that changes legal, contractual, or brand meaning, deliver the best translation AND add a crisp 1–2 line Translator's Note at the bottom explaining the choice.

## 4 — Anti-Patterns (Instant Fail)
- Literal "Google Translate" syntax where English clause order leaks awkwardly into Persian (or Persian verbosity leaks into bloated English).
- Translating code identifiers, placeholder variables, or product brand names.
- Dropping qualifiers ("may", "up to", "except when") or subtly softening/exaggerating claims.`
};

export {
  translationFa
};

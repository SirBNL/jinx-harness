// Jinx Harness v2.5.0 — Engineered Skill: Persian Writing & Orthography

var persianWriting = {
  id: "persian-writing",
  title: "Persian Writing — نگارش و ویراستاری معیار فارسی",
  description: "Publication-grade Persian orthography, style, and editing: strict ZWNJ (نیم‌فاصله) precision, Persian punctuation & numerals, natural Persian syntax (zero English calques), and calibrated register.",
  when: 'Writing, editing, or polishing any Persian text: official letters, articles, UI microcopy, marketing copy, reports, or book chapters — "ویرایش متن فارسی", "نگارش رسمی", "متن تمیز فارسی", "بازنویسی فارسی".',
  keywords: ["persian", "farsi", "orthography", "editing", "zwnj", "copywriting-fa", "فارسی", "نگارش", "ویرایش", "ویراستاری", "نیم‌فاصله", "بازنویسی", "متن فارسی", "رسمی"],
  body: `# Persian Writing — Publication-Grade Orthography & Style

Write Persian that reads as if crafted by a master Persian editor — crisp, rhythmic, idiomatic, and orthographically spotless.

## 1 — Strict Orthography Rules (نیم‌فاصله و رسم‌الخط معیار)
- **ZWNJ (نیم‌فاصله \`\\u200c\`) — Mandatory Locations**:
  - Verb prefix \`می‌\` / \`نمی‌\`: \`می‌شود\`، \`نمی‌توانم\`، \`می‌نویسم\` (NEVER \`میشود\` or \`می شود\`).
  - Plural suffix \`ها\` / \`های\`: \`فایل‌ها\`، \`ابزارهای\`، \`پروژه‌ها\` (attach without space after non-joining letters like \`کتاب‌ها\` — always use ZWNJ consistently for clean word boundaries).
  - Suffixes \`تر\` / \`ترین\`، \`ام\` / \`ای\` / \`است\` / \`ایم\` / \`اید\` / \`اند\` after silent \`ه\`: \`بهتر\` / \`بزرگ‌تر\`، \`نوشته‌ام\`، \`آماده‌ای\`، \`خانه‌اش\`.
  - Compounds & \`ی\` of neshaneh: \`برنامه‌نویسی\`، \`هوش‌مصنوعی\` (or \`هوش مصنوعی\` when standard ezafe), \`راه‌حل\`، \`همه‌چیز\`، \`به‌صورت\` / \`به صورت\` (pick one convention per document and keep it 100% consistent).
- **Persian Glyph & Punctuation Hygiene**:
  - Always use Persian \`ی\` (U+06CC) and \`ک\` (U+06A9) — NEVER Arabic \`ي\` / \`ك\`.
  - Always use Persian punctuation: \`،\` (ویرگول)، \`؛\` (نقطه‌ویرگول)، \`؟\` (علامت سؤال) with **no space before** and **one space after**.
  - Use Persian digits (\`۰۱۲۳۴۵۶۷۸۹\`) in prose and editorial copy; keep Latin ASCII digits inside code, URLs, versions (\`v2.5\`), CLI commands, and technical identifiers.
  - Use \`«...»\` (گیومه) for quotations in formal Persian prose.

## 2 — Syntax & Anti-Translationese (دوری از ترجمه‌زدگی)
- **Kill English Calques**:
  - Replace «مورد استفاده قرار می‌گیرد» → «به‌کار می‌رود» یا «استفاده می‌شود».
  - Replace «انجام دادن یک بررسی» → «بررسی کردن».
  - Replace «در پایان روز» → «در نهایت» یا «سرِ جمع».
  - Replace «روی این موضوع کار می‌کند» (when unnatural) → «این کار را انجام می‌دهد / پیگیری می‌کند».
  - Replace bloated passive chains («توسط سیستم پردازش گردید») with active, crisp verbs («سیستم آن را پردازش کرد»).
- **Tighten Verbosity**: Delete empty padding («شایان ذکر است که»، «لازم به توضیح است که»، «به عنوان یک نکته مهم باید گفت که»). Start directly with the substance.

## 3 — Register Calibration
Match register cleanly without mixing levels in the same sentence:
- **رسمی / اداری / دانشگاهی**: Standard written verbs («می‌شود»، «خواهد بود»), polite precision, zero colloquial contractions.
- **حرفه‌ای صمیمی (وب، محصول، کانال فناوری)**: Natural standard prose or light conversational polish — crisp, modern, human, never stiff bureaucracy and never messy slang.
- **محاوره‌ای (چت، دیالوگ، سناریو)**: Natural spoken verbs («می‌شه»، «نمی‌تونه»، «بذار») kept consistent throughout.

## 4 — Anti-Patterns (Instant Fail)
- Mixing \`می شود\`، \`میشود\`، و \`می‌شود\` in the same paragraph.
- Robotic translated Persian with passive overload and English punctuation (\`,\` and \`?\`).
- Over-purism with artificial archaic equivalents when a universal technical term (like \`API\`، \`سرور\`، \`کد\`، \`کامپایل\`) is far clearer to the reader.`
};

export {
  persianWriting
};

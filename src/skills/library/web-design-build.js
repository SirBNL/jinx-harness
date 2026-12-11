// Jinx Harness v2.5.0 — Engineered Skill: Web Design & Build

var webDesignBuild = {
  id: "web-design-build",
  title: "Web Design & Build — ساخت وبسایت و لندینگ پروداکشن",
  description: "End-to-end production website and landing page builder: editorial visual direction, semantic HTML5, responsive CSS architecture, zero-dependency interactive JS, SEO/OG metadata, and runnable workspace packaging.",
  when: 'Building a complete website, landing page, portfolio, product showcase, interactive web tool, or static web app — "سایت بساز", "لندینگ پیج", "صفحه وب", "پورتفولیو", "HTML/CSS بساز".',
  keywords: ["website", "landing", "webpage", "html", "css", "portfolio", "site", "web-build", "سایت", "وبسایت", "لندینگ", "صفحه وب", "پورتفولیو", "طراحی سایت"],
  body: `# Web Design & Build — Production Web Craft

Build websites that look intentionally art-directed by a senior product studio — fast, responsive, accessible, and completely functional out of the box.

## 1 — Pre-Build Aesthetic & Structural Plan (Internal)
Before writing files, commit to:
- **Brand Persona & Palette**: 1 cohesive visual identity (e.g., Editorial Paper, Precision Obsidian, Warm Atelier, Swiss Technical) defined cleanly via CSS custom properties in \`:root\`.
- **Page Narrative (Above-the-Fold Discipline)**:
  1. Compact single-row navigation (brand mark + max 4–5 links + 1 primary CTA; clean mobile drawer).
  2. High-impact hero that fits comfortably inside a \`1440×900\` desktop viewport — crisp value proposition, concrete visual centerpiece (interactive preview, bespoke inline SVG diagram, or real data view), and unmistakable CTA.
  3. 3–5 purposeful sections with varied rhythms (asymmetric split, bento/feature showcase, interactive proof/calculator, social proof or specs, crisp footer). Never repeat the same 3-column card grid back to back.
- **Language & Direction**: For Persian sites, set \`<html lang="fa" dir="rtl">\`, load Vazirmatn font (with graceful system fallbacks), and use CSS logical properties throughout.

## 2 — File Architecture (Workspace Project)
Use \`project_create\` + \`write_files\` with clean separation (or single self-contained \`index.html\` only if the user explicitly requests one file):
- \`index.html\` — semantic landmarks (\`<header>\`, \`<nav>\`, \`<main>\`, \`<section>\`, \`<footer>\`), full \`<title>\`, \`<meta name="description">\`, OpenGraph tags, viewport meta.
- \`styles.css\` — CSS reset, \`:root\` design tokens (colors, type scale, radii, shadows, spacing), fluid typography (\`clamp()\`), responsive Grid/Flexbox breakpoints (\`375px\`, \`768px\`, \`1280px\`), \`prefers-reduced-motion\` support.
- \`app.js\` — progressive-enhancement vanilla JS (mobile nav toggle, smooth accessible tabs/accordions/calculators, form validation with inline feedback, keyboard ESC handling). Zero dead buttons or \`alert()\`.

## 3 — Technical & Visual Craft Rules
- **Bespoke Visuals**: Craft crisp inline SVG illustrations, architectural diagrams, or realistic product UI mockups instead of broken external image URLs or ugly placeholder boxes.
- **Zero Layout Shift / Overflow**: Enforce \`box-sizing: border-box\`, \`max-width: 100%\` on media, \`overflow-x: clip\`, and test mental/computed dimensions across mobile \`375px\` and desktop \`1440px\`.
- **Real Micro-Interactions**: Subtle 150–220ms cubic-bezier transitions on hover/focus, working interactive widgets (pricing toggle, live filter, FAQ accordion, copy-to-clipboard with feedback), and accessible \`aria-expanded\`/\`aria-live\` states.
- **Validation**: Verify JS logic with \`check_syntax\` (and unit tests for any calculator/state logic), ensure all internal IDs/hrefs/selectors match between HTML, CSS, and JS, then export via \`export_project\`.

## 4 — Anti-Patterns (Instant Fail)
- Broken external image links, \`lorem ipsum\` filler, or "Feature 1 / Feature 2 / Feature 3" placeholder copy.
- Buttons or forms that do nothing when clicked.
- Horizontal scrollbar on mobile or cramped hero pushing the CTA below the fold.
- Overused neon purple gradients and floating glassmorphism blobs on every section.`
};

export {
  webDesignBuild
};

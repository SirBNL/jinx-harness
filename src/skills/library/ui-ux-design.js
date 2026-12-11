// Jinx Harness v2.5.0 — Engineered Skill: UI/UX Design

var uiUxDesign = {
  id: "ui-ux-design",
  title: "UI/UX Design — معماری تجربه و رابط کاربری",
  description: "Production design system & UX architecture: clear visual hierarchy, deliberate typography, disciplined color tokens, full interaction states, RTL/LTR mastery, and WCAG AA accessibility.",
  when: 'Designing interfaces, wireframes, component systems, design critiques, user flows, onboarding, dashboards, or visual restyles — "طراحی رابط کاربری", "UX", "UI", "دیزاین سیستم", "وایرفریم", "بهبود ظاهر".',
  keywords: ["ui", "ux", "design", "wireframe", "layout", "typography", "color", "accessibility", "rtl", "design-system", "طراحی", "رابط کاربری", "تجربه کاربری", "دیزاین", "ظاهر", "زیبایی"],
  body: `# UI/UX Design — Principal Design Systems Craft

Great interfaces feel inevitable, calm, and unmistakably tailored to their domain — never generic template slop.

## 1 — Information Architecture & User Flow First
1. **Jobs-to-Be-Done**: Define the primary user goal per screen before picking colors. Every screen gets ONE unmistakable primary action and at most 1–2 secondary actions.
2. **Progressive Disclosure**: Show only what is needed for the current step. Move secondary settings, advanced filters, and destructive actions into drawers, expandable rows, or contextual menus.
3. **Friction Audit**: Count clicks/taps to first value. Eliminate redundant confirmation modals (prefer inline undo), fake empty wrappers, and form fields that can be inferred or defaulted.

## 2 — Visual System Constitution
- **Color Discipline (60 / 30 / 10)**:
  - 60% neutral canvas/surfaces (warm off-white \`#FAFAF9\` or deep tinted ink \`#0B0F17\` — avoid harsh sterile \`#FFFFFF\`/\`#000000\` pairs).
  - 30% structural borders, muted labels, and subtle surface elevation (at most 3 surface tiers).
  - 10% single intentional brand accent + semantic tokens (success, warning, danger). Never use generic purple-cyan AI gradients.
- **Typography & Rhythm**:
  - Pair a distinctive display/heading voice with a high-legibility body font (for Persian/RTL: Vazirmatn / IRANYekan / Peyda with \`line-height: 1.75\` and tabular numerals \`font-variant-numeric: tabular-nums\` for data).
  - Strict type scale (max 4–5 active sizes per view), readable measure (\`55–72ch\` for prose), and an 8px spacing grid (\`4, 8, 12, 16, 24, 32, 48, 64\`).
- **Layout Restraint**:
  - **No Card-Inside-Card Slop**: Use whitespace, subtle 1px hairline rules, and typographic hierarchy instead of wrapping every metric in a shadowed box.
  - **Zero-Pill Clutter**: Do not scatter status badges/chips across every heading or card. Reserve pills for real filter tokens or genuine live status indicators.

## 3 — Complete State Matrix (Design All 5 States)
Never design only the ideal populated state. Specify or implement all five:
1. **Empty**: Clear explanation + single actionable CTA to create the first item.
2. **Loading**: Layout-matched skeletons or subtle inline progress (never jarring full-page spinners).
3. **Populated (Normal + Dense)**: Test with realistic long titles, Persian+English mixed strings, 0 values, and 100+ items.
4. **Error**: Plain-language reason + concrete recovery action right next to the failure.
5. **Disabled / Permission-Gated**: Explain *why* unavailable instead of silently dead buttons.

## 4 — Accessibility & RTL Engineering
- **Contrast**: Minimum WCAG AA (\`>= 4.5:1\` body text, \`>= 3:1\` large text & interactive borders).
- **Targets & Keyboard**: Minimum \`44×44px\` touch targets, visible \`:focus-visible\` rings, logical tab order, ESC closes modals/drawers.
- **RTL Native**: Use CSS logical properties (\`margin-inline-start\`, \`padding-inline\`, \`text-align: start\`), mirror directional arrows/chevrons, keep code/URLs/phone numbers \`dir="ltr"\`.

## 5 — Anti-Patterns (Instant Fail)
- Generic SaaS hero + 3 identical icon cards + rainbow gradient buttons.
- Wall of 12 equal-weight buttons with no visual hierarchy.
- Tiny gray-on-gray text (\`<12px\` or failing contrast) and unaligned baselines.`
};

export {
  uiUxDesign
};

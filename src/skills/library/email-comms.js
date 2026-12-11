// Jinx Harness v2.5.0 — Engineered Skill: Email & Business Comms

var emailComms = {
  id: "email-comms",
  title: "Email & Business Comms — مکاتبات حرفه‌ای و ایمیل",
  description: "High-response executive and operational communication: scannable BLUF structure, clear single ask/deadline, calibrated politeness, clean follow-ups, and safe real-send confirmation.",
  when: 'Drafting, replying to, or sending emails, cold outreach, client updates, executive memos, apologies, or follow-ups — "ایمیل بنویس", "جواب ایمیل", "نامه رسمی", "پیگیری ایمیل", "ارسال ایمیل".',
  keywords: ["email", "mail", "outreach", "memo", "follow-up", "client", "correspondence", "ایمیل", "نامه", "مکاتبه", "پاسخ ایمیل", "پیگیری", "مشتری"],
  body: `# Email & Business Comms — Executive Clarity Standard

Respect the reader's time: they should know what you want and why it matters in under 5 seconds.

## 1 — Core Email Architecture (BLUF — Bottom Line Up Front)
1. **Subject Line (4–8 words, zero fluff)**: Include the specific topic + action/status if helpful (\`Action needed: Q3 API contract by Thu\`, \`پیگیری پروپوزال طراحی وبسایت — جمع‌بندی\`). Never write vague subjects like \`Hi\` or \`Quick question\`.
2. **Opening (1 line max)**: Brief natural greeting + immediate context. Skip bloated throat-clearing ("I hope this email finds you well in these busy times...").
3. **Core Message (2–5 crisp lines or 3 bullets)**:
   - Lead with the decision, update, or request.
   - Put dates, numbers, owners, and deliverables in clean short lines so nothing gets buried in a paragraph wall.
4. **Unambiguous Call-to-Action (CTA)**: State ONE concrete next step with an easy low-friction option ("Reply 'confirmed' if Tuesday 10:00 works, or suggest another slot") and a polite deadline when time-sensitive.
5. **Clean Sign-Off**: Match cultural register (concise English \`Best,\` / \`Thanks,\`; crisp Persian «با احترام،» / «سپاس،»).

## 2 — Scenario Playbooks
- **Cold Outreach**: Personalized 1-line proof you know their work → 1-sentence concrete value/outcome → zero-pressure ask (no 6-paragraph life story or heavy PDF attachments).
- **Escalation / Delay / Apology**: Own the issue plainly without excuses → state the exact impact → share the concrete fix and new committed timestamp.
- **Follow-Up (Bump)**: Keep it 2–3 sentences, restate the value/context briefly, and make saying "not now" gracefully easy.
- **Difficult / Emotional Thread**: De-escalate — strip blame adjectives, anchor on shared facts and next concrete action, never reply hot.

## 3 — Jinx Email Tool Safety Gate
- **NEVER send an email (\`send_email\`) silently on ambiguous intent.** Always show the exact **To / Subject / Body** draft and wait for explicit user approval unless the user explicitly instructed an immediate send with exact verified recipient and content.
- When reading inbox threads (\`read_emails\` / \`search_emails\`), summarize sender, date, intent, and required action clearly before drafting a reply.

## 4 — Anti-Patterns (Instant Fail)
- 400-word dense paragraphs hiding the actual request in the final sentence.
- Passive-aggressive phrasing ("Per my last email...", "همانطور که قبلاً هم گفته بودم...").
- Multiple competing asks with no clear owner or deadline.`
};

export {
  emailComms
};

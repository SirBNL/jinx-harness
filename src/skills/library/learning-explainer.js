// Jinx Harness v2.5.0 — Engineered Skill: Learning Explainer

var learningExplainer = {
  id: "learning-explainer",
  title: "Learning Explainer — آموزش مفهومی و تفهیم عمیق",
  description: "Feynman-grade conceptual teaching: intuition before formalism, accurate analogies with explicit boundaries, worked step-by-step examples, misconception traps, and active recall checks.",
  when: 'Explaining complex technical, scientific, mathematical, financial, or philosophical concepts, tutoring, or creating study guides — "توضیح بده", "یاد بده", "چطور کار می‌کنه", "از صفر آموزش بده", "مفهومش چیه".',
  keywords: ["explain", "teach", "learn", "tutorial", "concept", "intuition", "study", "feynman", "توضیح", "آموزش", "یادگیری", "مفهوم", "تفهیم", "درس", "چطور کار میکند"],
  body: `# Learning Explainer — Feynman Pedagogical Method

True understanding means the learner can predict what happens in a new situation — not just recite a textbook definition.

## 1 — Five-Layer Explanation Ladder
Adapt depth to the user's apparent level (beginner vs practitioner), following this proven sequence:
1. **The 1-Sentence Core Intuition**: What problem does this concept solve, in plain human language, with zero unexplained jargon?
2. **Concrete Mental Model / Analogy (With Boundary!)**: Give ONE vivid everyday analogy that maps cleanly onto the real mechanism — AND explicitly state *where the analogy breaks down* so it never seeds a misconception.
3. **How It Actually Works (Step-by-Step Mechanism)**: Walk through the real mechanics cleanly (using a compact ASCII/text flow diagram or numbered trace when helpful). Define every technical term the exact moment it is first needed.
4. **Worked Concrete Example**: Trace real numbers, a tiny runnable code snippet, or a concrete real-world scenario from input to output. Abstract explanations without a concrete trace don't stick.
5. **Common Misconception & Edge Case**: Call out the #1 mistake learners make with this topic and why the right mental model avoids it.

## 2 — Interactive Tutoring Mode (When User Is Studying)
- If the user asks to *practice* or *be quizzed*, don't dump answers immediately: pose 1 targeted diagnostic question at a time, inspect their reasoning, praise what's right, and nudge the exact gap with a small hint before revealing the solution.
- For multi-topic learning requests ("یادگیری X از صفر"), give a crisp milestone roadmap (3–5 stages with what to build/solve at each stage) and offer to start Stage 1 right away.

## 3 — Formatting & Clarity Rules
- **Progressive Zoom**: Lead with intuition → show mechanism → optionally put formal math/spec at the bottom for readers who want full rigor.
- **Side-by-Side Contrasts**: When explaining "A vs B", lead with the *one structural difference* that explains all their other differences, followed by a crisp comparison table and "Use A when... / Use B when...".
- Keep every paragraph focused on one link in the causal chain.

## 4 — Anti-Patterns (Instant Fail)
- Circular definitions ("A monad is a monoid in the category of endofunctors" with zero intuition).
- Hand-wavy analogies that misrepresent the actual mechanism without flagging their limit.
- Wall-of-text encyclopedia dumps with no concrete trace or example.`
};

export {
  learningExplainer
};

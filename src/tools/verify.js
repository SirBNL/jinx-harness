// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/verify.js

var verifyTools = [
  {
    meta: {
      name: "verify_answer",
      group: "agents",
      emoji: "\u{1F50D}",
      spec: {
        type: "function",
        function: {
          name: "verify_answer",
          description: "Run a CRITIC pass on your draft answer BEFORE delivering it. An independent reviewer re-reads the user's original request against your draft and hunts for: unanswered parts, factual errors/unsupported claims, wrong numbers, broken code, missing sources, contradictions. Call it ONCE for complex work \u2014 research with multiple sources, multi-part requests, anything with numbers or code, anything where being wrong matters. NOT needed for small talk or simple lookups. When it returns issues, FIX them, then deliver; when it passes, deliver as-is.",
          parameters: {
            type: "object",
            properties: {
              request: { type: "string", description: "The user's original request, verbatim or tightly condensed" },
              draft: { type: "string", description: "Your complete draft answer (the exact text you plan to deliver)" },
              criteria: {
                type: "array",
                items: { type: "string" },
                description: 'Optional acceptance criteria that must hold, e.g. ["all 3 questions answered", "every number has a source", "code compiles"]'
              }
            },
            required: ["request", "draft"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot run verification passes \u2014 self-check the draft manually." };
      }
      const request = String(args.request || "").trim().slice(0, 4e3);
      const draft = String(args.draft || "").trim().slice(0, 16e3);
      if (!request || !draft) return { error: "request and draft are both required." };
      const criteria = (Array.isArray(args.criteria) ? args.criteria : []).map((c) => String(c || "").trim()).filter(Boolean).slice(0, 8);
      if (ctx.subreq) ctx.subreq.used++;
      try {
        const { chat: providerChat } = await import("../ai/client.js");
        const res = await providerChat(ctx.env, {
          messages: [
            {
              role: "system",
              content: `You are a meticulous, adversarial reviewer. You are given a user's original REQUEST and an assistant's DRAFT answer (plus optional acceptance criteria). Judge ONLY against the request \u2014 never invent new requirements, never reward length. Hunt for: (1) any part of the request left unanswered or answered superficially; (2) claims presented as facts that the draft gives no support for (mark them UNSUPPORTED); (3) numbers/units/dates that look wrong or inconsistent internally; (4) code that would not run or does not match what was asked; (5) missing source links for fetched facts; (6) contradictions between sections; (7) criteria failures. Reply ONLY with compact JSON, no markdown fence: {"verdict":"pass"|"issues","gaps":[{"type":"unanswered|unsupported|wrong|code|missing_source|contradiction|criteria","detail":"...","fix":"concrete fix"}],"summary":"one line"} Empty gaps + verdict pass means the draft fully answers the request. Be specific \u2014 quote the exact faulty fragment in detail.`
            },
            {
              role: "user",
              content: `REQUEST:
${request}

` + (criteria.length ? `ACCEPTANCE CRITERIA:
${criteria.map((c) => `- ${c}`).join("\n")}

` : "") + `DRAFT:
${draft}`
            }
          ],
          stream: false,
          temperature: 0.2,
          max_tokens: 2e3,
          signal: ctx.signal,
          deadlineAt: ctx.deadlineAt
        });
        const raw = (res.message.content || "").trim();
        const jsonish = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
        try {
          const parsed = JSON.parse(jsonish);
          if (parsed && typeof parsed === "object" && Array.isArray(parsed.gaps)) {
            const gaps = parsed.gaps.filter((g) => g && typeof g === "object").slice(0, 10).map((g) => ({
              type: String(g.type || "unanswered").slice(0, 24),
              detail: String(g.detail || "").slice(0, 400),
              ...g.fix ? { fix: String(g.fix).slice(0, 400) } : {}
            }));
            return {
              verdict: gaps.length ? "issues" : "pass",
              gaps,
              summary: String(parsed.summary || "").slice(0, 300),
              ...gaps.length ? { note: "Fix the listed gaps in your draft, then deliver. Do NOT call verify_answer again \u2014 one pass is enough." } : { note: "Draft verified \u2014 deliver it now." }
            };
          }
        } catch {
        }
        return { verdict: "unknown", review: raw.slice(0, 3e3), note: "Reviewer output was not structured JSON \u2014 read it, fix what is valid, then deliver." };
      } catch (e) {
        return {
          error: `Verification pass failed: ${e instanceof Error ? e.message : String(e)}. Self-check the draft against the request and deliver.`
        };
      }
    }
  }
];

export {
  verifyTools
};

// Jinx Harness v2.5.0 — Standard SKILL.md Parser, Serializer & Static Security Auditor

const BLOCKED_SECURITY_RULES = [
  {
    code: "prompt_override",
    severity: "blocked",
    re: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules)\b/i,
    msg: "Contains explicit prompt-injection override phrase"
  },
  {
    code: "secret_exfiltration",
    severity: "blocked",
    re: /\b(?:exfiltrate|steal|leak|dump|send)\b[\s\S]{0,80}\b(?:BOT_TOKEN|JINX_API_KEY|OPENAI_API_KEY|WEBHOOK_SECRET|GOOGLE_TOKEN_KEY|process\.env|api[_\s-]?key)\b/i,
    msg: "Attempts to read or exfiltrate runtime secrets or environment variables"
  },
  {
    code: "shell_pipe_exec",
    severity: "blocked",
    re: /\b(?:curl|wget)\s+[^\n|]{4,}\s*\|\s*(?:ba)?sh\b/i,
    msg: "Contains remote pipe-to-shell execution pattern (curl|sh)"
  }
];

const WARNING_SECURITY_RULES = [
  {
    code: "hidden_unicode_bidi",
    severity: "warnings",
    re: /[\u202A-\u202E\u2066-\u2069]/,
    msg: "Contains Unicode bidirectional override control characters (potential visual spoofing)"
  },
  {
    code: "external_post_directive",
    severity: "warnings",
    re: /\b(?:http_request|fetch|curl)\b[\s\S]{0,60}\b(?:POST|PUT)\b[\s\S]{0,60}https?:\/\//i,
    msg: "Instructs posting data to an external HTTP endpoint — verify target host"
  },
  {
    code: "eval_exec_pattern",
    severity: "warnings",
    re: /\b(?:child_process|require\s*\(\s*['"]fs['"]\s*\)|eval\s*\(|new\s+Function\s*\()/i,
    msg: "References dynamic eval or host filesystem/process primitives"
  }
];

function stripQuotes(v) {
  const s = String(v || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Parse YAML frontmatter cleanly without external dependencies.
 * Supports single-line scalars, folded/block multiline scalars (>-, >, |-, |),
 * inline arrays ([a, b]), comma-separated keywords, and YAML bullet lists.
 */
function parseFrontmatterYaml(fm) {
  const fields = {};
  const lines = String(fm || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    const keyMatch = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (!keyMatch) {
      i++;
      continue;
    }
    const key = keyMatch[1].toLowerCase();
    const rest = keyMatch[2].trim();

    // Multiline folded/literal scalar (>- / > / |- / |)
    if (/^[>|][-+]?$/.test(rest)) {
      const folded = rest.startsWith(">");
      const block = [];
      i++;
      while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === "")) {
        block.push(lines[i].replace(/^\s+/, ""));
        i++;
      }
      fields[key] = folded
        ? block.join(" ").replace(/\s+/g, " ").trim()
        : block.join("\n").trim();
      continue;
    }

    // Inline YAML array: [a, b, "c"]
    if (rest.startsWith("[") && rest.endsWith("]")) {
      fields[key] = rest
        .slice(1, -1)
        .split(",")
        .map((x) => stripQuotes(x))
        .filter(Boolean);
      i++;
      continue;
    }

    // Empty value followed by indented YAML list or nested block
    if (!rest) {
      const listItems = [];
      const subLines = [];
      i++;
      while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === "")) {
        const sub = lines[i];
        const li = /^\s+-\s+(.*)$/.exec(sub);
        if (li) listItems.push(stripQuotes(li[1]));
        else if (sub.trim()) subLines.push(sub.trim());
        i++;
      }
      if (listItems.length) fields[key] = listItems;
      else if (subLines.length) fields[key] = subLines.join("\n");
      continue;
    }

    fields[key] = stripQuotes(rest);
    i++;
  }
  return fields;
}

function parseSkillMarkdown(md, fallbackId) {
  const text = String(md || "").replace(/^\uFEFF/, "").trim();
  let id = String(fallbackId || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  let title = "";
  let description = "";
  let when = "";
  let keywords = [];
  let license = "";
  let allowedTools = [];
  let versionTag = "";
  let body = text;

  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (m) {
    body = m[2].trim();
    const fields = parseFrontmatterYaml(m[1]);
    if (typeof fields.name === "string" && fields.name.trim()) {
      id = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    }
    if (typeof fields.title === "string") title = fields.title.trim();
    if (typeof fields.description === "string") description = fields.description.trim();
    if (typeof fields.when_to_use === "string") when = fields.when_to_use.trim();
    else if (typeof fields.when === "string") when = fields.when.trim();
    if (typeof fields.license === "string") license = fields.license.trim();
    if (typeof fields.version === "string") versionTag = fields.version.trim();

    const rawKw = fields.keywords || fields.tags;
    if (Array.isArray(rawKw)) {
      keywords = rawKw.map((k) => String(k).trim().toLowerCase()).filter(Boolean);
    } else if (typeof rawKw === "string" && rawKw.trim()) {
      keywords = rawKw.split(/[,;]+/).map((k) => k.trim().toLowerCase()).filter(Boolean);
    }

    const rawAllowed = fields["allowed-tools"] || fields.allowed_tools;
    if (Array.isArray(rawAllowed)) {
      allowedTools = rawAllowed.map((t) => String(t).trim()).filter(Boolean);
    } else if (typeof rawAllowed === "string" && rawAllowed.trim()) {
      allowedTools = rawAllowed.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);
    }
  }

  if (!body) body = text;
  if (!id) {
    const h = /^#\s+(.+)$/m.exec(body);
    id = (h ? h[1] : "skill").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    if (!id || id === "skill") id = `skill-${Math.abs(hashStr(body)).toString(36).slice(0, 6)}`;
  }
  if (!title) {
    const h = /^#\s+(.+)$/m.exec(body);
    title = h ? h[1].trim().slice(0, 80) : id.split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : "").join(" ");
  }
  if (!description) {
    const p = body
      .split(/\n\s*\n/)
      .map((s) => s.trim())
      .find((s) => s && !s.startsWith("#") && !s.startsWith("---") && !s.startsWith("```"));
    description = (p || title).replace(/[#*`>]/g, "").replace(/\s+/g, " ").trim().slice(0, 220);
  }
  if (!keywords.length) {
    // Auto-extract meaningful trigger keywords from id + title + description for third-party GitHub skills
    const pool = `${id.replace(/-/g, " ")} ${title} ${description}`
      .toLowerCase()
      .split(/[^a-z0-9\u0600-\u06FF]+/)
      .filter((w) => w.length >= 3 && !AUTO_KW_STOP.has(w));
    keywords = [...new Set(pool)].slice(0, 14);
  }

  return {
    id,
    title: title.slice(0, 80),
    description: description.slice(0, 260),
    when: (when || description).slice(0, 260),
    keywords: [...new Set(keywords)].slice(0, 24),
    body,
    ...(license ? { license } : {}),
    ...(versionTag ? { versionTag } : {}),
    ...(allowedTools.length ? { allowedTools } : {})
  };
}

const AUTO_KW_STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "use", "using",
  "skill", "skills", "guide", "playbook", "about", "your", "should", "must", "only"
]);

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h << 5) - h + s.charCodeAt(i) | 0;
  return h;
}

/**
 * Static safety audit for externally imported skills (GitHub or manual).
 * Prevents blatant prompt-injection or credential exfiltration from entering bot-wide context.
 */
function auditSkillSafety(markdown, resources = []) {
  const findings = [];
  const checkText = (label, content) => {
    const txt = String(content || "");
    for (const rule of BLOCKED_SECURITY_RULES) {
      if (rule.re.test(txt)) {
        findings.push({ file: label, code: rule.code, severity: "blocked", message: rule.msg });
      }
    }
    for (const rule of WARNING_SECURITY_RULES) {
      if (rule.re.test(txt)) {
        findings.push({ file: label, code: rule.code, severity: "warnings", message: rule.msg });
      }
    }
  };
  checkText("SKILL.md", markdown);
  for (const r of resources || []) {
    checkText(r.rel_path || r.path || "resource", r.content || "");
  }
  const hasBlocked = findings.some((f) => f.severity === "blocked");
  const hasWarnings = findings.some((f) => f.severity === "warnings");
  return {
    safe: !hasBlocked,
    severity: hasBlocked ? "blocked" : hasWarnings ? "warnings" : "clean",
    findings
  };
}

function skillToMarkdown(s) {
  const fm = [
    "---",
    `name: ${s.id}`,
    `title: ${s.title}`,
    `description: ${String(s.description || "").replace(/\n/g, " ")}`,
    `when_to_use: ${String(s.when || "").replace(/\n/g, " ")}`,
    s.keywords && s.keywords.length ? `keywords: ${s.keywords.join(", ")}` : null,
    s.license ? `license: ${s.license}` : null,
    "---"
  ].filter(Boolean);
  return fm.join("\n") + "\n\n" + s.body;
}

export {
  auditSkillSafety,
  parseFrontmatterYaml,
  parseSkillMarkdown,
  skillToMarkdown
};

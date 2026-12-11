// Jinx Harness v2.5.0 — Engineered Skill Registry, Synonym-Aware Search, GitHub Provenance & Companion Resources

import { agenticOrchestration } from "./library/agentic-orchestration.js";
import { apiDesign } from "./library/api-design.js";
import { articleWriting } from "./library/article-writing.js";
import { codeReview } from "./library/code-review.js";
import { creativeWriting } from "./library/creative-writing.js";
import { dataAnalysis } from "./library/data-analysis.js";
import { databaseSqlDesign } from "./library/database-sql-design.js";
import { debugging } from "./library/debugging.js";
import { documentation } from "./library/documentation.js";
import { emailComms } from "./library/email-comms.js";
import { frontendEngineering } from "./library/frontend-engineering.js";
import { learningExplainer } from "./library/learning-explainer.js";
import { negotiation } from "./library/negotiation.js";
import { persianWriting } from "./library/persian-writing.js";
import { premiumEmoji } from "./library/premium-emoji.js";
import { productSpec } from "./library/product-spec.js";
import { projectPlanning } from "./library/project-planning.js";
import { promptEngineering } from "./library/prompt-engineering.js";
import { refactoringArchitecture } from "./library/refactoring-architecture.js";
import { resumeCareer } from "./library/resume-career.js";
import { securityHardening } from "./library/security-hardening.js";
import { seoContent } from "./library/seo-content.js";
import { skillCreator } from "./library/skill-creator.js";
import { socialContent } from "./library/social-content.js";
import { softwareProject } from "./library/software-project.js";
import { telegramRichMessages } from "./library/telegram-rich-messages.js";
import { telegramWidgets } from "./library/telegram-widgets.js";
import { testEngineering } from "./library/test-engineering.js";
import { translationFa } from "./library/translation-fa.js";
import { uiUxDesign } from "./library/ui-ux-design.js";
import { webDeepResearch } from "./library/web-deep-research.js";
import { webDesignBuild } from "./library/web-design-build.js";
import { auditSkillSafety, parseSkillMarkdown } from "./types.js";

const SYNONYM_GROUPS = [
  ["code", "coding", "programming", "software", "project", "app", "کد", "کدنویسی", "برنامه", "برنامه نویسی", "پروژه", "نرم افزار"],
  ["refactor", "architecture", "clean", "modular", "decouple", "ریفکتور", "بازنویسی", "معماری", "تمیز"],
  ["debug", "bug", "error", "crash", "fix", "traceback", "دیباگ", "باگ", "ارور", "خطا", "خرابی"],
  ["test", "tests", "testing", "unit", "tdd", "assert", "تست", "آزمون"],
  ["sql", "database", "db", "sqlite", "postgres", "schema", "query", "دیتابیس", "پایگاه داده", "کوئری"],
  ["frontend", "react", "ui", "ux", "css", "tailwind", "component", "فرانت", "رابط کاربری", "طراحی"],
  ["website", "landing", "html", "site", "سایت", "لندینگ", "وبسایت"],
  ["review", "audit", "pr", "diff", "بررسی کد", "کد ریویو"],
  ["security", "owasp", "xss", "ssrf", "auth", "امنیت", "امنیتی", "نفوذ"],
  ["research", "search", "investigate", "تحقیق", "پژوهش", "جستجو"],
  ["translate", "translation", "localize", "ترجمه", "برگردان"],
  ["github", "skill", "playbook", "گیت هاب", "اسکیل"]
];

const SYNONYM_LOOKUP = new Map();
for (const grp of SYNONYM_GROUPS) {
  for (const w of grp) {
    SYNONYM_LOOKUP.set(w, grp);
  }
}

let _v25SchemaDb = null;
var customCache = null;

async function ensureSkillsV25Schema(env) {
  if (!env?.DB || _v25SchemaDb === env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS skill_sources (
        skill_id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL DEFAULT 'manual',
        repo_owner TEXT NOT NULL DEFAULT '',
        repo_name TEXT NOT NULL DEFAULT '',
        branch TEXT NOT NULL DEFAULT 'main',
        subpath TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        commit_sha TEXT NOT NULL DEFAULT '',
        checksum TEXT NOT NULL DEFAULT '',
        security_notes TEXT NOT NULL DEFAULT '',
        installed_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    ).run();
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS skill_resources (
        skill_id TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        content TEXT NOT NULL,
        size INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (skill_id, rel_path)
      )`
    ).run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_skill_resources_skill ON skill_resources(skill_id)").run();
    _v25SchemaDb = env.DB;
  } catch {
  }
}

function bustSkillCache() {
  customCache = null;
}

async function customRows(env) {
  if (customCache && Date.now() - customCache.at < 3e4 && customCache.db === env?.DB) return customCache.rows;
  try {
    await ensureSkillsV25Schema(env);
    const r = await env.DB.prepare(
      `SELECT c.*, s.source_type, s.repo_owner, s.repo_name, s.branch, s.subpath, s.source_url, s.commit_sha, s.security_notes,
              (SELECT COUNT(*) FROM skill_resources sr WHERE sr.skill_id = c.id) AS resources_count
       FROM custom_skills c
       LEFT JOIN skill_sources s ON s.skill_id = c.id
       ORDER BY c.id`
    ).all();
    customCache = { db: env?.DB, at: Date.now(), rows: r.results || [] };
    return customCache.rows;
  } catch {
    try {
      const r = await env.DB.prepare("SELECT * FROM custom_skills ORDER BY id").all();
      customCache = { db: env?.DB, at: Date.now(), rows: r.results || [] };
      return customCache.rows;
    } catch {
      return [];
    }
  }
}

async function allSkills(env) {
  const customs = (await customRows(env)).map((r) => {
    const isGitHub = r.source_type === "github" && r.repo_owner && r.repo_name;
    return {
      def: {
        id: r.id,
        title: r.title,
        description: r.description,
        when: r.when_to_use,
        keywords: r.keywords ? r.keywords.split(",").map((k) => k.trim()).filter(Boolean) : [],
        body: r.body
      },
      source: isGitHub ? "github" : "custom",
      repo: isGitHub ? `${r.repo_owner}/${r.repo_name}${r.subpath ? "/" + r.subpath : ""}` : "",
      source_url: r.source_url || "",
      commit_sha: r.commit_sha || "",
      resources_count: Number(r.resources_count || 0),
      version: Number(r.version || 1),
      updated_at: r.updated_at || 0
    };
  });
  const map = new Map(BUNDLED_SKILLS.map((s) => [s.id, { def: s, source: "bundled", repo: "", source_url: "", commit_sha: "", resources_count: 0 }]));
  for (const c of customs) map.set(c.def.id, c);
  return [...map.values()];
}

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\u200c\u200f\u200e]/g, " ")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\s+/g, " ")
    .trim();
}

function expandQueryTokens(query) {
  const baseWords = query.split(/[\s,;/|+-]+/).filter((w) => w.length > 1);
  const expanded = new Set();
  for (const w of baseWords) {
    const grp = SYNONYM_LOOKUP.get(w);
    if (grp) {
      for (const syn of grp) if (syn !== w) expanded.add(syn);
    }
  }
  return { baseWords, expanded: [...expanded] };
}

function scoreSkill(s, q) {
  const query = norm(q);
  if (!query) return 1;
  const { baseWords, expanded } = expandQueryTokens(query);
  let score = 0;
  const id = norm(s.id);
  const idSpaced = id.replace(/-/g, " ");
  const title = norm(s.title);
  const when = norm(s.when);
  const desc = norm(s.description);
  const kws = (s.keywords || []).map(norm);

  if (id === query || idSpaced === query || title === query) score += 40;
  if (kws.includes(query)) score += 32;

  for (const w of baseWords) {
    if (id === w || id.split("-").includes(w)) score += 16;
    else if (id.includes(w)) score += 11;
    if (title.includes(w)) score += 9;
    if (kws.some((k) => k === w)) score += 14;
    else if (kws.some((k) => k.includes(w) || w.includes(k))) score += 9;
    if (when.includes(w)) score += 5;
    if (desc.includes(w)) score += 4;
  }

  for (const syn of expanded) {
    if (id.includes(syn) || kws.some((k) => k === syn)) score += 4;
    else if (title.includes(syn) || when.includes(syn)) score += 2;
  }

  return score;
}

async function searchSkills(env, query, limit = 10) {
  const skills = await allSkills(env);
  const q = String(query || "").trim();
  const minScore = q ? 3 : 0;
  return skills
    .map((s) => ({
      id: s.def.id,
      title: s.def.title,
      description: s.def.description,
      when: s.def.when,
      source: s.source,
      ...(s.repo ? { repo: s.repo } : {}),
      ...(s.resources_count ? { resources_count: s.resources_count } : {}),
      score: scoreSkill(s.def, q)
    }))
    .filter((h) => h.score > minScore)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}

async function getSkill(env, idOrName) {
  const meta = await getSkillWithMeta(env, idOrName);
  return meta ? meta.skill : null;
}

async function getSkillWithMeta(env, idOrName) {
  const key = norm(String(idOrName || "").trim());
  if (!key) return null;
  const skills = await allSkills(env);
  let entry =
    skills.find((s) => norm(s.def.id) === key) ||
    skills.find((s) => norm(s.def.title) === key) ||
    skills.find((s) => norm(s.def.id).includes(key) || norm(s.def.title).includes(key) || key.includes(norm(s.def.id)));
  if (!entry) return null;

  let resources = [];
  if (entry.source !== "bundled" && env?.DB) {
    try {
      await ensureSkillsV25Schema(env);
      const r = await env.DB.prepare("SELECT rel_path, size FROM skill_resources WHERE skill_id = ? ORDER BY rel_path").bind(entry.def.id).all();
      resources = (r.results || []).map((x) => ({ path: x.rel_path, size: x.size }));
    } catch {
    }
  }

  return {
    skill: entry.def,
    source: entry.source,
    repo: entry.repo || "",
    source_url: entry.source_url || "",
    commit_sha: entry.commit_sha || "",
    resources
  };
}

async function getSkillResource(env, skillId, relPath) {
  if (!env?.DB) return null;
  await ensureSkillsV25Schema(env);
  const cleanRel = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleanRel || cleanRel.includes("..")) return null;
  return env.DB.prepare("SELECT rel_path, content, size FROM skill_resources WHERE skill_id = ? AND rel_path = ?")
    .bind(String(skillId || "").trim().toLowerCase(), cleanRel)
    .first();
}

async function catalogLines(env) {
  const skills = await allSkills(env);
  return skills.map((s) => {
    const tag = s.source === "github" ? ` [github:${s.repo}]` : s.source === "custom" ? " [custom]" : "";
    return `- ${s.def.id}${tag} — ${s.def.title}: ${s.def.description}`;
  });
}

async function installSkill(env, markdown, authorChat, idHint) {
  await ensureSkillsV25Schema(env);
  const parsed = parseSkillMarkdown(markdown, idHint);
  if (!parsed.body.trim() || parsed.body.trim().length < 200) {
    throw new Error("Skill body too short — a real playbook needs substance (≥200 chars). See the skill-creator skill for the standard.");
  }
  if (parsed.body.length > 28000) {
    throw new Error(`Skill body too long (${parsed.body.length} chars > 28000). Split it or trim — long skills don't get followed.`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(parsed.id)) {
    throw new Error(`Invalid skill id "${parsed.id}" — use kebab-case (letters, digits, dashes).`);
  }
  const audit = auditSkillSafety(markdown);
  if (!audit.safe) {
    throw new Error(`Skill blocked by security audit: ${audit.findings.filter((f) => f.severity === "blocked").map((f) => f.message).join("; ")}`);
  }
  const now2 = Date.now() / 1e3 | 0;
  await env.DB.prepare(
    `INSERT INTO custom_skills (id, title, description, when_to_use, keywords, body, version, author_chat, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, description = excluded.description,
       when_to_use = excluded.when_to_use, keywords = excluded.keywords,
       body = excluded.body, version = custom_skills.version + 1, updated_at = excluded.updated_at`
  ).bind(
    parsed.id,
    parsed.title,
    parsed.description,
    parsed.when,
    parsed.keywords.join(", "),
    parsed.body,
    authorChat ?? null,
    now2,
    now2
  ).run();
  bustSkillCache();
  return parsed;
}

async function removeSkill(env, id) {
  await ensureSkillsV25Schema(env);
  const cleanId = String(id).trim();
  const r = await env.DB.prepare("DELETE FROM custom_skills WHERE id = ?").bind(cleanId).run();
  await env.DB.prepare("DELETE FROM skill_sources WHERE skill_id = ?").bind(cleanId).run().catch(() => {});
  await env.DB.prepare("DELETE FROM skill_resources WHERE skill_id = ?").bind(cleanId).run().catch(() => {});
  bustSkillCache();
  return (r.meta?.changes ?? 0) > 0;
}

async function skillCatalog(env) {
  const skills = await allSkills(env);
  return skills
    .map((s) => ({
      id: s.def.id,
      title: s.def.title,
      description: s.def.description,
      when: s.def.when,
      source: s.source,
      ...(s.repo ? { repo: s.repo } : {}),
      ...(s.source_url ? { source_url: s.source_url } : {}),
      ...(s.resources_count ? { resources_count: s.resources_count } : {}),
      ...(s.version ? { version: s.version } : {}),
      ...(s.updated_at ? { updated_at: s.updated_at } : {})
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

var BUNDLED_SKILLS = [
  webDeepResearch,
  articleWriting,
  uiUxDesign,
  webDesignBuild,
  frontendEngineering,
  softwareProject,
  refactoringArchitecture,
  databaseSqlDesign,
  testEngineering,
  codeReview,
  debugging,
  dataAnalysis,
  promptEngineering,
  translationFa,
  persianWriting,
  seoContent,
  socialContent,
  apiDesign,
  documentation,
  projectPlanning,
  securityHardening,
  creativeWriting,
  learningExplainer,
  productSpec,
  negotiation,
  emailComms,
  resumeCareer,
  skillCreator,
  telegramRichMessages,
  premiumEmoji,
  telegramWidgets,
  agenticOrchestration
];

export {
  BUNDLED_SKILLS,
  bustSkillCache,
  catalogLines,
  ensureSkillsV25Schema,
  getSkill,
  getSkillResource,
  getSkillWithMeta,
  installSkill,
  removeSkill,
  searchSkills,
  skillCatalog
};

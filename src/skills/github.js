// Jinx Harness v2.5.0 — Official GitHub Skill Resolver, Companion Resource Fetcher & Updater
// Supports github.com repo/tree/blob URLs, raw.githubusercontent.com URLs, and owner/repo[@branch][/subpath] shorthand.
// Enforces strict GitHub host allowlist, SSRF-safe capped reads, companion resource bundling, and static security auditing.

import crypto from "node:crypto";
import { readCappedText, safeFetch } from "../lib/safefetch.js";
import { auditSkillSafety, parseSkillMarkdown } from "./types.js";
import { bustSkillCache, ensureSkillsV25Schema } from "./index.js";

const ALLOWED_GITHUB_HOSTS = new Set(["github.com", "www.github.com", "raw.githubusercontent.com", "api.github.com"]);
const MAX_SKILL_MD_BYTES = 32 * 1024;
const MAX_RESOURCE_BYTES = 64 * 1024;
const MAX_TOTAL_RESOURCE_BYTES = 256 * 1024;
const MAX_RESOURCE_FILES = 12;
const MAX_MULTI_INSTALL = 10;

const ALLOWED_RESOURCE_DIRS = new Set(["references", "reference", "templates", "template", "examples", "example", "resources", "prompts", "rules", "checklists"]);
const ALLOWED_RESOURCE_EXT_RE = /\.(?:md|txt|json|ya?ml|js|cjs|mjs|ts|tsx|jsx|py|sh|sql|css|html|toml)$/i;

function sha256(str) {
  return crypto.createHash("sha256").update(String(str ?? "")).digest("hex");
}

function cleanSeg(s) {
  return String(s || "").trim();
}

function isSafeRepoPart(s) {
  return /^[A-Za-z0-9_.-]{1,100}$/.test(s) && s !== "." && s !== "..";
}

function isSafeSubpath(p) {
  if (!p) return true;
  const parts = String(p).replace(/\\/g, "/").split("/").filter(Boolean);
  for (const seg of parts) {
    if (seg === "." || seg === ".." || seg.includes("\0") || seg.length > 140) return false;
  }
  return true;
}

function normSubpath(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

/**
 * Parse any GitHub skill URL or shorthand into a normalized descriptor.
 * Accepted formats:
 *   - https://github.com/owner/repo
 *   - https://github.com/owner/repo/tree/branch/path/to/skill
 *   - https://github.com/owner/repo/blob/branch/path/to/SKILL.md
 *   - https://raw.githubusercontent.com/owner/repo/branch/path/to/SKILL.md
 *   - owner/repo
 *   - owner/repo/path/to/skill
 *   - owner/repo@branch/path/to/skill
 */
function parseGitHubSkillUrl(input, subpathOverride = "") {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("GitHub URL or owner/repo shorthand is required.");

  let owner = "";
  let repo = "";
  let branch = "";
  let subpath = "";
  let fileName = "";
  let kind = "repo"; // 'repo' | 'tree' | 'blob' | 'raw'

  if (/^https?:\/\//i.test(raw)) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new Error("Invalid URL format.");
    }
    if (u.protocol !== "https:") throw new Error("Only https:// GitHub URLs are permitted.");
    if (u.username || u.password) throw new Error("Embedded URL credentials are not allowed.");
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_GITHUB_HOSTS.has(host)) {
      throw new Error(`Unsupported host "${host}". Only github.com and raw.githubusercontent.com are allowed.`);
    }
    const segs = u.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
    if (segs.length < 2) throw new Error("GitHub URL must include owner and repository name.");
    owner = segs[0];
    repo = segs[1].replace(/\.git$/i, "");

    if (host === "raw.githubusercontent.com") {
      if (segs.length < 4) throw new Error("Raw GitHub URL must include branch and file path.");
      kind = "raw";
      branch = segs[2];
      const rest = segs.slice(3);
      fileName = rest[rest.length - 1];
      subpath = rest.slice(0, -1).join("/");
    } else {
      // github.com
      if (segs.length === 2) {
        kind = "repo";
      } else if (segs[2] === "tree" && segs.length >= 4) {
        kind = "tree";
        branch = segs[3];
        subpath = segs.slice(4).join("/");
      } else if (segs[2] === "blob" && segs.length >= 5) {
        kind = "blob";
        branch = segs[3];
        const rest = segs.slice(4);
        fileName = rest[rest.length - 1];
        subpath = rest.slice(0, -1).join("/");
      } else {
        throw new Error("Unsupported GitHub URL structure. Use a repo URL, /tree/<branch>/<dir>, /blob/<branch>/.../SKILL.md, or raw URL.");
      }
    }
  } else {
    // Shorthand: owner/repo or owner/repo@branch/subpath or owner/repo/subpath
    const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@([A-Za-z0-9_.-]+))?(?:\/(.+))?$/.exec(raw);
    if (!m) {
      throw new Error('Invalid GitHub skill reference. Use "https://github.com/owner/repo" or "owner/repo/path/to/skill".');
    }
    owner = m[1];
    repo = m[2].replace(/\.git$/i, "");
    branch = m[3] || "";
    const rest = normSubpath(m[4] || "");
    if (rest.toLowerCase().endsWith(".md")) {
      kind = "blob";
      const parts = rest.split("/");
      fileName = parts.pop();
      subpath = parts.join("/");
    } else if (rest) {
      kind = "tree";
      subpath = rest;
    }
  }

  if (subpathOverride) {
    const ov = normSubpath(subpathOverride);
    if (ov.toLowerCase().endsWith(".md")) {
      const parts = ov.split("/");
      fileName = parts.pop();
      subpath = parts.join("/");
      kind = "blob";
    } else {
      subpath = ov;
      if (kind === "repo") kind = "tree";
    }
  }

  owner = cleanSeg(owner);
  repo = cleanSeg(repo);
  branch = cleanSeg(branch);
  subpath = normSubpath(subpath);
  fileName = cleanSeg(fileName);

  if (!isSafeRepoPart(owner) || !isSafeRepoPart(repo)) {
    throw new Error("Invalid GitHub owner or repository name.");
  }
  if (branch && !/^[A-Za-z0-9_./-]{1,120}$/.test(branch) || branch.includes("..")) {
    throw new Error("Invalid GitHub branch or ref name.");
  }
  if (!isSafeSubpath(subpath) || (fileName && !isSafeSubpath(fileName))) {
    throw new Error("Unsafe path traversal detected in skill path.");
  }

  return {
    owner,
    repo,
    branch,
    subpath,
    fileName,
    kind,
    canonicalRepoUrl: `https://github.com/${owner}/${repo}`
  };
}

function buildGitHubHeaders(env, accept = "application/vnd.github+json") {
  const h = {
    "User-Agent": "jinx-harness/2.5.0",
    Accept: accept
  };
  const tok = String(env?.GITHUB_TOKEN || "").trim();
  if (tok) h.Authorization = `Bearer ${tok}`;
  return h;
}

async function fetchGitHubText(env, url, maxBytes, fetchImpl) {
  const u = new URL(url);
  if (!ALLOWED_GITHUB_HOSTS.has(u.hostname.toLowerCase())) {
    throw new Error(`Blocked non-GitHub host: ${u.hostname}`);
  }
  const fn = fetchImpl || ((target, init) => safeFetch(target, init));
  const res = await fn(url, {
    headers: buildGitHubHeaders(env, u.hostname === "api.github.com" ? "application/vnd.github+json" : "text/plain; charset=utf-8"),
    timeoutMs: 12000
  });
  if (!res.ok) {
    return { ok: false, status: res.status, text: "" };
  }
  const text = typeof res.body?.getReader === "function"
    ? (await readCappedText(res, maxBytes)).text
    : String(await res.text()).slice(0, maxBytes);
  return { ok: true, status: res.status, text };
}

async function fetchGitHubJson(env, url, fetchImpl) {
  const r = await fetchGitHubText(env, url, 256 * 1024, fetchImpl);
  if (!r.ok) return { ok: false, status: r.status, data: null };
  try {
    return { ok: true, status: r.status, data: JSON.parse(r.text) };
  } catch {
    return { ok: false, status: r.status, data: null };
  }
}

function rawFileUrl(owner, repo, branch, filePath) {
  const clean = normSubpath(filePath)
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${clean}`;
}

async function resolveDefaultBranch(env, owner, repo, fetchImpl) {
  const info = await fetchGitHubJson(env, `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, fetchImpl);
  if (info.ok && info.data?.default_branch) {
    return { branch: String(info.data.default_branch), repoInfo: info.data };
  }
  return { branch: "main", repoInfo: null };
}

async function resolveLatestCommitSha(env, owner, repo, branch, subpath, fetchImpl) {
  const pathQ = subpath ? `&path=${encodeURIComponent(subpath)}` : "";
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=1${pathQ}`;
  const r = await fetchGitHubJson(env, url, fetchImpl);
  if (r.ok && Array.isArray(r.data) && r.data[0]?.sha) {
    return String(r.data[0].sha).slice(0, 40);
  }
  return "";
}

async function discoverSkillsInRepo(env, owner, repo, branch, fetchImpl) {
  const treeRes = await fetchGitHubJson(
    env,
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    fetchImpl
  );
  if (!treeRes.ok || !Array.isArray(treeRes.data?.tree)) return [];
  const found = [];
  for (const node of treeRes.data.tree) {
    if (node.type !== "blob" || !node.path) continue;
    const base = node.path.split("/").pop();
    if (/^skill\.md$/i.test(base)) {
      const dir = node.path.includes("/") ? node.path.slice(0, node.path.lastIndexOf("/")) : "";
      found.push({
        path: node.path,
        subpath: dir,
        suggested_id: (dir.split("/").pop() || repo).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      });
    }
  }
  // Prioritize root SKILL.md, then skills/*, then .claude/skills/*, then alphabetical
  found.sort((a, b) => a.subpath.split("/").length - b.subpath.split("/").length || a.path.localeCompare(b.path));
  return found.slice(0, 40);
}

async function fetchCompanionResources(env, owner, repo, branch, dirPath, fetchImpl) {
  const prefix = dirPath ? `${normSubpath(dirPath)}/` : "";
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${normSubpath(dirPath)}?ref=${encodeURIComponent(branch)}`;
  const listing = await fetchGitHubJson(env, apiUrl, fetchImpl);
  if (!listing.ok || !Array.isArray(listing.data)) return [];

  const candidatePaths = [];
  const subdirsToScan = [];

  for (const item of listing.data) {
    if (!item?.name) continue;
    const low = item.name.toLowerCase();
    if (item.type === "file") {
      if (low === "skill.md" || low === "readme.md" || low === "license" || low === "license.md") continue;
      if (ALLOWED_RESOURCE_EXT_RE.test(item.name) && (item.size || 0) <= MAX_RESOURCE_BYTES) {
        candidatePaths.push({ rel_path: item.name, full_path: prefix + item.name });
      }
    } else if (item.type === "dir" && ALLOWED_RESOURCE_DIRS.has(low)) {
      subdirsToScan.push({ rel_dir: item.name, full_dir: prefix + item.name });
    }
  }

  for (const sd of subdirsToScan.slice(0, 4)) {
    const subUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${normSubpath(sd.full_dir)}?ref=${encodeURIComponent(branch)}`;
    const subList = await fetchGitHubJson(env, subUrl, fetchImpl);
    if (!subList.ok || !Array.isArray(subList.data)) continue;
    for (const item of subList.data) {
      if (item?.type === "file" && item.name && ALLOWED_RESOURCE_EXT_RE.test(item.name) && (item.size || 0) <= MAX_RESOURCE_BYTES) {
        candidatePaths.push({ rel_path: `${sd.rel_dir}/${item.name}`, full_path: `${sd.full_dir}/${item.name}` });
      }
    }
  }

  const resources = [];
  let totalBytes = 0;
  for (const cand of candidatePaths.slice(0, MAX_RESOURCE_FILES)) {
    if (totalBytes >= MAX_TOTAL_RESOURCE_BYTES) break;
    const budget = Math.min(MAX_RESOURCE_BYTES, MAX_TOTAL_RESOURCE_BYTES - totalBytes);
    const r = await fetchGitHubText(env, rawFileUrl(owner, repo, branch, cand.full_path), budget, fetchImpl);
    if (r.ok && r.text) {
      totalBytes += r.text.length;
      resources.push({ rel_path: cand.rel_path, content: r.text, size: r.text.length });
    }
  }
  return resources;
}

async function fetchSkillMdAt(env, owner, repo, branch, subpath, explicitFileName, fetchImpl) {
  const candidates = explicitFileName
    ? [subpath ? `${subpath}/${explicitFileName}` : explicitFileName]
    : [
        subpath ? `${subpath}/SKILL.md` : "SKILL.md",
        subpath ? `${subpath}/skill.md` : "skill.md"
      ];
  for (const path of candidates) {
    const url = rawFileUrl(owner, repo, branch, path);
    const r = await fetchGitHubText(env, url, MAX_SKILL_MD_BYTES, fetchImpl);
    if (r.ok && r.text.trim()) {
      return { ok: true, path, url, markdown: r.text };
    }
  }
  return { ok: false, path: candidates[0], url: "", markdown: "" };
}

async function persistGitHubSkill(env, { parsed, rawMarkdown, resources, meta, audit, authorChat }) {
  await ensureSkillsV25Schema(env);
  if (!parsed.body.trim() || parsed.body.trim().length < 120) {
    throw new Error("Skill body is too short (< 120 chars) to be a usable playbook.");
  }
  if (parsed.body.length > 28000) {
    parsed.body = parsed.body.slice(0, 28000) + "\n\n[...trimmed to 28,000 chars for context safety]";
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(parsed.id)) {
    throw new Error(`Invalid skill id "${parsed.id}".`);
  }

  const ts = Math.floor(Date.now() / 1000);
  const checksum = sha256(rawMarkdown + "\n" + resources.map((r) => `${r.rel_path}:${r.content}`).join("\n"));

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
    ts,
    ts
  ).run();

  const secNotes = audit.findings.length
    ? audit.findings.map((f) => `[${f.severity}] ${f.file}: ${f.message}`).join(" | ").slice(0, 1000)
    : "clean";

  await env.DB.prepare(
    `INSERT INTO skill_sources (skill_id, source_type, repo_owner, repo_name, branch, subpath, source_url, commit_sha, checksum, security_notes, installed_at, updated_at)
     VALUES (?, 'github', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(skill_id) DO UPDATE SET
       repo_owner = excluded.repo_owner, repo_name = excluded.repo_name,
       branch = excluded.branch, subpath = excluded.subpath,
       source_url = excluded.source_url, commit_sha = excluded.commit_sha,
       checksum = excluded.checksum, security_notes = excluded.security_notes,
       updated_at = excluded.updated_at`
  ).bind(
    parsed.id,
    meta.owner,
    meta.repo,
    meta.branch,
    meta.subpath,
    meta.sourceUrl,
    meta.commitSha || "",
    checksum,
    secNotes,
    ts,
    ts
  ).run();

  await env.DB.prepare("DELETE FROM skill_resources WHERE skill_id = ?").bind(parsed.id).run();
  if (resources.length) {
    await env.DB.batch(
      resources.map((r) =>
        env.DB.prepare(
          "INSERT INTO skill_resources (skill_id, rel_path, content, size, updated_at) VALUES (?, ?, ?, ?, ?)"
        ).bind(parsed.id, r.rel_path, r.content, r.size, ts)
      )
    );
  }

  bustSkillCache();
  return { checksum, installedAt: ts };
}

/**
 * Resolve, audit, and install an official skill (and its companion resources) directly from GitHub.
 */
async function installSkillFromGitHub(env, url, opts = {}) {
  const spec = parseGitHubSkillUrl(url, opts.subpath || "");
  const fetchImpl = opts.fetchImpl || null;

  let branch = spec.branch;
  if (!branch) {
    const resolved = await resolveDefaultBranch(env, spec.owner, spec.repo, fetchImpl);
    branch = resolved.branch;
  }

  let skillFetch = await fetchSkillMdAt(env, spec.owner, spec.repo, branch, spec.subpath, spec.fileName, fetchImpl);

  // Fallback to "master" if default branch wasn't explicitly specified and "main" returned 404
  if (!skillFetch.ok && !spec.branch && branch === "main") {
    const masterTry = await fetchSkillMdAt(env, spec.owner, spec.repo, "master", spec.subpath, spec.fileName, fetchImpl);
    if (masterTry.ok) {
      branch = "master";
      skillFetch = masterTry;
    }
  }

  let targetSubpath = spec.subpath;

  // Multi-skill repository auto-discovery (e.g. anthropics/skills or community skill packs)
  if (!skillFetch.ok && !spec.fileName) {
    const discovered = await discoverSkillsInRepo(env, spec.owner, spec.repo, branch, fetchImpl);
    if (!discovered.length) {
      throw new Error(`No SKILL.md found in ${spec.owner}/${spec.repo}@${branch}${spec.subpath ? "/" + spec.subpath : ""}.`);
    }
    if (discovered.length === 1) {
      targetSubpath = discovered[0].subpath;
      skillFetch = await fetchSkillMdAt(env, spec.owner, spec.repo, branch, targetSubpath, "", fetchImpl);
    } else if (opts.installAll) {
      const installedList = [];
      const skipped = [];
      for (const item of discovered.slice(0, MAX_MULTI_INSTALL)) {
        try {
          const res = await installSkillFromGitHub(env, `${spec.owner}/${spec.repo}@${branch}/${item.subpath}`, {
            ...opts,
            subpath: "",
            installAll: false
          });
          installedList.push({ id: res.installed, title: res.title, subpath: item.subpath, resources: res.resources_count });
        } catch (e) {
          skipped.push({ subpath: item.subpath, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return {
        multi_installed: true,
        repo: `${spec.owner}/${spec.repo}`,
        branch,
        installed: installedList,
        ...(skipped.length ? { skipped } : {}),
        note: `Installed ${installedList.length} skill(s) from ${spec.owner}/${spec.repo}. Use load_skill(id) to apply any of them.`
      };
    } else {
      return {
        multi_skill_repo: true,
        repo: `${spec.owner}/${spec.repo}`,
        branch,
        available_skills: discovered.map((d) => ({
          id: d.suggested_id,
          subpath: d.subpath || ".",
          url: `https://github.com/${spec.owner}/${spec.repo}/tree/${branch}/${d.subpath}`
        })),
        note: `Found ${discovered.length} skills in ${spec.owner}/${spec.repo}. Call install_skill_from_github again with subpath:"<chosen>" (or install_all:true to install up to ${MAX_MULTI_INSTALL}).`
      };
    }
  }

  if (!skillFetch.ok) {
    throw new Error(`Could not fetch SKILL.md from ${spec.owner}/${spec.repo}@${branch}${targetSubpath ? "/" + targetSubpath : ""}.`);
  }

  const fallbackId = opts.skillId || (targetSubpath ? targetSubpath.split("/").pop() : spec.repo);
  const parsed = parseSkillMarkdown(skillFetch.markdown, fallbackId);
  if (opts.skillId) {
    parsed.id = String(opts.skillId).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  const resources = opts.skipResources
    ? []
    : await fetchCompanionResources(env, spec.owner, spec.repo, branch, targetSubpath, fetchImpl);

  const audit = auditSkillSafety(skillFetch.markdown, resources);
  if (!audit.safe && !opts.allowWarnings) {
    return {
      blocked: true,
      skill_id: parsed.id,
      repo: `${spec.owner}/${spec.repo}`,
      branch,
      subpath: targetSubpath,
      security_audit: audit,
      error: `Security audit BLOCKED installation of "${parsed.id}" due to high-risk patterns: ${audit.findings.filter((f) => f.severity === "blocked").map((f) => f.message).join("; ")}. Inspect the repository manually or pass allow_warnings:true only if you fully trust it.`
    };
  }

  const commitSha = await resolveLatestCommitSha(env, spec.owner, spec.repo, branch, targetSubpath, fetchImpl);
  const sourceUrl = targetSubpath
    ? `https://github.com/${spec.owner}/${spec.repo}/tree/${branch}/${targetSubpath}`
    : `https://github.com/${spec.owner}/${spec.repo}`;

  const { checksum } = await persistGitHubSkill(env, {
    parsed,
    rawMarkdown: skillFetch.markdown,
    resources,
    meta: { owner: spec.owner, repo: spec.repo, branch, subpath: targetSubpath, sourceUrl, commitSha },
    audit,
    authorChat: opts.authorChat
  });

  return {
    installed: parsed.id,
    title: parsed.title,
    description: parsed.description,
    source: `github:${spec.owner}/${spec.repo}@${branch}${targetSubpath ? "/" + targetSubpath : ""}`,
    source_url: sourceUrl,
    commit_sha: commitSha ? commitSha.slice(0, 12) : "",
    checksum: checksum.slice(0, 12),
    body_chars: parsed.body.length,
    resources_count: resources.length,
    resources: resources.map((r) => r.rel_path),
    security_audit: {
      severity: audit.severity,
      findings: audit.findings
    },
    note: `Skill "${parsed.id}" officially installed from GitHub and ready bot-wide. Call load_skill({id:"${parsed.id}"}) now to use it.`
  };
}

/**
 * Check upstream GitHub source and update an installed GitHub skill if changed.
 */
async function updateGitHubSkill(env, skillId, opts = {}) {
  await ensureSkillsV25Schema(env);
  const id = String(skillId || "").trim().toLowerCase();
  if (!id) throw new Error("Skill id is required.");
  const row = await env.DB.prepare("SELECT * FROM skill_sources WHERE skill_id = ?").bind(id).first();
  if (!row || row.source_type !== "github") {
    throw new Error(`Skill "${id}" is not linked to a GitHub repository.`);
  }
  const url = row.subpath
    ? `https://github.com/${row.repo_owner}/${row.repo_name}/tree/${row.branch}/${row.subpath}`
    : `https://github.com/${row.repo_owner}/${row.repo_name}`;
  const prevChecksum = row.checksum || "";
  const result = await installSkillFromGitHub(env, url, {
    ...opts,
    skillId: id,
    subpath: row.subpath || ""
  });
  if (result.blocked) return result;
  const fresh = await env.DB.prepare("SELECT checksum FROM skill_sources WHERE skill_id = ?").bind(id).first();
  const changed = Boolean(fresh?.checksum && fresh.checksum !== prevChecksum);
  return {
    ...result,
    updated: changed,
    up_to_date: !changed,
    note: changed
      ? `Updated "${id}" from GitHub (${result.source}).`
      : `Skill "${id}" is already up to date with ${result.source}.`
  };
}

export {
  installSkillFromGitHub,
  parseGitHubSkillUrl,
  updateGitHubSkill
};

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/web.js

import { readCappedBody, readCappedText, safeFetch } from "../lib/safefetch.js";
import { assertSafeUrl } from "../lib/ssrf.js";
import { truncate } from "../lib/util.js";

function normQuery(q) {
  return q.toLowerCase().replace(/[\u200c\u200e\u200f\u064b-\u065f]/g, " ").replace(/[\u064a]\u0640/g, "\u06CC").replace(/\s+/g, " ").trim();
}
function decodeEntities(s) {
  return s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/gi, "'").replace(/&hellip;/g, "\u2026").replace(/&mdash;/g, "\u2014").replace(/&ndash;/g, "\u2013");
}
function stripTags(s) {
  return decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/[ \t]{2,}/g, " ");
}
function htmlToText(html) {
  let x = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<svg[\s\S]*?<\/svg>/gi, " ").replace(/<template[\s\S]*?<\/template>/gi, " ").replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ");
  x = decodeEntities(x);
  return x.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i);
  return m ? decodeEntities(m[1]).trim() : null;
}
function extractDescription(html) {
  const m = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]{1,400}?)["']/i) || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]{1,400}?)["']/i);
  return m ? decodeEntities(m[1]).trim() : null;
}
function extractLinks(html, base, limit = 25) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const re = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < limit) {
    try {
      const u = new URL(m[1], base);
      if (!/^https?:$/.test(u.protocol)) continue;
      const href = u.toString();
      if (seen.has(href)) continue;
      seen.add(href);
      out.push({ text: stripTags(m[2]).trim().slice(0, 80) || href, url: href });
    } catch {
    }
  }
  return out;
}
function unwrapDdg(href) {
  try {
    if (href.startsWith("//")) href = "https:" + href;
    const u = new URL(href, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
    return u.toString();
  } catch {
    return href;
  }
}
async function ddgHtml(env, query) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`DDG html ${res.status}`);
  const body = await res.text();
  const hits = [];
  const re = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]{1,300}?)<\/a>[\s\S]{0,900}?class="result__snippet"[^>]*>([\s\S]{1,400}?)</gi;
  let m;
  while ((m = re.exec(body)) && hits.length < 8) {
    hits.push({
      title: stripTags(m[2]).trim(),
      url: unwrapDdg(m[1]),
      snippet: stripTags(m[3]).trim().slice(0, 260)
    });
  }
  return hits;
}
async function ddgLite(query) {
  const res = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`DDG lite ${res.status}`);
  const body = await res.text();
  const hits = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{1,200}?)<\/a>\s*<\/td>\s*<\/tr>\s*<tr>\s*<td[^>]*class="result-snippet"[^>]*>([\s\S]{1,400}?)<\/td>/gi;
  let m;
  while ((m = re.exec(body)) && hits.length < 8) {
    const url = unwrapDdg(m[1]);
    if (/duckduckgo\.com\/y\.js/.test(url)) continue;
    hits.push({ title: stripTags(m[2]).trim(), url, snippet: stripTags(m[3]).trim().slice(0, 260) });
  }
  return hits;
}
function unwrapBing(href) {
  try {
    const h = href.replace(/&amp;/g, "&");
    if (/bing\.com\/ck\//i.test(h)) {
      const u = new URL(h).searchParams.get("u");
      if (u) {
        const b64 = u.replace(/^a1/, "").replace(/-/g, "+").replace(/_/g, "/");
        const real = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        if (/^https?:\/\//i.test(real)) return real;
      }
    }
    return h;
  } catch {
    return href;
  }
}
async function bingHtml(_env, query) {
  const res = await fetch(
    `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=10`,
    {
      headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en,fa;q=0.8" },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
    }
  );
  if (!res.ok) throw new Error(`Bing ${res.status}`);
  const body = await res.text();
  const hits = [];
  const blocks = body.split(/<li[^>]+class="b_algo"[^>]*>/i).slice(1);
  for (const b of blocks) {
    if (hits.length >= 8) break;
    const a = /<h2[^>]*><a[^>]+href="(https?:[^"]+)"[^>]*>([\s\S]{1,300}?)<\/a>/i.exec(b);
    if (!a) continue;
    const p = /<p[^>]*>([\s\S]{1,400}?)<\/p>/i.exec(b);
    const url = unwrapBing(a[1]);
    if (/bing\.com\/ck\//i.test(url)) continue;
    hits.push({
      title: stripTags(a[2]).trim(),
      url,
      snippet: p ? stripTags(p[1]).trim().slice(0, 260) : ""
    });
  }
  return hits;
}
async function searxngJson(baseUrl, query) {
  const u = baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${u}/search?q=${encodeURIComponent(query)}&format=json&language=all`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`SearXNG ${res.status}`);
  const j = await res.json();
  const out = [];
  for (const r of j?.results ?? []) {
    if (!r?.url || !/^https?:\/\//i.test(String(r.url))) continue;
    out.push({
      title: String(r.title ?? "").trim().slice(0, 200),
      url: String(r.url),
      snippet: String(r.content ?? "").trim().slice(0, 260),
      source: "searxng"
    });
    if (out.length >= 8) break;
  }
  return out;
}
async function gnewsRss(query) {
  const fa = /[\u0600-\u06FF]/.test(query);
  const res = await fetch(
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${fa ? "fa" : "en-US"}&gl=${fa ? "IR" : "US"}&ceid=${fa ? "IR:fa" : "US:en"}`,
    {
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
    }
  );
  if (!res.ok) throw new Error(`GNews ${res.status}`);
  const xml = await res.text();
  const hits = [];
  for (const it of xml.split(/<item>/i).slice(1)) {
    if (hits.length >= 8) break;
    const t = /<title>([\s\S]{1,300}?)<\/title>/i.exec(it);
    const l = /<link>([\s\S]{1,600}?)<\/link>/i.exec(it);
    const d = /<description>([\s\S]{1,500}?)<\/description>/i.exec(it);
    const p = /<pubDate>([\s\S]{1,60}?)<\/pubDate>/i.exec(it);
    if (!t || !l) continue;
    const url = decodeEntities(l[1].trim());
    if (!/^https?:\/\//i.test(url)) continue;
    hits.push({
      // titles end with " - Source" — keep it: it tells the model the outlet
      title: decodeEntities(t[1]).trim(),
      url,
      snippet: d ? stripTags(d[1]).trim().slice(0, 260) : "",
      ...p ? { date: p[1].trim() } : {},
      source: "google-news"
    });
  }
  return hits;
}
function stripCdata(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}
async function bingNewsRss(query) {
  const res = await fetch(
    `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=RSS`,
    { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) }
  );
  if (!res.ok) throw new Error(`BingNews ${res.status}`);
  const xml = await res.text();
  const hits = [];
  for (const it of xml.split(/<item>/i).slice(1)) {
    if (hits.length >= 8) break;
    const t = /<title>([\s\S]{1,400}?)<\/title>/i.exec(it);
    const l = /<link>([\s\S]{1,700}?)<\/link>/i.exec(it);
    const d = /<description>([\s\S]{1,600}?)<\/description>/i.exec(it);
    const p = /<pubDate>([\s\S]{1,60}?)<\/pubDate>/i.exec(it);
    if (!t || !l) continue;
    const url = decodeEntities(stripCdata(l[1])).trim();
    if (!/^https?:\/\//i.test(url)) continue;
    hits.push({
      title: stripTags(stripCdata(t[1])).trim(),
      url,
      snippet: d ? stripTags(stripCdata(d[1])).trim().slice(0, 260) : "",
      ...p ? { date: p[1].trim() } : {},
      source: "bing-news"
    });
  }
  return hits;
}
async function mojeekHtml(query) {
  const res = await fetch(`https://www.mojeek.com/search?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Mojeek ${res.status}`);
  const body = await res.text();
  const anchors = [];
  const re = /<a[^>]+class="(?:title|ob)[^"]*"[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]{1,300}?)<\/a>/gi;
  let m;
  while ((m = re.exec(body)) && anchors.length < 8) {
    const url = m[1].replace(/&amp;/g, "&");
    if (/mojeek\.com/i.test(url)) continue;
    anchors.push({ url, title: stripTags(m[2]).trim() });
  }
  if (!anchors.length) return [];
  const snippets = [];
  const sre = /<p[^>]+class="s"[^>]*>([\s\S]{1,400}?)<\/p>/gi;
  while ((m = sre.exec(body)) && snippets.length < anchors.length) {
    snippets.push(stripTags(m[1]).trim().slice(0, 260));
  }
  return anchors.map((a, i) => ({ title: a.title, url: a.url, snippet: snippets[i] || "" }));
}
async function wikiSearch(query) {
  const rtl = /[\u0600-\u06FF]/.test(query);
  const langs = rtl ? ["fa", "en"] : ["en", "fa"];
  for (const lang of langs) {
    try {
      const res = await fetch(
        `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&list=search&srsearch=${encodeURIComponent(query)}&srlimit=6`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) }
      );
      if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
      const j = await res.json();
      const out = [];
      for (const r of j?.query?.search ?? []) {
        out.push({
          title: `${r.title} \u2014 Wikipedia (${lang})`,
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(r.title).replace(/ /g, "_"))}`,
          snippet: stripTags(String(r.snippet ?? "")).trim().slice(0, 260),
          source: `wikipedia-${lang}`
        });
      }
      if (out.length) return out;
    } catch {
    }
  }
  return [];
}
async function tavilySearch(env, query) {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.JINX_TAVILY_KEY}` },
    body: JSON.stringify({
      query,
      max_results: 8,
      search_depth: "advanced",
      include_answer: true
    }),
    signal: AbortSignal.timeout(2e4)
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const j = await res.json();
  const hits = (j?.results ?? []).map((r) => ({
    title: String(r?.title ?? "").trim().slice(0, 200),
    url: String(r?.url ?? ""),
    snippet: String(r?.content ?? "").trim().slice(0, 260),
    // the whole point of Tavily: the content IS the answer
    ...r?.content ? { content: String(r.content).slice(0, 1500) } : {},
    ...r?.published_date ? { date: String(r.published_date).slice(0, 60) } : {},
    source: "tavily"
  })).filter((h) => /^https?:\/\//.test(h.url));
  return hits;
}
async function serperSearch(env, query) {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": String(env.JINX_SERPER_KEY) },
    body: JSON.stringify({ q: query, num: 10 }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Serper ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of [...j?.organic ?? [], ...j?.news ?? []]) {
    if (!r?.link || !/^https?:\/\//.test(r.link)) continue;
    hits.push({
      title: String(r.title ?? "").trim().slice(0, 200),
      url: String(r.link),
      snippet: String(r.snippet ?? "").trim().slice(0, 260),
      ...r?.date ? { date: String(r.date).slice(0, 60) } : {},
      source: "serper-google"
    });
    if (hits.length >= 8) break;
  }
  return hits;
}
async function braveSearch(env, query) {
  const u = new URL("https://api.search.brave.com/res/v1/web/search");
  u.searchParams.set("q", query);
  u.searchParams.set("count", "10");
  const res = await fetch(u.toString(), {
    headers: { Accept: "application/json", "Accept-Encoding": "gzip", "X-Subscription-Token": String(env.JINX_BRAVE_KEY) },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Brave ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.web?.results ?? []) {
    if (!r?.url || !/^https?:\/\//.test(r.url)) continue;
    hits.push({
      title: String(r.title ?? "").trim().slice(0, 200),
      url: String(r.url),
      snippet: String(r.description ?? "").trim().slice(0, 260),
      ...r?.age ? { date: String(r.age).slice(0, 60) } : {},
      source: "brave"
    });
    if (hits.length >= 8) break;
  }
  return hits;
}
async function exaSearch(env, query) {
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": String(env.JINX_EXA_KEY) },
    body: JSON.stringify({
      query,
      numResults: 8,
      contents: { text: { maxCharacters: 1500 } }
    }),
    signal: AbortSignal.timeout(2e4)
  });
  if (!res.ok) throw new Error(`Exa ${res.status}`);
  const j = await res.json();
  const hits = (j?.results ?? []).map((r) => ({
    title: String(r?.title ?? "").trim().slice(0, 200),
    url: String(r?.url ?? ""),
    snippet: String(r?.text ?? "").trim().slice(0, 260),
    ...r?.text ? { content: String(r.text).slice(0, 1500) } : {},
    ...r?.publishedDate ? { date: String(r.publishedDate).slice(0, 60) } : {},
    source: "exa"
  })).filter((h) => /^https?:\/\//.test(h.url));
  return hits;
}
async function arxivSearch(query) {
  const res = await fetch(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=6&sortBy=relevance`,
    { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) }
  );
  if (!res.ok) throw new Error(`arXiv ${res.status}`);
  const xml = await res.text();
  const hits = [];
  for (const it of xml.split(/<entry>/i).slice(1)) {
    const t = /<title>([\s\S]{1,400}?)<\/title>/i.exec(it);
    const l = /<id>([\s\S]{1,300}?)<\/id>/i.exec(it);
    const s = /<summary>([\s\S]{1,1200}?)<\/summary>/i.exec(it);
    const p = /<published>([\s\S]{1,30}?)<\/published>/i.exec(it);
    if (!t || !l) continue;
    const url = decodeEntities(l[1]).trim();
    if (!/^https?:\/\//.test(url)) continue;
    hits.push({
      title: stripTags(decodeEntities(t[1])).trim(),
      url,
      snippet: s ? stripTags(decodeEntities(s[1])).trim().slice(0, 260) : "",
      ...p ? { date: p[1].trim().slice(0, 10) } : {},
      source: "arxiv"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
async function crossrefSearch(query) {
  const u = new URL("https://api.crossref.org/works");
  u.searchParams.set("query", query);
  u.searchParams.set("rows", "6");
  u.searchParams.set("select", "title,URL,abstract,issued,container-title");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": `${UA} (mailto:agent@example.com)` },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Crossref ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.message?.items ?? []) {
    const title = Array.isArray(r?.title) ? r.title[0] : r?.title;
    if (!title || !r?.URL) continue;
    const year = r?.issued?.["date-parts"]?.[0]?.[0];
    const journal = Array.isArray(r?.["container-title"]) ? r["container-title"][0] : "";
    hits.push({
      title: `${String(title).slice(0, 180)}${journal ? ` \u2014 ${String(journal).slice(0, 60)}` : ""}`,
      url: String(r.URL),
      snippet: r?.abstract ? stripTags(String(r.abstract)).trim().slice(0, 260) : year ? `Published ${year}` : "",
      ...year ? { date: String(year) } : {},
      source: "crossref"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
async function s2Search(query) {
  const u = new URL("https://api.semanticscholar.org/graph/v1/paper/search");
  u.searchParams.set("query", query);
  u.searchParams.set("limit", "6");
  u.searchParams.set("fields", "title,url,abstract,year,venue");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`S2 ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.data ?? []) {
    if (!r?.url) continue;
    hits.push({
      title: `${String(r.title ?? "").slice(0, 180)}${r?.venue ? ` \u2014 ${String(r.venue).slice(0, 60)}` : ""}`,
      url: String(r.url),
      snippet: r?.abstract ? String(r.abstract).trim().slice(0, 260) : r?.year ? `Published ${r.year}` : "",
      ...r?.year ? { date: String(r.year) } : {},
      source: "semantic-scholar"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
async function githubSearch(query) {
  const u = new URL("https://api.github.com/search/repositories");
  u.searchParams.set("q", query);
  u.searchParams.set("sort", "stars");
  u.searchParams.set("per_page", "6");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA, Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.items ?? []) {
    if (!r?.html_url) continue;
    const meta = [];
    if (r?.stargazers_count != null) meta.push(`\u2605 ${r.stargazers_count}`);
    if (r?.language) meta.push(String(r.language));
    if (r?.pushed_at) meta.push(String(r.pushed_at).slice(0, 10));
    hits.push({
      title: `${r.full_name ?? r.html_url}${meta.length ? ` (${meta.join(" \xB7 ")})` : ""}`,
      url: String(r.html_url),
      snippet: String(r?.description ?? "").trim().slice(0, 260),
      source: "github"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
async function stackexchangeSearch(query) {
  const u = new URL("https://api.stackexchange.com/2.3/search/advanced");
  u.searchParams.set("order", "desc");
  u.searchParams.set("sort", "relevance");
  u.searchParams.set("q", query);
  u.searchParams.set("site", "stackoverflow");
  u.searchParams.set("pagesize", "6");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA, "Accept-Encoding": "gzip" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`StackExchange ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.items ?? []) {
    if (!r?.link) continue;
    hits.push({
      title: `${stripTags(String(r.title ?? "")).slice(0, 160)} (score ${r?.score ?? 0}${r?.is_answered ? " \xB7 answered \u2713" : ""})`,
      url: String(r.link),
      snippet: (Array.isArray(r?.tags) ? `tags: ${r.tags.join(", ")} \u2014 ` : "") + (r?.is_answered ? "has an accepted answer" : "no accepted answer yet"),
      source: "stackoverflow"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
async function hnSearch(query) {
  const u = new URL("https://hn.algolia.com/api/v1/search");
  u.searchParams.set("query", query);
  u.searchParams.set("hitsPerPage", "6");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`HN ${res.status}`);
  const j = await res.json();
  const hits = [];
  for (const r of j?.hits ?? []) {
    const url = r?.url || (r?.objectID ? `https://news.ycombinator.com/item?id=${r.objectID}` : "");
    if (!url || !/^https?:\/\//.test(url)) continue;
    hits.push({
      title: `${String(r?.title ?? "").slice(0, 180)} (HN ${r?.points ?? 0} points, ${r?.num_comments ?? 0} comments)`,
      url,
      snippet: String(r?.story_text ?? "").replace(/<[^>]+>/g, "").trim().slice(0, 260),
      source: "hackernews"
    });
    if (hits.length >= 6) break;
  }
  return hits;
}
function detectTopic(q, forced) {
  const f = String(forced || "").toLowerCase();
  if (f === "general" || f === "news" || f === "scholar" || f === "code") return f;
  if (/arxiv|\bpapers?\b|\bstud(y|ies)\b|research|journal|thesis|\bdoi\b|scholar|academic|pubmed|literature|systematic review|مقاله|پایان‌نامه|پایان نامه|علمی|پژوهش/i.test(q)) return "scholar";
  if (/github|\bnpm\b|pypi|library|package|api docs|documentation|stack ?overflow|\berror\b|exception|stack ?trace|\bdebug|compile|regex|snippet|source code|کد|برنامه‌نویسی|برنامه نویسی|کتابخانه|ارور|خطا/i.test(q)) return "code";
  if (/\bnews\b|latest|today|yesterday|this week|breaking|\bprice\b|stock|dollar|bitcoin|\bupdate\b|خبر|آخرین|امروز|دیروز|قیمت|دلار|بورس|تومان/i.test(q)) return "news";
  if (/[\u0600-\u06FF]/.test(q)) return "news";
  return "general";
}
async function openverseImages(query) {
  const u = new URL("https://api.openverse.org/v1/images/");
  u.searchParams.set("q", query);
  u.searchParams.set("page_size", "8");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Openverse ${res.status}`);
  const j = await res.json();
  const out = [];
  for (const r of j?.results ?? []) {
    if (!r?.url || !/^https?:\/\//.test(r.url)) continue;
    out.push({
      title: String(r.title ?? "image").slice(0, 120),
      image_url: String(r.url),
      page_url: String(r.foreign_landing_url ?? r.url),
      ...r?.thumbnail ? { thumbnail: String(r.thumbnail) } : {},
      ...r?.creator ? { creator: String(r.creator).slice(0, 80) } : {},
      ...r?.license ? { license: `${r.license}${r.license_version ? " " + r.license_version : ""}` } : {},
      source: "openverse"
    });
    if (out.length >= 8) break;
  }
  return out;
}
async function commonsImages(query) {
  const u = new URL("https://commons.wikimedia.org/w/api.php");
  u.searchParams.set("action", "query");
  u.searchParams.set("generator", "search");
  u.searchParams.set("gsrsearch", `filetype:bitmap|drawing ${query}`);
  u.searchParams.set("gsrlimit", "8");
  u.searchParams.set("gsrnamespace", "6");
  u.searchParams.set("prop", "imageinfo");
  u.searchParams.set("iiprop", "url|extmetadata");
  u.searchParams.set("iiurlwidth", "900");
  u.searchParams.set("format", "json");
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Commons ${res.status}`);
  const j = await res.json();
  const out = [];
  for (const p of Object.values(j?.query?.pages ?? {})) {
    const ii = p?.imageinfo?.[0];
    if (!ii?.url) continue;
    const md = ii?.extmetadata ?? {};
    out.push({
      title: String(p.title ?? "file").replace(/^File:/, "").slice(0, 120),
      image_url: String(ii.thumburl || ii.url),
      page_url: String(ii.descriptionurl || ii.url),
      ...md?.Artist?.value ? { creator: stripTags(String(md.Artist.value)).slice(0, 80) } : {},
      ...md?.LicenseShortName?.value ? { license: String(md.LicenseShortName.value).slice(0, 40) } : {},
      source: "wikimedia-commons"
    });
    if (out.length >= 8) break;
  }
  return out;
}
async function fetchResultContent(url, chars, timeoutMs = 9e3) {
  try {
    const res = await safeFetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/json,text/*;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(timeoutMs),
      maxBytes: 1.5 * 1024 * 1024
    });
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (!/text\/html|json|text\//i.test(ct)) return null;
    const { text: body } = await readCappedText(res, 1.5 * 1024 * 1024);
    const text = /json/i.test(ct) ? body : htmlToText(body);
    const clean = text.replace(/\n{3,}/g, "\n\n").trim();
    return clean ? clean.slice(0, chars) : null;
  } catch {
    return null;
  }
}
async function readPage(url, maxChars) {
  const res = await safeFetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/json,text/*;q=0.9,*/*;q=0.5" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    maxBytes: FETCH_BODY_CAP
  });
  const ct = (res.headers.get("content-type") || "").split(";")[0].trim();
  if (/text\/html/i.test(ct)) {
    const { text: html } = await readCappedText(res, FETCH_BODY_CAP);
    const full = htmlToText(html);
    const links = extractLinks(html, url, 20);
    return {
      url,
      status: res.status,
      content_type: ct,
      title: extractTitle(html),
      description: extractDescription(html),
      text: truncate(full, maxChars),
      links,
      truncated: full.length > maxChars
    };
  }
  if (/json|text\//i.test(ct)) {
    const { text: body } = await readCappedText(res, FETCH_BODY_CAP);
    let pretty = body;
    if (/json/i.test(ct)) {
      try {
        pretty = JSON.stringify(JSON.parse(body), null, 1);
      } catch {
      }
    }
    return {
      url,
      status: res.status,
      content_type: ct,
      title: null,
      description: null,
      text: truncate(pretty, maxChars),
      links: [],
      truncated: pretty.length > maxChars
    };
  }
  const { data: buf } = await readCappedBody(res, 512 * 1024);
  return {
    url,
    status: res.status,
    content_type: ct,
    title: null,
    description: null,
    text: "",
    links: [],
    truncated: false,
    binary: { mime: ct || "application/octet-stream", size_kb: Math.round(buf.byteLength / 1024) }
  };
}
async function readPageCached(ctx, url, maxChars) {
  let cache2 = ctx.state.urlCache;
  if (!cache2) {
    cache2 = /* @__PURE__ */ new Map();
    ctx.state.urlCache = cache2;
  }
  const hit = cache2.get(url);
  if (hit && (!hit.truncated || hit.text.length >= Math.min(maxChars, 4e4))) {
    const text = hit.text.length > maxChars ? hit.text.slice(0, maxChars) : hit.text;
    return { ...hit, text, truncated: hit.text.length > maxChars };
  }
  const page = await readPage(url, Math.max(maxChars, hit ? Math.min(4e4, maxChars * 2) : maxChars));
  if (cache2.size >= URL_CACHE_MAX) cache2.delete(cache2.keys().next().value);
  cache2.set(url, page);
  return page;
}
var UA = "Mozilla/5.0 (compatible; JinxAgentBot/1.0; +https://telegram.org/bots)";
var ALLOWED = /^https?:\/\//i;
var FETCH_TIMEOUT_MS = 3e4;
var SEARCH_TIMEOUT_MS = 15e3;
var FETCH_BODY_CAP = 4 * 1024 * 1024;
var URL_CACHE_MAX = 12;
var webTools = [
  {
    meta: {
      name: "web_search",
      group: "web_search",
      emoji: "\u{1F50D}",
      spec: {
        type: "function",
        function: {
          name: "web_search",
          description: `Search the web and get REAL CONTENT, not just teasers: besides ranked {title, url, snippet}, the top hits are FETCHED and their readable page text (~1500 chars each) is included as each result's "content" field \u2014 one well-formed search is usually enough to answer. TOPICS are routed automatically (or set topic yourself): general web (Bing \u2192 Google News \u2192 DuckDuckGo/Mojeek), news (Bing News RSS + Google News \u2014 fresh DATED results, the best free path for Persian/current events), scholar (arXiv + Crossref + Semantic Scholar \u2014 papers with abstracts), code (GitHub + Stack Overflow + Hacker News \u2014 repos with stars, answered Q&A). The "engines" field says which engines answered; news/scholar results carry a "date". If the owner configured premium providers (Tavily/Serper/Brave/Exa) they run FIRST with even better results. For PICTURES use search_images instead. Workflow: ONE good query \u2192 read the included content \u2192 read_urls the best pages for depth (reading is unlimited) \u2192 synthesize. Search again ONLY for a genuinely different sub-topic or when these results are clearly off-target \u2014 re-searching the same question just burns time. Options: topic (general|news|scholar|code, default auto-detect); max_results 1-8 (default 6); deep:false skips content fetching when you only need leads.`,
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Search query" },
              topic: { type: "string", enum: ["general", "news", "scholar", "code"], description: "Search vertical (default: auto-detect from the query)" },
              max_results: { type: "integer", description: "Max results (1-8, default 6)" },
              deep: { type: "boolean", description: "Fetch page content for the top hits (default true; scholar/code verticals skip it \u2014 their snippets ARE the content)" }
            },
            required: ["query"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const q = String(args.query || "").trim();
      if (!q) return { error: "query required" };
      const used = (ctx.state.searchCalls || 0) + 1;
      ctx.state.searchCalls = used;
      const queryCache = ctx.state.searchQueries || /* @__PURE__ */ new Map();
      ctx.state.searchQueries = queryCache;
      const nq = normQuery(q);
      if (queryCache.has(nq)) {
        const cached = queryCache.get(nq);
        return {
          query: q,
          repeated: true,
          results: cached.results ?? [],
          ...cached.engine_status ? { engine_status: cached.engine_status } : {},
          note: "Identical to a query you already ran this turn \u2014 same results re-served from cache (no new fetch). To go deeper: read a page (read_urls/open_url). Search again only for a genuinely DIFFERENT sub-topic."
        };
      }
      let hits = [];
      const engineStatus = [];
      const usedEngines = [];
      const topic = detectTopic(q, args.topic);
      const rtlQuery = /[\u0600-\u06FF]/.test(q);
      const penv = ctx.env;
      const premium = [];
      if (penv.JINX_TAVILY_KEY) premium.push({ engine: "tavily", fn: () => tavilySearch(penv, q) });
      if (penv.JINX_SERPER_KEY) premium.push({ engine: "serper", fn: () => serperSearch(penv, q) });
      if (penv.JINX_BRAVE_KEY) premium.push({ engine: "brave", fn: () => braveSearch(penv, q) });
      if (penv.JINX_EXA_KEY) premium.push({ engine: "exa", fn: () => exaSearch(penv, q) });
      const searxUrls = String(ctx.env.JINX_SEARXNG_URLS || "").split(",").map((s) => s.trim()).filter(Boolean);
      const searx = searxUrls.map((u) => ({ engine: "searxng", fn: () => searxngJson(u, q) }));
      let attempts;
      switch (topic) {
        case "scholar":
          attempts = [
            ...premium,
            ...searx,
            { engine: "arxiv", fn: () => arxivSearch(q) },
            { engine: "crossref", fn: () => crossrefSearch(q) },
            { engine: "semantic-scholar", fn: () => s2Search(q) },
            { engine: "wikipedia", fn: () => wikiSearch(q) }
          ];
          break;
        case "code":
          attempts = [
            ...premium,
            ...searx,
            { engine: "github", fn: () => githubSearch(q) },
            { engine: "stackoverflow", fn: () => stackexchangeSearch(q) },
            { engine: "hackernews", fn: () => hnSearch(q) },
            { engine: "ddg-html", fn: () => ddgHtml(void 0, q) },
            { engine: "mojeek", fn: () => mojeekHtml(q) }
          ];
          break;
        case "news":
          attempts = [
            ...premium,
            ...searx,
            { engine: "bing-news", fn: () => bingNewsRss(q) },
            { engine: "google-news", fn: () => gnewsRss(q) },
            { engine: "ddg-html", fn: () => ddgHtml(void 0, q) },
            { engine: "ddg-lite", fn: () => ddgLite(q) },
            { engine: "mojeek", fn: () => mojeekHtml(q) },
            { engine: "wikipedia", fn: () => wikiSearch(q) }
          ];
          break;
        default:
          attempts = [
            ...premium,
            ...searx,
            ...rtlQuery ? [{ engine: "bing-news", fn: () => bingNewsRss(q) }] : [
              { engine: "bing", fn: () => bingHtml(void 0, q) },
              { engine: "google-news", fn: () => gnewsRss(q) }
            ],
            { engine: "ddg-html", fn: () => ddgHtml(void 0, q) },
            { engine: "ddg-lite", fn: () => ddgLite(q) },
            { engine: "mojeek", fn: () => mojeekHtml(q) },
            { engine: "wikipedia", fn: () => wikiSearch(q) }
          ];
      }
      for (const attempt of attempts) {
        if (hits.length >= 5) break;
        try {
          if (ctx.subreq) ctx.subreq.used++;
          const got = await attempt.fn();
          engineStatus.push({ engine: attempt.engine, outcome: got.length ? `${got.length} hits` : "0 results" });
          if (got.length) {
            usedEngines.push(attempt.engine);
            hits.push(...got);
          }
        } catch (e) {
          engineStatus.push({ engine: attempt.engine, outcome: e instanceof Error ? e.message : String(e) });
        }
      }
      if (!hits.length) {
        queryCache.set(nq, { results: [], engine_status: engineStatus });
        return {
          query: q,
          error: "No search results.",
          engine_status: engineStatus,
          guidance: "Every engine failed or came back empty from this host. Do NOT retry with reworded queries \u2014 they will fail the same way. Instead: open_url a known relevant site directly (e.g. the site's search or a section page), or answer from your own knowledge and say the web check failed."
        };
      }
      const seen = /* @__PURE__ */ new Set();
      const perDomain = /* @__PURE__ */ new Map();
      const cleaned = [];
      for (const h of hits) {
        if (!h?.url || !/^https?:\/\//i.test(h.url)) continue;
        if (/duckduckgo\.com\/(y\.js|ad\.js)/i.test(h.url)) continue;
        let host = "";
        try {
          host = new URL(h.url).hostname.replace(/^www\./, "");
        } catch {
          continue;
        }
        if (seen.has(h.url)) continue;
        const dc = perDomain.get(host) || 0;
        if (dc >= 2) continue;
        seen.add(h.url);
        perDomain.set(host, dc + 1);
        cleaned.push(h);
        if (cleaned.length >= 8) break;
      }
      hits = cleaned;
      const sliced = hits.slice(0, Math.min(8, Math.max(1, Number(args.max_results) || 6)));
      const deep = args.deep !== false && topic !== "scholar" && topic !== "code";
      const enrichN = deep ? Math.min(3, sliced.length) : 0;
      const alreadyHaveContent = sliced.filter((h) => h.content).length;
      if (enrichN > 0) {
        const picked = [];
        const hosts = /* @__PURE__ */ new Set();
        for (let i = 0; i < sliced.length && picked.length < enrichN; i++) {
          if (sliced[i].content) continue;
          let host = "";
          try {
            host = new URL(sliced[i].url).hostname.replace(/^www\./, "");
          } catch {
          }
          if (host && hosts.has(host)) continue;
          if (host) hosts.add(host);
          picked.push(i);
        }
        for (let i = 0; i < sliced.length && picked.length < enrichN; i++) if (!picked.includes(i)) picked.push(i);
        const contents = await Promise.allSettled(picked.map((i) => {
          if (ctx.subreq) ctx.subreq.used++;
          return fetchResultContent(sliced[i].url, 1500);
        }));
        let fetched = 0;
        picked.forEach((idx, k) => {
          const r = contents[k];
          if (r.status === "fulfilled" && r.value) {
            sliced[idx].content = r.value;
            fetched++;
          }
        });
        queryCache.set(nq, { results: sliced, engines: usedEngines, engine_status: engineStatus });
        return {
          query: q,
          topic,
          results: sliced,
          engines: usedEngines,
          content_fetched: fetched + alreadyHaveContent,
          searches_used: used,
          ...fetched === 0 && alreadyHaveContent === 0 ? { note: "Page contents could not be fetched (sites blocked/slow) \u2014 read a promising URL with read_urls, or work with the snippets." } : {}
        };
      }
      queryCache.set(nq, { results: sliced, engines: usedEngines, engine_status: engineStatus });
      return {
        query: q,
        topic,
        results: sliced,
        engines: usedEngines,
        content_fetched: alreadyHaveContent,
        searches_used: used,
        note: alreadyHaveContent ? "Snippets + provider content \u2014 read the best pages with read_urls for more depth." : "Snippets only \u2014 read the best pages with read_urls before answering."
      };
    }
  },
  {
    meta: {
      name: "open_url",
      group: "open_url",
      emoji: "\u{1F310}",
      spec: {
        type: "function",
        function: {
          name: "open_url",
          description: "Fetch a URL and return readable text (HTML \u2192 clean text, JSON \u2192 pretty). Also returns title, meta description, and up to 20 links. Best way to read a web page without a real browser.",
          parameters: {
            type: "object",
            properties: {
              url: { type: "string", description: "Absolute http(s) URL" },
              max_chars: { type: "integer", description: "Character budget for returned text (default 12000)" }
            },
            required: ["url"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const url = String(args.url || "").trim();
      if (!ALLOWED.test(url)) return { error: "Only http/https URLs are allowed" };
      const cfg = await (await import("../lib/settings.js")).getConfig(ctx.env);
      const maxChars = Math.min(4e4, Math.max(500, Number(args.max_chars) || cfg.limits.open_url_chars));
      if (ctx.subreq) ctx.subreq.used++;
      try {
        assertSafeUrl(url);
        const cachedHit = ctx.state.urlCache?.has(url);
        const page = await readPageCached(ctx, url, maxChars);
        if (cachedHit && ctx.subreq) ctx.subreq.used--;
        if (page.binary) {
          return {
            url: page.url,
            status: page.status,
            note: "Binary content \u2014 metadata only. Use http_request (small files), or browser tools when available.",
            binary: page.binary
          };
        }
        return page;
      } catch (e) {
        return { error: `Failed to open URL: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
  },
  {
    meta: {
      name: "read_urls",
      group: "open_url",
      emoji: "\u{1F4DA}",
      spec: {
        type: "function",
        function: {
          name: "read_urls",
          description: "Read up to 6 web pages IN PARALLEL in ONE call \u2014 the efficient way to digest a batch of search results or compare pages (6 open_url steps become 1). Returns per-URL title + readable text extract. Use it right after web_search for the top results.",
          parameters: {
            type: "object",
            properties: {
              urls: {
                type: "array",
                description: "Absolute http(s) URLs (2-6, duplicates removed)",
                items: { type: "string" }
              },
              max_chars_each: { type: "integer", description: "Character budget per page (default 4000, max 8000)" }
            },
            required: ["urls"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const rawUrls = (Array.isArray(args.urls) ? args.urls : []).map((u) => String(u || "").trim());
      const urls = [...new Set(rawUrls)].filter((u) => ALLOWED.test(u)).slice(0, 6);
      if (urls.length < 2) return { error: "Pass 2-6 valid http(s) URLs (for a single page use open_url)." };
      const perPage = Math.min(8e3, Math.max(1e3, Number(args.max_chars_each) || 4e3));
      const urlCache = ctx.state.urlCache;
      const fresh = urls.filter((u) => !urlCache?.has(u));
      if (ctx.subreq) ctx.subreq.used += fresh.length;
      const pages = await Promise.allSettled(urls.map((u) => readPageCached(ctx, u, perPage)));
      const out = pages.map((p, i) => {
        if (p.status === "rejected") {
          return { url: urls[i], error: `fetch failed: ${p.reason instanceof Error ? p.reason.message.slice(0, 160) : String(p.reason).slice(0, 160)}` };
        }
        const page = p.value;
        if (page.binary) return { url: page.url, status: page.status, note: "binary content \u2014 skipped", binary: page.binary };
        return {
          url: page.url,
          status: page.status,
          title: page.title,
          description: page.description ?? null,
          text: page.text,
          truncated: page.truncated
        };
      });
      const okCount = out.filter((o) => !("error" in o)).length;
      return {
        pages_read: okCount,
        pages_failed: out.length - okCount,
        pages: out,
        note: okCount ? void 0 : "All fetches failed \u2014 try open_url on one URL to see the actual error, or search for other sources."
      };
    }
  },
  {
    meta: {
      name: "http_request",
      group: "http_request",
      emoji: "\u{1F517}",
      spec: {
        type: "function",
        function: {
          name: "http_request",
          description: "Raw HTTP request to any REST API (GET/POST/PUT/PATCH/DELETE). Use for APIs, JSON endpoints, downloads of small files. Returns status, selected headers, and body (text, or base64 for binary up to 128KB).",
          parameters: {
            type: "object",
            properties: {
              method: { type: "string", description: "HTTP method (default GET)" },
              url: { type: "string" },
              headers: { type: "object", description: 'Request headers, e.g. {"Accept":"application/json","X-Api-Key":"..."}' },
              body: { type: "string", description: "Request body (raw string/JSON)" }
            },
            required: ["url"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const url = String(args.url || "").trim();
      if (!ALLOWED.test(url)) return { error: "Only http/https URLs are allowed" };
      const method = String(args.method || "GET").toUpperCase();
      if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(method)) return { error: "method not allowed" };
      const h = {};
      if (args.headers && typeof args.headers === "object") {
        for (const [k, v] of Object.entries(args.headers)) {
          const key = String(k);
          if (/^(host|content-length|transfer-encoding|connection)$/i.test(key)) continue;
          h[key] = String(v);
        }
      }
      h["User-Agent"] = h["User-Agent"] || UA;
      if (ctx.subreq) ctx.subreq.used++;
      try {
        assertSafeUrl(url);
        const res = await safeFetch(url, {
          method,
          headers: h,
          body: args.body != null ? String(args.body) : void 0,
          signal: AbortSignal.timeout(45e3),
          // APIs can be slow, but never hang the turn
          maxBytes: 2 * 1024 * 1024
        });
        const ct = res.headers.get("content-type") || "";
        const headersOut = {
          "content-type": ct
        };
        for (const k of ["retry-after", "x-ratelimit-remaining", "x-ratelimit-limit", "location"]) {
          const v = res.headers.get(k);
          if (v) headersOut[k] = v;
        }
        if (/text|json/i.test(ct)) {
          const { text: body, truncated: truncated2 } = await readCappedText(res, 256 * 1024);
          return { status: res.status, headers: headersOut, body: truncate(body, 6e3), ...truncated2 ? { body_truncated: true } : {} };
        }
        const { data: buf, truncated } = await readCappedBody(res, 129 * 1024);
        if (truncated || buf.byteLength > 128 * 1024) {
          return { status: res.status, headers: headersOut, note: "binary too large (>128KB)", size_kb: Math.round(buf.byteLength / 1024) };
        }
        const { bytesToB64: bytesToB642 } = await import("../lib/util.js");
        return { status: res.status, headers: headersOut, content_type: ct, body_b64: bytesToB642(buf) };
      } catch (e) {
        return { error: `Request failed: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
  },
  {
    // ── v9 — image search: real pictures for real answers ──────────────────
    meta: {
      name: "search_images",
      group: "web_search",
      emoji: "\u{1F5BC}",
      spec: {
        type: "function",
        function: {
          name: "search_images",
          description: "Search the web for REAL IMAGES by keyword \u2014 photos, illustrations, diagrams from free image indexes (Openverse: Flickr/museums/NASA/..., Wikimedia Commons). Returns direct image URLs + the page each image comes from + creator/license. Show them to the user with send_photo(url=...) \u2014 one image \u2014 or send_photo(urls:[...]) for a swipeable gallery. Works for Persian and English queries. The license field matters for anything published: prefer CC0/CC-BY; credit the creator in the caption.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: 'What to find pictures of (be specific: "Persian cat closeup", not "cat")' },
              max_results: { type: "integer", description: "Max images (1-8, default 6)" }
            },
            required: ["query"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const q = String(args.query || "").trim();
      if (!q) return { error: "query required" };
      const used = (ctx.state.searchCalls || 0) + 1;
      ctx.state.searchCalls = used;
      const queryCache = ctx.state.searchQueries || /* @__PURE__ */ new Map();
      ctx.state.searchQueries = queryCache;
      const nq = "img:" + normQuery(q);
      if (queryCache.has(nq)) {
        return {
          query: q,
          repeated: true,
          images: queryCache.get(nq).images ?? [],
          note: "Same image query you already ran this turn \u2014 results re-served from cache. Vary the wording for different pictures."
        };
      }
      const engineStatus = [];
      let images = [];
      for (const attempt of [
        { engine: "openverse", fn: () => openverseImages(q) },
        { engine: "wikimedia-commons", fn: () => commonsImages(q) }
      ]) {
        try {
          if (ctx.subreq) ctx.subreq.used++;
          const got = await attempt.fn();
          engineStatus.push({ engine: attempt.engine, outcome: got.length ? `${got.length} images` : "0 images" });
          images.push(...got);
          if (images.length >= 5) break;
        } catch (e) {
          engineStatus.push({ engine: attempt.engine, outcome: e instanceof Error ? e.message : String(e) });
        }
      }
      const seen = /* @__PURE__ */ new Set();
      images = images.filter((im) => {
        if (!im?.image_url || seen.has(im.image_url)) return false;
        seen.add(im.image_url);
        return true;
      }).slice(0, Math.min(8, Math.max(1, Number(args.max_results) || 6)));
      if (!images.length) {
        queryCache.set(nq, { images: [], engine_status: engineStatus });
        return {
          query: q,
          error: "No images found.",
          engine_status: engineStatus,
          guidance: "Try more generic wording, or English terms (image indexes are Latin-heavy). For a specific site's images, open_url the page and use its image links."
        };
      }
      queryCache.set(nq, { images, engine_status: engineStatus });
      return {
        query: q,
        images,
        engine_status: engineStatus,
        searches_used: used,
        note: "Send with send_photo(url=image_url) or send_photo(urls=[...]) as a gallery. Caption the source/creator when it adds value."
      };
    }
  }
];

export {
  extractTitle,
  htmlToText,
  readPage,
  webTools
};

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/crawl.js

import { assertSafeUrl } from "../lib/ssrf.js";
import { readPage } from "./web.js";

var crawlTools = [
  {
    meta: {
      name: "crawl_site",
      group: "crawl",
      emoji: "\u{1F577}",
      spec: {
        type: "function",
        function: {
          name: "crawl_site",
          description: "Crawl a website: visits pages (same host by default, BFS from the start URL), returns per-page title + preview and the list of discovered-but-not-visited links. Use for mapping a site, gathering structured info, or research. For the full text of a specific page, call open_url on it afterwards.",
          parameters: {
            type: "object",
            properties: {
              start_url: { type: "string", description: "Entry page URL" },
              max_pages: { type: "integer", description: "Pages to visit (1-15, default 8)" },
              same_host: { type: "boolean", description: "Stay on the same host (default true)" },
              chars_per_page: { type: "integer", description: "Preview characters per page (default 900)" }
            },
            required: ["start_url"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const start = String(args.start_url || "").trim();
      if (!/^https?:\/\//i.test(start)) return { error: "start_url must be http(s)" };
      try {
        assertSafeUrl(start);
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
      const cfg = await (await import("../lib/settings.js")).getConfig(ctx.env);
      const maxPages = Math.min(cfg.limits.crawl_pages || 15, 15, Math.max(1, Number(args.max_pages) || 8));
      const sameHost = args.same_host !== false;
      const charsPerPage = Math.min(4e3, Math.max(200, Number(args.chars_per_page) || 900));
      let originHost;
      try {
        originHost = new URL(start).host;
      } catch {
        return { error: "invalid start_url" };
      }
      const queue = [start];
      const seen = /* @__PURE__ */ new Set([start]);
      const visited = [];
      let failures = 0;
      while (visited.length < maxPages && queue.length) {
        const url = queue.shift();
        if (seen.size > 400) break;
        if (ctx.subreq) ctx.subreq.used++;
        let page;
        try {
          page = await readPage(url, charsPerPage);
        } catch {
          failures++;
          continue;
        }
        if (page.binary || !page.text) {
          visited.push({ url, title: page.title, chars: 0, preview: "(no text / binary)" });
          continue;
        }
        visited.push({
          url,
          title: page.title,
          chars: page.text.length,
          preview: page.text.slice(0, charsPerPage)
        });
        for (const l of page.links) {
          if (seen.size > 200) break;
          let u;
          try {
            u = new URL(l.url);
          } catch {
            continue;
          }
          if (!/^https?:$/.test(u.protocol)) continue;
          if (sameHost && u.host !== originHost) continue;
          const clean = u.toString();
          if (seen.has(clean)) continue;
          try {
            assertSafeUrl(clean);
          } catch {
            continue;
          }
          seen.add(clean);
          if (visited.length + queue.length < maxPages + 40) queue.push(clean);
        }
      }
      const pending = [];
      const pendingSeen = /* @__PURE__ */ new Set();
      for (const u of queue) {
        if (pending.length >= 15) break;
        if (pendingSeen.has(u)) continue;
        pendingSeen.add(u);
        pending.push(u);
      }
      return {
        start_url: start,
        pages_visited: visited.length,
        pages: visited,
        discovered_not_visited: pending,
        failures,
        hint: "Call open_url on any page for its full text, or create_file to save the crawl report as a file.",
        limit_note: `crawl limit: ${cfg.limits.crawl_pages} pages (admin-configurable)`
      };
    }
  }
];

export {
  crawlTools
};

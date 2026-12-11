// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/browser.js

import { getConfig } from "../lib/settings.js";
import { assertSafeUrl } from "../lib/ssrf.js";
import { sendPhoto } from "../lib/tg.js";
import { truncate } from "../lib/util.js";
import { JinxSec } from "../security/jinx-sec.js";

function browserSafeUrl(raw) {
  const s = String(raw || "").trim();
  try {
    return { url: assertSafeUrl(s) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
async function launch(ctx) {
  if (ctx.env.BROWSER) {
    if (ctx.state.page) return { page: ctx.state.page };
    try {
      const puppeteer = await import("@cloudflare/puppeteer");
      const browser = await puppeteer.launch(ctx.env.BROWSER);
      const page = await browser.newPage();
      ctx.state.browser = browser;
      ctx.state.page = page;
      return { page };
    } catch (e) {
      return { error: `Failed to launch browser: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  // JinxSec v3 — local fetch+render engine (no real Chromium can run on shared hosting)
  if (ctx.state.page) return { page: ctx.state.page };
  try {
    const page = JinxSec.virtualPage(ctx);
    ctx.state.page = page;
    return { page };
  } catch (e) {
    return { error: `Failed to start the local browser engine: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function bumpOps(ctx) {
  if (ctx.state.browserOpsLimit == null) {
    const cfg = await getConfig(ctx.env);
    ctx.state.browserOpsLimit = Math.max(1, Math.min(60, cfg.limits.browser_ops || 20));
  }
  ctx.state.browserOps = (ctx.state.browserOps || 0) + 1;
  return ctx.state.browserOps <= ctx.state.browserOpsLimit;
}
function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`browser operation timed out (${ms}ms)`)), ms))
  ]);
}
function err(x) {
  return e2s(x);
}
function e2s(x) {
  return x instanceof Error ? x.message : String(x);
}
var BROWSER_UNAVAILABLE = 'Real-browser tools are unavailable: Browser Rendering requires the Cloudflare Workers Paid plan (and the "browser" binding in wrangler.jsonc). Use open_url instead.';
var browserTools = [
  {
    meta: {
      name: "browser_navigate",
      group: "browser",
      emoji: "\u{1F9ED}",
      spec: {
        type: "function",
        function: {
          name: "browser_navigate",
          description: "Open a URL and return the rendered page title and text. Works on every host: static pages are fetched directly; JavaScript-heavy sites (SPAs) are automatically rendered through the built-in rendering fallback. Use for dynamic sites that open_url cannot render.",
          parameters: {
            type: "object",
            properties: {
              url: { type: "string" },
              wait_ms: { type: "integer", description: "Extra wait after load for JS rendering (default 1200)" }
            },
            required: ["url"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const safe = browserSafeUrl(args.url);
      if ("error" in safe) return { error: safe.error };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      try {
        await withTimeout(page.goto(safe.url, { waitUntil: "load", timeout: 45e3 }), 5e4);
        const wait = Math.min(8e3, Math.max(0, Number(args.wait_ms) || 1200));
        await new Promise((r) => setTimeout(r, wait));
        const title = String(await page.evaluate(() => document.title));
        const text = String(await page.evaluate(() => document.body?.innerText || ""));
        return { url: page.url(), title, text: truncate(text, 6e3) };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  },
  {
    meta: {
      name: "browser_screenshot",
      group: "browser",
      emoji: "\u{1F4F8}",
      spec: {
        type: "function",
        function: {
          name: "browser_screenshot",
          description: "Take a real screenshot of the current page. Needs a full browser engine (Cloudflare Browser Rendering) \u2014 where that is not connected it returns a clear error; then read the page with browser_navigate / browser_extract_text instead and describe it.",
          parameters: {
            type: "object",
            properties: {
              full_page: { type: "boolean", description: "Capture full page height (default false)" },
              caption: { type: "string" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      if (!page) return { error: "no active page" };
      try {
        if (args.url) {
          const safe = browserSafeUrl(args.url);
          if ("error" in safe) return { error: safe.error };
          await withTimeout(page.goto(safe.url, { waitUntil: "load", timeout: 45e3 }), 5e4);
        }
        const shot = await withTimeout(
          page.screenshot({ fullPage: !!args.full_page, type: "png" }),
          5e4
        );
        const n = ctx.files.size + 1;
        const name = `screenshot-${n}.png`;
        ctx.files.set(name, { name, data: shot, mime: "image/png" });
        if (ctx.source === "guest") {
          return { saved: name, note: "Guest chats cannot receive files. Screenshot kept in session; suggest the user opens a private chat with the bot." };
        }
        await sendPhoto(ctx.env, ctx.chat.id, { name, data: shot, mime: "image/png" }, args.caption ? String(args.caption) : void 0);
        return { sent: true, file: name, bytes: shot.length };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  },
  {
    meta: {
      name: "browser_scroll",
      group: "browser",
      emoji: "\u{1F5B1}",
      spec: {
        type: "function",
        function: {
          name: "browser_scroll",
          description: "Scroll the active page. Returns the new scroll position and a short text snippet of what is now visible.",
          parameters: {
            type: "object",
            properties: {
              px: { type: "integer", description: "Pixels to scroll (positive = down, default 700)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      try {
        const px = Math.max(-5e3, Math.min(5e3, Number(args.px) || 700));
        const scrollY = Number(
          await page.evaluate((d) => {
            window.scrollBy(0, d);
            return window.scrollY;
          }, px)
        );
        const text = String(await page.evaluate(() => document.body?.innerText || ""));
        return { scrollY, visible_snippet: truncate(text.slice(Math.max(0, text.length - 1500)), 1200) };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  },
  {
    meta: {
      name: "browser_click",
      group: "browser",
      emoji: "\u{1F446}",
      spec: {
        type: "function",
        function: {
          name: "browser_click",
          description: 'Click an element on the active page by CSS selector. On hosts without a full engine, pass a[href="..."] to follow that link directly, or read the page text and navigate with browser_navigate.',
          parameters: {
            type: "object",
            properties: {
              selector: { type: "string" }
            },
            required: ["selector"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      try {
        await withTimeout(page.click(String(args.selector), { timeout: 12e3 }), 2e4);
        await new Promise((r) => setTimeout(r, 900));
        return { clicked: String(args.selector), url: page.url() };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  },
  {
    meta: {
      name: "browser_type",
      group: "browser",
      emoji: "\u2328\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "browser_type",
          description: "Type text into an input on the active page; optionally press Enter to submit (e.g. a search box).",
          parameters: {
            type: "object",
            properties: {
              selector: { type: "string" },
              text: { type: "string" },
              submit: { type: "boolean", description: "Press Enter after typing (default false)" }
            },
            required: ["selector", "text"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      try {
        await withTimeout(page.type(String(args.selector), String(args.text), { delay: 25 }), 2e4);
        if (args.submit) {
          await page.keyboard.press("Enter");
          await new Promise((r) => setTimeout(r, 1400));
        }
        return { typed: String(args.text), url: page.url() };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  },
  {
    meta: {
      name: "browser_extract_text",
      group: "browser",
      emoji: "\u{1F4C4}",
      spec: {
        type: "function",
        function: {
          name: "browser_extract_text",
          description: "Return the full rendered text of the active page (after JS execution) \u2014 more complete than open_url on dynamic sites.",
          parameters: { type: "object", properties: {} }
        }
      }
    },
    handler: async (ctx) => {
      if (!await bumpOps(ctx)) return { error: "browser ops limit for this run reached" };
      const { page, error } = await launch(ctx);
      if (error) return { error };
      try {
        const text = String(await page.evaluate(() => document.body?.innerText || ""));
        return { url: page.url(), text: truncate(text, 12e3) };
      } catch (ex) {
        return { error: err(ex) };
      }
    }
  }
];

export {
  browserSafeUrl,
  browserTools
};

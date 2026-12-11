// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/files.js

import { slideshowHtml } from "../lib/richmedia.js";
import { sendDocument, sendPhoto, sendPhotoByUrl, sendPhotoGroup, sendRichMessage } from "../lib/tg.js";
import { b64ToBytes, isRtlText, mimeFor } from "../lib/util.js";

function safeName(raw) {
  return String(raw || "").replace(/[\\/\0]/g, "_").replace(/\.\./g, "_").replace(/[^\w.\-+() ]/g, "_").slice(0, 120) || "file.txt";
}
var fileTools = [
  {
    meta: {
      name: "create_file",
      group: "files",
      emoji: "\u{1F4E6}",
      spec: {
        type: "function",
        function: {
          name: "create_file",
          description: 'Create a file in memory with ANY extension (txt, md, json, csv, html, js, py, png, zip, pdf \u2014 anything). Use it for reports, code files, datasets, crawl dumps. Then deliver with send_file. Text content: encoding="text". Binary: encoding="base64".',
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", description: 'File name with extension, e.g. "report.md"' },
              content: { type: "string", description: 'File content (text, or base64 when encoding="base64")' },
              encoding: { type: "string", enum: ["text", "base64"], description: 'Default "text"' },
              mime: { type: "string", description: "Optional explicit MIME type (default: derived from extension)" }
            },
            required: ["name", "content"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const cfg = await (await import("../lib/settings.js")).getConfig(ctx.env);
      const name = safeName(args.name);
      const content = String(args.content ?? "");
      const encoding = args.encoding === "base64" ? "base64" : "text";
      let data;
      if (encoding === "base64") {
        try {
          data = b64ToBytes(content.replace(/\s+/g, ""));
        } catch {
          return { error: "invalid base64 content" };
        }
      } else {
        data = new TextEncoder().encode(content);
      }
      const maxBytes = cfg.limits.file_max_kb * 1024;
      if (data.length > maxBytes) {
        return { error: `File too large: ${Math.round(data.length / 1024)}KB > limit ${cfg.limits.file_max_kb}KB (admin can raise it in the panel)` };
      }
      ctx.files.set(name, { name, data, mime: args.mime ? String(args.mime) : mimeFor(name) });
      return { created: name, size_kb: Math.round(data.length / 1024 * 10) / 10, mime: mimeFor(name) };
    }
  },
  {
    meta: {
      name: "send_file",
      group: "files",
      emoji: "\u{1F4E4}",
      spec: {
        type: "function",
        function: {
          name: "send_file",
          description: "Send a previously created file to the user in this chat (as a Telegram document; images are sent as photos). Optionally set a caption.",
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", description: "Name given to create_file (fuzzy match; default: latest created)" },
              caption: { type: "string" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (!ctx.files.size) {
        return {
          error: "No files in this session \u2014 call create_file first (a context hand-off may have dropped an oversized file; re-create it with the FULL content). The user has NOT received anything yet \u2014 do NOT claim a file was sent."
        };
      }
      const want = args.name ? String(args.name) : null;
      let key = null;
      if (want) {
        if (ctx.files.has(want)) key = want;
        else {
          for (const k of ctx.files.keys()) if (k.includes(want) || want.includes(k)) {
            key = k;
            break;
          }
        }
      }
      if (!key) key = [...ctx.files.keys()].pop();
      const f = ctx.files.get(key);
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot receive files. Tell the user to open a private chat with the bot." };
      }
      try {
        if (/^image\//.test(f.mime) && f.data.length < 8 * 1024 * 1024) {
          await sendPhoto(ctx.env, ctx.chat.id, f, args.caption ? String(args.caption) : void 0);
        } else {
          await sendDocument(ctx.env, ctx.chat.id, f, args.caption ? String(args.caption) : void 0);
        }
        return { sent: true, file: f.name, size_kb: Math.round(f.data.length / 1024) };
      } catch (e) {
        return {
          error: `DELIVERY FAILED \u2014 the user did NOT receive "${f.name}": ${e instanceof Error ? e.message : String(e)}. Do NOT tell the user the file was sent. If the error mentions subrequests/capacity, simply re-issue send_file \u2014 a re-issued call runs with a fresh capacity budget.`
        };
      }
    }
  },
  {
    meta: {
      name: "send_photo",
      group: "files",
      emoji: "\u{1F5BC}",
      spec: {
        type: "function",
        function: {
          name: "send_photo",
          description: "Show the user image(s) by direct public URL (Telegram downloads & displays them natively). Single image: pass url. Gallery (2\u201310 images the user can swipe through one by one): pass urls:[\u2026] \u2014 delivered as ONE swipeable slideshow message. Every URL must be a REAL direct image link (jpg/jpeg/png/webp/gif) you obtained from web_search / open_url / crawl_site results in this conversation \u2014 NEVER invent or guess one. If Telegram rejects a URL, try a different direct image URL.",
          parameters: {
            type: "object",
            properties: {
              url: { type: "string", description: "Direct http(s) URL of ONE image (from tool results)" },
              urls: {
                type: "array",
                items: { type: "string" },
                description: "2\u201310 direct image URLs for a swipeable gallery (one message)"
              },
              caption: { type: "string", description: "Optional caption (max ~1000 chars)" },
              chat_id: { type: "integer", description: "Optional: post into a channel/chat the user manages (their channel id from verify_channel). Default: this chat." }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const raw = Array.isArray(args.urls) && args.urls.length ? args.urls.map((u) => String(u || "").trim()) : [String(args.url || "").trim()];
      const urls = [...new Set(raw)].filter((u) => /^https?:\/\/\S+$/i.test(u)).slice(0, 10);
      if (!urls.length) {
        return { error: "No valid http(s) URL. Pass DIRECT image links you actually found via web_search/open_url (jpg/png/webp/gif) \u2014 url for one image, urls:[\u2026] for a gallery." };
      }
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot receive photos. Tell the user to open a private chat with the bot." };
      }
      const caption = args.caption ? String(args.caption).slice(0, 1e3) : void 0;
      let targetId = ctx.chat.id;
      const wanted = Number(args.chat_id) || 0;
      if (wanted && wanted !== ctx.chat.id) {
        const { ensureManageable: ensureManageable2 } = await import("../lib/channels.js");
        const gate = await ensureManageable2(ctx.env, wanted, ctx.user?.id ?? 0, !!ctx.admin, "post");
        if (!gate.ok) return { error: gate.error };
        targetId = wanted;
      }
      if (urls.length === 1) {
        try {
          const msg = await sendPhotoByUrl(ctx.env, targetId, urls[0], caption);
          return { sent: true, message_id: msg?.message_id ?? null, url: urls[0], chat_id: targetId };
        } catch (e) {
          return { error: `Telegram refused this image URL: ${e instanceof Error ? e.message : String(e)} \u2014 find another direct image URL and retry.` };
        }
      }
      try {
        const doc = (caption ? `<p>${caption.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>` : "") + slideshowHtml(urls);
        await sendRichMessage(ctx.env, targetId, { html: doc, is_rtl: isRtlText(caption || "") });
        return { sent: true, gallery: true, count: urls.length, chat_id: targetId };
      } catch {
      }
      try {
        await sendPhotoGroup(ctx.env, targetId, urls, caption);
        return { sent: true, gallery: "album", count: urls.length, chat_id: targetId };
      } catch {
      }
      const sent = [];
      const failed = [];
      for (const u of urls) {
        try {
          await sendPhotoByUrl(ctx.env, targetId, u);
          sent.push(u);
        } catch {
          failed.push(u);
        }
      }
      if (!sent.length) {
        return { error: "Telegram refused every image URL \u2014 find different direct image URLs and retry." };
      }
      return { sent: true, count: sent.length, failed };
    }
  },
  {
    meta: {
      name: "image_gen",
      group: "files",
      emoji: "\u{1F3A8}",
      spec: {
        type: "function",
        function: {
          name: "image_gen",
          description: "Generate a brand-new image from a text prompt (AI image generation) and deliver it straight into this chat. Use when the user wants you to CREATE / DRAW / DESIGN an image, logo concept, illustration, art, scene or mockup \u2014 NOT for finding existing photos (that is search_images). Write the prompt in vivid English (subject + style + mood + composition); translate the request first if it is in another language.",
          parameters: {
            type: "object",
            properties: {
              prompt: { type: "string", description: "Vivid English description of the desired image" },
              caption: { type: "string", description: "Optional caption for the photo (max ~900 chars)" }
            },
            required: ["prompt"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const prompt = String(args.prompt || "").trim().slice(0, 800);
      if (!prompt) return { error: "prompt required" };
      if (ctx.source === "guest") return { error: "Guest chats cannot receive generated images." };
      const seed = Math.floor(Math.random() * 1e9);
      const url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt.slice(0, 700)) + "?width=1024&height=1024&seed=" + seed + "&nologo=true&model=flux";
      try {
        const probe = await fetch(url, { signal: AbortSignal.timeout(9e4) });
        if (!probe.ok) return { error: "Image service rejected the prompt (HTTP " + probe.status + "). Simplify it (shorter, safer, English) and retry." };
      } catch (e) {
        return { error: "Image service unreachable (" + String(e && e.message || e).slice(0, 90) + "). Retry once, or use search_images to find an existing photo instead." };
      }
      try {
        const sent2 = await sendPhotoByUrl(ctx.env, ctx.chat.id, url, args.caption ? String(args.caption).slice(0, 900) : void 0);
        return { generated: true, message_id: sent2?.message_id ?? null, prompt, url };
      } catch (e) {
        return { error: "Telegram could not fetch the generated image: " + (e instanceof Error ? e.message : String(e)) + " \u2014 retry once." };
      }
    }
  }
];

export {
  fileTools
};

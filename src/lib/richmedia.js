// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/richmedia.js

import { mdToTgHtml } from "./format.js";
import { escHtml } from "./util.js";

function harvestUrls(...texts) {
  const out = /* @__PURE__ */ new Set();
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
      out.add(m[0].replace(/[.,;:!?]+$/, ""));
    }
  }
  return out;
}
function splitImageRefs(md) {
  if (!md) return [];
  const vault = [];
  let work = md.replace(/```[\s\S]*?```/g, (m) => {
    vault.push(m);
    return `${vault.length - 1}`;
  });
  work = work.replace(/`[^`\n]+`/g, (m) => {
    vault.push(m);
    return `${vault.length - 1}`;
  });
  const IMG_MD = /!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)(?:\s+(?:"[^"]*"|&quot;[^)]*&quot;))?\)/g;
  const IMG_TAG = /^[ \t]*<img\b[^>]*?src\s*=\s*(?:"(https?:\/\/[^"\s]+)"|'(https?:\/\/[^'\s]+)')[^>]*?\/?>[ \t]*$/gim;
  const cuts = [];
  for (const m of work.matchAll(IMG_MD)) {
    cuts.push({ at: m.index, len: m[0].length, url: m[2], caption: (m[1] || "").trim() });
  }
  for (const m of work.matchAll(IMG_TAG)) {
    const url = m[1] || m[2] || "";
    cuts.push({ at: m.index, len: m[0].length, url, caption: "" });
  }
  cuts.sort((a, b) => a.at - b.at);
  const clean = [];
  let lastEnd = -1;
  for (const c of cuts) {
    if (c.at < lastEnd) continue;
    clean.push(c);
    lastEnd = c.at + c.len;
  }
  const segs = [];
  let pos = 0;
  for (const c of clean) {
    if (c.at > pos) segs.push({ type: "text", text: work.slice(pos, c.at) });
    segs.push({ type: "image", image: { url: c.url, caption: c.caption } });
    pos = c.at + c.len;
  }
  if (pos < work.length) segs.push({ type: "text", text: work.slice(pos) });
  return segs.map(
    (s) => s.type === "text" ? {
      type: "text",
      text: s.text.replace(/\u0003(\d+)\u0003/g, (_m, i) => vault[+i] ?? "")
    } : s
  );
}
function isVerified(img, verified) {
  if (!HTTP_SRC.test(img.url)) return false;
  return verified.size === 0 ? false : verified.has(img.url.replace(/[.,;:!?]+$/, ""));
}
function cleanCaption(caption) {
  const c = caption.trim();
  if (!c || /^https?:\/\//i.test(c) || c.length > 120) return "";
  return c;
}
function figure(img) {
  const cap = cleanCaption(img.caption);
  return cap ? `<figure><img src="${escHtml(img.url)}"/><figcaption>${escHtml(cap)}</figcaption></figure>` : `<figure><img src="${escHtml(img.url)}"/></figure>`;
}
function linkLine(img) {
  const cap = cleanCaption(img.caption);
  return cap ? `[\u{1F5BC} ${cap}](${img.url})` : `[\u{1F5BC}](${img.url})`;
}
function composeRichDoc(segments, verified) {
  const out = [];
  let mediaBudget = MAX_INLINE_IMAGES;
  let run = [];
  const flushRun = () => {
    if (!run.length) return;
    const imgs = run.splice(0);
    if (imgs.length >= 2) {
      out.push(`<tg-slideshow>${imgs.map(figure).join("")}</tg-slideshow>`);
    } else {
      out.push(figure(imgs[0]));
    }
  };
  for (const seg of segments) {
    if (seg.type === "text") {
      if (!seg.text.trim()) continue;
      flushRun();
      const html = mdToTgHtml(seg.text.trim());
      if (html) out.push(html);
      continue;
    }
    if (mediaBudget <= 0 || !isVerified(seg.image, verified)) {
      flushRun();
      const asText = linkLine(seg.image);
      const html = mdToTgHtml(asText);
      if (html) out.push(html);
      continue;
    }
    mediaBudget--;
    run.push(seg.image);
  }
  flushRun();
  return out.join("\n");
}
function imageUrlsOf(segments, verified) {
  const urls = [];
  for (const seg of segments) {
    if (seg.type !== "image") continue;
    if (urls.length >= MAX_INLINE_IMAGES) break;
    if (isVerified(seg.image, verified)) urls.push(seg.image.url);
  }
  return urls;
}
function stripImagesForFallback(segments, verified) {
  const parts = [];
  for (const seg of segments) {
    if (seg.type === "text") {
      parts.push(seg.text);
    } else {
      const keep = isVerified(seg.image, verified);
      parts.push(`
${keep ? `\u{1F5BC} ${cleanCaption(seg.image.caption) || "\u{1F5BC}"}` : linkLine(seg.image)}
`);
    }
  }
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}
function hasImageRefs(segments) {
  return segments.some((s) => s.type === "image");
}
function slideshowHtml(urls) {
  return `<tg-slideshow>${urls.filter((u) => HTTP_SRC.test(u)).map((u) => `<figure><img src="${escHtml(u)}"/></figure>`).join("")}</tg-slideshow>`;
}
var MAX_INLINE_IMAGES = 10;
var HTTP_SRC = /^https?:\/\/\S+$/i;

export {
  composeRichDoc,
  harvestUrls,
  hasImageRefs,
  imageUrlsOf,
  slideshowHtml,
  splitImageRefs,
  stripImagesForFallback
};

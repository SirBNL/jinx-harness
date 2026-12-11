// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/format.js

import { escHtml, isRtlText } from "./util.js";

function mdToTgHtml(md) {
  if (!md) return "";
  const codeBlocks = [];
  let text = md.replace(/```([\w+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const tag = lang ? `<pre><code class="language-${escHtml(lang)}">${escHtml(code.replace(/\n$/, ""))}</code></pre>` : `<pre>${escHtml(code.replace(/\n$/, ""))}</pre>`;
    codeBlocks.push(tag);
    return `\0${codeBlocks.length - 1}\0`;
  });
  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_m, code) => {
    inlineCodes.push(`<code>${escHtml(code)}</code>`);
    return `${inlineCodes.length - 1}`;
  });
  const lines = text.split("\n");
  const out = [];
  let quote = [];
  let table = [];
  const flushQuote = () => {
    if (quote.length) {
      out.push(`<blockquote>${quote.join("\n").trimEnd()}</blockquote>`);
      quote = [];
    }
  };
  const flushTable = () => {
    if (table.length) {
      const rows2 = table.filter((r) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r)).map(
        (r) => r.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim())
      );
      const widths = [];
      for (const r of rows2) r.forEach((c, i) => widths[i] = Math.max(widths[i] ?? 0, c.length));
      const pretty = rows2.map((r) => r.map((c, i) => c.padEnd(widths[i] ?? c.length)).join(" \u2502 ")).join("\n");
      out.push(`<pre>${escHtml(pretty)}</pre>`);
      table = [];
    }
  };
  for (const raw of lines) {
    const line = raw;
    const t = line.trim();
    if (/^\s*\|.*\|?\s*$/.test(t) && t.includes("|")) {
      flushQuote();
      table.push(t);
      continue;
    }
    flushTable();
    if (t.startsWith(">")) {
      quote.push(inline(t.slice(1).trim()));
      continue;
    }
    flushQuote();
    if (!t) {
      out.push("");
      continue;
    }
    if (/^-{3,}$/.test(t)) {
      out.push("\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014");
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      out.push(`<b>${inline(h[2])}</b>`);
      continue;
    }
    const li = t.match(/^[-*+]\s+(.*)$/);
    if (li) {
      out.push(`\u2022 ${inline(li[1])}`);
      continue;
    }
    const oli = t.match(/^(\d+)[.)]\s+(.*)$/);
    if (oli) {
      out.push(`${oli[1]}. ${inline(oli[2])}`);
      continue;
    }
    out.push(inline(t));
  }
  flushQuote();
  flushTable();
  let html = out.join("\n").replace(/\u0000(\d+)\u0000/g, (_m, i) => codeBlocks[+i] ?? "").replace(/\u0001(\d+)\u0001/g, (_m, i) => inlineCodes[+i] ?? "");
  return html;
}
function inline(s) {
  let x = escHtml(s);
  x = x.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_m, label, url) => `<a href="${url}">${label}</a>`);
  x = x.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1");
  x = x.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  x = x.replace(/__([^_\n]+)__/g, "<b>$1</b>");
  x = x.replace(/\*([^*\n]+)\*/g, "<i>$1</i>");
  x = x.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<i>$2</i>");
  x = x.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
  x = x.replace(/\|\|([^|\n]+)\|\|/g, "<tg-spoiler>$1</tg-spoiler>");
  x = x.replace(/\$([^$\n]+)\$/g, "$1");
  return x;
}
function isStandaloneOccurrence(text, idx, alt) {
  const before = idx === 0 ? "" : text[idx - 1];
  const after = idx + alt.length >= text.length ? "" : text[idx + alt.length];
  return EDGE_BEFORE.test(before) && EDGE_AFTER.test(after);
}
function premiumize(text, mode, lib, density) {
  if (!lib.size || density <= 0 || !text) return text;
  const vault = [];
  const stash = (s) => {
    vault.push(s);
    return `${vault.length - 1}`;
  };
  let work = text.replace(/```[\s\S]*?```/g, (m) => stash(m));
  work = work.replace(/`[^`\n]+`/g, (m) => stash(m));
  work = work.replace(/\[[^\]]*\]\([^)\s]*(?:\s+&quot;[^)]*&quot;)?\)/g, (m) => stash(m));
  work = work.replace(/<tg-emoji[^>]*>[\s\S]*?<\/tg-emoji>/g, (m) => stash(m));
  work = work.replace(/<tg-button[^>]*>[\s\S]*?<\/tg-button>/g, (m) => stash(m));
  work = work.replace(/<tg-button-row[^>]*>|<\/tg-button-row>/g, (m) => stash(m));
  work = work.replace(/<\/?[a-zA-Z][^>]*>/g, (m) => stash(m));
  work = work.replace(/https?:\/\/\S+/g, (m) => stash(m));
  let budget = density;
  const alts = [...lib.keys()].sort((a, b) => b.length - a.length);
  for (const alt of alts) {
    if (budget <= 0) break;
    const id = lib.get(alt);
    for (let idx = work.indexOf(alt); idx !== -1; idx = work.indexOf(alt, idx + 1)) {
      if (budget <= 0) break;
      if (!isStandaloneOccurrence(work, idx, alt)) continue;
      const replacement = mode === "rich" ? `![${alt}](tg://emoji?id=${id})` : `<tg-emoji emoji-id="${id}">${alt}</tg-emoji>`;
      work = work.slice(0, idx) + replacement + work.slice(idx + alt.length);
      budget--;
      break;
    }
  }
  let prev;
  let guard = 0;
  do {
    prev = work;
    work = work.replace(/\u0002(\d+)\u0002/g, (_m, i) => vault[+i] ?? "");
  } while (work !== prev && guard++ < 10);
  return work;
}
var EDGE_BEFORE = /^[\u0002\s(\[{"'«“„'’…\-–—>|*•#>]$/;
var EDGE_AFTER = /^[\u0002\s)\]}."'»”‚…!?;:،؛,\-–—|<]$/;

export {
  isRtlText,
  isStandaloneOccurrence,
  mdToTgHtml,
  premiumize
};

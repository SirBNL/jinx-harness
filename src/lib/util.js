// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/util.js

function now() {
  return Math.floor(Date.now() / 1e3);
}
function msNow() {
  return Date.now();
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function uid() {
  return crypto.randomUUID();
}
function draftId(chatId, seed) {
  let h = (chatId ^ 2654435769) >>> 0;
  const s = `${chatId}:${seed}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 2246822507) >>> 0;
    h = (h ^ h >>> 13) >>> 0;
  }
  h = (h ^ h >>> 16) >>> 0;
  return h === 0 ? 1 : h;
}
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}
function escHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function isRtlText(text) {
  if (!text) return false;
  const sample = text.slice(0, 400);
  const rtl = (sample.match(new RegExp(RTL_RANGES, "g")) || []).length;
  const letters = (sample.match(/[\p{L}]/gu) || []).length || 1;
  return rtl / letters > 0.3;
}
function jsonTry(raw, fallback) {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function truncate(s, n, marker = "\n\u2026[truncated]") {
  if (!s) return s;
  if (s.length <= n) return s;
  return s.slice(0, Math.max(0, n - marker.length)) + marker;
}
function pickLang(userLang, defaultLang = "fa") {
  const l = (userLang || "").toLowerCase();
  if (l) return l.slice(0, 2);
  return defaultLang;
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let bin = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function mimeFor(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  return MIME[ext] || "application/octet-stream";
}
var RTL_RANGES = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
var MIME = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/typescript",
  jsx: "text/javascript",
  py: "text/x-python",
  rb: "text/x-ruby",
  go: "text/x-go",
  rs: "text/x-rust",
  java: "text/x-java-source",
  c: "text/x-c",
  cpp: "text/x-c++",
  sh: "text/x-shellscript",
  yml: "text/yaml",
  yaml: "text/yaml",
  xml: "application/xml",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  bmp: "image/bmp",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  "7z": "application/x-7z-compressed",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
var Throttle = class {
  constructor(minMs, minChars) {
    this.minMs = minMs;
    this.minChars = minChars;
  }
  minMs;
  minChars;
  last = 0;
  lastLen = 0;
  /** Returns true when an update should be pushed now. */
  due(currentText) {
    const t = Date.now();
    const enoughNew = currentText.length - this.lastLen >= this.minChars;
    if (t - this.last >= this.minMs && (enoughNew || this.last === 0)) {
      this.last = t;
      this.lastLen = currentText.length;
      return true;
    }
    return false;
  }
  force() {
    this.last = Date.now();
    this.lastLen = 0;
  }
};

export {
  Throttle,
  b64ToBytes,
  bytesToB64,
  clamp,
  draftId,
  escHtml,
  isRtlText,
  jsonTry,
  mimeFor,
  msNow,
  now,
  pickLang,
  sleep,
  truncate,
  uid
};

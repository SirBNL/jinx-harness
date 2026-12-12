// Jinx Harness v2.6 — Second-Brain Personal Document Engine (SQLite FTS5 + Fuzzy + Bilingual Concept Vector)
// Zero external npm dependencies. Runs identically on cPanel shared hosting (node:sqlite / sql.js) and Cloudflare D1.
// Supports: PDF (with ToUnicode CMap for Persian/Unicode + page tracking), DOCX, XLSX, PPTX, Markdown, HTML, CSV, JSON, Code & Text.

import { inflateSync, inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { now } from "./util.js";

const MAX_INGEST_BYTES = 20 * 1024 * 1024;
const MAX_CHUNKS_PER_DOC = 1800;
const VECTOR_DIM = 256;
const SCHEMA_DONE = new WeakSet();
const FTS5_STATE = new WeakMap();

// ─────────────────────────────────────────────────────────────────────────────
// 1. Bilingual Persian + English Linguistic Normalization & Concept Bridges
// ─────────────────────────────────────────────────────────────────────────────

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function toAsciiDigits(s) {
  return String(s || "")
    .replace(/[۰-۹]/g, (ch) => String(PERSIAN_DIGITS.indexOf(ch)))
    .replace(/[٠-٩]/g, (ch) => String(ARABIC_DIGITS.indexOf(ch)))
    .replace(/\u066A/g, "%")
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",");
}

/**
 * Canonicalize Persian/Arabic + English text for indexing and matching.
 * Unifies Arabic/Persian Yeh & Kaf, strips diacritics, normalizes digits, handles ZWNJ consistently.
 */
function normalizeText(raw) {
  if (!raw) return "";
  return toAsciiDigits(String(raw))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // Arabic tashkeel + tatweel
    .replace(/[يیىئ]/g, "ی")
    .replace(/[كک]/g, "ک")
    .replace(/[ةۀ]/g, "ه")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/[\u200B\u200E\u200F\uFEFF]/g, "")
    .replace(/\u200C/g, " ") // ZWNJ -> space (joined variants also generated in tokenizer)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s./:%@_-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  // Persian
  "از", "در", "به", "با", "برای", "که", "را", "این", "آن", "ان", "یک", "و", "یا", "اما", "ولی",
  "هم", "تا", "بر", "بی", "پس", "اگر", "چون", "زیرا", "است", "هست", "بود", "شد", "شود", "می",
  "های", "ها", "تر", "ترین", "خود", "من", "تو", "او", "ما", "شما", "ایشان", "انها", "آنها",
  "چه", "چرا", "کجا", "کی", "چطور", "چند", "هیچ", "همه", "بسیار", "خیلی", "فقط", "تنها",
  "نیز", "حتی", "مگر", "بلکه", "توسط", "دارد", "دارند", "کرد", "کرده", "می شود", "میشود",
  "باید", "نباید", "توان", "میتوان", "توی", "رو", "یه", "اون", "اینجا", "آنجا", "انجا",
  // English
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by",
  "from", "as", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "shall", "should", "can", "could", "may", "might",
  "this", "that", "these", "those", "it", "its", "they", "them", "their", "we", "our", "you",
  "your", "he", "she", "his", "her", "not", "no", "if", "then", "than", "so", "such", "about",
  "into", "over", "after", "before", "between", "under", "again", "what", "which", "who", "how"
]);

function stemToken(tok) {
  if (!tok || tok.length <= 3) return tok;
  // Persian suffix stripping (conservative to avoid over-stemming)
  if (/[\u0600-\u06FF]/.test(tok)) {
    const faSuffixes = ["هایشان", "هایمان", "هایتان", "هایش", "هایم", "هایت", "هایی", "های", "ها", "ترین", "تر", "ات", "ان", "گر", "ای"];
    for (const suf of faSuffixes) {
      if (tok.length >= suf.length + 3 && tok.endsWith(suf)) {
        return tok.slice(0, -suf.length);
      }
    }
    return tok;
  }
  // English lightweight suffix stripping
  if (/^[a-z]+$/.test(tok)) {
    if (tok.length > 5 && tok.endsWith("ies")) return tok.slice(0, -3) + "y";
    if (tok.length > 6 && tok.endsWith("ation")) return tok.slice(0, -5);
    if (tok.length > 6 && tok.endsWith("ment")) return tok.slice(0, -4);
    if (tok.length > 5 && tok.endsWith("ing")) return tok.slice(0, -3);
    if (tok.length > 4 && tok.endsWith("ed")) return tok.slice(0, -2);
    if (tok.length > 4 && tok.endsWith("es")) return tok.slice(0, -2);
    if (tok.length > 3 && tok.endsWith("s") && !tok.endsWith("ss")) return tok.slice(0, -1);
  }
  return tok;
}

// Curated bilingual Persian <-> English concept bridges so cross-lingual and conceptual queries match seamlessly
const CONCEPT_CLUSTERS = [
  ["c_penalty", ["جریمه", "خسارت", "تاخیر", "دیرکرد", "غرامت", "penalty", "fine", "damages", "liquidated", "late fee", "surcharge"]],
  ["c_terminate", ["فسخ", "لغو", "ابطال", "خاتمه", "انصراف", "اقاله", "terminate", "termination", "cancel", "cancellation", "revoke", "rescind"]],
  ["c_price", ["مبلغ", "قیمت", "هزینه", "بها", "تعرفه", "اجرت", "حق الزحمه", "تومان", "ریال", "دلار", "price", "cost", "amount", "fee", "pricing", "total", "budget"]],
  ["c_payment", ["پرداخت", "قسط", "اقساط", "پیش پرداخت", "تسویه", "فاکتور", "صورتحساب", "چک", "سفته", "payment", "invoice", "installment", "deposit", "settlement", "billing"]],
  ["c_deadline", ["مهلت", "موعد", "تاریخ", "سررسید", "زمانبندی", "تحویل", "مدت", "deadline", "due", "schedule", "timeline", "duration", "delivery", "expiry", "expiration"]],
  ["c_warranty", ["گارانتی", "ضمانت", "تضمین", "پشتیبانی", "خدمات پس از فروش", "warranty", "guarantee", "support", "sla", "uptime"]],
  ["c_confidential", ["محرمانگی", "محرمانه", "اسرار", "عدم افشا", "حریم خصوصی", "confidential", "confidentiality", "nda", "secret", "privacy", "non disclosure"]],
  ["c_ip", ["مالکیت فکری", "مالکیت معنوی", "کپی رایت", "سورس کد", "حق تالیف", "امتیاز", "intellectual property", "copyright", "ownership", "source code", "license", "patent"]],
  ["c_liability", ["مسئولیت", "تعهد", "تعهدات", "وظایف", "التزام", "ضامن", "liability", "obligation", "obligations", "responsibility", "indemnity", "indemnification"]],
  ["c_dispute", ["اختلاف", "داوری", "دادگاه", "مرجع قضایی", "حل اختلاف", "شکایت", "dispute", "arbitration", "court", "jurisdiction", "lawsuit", "litigation"]],
  ["c_force_majeure", ["فورس ماژور", "قوه قهریه", "حوادث غیرمترقبه", "تحریم", "جنگ", "زلزله", "force majeure", "act of god", "unforeseen"]],
  ["c_tax", ["مالیات", "ارزش افزوده", "بیمه", "کسورات", "تامین اجتماعی", "tax", "vat", "insurance", "deduction", "withholding"]],
  ["c_discount", ["تخفیف", "کد تخفیف", "آفر", "پیشنهاد ویژه", "کاهش قیمت", "discount", "rebate", "coupon", "offer"]],
  ["c_contract", ["قرارداد", "تفاهم نامه", "توافقنامه", "پیمان", "مبایعه نامه", "اجاره نامه", "contract", "agreement", "mou", "lease", "deed"]],
  ["c_clause", ["ماده", "تبصره", "بند", "فصل", "بخش", "پاراگراف", "article", "clause", "section", "chapter", "paragraph", "amendment"]],
  ["c_rent", ["اجاره", "رهن", "ودیعه", "مستاجر", "موجر", "ملک", "واحد", "تخلیه", "rent", "lease", "deposit", "tenant", "landlord", "property"]],
  ["c_salary", ["حقوق", "دستمزد", "پاداش", "عیدی", "سنوات", "مرخصی", "اضافه کار", "salary", "wage", "bonus", "leave", "overtime", "compensation"]],
  ["c_security", ["امنیت", "احراز هویت", "رمزنگاری", "توکن", "دسترسی", "مجوز", "آسیب پذیری", "security", "auth", "authentication", "encryption", "token", "rbac", "vulnerability"]],
  ["c_database", ["دیتابیس", "پایگاه داده", "جدول", "کوئری", "ایندکس", "تراکنش", "اسکیما", "database", "sql", "schema", "index", "query", "transaction", "migration"]],
  ["c_architecture", ["معماری", "میکروسرویس", "کش", "مقیاس پذیری", "توزیع شده", "الگوریتم", "architecture", "microservice", "cache", "scalability", "distributed", "algorithm"]],
  ["c_api", ["ای پی آی", "اندپوینت", "وب هوک", "درخواست", "پاسخ", "احراز", "api", "endpoint", "webhook", "rest", "graphql", "http", "json"]],
  ["c_exam", ["امتحان", "آزمون", "سوال", "نمره", "تمرین", "پروژه", "جزوه", "فصل", "exam", "test", "quiz", "grade", "homework", "lecture", "syllabus"]],
  ["c_medical", ["دارو", "دوز", "عوارض", "تشخیص", "آزمایش", "درمان", "نسخه", "بیمار", "medicine", "dosage", "side effect", "diagnosis", "lab", "treatment", "patient"]],
  ["c_summary", ["خلاصه", "جمع بندی", "نتیجه گیری", "نکات کلیدی", "چکیده", "summary", "conclusion", "abstract", "overview", "takeaway", "key points"]]
];

const CONCEPT_LOOKUP = new Map();
for (const [cid, terms] of CONCEPT_CLUSTERS) {
  for (const t of terms) {
    const n = normalizeText(t);
    if (!n) continue;
    let arr = CONCEPT_LOOKUP.get(n);
    if (!arr) { arr = []; CONCEPT_LOOKUP.set(n, arr); }
    if (!arr.includes(cid)) arr.push(cid);
    const st = stemToken(n);
    if (st && st !== n) {
      let arr2 = CONCEPT_LOOKUP.get(st);
      if (!arr2) { arr2 = []; CONCEPT_LOOKUP.set(st, arr2); }
      if (!arr2.includes(cid)) arr2.push(cid);
    }
  }
}

function tokenize(text, { keepStopwords = false } = {}) {
  const norm = normalizeText(text);
  if (!norm) return [];
  const raw = norm.split(/\s+/);
  const out = [];
  for (const tok of raw) {
    const clean = tok.replace(/^[^a-z0-9\u0600-\u06FF]+|[^a-z0-9\u0600-\u06FF]+$/g, "");
    if (!clean || clean.length < 2) {
      if (/^\d+$/.test(clean)) out.push(clean);
      continue;
    }
    if (!keepStopwords && STOPWORDS.has(clean)) continue;
    out.push(clean);
  }
  return out;
}

/**
 * Expand normalized text for FTS5 indexing: adds stems + ZWNJ-joined forms + concept bridge tags
 * so FTS5 matches inflected Persian/English words AND cross-lingual concepts natively!
 */
function buildSearchableBody(rawText) {
  const norm = normalizeText(rawText);
  if (!norm) return "";
  const extra = new Set();
  // Also preserve ZWNJ-joined compound forms from original text (e.g. "برنامه‌نویسی" -> "برنامهنویسی")
  const zwnjRe = /[\u0600-\u06FF]+(?:\u200C[\u0600-\u06FF]+)+/g;
  let zm;
  while ((zm = zwnjRe.exec(String(rawText || "")))) {
    const joined = normalizeText(zm[0].replace(/\u200C/g, ""));
    if (joined && joined.length >= 3) extra.add(joined);
  }
  const toks = tokenize(norm);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const st = stemToken(t);
    if (st && st !== t && st.length >= 3) extra.add(st);
    const c1 = CONCEPT_LOOKUP.get(t) || CONCEPT_LOOKUP.get(st);
    if (c1) for (const c of c1) extra.add(c);
    if (i + 1 < toks.length) {
      const bi = t + " " + toks[i + 1];
      const c2 = CONCEPT_LOOKUP.get(bi);
      if (c2) for (const c of c2) extra.add(c);
    }
  }
  if (!extra.size) return norm;
  return norm + " " + Array.from(extra).slice(0, 140).join(" ");
}

/**
 * Extract structured high-signal entities (clauses, dates, percentages, monetary amounts, emails, URLs)
 * to boost precision on factual & legal queries.
 */
function extractEntities(rawText) {
  const s = toAsciiDigits(String(rawText || ""));
  const found = new Set();
  const add = (v) => {
    const c = normalizeText(v);
    if (c && c.length >= 2 && c.length <= 64) found.add(c);
  };
  const patterns = [
    /(?:ماده|تبصره|بند|فصل|بخش)\s*\d{1,4}/gi,
    /(?:article|clause|section|chapter|part|rule)\s*\d{1,4}(?:\.\d{1,3})?/gi,
    /\b(?:13|14|19|20)\d{2}[\/-]\d{1,2}[\/-]\d{1,2}\b/g,
    /\b\d{1,3}(?:,\d{3})+(?:\s*(?:تومان|ریال|میلیون|میلیارد|دلار|یورو|usd|eur|irr|toman))?(?![a-z0-9\u0600-\u06FF])/gi,
    /\b\d{1,3}(?:\.\d{1,2})?\s*(?:%|(?:درصد|percent)(?![a-z\u0600-\u06FF]))/gi,
    /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi,
    /https?:\/\/[^\s<>"{}|\\^`[\]]{4,80}/gi
  ];
  for (const re of patterns) {
    let m;
    let guard = 0;
    while ((m = re.exec(s)) && guard++ < 40) add(m[0]);
  }
  return Array.from(found).slice(0, 40).join(" | ");
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Signed 256-dim Feature-Hashing Bilingual Concept Vector (Int8 Quantized)
// ─────────────────────────────────────────────────────────────────────────────

function fnv1a(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function addFeature(vec, key, weight) {
  const h1 = fnv1a(key, 2166136261);
  const h2 = fnv1a(key, 374761393);
  const idx = h1 & (VECTOR_DIM - 1);
  const sign = (h2 & 1) ? 1 : -1;
  vec[idx] += sign * weight;
}

function computeConceptVector(text, extraHeader = "") {
  const vec = new Float32Array(VECTOR_DIM);
  const full = `${extraHeader || ""} ${text || ""}`;
  const toks = tokenize(full);
  if (!toks.length) return new Int8Array(VECTOR_DIM);

  // Word unigrams + stems + concept clusters + word bigrams + char 3-grams
  const limit = Math.min(toks.length, 320);
  for (let i = 0; i < limit; i++) {
    const t = toks[i];
    const st = stemToken(t);
    addFeature(vec, "w:" + t, 1.0);
    if (st && st !== t) addFeature(vec, "s:" + st, 0.85);
    const c1 = CONCEPT_LOOKUP.get(t) || CONCEPT_LOOKUP.get(st);
    if (c1) {
      for (const cid of c1) addFeature(vec, "k:" + cid, 2.2);
    }
    if (i + 1 < limit) {
      const bi = t + " " + toks[i + 1];
      addFeature(vec, "b:" + bi, 0.75);
      const c2 = CONCEPT_LOOKUP.get(bi);
      if (c2) {
        for (const cid of c2) addFeature(vec, "k:" + cid, 2.6);
      }
    }
    // Character trigrams for fuzzy morphology resilience
    if (t.length >= 4 && t.length <= 24) {
      const padded = "^" + t + "$";
      for (let g = 0; g <= padded.length - 3 && g < 10; g++) {
        addFeature(vec, "g:" + padded.slice(g, g + 3), 0.25);
      }
    }
  }

  // L2 normalize and quantize to Int8 [-127, 127] (only 256 bytes per chunk!)
  let normSq = 0;
  for (let i = 0; i < VECTOR_DIM; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  const out = new Int8Array(VECTOR_DIM);
  if (norm > 1e-8) {
    const scale = 127 / norm;
    for (let i = 0; i < VECTOR_DIM; i++) {
      const v = Math.round(vec[i] * scale);
      out[i] = v > 127 ? 127 : v < -127 ? -127 : v;
    }
  }
  return out;
}

function encodeVec(int8) {
  const u8 = new Uint8Array(int8.buffer, int8.byteOffset, int8.byteLength);
  if (typeof Buffer !== "undefined" && Buffer.from) {
    return Buffer.from(u8).toString("base64");
  }
  let s = "";
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function decodeVec(b64) {
  if (!b64) return null;
  try {
    if (typeof Buffer !== "undefined" && Buffer.from) {
      const b = Buffer.from(b64, "base64");
      if (b.length !== VECTOR_DIM) return null;
      return new Int8Array(b.buffer, b.byteOffset, b.byteLength);
    }
    const bin = atob(b64);
    if (bin.length !== VECTOR_DIM) return null;
    const u8 = new Uint8Array(VECTOR_DIM);
    for (let i = 0; i < VECTOR_DIM; i++) u8[i] = bin.charCodeAt(i);
    return new Int8Array(u8.buffer);
  } catch {
    return null;
  }
}

function cosineInt8(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

function trigramSet(text) {
  const norm = normalizeText(text).replace(/\s+/g, " ");
  const set = new Set();
  if (norm.length < 3) return set;
  const lim = Math.min(norm.length - 2, 1600);
  for (let i = 0; i < lim; i++) {
    const tri = norm.slice(i, i + 3);
    if (tri.trim().length >= 2) set.add(tri);
  }
  return set;
}

function trigramOverlap(queryTris, textNorm) {
  if (!queryTris.size || !textNorm) return 0;
  let hits = 0;
  for (const tri of queryTris) {
    if (textNorm.includes(tri)) hits++;
  }
  return hits / queryTris.size;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Zero-Dependency Multi-Format Document Parsers (PDF, DOCX, XLSX, PPTX, MD, CSV, HTML, Text)
// ─────────────────────────────────────────────────────────────────────────────

function inflateAuto(u8) {
  try { return new Uint8Array(inflateSync(u8)); } catch {}
  try { return new Uint8Array(inflateRawSync(u8)); } catch {}
  return null;
}

function inflateRaw(u8) {
  try { return new Uint8Array(inflateRawSync(u8)); } catch {}
  return null;
}

function u8ToLatin(u8) {
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  }
  return s;
}

function u8ToUtf8(u8) {
  try { return new TextDecoder("utf-8", { fatal: false }).decode(u8); } catch { return u8ToLatin(u8); }
}

function decodeXmlEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

/**
 * Pure-JS ZIP reader using the Central Directory (handles Data Descriptors accurately for DOCX/XLSX/PPTX).
 */
function readZipEntries(u8) {
  const entries = new Map();
  if (!u8 || u8.length < 22) return entries;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  // Locate End of Central Directory (0x06054b50) scanning backwards from end
  const minPos = Math.max(0, u8.length - 65557);
  let eocd = -1;
  for (let i = u8.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return entries;

  const cdCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  let pos = cdOffset;

  for (let i = 0; i < cdCount && pos + 46 <= u8.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOff = view.getUint32(pos + 42, true);
    const name = u8ToUtf8(u8.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || localOff + 30 > u8.length) continue;
    if (view.getUint32(localOff, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > u8.length) continue;

    const rawSlice = u8.subarray(dataStart, dataEnd);
    if (method === 0) {
      entries.set(name, rawSlice);
    } else if (method === 8) {
      const dec = inflateRaw(rawSlice);
      if (dec) entries.set(name, dec);
    }
  }
  return entries;
}

// ── Deep PDF Parser with ToUnicode CMap (Persian/Arabic/Unicode) & Page Tracking ──

function hexToUtf16(hex) {
  const clean = hex.replace(/\s+/g, "");
  if (!clean || clean.length < 2) return "";
  // Pad odd length
  const h = clean.length % 2 === 1 ? clean + "0" : clean;
  if (h.length >= 4 && h.length % 4 === 0) {
    let out = "";
    for (let i = 0; i < h.length; i += 4) {
      const code = parseInt(h.slice(i, i + 4), 16);
      if (code === 0xFEFF) continue;
      if (code >= 0x20 || code === 9 || code === 10 || code === 13) {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }
  let out = "";
  for (let i = 0; i < h.length; i += 2) {
    out += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
  }
  return out;
}

function parsePdfCMap(cmapText) {
  const map = new Map();
  let codeHexLen = 4;

  // beginbfchar ... endbfchar
  const charSecRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = charSecRe.exec(cmapText))) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let p;
    while ((p = pairRe.exec(m[1]))) {
      const src = p[1].toUpperCase();
      codeHexLen = src.length;
      const dst = hexToUtf16(p[2]);
      if (dst) map.set(src, dst);
    }
  }

  // beginbfrange ... endbfrange
  const rangeSecRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = rangeSecRe.exec(cmapText))) {
    const lines = m[1].split(/\r?\n/);
    for (const line of lines) {
      const rm = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/.exec(line);
      if (!rm) continue;
      const startHex = rm[1].toUpperCase();
      codeHexLen = startHex.length;
      const start = parseInt(startHex, 16);
      const end = parseInt(rm[2], 16);
      if (end - start > 512) continue;
      if (rm[3]) {
        const baseDst = parseInt(rm[3], 16);
        for (let c = start; c <= end; c++) {
          const key = c.toString(16).toUpperCase().padStart(codeHexLen, "0");
          map.set(key, String.fromCodePoint(baseDst + (c - start)));
        }
      } else if (rm[4]) {
        const arr = [...rm[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToUtf16(x[1]));
        for (let c = start; c <= end && c - start < arr.length; c++) {
          const key = c.toString(16).toUpperCase().padStart(codeHexLen, "0");
          if (arr[c - start]) map.set(key, arr[c - start]);
        }
      }
    }
  }
  return { map, codeHexLen };
}

function pdfUnescapeLiteral(s) {
  return s.replace(/\\(\r?\n|[nrtbf()\\]|[0-7]{1,3})/g, (_, g) => {
    if (g === "\n" || g === "\r\n") return "";
    if (g === "n") return "\n";
    if (g === "r") return "\r";
    if (g === "t") return "\t";
    if (g === "b" || g === "f") return "";
    if (g === "(" || g === ")" || g === "\\") return g;
    return String.fromCharCode(parseInt(g, 8));
  });
}

function decodePdfHexString(hex, cmaps) {
  const clean = hex.replace(/\s+/g, "").toUpperCase();
  if (!clean) return "";
  // Direct UTF-16BE BOM
  if (clean.startsWith("FEFF")) return hexToUtf16(clean.slice(4));
  // Try merged ToUnicode CMaps first (essential for Persian/Arabic/CJK PDFs!)
  if (cmaps && cmaps.size > 0) {
    let out = "";
    let matched = 0;
    const step = clean.length % 4 === 0 ? 4 : 2;
    for (let i = 0; i + step <= clean.length; i += step) {
      const k = clean.slice(i, i + step);
      const hit = cmaps.get(k) || (step === 2 ? cmaps.get("00" + k) : null);
      if (hit) {
        out += hit;
        matched++;
      } else if (step === 2) {
        const code = parseInt(k, 16);
        if (code >= 32 && code < 127) out += String.fromCharCode(code);
      }
    }
    if (matched > 0) return out;
  }
  // Fallback ASCII/UTF-16BE heuristic
  if (clean.length >= 4 && clean.length % 4 === 0 && /^(?:00|06)/.test(clean)) {
    return hexToUtf16(clean);
  }
  let ascii = "";
  for (let i = 0; i + 2 <= clean.length; i += 2) {
    const c = parseInt(clean.slice(i, i + 2), 16);
    if (c >= 32 && c < 127) ascii += String.fromCharCode(c);
  }
  return ascii;
}

function pdfStreamOpsToText(streamText, cmaps) {
  const out = [];
  // Track text operators: Tj, TJ, ', ", Td/TD/T* (line breaks)
  const tokenRe = /\(((?:\\.|[^\\()])*)\)\s*(Tj|'|")|<([0-9a-fA-F\s]+)>\s*(Tj|'|")|\[((?:\\.|[^\]])*)\]\s*TJ|\bT\*|\b-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+T[dD]\b/g;
  let m;
  while ((m = tokenRe.exec(streamText))) {
    if (m[1] !== undefined) {
      out.push(pdfUnescapeLiteral(m[1]));
    } else if (m[3] !== undefined) {
      out.push(decodePdfHexString(m[3], cmaps));
    } else if (m[5] !== undefined) {
      const inner = m[5];
      const parts = [];
      const itemRe = /\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
      let im;
      while ((im = itemRe.exec(inner))) {
        if (im[1] !== undefined) parts.push(pdfUnescapeLiteral(im[1]));
        else if (im[2] !== undefined) parts.push(decodePdfHexString(im[2], cmaps));
        else if (im[3] !== undefined) {
          const kern = Number(im[3]);
          if (kern <= -140) parts.push(" ");
        }
      }
      out.push(parts.join(""));
    } else {
      // Line break operator (T*, Td, TD)
      if (out.length && !out[out.length - 1].endsWith("\n")) out.push("\n");
    }
  }
  return out
    .join(" ")
    .replace(/ *\n */g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractPdfDocument(u8) {
  const latin = u8ToLatin(u8);
  const mergedCMap = new Map();
  const decodedStreams = [];

  // Pass 1: Inflate all streams, capture ToUnicode CMaps & content streams
  const re = /\bstream\r?\n/g;
  let m;
  let streamCount = 0;
  while ((m = re.exec(latin)) && streamCount < 2500) {
    streamCount++;
    const start = m.index + m[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    re.lastIndex = end + 9; // skip past "endstream" so we never match "stream" inside "endstream"

    const dictLookback = latin.slice(Math.max(0, m.index - 900), m.index);
    const lastObjIdx = dictLookback.lastIndexOf("obj");
    const dict = lastObjIdx >= 0 ? dictLookback.slice(lastObjIdx) : dictLookback;

    // Skip obvious binary image/font streams
    if (/\/Subtype\s*\/Image\b/i.test(dict)) continue;

    let rawStr = null;
    if (/\/FlateDecode\b/.test(dict)) {
      let dEnd = end;
      if (dEnd > start && u8[dEnd - 1] === 10) dEnd--;
      if (dEnd > start && u8[dEnd - 1] === 13) dEnd--;
      const inf = inflateAuto(u8.subarray(start, dEnd)) || inflateAuto(u8.subarray(start, end));
      if (!inf) continue;
      rawStr = u8ToLatin(inf);
    } else if (/\/Filter\b/.test(dict)) {
      continue;
    } else {
      rawStr = latin.slice(start, end);
    }

    if (!rawStr) continue;
    if (/beginbf(?:char|range)/.test(rawStr)) {
      const parsed = parsePdfCMap(rawStr);
      for (const [k, v] of parsed.map) mergedCMap.set(k, v);
      continue;
    }
    if (/(?:Tj|TJ|\bBT\b)/.test(rawStr)) {
      decodedStreams.push(rawStr);
    }
  }

  // Pass 2: Extract text page-by-page using discovered CMaps
  const pages = [];
  let pageNum = 0;
  let totalChars = 0;
  for (const st of decodedStreams) {
    const txt = pdfStreamOpsToText(st, mergedCMap);
    if (!txt || txt.replace(/\s+/g, "").length < 4) continue;
    pageNum++;
    pages.push({ pageNum, sectionPath: `Page ${pageNum}`, text: txt });
    totalChars += txt.length;
    if (totalChars > 1_200_000) break;
  }

  const meaningful = pages.reduce((acc, p) => acc + p.text.replace(/\s+/g, "").length, 0);
  const scanned = meaningful < 30;
  return {
    format: "pdf",
    pages,
    pageCount: Math.max(pages.length, (latin.match(/\/Type\s*\/Page\b/g) || []).length || pages.length),
    scanned
  };
}

// ── DOCX Extractor (Headings + Paragraphs + Tables + Page Breaks) ──

function extractDocxDocument(u8) {
  const entries = readZipEntries(u8);
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) return { format: "docx", pages: [], pageCount: 0, scanned: false };
  const xml = u8ToUtf8(docBytes);

  const pages = [];
  let pageNum = 1;
  let currentBlocks = [];
  const headingStack = [];

  const pushPage = () => {
    const text = currentBlocks.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) {
      pages.push({
        pageNum,
        sectionPath: headingStack.filter(Boolean).join(" › ") || `Page ${pageNum}`,
        text
      });
    }
    currentBlocks = [];
  };

  // Match top-level paragraphs and tables in document order
  const blockRe = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  let bm;
  while ((bm = blockRe.exec(xml))) {
    const block = bm[0];
    if (block.startsWith("<w:tbl")) {
      const rows = [...block.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((rm) => {
        const cells = [...rm[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((cm) => {
          const texts = [...cm[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((tm) => decodeXmlEntities(tm[1]));
          return texts.join("").replace(/\s+/g, " ").trim();
        });
        return "| " + cells.join(" | ") + " |";
      });
      if (rows.length) currentBlocks.push(rows.join("\n"));
      continue;
    }

    if (/<w:br\b[^>]*w:type="page"/i.test(block) || /<w:lastRenderedPageBreak\b/i.test(block)) {
      if (currentBlocks.length) {
        pushPage();
        pageNum++;
      }
    }

    const styleM = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(block);
    const style = styleM ? styleM[1] : "";
    const texts = [...block.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((tm) => decodeXmlEntities(tm[1]));
    const line = texts.join("").replace(/\s+/g, " ").trim();
    if (!line) continue;

    const hM = /^(?:Heading|Title)(\d)?$/i.exec(style);
    if (hM) {
      const lvl = hM[1] ? Math.min(4, Math.max(1, Number(hM[1]))) : 1;
      headingStack.length = lvl - 1;
      headingStack[lvl - 1] = line.slice(0, 90);
      currentBlocks.push("#".repeat(lvl) + " " + line);
    } else {
      currentBlocks.push(line);
    }
  }
  pushPage();

  return { format: "docx", pages, pageCount: pages.length, scanned: false };
}

// ── XLSX Extractor (Shared Strings + Sheet Names + Markdown Tables) ──

function extractXlsxDocument(u8) {
  const entries = readZipEntries(u8);
  const sharedStrings = [];
  const ssBytes = entries.get("xl/sharedStrings.xml");
  if (ssBytes) {
    const ssXml = u8ToUtf8(ssBytes);
    for (const si of ssXml.matchAll(/<si\b[\s\S]*?<\/si>/g)) {
      const t = [...si[0].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlEntities(m[1])).join("");
      sharedStrings.push(t);
    }
  }

  const sheetNames = [];
  const wbBytes = entries.get("xl/workbook.xml");
  if (wbBytes) {
    const wbXml = u8ToUtf8(wbBytes);
    for (const sm of wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/gi)) {
      sheetNames.push(decodeXmlEntities(sm[1]));
    }
  }

  const sheetFiles = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  const pages = [];
  for (let i = 0; i < sheetFiles.length; i++) {
    const xml = u8ToUtf8(entries.get(sheetFiles[i]));
    const sheetTitle = sheetNames[i] || `Sheet ${i + 1}`;
    const rows = [];
    for (const rm of xml.matchAll(/<row\b[\s\S]*?<\/row>/g)) {
      const cells = [];
      for (const cm of rm[0].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cm[1];
        const body = cm[2];
        const tM = /\bt="([^"]+)"/.exec(attrs);
        const type = tM ? tM[1] : "";
        let val = "";
        if (type === "s") {
          const vM = /<v>(\d+)<\/v>/.exec(body);
          val = vM ? (sharedStrings[Number(vM[1])] ?? "") : "";
        } else if (type === "inlineStr") {
          val = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => decodeXmlEntities(x[1])).join("");
        } else {
          const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
          val = vM ? decodeXmlEntities(vM[1]) : "";
        }
        cells.push(val.replace(/[\r\n|]+/g, " ").trim());
      }
      if (cells.some(Boolean)) rows.push("| " + cells.join(" | ") + " |");
    }
    if (rows.length) {
      pages.push({
        pageNum: i + 1,
        sectionPath: `Sheet: ${sheetTitle}`,
        text: `# ${sheetTitle}\n` + rows.join("\n"),
        tableHeader: rows[0]
      });
    }
  }
  return { format: "xlsx", pages, pageCount: pages.length, scanned: false };
}

// ── PPTX Extractor (Slide-by-Slide Ordered Text) ──

function extractPptxDocument(u8) {
  const entries = readZipEntries(u8);
  const slides = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  const pages = [];
  for (let i = 0; i < slides.length; i++) {
    const xml = u8ToUtf8(entries.get(slides[i]));
    const paras = [...xml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)]
      .map((pm) => [...pm[0].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXmlEntities(t[1])).join("").trim())
      .filter(Boolean);
    if (!paras.length) continue;
    const title = paras[0].slice(0, 80);
    pages.push({
      pageNum: i + 1,
      sectionPath: `Slide ${i + 1}: ${title}`,
      text: paras.join("\n")
    });
  }
  return { format: "pptx", pages, pageCount: pages.length, scanned: false };
}

// ── HTML / CSV / Markdown / Plain Text Extractors ──

function extractHtmlDocument(raw) {
  const stripped = String(raw || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => "\n" + "#".repeat(Number(lvl)) + " " + inner.replace(/<[^>]+>/g, " ").trim() + "\n")
    .replace(/<(?:p|div|li|tr|br|section|article|header|footer)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeXmlEntities(stripped).replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return { format: "html", pages: text ? [{ pageNum: 1, sectionPath: "Document", text }] : [], pageCount: 1, scanned: false };
}

function extractCsvDocument(raw, ext) {
  const lines = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { format: ext || "csv", pages: [], pageCount: 0, scanned: false };
  const header = lines[0];
  return {
    format: ext || "csv",
    pages: [{ pageNum: 1, sectionPath: "Table", text: lines.join("\n"), tableHeader: header }],
    pageCount: 1,
    scanned: false
  };
}

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

/**
 * Unified zero-dependency parser: takes raw Uint8Array or string and returns structured pages + metadata.
 */
function parseDocumentBytes({ filename, mime = "", data, text }) {
  const ext = extOf(filename);
  const m = String(mime || "").toLowerCase();

  if (typeof text === "string" && !data) {
    if (ext === "html" || ext === "htm" || m.includes("text/html")) return extractHtmlDocument(text);
    if (ext === "csv" || ext === "tsv" || m.includes("csv")) return extractCsvDocument(text, ext || "csv");
    return {
      format: ext === "md" || ext === "markdown" ? "markdown" : (ext || "text"),
      pages: text.trim() ? [{ pageNum: 1, sectionPath: "", text: text.trim() }] : [],
      pageCount: 1,
      scanned: false
    };
  }

  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data || []);
  if (!u8.length) return { format: ext || "empty", pages: [], pageCount: 0, scanned: false };

  // Magic-byte + extension detection
  const isPdf = ext === "pdf" || m.includes("pdf") || (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46);
  if (isPdf) return extractPdfDocument(u8);

  const isZip = u8[0] === 0x50 && u8[1] === 0x4B && (u8[2] === 0x03 || u8[2] === 0x05);
  if (isZip || ext === "docx" || ext === "xlsx" || ext === "pptx") {
    if (ext === "docx" || m.includes("wordprocessingml")) return extractDocxDocument(u8);
    if (ext === "xlsx" || m.includes("spreadsheetml")) return extractXlsxDocument(u8);
    if (ext === "pptx" || m.includes("presentationml")) return extractPptxDocument(u8);
    if (isZip) {
      const entries = readZipEntries(u8);
      if (entries.has("word/document.xml")) return extractDocxDocument(u8);
      if (entries.has("xl/workbook.xml")) return extractXlsxDocument(u8);
      if ([...entries.keys()].some((k) => k.startsWith("ppt/slides/"))) return extractPptxDocument(u8);
    }
  }

  // Binary guard before UTF-8 decode
  const probe = u8.subarray(0, Math.min(2048, u8.length));
  let nuls = 0;
  for (let i = 0; i < probe.length; i++) if (probe[i] === 0) nuls++;
  if (nuls > 4) return { format: ext || "binary", pages: [], pageCount: 0, scanned: false, unsupported: true };

  const decoded = u8ToUtf8(u8);
  if (ext === "html" || ext === "htm" || m.includes("text/html")) return extractHtmlDocument(decoded);
  if (ext === "csv" || ext === "tsv" || m.includes("csv")) return extractCsvDocument(decoded, ext || "csv");
  return {
    format: ext === "md" || ext === "markdown" ? "markdown" : (ext || "text"),
    pages: decoded.trim() ? [{ pageNum: 1, sectionPath: "", text: decoded.trim() }] : [],
    pageCount: 1,
    scanned: false
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Hierarchical Structure-Aware Chunker with Contextual Breadcrumbs
// ─────────────────────────────────────────────────────────────────────────────

const LEGAL_OR_SECTION_RE = /^(?:(#{1,4})\s+(.+)|(فصل\s+[^\n]{1,60}|بخش\s+[^\n]{1,60}|ماده\s*[۰-۹0-9]+[^\n]{0,70}|تبصره\s*[۰-۹0-9]*[^\n]{0,60}|CHAPTER\s+\w+[^\n]{0,60}|Article\s+\d+[^\n]{0,70}|Section\s+\d+(?:\.\d+)*[^\n]{0,70}))$/i;

function detectHeading(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 130) return null;
  const m = LEGAL_OR_SECTION_RE.exec(trimmed);
  if (!m) return null;
  if (m[1]) return { level: m[1].length, title: m[2].trim() };
  const body = (m[3] || "").trim();
  const level = /^(?:فصل|بخش|CHAPTER|Section)/i.test(body) ? 1 : /^(?:ماده|Article)/i.test(body) ? 2 : 3;
  return { level, title: body };
}

function splitLongBlock(text, targetSize, overlap) {
  if (text.length <= targetSize) return [text];
  const out = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + targetSize);
    if (end < text.length) {
      // Snap cleanly to paragraph, sentence, or newline boundary
      const windowStr = text.slice(Math.max(start + Math.floor(targetSize * 0.55), start), end);
      const breakIdx = Math.max(
        windowStr.lastIndexOf("\n\n"),
        windowStr.lastIndexOf("\n"),
        windowStr.lastIndexOf(". "),
        windowStr.lastIndexOf(".\n"),
        windowStr.lastIndexOf("؟ "),
        windowStr.lastIndexOf("؛ "),
        windowStr.lastIndexOf("، ")
      );
      if (breakIdx > 0) {
        end = Math.max(start + Math.floor(targetSize * 0.55), start) + breakIdx + 1;
      }
    }
    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return out;
}

/**
 * Chunk parsed pages into structure-aware, sentence-aligned, contextually enriched chunks + outline.
 */
function chunkDocument({ pages, title = "", targetChars = 1100, overlapChars = 160 }) {
  const chunks = [];
  const outline = [];
  const headingStack = [];
  let globalOffset = 0;

  for (const page of pages || []) {
    const pageNum = page.pageNum || 1;
    const baseSection = page.sectionPath || "";
    const tableHeader = page.tableHeader || "";
    const lines = String(page.text || "").split(/\r?\n/);

    let currentBuf = [];
    let currentSection = baseSection;

    const flushBuf = () => {
      const body = currentBuf.join("\n").replace(/\n{3,}/g, "\n\n").trim();
      currentBuf = [];
      if (!body) return;
      const sectionPath = headingStack.filter(Boolean).join(" › ") || currentSection || `Page ${pageNum}`;
      const effectiveTarget = tableHeader ? Math.max(500, targetChars - tableHeader.length - 8) : targetChars;
      const pieces = splitLongBlock(body, effectiveTarget, overlapChars);
      for (const p of pieces) {
        if (chunks.length >= MAX_CHUNKS_PER_DOC) return;
        const finalPiece = tableHeader && !p.startsWith(tableHeader) ? `${tableHeader}\n${p}` : p;
        const charStart = globalOffset;
        const charEnd = globalOffset + finalPiece.length;
        globalOffset = charEnd + 1;
        const entities = extractEntities(finalPiece);
        const contextHeader = `${title} ${sectionPath} ${entities}`;
        chunks.push({
          chunkIndex: chunks.length,
          pageNum,
          sectionPath: sectionPath.slice(0, 180),
          charStart,
          charEnd,
          text: finalPiece,
          textNorm: buildSearchableBody(finalPiece),
          entities,
          vecB64: encodeVec(computeConceptVector(finalPiece, contextHeader)),
          tokenCount: Math.max(1, Math.ceil(finalPiece.length / 3.5))
        });
      }
    };

    for (const line of lines) {
      const h = detectHeading(line);
      if (h) {
        flushBuf();
        headingStack.length = Math.max(0, h.level - 1);
        headingStack[h.level - 1] = h.title.slice(0, 80);
        currentSection = headingStack.filter(Boolean).join(" › ");
        if (outline.length < 60) {
          outline.push({
            level: h.level,
            title: h.title.slice(0, 100),
            page: pageNum,
            chunkIndex: chunks.length
          });
        }
        currentBuf.push(line);
        continue;
      }
      currentBuf.push(line);
      // Flush proactively if buffer grows large so headings stay aligned
      if (currentBuf.join("\n").length >= targetChars * 1.45) {
        flushBuf();
      }
    }
    flushBuf();
    if (chunks.length >= MAX_CHUNKS_PER_DOC) break;
  }

  // Fallback outline by page if document had no explicit headings
  if (!outline.length && chunks.length) {
    const seenPages = new Set();
    for (const ch of chunks) {
      if (seenPages.has(ch.pageNum)) continue;
      seenPages.add(ch.pageNum);
      const preview = ch.text.replace(/\s+/g, " ").slice(0, 80);
      outline.push({ level: 1, title: `p.${ch.pageNum}: ${preview}`, page: ch.pageNum, chunkIndex: ch.chunkIndex });
      if (outline.length >= 25) break;
    }
  }

  return { chunks, outline };
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. SQLite Schema & Auto-Migration (FTS5 Auto-Detection + Graceful Fallback)
// ─────────────────────────────────────────────────────────────────────────────

function sha256Hex(input) {
  try {
    return createHash("sha256").update(input).digest("hex");
  } catch {}
  // Fast deterministic 64-bit hex fallback
  const s = typeof input === "string" ? input : u8ToLatin(input);
  return fnv1a(s, 2166136261).toString(16).padStart(8, "0") + fnv1a(s, 374761393).toString(16).padStart(8, "0") + s.length.toString(16);
}

async function ensureKnowledgeSchema(env) {
  if (!env?.DB) throw new Error("Database not available");
  const identity = env.DB.schemaIdentity ?? env.DB;
  if (SCHEMA_DONE.has(identity)) return { fts5: !!FTS5_STATE.get(identity) };

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS kb_documents (
      id TEXT PRIMARY KEY,
      chat_id INTEGER NOT NULL,
      user_id INTEGER,
      scope TEXT NOT NULL DEFAULT 'chat',
      filename TEXT NOT NULL,
      title TEXT NOT NULL,
      mime TEXT DEFAULT '',
      format TEXT DEFAULT 'text',
      size_bytes INTEGER DEFAULT 0,
      sha256 TEXT NOT NULL,
      page_count INTEGER DEFAULT 1,
      chunk_count INTEGER DEFAULT 0,
      char_count INTEGER DEFAULT 0,
      tags TEXT DEFAULT '',
      outline_json TEXT DEFAULT '[]',
      summary TEXT DEFAULT '',
      scanned INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `).run();

  await env.DB.prepare(`
    CREATE INDEX IF NOT EXISTS idx_kb_docs_scope ON kb_documents(chat_id, user_id, scope, updated_at DESC)
  `).run();

  await env.DB.prepare(`
    CREATE INDEX IF NOT EXISTS idx_kb_docs_hash ON kb_documents(chat_id, scope, sha256)
  `).run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS kb_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id TEXT NOT NULL,
      chat_id INTEGER NOT NULL,
      user_id INTEGER,
      scope TEXT NOT NULL DEFAULT 'chat',
      chunk_index INTEGER NOT NULL,
      page_num INTEGER DEFAULT 1,
      section_path TEXT DEFAULT '',
      char_start INTEGER DEFAULT 0,
      char_end INTEGER DEFAULT 0,
      text TEXT NOT NULL,
      text_norm TEXT NOT NULL,
      entities TEXT DEFAULT '',
      vec_b64 TEXT DEFAULT '',
      token_count INTEGER DEFAULT 0
    )
  `).run();

  await env.DB.prepare(`
    CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(doc_id, chunk_index)
  `).run();

  await env.DB.prepare(`
    CREATE INDEX IF NOT EXISTS idx_kb_chunks_owner ON kb_chunks(chat_id, user_id, scope)
  `).run();

  let fts5 = false;
  try {
    await env.DB.prepare(`
      CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
        doc_title,
        section_path,
        body_norm,
        entities,
        tokenize = 'unicode61'
      )
    `).run();
    fts5 = true;
  } catch {
    fts5 = false;
  }

  FTS5_STATE.set(identity, fts5);
  SCHEMA_DONE.add(identity);
  return { fts5 };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Document Ingestion, Deduplication, Listing, Reading & Deletion
// ─────────────────────────────────────────────────────────────────────────────

function makeDocId(sha) {
  return "kb_" + String(sha || "").slice(0, 10);
}

function cleanTags(tags) {
  if (!tags) return "";
  const arr = Array.isArray(tags) ? tags : String(tags).split(/[,،\s]+/);
  return [...new Set(arr.map((t) => normalizeText(t)).filter((t) => t && t.length <= 32))].slice(0, 12).join(",");
}

async function ingestDocument(env, opts) {
  const { fts5 } = await ensureKnowledgeSchema(env);
  const chatId = Number(opts.chatId || 0);
  const userId = opts.userId != null ? Number(opts.userId) : null;
  const scope = opts.scope === "user" && userId ? "user" : "chat";
  const filename = String(opts.filename || "document.txt").trim().slice(0, 180) || "document.txt";
  const title = String(opts.title || filename.replace(/\.[^.]{1,8}$/, "")).trim().slice(0, 180) || filename;
  const mime = String(opts.mime || "");
  const tags = cleanTags(opts.tags);

  if (opts.data && opts.data.length > MAX_INGEST_BYTES) {
    return { ok: false, error: `File exceeds ${Math.round(MAX_INGEST_BYTES / (1024 * 1024))}MB limit.` };
  }

  const parsed = parseDocumentBytes({ filename, mime, data: opts.data, text: opts.text });
  if (parsed.unsupported) {
    return { ok: false, unsupported: true, format: parsed.format, error: `Binary format "${parsed.format}" cannot be text-indexed.` };
  }
  if (parsed.scanned || !parsed.pages.length) {
    return {
      ok: false,
      scanned: !!parsed.scanned,
      format: parsed.format,
      pageCount: parsed.pageCount || 0,
      error: parsed.scanned
        ? "PDF appears to be image-only/scanned with no extractable text layer."
        : "Document contained no extractable text."
    };
  }

  const fullTextLen = parsed.pages.reduce((a, p) => a + (p.text?.length || 0), 0);
  const sizeBytes = opts.data ? opts.data.length : new TextEncoder().encode(String(opts.text || "")).length;
  const hashInput = opts.data || new TextEncoder().encode(String(opts.text || ""));
  const sha256 = sha256Hex(hashInput);
  const ts = now();

  // Deduplication check within the same owner scope
  const existing = await env.DB.prepare(
    `SELECT id, filename, title, format, page_count, chunk_count, char_count, tags, outline_json, summary
     FROM kb_documents
     WHERE sha256 = ? AND ((scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?))
     LIMIT 1`
  ).bind(sha256, chatId, userId ?? -1).first();

  if (existing && !opts.forceReindex) {
    const mergedTags = cleanTags([existing.tags, tags].filter(Boolean).join(","));
    await env.DB.prepare("UPDATE kb_documents SET updated_at = ?, tags = ? WHERE id = ?")
      .bind(ts, mergedTags, existing.id).run();
    let outline = [];
    try { outline = JSON.parse(existing.outline_json || "[]"); } catch {}
    return {
      ok: true,
      deduped: true,
      docId: existing.id,
      filename: existing.filename,
      title: existing.title,
      format: existing.format,
      pageCount: existing.page_count,
      chunkCount: existing.chunk_count,
      charCount: existing.char_count,
      tags: mergedTags ? mergedTags.split(",") : [],
      outline,
      summary: existing.summary || "",
      fts5
    };
  }

  const docId = existing ? existing.id : (makeDocId(sha256) + "_" + (ts % 10000).toString(36));
  const { chunks, outline } = chunkDocument({ pages: parsed.pages, title });
  if (!chunks.length) {
    return { ok: false, error: "Could not produce searchable chunks from document." };
  }

  // Build crisp executive preview from first chunk
  const summary = chunks[0].text.replace(/\s+/g, " ").slice(0, 320);
  const outlineJson = JSON.stringify(outline.slice(0, 50));

  // If reindexing existing docId, purge old chunks first
  if (existing) {
    await purgeDocChunks(env, docId, fts5);
  }

  await env.DB.prepare(`
    INSERT INTO kb_documents (
      id, chat_id, user_id, scope, filename, title, mime, format, size_bytes,
      sha256, page_count, chunk_count, char_count, tags, outline_json, summary, scanned, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      filename = excluded.filename,
      title = excluded.title,
      page_count = excluded.page_count,
      chunk_count = excluded.chunk_count,
      char_count = excluded.char_count,
      tags = excluded.tags,
      outline_json = excluded.outline_json,
      summary = excluded.summary,
      updated_at = excluded.updated_at
  `).bind(
    docId, chatId, userId, scope, filename, title, mime, parsed.format, sizeBytes,
    sha256, parsed.pageCount || 1, chunks.length, fullTextLen, tags, outlineJson, summary, ts, ts
  ).run();

  const titleNorm = buildSearchableBody(title + " " + filename);

  for (const ch of chunks) {
    const ins = await env.DB.prepare(`
      INSERT INTO kb_chunks (
        doc_id, chat_id, user_id, scope, chunk_index, page_num, section_path,
        char_start, char_end, text, text_norm, entities, vec_b64, token_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      docId, chatId, userId, scope, ch.chunkIndex, ch.pageNum, ch.sectionPath,
      ch.charStart, ch.charEnd, ch.text, ch.textNorm, ch.entities, ch.vecB64, ch.tokenCount
    ).run();

    const rowid = ins?.meta?.last_row_id ?? ins?.lastInsertRowid ?? null;
    if (fts5 && rowid != null) {
      try {
        await env.DB.prepare(
          `INSERT INTO kb_chunks_fts (rowid, doc_title, section_path, body_norm, entities) VALUES (?, ?, ?, ?, ?)`
        ).bind(rowid, titleNorm, buildSearchableBody(ch.sectionPath), ch.textNorm, normalizeText(ch.entities)).run();
      } catch {
        // Non-fatal if FTS row insert fails on a specific edge case
      }
    }
  }

  return {
    ok: true,
    deduped: false,
    docId,
    filename,
    title,
    format: parsed.format,
    pageCount: parsed.pageCount || 1,
    chunkCount: chunks.length,
    charCount: fullTextLen,
    tags: tags ? tags.split(",") : [],
    outline,
    summary,
    fts5
  };
}

async function purgeDocChunks(env, docId, fts5) {
  if (fts5) {
    const rows = await env.DB.prepare("SELECT id FROM kb_chunks WHERE doc_id = ?").bind(docId).all();
    for (const r of rows.results || []) {
      try {
        await env.DB.prepare("DELETE FROM kb_chunks_fts WHERE rowid = ?").bind(r.id).run();
      } catch {}
    }
  }
  await env.DB.prepare("DELETE FROM kb_chunks WHERE doc_id = ?").bind(docId).run();
}

async function listDocuments(env, { chatId, userId = null, tag = "", query = "", limit = 25 } = {}) {
  await ensureKnowledgeSchema(env);
  const lim = Math.min(50, Math.max(1, Number(limit) || 25));
  const r = await env.DB.prepare(`
    SELECT id, filename, title, format, size_bytes, page_count, chunk_count, char_count, tags, summary, scope, created_at, updated_at
    FROM kb_documents
    WHERE (scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?)
    ORDER BY updated_at DESC
    LIMIT ?
  `).bind(Number(chatId || 0), userId != null ? Number(userId) : -1, lim * 2).all();

  let docs = (r.results || []).map((d) => ({
    id: d.id,
    filename: d.filename,
    title: d.title,
    format: d.format,
    sizeKb: Math.max(1, Math.round((d.size_bytes || 0) / 1024)),
    pageCount: d.page_count || 1,
    chunkCount: d.chunk_count || 0,
    charCount: d.char_count || 0,
    tags: d.tags ? d.tags.split(",").filter(Boolean) : [],
    summary: d.summary || "",
    scope: d.scope,
    createdAt: d.created_at,
    updatedAt: d.updated_at
  }));

  const normTag = normalizeText(tag);
  if (normTag) docs = docs.filter((d) => d.tags.some((t) => t.includes(normTag)));

  const normQ = normalizeText(query);
  if (normQ) {
    docs = docs.filter((d) =>
      normalizeText(`${d.title} ${d.filename} ${d.tags.join(" ")} ${d.summary}`).includes(normQ)
    );
  }

  return docs.slice(0, lim);
}

async function resolveOwnedDoc(env, { chatId, userId = null, docId = "", filename = "" }) {
  await ensureKnowledgeSchema(env);
  const cid = Number(chatId || 0);
  const uid = userId != null ? Number(userId) : -1;
  if (docId) {
    const exact = await env.DB.prepare(
      `SELECT * FROM kb_documents WHERE id = ? AND ((scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?)) LIMIT 1`
    ).bind(String(docId).trim(), cid, uid).first();
    if (exact) return exact;
  }
  if (filename) {
    const q = normalizeText(filename);
    const all = await env.DB.prepare(
      `SELECT * FROM kb_documents WHERE (scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?) ORDER BY updated_at DESC LIMIT 60`
    ).bind(cid, uid).all();
    for (const d of all.results || []) {
      const hay = normalizeText(`${d.filename} ${d.title}`);
      if (hay === q || hay.includes(q) || q.includes(normalizeText(d.filename))) return d;
    }
  }
  return null;
}

async function deleteDocument(env, { chatId, userId = null, docId = "", filename = "" }) {
  const { fts5 } = await ensureKnowledgeSchema(env);
  const doc = await resolveOwnedDoc(env, { chatId, userId, docId, filename });
  if (!doc) return { ok: false, error: "Document not found in your archive." };
  await purgeDocChunks(env, doc.id, fts5);
  await env.DB.prepare("DELETE FROM kb_documents WHERE id = ?").bind(doc.id).run();
  return { ok: true, deleted: doc.id, filename: doc.filename, chunksRemoved: doc.chunk_count || 0 };
}

async function readDocumentSlice(env, { chatId, userId = null, docId = "", filename = "", mode = "chunks", page = null, pageTo = null, chunkFrom = 0, chunkTo = null }) {
  await ensureKnowledgeSchema(env);
  const doc = await resolveOwnedDoc(env, { chatId, userId, docId, filename });
  if (!doc) return { ok: false, error: "Document not found in your archive. Call kb_list to inspect available doc IDs." };

  let outline = [];
  try { outline = JSON.parse(doc.outline_json || "[]"); } catch {}

  if (mode === "outline") {
    return {
      ok: true,
      doc: { id: doc.id, filename: doc.filename, title: doc.title, format: doc.format, pageCount: doc.page_count, chunkCount: doc.chunk_count },
      outline
    };
  }

  let rows;
  if (page != null && Number.isFinite(Number(page))) {
    const p1 = Math.max(1, Number(page));
    const p2 = pageTo != null && Number.isFinite(Number(pageTo)) ? Math.max(p1, Math.min(p1 + 8, Number(pageTo))) : p1;
    rows = await env.DB.prepare(
      `SELECT chunk_index, page_num, section_path, text FROM kb_chunks WHERE doc_id = ? AND page_num >= ? AND page_num <= ? ORDER BY chunk_index ASC LIMIT 16`
    ).bind(doc.id, p1, p2).all();
  } else {
    const c1 = Math.max(0, Number(chunkFrom) || 0);
    const c2 = chunkTo != null && Number.isFinite(Number(chunkTo)) ? Math.max(c1, Math.min(c1 + 10, Number(chunkTo))) : c1 + 4;
    rows = await env.DB.prepare(
      `SELECT chunk_index, page_num, section_path, text FROM kb_chunks WHERE doc_id = ? AND chunk_index >= ? AND chunk_index <= ? ORDER BY chunk_index ASC LIMIT 12`
    ).bind(doc.id, c1, c2).all();
  }

  const slices = (rows.results || []).map((r) => ({
    chunkIndex: r.chunk_index,
    page: r.page_num,
    section: r.section_path,
    text: r.text
  }));

  return {
    ok: true,
    doc: { id: doc.id, filename: doc.filename, title: doc.title, format: doc.format, pageCount: doc.page_count, chunkCount: doc.chunk_count },
    slices,
    hasMore: slices.length > 0 && slices[slices.length - 1].chunkIndex + 1 < (doc.chunk_count || 0)
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. 4-Signal Hybrid Search with Reciprocal Rank Fusion (RRF) & Window Expansion
// ─────────────────────────────────────────────────────────────────────────────

function buildFtsQuery(rawQuery) {
  const toks = tokenize(rawQuery);
  if (!toks.length) return "";
  const terms = new Set();
  for (let i = 0; i < toks.length && terms.size < 18; i++) {
    const t = toks[i].replace(/["'*^()]/g, "");
    if (!t) continue;
    terms.add(`"${t}"*`);
    const st = stemToken(t);
    if (st && st !== t && st.length >= 3) terms.add(`"${st}"*`);
    const c1 = CONCEPT_LOOKUP.get(t) || CONCEPT_LOOKUP.get(st);
    if (c1) for (const c of c1) terms.add(`"${c}"`);
    if (i + 1 < toks.length) {
      const c2 = CONCEPT_LOOKUP.get(t + " " + toks[i + 1]);
      if (c2) for (const c of c2) terms.add(`"${c}"`);
    }
  }
  return Array.from(terms).join(" OR ");
}

function lexicalScore(queryToks, queryStems, queryNorm, chunk) {
  const hay = `${chunk.doc_title_norm || ""} ${chunk.section_norm || ""} ${chunk.text_norm || ""}`;
  if (!hay.trim()) return 0;
  let score = 0;
  let matchedUnique = 0;

  for (let i = 0; i < queryToks.length; i++) {
    const tok = queryToks[i];
    const st = queryStems[i];
    let hit = false;
    if (hay.includes(tok)) {
      score += 1.4;
      hit = true;
      if ((chunk.section_norm || "").includes(tok)) score += 1.2;
      if ((chunk.entities_norm || "").includes(tok)) score += 1.5;
    } else if (st && st !== tok && hay.includes(st)) {
      score += 1.0;
      hit = true;
    }
    if (hit) matchedUnique++;
  }

  // Coverage bonus (all query concepts present in one chunk)
  if (queryToks.length >= 2) {
    score *= (0.55 + 0.75 * (matchedUnique / queryToks.length));
  }
  // Exact phrase bonus
  if (queryNorm.length >= 4 && hay.includes(queryNorm)) {
    score += 3.5;
  }
  return score;
}

/**
 * 4-Signal Hybrid Search:
 *   1. Native SQLite FTS5 BM25 (with column weights: title 2x, section 3x, body 1x, entities 2.5x)
 *   2. Lexical + Stem + Exact-Phrase + Entity match
 *   3. Character 3-gram fuzzy similarity (typos, Persian inflection, compound words)
 *   4. 256-dim Int8 Bilingual Concept Vector cosine similarity (cross-lingual & synonyms)
 * Fused with Reciprocal Rank Fusion (RRF), diversity-reranked, and enriched with neighbor window context!
 */
async function searchKnowledge(env, opts) {
  const { fts5 } = await ensureKnowledgeSchema(env);
  const query = String(opts.query || "").trim();
  if (!query) return { ok: false, error: "query required", hits: [] };

  const chatId = Number(opts.chatId || 0);
  const userId = opts.userId != null ? Number(opts.userId) : -1;
  const limit = Math.min(12, Math.max(1, Number(opts.limit) || 6));
  const expandNeighbors = opts.expandNeighbors !== false;

  // Resolve optional doc filter
  let filterDocId = null;
  if (opts.docId || opts.filename) {
    const owned = await resolveOwnedDoc(env, { chatId, userId, docId: opts.docId, filename: opts.filename });
    if (!owned) {
      return { ok: true, query, hits: [], note: "Requested document not found in your archive.", engine: fts5 ? "hybrid-fts5" : "hybrid-sqlite" };
    }
    filterDocId = owned.id;
  }

  // Load owned documents map (fast, small metadata table)
  const docRows = await env.DB.prepare(`
    SELECT id, filename, title, format, page_count, chunk_count, tags
    FROM kb_documents
    WHERE (scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?)
  `).bind(chatId, userId).all();

  const docsById = new Map();
  const filterTag = normalizeText(opts.tag || "");
  for (const d of docRows.results || []) {
    if (filterDocId && d.id !== filterDocId) continue;
    if (filterTag && !normalizeText(d.tags || "").includes(filterTag)) continue;
    docsById.set(d.id, { ...d, title_norm: normalizeText(`${d.title} ${d.filename}`) });
  }

  if (!docsById.size) {
    return { ok: true, query, hits: [], totalDocs: 0, engine: fts5 ? "hybrid-fts5" : "hybrid-sqlite" };
  }

  const queryNorm = normalizeText(query);
  const queryToks = tokenize(query);
  const queryStems = queryToks.map(stemToken);
  const queryEntities = extractEntities(query).split(" | ").map(normalizeText).filter(Boolean);
  const queryTris = trigramSet(query);
  const queryVec = computeConceptVector(query);

  // Signal 1: Native SQLite FTS5 BM25 candidates (top 60)
  const ftsRankMap = new Map(); // chunkId -> { rank, bm25 }
  const candidateChunks = new Map(); // chunkId -> row

  if (fts5) {
    const ftsExpr = buildFtsQuery(query);
    if (ftsExpr) {
      try {
        const sql = filterDocId
          ? `SELECT c.id, c.doc_id, c.chunk_index, c.page_num, c.section_path, c.text, c.text_norm, c.entities, c.vec_b64,
                    bm25(kb_chunks_fts, 2.0, 3.0, 1.0, 2.5) AS bm
             FROM kb_chunks_fts
             JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
             WHERE kb_chunks_fts MATCH ?
               AND c.doc_id = ?
               AND ((c.scope = 'chat' AND c.chat_id = ?) OR (c.scope = 'user' AND c.user_id = ?))
             ORDER BY bm ASC
             LIMIT 60`
          : `SELECT c.id, c.doc_id, c.chunk_index, c.page_num, c.section_path, c.text, c.text_norm, c.entities, c.vec_b64,
                    bm25(kb_chunks_fts, 2.0, 3.0, 1.0, 2.5) AS bm
             FROM kb_chunks_fts
             JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
             WHERE kb_chunks_fts MATCH ?
               AND ((c.scope = 'chat' AND c.chat_id = ?) OR (c.scope = 'user' AND c.user_id = ?))
             ORDER BY bm ASC
             LIMIT 60`;
        const res = filterDocId
          ? await env.DB.prepare(sql).bind(ftsExpr, filterDocId, chatId, userId).all()
          : await env.DB.prepare(sql).bind(ftsExpr, chatId, userId).all();
        let rank = 1;
        for (const row of res.results || []) {
          if (!docsById.has(row.doc_id)) continue;
          ftsRankMap.set(row.id, { rank: rank++, bm25: Number(row.bm) || 0 });
          candidateChunks.set(row.id, row);
        }
      } catch {
        // Malformed FTS syntax or edge case: gracefully continue with remaining 3 signals
      }
    }
  }

  // Pull semantic/fuzzy scan pool (up to 600 chunks across owned docs so pure semantic/fuzzy/typo/cross-lingual hits NEVER get missed!)
  const poolSql = filterDocId
    ? `SELECT id, doc_id, chunk_index, page_num, section_path, text, text_norm, entities, vec_b64
       FROM kb_chunks
       WHERE doc_id = ? AND ((scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?))
       ORDER BY chunk_index ASC LIMIT 600`
    : `SELECT id, doc_id, chunk_index, page_num, section_path, text, text_norm, entities, vec_b64
       FROM kb_chunks
       WHERE (scope = 'chat' AND chat_id = ?) OR (scope = 'user' AND user_id = ?)
       ORDER BY id DESC LIMIT 600`;
  const poolRes = filterDocId
    ? await env.DB.prepare(poolSql).bind(filterDocId, chatId, userId).all()
    : await env.DB.prepare(poolSql).bind(chatId, userId).all();

  for (const row of poolRes.results || []) {
    if (!docsById.has(row.doc_id)) continue;
    if (!candidateChunks.has(row.id)) candidateChunks.set(row.id, row);
  }

  if (!candidateChunks.size) {
    return { ok: true, query, hits: [], totalDocs: docsById.size, engine: fts5 ? "hybrid-fts5" : "hybrid-sqlite" };
  }

  // Score every candidate across all 4 signals
  const scored = [];
  for (const row of candidateChunks.values()) {
    const doc = docsById.get(row.doc_id);
    if (!doc) continue;
    const enriched = {
      ...row,
      doc_title_norm: doc.title_norm,
      section_norm: normalizeText(row.section_path || ""),
      entities_norm: normalizeText(row.entities || "")
    };

    const lex = lexicalScore(queryToks, queryStems, queryNorm, enriched);
    const tri = trigramOverlap(queryTris, `${enriched.section_norm} ${row.text_norm}`);
    const cVec = decodeVec(row.vec_b64);
    const vecSim = Math.max(0, cosineInt8(queryVec, cVec));

    let entityBoost = 0;
    if (queryEntities.length) {
      for (const qe of queryEntities) {
        if (enriched.entities_norm.includes(qe) || (row.text_norm || "").includes(qe)) entityBoost += 1.0;
      }
    }

    const ftsInfo = ftsRankMap.get(row.id) || null;
    // Skip completely unrelated noise chunks
    if (!ftsInfo && lex < 0.5 && tri < 0.28 && vecSim < 0.16 && entityBoost === 0) continue;

    scored.push({
      row,
      doc,
      ftsRank: ftsInfo ? ftsInfo.rank : null,
      lex,
      tri,
      vecSim,
      entityBoost
    });
  }

  if (!scored.length) {
    return { ok: true, query, hits: [], totalDocs: docsById.size, engine: fts5 ? "hybrid-fts5" : "hybrid-sqlite" };
  }

  // Assign per-signal ranks for Reciprocal Rank Fusion (RRF, k = 35)
  const K = 35;
  const assignRanks = (arr, field, minVal) => {
    const sorted = arr.filter((x) => x[field] > minVal).sort((a, b) => b[field] - a[field]);
    const map = new Map();
    sorted.forEach((x, idx) => map.set(x.row.id, idx + 1));
    return map;
  };

  const lexRanks = assignRanks(scored, "lex", 0.4);
  const triRanks = assignRanks(scored, "tri", 0.22);
  const vecRanks = assignRanks(scored, "vecSim", 0.12);

  for (const item of scored) {
    const id = item.row.id;
    let rrf = 0;
    const signals = [];

    if (item.ftsRank != null) {
      rrf += 1.35 / (K + item.ftsRank);
      signals.push("fts5");
    }
    const lr = lexRanks.get(id);
    if (lr != null) {
      rrf += 1.15 / (K + lr);
      signals.push("lexical");
    }
    const tr = triRanks.get(id);
    if (tr != null) {
      rrf += 0.85 / (K + tr);
      signals.push("fuzzy");
    }
    const vr = vecRanks.get(id);
    if (vr != null) {
      rrf += 1.10 / (K + vr);
      signals.push("concept");
    }
    if (item.entityBoost > 0) {
      rrf += 0.018 * Math.min(3, item.entityBoost);
      signals.push("entity");
    }

    // Multi-signal consensus bonus
    if (signals.length >= 3) rrf *= 1.15;

    item.rrf = rrf;
    item.signals = signals;
  }

  scored.sort((a, b) => b.rrf - a.rrf);

  // Diversity-aware top-K selection (avoid crowding all slots with adjacent chunks of one paragraph)
  const picked = [];
  const docPageCounts = new Map();
  for (const item of scored) {
    if (picked.length >= limit) break;
    const key = `${item.row.doc_id}:${item.row.page_num}`;
    const cnt = docPageCounts.get(key) || 0;
    if (cnt >= 2 && scored.length > limit * 2) continue;
    docPageCounts.set(key, cnt + 1);
    picked.push(item);
  }
  // Fill remaining slots if diversity cap left room
  if (picked.length < limit) {
    const pickedIds = new Set(picked.map((p) => p.row.id));
    for (const item of scored) {
      if (picked.length >= limit) break;
      if (!pickedIds.has(item.row.id)) picked.push(item);
    }
  }

  // Parent-Context Window Expansion: fetch prev tail + next head for seamless, uncut passages
  const hits = [];
  for (const item of picked) {
    let textOut = item.row.text;
    if (expandNeighbors) {
      try {
        const neigh = await env.DB.prepare(
          `SELECT chunk_index, text FROM kb_chunks WHERE doc_id = ? AND chunk_index IN (?, ?) ORDER BY chunk_index ASC`
        ).bind(item.row.doc_id, item.row.chunk_index - 1, item.row.chunk_index + 1).all();
        let prevTail = "";
        let nextHead = "";
        for (const nr of neigh.results || []) {
          if (nr.chunk_index === item.row.chunk_index - 1 && nr.text) {
            prevTail = nr.text.slice(-180).trim();
          } else if (nr.chunk_index === item.row.chunk_index + 1 && nr.text) {
            nextHead = nr.text.slice(0, 180).trim();
          }
        }
        const parts = [];
        if (prevTail && !textOut.startsWith(prevTail.slice(-60))) parts.push("…" + prevTail);
        parts.push(textOut);
        if (nextHead && !textOut.endsWith(nextHead.slice(0, 60))) parts.push(nextHead + "…");
        textOut = parts.join("\n");
      } catch {}
    }

    hits.push({
      docId: item.doc.id,
      filename: item.doc.filename,
      title: item.doc.title,
      format: item.doc.format,
      page: item.row.page_num,
      section: item.row.section_path || `Page ${item.row.page_num}`,
      chunkIndex: item.row.chunk_index,
      score: Math.round(item.rrf * 10000) / 100,
      signals: item.signals,
      citation: `${item.doc.filename} · p.${item.row.page_num}${item.row.section_path && !/^Page \d+$/i.test(item.row.section_path) ? ` · ${item.row.section_path}` : ""}`,
      text: textOut
    });
  }

  return {
    ok: true,
    query,
    totalDocs: docsById.size,
    candidatesEvaluated: candidateChunks.size,
    engine: fts5 ? "hybrid-fts5" : "hybrid-sqlite",
    hits
  };
}

/**
 * Compact 3-6 line Second-Brain inventory for ambient injection into the agent's system prompt
 * (~80-150 tokens max) so the model ALWAYS knows what archived PDFs/docs exist across weeks!
 */
async function buildAmbientArchiveSummary(env, { chatId, userId = null, limit = 8 } = {}) {
  try {
    const docs = await listDocuments(env, { chatId, userId, limit });
    if (!docs.length) return [];
    return docs.map((d) => {
      const tagsStr = d.tags.length ? ` [${d.tags.slice(0, 4).join(", ")}]` : "";
      return `- [${d.id}] ${d.filename} (${d.format.toUpperCase()}, ${d.pageCount}p / ${d.chunkCount} chunks)${tagsStr}`;
    });
  } catch {
    return [];
  }
}

export {
  buildAmbientArchiveSummary,
  buildSearchableBody,
  chunkDocument,
  computeConceptVector,
  cosineInt8,
  decodeVec,
  deleteDocument,
  encodeVec,
  ensureKnowledgeSchema,
  extractEntities,
  ingestDocument,
  listDocuments,
  normalizeText,
  parseDocumentBytes,
  readDocumentSlice,
  readZipEntries,
  searchKnowledge,
  stemToken,
  tokenize
};

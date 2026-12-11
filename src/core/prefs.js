// Jinx Harness v2.3 — Per-User Reply Style & Language Preferences
// Stored cleanly inside the existing users.prefs JSON column (zero schema changes required).

import { jsonTry } from "../lib/util.js";

const STYLE_MODES = Object.freeze({
  default: {
    id: "default",
    icon: "✨",
    fa: "متعادل (پیش‌فرض)",
    en: "Balanced (Default)",
    directive: ""
  },
  concise: {
    id: "concise",
    icon: "⚡",
    fa: "کوتاه و مستقیم",
    en: "Concise & Direct",
    directive: "USER STYLE PREFERENCE (CONCISE): Keep answers tight, direct, and high-signal. Lead with the answer in 1-3 lines; skip long intros, filler, or unnecessary background unless asked."
  },
  detailed: {
    id: "detailed",
    icon: "📚",
    fa: "عمیق و تحلیلی",
    en: "Deep & Detailed",
    directive: "USER STYLE PREFERENCE (DETAILED): Give thorough, well-structured explanations with clear headings, trade-offs, edge cases, and concrete examples."
  },
  code: {
    id: "code",
    icon: "💻",
    fa: "کد-محور (مهندسی)",
    en: "Code-First (Engineering)",
    directive: "USER STYLE PREFERENCE (CODE-FIRST): Prioritize clean, production-grade code, exact commands, and crisp technical rationale. Minimize prose around code blocks."
  },
  tutor: {
    id: "tutor",
    icon: "🎓",
    fa: "آموزشی و گام‌به‌گام",
    en: "Step-by-Step Tutor",
    directive: "USER STYLE PREFERENCE (TUTOR): Explain concepts step-by-step from intuition to detail, check understanding, and use simple real-world analogies."
  }
});

const LANG_MODES = Object.freeze({
  auto: { id: "auto", fa: "خودکار", en: "Auto" },
  fa: { id: "fa", fa: "فارسی 🇮🇷", en: "Persian 🇮🇷" },
  en: { id: "en", fa: "English 🇬🇧", en: "English 🇬🇧" }
});

const DEFAULT_PREFS = Object.freeze({
  style: "default",
  lang: "auto"
});

function normalizePrefs(raw) {
  const obj = typeof raw === "string" ? jsonTry(raw, {}) : (raw && typeof raw === "object" ? raw : {});
  const style = obj.style && STYLE_MODES[obj.style] ? obj.style : "default";
  const lang = obj.lang && LANG_MODES[obj.lang] ? obj.lang : "auto";
  return { ...obj, style, lang };
}

async function getUserPrefs(env, userId) {
  if (!env?.DB || !userId) return { ...DEFAULT_PREFS };
  try {
    const row = await env.DB.prepare("SELECT prefs FROM users WHERE user_id = ?").bind(userId).first();
    return normalizePrefs(row?.prefs);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

async function updateUserPrefs(env, userId, patch) {
  const cur = await getUserPrefs(env, userId);
  const next = normalizePrefs({ ...cur, ...patch });
  if (env?.DB && userId) {
    await env.DB.prepare("UPDATE users SET prefs = ? WHERE user_id = ?")
      .bind(JSON.stringify(next), userId)
      .run();
  }
  return next;
}

function resolveUserLang(prefs, tgLanguageCode, defaultLang = "fa") {
  if (prefs?.lang === "fa" || prefs?.lang === "en") return prefs.lang;
  if (tgLanguageCode) return String(tgLanguageCode).toLowerCase().startsWith("fa") ? "fa" : String(tgLanguageCode).toLowerCase().slice(0, 2);
  return String(defaultLang || "fa").toLowerCase().startsWith("fa") ? "fa" : "en";
}

function stylePromptDirective(prefs) {
  const mode = STYLE_MODES[prefs?.style || "default"] || STYLE_MODES.default;
  const parts = [];
  if (mode.directive) parts.push(mode.directive);
  if (prefs?.lang === "fa") {
    parts.push("USER LANGUAGE PREFERENCE: Always reply in natural, fluent Persian (Farsi) unless the user explicitly asks for another language.");
  } else if (prefs?.lang === "en") {
    parts.push("USER LANGUAGE PREFERENCE: Always reply in clear, natural English unless the user explicitly asks for another language.");
  }
  return parts.join("\n");
}

function renderModePicker(prefs, fa = true) {
  const curStyle = STYLE_MODES[prefs?.style || "default"] || STYLE_MODES.default;
  const curLang = LANG_MODES[prefs?.lang || "auto"] || LANG_MODES.auto;
  const text = fa
    ? `🎛 <b>تنظیم سبک پاسخ‌دهی و زبان</b>\n\n• سبک فعلی: ${curStyle.icon} <b>${curStyle.fa}</b>\n• زبان فعلی: <b>${curLang.fa}</b>\n\nهر سبکی که انتخاب کنی از همین پیام بعدی روی پاسخ‌های ربات اعمال می‌شود:`
    : `🎛 <b>Reply Style & Language Preferences</b>\n\n• Current style: ${curStyle.icon} <b>${curStyle.en}</b>\n• Current language: <b>${curLang.en}</b>\n\nPick your preferred mode — it applies immediately to your next message:`;

  const styleBtn = (id) => {
    const m = STYLE_MODES[id];
    const active = curStyle.id === id;
    return {
      text: `${active ? "✅ " : ""}${m.icon} ${fa ? m.fa : m.en}`,
      callback_data: `u:mode:style:${id}`
    };
  };
  const langBtn = (id) => {
    const l = LANG_MODES[id];
    const active = curLang.id === id;
    return {
      text: `${active ? "✅ " : ""}${fa ? l.fa : l.en}`,
      callback_data: `u:mode:lang:${id}`
    };
  };

  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [styleBtn("default"), styleBtn("concise")],
        [styleBtn("detailed"), styleBtn("code")],
        [styleBtn("tutor")],
        [langBtn("auto"), langBtn("fa"), langBtn("en")]
      ]
    }
  };
}

export {
  DEFAULT_PREFS,
  LANG_MODES,
  STYLE_MODES,
  getUserPrefs,
  normalizePrefs,
  renderModePicker,
  resolveUserLang,
  stylePromptDirective,
  updateUserPrefs
};

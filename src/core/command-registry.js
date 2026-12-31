// Jinx Harness v2.3 — Declarative Command Registry
// Single source of truth for Telegram setMyCommands, /help index, and command metadata.

const COMMAND_REGISTRY = Object.freeze([
  { command: "work", aliases: [], fa: "محیط کار، تحقیق و اسناد", en: "Work · research, documents and tasks", category: "core", inMenu: true },
  { command: "coder", aliases: ["project"], fa: "پروژه، ویرایش کد و تست", en: "Coder · projects, edits and tests", category: "core", inMenu: true },
  { command: "run", aliases: [], fa: "اجرای بلندمدت پروژه و مدیریت عامل‌ها", en: "Run or manage a long project", category: "chat", inMenu: true },
  { command: "chats", aliases: [], fa: "گفتگوهای محیط فعال", en: "Switch chats", category: "chat", inMenu: true },
  { command: "spaces", aliases: [], fa: "انتخاب محیط کاری یا پروژه", en: "Switch workspaces and projects", category: "chat", inMenu: true },
  { command: "effort", aliases: [], fa: "میزان تلاش در این گفتگو", en: "Adjust this chat’s effort level", category: "chat", inMenu: true },
  { command: "plan", aliases: [], fa: "بررسی پروژه بدون تغییر فایل‌ها", en: "Read-only project review", category: "chat", inMenu: true },
  { command: "build", aliases: [], fa: "فعال‌کردن ویرایش پروژه", en: "Enable project edits", category: "chat", inMenu: true },
  { command: "import", aliases: [], fa: "ورود سورس یا ZIP", en: "Import source or ZIP", category: "chat", inMenu: true },
  { command: "test", aliases: [], fa: "بررسی و تست پروژه", en: "Check project and run tests", category: "chat", inMenu: true },
  { command: "diff", aliases: [], fa: "نمایش تغییرات پروژه", en: "View project diff", category: "chat", inMenu: true },
  { command: "zip", aliases: [], fa: "دانلود پروژه", en: "Download project", category: "chat", inMenu: true },
  { command: "clear", aliases: ["reset"], fa: "پاک‌کردن تاریخچهٔ گفتگوی فعلی", en: "Clear current chat history", category: "chat", inMenu: false },
  { command: "menu", aliases: ["settings"], fa: "منوی اصلی و تنظیمات", en: "Main menu & settings", category: "core", inMenu: true },
  { command: "new", aliases: [], fa: "شروع گفتگوی جدید", en: "Start a fresh chat", category: "chat", inMenu: true },
  { command: "undo", aliases: ["back"], fa: "برگشت یک مرحله (حذف آخرین پیام و پاسخ)", en: "Undo last turn", category: "chat", inMenu: true },
  { command: "mode", aliases: [], fa: "مجوزهای اجرای ابزارها", en: "Tool approval settings", category: "chat", inMenu: true },
  { command: "style", aliases: ["lang"], fa: "تنظیم سبک پاسخ‌دهی و زبان", en: "Set reply style & language", category: "chat", inMenu: true },
  { command: "tokens", aliases: ["usage", "context"], fa: "مصرف دقیق ساعتی توکن و وضعیت کانتکس", en: "Hourly token analytics & context gauge", category: "analytics", inMenu: true },
  { command: "compact", aliases: [], fa: "فشرده‌سازی هوشمند تاریخچه کانتکس", en: "Smart-compact chat context now", category: "analytics", inMenu: true },
  { command: "export", aliases: [], fa: "خروجی گفتگو (Markdown / JSON / HTML)", en: "Export chat history (md/json/html)", category: "chat", inMenu: true },
  { command: "pin", aliases: [], fa: "سنجاق نکته یا پیام مهم در حافظه", en: "Pin an important note/message", category: "memory", inMenu: true },
  { command: "pins", aliases: [], fa: "مشاهده و مدیریت نکته‌های سنجاق‌شده", en: "View & manage pinned notes", category: "memory", inMenu: true },
  { command: "remind", aliases: [], fa: "ساخت یادآور بدون مصرف توکن", en: "Schedule a reminder without model tokens", category: "productivity", inMenu: true },
  { command: "tasks", aliases: [], fa: "مشاهده، تعویق یا لغو کارها", en: "View, postpone or cancel tasks", category: "productivity", inMenu: true },
  { command: "watch", aliases: ["watchers"], fa: "دیده‌بان ۲۴/۷ بدون مصرف توکن و وب‌هوک", en: "Zero-token 24/7 watchers & webhooks", category: "autonomy", inMenu: true },
  { command: "mission", aliases: ["missions"], fa: "ماموریت‌های خودکار بلندمدت با حافظه", en: "Long-horizon autonomous missions", category: "autonomy", inMenu: true },
  { command: "quiet", aliases: ["dnd"], fa: "تنظیم ساعات سکوت و سقف توکن پس‌زمینه", en: "Quiet hours & background token cap", category: "autonomy", inMenu: true },
  { command: "digest", aliases: [], fa: "خلاصهٔ روزانه هوشمند و ارسال فوری صف", en: "Daily briefing digest & flush now", category: "autonomy", inMenu: true },
  { command: "memory", aliases: [], fa: "حافظه بلندمدت این چت", en: "Long-term memory", category: "memory", inMenu: true },
  { command: "kb", aliases: ["docs", "archive"], fa: "آرشیو اسناد و جست‌وجوی هوشمند مغز دوم", en: "Second-Brain document archive & hybrid search", category: "memory", inMenu: true },
  { command: "skills", aliases: [], fa: "کتابخانه اسکیل‌ها و نصب/آپدیت از گیت‌هاب", en: "Skill library & GitHub skill installer", category: "productivity", inMenu: true },
  { command: "status", aliases: [], fa: "وضعیت چت، کانتکس و سرور", en: "Chat, context & host status", category: "analytics", inMenu: true },
  { command: "stop", aliases: ["cancel"], fa: "توقف فوری پاسخ در حال تولید", en: "Stop current generation", category: "core", inMenu: true },
  { command: "heartbeat", aliases: ["cron"], fa: "وضعیت تپش ۲۴/۷ و دستور کران cPanel (ادمین)", en: "24/7 heartbeat health & cPanel cron setup (admin)", category: "admin", adminOnly: true, inMenu: false },
  { command: "doctor", aliases: ["health"], fa: "تست سلامت کامل سیستم (ادمین)", en: "Full system diagnostics (admin)", category: "admin", adminOnly: true, inMenu: false },
  { command: "admin", aliases: [], fa: "پنل مدیریت ادمین", en: "Admin control panel", category: "admin", adminOnly: true, inMenu: false },
  { command: "help", aliases: [], fa: "راهنمای کامل و دستورها", en: "Help & commands guide", category: "core", inMenu: true },
  { command: "about", aliases: [], fa: "درباره ربات و زیرساخت", en: "About bot & runtime", category: "core", inMenu: false }
]);

function telegramMenuCommands(lang = "fa") {
  const fa = String(lang || "fa").startsWith("fa");
  return COMMAND_REGISTRY
    .filter((c) => c.inMenu)
    .map((c) => ({
      command: c.command,
      description: fa ? c.fa : c.en
    }));
}

function renderCommandsMarkdown(fa = true, includeAdmin = false) {
  const rows = COMMAND_REGISTRY
    .filter((c) => includeAdmin || !c.adminOnly)
    .map((c) => {
      const aliasStr = c.aliases.length ? ` (${c.aliases.map((a) => "`/" + a + "`").join(", ")})` : "";
      return `| \`/${c.command}\`${aliasStr} | ${fa ? c.fa : c.en} |`;
    });
  return [
    fa ? "### ⌨️ فهرست دستورها" : "### ⌨️ Commands Reference",
    "",
    fa ? "| دستور | توضیح |" : "| Command | Description |",
    "|---|---|",
    ...rows
  ].join("\n");
}

export {
  COMMAND_REGISTRY,
  renderCommandsMarkdown,
  telegramMenuCommands
};

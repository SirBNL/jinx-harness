import { EFFORT } from "../lib/studio.js";

export function button(thread, text, action, style) {
  return { text, callback_data: "st:" + thread.id + ":" + action, ...(style ? { style } : {}) };
}

export function turnButtons(thread, fa, state) {
  const b = (text, action, style) => button(thread, text, action, style);
  const coder = thread.kind === "coder";
  const rows = [];
  if (coder && thread.plan_only) {
    if (state.turnId && state.revision) {
      rows.push([
        b(
          fa ? "▶ پیاده‌سازی همین طرح" : "▶ Implement this plan",
          "apply:" + state.turnId + ":" + state.revision,
          "success"
        )
      ]);
    }
    rows.push([b(fa ? "🛠 ورود به حالت ساخت" : "🛠 Switch to Build", "build", "primary")]);
  } else if (coder) {
    rows.push([
      b(fa ? "🗂 فایل‌ها" : "🗂 Files", "files"),
      b(fa ? "🧪 تست" : "🧪 Test", "test"),
      b("↓ ZIP", "zip")
    ]);
    rows.push([b(fa ? "🚀 اجرای بلندمدت" : "🚀 Project runs", "job")]);
    if (state.baseSnapshot && state.changed)
      rows.push([
        b(fa ? "± تغییرات این نوبت" : "± Turn diff", "diff:" + state.baseSnapshot),
        b(fa ? "↶ بازگردانی" : "↶ Restore", "restore:" + state.baseSnapshot)
      ]);
  }
  rows.push([
    b(coder ? "⌘ Coder" : "✦ Work", "home"),
    b(fa ? "💬 گفتگوها" : "💬 Chats", "chats"),
    b("⚡ " + EFFORT[thread.effort][fa ? "fa" : "en"], "effort")
  ]);
  return { inline_keyboard: rows };
}

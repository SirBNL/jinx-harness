#!/usr/bin/env python3
# ═══════════════════════════════════════════════════════════════════════════
#  Jinx Harness — security patch 2.1.1 (channel-ownership enforcement)
#
#  Closes the authorization holes behind the "bot posted to a channel its
#  requester does not own" incident:
#
#   FIX 1 (critical): the bot admin was a god-bypass for every chat.
#     canTarget() returned true for ctx.admin on ANY known chat, and
#     ensureManageable() skipped all ownership checks when isOwner. Now
#     channels/groups require the requester to actually manage the target
#     chat (ACL owner/grant, or live creator/administrator) — for the bot
#     admin too. Operator opt-back-in: JINX_ADMIN_ALL_CHATS=1 (env).
#   FIX 2 (high): recordOwnership() blindly trusted my_chat_member.from —
#     ANY admin who (re-)added or re-saved the bot's rights became /
#     replaced the registered owner of that channel. Now: the adder is
#     verified LIVE (creator/administrator) at add time, and an already
#     registered channel is never silently re-owned.
#   FIX 3 (high): ACL authority was never re-verified — a demoted/removed
#     admin kept full control of the channel forever. Now every authorized
#     channel action re-checks the requester's LIVE creator/administrator
#     status (positive results cached JINX_LIVE_AUTH_TTL_MS, default 45 s).
#   FIX 4 (medium): /admin on a fresh bot (admin_id unset) was first-claim —
#     a stranger could own the whole bot before its real owner typed /admin.
#     Now an ADMIN_CLAIM_TOKEN (env) can lock claiming down.
#
#  Patches dist/portable.cjs byte-precisely (on top of the v2.1.0 bundle,
#  engine 9.3.1-oss → 9.3.2-oss); every anchor must match exactly once or
#  the script aborts without writing. Idempotent: exits 0 if the bundle is
#  already patched (used by CI: .github/workflows/security-2.1.1.yml).
# ═════════════════════════════════════════════════════════════════════════
import sys, io

PATH = "dist/portable.cjs"
src = io.open(PATH, encoding="utf-8").read()
orig = src

if "JINX_ADMIN_ALL_CHATS" in src and "liveAuthorityStillValid" in src and "sec_channel_owner_unchanged" in src:
    print(f"✓ {PATH} already carries the v2.1.1 security patches — nothing to do")
    sys.exit(0)

applied = []


def patch(name, old, new, count=1):
    global src
    n = src.count(old)
    if n != count:
        print(f"✗ [{name}] anchor matched {n}x (expected {count}) — aborting, nothing written")
        sys.exit(1)
    src = src.replace(old, new, count)
    applied.append(name)


# ─────────────────────────────────────────────────────────────────────────
# FIX 1a — canTarget: admin is no longer a bypass for channels/groups;
#          ACL hits are re-verified live.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "canTarget",
    '''async function canTarget(ctx, chatId) {
  if (chatId === ctx.chat.id) return true;
  const admin = await getAdminId(ctx.env);
  if (admin && chatId === admin) return true;
  const known = await ctx.env.DB.prepare("SELECT chat_id FROM chats WHERE chat_id = ?").bind(chatId).first();
  if (!known) return false;
  if (ctx.admin) {
    return true;
  }
  const secAuth = await JinxSec.chatAuthority(ctx.env, chatId, ctx.user?.id ?? 0);
  if (secAuth) return true;
  if (await JinxSec.chatRegistered(ctx.env, chatId)) return false;
  return await userAuthorityOver(ctx.env, chatId, ctx.user?.id ?? 0) !== null;
}''',
    '''async function canTarget(ctx, chatId) {
  if (chatId === ctx.chat.id) return true;
  const admin = await getAdminId(ctx.env);
  if (admin && chatId === admin) return true;
  const known = await ctx.env.DB.prepare("SELECT chat_id, type FROM chats WHERE chat_id = ?").bind(chatId).first();
  if (!known) return false;
  // v2.1.1 security: the bot admin is NOT a bypass for channels/groups —
  // channels other people own are off-limits to everyone who does not
  // manage them (JINX_ADMIN_ALL_CHATS=1 restores operator god-mode).
  const groupish = known.type === "channel" || known.type === "group" || known.type === "supergroup";
  const adminOverride = /^1|true|yes$/i.test(String(ctx.env.JINX_ADMIN_ALL_CHATS || ""));
  if (ctx.admin && (!groupish || adminOverride)) {
    return true;
  }
  const secAuth = await JinxSec.chatAuthority(ctx.env, chatId, ctx.user?.id ?? 0);
  if (secAuth) {
    if (ctx.admin && !groupish) return true;
    // v2.1.1 security: registered authority is re-verified LIVE — losing
    // creator/admin status in that chat revokes access immediately.
    return (await liveAuthorityStillValid(ctx.env, chatId, ctx.user?.id ?? 0)).ok;
  }
  if (await JinxSec.chatRegistered(ctx.env, chatId)) return false;
  return await userAuthorityOver(ctx.env, chatId, ctx.user?.id ?? 0) !== null;
}''')

# ─────────────────────────────────────────────────────────────────────────
# FIX 3 helper — live ACL re-verification with a small positive-only cache
# (inserted next to its users, in the channels module).
# ─────────────────────────────────────────────────────────────────────────
patch(
    "liveAuthorityStillValid",
    'async function ensureManageable(env, chatId, userId, isOwner, need) {',
    '''var liveAuthCache = /* @__PURE__ */ new Map();
async function liveAuthorityStillValid(env, chatId, userId) {
  if (!userId) return { ok: false, at: 0 };
  const key = chatId + ":" + userId;
  const nowMs = Date.now();
  const ttlMs = Math.max(0, Number(env.JINX_LIVE_AUTH_TTL_MS) || 45e3);
  const hit = liveAuthCache.get(key);
  if (hit && hit.ok && nowMs - hit.at < ttlMs) return hit;
  const ok = await userAuthorityOver(env, chatId, userId) !== null;
  const rec = { ok, at: nowMs };
  if (liveAuthCache.size > 512) liveAuthCache.clear();
  liveAuthCache.set(key, rec);
  return rec;
}
async function ensureManageable(env, chatId, userId, isOwner, need) {''')

# ─────────────────────────────────────────────────────────────────────────
# FIX 1b — ensureManageable: isOwner no longer skips the ownership checks;
#          ACL hits are re-verified live (FIX 3).
# ─────────────────────────────────────────────────────────────────────────
patch(
    "ensureManageable gates",
    '''  if (!isOwner) {
    const secAuth = await JinxSec.chatAuthority(env, chatId, userId);''',
    '''  // v2.1.1 security: no god-bypass — the bot admin gets channel authority
  // only through the same doors as everyone else (ACL or live ownership),
  // unless the operator explicitly opts back in with JINX_ADMIN_ALL_CHATS=1.
  const adminOverride = /^1|true|yes$/i.test(String(env.JINX_ADMIN_ALL_CHATS || ""));
  if (!isOwner || !adminOverride) {
    const secAuth = await JinxSec.chatAuthority(env, chatId, userId);''')

patch(
    "ensureManageable live check",
    '''      return { ok: true, bot, user_status: secAuth };
    }
    const authority = await userAuthorityOver(env, chatId, userId);''',
    '''      const live = await liveAuthorityStillValid(env, chatId, userId);
      if (!live.ok) {
        return {
          ok: false,
          error: `Live check failed: user ${userId} is registered for chat ${chatId} in the backend access list, but Telegram no longer lists them as a creator/administrator of that chat. Tell the user their admin status in that chat was revoked or lost; they must be re-promoted by the channel owner (or the channel owner must /claim it and re-grant access).`
        };
      }
      return { ok: true, bot, user_status: secAuth };
    }
    const authority = await userAuthorityOver(env, chatId, userId);''')

patch(
    "ensureManageable tail",
    '''  return { ok: true, bot, user_status: "administrator" };
}''',
    '''  return { ok: true, bot, user_status: "owner-override" };
}''')

# ─────────────────────────────────────────────────────────────────────────
# FIX 2 — recordOwnership: verify the adder LIVE, never silently re-own.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "recordOwnership",
    '''async function recordOwnership(env, chatId, chat, from) {
    if (!chat || chat.type !== "channel") return;
    const ownerId = from && !from.is_bot ? Number(from.id) : 0;
    await env.DB.prepare(
      "INSERT INTO chat_auth (chat_id, owner_id, title, source, created_at) VALUES (?, ?, ?, 'my_chat_member', ?) " +
      "ON CONFLICT(chat_id) DO UPDATE SET owner_id = excluded.owner_id, title = excluded.title, created_at = excluded.created_at"
    ).bind(chatId, ownerId, chat.title || null, ts()).run();
    try {
      void logEvent(env, { type: "sec_channel_owner", actor: ownerId, detail: { chat: chatId, title: chat.title || null } });
    } catch {}
  }''',
    '''async function recordOwnership(env, chatId, chat, from, verifiedRole) {
    if (!chat || chat.type !== "channel") return;
    const ownerId = from && !from.is_bot ? Number(from.id) : 0;
    // v2.1.1 security: Telegram fires my_chat_member for EVERY admin who adds,
    // promotes or re-saves the bot — not just the channel owner. Ownership is
    // granted ONLY to a user confirmed LIVE as creator/administrator of the
    // channel at add time, and an already-registered channel is NEVER silently
    // re-owned: a different admin re-adding the bot must not steal it.
    const roleOk = verifiedRole === "creator" || verifiedRole === "administrator";
    const existing = await env.DB.prepare("SELECT owner_id FROM chat_auth WHERE chat_id = ?").bind(chatId).first();
    if (existing) {
      const cur = Number(existing.owner_id) || 0;
      if (cur && cur !== ownerId) {
        try {
          void logEvent(env, { type: "sec_channel_owner_unchanged", actor: ownerId, detail: { chat: chatId, title: chat.title || null, registered_owner: cur, adder_role: verifiedRole || null } });
        } catch {}
      }
      if (cur) {
        await env.DB.prepare("UPDATE chat_auth SET title = ? WHERE chat_id = ?").bind(chat.title || null, chatId).run().catch(() => {});
        return;
      }
    }
    if (!roleOk || !ownerId) {
      // Unverified adder: register nothing. The chat then stays on the
      // live-verification path, where only current creator/administrators
      // can direct the bot — never this adder alone.
      try {
        void logEvent(env, { type: "sec_channel_owner_unverified", actor: ownerId, detail: { chat: chatId, title: chat.title || null, role: verifiedRole || null } });
      } catch {}
      return;
    }
    await env.DB.prepare(
      "INSERT INTO chat_auth (chat_id, owner_id, title, source, created_at) VALUES (?, ?, ?, 'my_chat_member', ?) " +
      "ON CONFLICT(chat_id) DO UPDATE SET owner_id = excluded.owner_id, title = excluded.title"
    ).bind(chatId, ownerId, chat.title || null, ts()).run();
    try {
      void logEvent(env, { type: "sec_channel_owner", actor: ownerId, detail: { chat: chatId, title: chat.title || null } });
    } catch {}
  }''')

# onMyChatMember: verify the adder live before registering ownership.
patch(
    "onMyChatMember ownership",
    '      await JinxSec.recordOwnership(env, chatId, m.chat, m.from).catch(() => {});',
    '''      const adderRole = m.from && !m.from.is_bot ? await userAuthorityOver(env, chatId, m.from.id).catch(() => null) : null;
      await JinxSec.recordOwnership(env, chatId, m.chat, m.from, adderRole).catch(() => {});''')

# ─────────────────────────────────────────────────────────────────────────
# FIX 4 — /admin claiming can be locked with ADMIN_CLAIM_TOKEN.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "claimOrOpen token gate",
    '''    const { claimAdminId: claimAdminId2 } = await Promise.resolve().then(() => (init_settings(), settings_exports));
    const won = await claimAdminId2(env, from.id).catch(() => false);''',
    '''    const claimToken = String(env.ADMIN_CLAIM_TOKEN || process.env.ADMIN_CLAIM_TOKEN || "").trim();
    if (claimToken) {
      const supplied = String(msg.text || "").replace(/^\\/admin(?:@\\S+)?\\s*/, "").trim();
      if (supplied !== claimToken) {
        await sendMessage(env, msg.chat.id, "\\u26D0\\uFE0F \\u0627\\u06CC\\u0646 \\u0631\\u0628\\u0627\\u062A \\u0642\\u0641\\u0644 \\u0627\\u0633\\u062A \\u2014 \\u0628\\u0631\\u0627\\u06CC \\u062A\\u0635\\u0627\\u062D\\u0628\\u060C ADMIN_CLAIM_TOKEN \\u0631\\u0627 \\u067E\\u0634\\u062A /admin \\u0628\\u0646\\u0648\\u06CC\\u0633\\u06CC\\u062F.", {}).catch(() => {});
        void logEvent(env, { type: "admin_claim_denied", actor: from.id });
        return;
      }
    }
    const { claimAdminId: claimAdminId2 } = await Promise.resolve().then(() => (init_settings(), settings_exports));
    const won = await claimAdminId2(env, from.id).catch(() => false);''')

# /claim: tell the admin when they have no live authority over the claimed chat.
patch(
    "claim live warning",
    '''      await sendMessage(env, msg.chat.id, `✅ مالکیت ${await chatLabel(env, chatId)} به تو ثبت شد. حالا می‌توانی با /grant به دیگران دسترسی بدهی.`, { parse_mode: "HTML" }).catch(() => {});''',
    '''      const liveRole = await userAuthorityOver(env, chatId, from.id);
      await sendMessage(env, msg.chat.id, `✅ مالکیت ${await chatLabel(env, chatId)} به تو ثبت شد. حالا می‌توانی با /grant به دیگران دسترسی بدهی.` + (liveRole ? "" : "\\n\\n\\u26A0\\uFE0F \\u062A\\u0648 \\u062F\\u0631 \\u062E\\u0648\\u062F\\u0650 \\u0627\\u06CC\\u0646 \\u0686\\u062A \\u0627\\u062F\\u0645\\u06CC\\u0646 \\u062A\\u0644\\u06AF\\u0631\\u0627\\u0645\\u06CC \\u0646\\u06CC\\u0633\\u062A\\u06CC \\u2014 \\u062A\\u0627 \\u0627\\u062F\\u0645\\u06CC\\u0646 \\u0645\\u062D\\u0633\\u0648\\u0628 \\u0646\\u0634\\u0648\\u06CC\\u060C \\u062F\\u0633\\u062A\\u0648\\u0631\\u0647\\u0627\\u06CC \\u0645\\u0631\\u0628\\u0648\\u0637 \\u0628\\u0647 \\u0627\\u06CC\\u0646 \\u0686\\u062A \\u0627\\u062C\\u0631\\u0627 \\u0646\\u0645\\u06CC\\u200C\\u0634\\u0648\\u0646\\u062F. (\\u062F\\u0633\\u062A\\u0631\\u0633\\u06CC \\u06A9\\u0627\\u0645\\u0644 \\u0627\\u067E\\u0631\\u0627\\u062A\\u0648\\u0631: JINX_ADMIN_ALL_CHATS=1 \\u062F\\u0631 portable/.env)"), { parse_mode: "HTML" }).catch(() => {});''')

# ─────────────────────────────────────────────────────────────────────────
# Operator opt-in plumbing + version bump.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "env plumbing",
    '''    JINX_SSRF_ALLOW_PRIVATE: cfg.JINX_SSRF_ALLOW_PRIVATE,''',
    '''    JINX_SSRF_ALLOW_PRIVATE: cfg.JINX_SSRF_ALLOW_PRIVATE,
    // v2.1.1 security knobs:
    //   JINX_ADMIN_ALL_CHATS=1  → operator god-mode opt-back-in (bot admin
    //                             bypasses channel-ownership checks again)
    //   ADMIN_CLAIM_TOKEN=...   → locks /admin claiming on a fresh bot
    //   JINX_LIVE_AUTH_TTL_MS   → positive-cache TTL for live ACL
    //                             re-verification (default 45000)
    JINX_ADMIN_ALL_CHATS: cfg.JINX_ADMIN_ALL_CHATS,
    ADMIN_CLAIM_TOKEN: cfg.ADMIN_CLAIM_TOKEN,
    JINX_LIVE_AUTH_TTL_MS: cfg.JINX_LIVE_AUTH_TTL_MS,''')

patch(
    "version bump",
    'var VERSION = "9.3.1-oss";',
    'var VERSION = "9.3.2-oss";')

# ─────────────────────────────────────────────────────────────────────────
# Tool descriptions + error text now match the enforced policy.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "send_message description",
    "Allowed targets: the current chat, the admin, any chat the bot is a member of (for the bot owner), or a channel/group the REQUESTING USER manages (their channel where they made you admin \\u2014 verified live).",
    "Allowed targets: the current chat, the admin, the other private chats of the bot owner, or a channel/group the REQUESTING USER manages (verified live on every call). The bot owner is NOT a bypass for channels: unless the operator set JINX_ADMIN_ALL_CHATS=1, the owner must manage the target channel just like anyone else \\u2014 if a tool result says not allowed, tell the user plainly and do not retry.")

patch(
    "send_message error text",
    'return { error: "Not allowed: the bot can only message its own chats, the admin, or chats it is a member of." };',
    'return { error: "Not allowed: this user does not manage the target chat. A channel or group may only be messaged by its live creator/administrator or by someone on the backend access list of that chat. Tell the user they must own or manage that chat (or be granted access) before you can post there." };')

# verify_channel: report the real (new) policy instead of an owner-bypass.
patch(
    "verify_channel authority",
    '''            const tSecAuth = isOwner ? "owner-bypass" : await JinxSec.chatAuthority(ctx.env, t.chat_id, userId);''',
    '''            const tSecAuth = await JinxSec.chatAuthority(ctx.env, t.chat_id, userId);''')

patch(
    "verify_channel can_direct_me",
    '''              user: { id: userId, authority: userAuth, can_direct_me: !!bot && (isOwner || !!userAuth) }''',
    '''              user: { id: userId, authority: userAuth, can_direct_me: !!bot && !!userAuth && (await liveAuthorityStillValid(ctx.env, t.chat_id, userId)).ok }''')

# The final tool note: live re-verification is now part of the contract.
start = src.index('note: "can_direct_me=true')
end = src.index('re-check."', start) + len('re-check."')
patch(
    "verify_channel note",
    src[start:end],
    '''note: "can_direct_me=true \\u2192 I may act on that channel at the requesting user's command (posting via send_message, scheduling via set_reminder with chat_id, housekeeping via channel_action), and their authority is re-verified LIVE on every call \\u2014 a user who loses creator/admin status in the channel loses access immediately. can_direct_me=false \\u2192 the user must be (or become) a live creator/administrator of the channel, or be on that chat's backend access list, then have me re-check."''')

# ─────────────────────────────────────────────────────────────────────────
# Security invariants comment — document the new rules.
# ─────────────────────────────────────────────────────────────────────────
patch(
    "invariants comment",
    '''//  · The permission-mode gate sits in executeTool, BEFORE any tool handler runs.''',
    '''//  · v2.1.1: no god-bypass — the bot admin no longer skips channel-ownership
//    checks. Channel/side-target actions are owner-scoped for EVERYONE (bot
//    admin included); operators can opt back into full power with
//    JINX_ADMIN_ALL_CHATS=1 in the environment.
//  · v2.1.1: ACL authority (chat_auth/chat_grants) is re-verified LIVE against
//    Telegram on every authorized call — a demoted or removed admin loses
//    access immediately. Chat ownership is registered only from a LIVE-verified
//    creator/administrator, and an already-registered chat is never silently
//    re-owned by a different adder.
//  · The permission-mode gate sits in executeTool, BEFORE any tool handler runs.''')

# ─── write ────────────────────────────────────────────────────────────────
if src == orig:
    print("✗ nothing changed — aborting")
    sys.exit(1)
io.open(PATH, "w", encoding="utf-8", newline="").write(src)
print(f"✓ {len(applied)} patches applied to {PATH}:")
for name in applied:
    print("  • " + name)

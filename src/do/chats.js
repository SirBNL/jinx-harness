// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/do/chats.js

import { applySsrfTestFlag } from "../lib/ssrf.js";

var SEEN_MAX = 256;
function perUpdateGuardMs(env) {
  const n = Number(env.JINX_GUARD_MS);
  return Number.isFinite(n) && n >= 1e3 ? n : 14 * 60 * 1e3;
}
var JinxChat = class {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    applySsrfTestFlag(env);
  }
  state;
  env;
  async fetch(request) {
    const path3 = new URL(request.url).pathname;
    if (path3 !== "/update") return new Response("not found", { status: 404 });
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    try {
      await this.enqueue(update);
      return new Response("ok");
    } catch (e) {
      console.error("chat do enqueue failed", e);
      return new Response("error", { status: 500 });
    }
  }
  /** Persist + dedup an update, then wake the processor. Returns instantly —
   *  long AI generations never ride on this HTTP request. */
  async enqueue(update) {
    const { chatIdOf: chatIdOf2 } = await import("../lib/serialize.js");
    if (!chatIdOf2(update)) return;
    const id = Number(update.update_id) || Date.now();
    const key = `q:${String(id).padStart(14, "0")}`;
    const seen = await this.state.storage.get("seen") || [];
    if (seen.includes(id)) return;
    const queued = await this.state.storage.list({ prefix: "q:" });
    for (const v of queued.values()) {
      if (v?.update_id === id) {
        await this.state.storage.setAlarm(Date.now()).catch(() => {
        });
        return;
      }
    }
    if (update.callback_query && /^x:(appr|mode|dm):/.test(String(update.callback_query.data || ""))) {
      this.handle(update).catch((e) => console.error("chat do sec callback failed", e));
      await this.markSeen(id);
      return;
    }
    if (update.stopped_message_generation) {
      await this.handle(update);
      await this.markSeen(id);
      return;
    }
    const stopText = (update.message?.text || "").trim().toLowerCase();
    if (update.message && !update.message.via_bot && (stopText === "/stop" || stopText.startsWith("/stop@") || stopText === "/cancel" || stopText.startsWith("/cancel@") || stopText === "\u0628\u0627\u06CC\u0633\u062A")) {
      const { setCancellation: setCancellation2 } = await import("../lib/settings.js");
      await setCancellation2(this.env, update.message.chat.id, 120).catch(() => {
      });
      await this.markSeen(id);
      return;
    }
    await this.state.storage.put(key, update);
    await this.state.storage.setAlarm(Date.now());
  }
  /** The processor: handles exactly ONE queued update per alarm invocation
   *  (per-chat serialization, strictly inside the runtime's wall budget),
   *  then re-arms itself while more items remain. Updates that arrive WHILE
   *  this handler runs re-arm the alarm via their own enqueue (setAlarm during
   *  a running handler → the alarm fires again right after this one returns). */
  async alarm() {
    await this.drainOne();
  }
  async handle(update, resume) {
    const { serialize: serialize2 } = await import("../lib/serialize.js");
    return await serialize2(this.env, update, resume);
  }
  async drainOne() {
    const items = await this.state.storage.list({ prefix: "q:" });
    if (!items.size) return;
    const [key, value] = [...items.entries()][0];
    const update = value;
    const uid2 = Number(update.update_id) || 0;
    const ckptKey = `ckpt:${uid2}`;
    const resume = uid2 ? await this.state.storage.get(ckptKey) : void 0;
    let guardTimer = null;
    let res = null;
    try {
      const work = this.handle(update, resume);
      work.catch(() => {
      });
      const raced = await Promise.race([
        work,
        new Promise((resolve) => {
          guardTimer = setTimeout(() => resolve(null), perUpdateGuardMs(this.env));
        })
      ]);
      res = raced ?? null;
    } catch (e) {
      console.error("chat do update failed", e);
    } finally {
      if (guardTimer) clearTimeout(guardTimer);
    }
    if (res && res.checkpoint) {
      try {
        await this.state.storage.put(ckptKey, res.checkpoint);
      } catch (e) {
        console.error("chat do checkpoint put failed", e);
        try {
          const trimmed = {
            ...res.checkpoint,
            msgs: res.checkpoint.msgs.slice(0, 1).concat(res.checkpoint.msgs.slice(-10)),
            ...res.checkpoint.files ? { files: res.checkpoint.files.slice(0, 2) } : {}
          };
          await this.state.storage.put(ckptKey, trimmed);
        } catch {
          await this.state.storage.delete(ckptKey).catch(() => {
          });
          await this.state.storage.delete(key);
          await this.markSeen(uid2);
          return;
        }
      }
      await this.state.storage.setAlarm(Date.now());
      return;
    }
    if (uid2) await this.state.storage.delete(ckptKey).catch(() => {
    });
    await this.state.storage.delete(key);
    await this.markSeen(uid2);
    const rest = await this.state.storage.list({ prefix: "q:" });
    if (rest.size) await this.state.storage.setAlarm(Date.now());
  }
  async markSeen(id) {
    if (!id) return;
    const seen = await this.state.storage.get("seen") || [];
    seen.push(id);
    await this.state.storage.put("seen", seen.slice(-SEEN_MAX));
  }
};

export {
  JinxChat
};

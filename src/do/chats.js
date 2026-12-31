// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/do/chats.js

import { chatIdOf, isInterrupt, serialize } from "../lib/serialize.js";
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
    if (!chatIdOf(update)) return;
    const id = Number.isSafeInteger(update.update_id) ? update.update_id : Date.now();
    const key = `q:${String(id).padStart(14, "0")}`;
    const seen = await this.state.storage.get("seen") || [];
    if (seen.includes(id)) return;
    if (await this.state.storage.get(key)) {
      await this.state.storage.setAlarm(Date.now());
      return;
    }
    if (isInterrupt(update)) {
      await this.handle(update);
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
    return serialize(this.env, update, resume);
  }
  async drainOne() {
    const items = await this.state.storage.list({ prefix: "q:", limit: 1 });
    if (!items.size) return;
    const [key, value] = items.entries().next().value;
    const update = value;
    const uid2 = Number(key.slice(2));
    const ckptKey = `ckpt:${uid2}`;
    const resume = await this.state.storage.get(ckptKey);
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
          await this.state.storage.setAlarm(Date.now());
          return;
        }
      }
      await this.state.storage.setAlarm(Date.now());
      return;
    }
    await this.state.storage.delete(ckptKey).catch(() => {
    });
    await this.state.storage.delete(key);
    await this.markSeen(uid2);
    const rest = await this.state.storage.list({ prefix: "q:", limit: 1 });
    if (rest.size) await this.state.storage.setAlarm(Date.now());
  }
  async markSeen(id) {
    if (!Number.isSafeInteger(id)) return;
    const seen = await this.state.storage.get("seen") || [];
    seen.push(id);
    await this.state.storage.put("seen", seen.slice(-SEEN_MAX));
  }
};

export {
  JinxChat
};

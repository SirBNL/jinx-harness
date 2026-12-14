// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/do/engine.js

import { applySsrfTestFlag } from "../lib/ssrf.js";

var HEARTBEAT_MS = 6e4;
var JinxEngine = class {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    applySsrfTestFlag(env);
  }
  state;
  env;
  async fetch(request) {
    const path3 = new URL(request.url).pathname;
    if (path3 === "/kick" || path3 === "/wake") {
      await this.ensureAlarm();
      return new Response("ok");
    }
    if (path3 === "/tick") {
      await this.tick();
      return new Response("ok");
    }
    return new Response("not found", { status: 404 });
  }
  async alarm() {
    await this.tick();
  }
  async tick() {
    await this.ensureAlarm().catch(() => {
    });
    try {
      const { cronTick: cronTick2 } = await import("../bot/cron.js");
      await cronTick2(this.env);
    } catch (e) {
      console.error("engine tick failed", e);
    }
    await this.ensureAlarm().catch(() => {
    });
  }
  /** Set the alarm to the earliest interesting moment — never later than now+60s. */
  async ensureAlarm() {
    const now2 = Date.now();
    let next = now2 + HEARTBEAT_MS;
    try {
      const due = await this.env.DB.prepare(
        `SELECT MIN(next_at) * 1000 AS m FROM (
          SELECT MIN(run_at) AS next_at FROM tasks WHERE status='pending'
          UNION ALL SELECT MIN(lease_until) FROM tasks WHERE status='running'
        )`
      ).first();
      if (due?.m != null && due.m < next) next = due.m;
      const { getConfig: getConfig2 } = await import("../lib/settings.js");
      const cfg = await getConfig2(this.env);
      if (cfg.autonomous.enabled) {
        const a = await this.env.DB.prepare(
          "SELECT value FROM counters WHERE key = 'auto:last'"
        ).first();
        const intervalMs = Math.max(5, cfg.autonomous.interval_min) * 6e4;
        const autoNext = (a?.value ? a.value * 1e3 : 0) + intervalMs;
        if (autoNext < next) next = autoNext;
      }
    } catch {
    }
    if (next < now2 + 500) next = now2 + 500;
    const cur = await this.state.storage.getAlarm();
    if (cur == null || cur > next) {
      await this.state.storage.setAlarm(next);
    }
  }
};

export {
  JinxEngine
};

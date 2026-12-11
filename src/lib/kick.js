// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/kick.js

function kickEngine(env) {
  try {
    if (!env.ENGINE) return;
    void env.ENGINE.get(env.ENGINE.idFromName("main")).fetch("https://engine.internal/kick", { method: "POST" }).catch(() => {
    });
  } catch {
  }
}

export {
  kickEngine
};

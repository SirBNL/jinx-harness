// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/ssrf.js

import { isPrivateHostname } from "./ssrf-hosts.js";

function applySsrfTestFlag(env) {
  if (env && String(env.JINX_SSRF_ALLOW_PRIVATE) === "1") {
    globalThis.__JINX_SSRF_ALLOW_PRIVATE__ = true;
  }
}
function ssrfAllowPrivate() {
  return globalThis.__JINX_SSRF_ALLOW_PRIVATE__ === true;
}
function assertSafeUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    throw new Error("Invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`Blocked URL scheme "${u.protocol}" \u2014 only http/https is allowed`);
  }
  if (isPrivateHostname(u.hostname) && !ssrfAllowPrivate()) {
    throw new Error(`Blocked target "${u.hostname}" \u2014 internal, loopback and link-local addresses are not reachable by the agent`);
  }
  if (u.username || u.password) {
    throw new Error("Blocked: URLs with embedded credentials are not allowed");
  }
  return u.toString();
}

export {
  applySsrfTestFlag,
  assertSafeUrl,
  ssrfAllowPrivate
};

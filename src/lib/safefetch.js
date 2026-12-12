// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/safefetch.js

import { assertSafeUrl, ssrfAllowPrivate } from "./ssrf.js";

async function readCappedBody(res, maxBytes) {
  if (!res.body) {
    const empty = new Uint8Array(0);
    return { data: empty, truncated: false };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length) {
      if (total + value.length > maxBytes) {
        const room = maxBytes - total;
        if (room > 0) chunks.push(value.subarray(0, room));
        total = maxBytes;
        truncated = true;
        try {
          await reader.cancel();
        } catch {
        }
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return { data: out, truncated };
}
async function readCappedText(res, maxBytes) {
  const { data, truncated } = await readCappedBody(res, maxBytes);
  return { text: new TextDecoder("utf-8").decode(data), truncated };
}
function isRedirect(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
async function safeFetch(rawUrl, opts = {}) {
  const dnsGuard = globalThis.__JINX_DNS_GUARD__;
  let url = assertSafeUrl(rawUrl);
  if (dnsGuard && !ssrfAllowPrivate()) {
    const ok = await dnsGuard(new URL(url).hostname).catch(() => false);
    if (!ok) throw new Error(`Blocked: ${new URL(url).hostname} does not resolve to a public address`);
  }
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  const { maxBytes: _mb, headers: initHeaders, method: initMethod = "GET", body: initBody, signal, ...rest } = opts;
  let headers2 = new Headers(initHeaders);
  let method = initMethod;
  let body = initBody;
  const origin = new URL(url).origin;
  for (let hop = 0; hop <= REDIRECT_LIMIT; hop++) {
    const res = await fetch(url, { ...rest, method, headers: headers2, body, redirect: "manual", signal });
    if (!isRedirect(res.status)) return res;
    const loc = res.headers.get("location");
    try {
      await res.body?.cancel();
    } catch {
    }
    if (!loc) return res;
    if (hop === REDIRECT_LIMIT) throw new Error("Too many redirects");
    let next;
    try {
      next = new URL(loc, url);
    } catch {
      throw new Error(`Invalid redirect target: ${loc.slice(0, 120)}`);
    }
    assertSafeUrl(next.toString());
    if (dnsGuard && !ssrfAllowPrivate()) {
      const ok = await dnsGuard(next.hostname).catch(() => false);
      if (!ok) throw new Error(`Blocked redirect: ${next.hostname} does not resolve to a public address`);
    }
    // Conditional validators belong to the requested resource only.
    headers2.delete("if-none-match");
    headers2.delete("if-modified-since");
    if (next.origin !== origin) {
      const h = new Headers();
      for (const [k, v] of headers2.entries()) {
        if (!/^(authorization|cookie)$/i.test(k)) h.set(k, v);
      }
      headers2 = h;
    }
    if (res.status === 303 || (res.status === 301 || res.status === 302) && method !== "GET" && method !== "HEAD") {
      method = "GET";
      body = void 0;
    }
    url = next.toString();
  }
  throw new Error("Too many redirects");
}
var REDIRECT_LIMIT = 4;

export {
  readCappedBody,
  readCappedText,
  safeFetch
};

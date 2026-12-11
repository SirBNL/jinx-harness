// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/ssrf-hosts.js

function isPrivateHostname(rawHost) {
  const host = String(rawHost || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/\.(local|internal|intralan|lan|home|localdomain)$/i.test(host)) return true;
  if (host.includes(":")) return isPrivateV6(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateV4(host);
  if (/^\d{2,12}$/.test(host)) {
    const n = Number(host) >>> 0;
    const dotted = `${n >>> 24 & 255}.${n >>> 16 & 255}.${n >>> 8 & 255}.${n & 255}`;
    return isPrivateV4(dotted);
  }
  return false;
}
function isPrivateV4(dotted) {
  const p = dotted.split(".").map((n) => Number(n));
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  return false;
}
function isPrivateV6(host) {
  const s = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (s === "::1" || s === "::" || s === "::0") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(s)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(s)) return true;
  const v4mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4mapped) return isPrivateV4(v4mapped[1]);
  return false;
}

export {
  isPrivateHostname
};

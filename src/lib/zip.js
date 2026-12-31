// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/zip.js

function crc32(bytes) {
  let c = 4294967295;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 4294967295) >>> 0;
}
function u16(v) {
  return [v & 255, (v >>> 8) & 255];
}
function u32(v) {
  return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
}
function dosDateTime(tsMs) {
  const d = new Date(tsMs);
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | (Math.floor(d.getSeconds() / 2) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}
function makeZip(entries, tsMs = Date.now()) {
  const clean = entries
    .filter((e) => e.path && e.data)
    .map((e) => {
      const segs = e.path
        .replace(/\\/g, "/")
        .split("/")
        .filter((s) => s && s !== "." && s !== "..");
      return { path: segs.join("/"), data: e.data };
    })
    .filter((e) => e.path)
    .slice(0, 500);
  const enc = new TextEncoder();
  // Populate one correctly sized buffer. A JS number array per byte can
  // otherwise use tens of MB and spreading the full directory can overflow.
  const entriesWithNames = clean.map((e) => ({ ...e, name: enc.encode(e.path) }));
  if (entriesWithNames.some((e) => e.name.length > 65535)) throw new Error("ZIP path too long");
  const size = entriesWithNames.reduce((n, e) => n + 76 + 2 * e.name.length + e.data.length, 22);
  const bytes = new Uint8Array(size);
  const { time, date } = dosDateTime(tsMs);
  let cursor = 0;
  const put = (part) => {
    bytes.set(part, cursor);
    cursor += part.length;
  };
  for (const e of entriesWithNames) {
    e.offset = cursor;
    e.common = [
      ...u16(20),
      ...u16(2048),
      ...u16(0),
      ...u16(time),
      ...u16(date),
      ...u32(crc32(e.data)),
      ...u32(e.data.length),
      ...u32(e.data.length),
      ...u16(e.name.length),
      ...u16(0)
    ];
    put([...u32(67324752), ...e.common]);
    put(e.name);
    put(e.data);
  }
  const offset = cursor;
  for (const e of entriesWithNames) {
    put([...u32(33639248), ...u16(20), ...e.common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.offset)]);
    put(e.name);
  }
  const centralBytes = cursor - offset;
  const count2 = clean.length;
  put([
    ...u32(101010256),
    ...u16(0),
    ...u16(0),
    ...u16(count2),
    ...u16(count2),
    ...u32(centralBytes),
    ...u32(offset),
    ...u16(0)
  ]);
  return bytes;
}
var CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export { makeZip, crc32 };

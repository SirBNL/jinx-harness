// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/zip.js

function crc32(bytes) {
  let c = 4294967295;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function u16(v) {
  return [v & 255, v >>> 8 & 255];
}
function u32(v) {
  return [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
}
function dosDateTime(tsMs) {
  const d = new Date(tsMs);
  const time = (d.getHours() & 31) << 11 | (d.getMinutes() & 63) << 5 | Math.floor(d.getSeconds() / 2) & 31;
  const date = (d.getFullYear() - 1980 & 127) << 9 | (d.getMonth() + 1 & 15) << 5 | d.getDate() & 31;
  return { time, date };
}
function makeZip(entries, tsMs = Date.now()) {
  const clean = entries.filter((e) => e.path && e.data).map((e) => {
    const segs = e.path.replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..");
    return { path: segs.join("/"), data: e.data };
  }).filter((e) => e.path).slice(0, 500);
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime(tsMs);
  const FLAGS_UTF8 = 2048;
  const pushBytes = (arr) => {
    if (Array.isArray(arr)) {
      for (let i = 0; i < arr.length; i += 32768) {
        for (let j = i; j < Math.min(i + 32768, arr.length); j++) chunks.push(arr[j]);
      }
    } else {
      for (let i = 0; i < arr.length; i += 32768) {
        for (let j = i; j < Math.min(i + 32768, arr.length); j++) chunks.push(arr[j]);
      }
    }
  };
  for (const e of clean) {
    const nameBytes = enc.encode(e.path);
    const crc = crc32(e.data);
    const size = e.data.length;
    chunks.push(
      ...u32(67324752),
      ...u16(20),
      ...u16(FLAGS_UTF8),
      ...u16(0),
      ...u16(time),
      ...u16(date),
      ...u32(crc),
      ...u32(size),
      ...u32(size),
      ...u16(nameBytes.length),
      ...u16(0),
      ...Array.from(nameBytes)
    );
    pushBytes(e.data);
    central.push(
      ...u32(33639248),
      ...u16(20),
      ...u16(20),
      ...u16(FLAGS_UTF8),
      ...u16(0),
      ...u16(time),
      ...u16(date),
      ...u32(crc),
      ...u32(size),
      ...u32(size),
      ...u16(nameBytes.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...Array.from(nameBytes)
    );
    offset += 30 + nameBytes.length + size;
  }
  const centralBytes = central.length;
  chunks.push(...central);
  const count2 = clean.length;
  chunks.push(
    ...u32(101010256),
    ...u16(0),
    ...u16(0),
    ...u16(count2),
    ...u16(count2),
    ...u32(centralBytes),
    ...u32(offset),
    ...u16(0)
    // comment length
  );
  return new Uint8Array(chunks);
}
var CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export {
  makeZip, crc32
};

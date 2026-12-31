import { activeRun } from "./project-runs.js";
import { inflateRawSync } from "node:zlib";
import { crc32 } from "./zip.js";
import { MAX_FILES_PER_PROJECT, MAX_FILE_CHARS, MAX_PROJECT_BYTES, normPath } from "../tools/workspace.js";
import { snapshot } from "../ai/studio.js";

const decoder = new TextDecoder("utf-8", { fatal: true });
const ignore =
  /(?:^|\/)(?:\.git|node_modules|\.venv|__pycache__|\.next|\.DS_Store|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|[^/]+\.(?:pem|pfx|key|p12))(?:\/|$)/i;
const binary = /\.(?:png|jpe?g|ico|gif|ttf|woff2?|mp[34]|mov|pdf|webp|wasm|zip|exe|sqlite|db)$/i;
export const MAX_UPLOAD = 8 * 1024 * 1024;

// Read into bounded memory only. Do not extract paths on the hosting account.
export function readSources(file) {
  const buf = Buffer.from(file.data);
  if (buf.length > MAX_UPLOAD) throw new Error("Upload exceeds 8 MiB");
  const files = new Map();
  let skipped = 0,
    total = 0;
  function add(path, size, read) {
    if (!path || /^[\\/]|^[a-z]:/i.test(path) || path.includes("\\") || path.split("/").includes(".."))
      throw new Error("Invalid relative path");
    if (ignore.test(path) || binary.test(path)) {
      skipped++;
      return;
    }
    if (path !== normPath(path) || files.has(path) || path === "__proto__")
      throw new Error("Invalid or duplicate file name");
    total += size;
    if (size > MAX_FILE_CHARS || total > MAX_PROJECT_BYTES || files.size >= MAX_FILES_PER_PROJECT)
      throw new Error("Project exceeds file or size limits");
    const bytes = read();
    if (bytes.length !== size || bytes.includes(0)) throw new Error("Only UTF-8 source files are supported");
    files.set(path, decoder.decode(bytes));
  }
  if (!/\.zip$/i.test(file.name)) add(file.name, buf.length, () => buf);
  else {
    const end = buf.lastIndexOf(Buffer.from([80, 75, 5, 6]));
    const u16 = (i) => buf.readUInt16LE(i),
      u32 = (i) => buf.readUInt32LE(i);
    if (end < 0 || end + 22 > buf.length || u16(end + 4) || u16(end + 6) || u16(end + 10) > 1500)
      throw new Error("Invalid or oversized ZIP directory");
    let i = u32(end + 16);
    for (let n = 0; n < u16(end + 10); n++) {
      if (i + 46 > end || u32(i) !== 0x02014b50 || u16(i + 8) & 1) throw new Error("Invalid or encrypted ZIP");
      const path = decoder.decode(buf.subarray(i + 46, i + 46 + u16(i + 28)));
      const method = u16(i + 10),
        crc = u32(i + 16),
        packed = u32(i + 20),
        size = u32(i + 24),
        local = u32(i + 42);
      const symlink = u32(i + 38) >>> 28 === 10;
      i += 46 + u16(i + 28) + u16(i + 30) + u16(i + 32);
      if (i > end || symlink) throw new Error("Invalid directory or symbolic link");
      if (path.endsWith("/")) continue;
      add(path, size, () => {
        if (u32(local) !== 0x04034b50 || ![0, 8].includes(method)) throw new Error("Unsupported ZIP entry");
        const start = local + 30 + u16(local + 26) + u16(local + 28);
        if (start + packed > end) throw new Error("Truncated ZIP");
        const payload = buf.subarray(start, start + packed);
        const bytes = method ? inflateRawSync(payload, { maxOutputLength: size || 1 }) : payload;
        if (crc32(bytes) !== crc) throw new Error("ZIP checksum mismatch");
        return bytes;
      });
    }
  }
  if (!files.size) throw new Error("No usable source files");
  return { files, skipped };
}

export async function importSources(ctx, file) {
  const thread = ctx.studio;
  if (
    thread?.kind !== "coder" ||
    thread.plan_only ||
    thread.owner_id !== ctx.user.id ||
    ctx.chat.id !== ctx.user.id
  )
    throw new Error("Unavailable");
  if (await activeRun(ctx.env, thread)) throw new Error("Pause /run first.");
  const { files, skipped } = readSources(file);
  const db = ctx.env.DB;
  const rows = (
    await db.prepare("SELECT path,size FROM ws_files WHERE project_id=?").bind(thread.project_id).all()
  ).results;
  if (rows.some((r) => files.has(r.path))) throw new Error("File already exists. Import into a new project.");
  const bytes = [...files.values()].reduce((n, text) => n + Buffer.byteLength(text), 0);
  if (
    rows.length + files.size > MAX_FILES_PER_PROJECT ||
    rows.reduce((n, r) => n + r.size, bytes) > MAX_PROJECT_BYTES
  )
    throw new Error("Project too large");
  const saved = await snapshot(ctx, "Before import");
  if (!saved.snapshot_id) throw new Error("Unable to save snapshot");
  const ts = Math.floor(Date.now() / 1000);
  await db.batch([
    ...Array.from(files, ([path, text]) =>
      db
        .prepare("INSERT INTO ws_files(project_id,path,content,size,updated_at) VALUES(?,?,?,?,?)")
        .bind(thread.project_id, path, text, Buffer.byteLength(text), ts)
    ),
    db.prepare("UPDATE ws_projects SET updated_at=? WHERE id=?").bind(ts, thread.project_id)
  ]);
  return { count: files.size, skipped };
}

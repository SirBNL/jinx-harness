// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/data.js

import { now } from "../lib/util.js";

function scopedKey(chatId, dataset) {
  return `c${chatId}::${dataset}`;
}
function applyFilter(rows2, filters) {
  if (!filters?.length) return rows2;
  return rows2.filter(
    (r) => filters.every((f) => {
      const v = r?.[f.field];
      const val = f.value;
      switch (f.op) {
        case "eq":
          return v === val;
        case "ne":
          return v !== val;
        case "gt":
          return Number(v) > Number(val);
        case "gte":
          return Number(v) >= Number(val);
        case "lt":
          return Number(v) < Number(val);
        case "lte":
          return Number(v) <= Number(val);
        case "contains":
          return String(v ?? "").toLowerCase().includes(String(val).toLowerCase());
        case "in":
          return Array.isArray(val) && val.includes(v);
        case "not_null":
          return v != null;
        default:
          return true;
      }
    })
  );
}
var dataTools = [
  {
    meta: {
      name: "save_data",
      group: "data",
      emoji: "\u{1F5C4}",
      spec: {
        type: "function",
        function: {
          name: "save_data",
          description: 'Store structured rows into a named dataset (e.g. "ai_news", "prices"). Rows are JSON objects. Use during research/collection workflows so data can be queried and analyzed later with query_data, or exported via create_file.',
          parameters: {
            type: "object",
            properties: {
              dataset: { type: "string", description: "Dataset name (letters/digits/underscore)" },
              rows: { type: "array", description: "Array of row objects (or a single object)" }
            },
            required: ["dataset", "rows"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const name = String(args.dataset || "").trim().replace(/[^\w]/g, "_").slice(0, 60);
      if (!name) return { error: "dataset required" };
      const dataset = scopedKey(ctx.studio?.scope ?? ctx.chat.id, name);
      let rows2 = args.rows;
      if (rows2 && !Array.isArray(rows2)) rows2 = [rows2];
      if (!Array.isArray(rows2) || !rows2.length) return { error: "rows must be a non-empty array" };
      if (rows2.length > 200) rows2 = rows2.slice(0, 200);
      const stmts = rows2.map(
        (r) => ctx.env.DB.prepare("INSERT INTO data_rows (dataset, payload, ts) VALUES (?, ?, ?)").bind(dataset, JSON.stringify(r), now())
      );
      for (let i = 0; i < stmts.length; i += 50) {
        await ctx.env.DB.batch(stmts.slice(i, i + 50));
      }
      const total = await ctx.env.DB.prepare("SELECT COUNT(*) AS c FROM data_rows WHERE dataset = ?").bind(dataset).first();
      return { dataset: name, inserted: rows2.length, total_in_dataset: total?.c ?? rows2.length };
    }
  },
  {
    meta: {
      name: "query_data",
      group: "data",
      emoji: "\u{1F4CA}",
      spec: {
        type: "function",
        function: {
          name: "query_data",
          description: "Query a stored dataset: filter, sort, limit, or compute stats (count/sum/avg/min/max). Returns matching rows (newest first) or the statistic.",
          parameters: {
            type: "object",
            properties: {
              dataset: { type: "string" },
              filter: {
                type: "array",
                description: "List of conditions, AND-combined: [{field, op: eq|ne|gt|gte|lt|lte|contains|in|not_null, value}]",
                items: { type: "object" }
              },
              sort_by: { type: "string", description: "Field to sort by (default: insertion order, newest first)" },
              desc: { type: "boolean", description: "Sort descending (default true)" },
              limit: { type: "integer", description: "Max rows returned (default 20, max 100)" },
              stats: {
                type: "object",
                description: "Compute a statistic instead of returning rows: {op: count|sum|avg|min|max, field}"
              }
            },
            required: ["dataset"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const name = String(args.dataset || "").trim().replace(/[^\w]/g, "_");
      if (!name) return { error: "dataset required" };
      const dataset = scopedKey(ctx.studio?.scope ?? ctx.chat.id, name);
      const raw = await ctx.env.DB.prepare(
        "SELECT payload FROM data_rows WHERE dataset = ? ORDER BY ts DESC LIMIT 600"
      ).bind(dataset).all();
      let rows2 = (raw.results || []).map((r) => {
        try {
          return JSON.parse(r.payload);
        } catch {
          return { raw: r.payload };
        }
      });
      const filters = Array.isArray(args.filter) ? args.filter : [];
      rows2 = applyFilter(rows2, filters);
      if (args.stats && typeof args.stats === "object") {
        const op = String(args.stats.op || "count");
        const field = args.stats.field;
        if (op === "count") return { dataset: name, stat: "count", value: rows2.length };
        if (!field) return { error: "stats.field required for sum/avg/min/max" };
        const nums = rows2.map((r) => Number(r?.[field])).filter((n) => Number.isFinite(n));
        if (!nums.length) return { dataset: name, stat: op, value: null, note: "no numeric values" };
        const sum = nums.reduce((a, b) => a + b, 0);
        const value = op === "sum" ? sum : op === "avg" ? sum / nums.length : op === "min" ? Math.min(...nums) : op === "max" ? Math.max(...nums) : null;
        return { dataset: name, stat: op, field, value, count: nums.length };
      }
      if (args.sort_by) {
        const f = String(args.sort_by);
        const desc = args.desc !== false;
        rows2.sort((a, b) => {
          const av = a?.[f], bv = b?.[f];
          const c = av === bv ? 0 : av > bv ? 1 : -1;
          return desc ? -c : c;
        });
      }
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
      return { dataset: name, matched: rows2.length, rows: rows2.slice(0, limit) };
    }
  }
];

export {
  dataTools
};

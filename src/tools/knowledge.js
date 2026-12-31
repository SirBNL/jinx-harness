// Jinx Harness v2.6 — Second-Brain Document Archive Tools (kb_search, kb_read, kb_ingest, kb_list, kb_delete)
// Hybrid SQLite FTS5 + fuzzy trigram + bilingual concept vector retrieval with strict per-user/chat privacy isolation.

import {
  deleteDocument,
  ingestDocument,
  listDocuments,
  readDocumentSlice,
  searchKnowledge
} from "../lib/knowledge.js";

function ownerOf(ctx, requestedScope) {
  const chatId = ctx.studio?.scope ?? ctx.chat?.id ?? 0;
  const userId = ctx.user?.id ?? null;
  const scope = requestedScope === "user" && ctx.chat?.type !== "private" && userId ? "user" : "chat";
  return { chatId, userId, scope };
}

var knowledgeTools = [
  {
    meta: {
      name: "kb_search",
      group: "knowledge",
      emoji: "\u{1F4DA}",
      spec: {
        type: "function",
        function: {
          name: "kb_search",
          description:
            "Hybrid search across the user's permanently archived documents (PDFs, Word DOCX, Excel XLSX, PowerPoint PPTX, contracts, lecture notes, Markdown, CSV, code). " +
            "Combines SQLite FTS5 BM25 + Persian/English stemming + fuzzy typo matching + bilingual concept-vector similarity with automatic neighbor window expansion and exact page/section citations. " +
            "ALWAYS call kb_search when answering questions about uploaded files, contracts, books, or documents from earlier conversations — and cite the returned filename, page, and section.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Natural-language question or keywords (Persian or English — cross-lingual search works automatically)" },
              doc_id: { type: "string", description: "Optional: restrict search to a single document ID (e.g. kb_a1b2c3d4)" },
              filename: { type: "string", description: "Optional: restrict search by partial filename or title" },
              tag: { type: "string", description: "Optional: filter by document tag" },
              limit: { type: "integer", description: "Max passages to return (1-12, default 6)" },
              expand_neighbors: { type: "boolean", description: "Include surrounding context from adjacent chunks so answers are never cut off (default true)" }
            },
            required: ["query"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Private document archives are not accessible in guest chats. Ask the user to message me in private chat." };
      }
      const query = String(args.query || "").trim();
      if (!query) return { error: "query required" };
      const { chatId, userId } = ownerOf(ctx);
      return await searchKnowledge(ctx.env, {
        chatId,
        userId,
        query,
        docId: args.doc_id ? String(args.doc_id) : "",
        filename: args.filename ? String(args.filename) : "",
        tag: args.tag ? String(args.tag) : "",
        limit: args.limit,
        expandNeighbors: args.expand_neighbors !== false
      });
    }
  },
  {
    meta: {
      name: "kb_read",
      group: "knowledge",
      emoji: "\u{1F4D6}",
      spec: {
        type: "function",
        function: {
          name: "kb_read",
          description:
            "Read the Table of Contents / Outline (mode='outline'), specific pages (page / page_to), or sequential chunk ranges (chunk_from / chunk_to) of an archived document. " +
            "Use this to inspect a full section, summarize a specific chapter/page range, or verify verbatim clauses.",
          parameters: {
            type: "object",
            properties: {
              doc_id: { type: "string", description: "Document ID (from kb_list, kb_search, or auto-ingest card)" },
              filename: { type: "string", description: "Partial filename or title (alternative to doc_id)" },
              mode: { type: "string", enum: ["chunks", "outline"], description: "'outline' returns headings/pages map; 'chunks' reads verbatim text (default 'chunks')" },
              page: { type: "integer", description: "Start page/slide/sheet number (1-based)" },
              page_to: { type: "integer", description: "Optional end page number (max 9 pages per call)" },
              chunk_from: { type: "integer", description: "Start chunk index (0-based, when page is omitted)" },
              chunk_to: { type: "integer", description: "Optional end chunk index (max 10 chunks per call)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Private document archives are not accessible in guest chats." };
      }
      if (!args.doc_id && !args.filename) {
        return { error: "Pass doc_id or filename (use kb_list to see archived documents)." };
      }
      const { chatId, userId } = ownerOf(ctx);
      return await readDocumentSlice(ctx.env, {
        chatId,
        userId,
        docId: args.doc_id ? String(args.doc_id) : "",
        filename: args.filename ? String(args.filename) : "",
        mode: args.mode === "outline" ? "outline" : "chunks",
        page: args.page != null ? Number(args.page) : null,
        pageTo: args.page_to != null ? Number(args.page_to) : null,
        chunkFrom: args.chunk_from != null ? Number(args.chunk_from) : 0,
        chunkTo: args.chunk_to != null ? Number(args.chunk_to) : null
      });
    }
  },
  {
    meta: {
      name: "kb_ingest",
      group: "knowledge",
      emoji: "\u{1F4E5}",
      spec: {
        type: "function",
        function: {
          name: "kb_ingest",
          description:
            "Permanently index a session attachment (PDF/DOCX/XLSX/PPTX/text), a raw long note/article/report, or structured content into the user's Second-Brain SQLite archive so it stays searchable across future weeks. " +
            "Note: uploaded Telegram files are auto-indexed on arrival, so use kb_ingest to archive newly fetched web articles, reports, notes, or to re-tag an attachment.",
          parameters: {
            type: "object",
            properties: {
              from_attachment: { type: "string", description: "Name of a file attached/created in this session (ctx.files)" },
              filename: { type: "string", description: "Filename to store under when providing raw content (e.g. 'research-notes.md')" },
              title: { type: "string", description: "Human-readable document title" },
              content: { type: "string", description: "Raw text/Markdown/CSV/HTML content to index (when not using from_attachment)" },
              tags: {
                type: "array",
                items: { type: "string" },
                description: "Optional tags for filtering (e.g. ['contract', 'legal', '2026'])"
              },
              scope: { type: "string", enum: ["chat", "user"], description: "'chat' (default) or 'user' (follows the user across chats)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot write to private document archives." };
      }
      const { chatId, userId, scope } = ownerOf(ctx, args.scope);
      const fromAtt = args.from_attachment ? String(args.from_attachment).trim() : "";

      if (fromAtt) {
        let f = ctx.files?.get(fromAtt) || null;
        if (!f && ctx.files) {
          for (const [k, v] of ctx.files.entries()) {
            if (k.toLowerCase().includes(fromAtt.toLowerCase()) || fromAtt.toLowerCase().includes(k.toLowerCase())) {
              f = v;
              break;
            }
          }
        }
        if (!f) {
          return {
            error: `Session attachment "${fromAtt}" not found. Available: ${ctx.files?.size ? [...ctx.files.keys()].join(", ") : "none"}`
          };
        }
        return await ingestDocument(ctx.env, {
          chatId,
          userId,
          scope,
          filename: f.name,
          title: args.title ? String(args.title) : f.name.replace(/\.[^.]{1,8}$/, ""),
          mime: f.mime || "",
          data: f.data,
          tags: args.tags
        });
      }

      const content = String(args.content || "").trim();
      if (!content) {
        return { error: "Provide either from_attachment or content." };
      }
      const filename = String(args.filename || (args.title ? String(args.title).slice(0, 60) + ".md" : "note.md"));
      return await ingestDocument(ctx.env, {
        chatId,
        userId,
        scope,
        filename,
        title: args.title ? String(args.title) : filename.replace(/\.[^.]{1,8}$/, ""),
        text: content,
        tags: args.tags
      });
    }
  },
  {
    meta: {
      name: "kb_list",
      group: "knowledge",
      emoji: "\u{1F5C2}\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "kb_list",
          description: "List all documents stored in the user's Second-Brain archive (IDs, filenames, formats, page/chunk counts, tags, and executive previews).",
          parameters: {
            type: "object",
            properties: {
              tag: { type: "string", description: "Optional tag filter" },
              query: { type: "string", description: "Optional title/filename filter" },
              limit: { type: "integer", description: "Max documents to list (default 20)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Private document archives are not accessible in guest chats." };
      }
      const { chatId, userId } = ownerOf(ctx);
      const docs = await listDocuments(ctx.env, {
        chatId,
        userId,
        tag: args.tag ? String(args.tag) : "",
        query: args.query ? String(args.query) : "",
        limit: args.limit || 20
      });
      return {
        total: docs.length,
        documents: docs
      };
    }
  },
  {
    meta: {
      name: "kb_delete",
      group: "knowledge",
      emoji: "\u{1F5D1}\uFE0F",
      spec: {
        type: "function",
        function: {
          name: "kb_delete",
          description: "Permanently remove a document and all of its indexed search chunks from the user's Second-Brain archive.",
          parameters: {
            type: "object",
            properties: {
              doc_id: { type: "string", description: "Document ID to delete" },
              filename: { type: "string", description: "Partial filename/title (alternative to doc_id)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot modify private document archives." };
      }
      if (!args.doc_id && !args.filename) {
        return { error: "Provide doc_id or filename to delete." };
      }
      const { chatId, userId } = ownerOf(ctx);
      return await deleteDocument(ctx.env, {
        chatId,
        userId,
        docId: args.doc_id ? String(args.doc_id) : "",
        filename: args.filename ? String(args.filename) : ""
      });
    }
  }
];

export {
  knowledgeTools
};

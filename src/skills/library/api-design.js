// Jinx Harness v2.5.0 — Engineered Skill: Production API & Webhook Design

var apiDesign = {
  id: "api-design",
  title: "API & Webhook Design — طراحی API و وب‌هوک حرفه‌ای",
  description: "Production REST, RPC, and Webhook contract design: resource modeling, idempotency keys, cursor pagination, RFC 9457 error envelopes, auth/rate-limiting, HMAC webhook signing, and OpenAPI specs.",
  when: 'Designing REST/HTTP APIs, webhooks, SDK contracts, error schemas, pagination, versioning, or OpenAPI docs — "API طراحی کن", "اندپوینت", "وب‌هوک", "OpenAPI", "قرارداد API".',
  keywords: ["api", "rest", "http", "endpoint", "webhook", "openapi", "swagger", "graphql", "rpc", "backend", "اندپوینت", "وب‌هوک", "طراحی api", "بک‌اند"],
  body: `# API & Webhook Design — Production Contract Standard

An API is a long-term promise to callers. Optimize for **predictability, safe retries, explicit errors, and backward compatibility**.

## 1 — Resource & Semantics Discipline
- **Nouns for Resources, Verbs for Methods**: \`GET /v1/orders\`, \`POST /v1/orders\`, \`GET /v1/orders/{id}\`, \`PATCH /v1/orders/{id}\`, \`DELETE /v1/orders/{id}\`. Use sub-action verbs only for non-CRUD state transitions: \`POST /v1/orders/{id}/cancel\`.
- **Safe & Idempotent Methods**: \`GET\`/\`HEAD\` never mutate state. \`PUT\` and \`DELETE\` are idempotent. For \`POST\` mutations (payments, job creation, sends), accept an \`Idempotency-Key\` header stored with a 24h TTL so network retries never double-execute.
- **Accurate Status Codes**: \`200\` OK, \`201\` Created (with \`Location\` header), \`202\` Accepted (async job with status URL), \`204\` No Content, \`400\` Malformed syntax, \`401\` Unauthenticated, \`403\` Forbidden, \`404\` Not Found (also used to hide unauthorized resource existence), \`409\` Conflict / Idempotency mismatch, \`413\` Payload Too Large, \`422\` Validation failed, \`429\` Rate limited (with \`Retry-After\`), \`503\` Temporary overload.

## 2 — Consistent Request, Pagination & Error Envelopes
- **Cursor Pagination (Default for Growing Lists)**:
  \`GET /v1/events?limit=50&cursor=eyJpZCI6MTAwfQ\` → \`{ "data": [...], "page": { "next_cursor": "...", "has_more": true } }\`. Enforce strict \`limit\` bounds (default 20–50, max 100).
- **RFC 9457 Problem Details Error Shape** (identical across every endpoint):
  \`{ "error": { "code": "invalid_amount", "message": "Amount must be a positive integer in cents.", "field": "amount_cents", "request_id": "req_01J..." } }\`
  Never leak stack traces, SQL errors, or internal hostnames in client responses.
- **Explicit Field Formats**: ISO-8601 UTC timestamps (\`2026-12-11T09:00:00Z\`), integer minor currency units, explicit enums, stable prefixed IDs (\`ord_...\`).

## 3 — Outbound & Inbound Webhook Design
- **Authentication**: Sign raw request bytes with \`HMAC-SHA256\` + timestamp (\`X-Signature: t=...,v1=...\`) and verify with constant-time comparison + 5-minute replay window.
- **Delivery Hygiene**: Include a globally unique \`event_id\` for consumer deduplication, enforce strict payload size caps (e.g. 128 KB), respond \`200/202\` immediately and process heavy work asynchronously, retry with exponential backoff + jitter + dead-letter inspection.

## 4 — Security, Rate Limiting & Evolution
- **Auth & Scoping**: Bearer tokens / scoped API keys in \`Authorization\` header (never in query strings where logs record them). Enforce object-level ownership (BOLA defense) on every \`/{id}\` handler.
- **Rate Limits**: Expose \`RateLimit-Limit\`, \`RateLimit-Remaining\`, \`RateLimit-Reset\`, and \`Retry-After\` on \`429\`.
- **Non-Breaking Evolution**: Adding optional request fields or new response fields is safe. Renaming/removing fields or changing types requires a new version (\`/v2/\` or date-header) + \`Deprecation\` / \`Sunset\` headers.

## 5 — Deliverable Format
Ship: (1) Endpoint table (Method, Path, Auth, Idempotency, Statuses), (2) Concrete JSON request/response + error examples, (3) Auth/rate-limit/webhook security rules, and (4) OpenAPI 3.1 YAML snippet when the user needs machine-readable specs.`
};

export {
  apiDesign
};

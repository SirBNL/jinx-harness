#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Mock LLM for the SECURITY E2E test (based on mock-llm.cjs).
//
//  Scripted behavior for channel-posting requests:
//    user text "post <text> to chat <id>" + send_message tool available
//      → 1st call: tool_call send_message({chat_id, text})
//      → next call: final "SENT_OK" if the tool result carries "sent",
//                   final "DENIED" otherwise (authorization error)
//    everything else (memory extractor, skills, …) → neutral "[]"
//
//  Usage: node test/mock-llm-sec.cjs     Stdout: {"port":<port>}
// ═══════════════════════════════════════════════════════════════════════════
'use strict';
const http = require('node:http');

const captured = { requests: [] };

function lastOf(messages, role) {
  const list = (messages || []).filter((m) => m.role === role);
  return list.length ? list[list.length - 1] : null;
}
function anyToolResult(messages, needle) {
  return (messages || []).some((m) => {
    if (m.role !== 'tool' || typeof m.content !== 'string') return false;
    let c = m.content;
    for (let i = 0; i < 4 && /\\["\\/u]/.test(c); i++) c = c.replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n');
    return c.includes(needle);
  });
}
function calledTool(messages, name) {
  return (messages || []).some((m) => m.role === 'assistant' && Array.isArray(m.tool_calls) &&
    m.tool_calls.some((tc) => tc && tc.function && tc.function.name === name));
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = req.url || '';
    if (url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'sec-e2e-model' }] }));
      return;
    }
    if (!url.endsWith('/chat/completions')) { res.writeHead(404); res.end('{}'); return; }

    let j = {};
    try { j = JSON.parse(body); } catch { /* ignore */ }
    const toolNames = (j.tools || []).map((t) => t.function && t.function.name).filter(Boolean);
    const msgs = j.messages || [];
    const lastUser = lastOf(msgs, 'user');
    const lastUserText = String((lastUser && lastUser.content) || '');
    captured.requests.push({ hasTools: toolNames.length > 0, toolNames, nMessages: msgs.length, stream: !!j.stream, lastUser: lastUserText.slice(0, 200) });

    const reply = (message, finish) => {
      if (j.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const delta = message.tool_calls
          ? { role: 'assistant', tool_calls: message.tool_calls }
          : { role: 'assistant', content: message.content };
        res.write('data: ' + JSON.stringify({ id: 'chatcmpl-sec', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: null }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ id: 'chatcmpl-sec', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: finish }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'chatcmpl-sec', object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
      }
    };
    const toolCall = (id, name, args) => reply({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');

    // ── channel-posting script ──────────────────────────────────────
    // (match against ANY user message: after a failed delivery the engine
    //  injects a "[system] IMPORTANT: … FAILED" user notice, so the original
    //  request text may no longer be the LAST user message)
    const userTexts = msgs.filter((x) => x.role === 'user').map((x) => String(x.content || ''));
    let pm = null;
    for (let i = userTexts.length - 1; i >= 0; i--) {
      const m = userTexts[i].match(/post\s+(\S+)\s+to\s+chat\s+(-100\d{3,})/i);
      if (m) { pm = m; break; }
    }
    if (pm && toolNames.includes('send_message')) {
      if (!calledTool(msgs, 'send_message')) {
        toolCall('call_sec_1', 'send_message', { chat_id: Number(pm[2]), text: pm[1] });
        return;
      }
      const ok = anyToolResult(msgs, '"sent"') || anyToolResult(msgs, '"sent":true');
      reply({ role: 'assistant', content: ok ? 'SENT_OK' : 'DENIED' }, 'stop');
      return;
    }

    // ── neutral (memory extractor, skills, …) ────────────────────────────
    reply({ role: 'assistant', content: '[]' }, 'stop');
  });
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n');
});

process.stdin.on('data', (d) => {
  try {
    const cmd = JSON.parse(d.toString().trim());
    if (cmd.op === 'dump') process.stdout.write(JSON.stringify(captured) + '\n');
    else if (cmd.op === 'exit') { server.close(); process.exit(0); }
  } catch { /* ignore */ }
});

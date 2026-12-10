#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Mock Telegram Bot API for the SECURITY E2E test (based on mock-telegram.cjs).
//  Adds configurable membership roles:
//    getChatMember → {status} from a roles map (stdin-settable)
//    getChat       → chat info for known chats
//  stdin commands:
//    {"op":"queue","update":{...}}          queue an update
//    {"op":"roles","set":{"chat:user":..}}   set roles ("creator"|
//                                            "administrator"|"member"|object)
//    {"op":"dump"}                          captured traffic
//    {"op":"exit"}
// ═══════════════════════════════════════════════════════════════════════════
'use strict';
const http = require('node:http');

const BOT_ID = 7001;
const CHATS = {
  '-100222': { id: -100222, type: 'channel', title: 'jgujugjg', username: 'fifiufifi' },
};
const DEFAULT_ROLES = {
  // the bot in its channel: full admin
  '-100222:7001': { status: 'administrator', is_anonymous: false, can_post_messages: true, can_edit_messages: true, can_delete_messages: true, can_pin_messages: true, can_change_info: true, can_invite_users: true, can_promote_members: false, can_restrict_members: false, can_manage_video_calls: false },
  // people in the channel
  '-100222:70002': 'creator',   // the channel owner
  '-100222:70003': 'administrator', // a second channel admin (takeover probe)
  '-100222:70001': 'member',     // the bot admin: NOT a channel admin
};
let roles = { ...DEFAULT_ROLES };

let queue = [];
const traffic = { sendMessage: [], sendRichMessage: [], sendRichMessageDraft: [], editMessageText: [], other: [], getUpdates: 0, methods: {} };

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const m = /\/bot([^/]+)\/([A-Za-z]+)$/.exec(req.url || '');
    const method = m ? m[2] : 'unknown';
    traffic.methods[method] = (traffic.methods[method] || 0) + 1;
    let params = {};
    try { params = body ? JSON.parse(body) : {}; } catch { /* ignore */ }
    if (!Object.keys(params).length && req.url.includes('?')) {
      try { params = Object.fromEntries(new URL(req.url, 'http://x').searchParams); } catch { /* ignore */ }
    }
    const json = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

    if (method === 'getUpdates') {
      traffic.getUpdates++;
      if (queue.length) { const out = queue; queue = []; json({ ok: true, result: out }); }
      else json({ ok: true, result: [] });
      return;
    }
    if (method === 'getMe') {
      json({ ok: true, result: { id: BOT_ID, is_bot: true, first_name: 'Jinx Sec', username: 'jinx_sec_bot', can_join_groups: true } });
      return;
    }
    if (method === 'getChatMember') {
      const key = String(params.chat_id) + ':' + String(params.user_id);
      const r = roles[key];
      if (r === undefined) { json({ ok: true, result: { status: 'left' } }); return; }
      json({ ok: true, result: typeof r === 'string' ? { status: r } : { ...r } });
      return;
    }
    if (method === 'getChat') {
      const c = CHATS[String(params.chat_id)];
      if (c) { json({ ok: true, result: c }); return; }
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }));
      return;
    }
    if (method === 'sendMessage' || method === 'editMessageText' || method === 'sendRichMessage' || method === 'sendRichMessageDraft') {
      const rich = params.rich_message || null;
      const text = String(params.text || (rich && (rich.markdown || rich.full)) || '');
      const list = traffic[method] || [];
      list.push({ text, rich: rich ? JSON.stringify(rich) : null, chat_id: params.chat_id, parse_mode: params.parse_mode, reply_markup: params.reply_markup || null, at: Date.now() });
      json({ ok: true, result: { message_id: 2000 + list.length, chat: { id: params.chat_id || 70001 } } });
      return;
    }
    traffic.other.push(method);
    json({ ok: true, result: true });
  });
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n');
});

process.stdin.on('data', (d) => {
  try {
    const cmd = JSON.parse(d.toString().trim());
    if (cmd.op === 'queue') { queue.push(cmd.update); process.stdout.write(JSON.stringify({ queued: true }) + '\n'); }
    else if (cmd.op === 'roles') { Object.assign(roles, cmd.set || {}); process.stdout.write(JSON.stringify({ roles: true }) + '\n'); }
    else if (cmd.op === 'dump') process.stdout.write(JSON.stringify(traffic) + '\n');
    else if (cmd.op === 'exit') { server.close(); process.exit(0); }
  } catch { /* ignore */ }
});

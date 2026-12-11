// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/widget-templates.js

function fitState(obj) {
  if (stateBytes(JSON.stringify(obj)) <= 1024) return JSON.stringify(obj);
  const trim = (v, len) => typeof v === "string" && v.length > len ? v.slice(0, len) + "\u2026" : v;
  for (const len of [60, 40, 24]) {
    let o;
    if (Array.isArray(obj)) o = obj.map((v) => trim(v, len));
    else {
      o = {};
      for (const [k, v] of Object.entries(obj)) o[k] = trim(v, len);
    }
    const s = JSON.stringify(o);
    if (stateBytes(s) <= 1024) return s;
  }
  return JSON.stringify(obj).slice(0, 1024);
}
function shell(css, js) {
  return `<!DOCTYPE html><html><head><style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:var(--tg-theme-text-color,#222);background:var(--tg-theme-secondary-bg-color,transparent);padding:12px 14px;direction:ltr}
body.r{direction:rtl}
${css}
</style></head><body><script>
var W=window.TelegramWidget;
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function hasFa(s){return ${FA_RE}.test(s)}
${js}
</script></body></html>`;
}
function planState(title, steps, rev) {
  const list = steps.slice(0, 12).map((x) => ({
    title: String(x.title),
    status: Math.max(0, Math.min(3, x.status | 0))
  }));
  const head = String(title).slice(0, 80);
  for (let budget = 90; budget >= 24; budget -= 11) {
    const st2 = {
      t: head,
      s: list.map((x) => [x.title.slice(0, budget), x.status]),
      r: rev
    };
    const s = JSON.stringify(st2);
    if (stateBytes(s) <= 1024) return s;
  }
  const st = {
    t: head.slice(0, 40),
    s: list.map((x) => [x.title.slice(0, 24), x.status]),
    r: rev
  };
  return JSON.stringify(st).slice(0, 1024);
}
function planBody(title) {
  return '<div class="hd"><span class="ic">\u{1F4CB}</span><div id="t">' + esc(title) + '</div></div><div class="pb"><div id="bar"></div></div><div class="mt"><span id="pct"></span><span id="don">\u2713 \u062A\u0645\u0627\u0645 \u0634\u062F</span></div><div id="lst"></div>';
}
function buildPlan(data) {
  const title = String(data.title || data.t || "Plan").slice(0, 80);
  const rawSteps = Array.isArray(data.steps) ? data.steps : [];
  const STATUS = ["pending", "active", "done", "skipped"];
  const steps = rawSteps.slice(0, 12).map((s, i) => ({
    title: String(s?.title ?? s?.t ?? `Step ${i + 1}`).slice(0, 90),
    status: STATUS.includes(String(s?.status ?? "")) ? STATUS.indexOf(String(s.status)) : i === 0 ? 1 : 0
  }));
  return {
    html: shell(PLAN_CSS, "var I=" + JSON.stringify(planState(title, steps, 1)) + ";document.body.innerHTML=" + JSON.stringify(planBody(title)) + ";" + PLAN_JS),
    chat_data: planState(title, steps, 1),
    height: Math.min(560, Math.max(120, 96 + Math.max(steps.length, 1) * 34))
  };
}
function buildProgress(data) {
  const st = {
    l: String(data.label || data.title || "").slice(0, 90),
    v: Math.max(0, Math.min(100, Number(data.value ?? data.percent ?? 0) | 0)),
    s: String(data.sublabel || data.note || "").slice(0, 90),
    r: 1,
    ...data.done ? { d: 1 } : {}
  };
  const body = '<div id="l">' + esc(st.l) + '</div><div class="pb"><div id="b"></div></div><div class="mt"><span id="s">' + esc(st.s) + '</span><span id="n"></span></div><span id="dn">\u2713</span>';
  return {
    html: shell(PROG_CSS, "var I=" + JSON.stringify(fitState(st)) + ";document.body.innerHTML=" + JSON.stringify(body) + ";" + PROG_JS),
    chat_data: fitState(st),
    height: 150
  };
}
function buildStats(data) {
  const cards = (Array.isArray(data.cards) ? data.cards : []).slice(0, 6).map((c) => {
    const out = [
      String(c?.label ?? (Array.isArray(c) ? c[0] : "") ?? "").slice(0, 40),
      String(c?.value ?? (Array.isArray(c) ? c[1] : "") ?? "").slice(0, 24)
    ];
    const delta = c?.delta ?? (Array.isArray(c) ? c[2] : void 0);
    if (delta != null && delta !== "") out.push(String(delta).slice(0, 24));
    return out;
  });
  const st = { t: String(data.title || "").slice(0, 80), c: cards, r: 1 };
  const body = '<div id="t">' + esc(st.t) + '</div><div id="g"></div>';
  return {
    html: shell(STATS_CSS, "var I=" + JSON.stringify(fitState(st)) + ";document.body.innerHTML=" + JSON.stringify(body) + ";" + STATS_JS),
    chat_data: fitState(st),
    height: 110 + Math.ceil(Math.max(cards.length, 2) / 2) * 84
  };
}
function buildCountdown(data) {
  const end = Number(data.ends_at ?? data.end ?? data.e ?? 0);
  const st = {
    t: String(data.title || "").slice(0, 80),
    e: end > 1e12 ? end : end > 1e9 ? end * 1e3 : Date.now() + 36e5,
    d: String(data.done_message || "\u23F0").slice(0, 60),
    r: 1
  };
  const body = '<div id="t">' + esc(st.t) + '</div><div id="g"><div class="b"><div class="n" id="dd">0</div><div class="l">\u0631\u0648\u0632</div></div><div class="b"><div class="n" id="hh">00</div><div class="l">\u0633\u0627\u0639\u062A</div></div><div class="b"><div class="n" id="mm">00</div><div class="l">\u062F\u0642\u06CC\u0642\u0647</div></div><div class="b"><div class="n" id="ss">00</div><div class="l">\u062B\u0627\u0646\u06CC\u0647</div></div></div><div id="dn"></div>';
  return {
    html: shell(CD_CSS, "var I=" + JSON.stringify(fitState(st)) + ";document.body.innerHTML=" + JSON.stringify(body) + ";" + CD_JS),
    chat_data: fitState(st),
    height: 165
  };
}
function buildPoll(data) {
  const opts = (Array.isArray(data.options) ? data.options : []).slice(0, 8).map((o) => String(typeof o === "object" && o ? o.text ?? o.label ?? "" : o).slice(0, 60)).filter(Boolean);
  const st = {
    q: String(data.question || "").slice(0, 120),
    o: opts.map((t) => [t, 0]),
    r: 1
  };
  const body = '<div id="q">' + esc(st.q) + '</div><div id="os"></div><div id="tt"></div>';
  return {
    html: shell(POLL_CSS, "var I=" + JSON.stringify(fitState(st)) + ";document.body.innerHTML=" + JSON.stringify(body) + ";" + POLL_JS),
    public_data: fitState(st),
    allow_queries: true,
    is_shared: true,
    height: 140 + opts.length * 44
  };
}
function buildStatus(data) {
  const st = {
    t: String(data.title || "\u062F\u0631 \u062D\u0627\u0644 \u0627\u0646\u062C\u0627\u0645\u2026").slice(0, 80),
    m: String(data.message || data.current || "").slice(0, 160),
    p: data.percent != null ? Math.max(-1, Math.min(100, Number(data.percent) | 0)) : -1,
    s: Number(data.started_at) > 1e9 ? Number(data.started_at) : Date.now(),
    r: 1,
    ...data.done ? { d: 1, x: String(data.done_note || "").slice(0, 160) } : {}
  };
  const body = '<div class="hd"><span id="sp"></span><div id="t">' + esc(st.t) + '</div><span id="e"></span></div><div id="m">' + esc(st.m) + '</div><div class="pb"><div id="b" style="width:0"></div></div><div class="mt"><span id="n"></span></div>';
  return {
    html: shell(ST_CSS, "var I=" + JSON.stringify(fitState(st)) + ";document.body.innerHTML=" + JSON.stringify(body) + ";" + ST_JS),
    chat_data: fitState(st),
    height: 140
  };
}
function getWidgetTemplate(id) {
  const k = String(id || "").trim().toLowerCase();
  return WIDGET_TEMPLATES.find((t) => t.id === k) || null;
}
function templateCatalog() {
  return WIDGET_TEMPLATES.map((t) => `\u2022 ${t.id}(${t.dataHint}) \u2014 ${t.description}`).join("\n");
}
var esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
var FA_RE = "/[\\u0600-\\u06FF]/";
var stateBytes = (s) => new TextEncoder().encode(s).length;
var PLAN_JS = `
function S(){try{return JSON.parse((W&&(W.chatData||W.publicData))||'{}')||{t:'',s:[]}}catch(e){return{t:'',s:[]}}}
function R(){
  var d=S(),st=d.s||[],i,done=0,sk=0;
  for(i=0;i<st.length;i++){if(st[i][1]===2)done++;else if(st[i][1]===3)sk++}
  var P=window.__ps||[];
  var fa=hasFa(d.t||'')||hasFa(st.length?String(st[0][0]):'');
  var all=st.length>0&&done+sk===st.length;
  document.body.className=(fa?'r ':'')+(all?'all':'');
  document.getElementById('t').textContent=d.t||'';
  var tot=st.length,pc=tot?Math.round((done+sk)/tot*100):0;
  document.getElementById('bar').style.width=pc+'%';
  document.getElementById('pct').textContent=(done+sk)+'/'+tot+' \xB7 '+pc+'%';
  var h='';
  for(i=0;i<st.length;i++){var x=st[i],c=['p','a','d','k'][x[1]]||'p';
var fresh=x[1]===2&&P[i]!==2;
var m=x[1]===2?'\u2713':x[1]===3?'\u2715':x[1]===1?'<span class="sp"></span>':'\u25CB';
h+='<div class="st '+c+(fresh?' new':'')+'"><span class="m">'+m+'</span><span class="x">'+esc(x[0])+'</span></div>'}
  document.getElementById('lst').innerHTML=h;
  document.getElementById('don').style.display=all?'inline':'none';
  window.__ps=st.map(function(y){return y[1]});
}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
R();`;
var PLAN_CSS = `
.hd{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.ic{font-size:17px;line-height:1}
#t{font-weight:700;font-size:15px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb{height:8px;border-radius:6px;background:var(--tg-theme-hint-color,rgba(127,127,127,.25));overflow:hidden;margin:4px 0 10px;position:relative}
#bar{height:100%;border-radius:6px;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);transition:width .6s cubic-bezier(.22,1,.36,1);position:relative;overflow:hidden}
#bar:after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);transform:translateX(-100%);animation:shm 1.6s ease-in-out infinite}
@keyframes shm{60%{transform:translateX(100%)}100%{transform:translateX(100%)}}
.mt{display:flex;justify-content:space-between;font-size:12px;color:var(--tg-theme-hint-color,#888);margin-bottom:8px}
.st{display:flex;gap:9px;padding:7px 8px;font-size:13.5px;line-height:1.35;align-items:flex-start;border-radius:10px;transition:background .3s,opacity .3s}
.st .m{width:18px;flex:none;text-align:center;font-size:13px}
.st.p{opacity:.62}
.st.a{font-weight:600;background:var(--tg-theme-voice-chat-invite-link-color,rgba(51,144,236,.10))}
.st.a .m{color:var(--tg-theme-link-color,#3390ec)}
.st.d .m{color:#2ea72e}.st.d .x{text-decoration:line-through;opacity:.55}
.st.k{opacity:.4}.st.k .m{color:var(--tg-theme-destructive-text-color,#e74c3c)}
.sp{display:inline-block;width:11px;height:11px;border:2px solid var(--tg-theme-link-color,#3390ec);border-top-color:transparent;border-radius:50%;animation:rt .8s linear infinite}
@keyframes rt{to{transform:rotate(360deg)}}
@keyframes pop{0%{transform:scale(.3);opacity:0}60%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}
.st.d.new .m{animation:pop .45s cubic-bezier(.34,1.56,.64,1)}
#don{display:none;font-weight:700;color:#2ea72e}
body.all #don{display:inline;animation:pop .5s cubic-bezier(.34,1.56,.64,1)}
body.all #bar{background:linear-gradient(90deg,#2ea72e,#31c48d)}`;
var PROG_JS = `
function S(){try{return JSON.parse((W&&(W.chatData||W.publicData))||'{}')||{}}catch(e){return{}}}
function R(){var d=S(),v=Math.max(0,Math.min(100,d.v|0));
 document.getElementById('b').style.width=v+'%';
 document.getElementById('n').textContent=v+'%';
 if(d.l)document.getElementById('l').textContent=d.l;
 if(d.s)document.getElementById('s').textContent=d.s;
 var fa=hasFa(String(d.l||'')+String(d.s||''));
 document.body.className=(fa?'r ':'')+(d.d?'all':'');
 document.getElementById('dn').style.display=d.d?'inline':'none';
}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
R();`;
var PROG_CSS = `
#l{font-weight:700;font-size:15px;margin-bottom:10px}
.pb{height:14px;border-radius:8px;background:var(--tg-theme-hint-color,rgba(127,127,127,.25));overflow:hidden;position:relative}
#b{height:100%;border-radius:8px;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);transition:width .7s cubic-bezier(.22,1,.36,1);position:relative;overflow:hidden}
#b:after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);transform:translateX(-100%);animation:shm 1.6s ease-in-out infinite}
@keyframes shm{60%{transform:translateX(100%)}100%{transform:translateX(100%)}}
.mt{display:flex;justify-content:space-between;margin-top:8px;font-size:13px;color:var(--tg-theme-hint-color,#888)}
#n{font-weight:700;font-size:16px;color:var(--tg-theme-text-color,#222)}
#dn{display:none;font-weight:700;color:#2ea72e}
@keyframes pop{0%{transform:scale(.3);opacity:0}60%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}
body.all #b{background:linear-gradient(90deg,#2ea72e,#31c48d)}
body.all #dn{display:inline;animation:pop .45s cubic-bezier(.34,1.56,.64,1)}`;
var STATS_JS = `
function S(){try{return JSON.parse((W&&(W.chatData||W.publicData))||'{}')||{t:'',c:[]}}catch(e){return{t:'',c:[]}}}
function R(){var d=S(),i,h='',fa=hasFa(d.t||'');
 for(i=0;i<(d.c||[]).length;i++){var c=d.c[i];
  h+='<div class="cd"><div class="v">'+esc(c[1])+'</div><div class="k">'+esc(c[0])+'</div>'+
  (c[2]?'<div class="d">'+esc(c[2])+'</div>':'')+'</div>'}
 document.getElementById('g').innerHTML=h;
 document.getElementById('t').textContent=d.t||'';
 document.body.className=fa?'r':'';
}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
R();`;
var STATS_CSS = `
#t{font-weight:700;font-size:15px;margin-bottom:10px}
#g{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.cd{background:var(--tg-theme-voice-chat-invite-link-color,rgba(127,127,127,.08));border-radius:12px;padding:10px 12px;position:relative;overflow:hidden;animation:in .4s cubic-bezier(.22,1,.36,1) backwards}
.cd:nth-child(2){animation-delay:.07s}.cd:nth-child(3){animation-delay:.14s}.cd:nth-child(4){animation-delay:.21s}.cd:nth-child(5){animation-delay:.28s}.cd:nth-child(6){animation-delay:.35s}
.cd:before{content:'';position:absolute;top:0;left:0;right:0;height:3px;border-radius:0 0 4px 4px;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);opacity:.85}
.v{font-weight:800;font-size:19px;color:var(--tg-theme-link-color,#3390ec)}
.k{font-size:12px;color:var(--tg-theme-hint-color,#888);margin-top:2px}
.d{font-size:11px;margin-top:4px;color:#2ea72e}
@keyframes in{0%{transform:translateY(6px) scale(.96);opacity:0}100%{transform:none;opacity:1}}`;
var CD_JS = `
function S(){try{return JSON.parse((W&&(W.chatData||W.publicData))||'{}')||{}}catch(e){return{}}}
var T;
function R(){clearInterval(T);var d=S();
 document.getElementById('t').textContent=d.t||'';
 document.body.className=hasFa(String(d.t||''))?'r':'';
 T=setInterval(function(){var e=(S().e||0)-Date.now();
  if(e<=0){document.getElementById('g').style.display='none';
   var dn=document.getElementById('dn');dn.style.display='block';dn.textContent=S().d||'\u23F0';clearInterval(T);return}
  var s=Math.floor(e/1e3),dd=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),x=s%60;
  document.getElementById('dd').textContent=dd;document.getElementById('hh').textContent=(''+h).padStart(2,'0');
  document.getElementById('mm').textContent=(''+m).padStart(2,'0');document.getElementById('ss').textContent=(''+x).padStart(2,'0')},1000)}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
R();`;
var CD_CSS = `
#t{font-weight:700;font-size:15px;text-align:center;margin-bottom:12px}
#g{display:flex;justify-content:center;gap:8px}
.b{background:var(--tg-theme-voice-chat-invite-link-color,rgba(127,127,127,.08));border-radius:12px;padding:8px 10px;min-width:52px;text-align:center;position:relative;overflow:hidden}
.b:before{content:'';position:absolute;top:0;left:0;right:0;height:2px;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);opacity:.8}
.b .n{font-weight:800;font-size:20px;font-variant-numeric:tabular-nums;color:var(--tg-theme-link-color,#3390ec)}
.b:last-child .n{animation:pulse 1s ease-in-out infinite}
@keyframes pulse{50%{opacity:.45}}
.b .l{font-size:10.5px;color:var(--tg-theme-hint-color,#888);margin-top:1px}
@keyframes pop{0%{transform:scale(.3);opacity:0}60%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}
#dn{display:none;text-align:center;font-weight:800;font-size:18px;color:#2ea72e;animation:pop .5s cubic-bezier(.34,1.56,.64,1)}`;
var POLL_JS = `
function S(){try{return JSON.parse((W&&(W.publicData||W.chatData))||'{}')||{q:'',o:[]}}catch(e){return{q:'',o:[]}}}
function R(){var d=S(),i,tot=0,h='',fa=hasFa(d.q||'');
 for(i=0;i<(d.o||[]).length;i++)tot+=(+d.o[i][1])||0;
 document.getElementById('q').textContent=d.q||'';
 for(i=0;i<(d.o||[]).length;i++){var o=d.o[i],v=(+o[1])||0,pc=tot?Math.round(v/tot*100):0;
  h+='<div class="o'+(d.my===i?' me':'')+'" data-i="'+i+'"><span class="ob" style="width:'+pc+'%"></span>'+
  '<span class="ot">'+esc(o[0])+'</span><span class="ov">'+v+' \xB7 '+pc+'%</span></div>'}
 document.getElementById('os').innerHTML=h;
 document.getElementById('tt').textContent=tot;
 document.body.className=fa?'r':'';
 var cs=document.getElementById('os').children;
 for(i=0;i<cs.length;i++)cs[i].onclick=function(){var ix=+this.getAttribute('data-i');
  if(W&&W.request){if(W.HapticFeedback&&W.HapticFeedback.impactOccurred)W.HapticFeedback.impactOccurred('light');
   var p=W.request('vote:'+ix);if(p&&p.then)p.then(function(){},function(){});}}
}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
if(W&&W.watchPublicData){W.watchPublicData()}
R();`;
var POLL_CSS = `
#q{font-weight:700;font-size:15px;margin-bottom:10px}
.o{position:relative;display:flex;justify-content:space-between;align-items:center;padding:9px 12px;border-radius:10px;margin-bottom:6px;overflow:hidden;cursor:pointer;background:var(--tg-theme-voice-chat-invite-link-color,rgba(127,127,127,.08));transition:transform .15s ease}
.o:active{transform:scale(.98)}
.ob{position:absolute;top:0;bottom:0;left:0;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);opacity:.16;transition:width .6s cubic-bezier(.22,1,.36,1);border-radius:0 8px 8px 0}
.o.me .ob{opacity:.3}
.o.me{outline:2px solid var(--tg-theme-link-color,#3390ec);outline-offset:-2px}
.ot{position:relative;font-size:13.5px;font-weight:600}
.ov{position:relative;font-size:12px;color:var(--tg-theme-hint-color,#888);font-variant-numeric:tabular-nums}
#tt{font-size:11.5px;color:var(--tg-theme-hint-color,#888);margin-top:2px}`;
var ST_JS = `
function S(){try{return JSON.parse((W&&(W.chatData||W.publicData))||'{}')||{}}catch(e){return{}}}
var T;
function R(){clearInterval(T);var d=S();
 document.getElementById('t').textContent=d.t||'';
 document.getElementById('m').textContent=d.d?(d.x||d.m||''):(d.m||'');
 var fa=hasFa(String(d.t||'')+String(d.m||''));
 document.body.className=(fa?'r ':'')+(d.d?'done':'');
 document.getElementById('sp').style.display=d.d?'none':'inline-block';
 if(d.d){document.getElementById('b').style.width='100%';return}
 T=setInterval(function(){var s=S(),e=Math.max(0,Date.now()-(s.s||Date.now()));
  document.getElementById('e').textContent=Math.floor(e/6e4)+':'+(''+Math.floor(e%6e4/1e3)).padStart(2,'0');
  var p=+s.p;if(p>=0&&p<=100){document.getElementById('b').style.width=p+'%';
  document.getElementById('n').textContent=Math.round(p)+'%'}},1000)}
if(W){W.onEvent('chatDataChanged',R);W.onEvent('publicDataChanged',R)}
R();`;
var ST_CSS = `
.hd{display:flex;align-items:center;gap:9px;margin-bottom:8px}
#sp{display:inline-block;width:12px;height:12px;border:2.5px solid var(--tg-theme-link-color,#3390ec);border-top-color:transparent;border-radius:50%;animation:rt .7s linear infinite;flex:none}
@keyframes rt{to{transform:rotate(360deg)}}
#t{font-weight:700;font-size:14.5px;flex:1}
#e{font-size:12px;color:var(--tg-theme-hint-color,#888);font-variant-numeric:tabular-nums}
#m{font-size:13.5px;line-height:1.45;margin-bottom:9px;min-height:19px}
.pb{height:7px;border-radius:5px;background:var(--tg-theme-hint-color,rgba(127,127,127,.25));overflow:hidden}
#b{height:100%;border-radius:5px;background:linear-gradient(90deg,var(--tg-theme-link-color,#3390ec),#31c48d);transition:width .5s ease}
.mt{display:flex;justify-content:flex-end;margin-top:5px;font-size:11.5px;color:var(--tg-theme-hint-color,#888)}
#n{font-variant-numeric:tabular-nums}
@keyframes pop{0%{transform:scale(.3);opacity:0}60%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}
body.done #b{background:linear-gradient(90deg,#2ea72e,#31c48d)}
body.done #t{animation:pop .45s cubic-bezier(.34,1.56,.64,1)}`;
var WIDGET_TEMPLATES = [
  {
    id: "plan",
    title: "Plan tracker \u2014 \u0628\u0631\u0646\u0627\u0645\u0647\u0654 \u0632\u0646\u062F\u0647",
    description: "Live task checklist with an animated progress bar: steps tick \u2713 as work completes, a spinner marks the active step, and it celebrates when everything is done. This is the widget plan({steps,widget:true}) sends.",
    dataHint: '{title:"\u2026", steps:[{title:"\u2026", status:"pending|active|done|skipped"}]}',
    build: buildPlan
  },
  {
    id: "progress",
    title: "Progress bar",
    description: "One big animated progress bar with label, sublabel and %. For single-track progress (generation, processing, downloads).",
    dataHint: '{label:"\u2026", value:0-100, sublabel:"\u2026", done?:true}',
    build: buildProgress
  },
  {
    id: "stats",
    title: "Stats dashboard",
    description: "Grid of 2-6 metric cards (label + value + optional delta). For KPI snapshots, comparisons, report summaries.",
    dataHint: '{title:"\u2026", cards:[{label:"\u2026", value:"\u2026", delta?:"\u2191 12%"}]}',
    build: buildStats
  },
  {
    id: "countdown",
    title: "Countdown timer",
    description: "Live ticking countdown (days/hours/min/sec) to a target time; shows a done-message at zero. Runs on the client clock \u2014 no server needed.",
    dataHint: '{title:"\u2026", ends_at: unix-seconds-or-ms, done_message?:"\u2026"}',
    build: buildCountdown
  },
  {
    id: "poll",
    title: "Live poll",
    description: 'Shared poll with working vote buttons and live result bars (every copy/forward follows one state). Votes arrive as [widget] "vote:N" events \u2014 answer_widget, then edit_widget_data(widget_id, new counts).',
    dataHint: '{question:"\u2026", options:["A","B","\u2026"]}',
    build: buildPoll
  },
  {
    id: "status",
    title: "Work status card",
    description: "\u201CAgent at work\u201D card: pulsing spinner, current step line, elapsed-time ticker, optional %. Turns green when done. Great companion for long background jobs.",
    dataHint: '{title:"\u2026", message:"current step\u2026", percent?:0-100, done?:true, done_note?:"\u2026"}',
    build: buildStatus
  }
];

export {
  getWidgetTemplate,
  planState,
  templateCatalog
};

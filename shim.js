// v40 (2026-11-07): GENERAL lane - non-personal world-knowledge questions answered directly by OpenAI (GENERAL_MODEL,
//   default gpt-6.1-terra) instead of the bot webhook; conservative local classifier; personal/actions/fresh/followups -> bot;
//   provider error/timeout -> bot once; GENERAL_OFF=1 disables. Output rendered by genLens -> shared paginate pipeline.
// v39 Glasses relay: OpenAI-compatible /v1 endpoint (Even AI) -> webhook -> /reply. No deps.
// v39 (2026-11-06): instant 'no steps yet' after midnight before Oura syncs; calendar stale window 14h (7pm->9am);
//   cached trips (POST /cache {trips}) + read-only trip fast path with 'trips' paging.
// v38 (2026-11-05): stretch stale-usable windows for 4h weekday cache refreshes (weather 5h; steps/emails/
//   upcoming workouts 6h with age tag; sleep 16h); healthUpdated + stepsDay midnight guard.
// v37 (2026-11-05): strip conversational filler for local fast paths; general topic-tagged list paging
//   ("more" / "rest of <topic>"); workout shows all lifts (cache cap 16); lens no longer silent-truncates.
// v36 (2026-11-05): time lookups (how long until / what's at / where's my next); health-only cache merge.
// v35 (2026-11-05): 7-day sparklines on steps/sleep (stepsWeek/sleepWeek); day-progress bar on time.
// v34 (2026-11-05): router runs in parallel with the webhook; router skips >16 words; ROUTER_MODEL default gpt-4o-mini.
// v33 (2026-11-05): parseAction before quick (reminders not hijacked); malformed /v1 body -> 400 not crash; FEED/ADMIN required, legacy reply scope off.
// v32 (2026-11-05): drop IRIS/OpenClaw leftovers; Even AI only (EvenCore UA); no ambient/IRIS filter; models router+main.
// v31 (2026-11-05): no "come on" prompt; late answer shown on next utterance (any); FAIL after 60s.
// v30 (2026-11-04): evening "morning" questions answer from tomorrow's cached events; router timeout 1500ms + gpt-4.1-nano.
// v29 (2026-11-04): split tokens (CHAT /v1, REPLY /reply, FEED /cache, ADMIN /log /transcripts /status), fail-closed startup,
// webhook payloads tagged source even, stricter wake words, 7-day retention + daily log rotation, local "more" paging,
// stale-cache answers with age tag, conversation state, single mate routing path, GET /status.
'use strict';
const http = require('http'), fs = require('fs'), crypto = require('crypto'), path = require('path');
const PORT = +process.env.SHIM_PORT || 18900, HOST = process.env.SHIM_HOST || '127.0.0.1';
const REPLY_DIR = process.env.REPLY_DIR || '/data/glasses', WAIT_MS = +process.env.WAIT_MS || 120000;
const STICKY_MS = +process.env.STICKY_MS || 180000, HIST_TURNS = 6;
const STATE_FILE = process.env.STATE_FILE || path.join(REPLY_DIR, 'state.json');
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const DEFAULT_BOT = process.env.DEFAULT_BOT || 'fascinus';
const NAMES = ['fascinus', 'brosephus', 'cicero'];
let SECRETS = null;
function secretList() {
  if (SECRETS) return SECRETS; const v = [process.env.REPLY_TOKEN, process.env.CHAT_TOKEN, process.env.OPENAI_API_KEY, process.env.FEED_TOKEN, process.env.ADMIN_TOKEN];
  try { for (const e of Object.values(JSON.parse(process.env.WEBHOOKS_JSON || '{}'))) if (e) { v.push(e.key); if (e.url) { v.push(e.url); try { const u = new URL(e.url); v.push(u.pathname + u.search); } catch {} } } } catch {}
  return SECRETS = v.filter(x => x && String(x).length > 6).map(String).sort((a, b) => b.length - a.length);
}
function redact(t) { t = String(t); for (const v of secretList()) t = t.split(v).join('[redacted]'); return t; }
const log = (...a) => console.log(new Date().toISOString(), ...a.map(x => typeof x === 'string' ? redact(x) : x));

function partText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(p => typeof p === 'string' ? p : (p && (p.text ?? p.input_text)) || '').join('\n');
  return '';
}
function newestUser(body) {
  if (!body || typeof body !== 'object') return '';
  const pick = arr => { for (let i = arr.length - 1; i >= 0; i--) { const m = arr[i]; if (m && m.role === 'user') return partText(m.content); } return ''; };
  if (Array.isArray(body.messages)) return pick(body.messages);
  if (typeof body.input === 'string') return body.input;
  if (Array.isArray(body.input)) return pick(body.input);
  return '';
}
// Even AI sends plain user speech; keep a light extract (last non-empty line, strip leading [timestamps]).
function cleanText(t) {
  let s = String(t || '');
  const lines = s.split('\n').map(l => l.trim().replace(/^(\[[^\]]*\]\s*)+/, '').trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}
function lev(a, b, max = Infinity) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const ALIASES = { fastness:'fascinus', fastnes:'fascinus', fascinas:'fascinus', fascinous:'fascinus', fascinate:'fascinus', fascinates:'fascinus', fashinus:'fascinus', fassinus:'fascinus', facinus:'fascinus', fascinatus:'fascinus', fastinus:'fascinus', fasciness:'fascinus', fascism:'fascinus', fastest:'fascinus', fastkinos:'fascinus', fastkinus:'fascinus', fastinous:'fascinus', bros:'brosephus', brosephis:'brosephus', brofus:'brosephus', joseph:'brosephus', brojoseph:'brosephus', sisero:'cicero', cisero:'cicero', cicerone:'cicero', sicero:'cicero', ciccero:'cicero', kickero:'cicero', kikero:'cicero', kicero:'cicero', sisteroh:'cicero' };
function fuzzyName(w) {
  w = String(w).toLowerCase().replace(/[^a-z]/g, '');
  if (ALIASES[w]) return ALIASES[w];
  if (w.length < 4) return null;
  let best = null, bd = 99;
  for (const n of NAMES) { const x = lev(w, n, 2); if (x < bd) { bd = x; best = n; } }
  return bd <= (best.length >= 8 ? 2 : best.length >= 6 ? 2 : 1) ? best : null;
}
// Mate-routing state: { mate, mateAt, history: { bot: [{role,text}] } } (v29: old state.active/route() path removed)
let state = { mate: null, mateAt: 0, history: {} };
try { const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); state = { ...state, mate: j.mate || null, mateAt: j.mateAt || 0, history: j.history || {} }; } catch {}
function saveStateNow() { clearTimeout(saveTimer); saveTimer = null; try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(state)); fs.renameSync(STATE_FILE + '.tmp', STATE_FILE); } catch (e) { log('state save fail', e.message); } }
let saveTimer = null;
function saveState() { if (!saveTimer) { saveTimer = setTimeout(saveStateNow, 250); if (saveTimer.unref) saveTimer.unref(); } } // v29: debounced 250ms
function pushHist(bot, role, text) { const h = state.history[bot] = state.history[bot] || []; h.push({ role, text }); while (h.length > HIST_TURNS * 2) h.shift(); }
// System/context-only turns (not speech) get an empty reply.
function isSystemTurn(u) { return /^\W*System:/i.test(u) || /^\s*-\s*(User|Assistant|Prefer|Keep|Greet|Do not|Avoid)\b/i.test(u) || /new session (was )?started|greet the user|\/new or \/reset|first-day framing/i.test(u); }
function loadCfg() { try { return JSON.parse(process.env.WEBHOOKS_JSON || '{}'); } catch { return {}; } }
const REPLY_TOKEN = process.env.REPLY_TOKEN || '';
const waiters = new Map(); // id -> resolve

// HTTPS POST through HTTP CONNECT proxy (no deps).
const https = require('https'), AGENT = new https.Agent({ keepAlive: true, maxSockets: 8 }), HTTP_AGENT = new http.Agent({ keepAlive: true });
const isLoopUrl = u => /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
function postViaProxy(urlStr, headers, payload) {
  if (!PROXY) return new Promise((resolve, reject) => {
    const u = new URL(urlStr), mod = u.protocol === 'http:' ? http : https;
    const r = mod.request(u, { method: 'POST', headers, timeout: 15000, agent: u.protocol === 'http:' ? HTTP_AGENT : AGENT }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    r.on('timeout', () => r.destroy(new Error('webhook timeout'))); r.on('error', reject); r.end(payload);
  });
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr), p = new URL(PROXY);
    const done = (fn) => (v) => { clearTimeout(timer); fn(v); };
    const timer = setTimeout(() => reject(new Error('webhook timeout')), 15000);
    if (u.protocol === 'http:') {
      const r = http.request({ host: p.hostname, port: p.port, method: 'POST', path: urlStr, headers: { ...headers, host: u.host } }, res => { res.resume(); res.on('end', () => done(resolve)(res.statusCode)); });
      r.on('error', done(reject)); r.end(payload); return;
    }
    const tls = require('tls'), https = require('https');
    const c = http.request({ host: p.hostname, port: p.port, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}` });
    c.on('connect', (res, sock) => {
      if (res.statusCode !== 200) return done(reject)(new Error('proxy CONNECT ' + res.statusCode));
      const r = https.request({ host: u.hostname, path: u.pathname + u.search, method: 'POST', headers, createConnection: () => tls.connect({ socket: sock, servername: u.hostname }) },
        res2 => { res2.resume(); res2.on('end', () => done(resolve)(res2.statusCode)); });
      r.on('error', done(reject)); r.end(payload);
    });
    c.on('error', done(reject)); c.end();
  });
}

function plainReply(s) {
  s = String(s).trim();
  try { const j = JSON.parse(s); if (typeof j === 'string') return j.trim(); const t = j && (j.text ?? j.reply ?? j.message ?? j.content); if (typeof t === 'string') return t.trim(); } catch {}
  return s;
}
const hookLat = {}; // bot -> [ms] (webhook POST -> /reply), last 50
function noteLat(bot, ms) { const a = hookLat[bot] = hookLat[bot] || []; a.push(ms); while (a.length > 50) a.shift(); }
function p50(a) { if (!a || !a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) / 2)]; }
async function relay(name, text, extra) {
  const Name = name[0].toUpperCase() + name.slice(1);
  const e = loadCfg()[name] || {};
  if (!e.url || !e.key) return `${Name} relay not configured (no webhook url/key for "${name}" in WEBHOOKS_JSON).`;
  let wu; try { wu = new URL(e.url); } catch { return `${Name} relay misconfigured (bad webhook url).`; }
  if (wu.protocol !== 'https:' && !(wu.protocol === 'http:' && isLoopUrl(wu))) return `${Name} relay misconfigured (webhook must be https).`;
  const id = crypto.randomUUID(), t0 = Date.now();
  const history = (state.history[name] || []).slice(-HIST_TURNS * 2);
  const payload = JSON.stringify({ id, text, history, ...(extra || {}), source: 'even' });
  pushHist(name, 'user', text); saveState();
  const h = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) };
  h[(e.authHeader || 'Authorization').toLowerCase()] = `${e.authScheme ?? 'Bearer'} ${e.key}`.trim();
  if (e.extraKeyHeader !== '' ) h[(e.extraKeyHeader || 'X-Automation-Key').toLowerCase()] = e.key;
  try {
    const code = await postViaProxy(e.url, h, payload);
    log('webhook', name, id, 'status', code);
    if (code !== 200) return `${Name} relay error: webhook returned HTTP ${code}.`;
  } catch (err) { log('webhook error', name, err.message); return `${Name} relay error: ${err.message}.`; }
  const rep = await new Promise(res => { const t = setTimeout(() => { waiters.delete(id); res(null); }, WAIT_MS); waiters.set(id, s => { clearTimeout(t); waiters.delete(id); res(s); }); });
  if (rep != null) { noteLat(name, Date.now() - t0); pushHist(name, 'assistant', rep); saveState(); return rep; }
  return null; // timed out (caller shows WORKING)
}


// Even AI (EvenCore) is the only client; Conversate does not hit this relay.
const TRANSCRIPT_DIR = process.env.TRANSCRIPT_DIR || '/data/transcripts';
function wakeHit(t) {
  if (/^\W*hey,?\s+f\b/i.test(t)) return true;
  const w = String(t || '').replace(/[^\w\s']/g, ' ').split(/\s+/).filter(Boolean).slice(0, 4);
  for (let i = 0; i < w.length; i++) if (fuzzyName(w[i]) || (w[i + 1] && fuzzyName(w[i] + w[i + 1])) || (w[i + 2] && ALIASES[(w[i] + w[i + 1] + w[i + 2]).toLowerCase().replace(/[^a-z]/g, '')])) return true;
  return false;
}
function clientOf(req) {
  const ua = req.headers['user-agent'] || '';
  if (/EvenCore/i.test(ua)) return 'even';
  return 'other:' + ua.slice(0, 40);
}
function nyDate(d = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
const RETAIN_DAYS = +process.env.RETAIN_DAYS || 7;
function saveTranscript(client, text) {
  try { fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true }); fs.appendFileSync(path.join(TRANSCRIPT_DIR, nyDate() + '.jsonl'), JSON.stringify({ ts: new Date().toISOString(), client, text }) + '\n'); }
  catch (e) { log('transcript save fail', e.message); }
}

const PUB_WAIT_MS = +process.env.PUB_WAIT_MS || 24000;
const SAFE_SYM = '●○■□→↑↓▲▼█▒×°·▁▂▃▄▅▆▇─│┌┐└┘';
const WRAP = 36, MAX_LINES = 8, MAX_CHARS = 350, MORE = '→ say "more"';
function wrapLine(l) {
  const out = []; let cur = '';
  for (let w of l.split(/ +/)) {
    while (w.length > WRAP) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, WRAP)); w = w.slice(WRAP); }
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= WRAP) cur += ' ' + w; else { out.push(cur); cur = w; }
  }
  out.push(cur); return out;
}
function paginate(t) {
  let s = String(t == null ? '' : t).replace(/\r\n?/g, '\n');
  s = s.replace(/```[\s\S]*?```/g, m => m.replace(/```\w*\n?/g, '')).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/\*\*|__|`/g, '').replace(/^[ \t]*#+[ \t]*/gm, '').replace(/^[ \t]*[-*+][ \t]+/gm, '• ');
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\t/g, ' ');
  s = s.replace(/[•∙◦‣]/g, '●').replace(/●/g, '□').replace(/[✓✔☑]/g, '■').replace(/[✗✘❌]/g, '×').replace(/[░▓]/g, '▒');
  s = [...s].filter(c => c === '\n' || (c >= ' ' && c <= '~') || (c >= '\u00a0' && c <= '\u00ff') || SAFE_SYM.includes(c)).join('');
  let lines = s.split('\n').map(l => l.replace(/ +/g, ' ').replace(/ +$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift(); while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  lines = lines.map(l => l.replace(/^ +/, '')).filter((l, i, a) => l || (a[i - 1] && i < a.length - 1)).flatMap(wrapLine);
  const fit = ls => ls.length <= MAX_LINES && ls.join('\n').length <= MAX_CHARS;
  if (fit(lines)) return [lines.join('\n')];
  const pages = []; let rest = lines;
  while (rest.length) {
    if (fit(rest)) { pages.push(rest.join('\n')); break; }
    const keep = []; for (const l of rest) { if (!fit([...keep, l, MORE])) break; keep.push(l); }
    if (!keep.length) keep.push(rest[0]);
    pages.push([...keep, MORE].join('\n')); rest = rest.slice(keep.length);
  }
  return pages;
}
function sanitize(t) { return paginate(t)[0]; }
function hud(t) { return sanitize(t); }
// ---- v24 transcript log: append-only JSONL on the /data volume, written after the reply is sent ----
const LOG_FILE = process.env.LOG_FILE || path.join(REPLY_DIR, 'log.jsonl');
const LOG_RING = []; const LOG_MAX = 2000;
// v29: daily rotation (log.jsonl -> log-YYYY-MM-DD.jsonl), startup reads only the current file, 7-day retention sweep.
let logDay = null; try { logDay = nyDate(fs.statSync(LOG_FILE).mtime); } catch {}
function rotateLog() {
  const today = nyDate(); if (logDay && logDay !== today) { try { fs.renameSync(LOG_FILE, LOG_FILE.replace(/\.jsonl$/, '') + '-' + logDay + '.jsonl'); } catch {} }
  logDay = today;
}
rotateLog();
try { for (const l of fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-LOG_MAX - 1)) if (l) try { LOG_RING.push(JSON.parse(l)); } catch {} } catch {}
function sweep(now = Date.now()) {
  const cut = nyDate(new Date(now - RETAIN_DAYS * 864e5)); let n = 0;
  const base = path.basename(LOG_FILE).replace(/\.jsonl$/, '');
  const rm = (dir, re) => { let fsx = []; try { fsx = fs.readdirSync(dir); } catch {} for (const f of fsx) { const m = f.match(re); if (m && m[1] < cut) { try { fs.unlinkSync(path.join(dir, f)); n++; } catch {} } } };
  rm(TRANSCRIPT_DIR, /^(\d{4}-\d{2}-\d{2})\.jsonl$/);
  rm(path.dirname(LOG_FILE), new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$'));
  const ms = now - RETAIN_DAYS * 864e5; while (LOG_RING.length && Date.parse(LOG_RING[0].t) < ms) LOG_RING.shift();
  if (n) log('retention sweep removed', n, 'files');
  return n;
}
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{10,}|Bearer\s+\S+|[A-Za-z0-9_-]{32,})\b/g;
function scrub(t) { t = redact(t == null ? '' : t); return t.replace(SECRET_RE, '[redacted]').slice(0, 4000); }
function logEntry(q, reply, route, ms) {
  setImmediate(() => {
    const e = { t: new Date().toISOString(), q: scrub(q), a: scrub(reply), route: route || 'slow', ms: Math.round(ms) };
    LOG_RING.push(e); while (LOG_RING.length > LOG_MAX) LOG_RING.shift(); rotateLog();
    fs.mkdir(path.dirname(LOG_FILE), { recursive: true }, () => fs.appendFile(LOG_FILE, JSON.stringify(e) + '\n', err => { if (err) log('log append fail', err.message); }));
  });
}
function logSince(iso) { const s = Date.parse(iso || 0) || 0; return LOG_RING.filter(e => Date.parse(e.t) > s); }
// ---- Conversation layer: one question at a time, nudges, dedupe, single late answer ----
const WORKING = "F: Still working — I'll show it when you speak again";
const FAIL = 'F: That one failed — ask again', FAIL_MS = +process.env.FAIL_MS || 60000;
const LATE_MAX_MS = 180000, DEDUPE_MS = +process.env.DEDUPE_MS || 10000;
const NUDGE_RE = /^(?:(?:ugh+|argh+|uh+|um+|hmm+|hey|yo|so|come on|cmon|c'mon|hello+|still there|you there|are you there|and|well|anything|any update|update|waiting|hurry|hurry up|please|dude|f|fascinus|ok|okay|k)\s*)+$/;
const OK_ONLY = /^(?:(?:ok|okay|k)\s*)+$/;
function normQ(u) { return String(u || '').toLowerCase().replace(/[\u2019]/g, "'").replace(/[^a-z0-9:' ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
// v37: strip conversational filler for local matching / word gates only (never mutates raw webhook / reminder text).
const FILLER_1 = /^(?:okay|ok|k|great|cool|nice|awesome|perfect|sweet|gotcha|right|alright|well|so|now|and|also|plus|anyway|hey|hi|yo|um|uh|ah|oh|hmm|erm|like|listen|look)\s+/;
const FILLER_N = /^(?:got it|makes sense|all right|fair enough|sounds good|thank you|thanks|appreciate it|quick question|one more question|one more thing|by the way)\s+/;
const POLITE_ASK = /^(?:can you tell me|could you tell me|would you tell me|can you check|could you check|do you know|let me know|please)\s+/;
const POLITE_SHOW = /^(?:tell me|show me|give me)\s+/;
const TRAIL_FLUFF = /(?:\s+(?:please|thanks|thank you|right now|for me|so far(?: today)?))+$/;
function stripFiller(u) {
  let q = normQ(u); if (!q) return '';
  if (/^(?:hey |ok |okay |please |can you |could you )*remind me\b/.test(q) || /^log\b/.test(q)) return q;
  let prev; do { prev = q; q = q.replace(FILLER_1, '').replace(FILLER_N, ''); } while (q !== prev);
  q = q.replace(POLITE_ASK, '');
  if (!/^tell me (?:to|when to)\b/.test(q)) q = q.replace(POLITE_SHOW, '');
  q = q.replace(TRAIL_FLUFF, '').trim();
  if (/^(?:thanks|thank you|got it|gotcha|okay|ok|k|cool|great|perfect|awesome|sweet|alright|all right|sounds good|appreciate it)$/.test(q)) return '';
  return q;
}
const QUICK_MAX_WORDS = 15; // v37: applied to stripFiller core (was 12 on raw)
// Topic for "rest of / what else / other …" continuation. null if not a rest-of ask.
function restTopic(q) {
  q = String(q || '').trim(); if (!q) return null;
  const resty = /\b(?:rest|other|others|remaining)\b/.test(q) || /\b(?:what|anything) else\b/.test(q) || /\b(?:more|other)\s+(?:news|headlines|emails?|lifts?|meetings?|workouts?|trips?)\b/.test(q);
  if (!resty) return null;
  if (/\b(?:workout|lifts?|exercises?|training)\b/.test(q)) return 'workout';
  if (/\b(?:emails?|inbox|mail)\b/.test(q)) return 'emails';
  if (/\b(?:news|headlines)\b/.test(q)) return 'news';
  if (/\b(?:trips?|travel)\b/.test(q)) return 'trips';
  if (/\b(?:meetings?|schedule|calendar|agenda|today|day|events?)\b/.test(q)) return 'calendar';
  if (/^(?:what else|anything else|and the rest|the rest|show the rest|rest of (?:it|them|that))$/.test(q)) return (cs().moreTopic || null);
  return null;
}
let quickMeta = null; // { topic, skipPages } set by list answers for finalize
function markList(topic, skipFirst, extra) { quickMeta = { topic, skipPages: skipFirst ? 1 : 0, extra: extra || null }; }
function allDone(topic, n) {
  const unit = topic === 'workout' ? 'lifts' : topic === 'emails' ? 'emails' : topic === 'news' ? 'headlines' : topic === 'calendar' ? 'events' : topic === 'trips' ? 'trips' : 'items';
  return 'F: THAT\'S ALL\nAll ' + n + ' ' + unit + ' were on page 1';
}
function nudgeKind(u) { const n = normQ(u); if (!n) return /\?/.test(u) ? 'nudge' : null; if (!NUDGE_RE.test(n)) return null; return OK_ONLY.test(n) ? 'ok' : 'nudge'; }
// Conversation state (Even AI only)
const CS = new Map(), SUPPRESS_MS = +process.env.SUPPRESS_MS || 15000;
function cs() { let c = CS.get('even'); if (!c) CS.set('even', c = { lateTag: null, pending: null, lateAns: null, lastShown: null, pages: [], moreTopic: null, moreAt: 0 }); return c; }
const recentQ = new Map();
const hashOf = t => crypto.createHash('sha256').update(normQ(t)).digest('hex');
function lateFresh(c) { return c.lateAns && !c.lateAns.shown && Date.now() - c.lateAns.at < LATE_MAX_MS; }
function takeLate(c) { if (lateFresh(c)) { c.lateAns.shown = true; return c.lateAns.text; } return null; }
// opts: { client, slow, extra, topic, skipPages } — topic tags list pages for "rest of <topic>"
function finalize(t, opts) {
  opts = opts || {}; const c = cs();
  const pages = paginate(t == null ? '' : t); const skip = Math.max(0, +opts.skipPages || 0);
  if (!pages.length) { c.pages = []; c.moreTopic = null; return ''; }
  if (pages.length <= skip) { c.pages = []; c.moreTopic = null; return pages[0]; }
  let first = pages[skip];
  if (!first || first === WORKING || first === FAIL) return first;
  const h = hashOf(first), now = Date.now();
  if (opts.slow && c.lastShown && c.lastShown.h === h && now - c.lastShown.at < SUPPRESS_MS) { log('suppress identical late reply'); return ''; }
  c.lastShown = { h, at: now };
  let rest = pages.slice(skip + 1);
  if (opts.extra) { const ex = paginate(opts.extra).filter(Boolean); if (ex.length) { if (!first.endsWith(MORE)) first += '\n' + MORE; rest = [...rest, ...ex]; } }
  c.pages = rest;
  if (rest.length && opts.topic) { c.moreTopic = opts.topic; c.moreAt = now; }
  else if (!rest.length) c.moreTopic = null;
  else if (opts.topic) { c.moreTopic = opts.topic; c.moreAt = now; }
  else c.moreTopic = null;
  return first;
}
// Bare continuation. "no more" / "nothing more" negatives; "no, more" (comma in raw) still counts.
const MORE_RE = /^(?:(?:ok|okay|and|nah|no|yeah|yes|yep|sure|alright|right|please)\s+)?(?:more|say more|next(?: page)?|continue|keep going|go on|show more|what else|the rest|and the rest|show the rest|rest of (?:it|them|that))(?:\s+please)?$/;
function isMore(u) {
  const raw = String(u || ''), n = normQ(u);
  if (/\bnothing more\b/.test(n) || /\bno more (?:questions|thanks|for now)\b/.test(n)) return false;
  if (/\bno more\b/i.test(raw) && !/\bno,\s*more\b/i.test(raw)) return false;
  return MORE_RE.test(n);
}
function takeMorePage() { const c = cs(); if (!c.pages.length) return null; const p = Promise.resolve(c.pages.shift()); p.ctx = { route: 'more' }; if (!c.pages.length) c.moreTopic = null; return p; }
const within = (p, ms) => new Promise(r => { const t = setTimeout(() => r(undefined), ms); p.then(v => { clearTimeout(t); r(v); }, () => { clearTimeout(t); r(undefined); }); });
function ask(name, u, ms, opts) {
  opts = opts || {}; const now = Date.now(), k2 = 'even|' + name + '|' + normQ(u);
  if (isMore(u)) { const p = takeMorePage(); if (p) return p; }
  const rt0 = restTopic(stripFiller(u) || normQ(u));
  if (rt0) { const c = cs(); if (c.pages.length && c.moreTopic === rt0) { const p = takeMorePage(); if (p) return p; } }
  for (const [k, v] of recentQ) if (now - v.at > DEDUPE_MS) recentQ.delete(k);
  const d = recentQ.get(k2);
  if (d) { log('dedupe len=' + u.length); return d.p; } // shares ctx
  const c = {}; const p = askInner(name, u, ms, c, opts).catch(e => { log('ask error', e.message); return 'F: Error. Try again.'; }); p.ctx = c; recentQ.set(k2, { at: now, p }); return p;
}
// v22: questions addressed to a teammate bot bypass fast path/router/actions -> webhook only.
const MATE_RE = /^(?:(?:ask|tell)\s+)?(bro max|brosephus|brocephus|rocephus|bro|cicero|sisero|kickero)\b/;
function isTeammate(u) { const m = normQ(u).replace(/'/g, '').match(MATE_RE); if (!m) return null; return /^(cicero|sisero|kickero)$/.test(m[1]) ? 'cicero' : 'bro'; }
function mateExtra(mate) {
  if (mate === 'cicero') return { bot: 'cicero' };
  const c = cache || {}, ctx = {};
  if (c.workout && c.workout.date === nyDate()) ctx.workout = c.workout;
  if (Array.isArray(c.workouts) && c.workouts.length) ctx.workouts = c.workouts;
  if (c.steps != null) ctx.steps = c.steps;
  if (c.sleep != null) ctx.sleep = c.sleep;
  return { bot: 'brosephus', context: ctx };
}
// v23: relay routes teammate lines to that bot's own webhook; sticky until STICKY_MS idle or release.
// v25: fuzzy bot names anywhere in a line (speech-to-text variants seen in the log: Kickero, fastness, fastkinos).
const BOT_VARIANTS = {
  bro: ['bro', 'bros', 'brah', 'broh', 'brosephus', 'brocephus', 'rocephus', 'broseph', 'brojoseph', 'josephus', 'brofus', 'brosephis', 'bromax'],
  cicero: ['cicero', 'sisero', 'sicero', 'cisero', 'kikero', 'kickero', 'kicero', 'ciccero', 'cicerone', 'sisteroh', 'sisterro', 'sissero'],
  fascinus: ['fascinus', 'fascinas', 'fashinus', 'fascinate', 'fascistus', 'fastinus', 'passinus', 'fastness', 'fastnes', 'fastkinos', 'fastkinus', 'facinus', 'fassinus', 'fascinous', 'fasciness', 'fastinous', 'fascinates'] };
const BRO_LOOSE = ['brother']; // only counted while sticky
function lev2(a, b) { return lev(a, b); }
function botWord(w, loose) {
  if (!w) return null;
  for (const [b, vs] of Object.entries(BOT_VARIANTS)) if (vs.includes(w)) return b;
  if (loose && BRO_LOOSE.includes(w)) return 'bro';
  if (w.length < 5) return null;
  const tol = w.length >= 8 ? 2 : 1;
  let best = null, bd = 99;
  for (const [b, vs] of Object.entries(BOT_VARIANTS)) for (const v of vs) if (v.length >= 5) { const d = lev2(w, v); if (d < bd) { bd = d; best = b; } }
  return bd <= tol ? best : null;
}
// Last bot named anywhere in the line (single words + joined 2/3-word runs like "fast in us", "sister oh").
function botsIn(u, loose) {
  const w = normQ(u).replace(/'/g, '').split(' ').filter(Boolean); let last = null;
  for (let i = 0; i < w.length; i++) {
    const hit = botWord(w[i], loose) || botWord(w[i] + (w[i + 1] || ''), loose) || (w[i + 2] && botWord(w[i] + w[i + 1] + w[i + 2], loose));
    if (hit) last = { bot: hit, at: i };
  }
  return last;
}
const REL_FILLER = '(?:(?:ok|okay|hey|alright|um|uh|so|yeah|yes|cool|great|thanks|thank you|please|now|go|take me|pass me|hand me|switch|me|over)\\s+)*';
const BACK_RE = new RegExp("^" + REL_FILLER + '(?:(?:go\\s+)?back to (?:you|f|eff|main|the main one|fascinus)|exit|done|stop|that s all|thats all|that is all|im done|we re done|were done|(?:bye|goodbye|thanks|thank you)\\s+(?:bro|cicero|f|eff|fascinus))(?:\\s+(?:please|thanks|now))*$');
function normBots(n) { return n.split(' ').map(x => botWord(x, true) || x).join(' ').replace(/\b(fascinus)(?: fascinus)+/g, '$1'); }
function isRelease(u) {
  let n = normQ(u).replace(/'/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/\bfast in us\b|\bfasc in us\b|\bfascist us\b/g, 'fascinus').replace(/\bsister oh\b/g, 'cicero');
  n = normBots(n);
  return BACK_RE.test(n) || /^(?:(?:ok|okay|hey)\s+)?fascinus$/.test(n);
}
const MATE_BOT = { bro: 'brosephus', cicero: 'cicero' };
function mateTarget(mate) { const b = MATE_BOT[mate], e = loadCfg()[b]; return e && e.url ? b : DEFAULT_BOT; }
async function askInner(name, u, ms, ctx, opts) {
  ctx = ctx || {}; ctx.route = 'instant'; opts = opts || {};
  const now = Date.now(), n0 = normQ(u).replace(/'/g, '');
  if (state.mate && now - (state.mateAt || 0) > STICKY_MS) { log('mate sticky expired', state.mate); state.mate = null; }
  if (isRelease(u) && state.mate) { const was = state.mate; state.mate = null; saveState(); if (was) { log('mate released', was); ctx.route = 'instant'; return finalize('F: Back with you.', opts); } }
  let said = isTeammate(u);
  if (!said && state.mate) { const b = botsIn(u, true); if (b && b.bot === 'fascinus') { log('mate -> fascinus by name', state.mate); state.mate = null; saveState(); } else if (b) said = b.bot; }
  else if (!said) { const b = botsIn(normQ(u).split(' ').slice(0, 3).join(' '), false); if (b && b.bot !== 'fascinus') said = b.bot; }
  if (said) { if (state.mate !== said) log('mate sticky ->', said); state.mate = said; }
  if (state.mate) { state.mateAt = now; saveState(); }
  return askCore(name, u, ms, said || state.mate, ctx, opts);
}
async function askCore(name, u, ms, mate, ctx, opts) {
  opts = opts || {}; const C = cs(), fo = { client: 'even' }, fs2 = { client: 'even', slow: true };
  const kind = nudgeKind(u), slowTag = () => mate ? 'mate:' + MATE_BOT[mate] : 'slow';
  if (kind && (C.pending || lateFresh(C) || C.failed)) {
    const l = takeLate(C); ctx.route = C.lateTag || slowTag(); if (l) { log('nudge -> late answer'); return finalize(l, fs2); }
    if (!C.pending) { C.failed = null; log('nudge -> failed'); return FAIL; }
    const entry = C.pending; log('nudge -> waiting on', entry.id);
    const v = await within(entry.promise, Math.max(50, Math.min(ms, entry.at + FAIL_MS - Date.now())));
    if (v != null) { entry.delivered = true; return finalize(v, fs2); }
    if (Date.now() - entry.at >= FAIL_MS) { entry.superseded = true; if (C.pending === entry) C.pending = null; C.failed = null; log('nudge -> timed out', entry.id); return FAIL; }
    return WORKING;
  }
  if (kind === 'nudge') return 'F: Nothing pending. What do you need?';
  if (mate) { const t = mateTarget(mate); log('teammate -> webhook', mate, 'via', t); name = t; }
  let act = mate ? null : parseAction(u); // v33: explicit actions (remind/log) before the cache fast path
  if (!act && !isRemind(u)) {
    const q = !mate && quick(u);
    if (q) {
      ctx.route = 'fast'; log('fastpath len=' + u.length);
      const meta = quickMeta || {};
      return finalize(q, { ...fo, topic: meta.topic, skipPages: meta.skipPages || 0, ...(meta.extra ? { extra: meta.extra } : {}) });
    }
  }
  const ackAct = a => { ctx.route = 'instant'; log('action-ack', a.action.type); relay(name, ACK_PREFIX + u, { acked: true, action: a.action }).then(v => log('action handoff done', v == null ? 'no-reply' : 'replied(ignored)'), () => {}); return finalize(a.ack, fo); };
  if (act) return ackAct(act);
  // v40: general lane (no webhook in parallel -> no duplicate replies / side effects)
  const gt = !mate && GEN_ON() && genThreadLive(C) && isGenFollow(u);
  if (!mate && GEN_ON() && (gt || isGeneral(u))) {
    const g = await askGeneral(u, Math.min(GEN_MS, Math.max(500, ms - 300)), fetch, gt ? C.genThread.turns : []);
    if (g) { ctx.route = 'general'; noteGeneral(C, u, g); return finalize(g, { ...fo, topic: 'general' }); }
    log('general fallback -> bot');
  }
  C.genThread = null; // v40: non-general turn closes the general thread
  // v34: router runs in parallel with the webhook (no serial 1.5s tax)
  let useRouter = !mate && ROUTER_ON();
  if (useRouter && (stripFiller(u) || normQ(u) || '').split(' ').length > ROUTER_MAX_WORDS) { useRouter = false; log('router skip long'); }
  ctx.route = slowTag(); C.lateTag = ctx.route;
  if (C.pending) { C.pending.superseded = true; log('supersede', C.pending.id); }
  const lateNow = takeLate(C); C.failed = null; // v31: deliver a waiting late answer on the next real question
  const entry = { id: crypto.randomUUID().slice(0, 8), superseded: false, delivered: false, at: Date.now() };
  entry.promise = relay(name, u, mate ? mateExtra(mate) : undefined); C.pending = entry;
  entry.promise.then(v => setTimeout(() => {
    if (C.pending === entry) C.pending = null;
    if (v != null && !entry.delivered && !entry.superseded) { C.lateAns = { text: v, at: Date.now(), shown: false }; log('late answer stored', entry.id); }
    else if (v != null && entry.superseded && !entry.delivered) log('late answer dropped (superseded)', entry.id);
    else if (v == null && !entry.delivered && !entry.superseded) { C.failed = { at: Date.now(), id: entry.id }; log('slow answer failed', entry.id); }
  }, 0), () => { if (C.pending === entry) C.pending = null; if (!entry.delivered && !entry.superseded) C.failed = { at: Date.now(), id: entry.id }; });
  if (useRouter) {
    const r = await routeQ(u);
    if (r && (r.quick || r.act)) {
      entry.superseded = true; if (C.pending === entry) C.pending = null; log('router parallel win', r.intent || (r.act && r.act.action.type), 'supersede', entry.id);
      if (r.act) { if (lateNow) C.lateAns = { text: lateNow, at: Date.now(), shown: false }; return ackAct(r.act); }
      ctx.route = 'router';
      const meta = quickMeta || {};
      if (lateNow) return finalize(lateNow, { ...fs2, extra: r.quick, topic: meta.topic });
      return finalize(r.quick, { ...fo, topic: meta.topic, skipPages: meta.skipPages || 0 });
    }
  }
  const v = await within(entry.promise, Math.max(50, ms - (Date.now() - entry.at)));
  // v29: new answer first; a stored late answer is offered via "more"
  if (lateNow) { log('new q -> earlier late answer first'); if (v != null) entry.delivered = true; return finalize(lateNow, { ...fs2, extra: v != null ? v : undefined }); }
  if (v != null) { entry.delivered = true; const l = takeLate(C); return finalize(v, { ...fs2, extra: l }); }
  return WORKING;
}

// ---- Quick-answer cache (POST /cache from the routine) ----
const CACHE_FILE = process.env.CACHE_FILE || path.join(path.dirname(REPLY_DIR), 'cache.json');
const CACHE_MAX_MS = +process.env.CACHE_MAX_MS || 70 * 60000;
// Optional personal settings. Defaults are generic stand-ins shipped with this repo.
// Real values stay outside the repo and must be set before any future deploy.
function envOr(name, fallback) {
  const v = process.env[name];
  if (v == null) return fallback;
  const t = String(v).replace(/[\r\n]/g, ' ').trim();
  return t || fallback;
}
function rxEscape(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const CALENDAR_HIDE = envOr('CALENDAR_HIDE', 'action signals in examplesuite / examplecorp');
const WEATHER_HEADER = envOr('WEATHER_HEADER', 'Springfield weather');
const WORK_KEYWORD = envOr('WORK_KEYWORD', 'acmeco');
function calendarHideRe(phrase) {
  const parts = String(phrase).split(/\s*\/\s*/).map(p => p.trim()).filter(Boolean).map(rxEscape);
  return new RegExp((parts.length ? parts : ['action signals in examplesuite', 'examplecorp']).join('\\s*/\\s*'), 'i');
}
const HIDE_RE = calendarHideRe(CALENDAR_HIDE);
let cache = null, lastFeed = null;
const num = v => v == null || v === '' || isNaN(+v) ? null : +v;
function cleanNews(n) {
  if (!n || typeof n !== 'object' || !Array.isArray(n.items)) return null;
  const items = n.items.map(t => String(t ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3).map(t => t.length > 60 ? t.slice(0, 59) + '…' : t);
  const a = Date.parse(n.asOf); return items.length && !isNaN(a) ? { items, asOf: new Date(a).toISOString() } : null;
}
let noSave = false;
function saveCache() { if (noSave) return; try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE + '.tmp', JSON.stringify(cache)); fs.renameSync(CACHE_FILE + '.tmp', CACHE_FILE); } catch (e) { log('cache save fail (memory only)', e.message); } }
function parseWorkout(j) {
  const str = (v, n) => v == null ? '' : String(v).slice(0, n);
  const workout = j.workout && j.workout.date ? { date: str(j.workout.date, 10), name: str(j.workout.name, 60), done: j.workout.done === true, lifts: Array.isArray(j.workout.lifts) ? j.workout.lifts.slice(0, 16).filter(l => l && l.name).map(l => ({ name: str(l.name, 40), last: str(l.last, 30) })) : [] } : null;
  const workouts = Array.isArray(j.workouts) ? j.workouts.slice(0, 7).filter(w => w && w.date && w.name).map(w => ({ date: str(w.date, 10), name: str(w.name, 40) })) : null;
  return { workout, workouts };
}
// v20: today's workout is valid all day (date === today in NY), independent of the 70-min cache window
const todayWorkout = () => { const w = cache && cache.workout; return w && w.date === nyDate(new Date()) ? w : null; };
// v39: trips (upcoming travel). Merged separately; preserved when a POST omits them.
const TRIPS_STALE_MS = +process.env.TRIPS_STALE_MS || 7 * 24 * 3600000, TRIPS_MAX = 12;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function tripStr(v, n) { if (v == null) return ''; v = String(v).replace(/[\u2013\u2014]/g, '-').replace(/[\u2192]/g, '-').replace(/\s+/g, ' ').trim(); v = [...v].filter(c => (c >= ' ' && c <= '~') || (c >= '\u00a0' && c <= '\u00ff') || SAFE_SYM.includes(c)).join(''); return v.length > n ? v.slice(0, n - 1) + '…' : v; }
function cleanTrips(a) {
  if (!Array.isArray(a)) return null;
  return a.filter(t => t && typeof t === 'object').map(t => {
    const city = tripStr(t.city ?? t.name ?? t.destination, 24), startDate = String(t.startDate ?? t.start ?? '').slice(0, 10), endDate = String(t.endDate ?? t.end ?? t.startDate ?? t.start ?? '').slice(0, 10);
    const aliases = (Array.isArray(t.aliases) ? t.aliases : []).map(x => normQ(x)).filter(Boolean).slice(0, 12);
    return { city, aliases, startDate, endDate, dates: tripStr(t.dates, 30), out: tripStr(t.out ?? t.outbound ?? t.flight ?? t.transit ?? t.train, 60), back: tripStr(t.back ?? t.return ?? t.returnLeg, 60), hotel: tripStr(t.hotel ?? t.stay ?? t.lodging, 60), note: tripStr(t.note ?? t.purpose ?? t.notes, 60) };
  }).filter(t => t.city && DAY_RE.test(t.startDate) && DAY_RE.test(t.endDate)).sort((x, y) => x.startDate < y.startDate ? -1 : x.startDate > y.startDate ? 1 : 0).slice(0, TRIPS_MAX);
}
function setCache(j) {
  const prev = cache, hasTrips = j && typeof j === 'object' && Array.isArray(j.trips);
  const trips = hasTrips ? cleanTrips(j.trips) : null;
  const tu = hasTrips ? (noSave && j.tripsUpdated && !isNaN(Date.parse(j.tripsUpdated)) ? new Date(j.tripsUpdated).toISOString() : new Date().toISOString()) : null;
  const OTHER = ['events', 'news', 'steps', 'sleep', 'stepsWeek', 'sleepWeek', 'workout', 'workouts'];
  if (hasTrips && !OTHER.some(k => k in j)) { cache = { ...(cache || {}), trips, tripsUpdated: tu }; saveCache(); return (cache.events || []).length; }
  const n = setCache0(j);
  if (hasTrips) { cache.trips = trips; cache.tripsUpdated = tu; }
  else if (prev && Array.isArray(prev.trips) && !Array.isArray(cache.trips)) { cache.trips = prev.trips; cache.tripsUpdated = prev.tripsUpdated; }
  if (hasTrips || cache.trips) saveCache();
  return n;
}
function setCache0(j) {
  // v19: news-only POST merges into existing cache (does not touch 'updated' or other fields)
  if (j && typeof j === 'object' && !Array.isArray(j.events) && 'news' in j) { const n = cleanNews(j.news); if (!n) throw new Error('bad news'); cache = { ...(cache || {}), news: n }; saveCache(); return (cache.events || []).length; }
  // v36/v38: health-only POST merges without touching 'updated'/events; records healthUpdated (+ stepsDay)
  if (j && typeof j === 'object' && !Array.isArray(j.events) && !('workout' in j || 'workouts' in j) && ['steps', 'sleep', 'stepsWeek', 'sleepWeek'].some(k => k in j)) {
    const c = { ...(cache || {}) }, wk = a => a.slice(-14).map(Number).filter(n => isFinite(n) && n >= 0).slice(-7);
    const hu = new Date().toISOString();
    if ('steps' in j && num(j.steps) != null) { c.steps = num(j.steps); c.stepsDay = (j.day && /^\d{4}-\d{2}-\d{2}$/.test(String(j.day))) ? String(j.day).slice(0, 10) : nyDate(); }
    if (j.sleep && num(j.sleep.minutes) != null) c.sleep = { minutes: num(j.sleep.minutes), goalMin: num(j.sleep.goalMin) || 420 };
    if (Array.isArray(j.stepsWeek)) c.stepsWeek = wk(j.stepsWeek); if (Array.isArray(j.sleepWeek)) c.sleepWeek = wk(j.sleepWeek);
    c.healthUpdated = hu; cache = c; saveCache(); return (cache.events || []).length; }
  // v20: workout-only POST (workout and/or workouts, no events) merges without touching 'updated' or other fields
  if (j && typeof j === 'object' && !Array.isArray(j.events) && ('workout' in j || 'workouts' in j)) { const p = parseWorkout(j); if (!p.workout && !p.workouts) throw new Error('bad workout'); cache = { ...(cache || {}) }; if (p.workout) cache.workout = p.workout; if (p.workouts) cache.workouts = p.workouts; if ('news' in j) { const n = cleanNews(j.news); if (n) cache.news = n; } saveCache(); return (cache.events || []).length; }
  if (!j || typeof j !== 'object' || !Array.isArray(j.events)) throw new Error('need {updated, events:[], steps}');
  const updated = j.updated ? new Date(j.updated) : new Date(); if (isNaN(updated)) throw new Error('bad updated');
  const events = j.events.slice(0, 300).filter(e => e && e.title && e.start).map(e => ({ title: String(e.title).slice(0, 200), start: String(e.start), end: e.end ? String(e.end) : '', attendees: Array.isArray(e.attendees) ? e.attendees.slice(0, 20).map(String) : [], location: e.location ? String(e.location).slice(0, 120) : '', travelMin: num(e.travelMin) }));
  const str = (v, n) => v == null ? '' : String(v).slice(0, n);
  const { workout, workouts } = parseWorkout(j);
  const sleep = j.sleep && num(j.sleep.minutes) != null ? { minutes: num(j.sleep.minutes), goalMin: num(j.sleep.goalMin) || 420 } : null;
  const w = j.weather; const weather = w && typeof w === 'object' ? { updated: str(w.updated, 40), now: num(w.now), high: num(w.high), low: num(w.low), rainPct: num(w.rainPct), summary: str(w.summary, 60) } : null;
  const emails = Array.isArray(j.emails) ? j.emails.slice(0, 3).filter(m => m && (m.from || m.subject)).map(m => ({ from: str(m.from, 40), subject: str(m.subject, 80), why: str(m.why, 60) })) : null;
  const wk = k => Array.isArray(j[k]) ? j[k].slice(-14).map(Number).filter(n => isFinite(n) && n >= 0).slice(-7) : (cache && cache[k]) || null; // v35: 7-day history, oldest->newest
  const stepsVal = j.steps ?? null, stepsDay = (num(stepsVal) != null)
    ? ((j.day && /^\d{4}-\d{2}-\d{2}$/.test(String(j.day))) ? String(j.day).slice(0, 10) : nyDate(updated))
    : (cache && cache.stepsDay) || null;
  cache = { updated: updated.toISOString(), healthUpdated: updated.toISOString(), stepsDay, stepsWeek: wk('stepsWeek'), sleepWeek: wk('sleepWeek'), events, steps: stepsVal, stepsGoal: num(j.stepsGoal) || 10000, sleep, workout, workouts, weather, emails, news: 'news' in j ? cleanNews(j.news) : (cache && cache.news) || null };
  saveCache();
  return events.length;
}
// v29: run the on-disk cache through setCache validation at startup (bad file -> empty cache)
try { const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); noSave = true; setCache(j); } catch (e) { if (e.code !== 'ENOENT') log('startup cache rejected:', e.message); cache = null; } finally { noSave = false; }
const cacheFresh = () => cache && Date.now() - Date.parse(cache.updated) < CACHE_MAX_MS;
// v29/v38: stale-but-usable windows (answer with an age tag instead of the slow path)
// v38: cover 4h weekday calendar refreshes (7/11/3 + 7pm) — weather 5h; data 6h; sleep 16h (all-day)
const EVENTS_STALE_MS = +process.env.EVENTS_STALE_MS || 14 * 3600000; // v39: 7pm refresh carries today+tomorrow -> live until 9am
const WEATHER_STALE_MS = +process.env.WEATHER_STALE_MS || 5 * 3600000;
const DATA_STALE_MS = +process.env.DATA_STALE_MS || 6 * 3600000; // steps/emails/upcoming workouts
const SLEEP_STALE_MS = +process.env.SLEEP_STALE_MS || 16 * 3600000; // last night's sleep stays all day
let quickAge = 0; // set when serving a stale-but-usable cache
const cacheAge = () => cache && cache.updated ? Date.now() - Date.parse(cache.updated) : Infinity;
const healthAge = () => { if (!cache) return Infinity; const t = cache.healthUpdated || cache.updated; return t ? Date.now() - Date.parse(t) : Infinity; };
function markStale(age) { if (age >= CACHE_MAX_MS) quickAge = Math.max(quickAge, age); }
function dataUsable(maxMs, age) { if (!cache) return false; if (age < CACHE_MAX_MS) return true; if (age < maxMs) { markStale(age); return true; } return false; }
const fmt = (o, d) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o }).format(d);
const hm = d => fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, d);
const clock = d => fmt({ hour: 'numeric', minute: '2-digit', hour12: true }, d);
const dayName = d => fmt({ weekday: 'short', month: 'short', day: 'numeric' }, d);
const clip = (t, n) => (t = String(t).replace(/\s+/g, ' ').trim()).length > n ? t.slice(0, n - 1) + '…' : t;
function events() {
  if (!cache) return null; const age = cacheAge();
  if (!(age < CACHE_MAX_MS)) { if (!(age < EVENTS_STALE_MS)) return null; quickAge = Math.max(quickAge, age); }
  return (cache.events || []).filter(e => !HIDE_RE.test(e.title)).map(e => {
    const allDay = /^\d{4}-\d{2}-\d{2}$/.test(e.start), s = allDay ? NaN : Date.parse(e.start), en = Date.parse(e.end);
    return { ...e, allDay, s, en, day: allDay ? e.start : (isNaN(s) ? '' : nyDate(new Date(s))) };
  }).filter(e => e.day).sort((a, b) => (a.allDay ? -1 : a.s) - (b.allDay ? -1 : b.s));
}
const nowMs = () => process.env.TEST_NOW_MS ? +process.env.TEST_NOW_MS : Date.now();
const evLine = e => ((e.allDay ? e.day < nyDate(new Date(nowMs())) : (!isNaN(e.en) ? e.en : e.s) <= nowMs()) ? '■ ' : '□ ') + (e.allDay ? 'All day' : hm(new Date(e.s))) + ' ' + clip(e.title, 28);
function lens(head, lines) { return 'F: ' + head.toUpperCase() + (lines && lines.length ? '\n' + lines.join('\n') : ''); } // v37: full list; finalize/paginate slices pages
function rel(ms) { const m = Math.round(ms / 60000); if (m < 1) return 'now'; if (m < 60) return m + 'm'; return Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); }
const GENERIC = new Set(['meeting', 'call', 'event', 'appointment', 'thing', 'meetings', 'calls']);
const STOP = new Set(['week', 'month', 'year', 'time', 'day', 'few', 'step', 'steps', 'one', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'weekend', 'question', 'song', 'turn', 'move', 'stop', 'flight', 'train']);

const SPARK = '▁▂▃▄▅▆▇█';
function spark(vals) { const v = (vals || []).slice(-7).map(Number).filter(n => isFinite(n)); if (!v.length) return ''; const lo = Math.min(...v), hi = Math.max(...v); return v.map(n => SPARK[hi === lo ? 3 : Math.round((n - lo) / (hi - lo) * 7)]).join(''); }
function timeline(list, day) { // 8a-6p, 30-min cells: █ busy, ▒ free
  const H0 = 8, H1 = 18, cells = (H1 - H0) * 2, base = Date.parse(day + 'T00:00:00' + nyOff(day));
  let o = ''; for (let i = 0; i < cells; i++) { const a = base + (H0 * 60 + i * 30) * 60000, b = a + 1800000; o += list.some(e => !e.allDay && !isNaN(e.s) && e.s < b && (isNaN(e.en) ? e.s + 1800000 : e.en) > a) ? '█' : '▒'; }
  return '8a ' + o + ' 6p';
}
function nyOff(day) { const d = new Date(day + 'T12:00:00Z'), h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(d); const o = h - 12; return (o < 0 ? '-' : '+') + String(Math.abs(o)).padStart(2, '0') + ':00'; }
function wxGlyph(sum, rain) { const t = String(sum || '').toLowerCase(); if (/thunder|storm/.test(t)) return '▼▲'; if (/snow|sleet|flurr/.test(t)) return '×××'; if (/rain|shower|drizzle/.test(t) || rain >= 60) return '│││'; if (/fog|mist|haze/.test(t)) return '───'; if (/cloud|overcast/.test(t)) return '■'; if (/partly|mostly sunny|mixed/.test(t)) return '□'; if (/sun|clear|fair/.test(t)) return '○'; return ''; }
const hmin = m => Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0');
// v35: 7am-11pm ET day progress
function dayBar(now) { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now)); const g = t => +p.find(x => x.type === t).value, h = g('hour') + g('minute') / 60; if (h < 7 || h >= 23) return ''; const f = Math.round((h - 7) / 16 * 10); return '\n' + '█'.repeat(f) + '▒'.repeat(10 - f) + ' day ' + Math.round((h - 7) / 16 * 100) + '%'; }
const bar = (v, g) => { const p = Math.max(0, Math.round(v / g * 100)), f = Math.min(10, Math.round(p / 10)); return '█'.repeat(f) + '▒'.repeat(10 - f) + ' ' + p + '%'; };
const VIRTUAL_RE = /zoom|teams|meet\.google|webex|virtual|online|^https?:/i;
function etAt(d, h) { let t = Date.parse(d + 'T00:00:00Z') + (h + 5) * 3600000; if (+hm(new Date(t)).slice(0, 2) !== h) t -= 3600000; return t; }
const wkDay = d => fmt({ weekday: 'short' }, new Date(Date.parse(d + 'T12:00:00Z')));
// returns string (answer), null (fall through to slow path), or undefined (not this intent)
const NEWS_MAX_MS = 24 * 3600000;
const NEWS_RE = /^(the )?news$|^headlines$|\b(what'?s|whats|what is|any|anything) (in the )?(news|headlines)\b|\b(the |today'?s |latest |top )(news|headlines)\b|\bnews (today|headlines|update)\b|^(what'?s|whats|what is) happening( in the world| today in the world| out there)?$/;
function quick2(q, now) {
  const today = nyDate(now);
  if (NEWS_RE.test(q) || (restTopic(q) === 'news')) {
    const n = cache && cache.news; if (!n || !Array.isArray(n.items) || !n.items.length) return null;
    const a = Date.parse(n.asOf); if (isNaN(a) || now - a > NEWS_MAX_MS) return null;
    const lines = n.items.slice(0, 3).map((t, i) => (i + 1) + '. ' + t), skip = restTopic(q) === 'news';
    if (skip && paginate(lens('News', lines)).length <= 1) return allDone('news', lines.length);
    markList('news', skip); return lens('News', lines);
  }
  if (/\b(when (do|should) i (leave|head out|go)|leave for (my )?next|time to leave)\b/.test(q)) {
    const ev = events(); if (!ev) return null;
    const e = ev.find(e => !e.allDay && e.s > now); if (!e) return null;
    const virt = !e.location || VIRTUAL_RE.test(e.location), lines = [evLine(e)];
    if (!virt && e.travelMin != null) { const l = e.s - e.travelMin * 60000; lines.push('Leave ' + hm(new Date(l)) + (l > now ? ', in ' + rel(l - now) : ' (now!)'), clip(e.location, 30) + ' · ' + e.travelMin + 'm travel'); }
    else lines.push('Starts ' + hm(new Date(e.s)) + ', in ' + rel(e.s - now), virt ? (e.location ? 'Virtual: ' + clip(e.location, 22) : 'No location') : clip(e.location, 30));
    return lens('Leave for next', lines);
  }
  if (/\b(upcoming|next) (workouts|sessions|lifts|training)\b|\bworkout schedule\b/.test(q)) {
    if (!dataUsable(DATA_STALE_MS, cacheAge()) || !Array.isArray(cache.workouts)) return null;
    const up = cache.workouts.filter(w => w.date >= today).slice(0, 7); if (!up.length) return null;
    const lines = up.map(w => '□ ' + (w.date === today ? 'Today' : wkDay(w.date)) + ' ' + clip(w.name, 26));
    markList('workout', false); return lens('Upcoming workouts', lines);
  }
  if (/\b(today's lifts|todays lifts|today lifts|tonight'?s? (workout|lifts)|workout|what am i lifting|my lifts|lifting today)\b/.test(q) || restTopic(q) === 'workout') {
    const w = todayWorkout(); if (!w) return null;
    if (w.done) return lens(clip(w.name || 'Workout', 24) + ' DONE', ['■ Session complete']);
    const lines = (w.lifts || []).map(l => '□ ' + clip(l.name, 18) + (l.last ? ' ' + clip(l.last, 14) : ''));
    if (!lines.length) return lens(clip(w.name || 'Workout', 30), ['No lifts today']);
    const skip = restTopic(q) === 'workout';
    if (skip && paginate(lens(clip(w.name || 'Workout', 30), lines)).length <= 1) return allDone('workout', lines.length);
    markList('workout', skip); return lens(clip(w.name || 'Workout', 30), lines);
  }
  const wantSteps = /\bsteps\b/.test(q) && !/\bnext steps\b/.test(q), wantSleep = /\b(sleep|slept)\b/.test(q);
  // v39: explicit past-day step questions: answer yesterday only if exact, else slow path
  if (wantSteps && !wantSleep && (/\b(yesterday|last night|monday|tuesday|wednesday|thursday|friday|saturday|sunday|last week|on the)\b/.test(q) || /\b(did|got|get) i (do|get|walk)\b.*\byesterday\b/.test(q))) {
    if (!/\byesterday\b/.test(q) || !cache) return null;
    const yd = nyDate(new Date(now.getTime() - 864e5)), st = cache.steps == null || isNaN(+cache.steps) ? null : +cache.steps;
    if (cache.stepsDay === yd && st != null && healthAge() < 36 * 3600000) return lens('Steps yesterday', ['Steps ' + st.toLocaleString('en-US') + ' ' + bar(st, cache.stepsGoal || 10000)]);
    return null;
  }
  if (wantSteps && !wantSleep && cache) {
    // v39: today's steps not synced yet (after midnight, or null) -> instant "0 yet" instead of the slow path
    const ha = healthAge(), sd = cache.stepsDay || (cache.healthUpdated || cache.updated ? nyDate(new Date(Date.parse(cache.healthUpdated || cache.updated))) : null);
    const st = cache.steps == null || isNaN(+cache.steps) ? null : +cache.steps;
    if ((sd !== today || st == null) && ha < 24 * 3600000) {
      const sw = cache.stepsWeek, lines = ['0 steps yet today', '□ Oura not synced yet'];
      if (Array.isArray(sw) && sw.length >= 3) { const a = sw.reduce((x, y) => x + y, 0) / sw.length; lines.push('Week ' + spark(sw) + '  avg ' + (a >= 1000 ? (a / 1000).toFixed(1) + 'k' : Math.round(a))); }
      return lens('Steps today', lines);
    }
  }
  if (wantSteps || wantSleep) {
    const ha = healthAge(), lines = [];
    if (wantSteps && !dataUsable(DATA_STALE_MS, ha)) return null;
    if (wantSleep && !dataUsable(SLEEP_STALE_MS, ha)) return null;
    // v38: never serve yesterday's step count as "Steps today" after midnight ET
    if (wantSteps) {
      const sd = cache.stepsDay || (cache.healthUpdated || cache.updated ? nyDate(new Date(Date.parse(cache.healthUpdated || cache.updated))) : null);
      if (sd !== today) return null;
    }
    const st = cache.steps == null || isNaN(+cache.steps) ? null : +cache.steps, sl = cache.sleep;
    if (wantSteps && st == null) return null; if (wantSleep && !sl) return null;
    if (st != null && (wantSteps || /\band\b/.test(q))) lines.push('Steps ' + st.toLocaleString('en-US') + ' ' + bar(st, cache.stepsGoal || 10000));
    if (sl && (wantSleep || /\band\b/.test(q))) lines.push('Sleep ' + hmin(sl.minutes) + ' ' + bar(sl.minutes, sl.goalMin || 420));
    const sw = cache.stepsWeek, lw = cache.sleepWeek, avg = a => a.reduce((x, y) => x + y, 0) / a.length; // v35: weekly sparklines
    if (wantSteps && Array.isArray(sw) && sw.length >= 3) { const a = avg(sw); lines.push('Week ' + spark(sw) + '  avg ' + (a >= 1000 ? (a / 1000).toFixed(1) + 'k' : Math.round(a))); }
    if (wantSleep && Array.isArray(lw) && lw.length >= 3) lines.push('Week ' + spark(lw) + '  avg ' + hmin(Math.round(avg(lw))));
    return lens(wantSteps && wantSleep ? 'Steps & sleep' : wantSteps ? 'Steps today' : 'Sleep', lines);
  }
  if (/\b(weather|rain|raining|umbrella|forecast|temperature)\b/.test(q)) {
    const w = cache && cache.weather; if (!w || w.now == null) return null;
    const wu = Date.parse(w.updated || cache.updated), wa = Date.now() - wu; if (isNaN(wu) || wa > WEATHER_STALE_MS) return null;
    if (wa > CACHE_MAX_MS) quickAge = Math.max(quickAge, wa);
    const g = wxGlyph(w.summary, w.rainPct), lines = [(g ? g + ' ' : '') + Math.round(w.now) + '°' + (w.summary ? ' ' + clip(w.summary, 24) : '')];
    if (w.high != null || w.low != null) lines.push('H ' + (w.high ?? '?') + '° / L ' + (w.low ?? '?') + '°');
    if (w.rainPct != null) lines.push('Rain ' + w.rainPct + '%' + (/umbrella|rain/.test(q) ? (w.rainPct >= 40 ? ' · take umbrella' : ' · no umbrella') : ''));
    return lens(WEATHER_HEADER, lines);
  }
  if (/\b(emails?|inbox|what needs me|needs my attention)\b/.test(q) || restTopic(q) === 'emails') {
    if (!dataUsable(DATA_STALE_MS, cacheAge()) || !Array.isArray(cache.emails)) return null;
    if (!cache.emails.length) return lens('Inbox', ['Nothing needs you.']);
    const lines = cache.emails.slice(0, 3).map(m => '□ ' + clip(m.from, 12) + ': ' + clip(m.why || m.subject, 24));
    const skip = restTopic(q) === 'emails';
    if (skip && paginate(lens('Needs you', lines)).length <= 1) return allDone('emails', lines.length);
    markList('emails', skip); return lens('Needs you', lines);
  }
  if (/\b(next (gap|free|break|opening)|free time|when am i free|free slot|any gaps?)\b/.test(q)) {
    const ev = events(); if (!ev) return null;
    const end = etAt(today, 18); let t = Math.max(now.getTime(), etAt(today, 9));
    const busy = ev.filter(e => !e.allDay && e.day === today && !isNaN(e.en) && e.en > t && e.s < end).sort((a, b) => a.s - b.s);
    for (const e of [...busy, { s: end, en: end }]) {
      if (e.s - t >= 15 * 60000) { const m = Math.round((Math.min(e.s, end) - t) / 60000);
        return lens('Next gap', [hm(new Date(t)) + '-' + hm(new Date(Math.min(e.s, end))) + ' · ' + m + 'm free', t > now ? 'In ' + rel(t - now) : 'Free now', ...(e.title ? ['Then ' + evLine(e).slice(2)] : [])]); }
      t = Math.max(t, e.en); if (t >= end) break;
    }
    return lens('Next gap', ['No free time before 18:00']);
  }
  return undefined;
}
const SYN = [
  [/^(what's|whats|what is) (up )?next\b|^next up\b|\bwhat am i doing next\b|\bwhere (do i need|am i supposed) to be( next)?\b|\bwhat's coming up\b|\bwhats coming up\b/, "what's my next meeting"],
  [/\b(what's|whats|what does|how's|hows|how does) my day( look| looking)?( like)?\b|\bhow busy am i\b|\bwhat's left today\b|\bwhats left today\b/, "what's on today"],
  [/\b(gonna|going to) (get wet|rain)\b|\bneed an? (jacket|coat)\b|\bhow (cold|hot|warm) is it\b|\bis it (cold|hot|warm|nice) out(side)?\b|\bwhat's it like out(side)?\b|\bwhats it like out(side)?\b/, 'weather umbrella'],
  [/\bhow'?d i (sleep|do last night)\b|\bhow did i rest\b|\bsleep score\b/, 'sleep'],
  [/\bhow (much|far) have i walked\b|\bstep count\b|\bsteps this week\b|\bweekly steps\b|\bstep trend\b|\bhow are my steps\b/, 'steps'],
  [/\bsleep this week\b|\bweekly sleep\b|\bhow have i been sleeping\b|\bsleep trend\b/, 'sleep'],
  [/\b(anything|any) (urgent|important)( email| mail)?\b|\bwho do i owe\b|\bany (important )?mail\b|\bwhat do i need to (answer|reply to)\b/, 'what needs me'],
  [/\b(do i have|got|any) (a )?(break|gap|free slot|time free|free time|open slot)\b|\bwhen can i (take a break|grab lunch|fit)\b/, 'next gap'],
  [/\bwhat'?s the workout\b|\bwhat'?s tonight'?s? workout\b|\bgym today\b|\bwhat am i (doing|training) (at the gym|today|tonight)\b|\bwhat'?s training today\b/, 'workout'],
  [/\bwhen (should|do) i (head out|need to go|get going)\b|\bhow long to get there\b/, 'when do i leave'],
  [/\b(what's|whats) my training (week|plan)\b|\bwhat workouts are (coming|next)\b/, 'upcoming workouts'],
  [/\b(what's|whats|what does|how's|hows|how does) my morning( look| looking)?( like)?\b/, 'morning schedule'],
  [/\b(what's|whats|what is) my first (meeting|call|event|appointment)( in the morning| tomorrow morning| this morning)?\b|\bfirst (meeting|call) (in the )?morning\b/, 'first morning meeting'],
  [/\btomorrow morning\b/, 'tomorrow morning']];
function ageTag(ms) { const m = Math.round(ms / 60000); return m < 120 ? m + 'm old' : Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : '') + ' old'; }
function quick(u) { quickAge = 0; quickMeta = null; const r = quick0(u); if (r && quickAge) { const i = r.indexOf('\n'), h = i < 0 ? r : r.slice(0, i); return h + ' (' + ageTag(quickAge) + ')' + (i < 0 ? '' : r.slice(i)); } return r; }
// v36: time-lookup fast paths (countdown / what's at / where's my next). Pure clock + cache.
function etClock(day, h, m) { const [y, mo, d] = day.split('-').map(Number); let t = Date.UTC(y, mo - 1, d, h, m) + 5 * 3600000;
  for (let i = 0; i < 2; i++) { const [hh, mm] = hm(new Date(t)).split(':').map(Number); t += ((h * 60 + m) - (hh * 60 + mm)) * 60000; } return t; }
function parseClock(s) { const m = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)?\b/); if (!m) return null; let h = +m[1], mi = +(m[2] || 0); const ap = m[3] && m[3][0];
  if (h > 23 || mi > 59) return null; if (ap === 'p' && h < 12) h += 12; else if (ap === 'a' && h === 12) h = 0; else if (!ap && h >= 1 && h <= 6) h += 12; return { h, m: mi }; }
const nextDay = day => { const d = new Date(Date.parse(day + 'T12:00:00Z') + 864e5); return d.toISOString().slice(0, 10); };
function timeLook(q, now) {
  const t = +now;
  if (/^(where'?s|wheres|where is) my next( meeting| event| thing)?$|^where am i (going|headed) next$|^where'?s next$/.test(q)) {
    const ev = events(); if (!ev) return null; const e = ev.find(e => !e.allDay && e.s > t); if (!e) return lens('Where next', ['Nothing else today']);
    const virt = !e.location || VIRTUAL_RE.test(e.location), lines = [evLine(e)];
    lines.push(virt ? (e.location ? 'Virtual: ' + clip(e.location, 22) : 'No location') : '@ ' + clip(e.location, 30));
    if (!virt && e.travelMin != null) { const l = e.s - e.travelMin * 60000; lines.push('→ Leave ' + hm(new Date(l)) + (l > t ? ', in ' + rel(l - t) : ' (now!)') + ' · ' + e.travelMin + 'm'); }
    else lines.push('Starts in ' + rel(e.s - t));
    return lens('Where next', lines);
  }
  const cd = q.match(/^(?:how long (?:until|till|til|to)|time (?:until|till|to)|countdown (?:to|until)) (?:my |the )?(.+)$/);
  if (cd) {
    const ev = events(); const rest = cd[1];
    if (/^next( meeting| event| thing)?$/.test(rest)) { if (!ev) return null; const e = ev.find(e => !e.allDay && e.s > t); if (!e) return lens('Until next', ['Nothing else today']); return lens('Until next', [evLine(e), 'In ' + rel(e.s - t)]); }
    const c = parseClock(rest); if (!c) return undefined;
    let day = nyDate(now); if (/\btomorrow\b/.test(rest)) day = nextDay(day); let at = etClock(day, c.h, c.m); if (at <= t) at = etClock(day = nextDay(day), c.h, c.m);
    const e = ev && ev.find(e => !e.allDay && Math.abs(e.s - at) < 60000);
    return lens('Countdown', [e ? evLine(e) : '□ ' + hm(new Date(at)) + (day !== nyDate(now) ? ' tomorrow' : ''), 'In ' + rel(at - t)]);
  }
  const wa = q.match(/^(?:what'?s|whats|what is|anything|what do i have|do i have anything|is there anything) (?:on |happening )?at (.+)$/);
  if (wa) {
    const c = parseClock(wa[1]); if (!c) return undefined; const ev = events(); if (!ev) return null;
    let day = nyDate(now); if (/\btomorrow\b/.test(wa[1])) day = nextDay(day); const at = etClock(day, c.h, c.m);
    const hit = ev.filter(e => !e.allDay && e.s <= at && (isNaN(e.en) ? e.s + 30 * 60000 : e.en) > at || (!e.allDay && e.s >= at && e.s < at + 15 * 60000));
    const head = 'At ' + hm(new Date(at)) + (day !== nyDate(now) ? ' tomorrow' : '');
    return lens(head, hit.length ? hit.slice(0, 4).map(evLine) : ['Nothing at ' + hm(new Date(at))]);
  }
  return undefined;
}
// v39: read-only trip fast path. undefined = not a trip ask; null = slow path (unknown destination / no cache).
const TRIP_WORD = /\b(trips?|travel(?:s|ing|ling)?|flights?|fly(?:ing)?|train|amtrak|hotel|staying|stay|itinerary|confirmation|offsite)\b/;
const TRIP_ACT = /^(?:book|email|e mail|text|message|send|remind|cancel|change|reschedule|add|schedule|move|call|tell|ask|create|draft|reply|forward|rebook|log|set)\b/;
const TRIP_GEN = new Set('my the a an next upcoming trip trips travel travels traveling travelling flight flights fly flying train amtrak hotel where am i staying stay what whats what\'s do have got coming up week this when is are all work plans plan to in for at confirmation confirmations number code details info time leave leaving going headed get back return returning how it of on from with any which dates date booked check out home my\'s is\'s s be will that there tell show me about weekend month december november january soon later itinerary offsite and or so far then out departure depart departing arrive arriving arrival go'.split(' '));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function tripDates(t) { if (t.dates) return t.dates; const [, a1, a2] = t.startDate.split('-').map(Number), [, b1, b2] = t.endDate.split('-').map(Number); return MON[a1 - 1] + ' ' + a2 + (t.endDate === t.startDate ? '' : '-' + (b1 === a1 ? '' : MON[b1 - 1] + ' ') + b2); }
function tripKeys(t) { const k = new Set([normQ(t.city), ...t.aliases]); k.delete(''); return [...k].sort((a, b) => b.length - a.length); }
function addDays(day, n) { return new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function tripCard(t, q, today) {
  const hotelAsk = /\b(hotel|staying|stay)\b/.test(q), legAsk = /\b(flights?|fly|flying|train|amtrak|leave|leaving|depart|back|return|home)\b/.test(q);
  const L = { out: t.out && '□ Out ' + t.out, back: t.back && '□ Back ' + t.back, hotel: t.hotel && '□ Hotel ' + t.hotel, note: t.note && '□ ' + t.note };
  const ord = hotelAsk ? ['hotel', 'out', 'back', 'note'] : legAsk ? ['out', 'back', 'hotel', 'note'] : ['out', 'back', 'hotel', 'note'];
  const lines = ord.map(k => L[k]).filter(Boolean);
  const live = t.startDate <= today && t.endDate >= today;
  return { head: clip(t.city, 16) + ' · ' + tripDates(t) + (live ? ' · now' : ''), lines: lines.length ? lines : ['□ No details cached'] };
}
function tripLook(q, now) {
  if (!TRIP_WORD.test(q) && !(cache && Array.isArray(cache.trips) && cache.trips.some(t => tripKeys(t).some(k => q === k || q === 'my ' + k || q === k + ' trip')))) { if (restTopic(q) !== 'trips') return undefined; }
  if (TRIP_ACT.test(q) || /\bremind\b/.test(q)) return undefined;
  if (/^where am i (going|headed) next$/.test(q)) return undefined;
  if (/\b(next steps|train(?:ing)? (?:today|tonight|week|plan)|training)\b/.test(q) && !/\btrips?\b/.test(q)) return undefined;
  if (!cache || !Array.isArray(cache.trips) || !cache.tripsUpdated) return null;
  const ta = Date.now() - Date.parse(cache.tripsUpdated); if (!(ta < TRIPS_STALE_MS)) return null;
  const today = nyDate(now), trips = cache.trips.filter(t => t.endDate >= today);
  // specific destination?
  let hit = null, rest = ' ' + q + ' ';
  for (const t of trips) for (const k of tripKeys(t)) { const re = new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'); if (re.test(q)) { if (!hit) hit = t; rest = rest.replace(new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), ' '); } }
  const left = rest.trim().split(/\s+/).filter(w => w && !TRIP_GEN.has(w) && !/^\d+$/.test(w));
  if (!hit && left.length) return null; // names somewhere we have no trip for -> never guess
  if (!trips.length) return hit ? null : lens('Trips', ['No upcoming trips cached']);
  const skip = restTopic(q) === 'trips';
  const listLine = t => '□ ' + clip(t.city, 12) + ' · ' + tripDates({ ...t, dates: '' }) + (t.hotel ? ' · ' + clip(t.hotel.replace(/\s*\(.*$/, ''), 12) : '');
  const card = t => { const c = tripCard(t, q, today); if (c.lines.length > 3) { markList('trips', false, lens(c.head + ' (2)', c.lines.slice(3))); return lens(c.head, c.lines.slice(0, 3)); } markList('trips', false); return lens(c.head, c.lines); };
  if (hit) return card(hit);
  let pool = trips;
  if (/\bnext week\b/.test(q)) { const dow = new Date(Date.parse(today + 'T12:00:00Z')).getUTCDay(), mon = addDays(today, ((8 - dow) % 7) || 7), sun = addDays(mon, 6); pool = trips.filter(t => t.startDate <= sun && t.endDate >= mon); if (!pool.length) return lens('Trips next week', ['No trips next week']); }
  else if (/\bthis week\b/.test(q)) { const dow = new Date(Date.parse(today + 'T12:00:00Z')).getUTCDay(), sun = addDays(today, (7 - dow) % 7); pool = trips.filter(t => t.startDate <= sun); if (!pool.length) return lens('Trips this week', ['No trips this week']); }
  else if (/\bnext (trip|flight|travel)\b|\bwhen (is|do) (i|my) (next )?(trip|travel|fly|leave)\b/.test(q) && !/\btrips\b/.test(q)) {
    const c = tripCard(pool[0], q, today), more = pool.slice(1).map(listLine), lines = c.lines.slice(0, 3), extra = [...c.lines.slice(3), ...(more.length ? ['Later:', ...more] : [])];
    markList('trips', false, extra.length ? lens(c.head + ' (2)', extra) : null); return lens('Next: ' + c.head, lines);
  }
  if (pool.length === 1 && !skip) return card(pool[0]);
  const head = /\bnext week\b/.test(q) ? 'Trips next week' : 'Upcoming trips', lines = pool.map(listLine);
  if (skip) { if (lines.length <= 3) return allDone('trips', lines.length); return lens(head + ' (2)', lines.slice(3)); }
  if (lines.length > 3) { markList('trips', false, lens(head + ' (2)', lines.slice(3))); return lens(head, lines.slice(0, 3)); }
  markList('trips', false); return lens(head, lines);
}
function quick0(u) {
  let q = stripFiller(u); if (!q) return null; // pure ack after filler strip -> not a cache intent
  if (q.split(' ').length > QUICK_MAX_WORDS) return null;
  const restCal = restTopic(q) === 'calendar';
  { const nowT = process.env.TEST_NOW_MS ? new Date(+process.env.TEST_NOW_MS) : new Date(); const tr = tripLook(q, nowT); if (tr !== undefined) return tr; }
  for (const [re, c] of SYN) if (re.test(q)) { q = c; break; }
  const now = process.env.TEST_NOW_MS ? new Date(+process.env.TEST_NOW_MS) : new Date();
  if (/\bwhat time is it\b|\bwhat's the time\b|\bwhats the time\b|\bwhat is the time\b|^time$/.test(q)) return `F: IT'S ${clock(now)}\n${dayName(now)}` + dayBar(now);
  const tl = timeLook(q, now); if (tl !== undefined) return tl;
  const x = quick2(q, now); if (x !== undefined) return x;
  const nm = q.match(/\bnext ([a-z0-9:'-]+)/);
  if (nm && /\b(what|what's|whats|when|when's|whens|who|where|my)\b/.test(q)) {
    let w = nm[1].replace(/'s$/, ''); if (STOP.has(w)) return null;
    const ev = events(); if (!ev) return null;
    const generic = GENERIC.has(w), alt = w === '1:1' || w === '1on1' ? /\b1\s*[:\-]\s*1\b|1on1|one on one/i : null;
    const up = ev.filter(e => !e.allDay && e.s > now && (generic || (alt ? alt.test(e.title) : e.title.toLowerCase().includes(w.replace(/s$/, '')))));
    if (!up.length) return null; // not in cache window: let the routine search
    const e = up[0], today = e.day === nyDate(now);
    const lines = [evLine(e), (today ? 'Today' : dayName(new Date(e.s))) + ' ' + hm(new Date(e.s)) + (isNaN(e.en) ? '' : '-' + hm(new Date(e.en))) + ', in ' + rel(e.s - now)];
    if (e.attendees.length) lines.push('With: ' + clip(e.attendees.slice(0, 3).join(', '), 30));
    if (up[1]) lines.push('Then:', up[1].day === nyDate(now) ? evLine(up[1]) : evLine(up[1]).slice(0, 2) + fmt({ weekday: 'short' }, new Date(up[1].s)) + ' ' + evLine(up[1]).slice(2));
    return lens('Next ' + (generic ? 'meeting' : w), lines);
  }
  // v30: after ~5pm ET, "morning" / first-meeting-in-the-morning -> tomorrow's morning events
  const etHour = d => +fmt({ hour: 'numeric', hourCycle: 'h23' }, d);
  const isMornEv = e => e.allDay || (!isNaN(e.s) && +hm(new Date(e.s)).slice(0, 2) < 12);
  const mornAsk = /\bmorning\b/.test(q) || q === 'morning schedule' || q === 'first morning meeting' || q === 'tomorrow morning';
  if (mornAsk && (/\b(look|looking|schedule|calendar|agenda|meetings|first|have|got|anything|what's on|whats on|what is on)\b/.test(q) || q === 'morning schedule' || q === 'first morning meeting' || q === 'tomorrow morning')) {
    let day;
    if (/\btomorrow\b|\btmrw\b/.test(q) || q === 'tomorrow morning') day = nyDate(new Date(now.getTime() + 86400000));
    else if (/\btoday\b|\bthis morning\b/.test(q)) day = nyDate(now);
    else if (etHour(now) >= 17) day = nyDate(new Date(now.getTime() + 86400000));
    else day = nyDate(now);
    const ev = events(); if (!ev) return null;
    const list = ev.filter(e => e.day === day && isMornEv(e));
    const todayD = nyDate(now), isTom = day !== todayD;
    const head = isTom ? 'Tomorrow morning' : 'This morning';
    if (/\bfirst\b/.test(q) || q === 'first morning meeting') {
      const timed = list.filter(e => !e.allDay);
      if (!timed.length) return lens('First ' + (isTom ? 'tomorrow morning' : 'this morning'), ['Nothing on the calendar.']);
      const e = timed[0];
      const lines = [evLine(e), dayName(new Date(e.s)) + ' ' + hm(new Date(e.s)) + (isNaN(e.en) ? '' : '-' + hm(new Date(e.en)))];
      if (e.attendees && e.attendees.length) lines.push('With: ' + clip(e.attendees.slice(0, 3).join(', '), 30));
      return lens('First ' + (isTom ? 'tomorrow morning' : 'this morning'), lines);
    }
    const ord = [...list.filter(e => !e.allDay), ...list.filter(e => e.allDay)];
    const lines = ord.length ? ord.map(evLine) : ['Nothing on the calendar.'];
    markList('calendar', false); return lens(head, lines);
  }
  const dm = q.match(/\b(today|tomorrow)\b/);
  if ((dm && /\b(what's on|whats on|what is on|what do i have|what have i got|anything on|my (schedule|calendar|agenda|day|meetings)|meetings|schedule|calendar|agenda)\b/.test(q)) || restCal) {
    const ev = events(); if (!ev) return null;
    const which = restCal ? 'today' : dm[1];
    const d = which === 'today' ? nyDate(now) : nyDate(new Date(now.getTime() + 86400000));
    const list = ev.filter(e => e.day === d && (which === 'tomorrow' || e.allDay || isNaN(e.en) ? true : e.en > now));
    const head = which === 'today' ? 'Today' : 'Tomorrow ' + dayName(new Date(now.getTime() + 86400000));
    const ord = [...list.filter(e => !e.allDay), ...list.filter(e => e.allDay)];
    const tl = ev.some(e => e.day === d && !e.allDay) ? [timeline(ev.filter(e => e.day === d), d)] : [];
    const lines = ord.length ? [...tl, ...ord.map(evLine)] : ['Nothing on the calendar.'];
    if (restCal && paginate(lens(head, lines)).length <= 1) return allDone('calendar', ord.length);
    markList('calendar', restCal); return lens(head, lines);
  }
  return null;
}

// ---- Instant actions (v16): ack on lens now, routine does the write (acked:true, no second lens reply) ----
const ACK_PREFIX = '[ACTION-ACK] ';
const WORK_RE = new RegExp('\\b(deck|decks|qbr|qbrs|customer|client|account|accounts|' + rxEscape(WORK_KEYWORD) + '|pipeline|forecast|quota|deal|deals|opp|opps|sfdc|salesforce|spiff|enablement|team|1:1|one on one|manager|rep|reps|territory|proposal|quote|contract|renewal|demo|poc|pov|slack|summit|offsite|report|expense|expenses|ent|corp)\\b', 'i');
const DOW = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ymdAdd = (d, n) => { const t = new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5); return t.toISOString().slice(0, 10); };
function etTime(d, h, m) { let t = Date.parse(d + 'T00:00:00Z') + (h + 5) * 36e5 + m * 6e4; if (+hm(new Date(t)).slice(0, 2) !== h) t -= 36e5; return t; }
const WORDN = { 'a couple': 2, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45 };
function parseWhen(s, now) {
  // returns {ms, rest} or null; s is lower-case text containing the when phrase
  let m, day = null, h = null, mi = 0, rest = s, explicitAmPm = false;
  const cut = re => { rest = rest.replace(re, ' ').replace(/\s+/g, ' ').trim(); };
  if ((m = rest.match(/\bin (\d{1,3}|an?|half an|a couple(?: of)?|two|three|four|five|ten|fifteen|twenty|thirty|forty five) (minutes?|mins?|hours?|hrs?)\b/))) {
    const n = /half/.test(m[1]) ? 0.5 : /^an?$/.test(m[1]) ? 1 : WORDN[m[1].replace(/ of$/, '')] || +m[1], ms = n * (/^h/.test(m[2]) ? 36e5 : 6e4);
    cut(m[0]); return ms > 0 && ms <= 48 * 36e5 ? { ms: now + ms, rest } : null;
  }
  const today = nyDate(new Date(now));
  if ((m = rest.match(/\b(tomorrow|tmrw|tonight|today|this (morning|afternoon|evening))\b/))) { day = /^t(omorrow|mrw)/.test(m[1]) ? ymdAdd(today, 1) : today; if (m[1] === 'tonight' || /evening/.test(m[1])) h = 19; if (/afternoon/.test(m[1])) h = 14; if (/morning/.test(m[1])) h = 9; cut(m[0]); }
  else if ((m = rest.match(/\b(?:on |next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/))) {
    const cur = DOW.indexOf(fmt({ weekday: 'long' }, new Date(now)).toLowerCase()); let k = (DOW.indexOf(m[1]) - cur + 7) % 7; if (!k) k = 7; day = ymdAdd(today, k); cut(m[0]);
  }
  if ((m = rest.match(/\b(?:at|by|@) ?(noon|midnight|\d{1,2}(?::\d{2})?(?: ?[ap]\.?m\.?)?)\b|\b(\d{1,2}(?::\d{2})? ?[ap]\.?m\.?)\b|\b(noon)\b/))) {
    const t = m[1] || m[2] || m[3];
    if (t === 'noon') h = 12; else if (t === 'midnight') return null;
    else { const x = t.match(/(\d{1,2})(?::(\d{2}))? ?([ap])?/); h = +x[1]; mi = +(x[2] || 0); if (h > 23 || mi > 59) return null;
      if (x[3]) { explicitAmPm = true; if (h > 12 || h === 0) return null; h = h % 12 + (x[3] === 'p' ? 12 : 0); } }
    cut(m[0]);
  }
  if (h == null && day == null) return null;
  if (h == null) h = 12; // day given without time: noon
  if (day == null) { // time only: next occurrence today, bare 1-11 may be pm
    day = today; let t = etTime(day, h, mi);
    if (t <= now && !explicitAmPm && h < 12) { h += 12; t = etTime(day, h, mi); }
    if (t <= now) return null; // already past: not confident
    return { ms: t, rest };
  }
  if (!explicitAmPm && h >= 1 && h <= 6) h += 12; // "tomorrow at 3" = 15:00
  const t = etTime(day, h, mi); return t > now ? { ms: t, rest } : null;
}
const LIFTS = [[/\b(bench|bench press)\b/, 'Bench', 'Barbell bench press'], [/\b(incline( db| dumbbell)?( press)?)\b/, 'Incline press', 'Incline DB press'],
  [/\b(squat|squats|back squat)\b/, 'Squat', 'Back squat'], [/\b(rdl|rdls|romanian( deadlift)?)\b/, 'RDL', 'Romanian deadlift'],
  [/\b(trap bar|trap bar deadlift|deadlift|deadlifts|dead lift)\b/, 'Deadlift', 'Trap-bar deadlift'], [/\b(ohp|overhead press|shoulder press|military press)\b/, 'OHP', 'Seated DB overhead press'],
  [/\b(pulldown|pull down|lat pulldown|pulldowns)\b/, 'Pulldown', 'Lat pulldown'], [/\b(row|rows|cable row|db row|dumbbell row)\b/, 'Row', 'Row'],
  [/\b(leg curl|leg curls|hamstring curl)\b/, 'Leg curl', 'Leg curl'], [/\b(leg press)\b/, 'Leg press', 'Leg press'],
  [/\b(bss|split squat|split squats|bulgarian( split squat)?)\b/, 'BSS', 'Bulgarian split squat (per leg)'], [/\b(calf raise|calf raises|calves)\b/, 'Calf raise', 'Standing calf raise'],
  [/\b(pull ?ups?|chin ?ups?)\b/, 'Pull-up', 'Pull-up'], [/\b(curl|curls|bicep curl|biceps curl)\b/, 'Curl', 'Curl'], [/\b(lateral raise|lateral raises|laterals)\b/, 'Lateral raise', 'Cable lateral raise']];
function parseLift(q) {
  if (!/^(log|logged|record|recorded|track|add)\b/.test(q)) return null;
  let L = LIFTS.find(([re]) => re.test(q));
  if (!L) { const w = todayWorkout(); const c = w && (w.lifts || []).map(l => l.name).sort((a, b) => b.length - a.length).find(n => { const k = normQ(n); return k && new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(q); }); if (c) L = [new RegExp('\\b' + normQ(c).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'), c, c]; }
  if (!L) return null;
  const t = q.replace(L[0], ' ').replace(/\b(lbs?|pounds|reps?|a set of|set of|set|of)\b/g, ' ').replace(/\s+/g, ' ');
  let m, reps, w;
  if ((m = t.match(/\b(\d{1,3}) ?x ?(\d{1,2})\b/))) { w = +m[1]; reps = +m[2]; }
  else if ((m = t.match(/\b(\d{1,2}) (?:at|@) (\d{1,3}(?:\.5)?)\b/))) { reps = +m[1]; w = +m[2]; }
  else if ((m = t.match(/\b(\d{1,3}(?:\.5)?) (?:for|times) (\d{1,2})\b/))) { w = +m[1]; reps = +m[2]; }
  else if (L[1] === 'Pull-up' && (m = t.match(/^\S+ (\d{1,2})\b(?!.*\d)/))) { reps = +m[1]; w = 0; }
  else return null;
  if (!(reps >= 1 && reps <= 30 && w >= 0 && w <= 700)) return null;
  if (w > 0 && w < reps && L[1] !== 'Pull-up') return null; // likely swapped
  return { ack: `F: LOGGED ${L[1]} ${reps} @${w}`, action: { type: 'log_set', exercise: L[2], short: L[1], reps, weight: w, date: nyDate(new Date()) } };
}
const isRemind = u => /^(?:hey |ok |okay |please |can you |could you )*remind me\b/.test(normQ(u) || ''); // v33: untimed reminders go to the bot, never the cache lens
function parseAction(u) {
  const q = normQ(u); if (!q || q.split(' ').length > 25) return null;
  const lift = parseLift(q); if (lift) return lift;
  let m = q.match(/^(?:hey |ok |okay |please |can you |could you )*remind me (?:to |that |about )?(.+)$/); if (!m) return null;
  const now = Date.now(), w = parseWhen(m[1], now); if (!w) return null;
  const thing = w.rest.replace(/^(to|that|about)\s+/, '').replace(/\s+(to|on|at|by)$/, '').trim();
  if (thing.split(' ').length < 1 || thing.length < 2) return null;
  const Thing = thing[0].toUpperCase() + thing.slice(1), d = new Date(w.ms), work = WORK_RE.test(thing);
  const title = (work ? 'Work: ' : '') + 'Reminder: ' + Thing;
  return { ack: `F: REMINDER SET · ${fmt({ weekday: 'short' }, d)} ${hm(d)} · ${clip(Thing, 40)}`, action: { type: 'reminder', title, start: d.toISOString(), when_et: nyDate(d) + ' ' + hm(d), work } };
}

// ---- v17 router model: question text only (never cache) -> fast intent or none ----
const ROUTER_MAX_WORDS = 16; // v34: cache intents are short
const ROUTER_MODEL = process.env.ROUTER_MODEL || 'gpt-4o-mini', ROUTER_URL = process.env.ROUTER_URL || 'https://api.openai.com/v1/chat/completions';
const ROUTER_MS = +process.env.ROUTER_MS || 1500, ROUTER_MIN_CONF = 0.7;
let lastRouterMs = 0; // v30: last router round-trip (tests + logs)
const ROUTER_ON = () => !!process.env.OPENAI_API_KEY && process.env.ROUTER_OFF !== '1';
const INTENT_Q = { next_meeting: "what's my next meeting", today: "what's on today", tomorrow: "what's on tomorrow", time: 'what time is it', leave: 'when do i leave',
  workout: 'workout', upcoming_workouts: 'upcoming workouts', steps: 'steps', sleep: 'sleep', weather: 'weather', umbrella: 'weather umbrella', emails: 'what needs me', gap: 'next gap', news: 'news' };
const ROUTER_SYS = 'Classify a smart-glasses voice question from the user about their own day. Reply only JSON {"intent":I,"conf":0-1,"p":{}}. I: ' +
  'next_meeting (what is next/after this), today, tomorrow, time, leave (when to go), workout (today\'s lifts), upcoming_workouts, steps, sleep (rest, how slept), weather, umbrella (rain/wet), emails, news (headlines, what is happening in the world), ' +
  'gap (free time, break, window, lunch slot), reminder (p:{thing,when}; when as digits e.g. "in 120 minutes","at 3pm","tomorrow at 9am"), log_set (p:{exercise,reps,weight}), none (anything else).';
const routerCache = new Map(); // normQ -> { at, j } (v29: 5-min verdict cache)
async function routeQ(u) {
  const t0 = Date.now(), text = String(u).slice(0, 300), nq = normQ(text), core = stripFiller(text) || nq; if (core.split(' ').length > ROUTER_MAX_WORDS) return null;
  for (const [k, v] of routerCache) if (t0 - v.at > 300000) routerCache.delete(k);
  const hitc = routerCache.get(nq); if (hitc) { lastRouterMs = 0; return verdict(hitc.j); }
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ROUTER_MS);
  try {
    const r = await fetch(ROUTER_URL, { method: 'POST', signal: ac.signal, headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: ROUTER_MODEL, temperature: 0, max_tokens: 60, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: ROUTER_SYS }, { role: 'user', content: text }] }) });
    if (!r.ok) { lastRouterMs = Date.now() - t0; log('router http', r.status, 'latency_ms=' + lastRouterMs); return null; }
    const j = JSON.parse((await r.json()).choices[0].message.content);
    lastRouterMs = Date.now() - t0;
    log('router', j && j.intent, j && j.conf, 'latency_ms=' + lastRouterMs, 'model=' + ROUTER_MODEL);
    if (j && typeof j === 'object') routerCache.set(nq, { at: Date.now(), j });
    return verdict(j);
  } catch (e) { lastRouterMs = Date.now() - t0; log('router fail', e.name === 'AbortError' ? 'timeout' : e.message, 'latency_ms=' + lastRouterMs); return null; }
  finally { clearTimeout(timer); }
}
function verdict(j) {
  {
    if (!j || typeof j.intent !== 'string' || !(+j.conf >= ROUTER_MIN_CONF) || j.intent === 'none') return null;
    const p = j.p && typeof j.p === 'object' ? j.p : {};
    if (j.intent === 'reminder') { if (!p.thing || !p.when) return null; const a = parseAction(`remind me to ${p.thing} ${p.when}`); return a ? { intent: 'reminder', act: a } : null; }
    if (j.intent === 'log_set') { const a = parseAction(`log ${p.exercise} ${+p.reps} at ${+p.weight}`); return a ? { intent: 'log_set', act: a } : null; }
    const cq = INTENT_Q[j.intent]; if (!cq) return null;
    const qa = quick(cq); return qa ? { intent: j.intent, quick: qa } : null; // missing/stale cache -> slow path
  }
}
function sendChat(req, res, body, textPromise, after) {
  textPromise = Promise.resolve(textPromise).catch(e => { log('reply error', e && e.message); return 'F: Error. Try again.'; });
  if (after) textPromise = textPromise.then(t => { res.once('finish', () => after(t)); return t; });
  const model = body.model || 'router', id = 'chatcmpl-' + crypto.randomUUID(), created = Math.floor(Date.now() / 1000);
  const isResponses = req.url.includes('/responses');
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const ka = setInterval(() => res.write(': keepalive\n\n'), 10000);
    res.on('close', () => clearInterval(ka));
    textPromise.then(text => {
      clearInterval(ka); if (res.writableEnded || res.destroyed) return;
      if (isResponses) {
        const item = { id: 'msg_' + id, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
        const resp = { id: 'resp_' + id, object: 'response', created_at: created, model, status: 'completed', output: [item], usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } };
        const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
        ev('response.created', { response: { ...resp, status: 'in_progress', output: [] } });
        ev('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } });
        ev('response.output_text.delta', { output_index: 0, item_id: item.id, content_index: 0, delta: text });
        ev('response.output_text.done', { output_index: 0, item_id: item.id, content_index: 0, text });
        ev('response.output_item.done', { output_index: 0, item });
        ev('response.completed', { response: resp });
      } else {
        const ch = (delta, fr) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: fr }] })}\n\n`);
        ch({ role: 'assistant', content: text }, null); ch({}, 'stop');
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } })}\n\n`);
      }
      res.end('data: [DONE]\n\n');
    });
  } else textPromise.then(text => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (isResponses) res.end(JSON.stringify({ id: 'resp_' + id, object: 'response', created_at: created, model, status: 'completed', output_text: text, output: [{ id: 'msg_' + id, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }));
    else res.end(JSON.stringify({ id, object: 'chat.completion', created, model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
  });
}

const CHAT_TOKEN = process.env.CHAT_TOKEN || '', FEED_TOKEN = process.env.FEED_TOKEN || '', ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const LEGACY = process.env.LEGACY_REPLY_SCOPE === '1', TRUST_LOCAL = process.env.TRUST_LOCAL === '1';
const VERSION = 'v40', STARTED = Date.now();
const OWN = u => /^\/(v1\/|health$|reply\/|cache$|log$|status$|transcripts)/.test(u);
const isLocal = a => /^(::ffff:)?127\.|^::1$/.test(a || '');
// v29: header tokens only (Even sends Authorization: Bearer; no query-string tokens seen in logs)
function tokenOf(req) {
  const a = req.headers.authorization || '';
  if (/^bearer\s+/i.test(a)) return a.replace(/^bearer\s+/i, '').trim();
  if (a && !/\s/.test(a)) return a.trim();
  const h = req.headers['x-api-key'] || req.headers['api-key'] || req.headers['x-auth-token'] || req.headers['x-token'];
  return h ? String(h).trim() : '';
}
const CHAT_PATH = /^\/(?:v1\/?$|v1\/|api\/)?(?:chat\/completions|completions|responses|chat)?\/?(?:\?.*)?$/;
const MODELS_PATH = /^\/(?:v1\/|api\/)?models\/?(?:\?.*)?$/;
// --- security: constant-time token compare, rate limits, client allowlist ---
const safeEq = (a, b) => { if (!a || !b) return false; const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y) && String(a).length === String(b).length; };
const envN = (k, d) => { const v = +process.env[k]; return v > 0 ? v : d; };
const RL = { min: envN('RL_PER_MIN', 30), day: envN('RL_PER_DAY', 600), gmin: envN('RL_GLOBAL_PER_MIN', 120), hmin: envN('RL_HEALTH_PER_MIN', 60), amin: envN('RL_ADMIN_PER_MIN', 60),
  fail: envN('RL_FAIL_MAX', 10), failWin: envN('RL_FAIL_WINDOW_S', 600) * 1000, block: envN('RL_BLOCK_S', 900) * 1000 };
const MAX_BODY = envN('MAX_BODY_BYTES', 262144);
const ALLOW_CLIENTS = (process.env.ALLOW_CLIENTS || 'even').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
const ALLOW_IPS = (process.env.ALLOW_IPS || '').split(',').map(x => x.trim()).filter(Boolean);
const buckets = new Map(); // key -> [timestamps]
function hit(key, limit, win) { const now = Date.now(); let a = buckets.get(key); if (!a) buckets.set(key, a = []); while (a.length && now - a[0] > win) a.shift(); if (a.length >= limit) return false; a.push(now); return true; }
const blocked = new Map(); // ip -> until
function noteFail(ip) { ip = rlKey(ip); const now = Date.now(); let a = buckets.get('fail:' + ip); if (!a) buckets.set('fail:' + ip, a = []); while (a.length && now - a[0] > RL.failWin) a.shift(); a.push(now); if (a.length >= RL.fail) { blocked.set(ip, now + RL.block); log('RATELIMIT', 'block ip=' + ip, 'failures=' + a.length, 'for=' + RL.block / 1000 + 's'); } }
setInterval(() => { const now = Date.now(); for (const [k, a] of buckets) if (!a.length || now - a[a.length - 1] > 86400000) buckets.delete(k); for (const [k, u] of blocked) if (u < now) blocked.delete(k); }, 600000).unref();
const rlKey = ip => ip.includes(":") ? ip.split(":").slice(0, 3).join(":") + "::/48" : ip; // IPv6 rotates within a prefix
const clientIp = req => String(req.headers['fly-client-ip'] || req.socket.remoteAddress || '?').trim();
// v29 token scopes: path -> accepted tokens
function scopeOf(pth, method) {
  if (/^\/reply\//.test(pth)) return { name: 'reply', toks: [REPLY_TOKEN] };
  if (pth === '/cache') return { name: 'feed', toks: [FEED_TOKEN, LEGACY && REPLY_TOKEN] };
  if (pth === '/log') return { name: 'admin', toks: [ADMIN_TOKEN, LEGACY && REPLY_TOKEN] };
  if (pth === '/status' || /^\/transcripts(\/|$)/.test(pth)) return { name: 'admin', toks: [ADMIN_TOKEN] };
  if (pth === '/health') return null;
  return { name: 'chat', toks: [CHAT_TOKEN] };
}
function statusJson() {
  const st = {}; for (const [k, c] of CS) st[k] = { pending: c.pending ? { id: c.pending.id, ageS: Math.round((Date.now() - c.pending.at) / 1000) } : null, lateAvailable: !!lateFresh(c), pagesQueued: c.pages.length };
  const lat = {}; for (const b of Object.keys(hookLat)) lat[b] = { p50ms: p50(hookLat[b]), n: hookLat[b].length };
  return { version: VERSION, uptimeS: Math.round((Date.now() - STARTED) / 1000), cache: cache ? { updated: cache.updated, healthUpdated: cache.healthUpdated || null, ageMin: Math.round(cacheAge() / 60000), events: (cache.events || []).length, newsAsOf: cache.news && cache.news.asOf || null } : null,
    lastFeedPost: lastFeed, webhookLatency: lat, clients: st, mate: state.mate || null, legacyReplyScope: LEGACY, trustLocal: TRUST_LOCAL, logRing: LOG_RING.length, waiters: waiters.size };
}
const server = http.createServer((req, res) => {
  const t0 = Date.now(), pth = req.url.split('?')[0], local = TRUST_LOCAL && isLocal(req.socket.remoteAddress);
  const ip = local ? 'local' : clientIp(req), scope = scopeOf(pth, req.method), tok = tokenOf(req);
  const auth = local ? 'local' : !scope ? 'none-required' : scope.toks.some(w => w && safeEq(tok, w)) ? 'ok' : (tok ? 'bad' : 'missing');
  const authed = auth === 'ok' || auth === 'local';
  const rl429 = why => { log('RATELIMIT', why, 'ip=' + ip, req.method, pth); res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60' }); res.end('{"error":"rate limited"}'); };
  const authHdrs = ['authorization','x-api-key','api-key','x-auth-token','x-token'].filter(h => req.headers[h]).join(',') || '-';
  res.on('finish', () => { if (!(pth === '/health' && res.statusCode === 200)) log('REQ', req.method, pth, res.statusCode, 'auth=' + auth + (scope ? ':' + scope.name : ''), 'ip=' + ip, 'hdrs=' + authHdrs, 'ua=' + JSON.stringify((req.headers['user-agent'] || '').slice(0, 80)), 'ct=' + (req.headers['content-type'] || '-'), 'keys=' + (req._keys || '-'), (Date.now() - t0) + 'ms'); });
  // v29: no CORS headers (native clients only)
  const deny = () => { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"unauthorized","type":"invalid_request_error"}}'); };
  if (!local) {
    if ((blocked.get(rlKey(ip)) || 0) > Date.now()) return rl429('blocked');
    if (pth === '/health') { if (!hit('h:' + rlKey(ip), RL.hmin, 60000)) return rl429('health/min'); }
    else if (req.method === 'OPTIONS') {}
    else if (!authed) noteFail(ip);
    else if (scope.name === 'chat') { if (!hit('m:' + rlKey(ip), RL.min, 60000)) return rl429('ip/min'); if (!hit('d:' + rlKey(ip), RL.day, 86400000)) return rl429('ip/day'); if (!hit('g', RL.gmin, 60000)) return rl429('global/min'); }
    else if (!hit('a:' + scope.name + ':' + rlKey(ip), RL.amin, 60000)) return rl429(scope.name + '/min');
    if ((+req.headers['content-length'] || 0) > MAX_BODY) { res.writeHead(413); return res.end(); }
    let n = 0; req.on('data', d => { n += d.length; if (n > MAX_BODY) { log('BODY too large ip=' + ip); res.writeHead(413); res.end(); req.destroy(); } });
  }
  if (req.method === 'OPTIONS' && (CHAT_PATH.test(req.url) || MODELS_PATH.test(req.url) || OWN(req.url))) { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && pth === '/health') { res.writeHead(200); return res.end('ok'); }
  if (!authed) return deny();
  // normalise alternate paths onto the OpenAI ones
  if (req.method === 'GET' && MODELS_PATH.test(req.url)) req.url = '/v1/models';
  else if (req.method === 'POST' && CHAT_PATH.test(req.url) && !/\/responses/.test(pth)) req.url = '/v1/chat/completions';
  if (req.method === 'POST' && /^\/(v1\/)?responses/.test(pth)) req.url = '/v1/responses';
  if (scope.name === 'chat' && !local) {
    const c = /EvenCore\//i.test(req.headers['user-agent'] || '') ? 'even' : 'other';
    if (!ALLOW_CLIENTS.includes(c) || (ALLOW_IPS.length && !ALLOW_IPS.includes(ip))) { log('DENY client=' + c, 'ip=' + ip, 'ua=' + JSON.stringify((req.headers['user-agent'] || '').slice(0, 60))); res.writeHead(403, { 'content-type': 'application/json' }); return res.end('{"error":"forbidden"}'); }
  }
  const rm = req.method === 'POST' && pth.match(/^\/reply\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (req.method === 'POST' && pth === '/cache') {
    let b = ''; req.on('data', d => b += d); return req.on('end', () => {
      try { const n = setCache(JSON.parse(b)); lastFeed = new Date().toISOString(); log('cache updated events=' + n + ' steps=' + (cache.steps != null)); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, events: n })); }
      catch (e) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); }
    });
  }
  if (rm) {
    let b = ''; req.on('data', d => b += d); return req.on('end', () => {
      const w = waiters.get(rm[1]); log('reply', rm[1], w ? 'delivered' : 'no waiter');
      if (w) w(plainReply(b)); res.writeHead(w ? 200 : 404); res.end(w ? 'ok' : 'unknown or expired id');
    });
  }
  if (/^\/reply\//.test(pth)) { res.writeHead(404); return res.end(); }
  if (req.method === 'GET' && pth === '/status') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(statusJson())); }
  if (req.method === 'GET' && req.url.startsWith('/v1/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'router', object: 'model', owned_by: 'glasses' }, { id: 'main', object: 'model', owned_by: 'glasses' }] })); }
  if (req.method === 'GET' && pth === '/log') {
    const since = new URL(req.url, 'http://x').searchParams.get('since') || '';
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(logSince(since)));
  }
  if (req.method === 'GET' && /^\/transcripts(\/|$)/.test(pth)) {
    const dm = pth.match(/^\/transcripts\/?(\d{4}-\d{2}-\d{2})?(?:\.jsonl|\.txt)?$/);
    if (!dm) { res.writeHead(404); return res.end(); }
    if (!dm[1]) { let ds = []; try { ds = fs.readdirSync(TRANSCRIPT_DIR).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(0, 10)).sort(); } catch {}
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(ds.join('\n') + (ds.length ? '\n' : '')); }
    let raw; try { raw = fs.readFileSync(path.join(TRANSCRIPT_DIR, dm[1] + '.jsonl'), 'utf8'); } catch { res.writeHead(404); return res.end('not found'); }
    const out = raw.split('\n').filter(Boolean).map(l => { try { const j = JSON.parse(l); const tm = new Date(j.ts).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false }); return `[${tm}] (${j.client}) ${j.text}`; } catch { return l; } }).join('\n');
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(out + '\n');
  }
  if (req.method !== 'POST' || !/\/v1\/(chat\/completions|responses)/.test(req.url)) { res.writeHead(404); return res.end(); }
  let raw = ''; req.on('data', d => raw += d); req.on('end', () => { try {
    let body; try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end('bad json'); }
    req._keys = Object.keys(body || {}).join('|') + (body && body.stream ? '(stream)' : '');
    let text = String(newestUser(body)).slice(-8000);
    if (!cleanText(text)) { log(req.url, 'no user speech -> empty local reply'); return sendChat(req, res, body, Promise.resolve('')); }
    const client = clientOf(req);
    const u = cleanText(text).slice(0, 500);
    if (isSystemTurn(u)) { log(req.url, 'system/context turn -> empty reply'); return sendChat(req, res, body, Promise.resolve('')); }
    saveTranscript(client, u);
    log(req.url, 'stream=' + !!body.stream, 'client=' + client, 'mate=' + (state.mate || '-'), 'len=' + u.length);
    const ms = body.stream || (local && !process.env.DEADLINE_LOCAL) ? WAIT_MS + 5000 : PUB_WAIT_MS;
    const t1 = Date.now(), ap = ask(DEFAULT_BOT, u, ms, { client: 'even' });
    sendChat(req, res, body, ap, txt => { if (txt) logEntry(u, txt, ap.ctx && ap.ctx.route, Date.now() - t1); });
  } catch (e) { log('v1 handler error', (e && e.name) || 'Error'); if (!res.headersSent) { try { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":"bad request"}'); } catch {} } else { try { res.end(); } catch {} } } });
}).on('upgrade', (req, sock) => {
  log('UPGRADE', req.url.split('?')[0], 'rejected', 'ua=' + JSON.stringify((req.headers['user-agent'] || '').slice(0, 80)));
  sock.on('error', () => {}); sock.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
});

// ---- v40 general lane ----
const GEN_MODEL = process.env.GENERAL_MODEL || 'gpt-6.1-terra', GEN_URL = process.env.GENERAL_URL || 'https://api.openai.com/v1/chat/completions';
const GEN_MS = +process.env.GENERAL_MS || 8000, GEN_THREAD_MS = +process.env.GENERAL_THREAD_MS || 180000;
// v40: general thread = only general Q/A text (never cache/history); follow-ups bind while live; also mirrored into the bot's history
function genThreadLive(C) { return !!(C.genThread && Date.now() - C.genThread.at < GEN_THREAD_MS); }
function isGenFollow(u) { const n = normQ(u).replace(LEAD_RE, ''); if (!n || n.split(' ').length > 25 || isMore(u)) return false; return !PERSONAL_RE.test(n.replace(/^(tell|give|show) me\b/, '')) && !FRESH_RE.test(n) && !isTeammate(u) && !(botsIn(u) || []).length && !isRemind(u) && !parseAction(u); }
function noteGeneral(C, u, g) { const a = String(g).replace(/^F: /, ''); const t = (C.genThread && genThreadLive(C) ? C.genThread.turns : []).concat([{ q: String(u).slice(0, 300), a: a.slice(0, 600) }]).slice(-3);
  C.genThread = { at: Date.now(), turns: t }; pushHist(DEFAULT_BOT, 'user', u); pushHist(DEFAULT_BOT, 'assistant', g); saveState(); }
const GEN_ON = () => !!process.env.OPENAI_API_KEY && process.env.GENERAL_OFF !== '1';
const PERSONAL_RE = /\b(i|i'm|im|i've|i'd|i'll|me|my|mine|myself|we|our|ours|us|you|your|yours|calendar|schedule|agenda|appointment|appointments|meeting|meetings|inbox|unread|reminder|reminders|todo|todos|oura|readiness|balance|budget|spending|subscriptions?|fascinus|bro|cicero|grok|grokbot|routine|glasses|wife|husband|kids|boss|jane)\b/;
const LEAD_RE = /^(?:(?:hey|ok|okay|so|um|uh|please|quick question)\s+)*(?:(?:can|could|would|will) you\s+(?:please\s+)?|please\s+|do you know\s+)/;
const FRESH_RE = /\b(today|tonight|tomorrow|yesterday|now|currently|current|latest|recent|recently|news|this (week|month|year|season)|last night|score|scores|standings|price|prices|stock|stocks|market|rate|rates|election|poll|polls|live|open now|right now|still|anymore|2025|2026|2027|new release|just (came|released)|update|updates|weather|forecast|temperature|traffic|open|hours|delayed|delay|status)\b/;
const GEN_CUE = /^(who|what|whats|what's|when|where|why|how|which|is|are|was|were|did|does|do|can|could|explain|define|tell me about|describe|name|list|give me)\b/;
const FOLLOW_RE = /^(it|its|it's|that|this|they|them|those|these|he|she|him|her|and|also|so|then|what about|how about|why not|same|again|the (first|second|third|last|other) one)\b/;
function isGeneral(u) {
  const n = normQ(u).replace(LEAD_RE, ''), w = n.split(' ').filter(Boolean);
  if (w.length < 2 || w.length > 40 || (w.length === 2 && !/^(explain|define|describe)$/.test(w[0]))) return false;
  if (/\b(it|its|that|this|they|them|those|these|he|she|him|her|again|else)\b/.test(n) || /\b(which|that|this|the|other|first|second|third|last|better|best) ones?\b/.test(n)) return false; // pronoun followups bind to the bot conversation
  const body = n.replace(/^(tell|give|show) me\b/, '');
  if (!GEN_CUE.test(n) || FOLLOW_RE.test(n) || PERSONAL_RE.test(body) || FRESH_RE.test(n)) return false;
  if (isTeammate(u) || (botsIn(u) || []).length || isRemind(u) || parseAction(u)) return false;
  return true;
}
const GEN_SYS = 'You answer general-knowledge questions for a tiny smart-glasses display. Reply ONLY JSON {"head":H,"lines":[...]}. ' +
  'head: 1-4 word topic. lines: 2-6 plain facts, each under 70 chars, no markdown, no preamble, no follow-up offers. ' +
  'If the answer depends on events after your knowledge or you are unsure, reply {"head":"UNSURE","lines":[]}.';
const PREAMBLE_RE = /^(sure|certainly|of course|great question|good question|absolutely|okay|ok|here'?s?( is| are)?( what| a| the)?[^.:!]*[:.!]|i'?d be happy to[^.:!]*[:.!])[,!.:\s-]*/i;
function genLens(raw) {
  let head = '', lines = [];
  try { const j = JSON.parse(String(raw)); head = String(j.head || ''); lines = Array.isArray(j.lines) ? j.lines.map(x => String(x ?? '')) : []; }
  catch { const t = String(raw || ''); lines = t.replace(/```[\s\S]*?```/g, m => m.replace(/```\w*\n?/g, '')).split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9])/); }
  if (/^unsure$/i.test(head.trim())) return null;
  lines = lines.map(l => l.replace(/\*\*|__|`|^#+\s*/g, '').replace(/^\s*(?:[-*+•●]|\d+[.)])\s+/, '').replace(PREAMBLE_RE, '').replace(/\s+/g, ' ').trim())
    .filter(l => l && !/^(let me know|hope this helps|feel free|would you like|anything else)/i.test(l)).slice(0, 12);
  // v40: rejoin a sentence the model split across items (dangling function word or no terminal punctuation + lowercase/continuation start)
  const DANGLE = /\b(for|of|the|and|or|to|in|on|at|by|with|a|an|from|as|than|that|is|was|were|are)$/i;
  lines = lines.reduce((acc, l) => { const p = acc[acc.length - 1];
    if (p != null && (DANGLE.test(p) || (!/[.!?:;)]$/.test(p) && /^[a-z(]/.test(l)))) acc[acc.length - 1] = p + ' ' + l; else acc.push(l); return acc; }, []);
  lines = lines.map(l => l.replace(/(?<![.]\w)\.$/, ''));
  if (!lines.length) return null;
  head = head.replace(/[*_`#"]/g, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ') || 'Answer';
  return lens(head, lines.length > 1 ? lines.map(l => '· ' + l) : lines);
}
function genBody(u, turns) {
  const messages = [{ role: 'system', content: GEN_SYS }];
  for (const t of (turns || []).slice(-3)) messages.push({ role: 'user', content: t.q }, { role: 'assistant', content: t.a });
  messages.push({ role: 'user', content: String(u).slice(0, 300) });
  const b = { model: GEN_MODEL, response_format: { type: 'json_object' }, messages };
  if (/^gpt-4/.test(GEN_MODEL)) Object.assign(b, { temperature: 0.2, max_tokens: 220 }); else Object.assign(b, { reasoning_effort: process.env.GENERAL_EFFORT || 'none', max_completion_tokens: 400 });
  return b;
}
async function askGeneral(u, ms, fetcher = fetch, turns = []) {
  const t0 = Date.now(), ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetcher(GEN_URL, { method: 'POST', signal: ac.signal, headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(genBody(u, turns)) });
    if (!r.ok) { log('general http', r.status, 'latency_ms=' + (Date.now() - t0)); return null; }
    const j = await r.json(), c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content, us = j && j.usage || {};
    const out = genLens(c); log('general', out ? 'ok' : 'unsure', 'latency_ms=' + (Date.now() - t0), 'model=' + GEN_MODEL, 'resp_model=' + String(j && j.model || '?').slice(0, 40), 'tok=' + (us.prompt_tokens || 0) + '/' + (us.completion_tokens || 0));
    return out;
  } catch (e) { log('general fail', e.name === 'AbortError' ? 'timeout' : 'error', 'latency_ms=' + (Date.now() - t0)); return null; }
  finally { clearTimeout(timer); }
}
function startupCheck(host = HOST) {
  if (host === '127.0.0.1') return null;
  const miss = [['CHAT_TOKEN', CHAT_TOKEN], ['REPLY_TOKEN', REPLY_TOKEN], ['FEED_TOKEN', FEED_TOKEN], ['ADMIN_TOKEN', ADMIN_TOKEN]].filter(([, v]) => !v).map(([k]) => k);
  return miss.length ? 'refusing to start on ' + host + ': missing ' + miss.join(', ') : null;
}
if (require.main === module) {
  const bad = startupCheck(); if (bad) { console.error(bad); process.exit(1); }
  if ((!FEED_TOKEN || !ADMIN_TOKEN) && LEGACY) log('WARN FEED_TOKEN/ADMIN_TOKEN unset (legacy REPLY_TOKEN scope on /cache,/log; loopback only)');
  sweep(); setInterval(() => { rotateLog(); sweep(); }, 864e5).unref();
  server.listen(PORT, HOST, () => log(`glasses shim ${VERSION} on http://${HOST}:${PORT}/v1 legacyReplyScope=${LEGACY} trustLocal=${TRUST_LOCAL}`));
  const stop = sig => { log('signal', sig, '-> closing'); saveStateNow(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
}
module.exports = { isGeneral, isGenFollow, genBody, genLens, askGeneral, GEN_MODEL, isRelease, botsIn, logEntry, logSince, scrub, ask, mateTarget, state: () => state, sanitize, paginate, spark, timeline, wxGlyph, parseLift, routeQ, ROUTER_SYS, ROUTER_MS, ROUTER_MODEL, get lastRouterMs() { return lastRouterMs; }, parseAction, ACK_PREFIX, clientOf, nyDate, quick, nudgeKind, setCache, isTeammate, askInner, mateExtra, finalize, plainReply, newestUser,
  fuzzyName, wakeHit, lev, sweep, rotateLog, startupCheck, scopeOf, tokenOf, statusJson, isMore, cs, relay, redact, server, stripFiller, restTopic, QUICK_MAX_WORDS, takeMorePage,
  CACHE_MAX_MS, TRIPS_STALE_MS, cleanTrips, tripLook, getCache: () => cache, EVENTS_STALE_MS, WEATHER_STALE_MS, DATA_STALE_MS, SLEEP_STALE_MS, healthAge, dataUsable };

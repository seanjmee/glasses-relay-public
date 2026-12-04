// v34: router in parallel with webhook. node v34.test.js
'use strict';
const http = require('http'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const TOK = 'test-reply', CHAT = 'test-chat', SP = 18981, WP = 18982, RP = 18983, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v34-'));
let routerOut = null; const rbodies = [], hooks = [];
http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { rbodies.push(JSON.parse(b)); setTimeout(() => {
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(routerOut) } }] })); }, 600); }); }).listen(RP);
http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { const j = JSON.parse(b); hooks.push(j.text); res.end('ok');
  setTimeout(() => post('/reply/' + j.id, 'ANSWER ' + j.text, TOK), 900); }); }).listen(WP);
function post(p, body, tok, extra = {}) { return new Promise(r => { const d = JSON.stringify(body);
  const q = http.request({ host: '127.0.0.1', port: SP, path: p, method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok, ...extra } }, s => { let o = ''; s.on('data', x => o += x); s.on('end', () => r({ code: s.statusCode, body: o })); }); q.end(d); }); }
const chat = async t => { const r = await post('/v1/chat/completions', { model: 'x', messages: [{ role: 'user', content: t }] }, CHAT, { 'user-agent': 'EvenCore/1.0' }); return JSON.parse(r.body).choices[0].message.content; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); if (!c) fails++; };
const now = new Date().toISOString();
fs.writeFileSync(dir + '/cache.json', JSON.stringify({ updated: now, events: [], steps: 4000, weather: { updated: now, now: 50, high: 60, low: 40, rainPct: 80, summary: 'Rain' } }));
const sh = spawn('node', ['shim.js'], { env: { ...process.env, HTTPS_PROXY: '', https_proxy: '', SHIM_PORT: SP, REPLY_DIR: dir + '/glasses', CACHE_FILE: dir + '/cache.json', STATE_FILE: dir + '/state.json',
  REPLY_TOKEN: TOK, CHAT_TOKEN: CHAT, FEED_TOKEN: 'f', ADMIN_TOKEN: 'a', RL_PER_MIN: 1000, RL_FAIL_MAX: 1000, ALLOW_CLIENTS: 'even', TRANSCRIPT_DIR: dir + '/t', LOG_FILE: dir + '/glasses/log.jsonl',
  PUB_WAIT_MS: 5000, DEADLINE_LOCAL: 1, DEDUPE_MS: 50, OPENAI_API_KEY: 'test-key', ROUTER_URL: `http://127.0.0.1:${RP}/v1/chat/completions`,
  WEBHOOKS_JSON: JSON.stringify({ fascinus: { url: `http://127.0.0.1:${WP}/hook`, key: 'k' } }) } });
let logs = ''; sh.stdout.on('data', d => logs += d); sh.stderr.on('data', d => logs += d);
(async () => {
  await sleep(500);
  routerOut = { intent: 'weather', conf: 0.95, p: {} };
  let t0 = Date.now(), a = await chat('should I bring my brolly'), dt = Date.now() - t0;
  ok(/WEATHER/.test(a), 'router win -> weather lens', a);
  ok(hooks.includes('should I bring my brolly'), 'webhook fired in parallel (before router finished)', hooks);
  ok(dt < 900, 'answered at router speed, not webhook speed', dt);
  await sleep(1200); ok(/late answer dropped \(superseded\)/.test(logs) && !/late answer stored/.test(logs), 'webhook entry superseded, not stored as late');
  const n0 = rbodies.length; a = await chat('hey'); ok(!/ANSWER/.test(a || ''), 'superseded answer not shown later', a);
  routerOut = { intent: 'none', conf: 0.99 }; t0 = Date.now(); a = await chat('who won the game last night'); dt = Date.now() - t0;
  ok(a === 'ANSWER who won the game last night', 'router none -> webhook answer', a);
  ok(dt < 1400, 'total ~ webhook time, router not serial (900+600)', dt);
  const n1 = rbodies.length; a = await chat('tell me a long story about the history of the roman empire and why it fell so very slowly over time');
  ok(rbodies.length === n1 && /router skip long/.test(logs), '>16 words skips router', rbodies.length - n1);
  ok(/^ANSWER tell me a long/.test(a), 'long question answered by webhook', a);
  sh.kill(); console.log(fails ? fails + ' FAILED' : 'all passed'); if (fails) console.log(logs); process.exit(fails ? 1 : 0);
})();

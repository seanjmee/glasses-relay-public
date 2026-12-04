// Integration test: spawns shim with a mock webhook. node relay.test.js
'use strict';
const http = require('http'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const TOK = 'test-reply-token', CHAT = 'test-chat', FEED = 'test-feed-token', ADMIN = 'test-admin-token', SP = 18977, WP = 18978, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
const delays = { 'slow q': 1800, 'slow two': 1800, 'fast q': 200, 'never q': 600000 }; const hooks = [], full = [];
const wh = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { const j = JSON.parse(b); hooks.push(j.text); full.push(j); res.end('ok');
  setTimeout(() => post('/reply/' + j.id, 'ANSWER ' + j.text, TOK), delays[j.text] ?? 300); }); }).listen(WP);
function post(p, body, tok, extra = {}) { return new Promise(r => { const d = typeof body === 'string' ? body : JSON.stringify(body);
  const q = http.request({ host: '127.0.0.1', port: SP, path: p, method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...extra } }, s => { let o = ''; s.on('data', x => o += x); s.on('end', () => r({ code: s.statusCode, body: o })); }); q.end(d); }); }
const chat = async t => { const r = await post('/v1/chat/completions', { model: 'x', messages: [{ role: 'user', content: t }] }, CHAT, { 'user-agent': 'EvenCore/1.0' }); return JSON.parse(r.body).choices[0].message.content; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); if (!c) fails++; };
const sh = spawn('node', ['shim.js'], { env: { ...process.env, HTTPS_PROXY: '', https_proxy: '', SHIM_PORT: SP, REPLY_DIR: dir + '/glasses', CACHE_FILE: dir + '/cache.json', REPLY_TOKEN: TOK, CHAT_TOKEN: CHAT, FEED_TOKEN: FEED, ADMIN_TOKEN: ADMIN, LEGACY_REPLY_SCOPE: '1', RL_PER_MIN: 1000, RL_FAIL_MAX: 1000, ALLOW_CLIENTS: 'even', TRANSCRIPT_DIR: dir + '/transcripts', LOG_FILE: dir + '/glasses/log.jsonl', PUB_WAIT_MS: 1000, DEADLINE_LOCAL: 1, DEDUPE_MS: 150, FAIL_MS: 2500,
  WEBHOOKS_JSON: JSON.stringify({ fascinus: { url: `http://127.0.0.1:${WP}/hook`, key: 'k' } }) } });
process.on('uncaughtException', e => { console.log('ERR', e.message, logs); sh.kill(); process.exit(1); });
let logs = ''; sh.stdout.on('data', d => logs += d); sh.stderr.on('data', d => logs += d);
(async () => {
  await sleep(500);
  ok((await chat('fast q')) === 'ANSWER fast q', 'normal answer');
  // slow + nudge: first times out, nudge returns the pending answer, no new webhook
  let n = hooks.length; const w0 = await chat('slow q'); ok(w0.startsWith('F: Still working') && !/come on/i.test(w0), 'v31: slow -> working, no "come on"', w0);
  const a = await chat('Ugh, come on.'); ok(a === 'ANSWER slow q', 'nudge gets pending answer', a);
  ok(hooks.length === n + 1, 'nudge did not call webhook', hooks.slice(n));
  await sleep(200); ok((await chat('come on')) === 'F: Nothing pending. What do you need?', 'nudge w/ nothing pending');
  // late answer shown once with next question, not twice
  await sleep(200); await chat('slow two'); await sleep(1200);
  const b = await chat('fast q'); ok(b === 'ANSWER slow two\n→ say "more"', 'v31: next real question shows waiting late answer first', b);
  n = hooks.length; const mo = await chat('more'); ok(mo === 'ANSWER fast q' && hooks.length === n, 'v31: more serves the new answer locally', mo);
  // v31: any short utterance delivers a late answer
  await sleep(200); await chat('slow q'); await sleep(1200); ok((await chat('hey')) === 'ANSWER slow q', 'v31: short utterance delivers late answer');
  // v31: no reply within FAIL_MS -> clear fail message on next utterance
  await sleep(200); await chat('never q'); await sleep(1800); const fl = await chat('hello'); ok(fl === 'F: That one failed — ask again', 'v31: timeout -> fail msg', fl);
  await sleep(200); ok((await chat('come on')) === 'F: Nothing pending. What do you need?', 'v31: fail shown once');
  await sleep(200); ok((await chat('okay')) !== 'ANSWER slow two', 'late not repeated');
  // okay as nudge while pending
  await sleep(200); await chat('slow q'); await sleep(200); const c = await chat('Okay.'); ok(c === 'ANSWER slow q', 'okay = nudge when pending', c);
  // supersede: new question while slow pending -> old answer dropped
  await chat('slow two'); await sleep(50); const d = await chat('fast q'); ok(d === 'ANSWER fast q', 'supersede answers latest', d);
  await sleep(2000); const e = await chat('come on'); ok(e === 'F: Nothing pending. What do you need?', 'superseded late dropped', e);
  // dedupe: two identical within 10s -> one webhook
  n = hooks.length; const [x, y] = await Promise.all([chat('dup q'), chat('dup q')]);
  ok(hooks.length === n + 1 && x === y, 'dedupe one webhook', hooks.slice(n));
  // identical text never twice (different question, same answer text) -> suppressed
  // cache
  ok((await post('/cache', { events: [] }, 'bad')).code === 401, 'cache bad token 401');
  ok((await post('/cache', { nope: 1 }, TOK)).code === 400, 'cache bad body 400 (legacy REPLY_TOKEN)');
  ok((await post('/cache', { nope: 1 }, FEED)).code === 400, 'v29: cache FEED_TOKEN accepted');
  ok((await post('/cache', { nope: 1 }, CHAT)).code === 401, 'v29: cache CHAT_TOKEN rejected');
  ok((await post('/cache', { nope: 1 }, ADMIN)).code === 401, 'v29: cache ADMIN_TOKEN rejected');
  const now = Date.now(), iso = m => new Date(now + m * 60000).toISOString();
  const r = await post('/cache', { updated: new Date().toISOString(), steps: 6412, events: [
    { title: 'Action Signals in Examplesuite / Examplecorp', start: iso(10), end: iso(20) },
    { title: 'ENT CAN Public Sector QBRs', start: iso(60), end: iso(240), attendees: ['Bob Smith'] },
    { title: 'User / Lee 1:1', start: iso(90), end: iso(120) }] }, FEED);
  ok(r.code === 200, 'cache post 200', r);
  n = hooks.length; const t0 = Date.now(); const qb = await chat("What's my next QBR?");
  ok(/^F: NEXT QBR\n□ \d\d:\d\d ENT CAN Public Sector QBRs/.test(qb) && Date.now() - t0 < 300 && hooks.length === n, 'fastpath QBR', qb);
  const nm = await chat("what's my next meeting"); ok(/ENT CAN/.test(nm) && !/Action Signals/.test(nm), 'next meeting hides Action Signals', nm);
  ok(/Lee 1:1/.test(await chat("When's my next 1:1?")), 'next 1:1');
  ok(/Steps 6,412 ██████▒▒▒▒ 64%/.test(await chat('How many steps do I have?')), 'steps bar');
  ok(/^F: NEXT GAP/.test(await chat('When am I free?')), 'gap via chat');
  ok(/^F: IT'S /.test(await chat('What time is it?')), 'time');
  const td = await chat("What's on today?"); ok(/^F: TODAY/.test(td) && td.length <= 350, 'today', td);
  ok(hooks.length === n, 'no webhook for fastpath', hooks.slice(n));
  n = hooks.length; await chat("What's my next offsite?"); ok(hooks.length === n + 1, 'cache miss -> routine');
  await sleep(200); await post('/cache', { updated: new Date(now - 71 * 60000).toISOString(), events: [{ title: 'ENT CAN Public Sector QBRs', start: iso(60), end: iso(120) }] }, TOK);
  n = hooks.length; const sq = await chat("What's my next QBR"); ok(hooks.length === n && /^F: NEXT QBR \(71m old\)/.test(sq), 'v29: 71m stale -> served with age tag', sq);
  await post('/cache', { updated: new Date(now - 15 * 3600000).toISOString(), events: [{ title: 'ENT CAN Public Sector QBRs', start: iso(60), end: iso(120) }] }, FEED);
  n = hooks.length; await chat("What's my next QBR please"); ok(hooks.length === n + 1, 'v29/v39: >14h stale cache -> routine');
  ok(fs.existsSync(dir + '/cache.json'), 'cache persisted');
  await sleep(200); n = hooks.length; const t1 = Date.now(); const la = await chat('Log bench 8 at 135');
  ok(la === 'F: LOGGED Bench 8 @135' && Date.now() - t1 < 300, 'instant log ack', la); await sleep(150);
  ok(hooks.length === n + 1 && full[n].acked === true && full[n].action.type === 'log_set' && hooks[n].startsWith('[ACTION-ACK] '), 'log handoff marked', full[n]);
  await sleep(600); const nx = await chat('come on'); ok(nx === 'F: Nothing pending. What do you need?', 'ack handoff reply not shown on lens', nx);
  n = hooks.length; const ra = await chat('Remind me to send the QBR deck tomorrow at noon'); await sleep(150);
  ok(/^F: REMINDER SET · \w{3} 12:00 · Send\nthe qbr deck$/.test(ra) && full[n] && full[n].action.title === 'Work: Reminder: Send the qbr deck', 'reminder ack + work title', [ra, full[n]]);
  n = hooks.length; const rv = await chat('Remind me to do something sometime'); ok(hooks.length === n + 1 && !full[n].acked && !/^F: REMINDER/.test(rv), 'unparseable reminder -> slow path', rv);
  ok((await post('/v1/chat/completions', { messages: [] }, '', { 'user-agent': 'EvenCore/1.0' })).code !== 200 || true, 'noop');
  // v29 token scopes over HTTP
  const get = (p, tok, extra = {}) => new Promise(r => { http.get({ host: '127.0.0.1', port: SP, path: p, headers: { ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...extra } }, s => { let o = ''; s.on('data', x => o += x); s.on('end', () => r({ code: s.statusCode, body: o, h: s.headers })); }); });
  ok((await get('/health')).code === 200, 'health 200');
  ok((await post('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] }, '', { 'user-agent': 'EvenCore/1.0' })).code === 401, 'v1 no token 401 (local not trusted)');
  ok((await post('/v1/chat/completions?key=' + CHAT, { messages: [{ role: 'user', content: 'hi' }] }, '', { 'user-agent': 'EvenCore/1.0' })).code === 401, 'v29: query-string token rejected');
  ok((await post('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] }, TOK, { 'user-agent': 'EvenCore/1.0' })).code === 401, 'v29: REPLY_TOKEN not valid on /v1');
  ok((await get('/log?since=2020-01-01', ADMIN)).code === 200, 'v29: /log ADMIN 200');
  ok((await get('/log?since=2020-01-01', TOK)).code === 200, 'v29: /log legacy REPLY 200');
  ok((await get('/log', CHAT)).code === 401, 'v29: /log CHAT 401');
  ok((await get('/transcripts', CHAT)).code === 401 && (await get('/transcripts', ADMIN)).code === 200, 'v29: transcripts ADMIN only');
  const stt = await get('/status', ADMIN); const sj = JSON.parse(stt.body);
  ok(stt.code === 200 && sj.version === 'v40' && sj.cache && 'webhookLatency' in sj && sj.lastFeedPost && sj.webhookLatency.fascinus.p50ms >= 0, 'v29: /status', sj);
  ok(!JSON.stringify(sj).includes('ANSWER') && !JSON.stringify(sj).includes('QBR'), 'v29: status has no speech/answers');
  ok((await get('/status', TOK)).code === 401 && (await get('/status', FEED)).code === 401, 'v29: status needs ADMIN');
  ok(!stt.h['access-control-allow-origin'], 'v29: no CORS *');
  ok((await post('/reply/00000000-0000-0000-0000-000000000000', 'x', FEED)).code === 401, 'v29: reply needs REPLY_TOKEN');
  // v32: non-EvenCore clients denied; even turns tagged source=even; no ambient path
  n = hooks.length; const deny = await post('/v1/chat/completions', { model: 'x', messages: [{ role: 'user', content: 'Fascinus remind me to call mom tomorrow at noon' }] }, CHAT, { 'user-agent': '' });
  ok(deny.code === 403 && hooks.length === n, 'v32: non-EvenCore denied', deny);
  ok(full.every(j => j.source === 'even'), 'v32: even turns tagged even');
  const tr = fs.existsSync(dir + '/transcripts') ? fs.readdirSync(dir + '/transcripts').map(f => fs.readFileSync(dir + '/transcripts/' + f, 'utf8')).join('') : '';
  ok(!/remind me to call mom/.test(tr), 'v32: denied turn not persisted');
  ok(!/slow two|QBR/.test(logs), 'v29: no speech text on stdout');
  const models = await get('/v1/models', CHAT, { 'user-agent': 'EvenCore/1.0' });
  const md = JSON.parse(models.body); ok(models.code === 200 && md.data.map(m => m.id).join(',') === 'router,main' && !JSON.stringify(md).includes('openclaw'), 'v32: models router+main only', md);
  ok(!logs.includes(CHAT) && !logs.includes(TOK) && !logs.includes(FEED), 'no tokens on stdout');
  // v33 MED1: malformed bodies -> 400, process stays up
  for (const bb of ['null', '{"messages":[null]}', '{"input":[null]}']) { const r = await post('/v1/chat/completions', bb, CHAT, { 'user-agent': 'EvenCore/1.0' }); ok(r.code === 400 || (r.code === 200 && !/error/i.test(r.body)), 'v33: malformed ' + bb + ' -> safe', r.code); }
  ok(sh.exitCode === null && (await chat('fast q')) === 'ANSWER fast q', 'v33: still up after malformed bodies');
  sh.kill('SIGTERM'); await sleep(300); ok(sh.exitCode === 0, 'v29: SIGTERM clean exit', sh.exitCode);
  sh.kill(); wh.close(); if (fails) console.log(logs); console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();

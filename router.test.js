// v17 router with a mocked model. node router.test.js
'use strict';
const http = require('http');
let next = {}, bodies = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { bodies.push(JSON.parse(b)); const n = next;
  setTimeout(() => { if (n.status) { res.writeHead(n.status); return res.end('err'); } res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: typeof n.out === 'string' ? n.out : JSON.stringify(n.out) } }] })); }, n.delay || 20); }); }).listen(18990);
Object.assign(process.env, { OPENAI_API_KEY: 'test-key', ROUTER_URL: 'http://127.0.0.1:18990/v1/chat/completions', CACHE_FILE: '/tmp/router-test-cache.json', STATE_FILE: '/tmp/shim-rt-state.json' });
const { routeQ, setCache, ROUTER_MS, ROUTER_MODEL } = require('./shim.js');
let bad = 0; const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const SECRET = 'CACHE-SECRET-EVENT';
(async () => {
  const now = new Date(); setCache({ updated: now.toISOString(), events: [{ title: SECRET, start: new Date(Date.now() + 36e5).toISOString() }],
    weather: { updated: now.toISOString(), now: 50, high: 60, low: 40, rainPct: 80, summary: 'Rain' }, steps: 4000 });
  next = { out: { intent: 'weather', conf: 0.95, p: {} } }; let r = await routeQ('should I bring my brolly'); ok(r && /SPRINGFIELD WEATHER/.test(r.quick), 'weather via router', r);
  const b = bodies.at(-1); ok(b.temperature === 0 && b.max_tokens === 60 && b.response_format.type === 'json_object' && b.messages.length === 2, 'strict request shape', b);
  ok(!JSON.stringify(bodies).includes(SECRET) && !JSON.stringify(bodies).includes('4000') && b.messages[1].content === 'should I bring my brolly', 'only question text sent');
  next = { out: { intent: 'steps', conf: 0.5 } }; ok(await routeQ('hmm walking') === null, 'low confidence -> slow');
  next = { out: { intent: 'none', conf: 0.99 } }; ok(await routeQ('who won the game') === null, 'none -> slow');
  next = { out: { intent: 'hack', conf: 0.99 } }; ok(await routeQ('x') === null, 'unknown intent -> slow');
  next = { out: 'not json' }; ok(await routeQ('x y') === null, 'bad JSON -> slow');
  next = { status: 500 }; ok(await routeQ('x z') === null, 'HTTP error -> slow');
  ok(ROUTER_MS === 1500 && ROUTER_MODEL === 'gpt-4o-mini', 'v34: router defaults 1500ms + gpt-4o-mini', { ROUTER_MS, ROUTER_MODEL });
  next = { delay: 50, out: { intent: 'weather', conf: 0.95 } }; r = await routeQ('latency probe unique');
  const S = require('./shim.js');
  ok(r && S.lastRouterMs > 0 && S.lastRouterMs < 500, 'v30: router latency_ms recorded on success', S.lastRouterMs);
  next = { delay: 2200, out: { intent: 'weather', conf: 1 } }; let t = Date.now(); r = await routeQ('slow one'); const elapsed = Date.now() - t;
  ok(r === null && elapsed >= 1400 && elapsed < 1750, 'v30: timeout ~1500ms -> slow', elapsed);
  ok(S.lastRouterMs >= 1400 && S.lastRouterMs < 1750, 'v30: timeout latency_ms recorded', S.lastRouterMs);
  next = { out: { intent: 'sleep', conf: 0.9 } }; ok(await routeQ('how rested am I') === null, 'intent but missing cache field -> slow');
  next = { out: { intent: 'reminder', conf: 0.9, p: { thing: 'call the dentist', when: 'in 2 hours' } } }; r = await routeQ('ping me about the dentist in a couple hours');
  ok(r && /^F: REMINDER SET · \w{3} \d\d:\d\d · Call the dentist$/.test(r.act.ack), 'reminder params -> action', r);
  next = { out: { intent: 'reminder', conf: 0.9, p: { thing: 'dentist', when: 'sometime' } } }; ok(await routeQ('dentist later maybe') === null, 'reminder unparseable time -> slow');
  next = { out: { intent: 'log_set', conf: 0.9, p: { exercise: 'bench', reps: 8, weight: 135 } } }; r = await routeQ('put down 135 on bench, eight reps');
  ok(r && r.act.ack === 'F: LOGGED Bench 8 @135', 'log_set params -> action', r);
  next = { out: { intent: 'log_set', conf: 0.9, p: { exercise: 'zumba', reps: 8, weight: 135 } } }; ok(await routeQ('zumba 8') === null, 'log_set unknown lift -> slow');
  setCache({ updated: new Date(Date.now() - 6 * 3600000).toISOString(), events: [], weather: { now: 50 } });
  next = { out: { intent: 'weather', conf: 0.99 } }; ok(await routeQ('brolly?') === null, 'v38: weather >5h stale -> slow');
  delete process.env.OPENAI_API_KEY;
  setCache({ news: { items: ['Midterm polls open'], asOf: now.toISOString() } });
  next = { out: { intent: 'news', conf: 0.9, p: {} } }; let rn = await routeQ("what's going on in the world"); ok(rn && /^F: NEWS\n1\. Midterm/.test(rn.quick), 'news via router', rn);
  { const n0 = bodies.length; next = { out: { intent: 'none', conf: 0.99 } }; await routeQ('cache me please'); await routeQ('Cache me, please!'); ok(bodies.length === n0 + 1, 'v29: router verdict cached by normQ'); }
  srv.close();
  console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
})();

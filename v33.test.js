// v33: parseAction before quick; newestUser hardening; FEED/ADMIN required. node v33.test.js
'use strict';
const T = Date.parse('2026-11-03T16:00:00Z'), R = Date; // Tue 11:00 ET
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
Object.assign(process.env, { CACHE_FILE: '/tmp/v33-test-cache.json', STATE_FILE: '/tmp/v33-test-state.json', ROUTER_OFF: '1', WEBHOOKS_JSON: '{}',
  REPLY_TOKEN: 'rt-x', CHAT_TOKEN: 'ct-x', FEED_TOKEN: '', ADMIN_TOKEN: '' });
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
S.setCache({ updated: new R(T).toISOString(), events: [{ title: 'QBR', start: '2026-11-04T14:00:00Z', end: '2026-11-04T15:00:00Z' }], steps: 5217,
  weather: { updated: new R(T).toISOString(), now: 50, high: 60, low: 40, rainPct: 70, summary: 'Rain' }, emails: [{ from: 'Bob', why: 'Approve deck' }],
  workout: { date: '2026-11-03', name: 'Lower A', lifts: [{ name: 'Squat', last: '190x8' }] } });
const P = ['remind me to check the weather before I leave', 'remind me tomorrow morning to send the deck', 'remind me at 3 to clear my inbox', 'remind me to log my workout'];
(async () => {
  for (const p of P) {
    ok(S.quick(p) != null, 'precondition: quick would match: ' + p, null);
    const act = S.parseAction(p), a = await S.ask('fascinus', p, 500, { client: 'even' });
    if (act) ok(/^F: REMINDER SET/.test(a || ''), 'timed -> parseAction + reminder ack: ' + p, a);
    else ok(!/WEATHER|LOWER A|INBOX|MORNING|Squat/i.test(a || ''), 'untimed -> bot (no cache lens): ' + p, a);
  }
  for (const b of [null, undefined, {}, 5, 'x', { messages: [null] }, { input: [null] }, { messages: [null, { role: 'user', content: 'hi' }] }]) {
    let r, e; try { r = S.newestUser(b); } catch (x) { e = x; }
    ok(!e && (r === '' || r === 'hi'), 'newestUser safe: ' + JSON.stringify(b), e && e.message);
  }
  ok(/FEED_TOKEN, ADMIN_TOKEN/.test(S.startupCheck('0.0.0.0') || ''), 'public bind requires FEED/ADMIN', S.startupCheck('0.0.0.0'));
  ok(S.startupCheck('127.0.0.1') === null, 'loopback lenient');
  console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
})();

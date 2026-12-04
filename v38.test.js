// v38: stretched stale windows for 4h weekday refreshes. node v38.test.js
'use strict';
const fs = require('fs');
const T0 = Date.parse('2026-11-05T12:00:00Z'); // Thu 7:00 AM ET
const R = Date;
let NOW = T0;
global.Date = class extends R {
  constructor(...a) { super(...(a.length ? a : [NOW])); }
  static now() { return NOW; }
};
Object.assign(process.env, { CACHE_FILE: '/tmp/v38-cache.json', STATE_FILE: '/tmp/v38-state.json', ROUTER_OFF: '1', WEBHOOKS_JSON: '{}' });
try { fs.unlinkSync('/tmp/v38-cache.json'); } catch {}
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };

ok(S.WEATHER_STALE_MS === 5 * 3600000, 'weather stale 5h');
ok(S.DATA_STALE_MS === 6 * 3600000, 'data stale 6h');
ok(S.SLEEP_STALE_MS === 16 * 3600000, 'sleep stale 16h');
ok(S.EVENTS_STALE_MS === 14 * 3600000, 'events stale 14h (v39)');

function seed(at, extra = {}) {
  NOW = at;
  const today = S.nyDate(new Date(at));
  S.setCache({
    updated: new R(at).toISOString(),
    events: [{ title: 'QBR', start: new R(at + 3 * 3600000).toISOString(), end: new R(at + 4 * 3600000).toISOString() }],
    steps: 3200, sleep: { minutes: 400 },
    weather: { updated: new R(at).toISOString(), now: 55, high: 62, low: 44, rainPct: 20, summary: 'Cloudy' },
    emails: [{ from: 'Bob', subject: 'Deck', why: 'Approve' }],
    workouts: [{ date: today, name: 'Upper B' }, { date: S.nyDate(new Date(at + 864e5)), name: 'Lower B' }],
    workout: { date: today, name: 'Upper B', lifts: [{ name: 'Bench', last: '5x185' }] },
    ...extra
  });
}

function atAge(base, ms) { NOW = base + ms; }

const refresh = T0; // 7 AM ET
seed(refresh);

// --- 2.5h after 7 AM refresh (9:30 AM) ---
atAge(refresh, 2.5 * 3600000);
let r;
r = S.quick('weather'); ok(/^F: SPRINGFIELD WEATHER \(2h30 old\)/.test(r), '2.5h weather age tag', r);
r = S.quick('steps'); ok(/^F: STEPS TODAY \(2h30 old\)/.test(r) && /3,200/.test(r), '2.5h steps age tag', r);
r = S.quick('sleep'); ok(/^F: SLEEP \(2h30 old\)/.test(r), '2.5h sleep age tag', r);
r = S.quick('emails'); ok(/^F: NEEDS YOU \(2h30 old\)/.test(r), '2.5h emails age tag', r);
r = S.quick('upcoming workouts'); ok(/^F: UPCOMING WORKOUTS \(2h30 old\)/.test(r), '2.5h workouts age tag', r);
r = S.quick("what's on today"); ok(/^F: TODAY \(2h30 old\)/.test(r) || /^F: TODAY\n/.test(r), '2.5h calendar local', r);

// --- 4.25h after 7 AM (11:15 AM) — still inside 5h weather / 6h data ---
atAge(refresh, 4.25 * 3600000);
r = S.quick('weather'); ok(/^F: SPRINGFIELD WEATHER \(4h15 old\)/.test(r), '4.25h weather still local', r);
r = S.quick('steps'); ok(/^F: STEPS TODAY \(4h15 old\)/.test(r), '4.25h steps still local', r);
r = S.quick('sleep'); ok(/^F: SLEEP \(4h15 old\)/.test(r), '4.25h sleep still local', r);
r = S.quick('what needs me'); ok(/^F: NEEDS YOU \(4h15 old\)/.test(r), '4.25h emails still local', r);
r = S.quick('next workouts'); ok(/^F: UPCOMING WORKOUTS \(4h15 old\)/.test(r), '4.25h workouts still local', r);
r = S.quick("what's on today"); ok(/^F: TODAY/.test(r || ''), '4.25h calendar still local', r);

// --- past outer ceilings ---
atAge(refresh, 5.5 * 3600000); // >5h weather
ok(S.quick('weather') === null, '5.5h weather -> slow');
r = S.quick('steps'); ok(/^F: STEPS TODAY/.test(r), '5.5h steps still in 6h window', r);
atAge(refresh, 6.5 * 3600000); // >6h data/events
ok(S.quick('steps') === null, '6.5h steps -> slow');
ok(S.quick('emails') === null, '6.5h emails -> slow');
ok(S.quick('upcoming workouts') === null, '6.5h workouts -> slow');
r = S.quick("what's on today"); ok(/^F: TODAY \(6h30 old\)/.test(r), '6.5h calendar still local (v39 14h window)', r);
// sleep still OK at 6.5h (<16h)
r = S.quick('sleep'); ok(/^F: SLEEP/.test(r), '6.5h sleep still local (16h window)', r);
atAge(refresh, 17 * 3600000);
ok(S.quick('sleep') === null, '17h sleep -> slow');

// --- midnight guard: 11pm cache, ask at 1am next day (2h old, <6h) ---
const eve = Date.parse('2026-11-06T04:00:00Z'); // Thu 11:00 PM ET
seed(eve, { steps: 9999 });
const night = Date.parse('2026-11-06T06:00:00Z'); // Fri 1:00 AM ET
NOW = night;
r = S.quick('steps'); ok(/0 steps yet today/.test(r) && !/9,999/.test(r), 'midnight: yesterday steps not "today" (v39 instant 0 yet)', r);
// sleep from last night still OK within 16h
r = S.quick('sleep'); ok(/^F: SLEEP/.test(r), 'midnight: sleep still served', r);

// --- health-only merge refreshes health freshness without touching updated ---
seed(refresh);
atAge(refresh, 4 * 3600000);
const before = JSON.parse(fs.readFileSync('/tmp/v38-cache.json', 'utf8'));
const n = S.setCache({ steps: 5000, sleep: { minutes: 410 }, day: S.nyDate(new Date(NOW)) });
const after = JSON.parse(fs.readFileSync('/tmp/v38-cache.json', 'utf8'));
ok(after.updated === before.updated && after.healthUpdated && after.healthUpdated !== before.updated && after.steps === 5000 && after.stepsDay === S.nyDate(new Date(NOW)), 'health merge sets healthUpdated+stepsDay, keeps updated', after);
r = S.quick('steps');
ok(/^F: STEPS TODAY\nSteps 5,000/.test(r) && !/\(old\)|\(\d/.test(r.split('\n')[0]), 'fresh health merge -> no stale tag', r);

console.log(bad ? bad + ' FAILED' : 'all passed');
process.exit(bad ? 1 : 0);

// v36: time lookups + health merge. node v36.test.js
'use strict';
const T = Date.parse('2026-11-03T16:00:00Z'), R = Date; // Tue 11:00 ET
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
Object.assign(process.env, { CACHE_FILE: '/tmp/v36-cache.json', STATE_FILE: '/tmp/v36-state.json', ROUTER_OFF: '1' });
try { require('fs').unlinkSync('/tmp/v36-cache.json'); } catch {}
const S = require('./shim.js'), fs = require('fs'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const iso = s => new R(s).toISOString();
const evs = [{ title: 'Standup', start: iso('2026-11-03T14:00:00Z'), end: iso('2026-11-03T14:30:00Z') },
  { title: 'QBR', start: iso('2026-11-03T20:00:00Z'), end: iso('2026-11-03T21:00:00Z'), location: '1 Main St, Springfield', travelMin: 20 },
  { title: 'Sync', start: iso('2026-11-03T21:30:00Z'), end: iso('2026-11-03T22:00:00Z'), location: 'https://zoom.us/j/1' }];
S.setCache({ updated: new R(T).toISOString(), events: evs, steps: 100 });
const Q = t => S.quick(t) || ''; const show = t => { const r = Q(t); console.log('  ' + t + ' => ' + JSON.stringify(r)); return r; };
ok(/^F: COUNTDOWN\n□ 15:00 QBR\nIn 4h$/.test(show('how long until my 3pm')), 'until 3pm matches event');
ok(/^F: COUNTDOWN\n□ 15:00 QBR\nIn 4h$/.test(show('how long until 3')), 'bare 3 -> 15:00');
ok(/^F: COUNTDOWN\n□ 16:30 Sync\nIn 5h 30m$/.test(show('countdown to 4:30')), 'countdown 4:30');
ok(/^F: COUNTDOWN\n□ 09:00 tomorrow\nIn 22h$/.test(show('how long until 9am')), 'past -> tomorrow');
ok(/^F: UNTIL NEXT\n□ 15:00 QBR\nIn 4h$/.test(show('how long until my next meeting')) && /UNTIL NEXT/.test(Q('time until next')), 'until next');
ok(/^F: AT 15:00\n□ 15:00 QBR$/.test(show("what's at 3")), "what's at 3");
ok(/^F: AT 16:30\n□ 16:30 Sync$/.test(show('anything at 4:30')), 'anything at 4:30');
ok(/^F: AT 14:00\nNothing at 14:00$/.test(show("what's at 2")), 'nothing at 2');
ok(/AT 15:00/.test(Q('what do I have at 3pm')), 'what do I have at 3pm');
ok(/^F: WHERE NEXT\n□ 15:00 QBR\n@ 1 Main St, Springfield\n→ Leave 14:40, in 3h 40m · 20m$/.test(show("where's my next")), "where's my next");
ok(/WHERE NEXT/.test(Q('where is my next meeting')) && /WHERE NEXT/.test(Q('where am I going next')), 'where variants');
ok(/NEXT MEETING/.test(Q("what's next")), "plain what's next unchanged");
// health-only merge
const n = S.setCache({ steps: 5000, stepsWeek: [1000, 2000, 3000, 'x'], sleep: { minutes: 400 }, sleepWeek: [400, 410, 420] });
const c = JSON.parse(fs.readFileSync('/tmp/v36-cache.json', 'utf8'));
ok(n === 3 && c.events.length === 3 && c.updated === new R(T).toISOString() && c.steps === 5000 && c.stepsWeek.length === 3 && c.sleep.minutes === 400, 'health merge keeps events/updated', c);
ok(/Week/.test(Q('steps')), 'steps shows week after merge');
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);

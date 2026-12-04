// v35: weekly sparklines + day bar. node v35.test.js
'use strict';
const T = Date.parse('2026-11-03T20:00:00Z'), R = Date; // Tue 15:00 ET
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
Object.assign(process.env, { CACHE_FILE: '/tmp/v35-cache.json', STATE_FILE: '/tmp/v35-state.json', ROUTER_OFF: '1' });
try { require('fs').unlinkSync('/tmp/v35-cache.json'); } catch {}
const S = require('./shim.js'), { execFileSync } = require('child_process'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const base = { updated: new R(T).toISOString(), events: [], steps: 6000, sleep: { minutes: 400 } };
S.setCache(base);
let r = S.quick('steps'); ok(/Steps 6,000/.test(r) && !/Week/.test(r), 'no week -> no spark', r);
S.setCache({ ...base, stepsWeek: [8000, 9000, 'x', 12000, 7000, 10000, 11000, 9500, 6000], sleepWeek: [380, 420, 450, 400] });
const c = JSON.parse(require('fs').readFileSync('/tmp/v35-cache.json', 'utf8'));
ok(c.stepsWeek.length === 7 && c.stepsWeek.every(Number.isFinite) && c.sleepWeek.length === 4, 'setCache stores clean week arrays', c.stepsWeek);
r = S.quick('steps this week'); ok(/Steps 6,000 .*\nWeek [▁-█]{7}  avg \d+\.\dk/.test(r), 'steps week spark', r); console.log(r);
r = S.quick('how have I been sleeping'); ok(/Sleep 6h40 .*\nWeek [▁-█]{4}  avg 6h53/.test(r), 'sleep week spark', r); console.log(r);
ok(/Week/.test(S.quick('weekly steps') || '') && /Week/.test(S.quick('how are my steps') || '') && /Week/.test(S.quick('sleep this week') || ''), 'synonyms');
S.setCache({ ...base, stepsWeek: [1, 2] }); ok(!/Week/.test(S.quick('steps')), '<3 points -> no spark');
S.setCache({ ...base, news: undefined }); S.setCache({ updated: base.updated, events: [], steps: 1, stepsWeek: [1, 2, 3] }); S.setCache({ news: { items: ['x'], asOf: base.updated } });
ok((JSON.parse(require('fs').readFileSync('/tmp/v35-cache.json', 'utf8')).stepsWeek || []).length === 3, 'week preserved across news merge');
r = S.quick('what time is it'); ok(/^F: IT'S .*\n.*\n[█▒]{10} day 50%$/.test(r), 'day bar at 3pm', r); console.log(r);
const o = JSON.parse(execFileSync('python3', ['oura_cache.py'], { encoding: 'utf8' })); ok(o.day && Array.isArray(o.stepsWeek) && Array.isArray(o.sleepWeek), 'oura_cache.py smoke');
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);

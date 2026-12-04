// Gap test with a fixed clock (Tue 2026-11-03 11:00 ET). node gap.test.js
'use strict';
const T = Date.parse('2026-11-03T16:00:00Z'), R = Date;
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
process.env.CACHE_FILE = '/tmp/gap-test-cache.json'; process.env.STATE_FILE = '/tmp/shim-gt-state.json';
const { quick, setCache } = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const at = h => new R(Date.parse('2026-11-03T00:00:00Z') + (h + 5) * 36e5).toISOString();
setCache({ updated: new R(T).toISOString(), events: [{ title: 'A', start: at(10.5), end: at(12) }, { title: 'B', start: at(12), end: at(14) }, { title: 'C', start: at(15), end: at(16) }] });
let r = quick('when am I free'); ok(r === 'F: NEXT GAP\n14:00-15:00 · 60m free\nIn 3h\nThen 15:00 C', 'gap 14-15', r);
setCache({ updated: new R(T).toISOString(), events: [{ title: 'A', start: at(10), end: at(18) }] }); ok(/No free time before 18:00/.test(quick('free time')), 'no gap');
setCache({ updated: new R(T).toISOString(), events: [{ title: 'A', start: at(13), end: at(14) }] }); r = quick('next gap'); ok(/^F: NEXT GAP\n11:00-13:00 · 120m free\nFree now/.test(r), 'free now', r);
process.exit(bad ? 1 : 0);

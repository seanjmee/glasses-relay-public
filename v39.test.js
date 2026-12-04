// v39: post-midnight steps, 14h calendar window, cached trips. node v39.test.js
'use strict';
const fs = require('fs');
const R = Date; let NOW = R.parse('2026-11-06T00:00:00Z'); // Thu 7:00 PM ET
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
Object.assign(process.env, { CACHE_FILE: '/tmp/v39-cache.json', STATE_FILE: '/tmp/v39-state.json', ROUTER_OFF: '1', WEBHOOKS_JSON: '{}' });
try { fs.unlinkSync('/tmp/v39-cache.json'); } catch {}
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const at = iso => { NOW = R.parse(iso); process.env.TEST_NOW_MS = String(NOW); };
const Q = u => S.quick(u);
ok(S.EVENTS_STALE_MS === 14 * 3600000, 'events stale 14h');
ok(S.TRIPS_STALE_MS === 7 * 864e5, 'trips stale 7d');
// Thu 7:00 PM ET evening refresh with today+tomorrow events; steps for Thu
at('2026-11-06T00:00:00Z');
S.setCache({ updated: new R(NOW).toISOString(), day: '2026-11-05', steps: 8123, stepsWeek: [7000, 9000, 8000, 10000, 6000, 8500, 8123],
  events: [{ title: 'Thu late call', start: '2026-11-05T19:30:00-05:00', end: '2026-11-05T20:00:00-05:00' },
    { title: 'Acme Corp Leadership Sync', start: '2026-11-06T09:00:00-05:00', end: '2026-11-06T09:45:00-05:00', attendees: ['Taylor'] },
    { title: 'SE Team Meeting', start: '2026-11-06T10:00:00-05:00', end: '2026-11-06T11:00:00-05:00' },
    { title: 'QBRs', start: '2026-11-06T12:30:00-05:00', end: '2026-11-06T16:00:00-05:00' }] });
let r = Q('how many steps so far today'); ok(/Steps today/i.test(r) && /8,123/.test(r), 'evening steps today', r);
// 1:30 AM Fri
at('2026-11-06T06:30:00Z');
r = Q("what's my morning look like"); ok(/THIS MORNING/.test(r) && /Acme Corp/.test(r) && /6h30 old/.test(r), '1:30am morning = Fri (today)', r);
r = Q("what's my first meeting"); ok(/FIRST THIS MORNING/.test(r) && /09:00 Acme Corp/.test(r), '1:30am first meeting', r);
r = Q("what's on today"); ok(/TODAY/.test(r) && /SE Team/.test(r) && !/Thu late/.test(r), '1:30am schedule today', r);
r = Q("what's my next meeting"); ok(/Acme Corp/.test(r), '1:30am next meeting', r);
r = Q('how many steps have I done so far today'); ok(/STEPS TODAY/.test(r) && /0 steps yet today/.test(r) && /Oura not synced/.test(r) && /Week [▁-█]{7}/.test(r) && !/8,123/.test(r), '1:30am steps -> instant 0 yet', r);
r = Q('step count'); ok(/0 steps yet/.test(r), 'step count synonym', r);
r = Q('how many steps did I get yesterday'); ok(/STEPS YESTERDAY/.test(r) && /8,123/.test(r), 'yesterday exact', r);
r = Q('steps on tuesday'); ok(r === null, 'past weekday -> slow', r);
// 6:30 AM Fri
at('2026-11-06T11:30:00Z');
r = Q("what's my first meeting"); ok(/FIRST THIS MORNING/.test(r) && /Acme Corp/.test(r) && /11h30 old/.test(r), '6:30am first meeting', r);
r = Q('what is at 10am'); ok(/SE Team/.test(r), '6:30am what at 10', r);
// 9:30 AM Fri: 14.5h old -> slow path
at('2026-11-06T14:30:00Z'); r = Q("what's on today"); ok(r === null, '14.5h -> slow', r);
// 7am refresh pushes steps 0 for today
at('2026-11-06T12:00:00Z'); S.setCache({ day: '2026-11-06', steps: 0, stepsWeek: [7000, 9000, 8000, 10000, 6000, 8500, 8123] });
r = Q('how many steps'); ok(/STEPS TODAY/.test(r) && /Steps 0 /.test(r) && !/yet/.test(r), 'steps 0 today shown', r);
// trips
ok(S.getCache().trips === undefined, 'no trips yet');
const TR = [
  { city: 'ExampleCity', aliases: ['example region', 'exr', 'abc', 'conference'], startDate: '2026-11-11', endDate: '2026-11-13', out: 'XX1234 Wed 9:35a BOS-ABC (EX1234)', back: 'XX5678 Fri 5:25p ABC-BOS (EX5678)', hotel: 'Hotel X ExampleCity', note: 'Example Conference Thu 9a-9p' },
  { city: 'MTC', aliases: ['metro city', 'mtc', 'manhattan'], startDate: '2026-11-09', endDate: '2026-11-10', dates: 'Mon Nov 9–Tue Nov 10', out: 'Amtrak Mon 6:25a BOS-NYP (EX9ABC1)', back: 'Amtrak Tue 7:00p NYP-BOS (EX9ABC1)', stay: 'Example Hotel Downtown (EXHOTEL99)', purpose: 'Example QBRs Tue 9a · 123 Example St' },
  { city: 'ExampleResort', aliases: ['example resort', 'example mountain', 'resort'], startDate: '2026-12-06', endDate: '2026-12-11', hotel: 'Example Resort Hotel', note: 'Offsite Dec 6-9 · Family joins Dec 9' },
  { city: 'Old', startDate: '2026-10-01', endDate: '2026-11-05' }, { bad: 1 }];
S.setCache({ trips: TR });
const C = S.getCache(); ok(C.trips.length === 4 && C.trips[0].city === 'Old' && C.trips[2].city === 'ExampleCity' && C.tripsUpdated && C.steps === 0 && C.events.length === 4, 'trips-only merge keeps rest', C.trips.map(t => t.city));
ok(C.trips[1].hotel.startsWith('Example') && C.trips[1].dates === 'Mon Nov 9-Tue Nov 10', 'aliases + sanitize', C.trips[1]);
r = Q('my Metro City trip next week'); ok(/MTC · MON NOV 9-TUE NOV 10/.test(r) && /□ Out Amtrak/.test(r) && /□ Hotel Example/.test(r) && !/ExampleCity/i.test(r), 'NY trip card', r);
r = Q('where am I staying in ExampleCity'); ok(/EXAMPLECITY/.test(r) && /\n□ Hotel Hotel X/.test(r), 'hotel first', r);
r = Q('flight to examplecity'); ok(/\n□ Out XX1234/.test(r), 'flight card', r);
r = Q('what trips do I have coming up'); ok(/UPCOMING TRIPS/.test(r) && /□ MTC/.test(r) && /□ ExampleCity/.test(r) && /□ ExampleReso/.test(r) && !/Old/.test(r), 'upcoming list (ended dropped)', r);
r = Q('trips next week'); ok(/TRIPS NEXT WEEK/.test(r) && /MTC/.test(r) && /ExampleCity/.test(r) && !/ExampleResort/.test(r), 'next week window', r);
r = Q('next trip'); ok(/NEXT: MTC/.test(r), 'next trip', r);
r = Q('EXR trip'); ok(/EXAMPLECITY/.test(r), 'alias exr', r);
r = Q('example resort'); ok(/EXAMPLERESORT · DEC 6-11/.test(r), 'bare alias', r);
ok(Q('my London trip') === null, 'unknown city -> slow');
ok(Q('flight to Chicago') === null, 'unknown flight -> slow');
ok(Q('book a hotel in MTC') == null || !/F: MTC/.test(Q('book a hotel in MTC')), 'book not hijacked');
ok(!/F: EXAMPLECITY/.test(String(Q('email Alice about ExampleCity trip'))), 'email not hijacked');
ok(S.parseAction('remind me before my ExampleCity flight') === null && !/F: EXAMPLECITY/.test(String(Q('remind me before my ExampleCity flight'))), 'remind not hijacked');
ok(!/TRIP/.test(String(Q("what's my training plan"))), 'training not trip');
// 4-line card pages via finalize extra
S.quick('my mtc trip'); 
const f = S.finalize(S.quick('my mtc trip'), { topic: 'trips', extra: null });
// full POST without trips keeps trips
S.setCache({ updated: new R(NOW).toISOString(), events: [] }); ok(S.getCache().trips.length === 4, 'full POST preserves trips');
// stale 8 days -> slow
NOW += 8 * 864e5; process.env.TEST_NOW_MS = String(NOW); ok(Q('next trip') === null, 'trips >7d stale -> slow');
// after end: MTC drops Nov 11
NOW = R.parse('2026-11-11T14:00:00Z'); process.env.TEST_NOW_MS = String(NOW); S.setCache({ trips: TR });
r = Q('upcoming trips'); ok(!/MTC/.test(r) && /ExampleCity · Nov 11-13/.test(r), 'MTC dropped after end', r);
r = Q('my examplecity trip'); ok(/· NOW/.test(r), 'live trip tag', r);
console.log(bad ? bad + ' FAILED' : 'ALL PASS'); process.exit(bad ? 1 : 0);

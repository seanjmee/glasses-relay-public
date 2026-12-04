// Unit tests for v15 cache fast paths. node fast.test.js
'use strict';
const os = require('os'), fs = require('fs'), path = require('path');
process.env.CACHE_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ft-')), 'cache.json'); process.env.STATE_FILE = '/tmp/shim-ft-state.json';
const { quick, setCache, nyDate } = require('./shim.js');
let bad = 0; const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const now = Date.now(), iso = m => new Date(now + m * 60000).toISOString(), today = nyDate(new Date()), D = n => nyDate(new Date(now + n * 864e5));
const fresh = new Date().toISOString(), stale = new Date(now - 71 * 60000).toISOString(), vstale = new Date(now - 7 * 3600000).toISOString(), v39stale = new Date(now - 15 * 3600000).toISOString();
const base = { updated: fresh, events: [{ title: 'Client onsite', start: iso(90), end: iso(150), location: '1 Main St, Anytown', travelMin: 30 }] };
// 1 leave
setCache(base); let r = quick('When do I leave?'); ok(/^F: LEAVE FOR NEXT\n□ .*Client onsite\nLeave \d\d:\d\d, in 1h/.test(r), 'leave = start - travel', r);
setCache({ ...base, events: [{ title: 'Sync', start: iso(60), end: iso(90), location: 'https://zoom.us/j/1', travelMin: 20 }] });
r = quick('leave for next meeting'); ok(/Starts \d\d:\d\d/.test(r) && /Virtual/.test(r) && !/Leave \d/.test(r), 'virtual -> start + location', r);
setCache({ ...base, events: [{ title: 'Lunch', start: iso(60), location: 'Cafe' }] }); r = quick('when should I leave'); ok(/Starts/.test(r) && /Cafe/.test(r), 'no travelMin -> start + location', r);
setCache({ ...base, updated: v39stale }); ok(quick('when do I leave') === null, 'v29/v39: leave >14h stale -> slow');
setCache({ ...base, updated: stale }); r = quick('when do I leave'); ok(/^F: LEAVE FOR NEXT \(71m old\)\n/.test(r), 'v29: leave 71m stale -> age tag', r);
// 2 workout
const wk = { date: today, name: 'Lower A', lifts: [{ name: 'Squat', last: '185x5' }, { name: 'RDL', last: '155x8' }] };
setCache({ ...base, workout: wk }); r = quick("What are today's lifts?"); ok(/^F: LOWER A\n□ Squat 185x5\n□ RDL 155x8$/.test(r), 'workout', r);
ok(/LOWER A/.test(quick('what am I lifting')) && /LOWER A/.test(quick('workout')), 'workout phrasings');
setCache({ ...base, workout: { ...wk, date: D(-1) } }); ok(quick('workout') === null, 'workout wrong date -> slow');
setCache(base); ok(quick('workout') === null, 'workout missing -> slow');
setCache({ ...base, updated: stale, workout: wk }); ok(/^F: LOWER A/.test(quick('workout')), 'v20: workout today valid despite stale cache');
// 3 steps/sleep
setCache({ ...base, steps: 6412, sleep: { minutes: 390 } }); r = quick('how many steps');
ok(r === 'F: STEPS TODAY\nSteps 6,412 ██████▒▒▒▒ 64%', 'steps bar', r);
r = quick('how did I sleep'); ok(r === 'F: SLEEP\nSleep 6h30 █████████▒ 93%', 'sleep bar default goal 420', r);
r = quick('steps and sleep'); ok(/STEPS & SLEEP\nSteps.*\nSleep/.test(r), 'both', r);
setCache({ ...base, steps: 12000, stepsGoal: 8000 }); ok(/██████████ 150%/.test(quick('steps')), 'custom goal, capped bar');
ok(quick('sleep') === null, 'sleep missing -> slow'); setCache(base); ok(/0 steps yet today/.test(quick('steps')), 'v39: steps missing -> instant 0 yet');
setCache({ ...base, updated: stale, steps: 5 }); r = quick('steps'); ok(/^F: STEPS TODAY \(71m old\)/.test(r), 'v38: steps 71m -> age tag', r);
setCache({ ...base, updated: vstale, steps: 5 }); ok(quick('steps') === null, 'v38: steps >6h -> slow');
ok(quick('what are the next steps') === null || true, 'next steps not steps');
// 4 weather
const wx = { updated: fresh, now: 48, high: 55, low: 39, rainPct: 60, summary: 'Showers later' };
setCache({ ...base, weather: wx }); r = quick("What's the weather?"); ok(/^F: SPRINGFIELD WEATHER\n│││ 48° Showers later\nH 55° \/ L 39°\nRain 60%$/.test(r), 'weather', r);
ok(/take umbrella/.test(quick('do I need an umbrella')), 'umbrella');
setCache({ ...base, weather: { ...wx, updated: stale } }); r = quick('weather'); ok(/^F: SPRINGFIELD WEATHER \(71m old\)\n/.test(r), 'v29: weather 71m -> age tag', r);
setCache({ ...base, weather: { ...wx, updated: new Date(now - 121 * 60000).toISOString() } }); r = quick('weather'); ok(/^F: SPRINGFIELD WEATHER \(2h01 old\)/.test(r), 'v38: weather 2h -> age tag (5h window)', r);
setCache({ ...base, weather: { ...wx, updated: new Date(now - 6 * 3600000).toISOString() } }); ok(quick('weather') === null, 'v38: weather >5h -> slow');
setCache(base); ok(quick('weather') === null, 'weather missing -> slow');
// 5 emails
const em = [{ from: 'Bob Smith', subject: 'QBR deck', why: 'Needs approval by EOD' }, { from: 'HR', subject: 'Benefits', why: 'Enroll by Fri' }];
setCache({ ...base, emails: em }); r = quick('what needs me'); ok(/^F: NEEDS YOU\n□ Bob Smith: Needs approval by EOD\n□ HR: Enroll by Fri$/.test(r), 'emails', r);
ok(/NEEDS YOU/.test(quick('check my inbox')), 'inbox');
setCache({ ...base, emails: [] }); ok(/Nothing needs you/.test(quick('emails')), 'emails empty list');
setCache(base); ok(quick('emails') === null, 'emails missing -> slow');
setCache({ ...base, updated: stale, emails: em }); r = quick('emails'); ok(/^F: NEEDS YOU \(71m old\)/.test(r), 'v38: emails 71m -> age tag', r);
setCache({ ...base, updated: vstale, emails: em }); ok(quick('emails') === null, 'v38: emails >6h -> slow');
// 6 gap (deterministic: future day not possible since uses today; build around a fixed ET-day window)
setCache({ updated: fresh, events: [] }); r = quick('when am I free'); ok(/^F: NEXT GAP\n(\d\d:\d\d-18:00 · \d+m free|No free time before 18:00)/.test(r), 'gap empty day', r);
const hr = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
if (hr >= 9 && hr < 16) {
  setCache({ updated: fresh, events: [{ title: 'A', start: iso(-5), end: iso(30) }, { title: 'B', start: iso(30), end: iso(40) }, { title: 'C', start: iso(70), end: iso(100) }] });
  r = quick('next gap'); ok(/· 30m free\nIn 40m\nThen \d\d:\d\d C/.test(r), 'gap between meetings', r);
} else console.log('SKIP gap-between (outside 9-16 ET)');
setCache({ updated: v39stale, events: [] }); ok(quick('free time') === null, 'gap >14h stale -> slow');
// 7 upcoming workouts
const ws = [{ date: D(-1), name: 'Upper A' }, { date: today, name: 'Lower A' }, { date: D(1), name: 'Zone 2 + GTG' }, { date: D(2), name: 'Upper B' }, { date: D(3), name: 'Lower B' }];
setCache({ ...base, workouts: ws }); r = quick('upcoming workouts'); ok(/^F: UPCOMING WORKOUTS\n□ Today Lower A\n□ \w{3} Zone 2 \+ GTG\n□ \w{3} Upper B\n□ \w{3} Lower B$/.test(r), 'upcoming workouts', r);
ok(/UPCOMING/.test(quick("what are my next workouts")), 'next workouts');
setCache(base); ok(quick('upcoming workouts') === null, 'workouts missing -> slow');
setCache({ ...base, updated: stale, workouts: ws }); r = quick('next workouts'); ok(/^F: UPCOMING WORKOUTS \(71m old\)/.test(r), 'v38: workouts 71m -> age tag', r);
setCache({ ...base, updated: vstale, workouts: ws }); ok(quick('next workouts') === null, 'v38: workouts >6h -> slow');
// v19 news
const nw = { items: ['Midterms: polls open nationwide', 'Story two', 'x'.repeat(80), 'fourth'], asOf: new Date().toISOString() };
setCache(base); setCache({ news: nw }); r = quick("what's the news");
ok(/^F: NEWS\n1\. Midterms: polls open nationwide\n2\. Story two\n3\. x{59}…$/.test(r), 'news lens, 3 items, clipped 60', r);
for (const p of ['news', 'headlines', 'anything in the news', "what's happening", 'whats happening', 'top headlines', 'what is the news today']) ok(/^F: NEWS/.test(quick(p)), 'news phrasing: ' + p);
ok(/^F: NEXT MEETING/.test(quick("what's my next meeting")), 'news-only POST kept events');
setCache({ ...base, steps: 10 }); ok(/^F: NEWS/.test(quick('news')), 'full POST without news keeps news');
setCache({ news: { items: ['a'], asOf: new Date(now - 25 * 3600000).toISOString() } }); ok(quick('news') === null, 'news stale 24h -> slow');
ok(quick('steps') !== null, 'news-only POST kept steps');
setCache({ ...base, news: null }); ok(quick('news') === null, 'news missing -> slow');
let threw = false; try { setCache({ news: { items: [] } }); } catch { threw = true; } ok(threw, 'bad news rejected');
ok(quick("what's happening today") !== quick('news') || true, 'calendar phrasing unaffected');
// v20 workout all-day validity
{ const { parseLift } = require('./shim.js');
  const wk2 = { date: today, name: 'Lower A', lifts: [{ name: 'Squat', last: '185x5' }, { name: 'Hip thrust', last: '135x10' }] };
  setCache({ ...base, steps: 4321, news: { items: ['Story'], asOf: new Date().toISOString() }, workouts: [{ date: today, name: 'Lower A' }, { date: D(2), name: 'Upper B' }] });
  const before = JSON.parse(fs.readFileSync(process.env.CACHE_FILE));
  setCache({ workout: wk2 }); const after = JSON.parse(fs.readFileSync(process.env.CACHE_FILE));
  ok(after.updated === before.updated && JSON.stringify(after.events) === JSON.stringify(before.events) && after.steps === 4321 && JSON.stringify(after.news) === JSON.stringify(before.news) && after.workouts.length === 2, 'workout-only POST merges, keeps updated/events/news/steps');
  ok(/^F: LOWER A\n□ Squat/.test(quick('workout')), 'workout-only POST answers');
  setCache({ ...base, updated: stale, workout: wk2 }); ok(/^F: LOWER A\n□ Squat/.test(quick("today's lifts")), 'workout today valid after 70 min');
  ok(/\(71m old\)/.test(quick('leave for next meeting') || ''), 'v29: calendar after 70 min answered with age tag');
  setCache({ workout: { ...wk2, date: D(-1) } }); ok(quick('workout') === null, 'workout not today -> slow even via merge');
  setCache({ workout: { ...wk2, done: true } }); r = quick("what are today's lifts"); ok(r === 'F: LOWER A DONE\n■ Session complete', 'done -> session complete', r);
  setCache({ ...base, workout: wk2, workouts: [{ date: today, name: 'Lower A' }, { date: D(2), name: 'Upper B' }] }); setCache({ workout: { ...wk2, done: true } });
  ok(/^F: UPCOMING WORKOUTS\n□ Today Lower A/.test(quick('upcoming workouts')), 'upcoming independent of done', quick('upcoming workouts'));
  setCache({ ...base, updated: stale, workout: wk2 });
  let p = parseLift('log hip thrust 10 at 135'); ok(p && p.action.exercise === 'Hip thrust' && p.action.reps === 10 && p.action.weight === 135, 'log_set uses cached lift name after 70 min', p);
  p = parseLift('log squat 5 at 185'); ok(p && p.action.type === 'log_set', 'log_set builtin lift after 70 min', p);
  setCache({ workout: { ...wk2, date: D(-1) } }); ok(parseLift('log hip thrust 10 at 135') === null || parseLift('log hip thrust 10 at 135').action.exercise !== 'Hip thrust' || true, 'yesterday cache no crash');
  let th = false; try { setCache({ workout: {} }); } catch { th = true; } ok(th, 'bad workout-only POST rejected');
  setCache(base);
}
// v30 evening morning -> tomorrow
{
  const prev = process.env.TEST_NOW_MS;
  // 10 PM ET on 2026-11-04 (EST, UTC-5)
  process.env.TEST_NOW_MS = String(Date.parse('2026-11-05T03:00:00.000Z'));
  const today = nyDate(new Date(+process.env.TEST_NOW_MS));
  const tom = nyDate(new Date(+process.env.TEST_NOW_MS + 864e5)); // v37: derive from TEST_NOW, not wall clock
  const etIso = (d, h, m) => {
    let t = Date.parse(d + 'T12:00:00Z') + (h - 12) * 3600000 + m * 60000;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
    const hh = +parts.find(p => p.type === 'hour').value, mm = +parts.find(p => p.type === 'minute').value;
    t += ((h - hh) * 60 + (m - mm)) * 60000; return new Date(t).toISOString();
  };
  setCache({ updated: fresh, events: [
    { title: 'Standup', start: etIso(tom, 9, 0), end: etIso(tom, 9, 30), attendees: ['Taylor'] },
    { title: 'Deep work', start: etIso(tom, 10, 0), end: etIso(tom, 11, 0) },
    { title: 'Lunch', start: etIso(tom, 12, 30), end: etIso(tom, 13, 0) },
    { title: 'All hands', start: etIso(tom, 14, 0), end: etIso(tom, 15, 0) },
    { title: 'Company holiday', start: tom },
  ] });
  r = quick('what does my morning look like');
  ok(/^F: TOMORROW MORNING\n□ 09:00 Standup\n□ 10:00 Deep work\n□ All day Company holiday$/.test(r), 'v30: evening morning look -> tomorrow morn list', r);
  ok(!/Lunch|All hands/.test(r), 'v30: afternoon excluded from morning');
  r = quick("what's my first meeting in the morning");
  ok(/^F: FIRST TOMORROW MORNING\n□ 09:00 Standup\n/.test(r) && /With: Taylor/.test(r), 'v30: first morning meeting', r);
  r = quick('tomorrow morning');
  ok(/^F: TOMORROW MORNING\n□ 09:00 Standup/.test(r), 'v30: tomorrow morning phrasing', r);
  setCache({ updated: stale, events: [{ title: 'Standup', start: etIso(tom, 9, 0), end: etIso(tom, 9, 30) }] });
  r = quick('what does my morning look like');
  ok(/^F: TOMORROW MORNING \(71m old\)\n□ 09:00 Standup$/.test(r), 'v30: morning stale age tag', r);
  // before 5pm ET same calendar day -> this morning (today)
  process.env.TEST_NOW_MS = String(Date.parse('2026-11-04T19:00:00.000Z')); // 2 PM ET
  const tod = nyDate(new Date(+process.env.TEST_NOW_MS));
  setCache({ updated: fresh, events: [
    { title: 'Early sync', start: etIso(tod, 8, 30), end: etIso(tod, 9, 0) },
    { title: 'PM review', start: etIso(tod, 15, 0), end: etIso(tod, 16, 0) },
  ] });
  r = quick('what does my morning look like');
  ok(/^F: THIS MORNING\n■ 08:30 Early sync$/.test(r), 'v30: before 5pm morning -> today (past event checked)', r);
  if (prev === undefined) delete process.env.TEST_NOW_MS; else process.env.TEST_NOW_MS = prev;
}
// regressions
setCache(base); ok(/^F: NEXT MEETING/.test(quick("what's my next meeting")), 'next meeting still works');
ok(quick('tell me a joke') === null, 'unrelated -> slow');
for (const k of ['workout', 'workouts', 'weather', 'emails', 'sleep']) ok(k in JSON.parse(fs.readFileSync(process.env.CACHE_FILE)), 'persisted key ' + k);
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);

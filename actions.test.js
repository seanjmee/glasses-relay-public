// v16: instant actions + broadened synonyms. node actions.test.js
'use strict';
const T = Date.parse('2026-11-03T16:00:00Z'), R = Date; // Tue 11:00 ET
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
process.env.CACHE_FILE = '/tmp/act-test-cache.json'; process.env.STATE_FILE = '/tmp/shim-at-state.json';
const { parseAction, quick, setCache } = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const A = t => parseAction(t), ack = t => (A(t) || {}).ack;
ok(ack('Remind me to send the QBR deck tomorrow at noon') === 'F: REMINDER SET · Wed 12:00 · Send the qbr deck', 'tomorrow at noon');
ok(A('Remind me to send the QBR deck tomorrow at noon').action.title === 'Work: Reminder: Send the qbr deck', 'work title');
ok(A('remind me to call mom at 7pm').action.title === 'Reminder: Call mom', 'personal title');
ok(ack('remind me to call mom at 7pm') === 'F: REMINDER SET · Tue 19:00 · Call mom', '7pm today');
ok(ack('remind me at 3 to call Bob') === 'F: REMINDER SET · Tue 15:00 · Call bob', 'bare 3 -> 15:00');
ok(ack('remind me to stretch at 10') === 'F: REMINDER SET · Tue 22:00 · Stretch', 'bare 10 past -> 22:00');
ok(ack('remind me tomorrow to buy milk') === 'F: REMINDER SET · Wed 12:00 · Buy milk', 'tomorrow default noon');
ok(ack('remind me to stretch in 20 minutes') === 'F: REMINDER SET · Tue 11:20 · Stretch', 'in 20 minutes');
ok(ack('remind me on friday at 3:30 pm to submit expenses') === 'F: REMINDER SET · Fri 15:30 · Submit expenses', 'friday 3:30pm');
ok(ack('remind me tomorrow at 8am to take out trash') === 'F: REMINDER SET · Wed 08:00 · Take out trash', 'tomorrow 8am');
ok(A('remind me to do something') === null, 'no time -> slow');
ok(A('remind me to x at 9am') === null, 'past explicit time -> slow');
ok(A('remind me to y at 25:00') === null, 'bad time -> slow');
ok(ack('log bench 8 at 135') === 'F: LOGGED Bench 8 @135', 'log reps at weight');
ok(ack('logged squat 190 for 8') === 'F: LOGGED Squat 8 @190', 'logged weight for reps');
ok(ack('Log RDL 185x10') === 'F: LOGGED RDL 10 @185', 'weight x reps');
ok(A('log squat 190 for 8').action.exercise === 'Back squat', 'sheet exercise name');
ok(ack('log pull-ups 6') === 'F: LOGGED Pull-up 6 @0', 'pull-ups bodyweight');
ok(A('log something 8 at 100') === null, 'unknown exercise -> slow');
ok(A('log bench 135') === null, 'no reps -> slow');
ok(A('log bench 135 at 8') === null, 'swapped numbers -> slow');
ok(A("what's the bench record") === null, 'not a log command');
setCache({ updated: new R(T).toISOString(), events: [{ title: 'QBR', start: '2026-11-03T19:00:00Z', end: '2026-11-03T20:00:00Z' }], steps: 5217, sleep: { minutes: 380 },
  weather: { updated: new R(T).toISOString(), now: 50, high: 60, low: 40, rainPct: 70, summary: 'Rain' }, emails: [{ from: 'Bob', why: 'Approve deck' }],
  workout: { date: '2026-11-03', name: 'Lower A', lifts: [{ name: 'Squat', last: '190x8' }] }, workouts: [{ date: '2026-11-04', name: 'Zone 2 + GTG' }] });
const syn = { 'am I gonna get wet': /WEATHER[\s\S]*umbrella/, 'do I need a jacket': /WEATHER/, "what's next": /^F: NEXT MEETING/, "what's up next": /NEXT MEETING/,
  "how'd I sleep": /^F: SLEEP\nSleep 6h20/, "what's my day look like": /^F: TODAY/, 'how busy am I today': /^F: TODAY/, 'anything urgent': /NEEDS YOU/,
  'do I have a break': /NEXT GAP/, "what's the workout": /LOWER A/, 'when should I head out': /LEAVE FOR NEXT/, 'step count': /STEPS TODAY/,
  "what's my training week": /UPCOMING WORKOUTS/, 'how far have I walked': /5,217/ };
for (const [k, re] of Object.entries(syn)) { const r = quick(k); ok(re.test(r || ''), 'synonym: ' + k, r); }
ok(quick('tell me a joke') === null && A('tell me a joke') === null, 'unrelated still slow');
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);

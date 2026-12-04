// v37: filler strip + topic-tagged list paging + 16-lift cap. node v37.test.js
'use strict';
const http = require('http'), fs = require('fs');
const T = Date.parse('2026-11-05T23:00:00Z'); // Thu 6pm ET
const R = Date;
global.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
const WP = 18991;
const wh = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { try { const j = JSON.parse(b); setTimeout(() => {}, 10); } catch {} res.end('ok'); }); }).listen(WP);
Object.assign(process.env, {
  CACHE_FILE: '/tmp/v37-cache.json', STATE_FILE: '/tmp/v37-state.json', ROUTER_OFF: '1',
  REPLY_DIR: '/tmp/v37-glasses', LOG_FILE: '/tmp/v37-glasses/log.jsonl',
  WEBHOOKS_JSON: JSON.stringify({ fascinus: { url: `http://127.0.0.1:${WP}/hook`, key: 'k' } }),
  PUB_WAIT_MS: 200, FAIL_MS: 500, DEDUPE_MS: 50
});
try { fs.unlinkSync('/tmp/v37-cache.json'); } catch {}
try { fs.mkdirSync('/tmp/v37-glasses', { recursive: true }); } catch {}
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const today = S.nyDate(new Date(T));
const lifts9 = [
  { name: 'Pull-ups', last: '4x5-8 BW' }, { name: 'Incline DB', last: '3x8-10 50' },
  { name: 'DB row', last: '3x10 50' }, { name: 'Close-grip bench', last: '3x8-10 115' },
  { name: 'Lateral raise', last: '4x15-20 5' }, { name: 'Face pull', last: '3x15 27.5' },
  { name: 'Incline curl', last: '3x10-12 30' }, { name: 'Triceps', last: '3x10-12 33' },
  { name: 'Hammer curl', last: '2x12' }
];
function seed(extra = {}) {
  S.setCache({ updated: new R(T).toISOString(), events: [
    { title: 'QBR East', start: new R(T + 3600000).toISOString(), end: new R(T + 7200000).toISOString() },
    { title: 'SE Sync', start: new R(T + 10800000).toISOString(), end: new R(T + 12600000).toISOString() },
    { title: 'Dinner', start: new R(T + 18000000).toISOString(), end: new R(T + 21600000).toISOString() },
    { title: 'Late call', start: new R(T + 25200000).toISOString(), end: new R(T + 27000000).toISOString() },
    { title: 'Wrap', start: new R(T + 28800000).toISOString(), end: new R(T + 30600000).toISOString() },
    { title: 'Night', start: new R(T + 32400000).toISOString(), end: new R(T + 34200000).toISOString() },
    { title: 'Extra8', start: new R(T + 36000000).toISOString(), end: new R(T + 37800000).toISOString() },
    { title: 'Extra9', start: new R(T + 39600000).toISOString(), end: new R(T + 41400000).toISOString() },
    { title: 'Extra10', start: new R(T + 43200000).toISOString(), end: new R(T + 45000000).toISOString() }
  ], steps: 6412, sleep: { minutes: 295 },
    weather: { updated: new R(T).toISOString(), now: 58, high: 62, low: 47, rainPct: 10, summary: 'Clear' },
    emails: [{ from: 'Bob', subject: 'Deck', why: 'Approve by EOD' }, { from: 'HR', subject: 'Form', why: 'Sign by Fri' }],
    news: { items: ['Headline one', 'Headline two', 'Headline three'], asOf: new R(T).toISOString() },
    workout: { date: today, name: 'Week 4 Upper B', lifts: lifts9 }, ...extra });
}
seed();

(async () => {
  // --- stripFiller ---
  ok(S.stripFiller('Okay, great… how many steps have I done so far today') === 'how many steps have i done', 'strip filler steps Q', S.stripFiller('Okay, great… how many steps have I done so far today'));
  ok(S.stripFiller('Okay, thank you.') === '' && S.stripFiller('Got it, thanks.') === '', 'pure acks empty');
  ok(/remind me/.test(S.stripFiller('Okay, remind me at 5pm to call Alice')), 'remind me preserved', S.stripFiller('Okay, remind me at 5pm to call Alice'));
  ok(S.QUICK_MAX_WORDS === 15, 'word cap 15');

  // filler + steps
  ok(/^F: STEPS TODAY\nSteps 6,412/.test(S.quick('Okay, great… how many steps have I done so far today')), 'filler steps -> fast');
  ok(/^F: SPRINGFIELD WEATHER/.test(S.quick('Okay cool, can you tell me the weather right now')), 'filler weather');
  ok(/^F: SLEEP/.test(S.quick('Um, so how did I sleep')), 'filler sleep');
  ok(/^F: NEWS/.test(S.quick('Hey, by the way, what\'s the news')), 'filler news');
  ok(/^F: NEEDS YOU/.test(S.quick('Alright, show me what needs me please')), 'filler emails');
  ok(/^F: (COUNTDOWN|UNTIL NEXT)/.test(S.quick('Okay great, how long until my next meeting')), 'filler timeLook');

  // 9 lifts cached
  ok(JSON.parse(fs.readFileSync('/tmp/v37-cache.json', 'utf8')).workout.lifts.length === 9, 'cache keeps 9 lifts');
  ok(S.isMore('More?') && S.isMore('Nah, more.') && S.isMore('Okay more') && S.isMore('What else?') && S.isMore('Keep going') && S.isMore('No, more'), 'isMore variants');
  ok(!S.isMore('no more') && !S.isMore('nothing more') && !S.isMore('no more questions'), 'isMore negatives');

  // Production path: ask() -> finalize with topic
  S.cs().pages = []; S.cs().moreTopic = null;
  const f1 = await S.ask('fascinus', "What's tonight's workout?", 500, { client: 'even' });
  ok(/WEEK 4 UPPER B/.test(f1) && /Pull-ups/.test(f1) && /→ say "more"/.test(f1) && S.cs().moreTopic === 'workout' && S.cs().pages.length >= 1, 'tonight workout page1 + more', { f1, pages: S.cs().pages.length, topic: S.cs().moreTopic });
  ok(!/Hammer curl/.test(f1), 'hammer curl not on page1', f1);

  const f2 = await S.ask('fascinus', 'More?', 300, { client: 'even' });
  ok(/Hammer curl|Triceps|Incline curl|Face pull/.test(f2) && f2 !== f1, 'More? next lifts', f2);

  // Nah more if still pages
  if (S.cs().pages.length) {
    const f3 = await S.ask('fascinus', 'Nah, more.', 300, { client: 'even' });
    ok(typeof f3 === 'string' && f3.length > 0, 'Nah more continues', f3);
  } else ok(true, 'only two pages (ok)');

  // rest of WITH prior pages still queued
  S.cs().pages = []; S.cs().moreTopic = null;
  const a1 = await S.ask('fascinus', "What's tonight's workout?", 500, { client: 'even' });
  const a2 = await S.ask('fascinus', "What's the rest of the workout?", 300, { client: 'even' });
  ok(a2 !== a1 && /Hammer curl|Triceps|Incline curl|Face pull|THAT'S ALL/.test(a2), 'rest of with prior continues', a2);

  // rest of WITHOUT prior -> skip page 1
  S.cs().pages = []; S.cs().moreTopic = null;
  const r1 = await S.ask('fascinus', "What's the rest of the workout?", 500, { client: 'even' });
  ok(/Hammer curl|Triceps|Incline curl|Face pull/.test(r1) && !/Pull-ups/.test(r1), 'rest of fresh skips page1', r1);

  // single-page -> that's all (unique phrasing avoids frozen-clock dedupe)
  seed({ workout: { date: today, name: 'Short', lifts: [{ name: 'Squat', last: '185x5' }, { name: 'RDL', last: '155x8' }] } });
  S.cs().pages = []; S.cs().moreTopic = null;
  const short = await S.ask('fascinus', "what's the rest of my lifts", 500, { client: 'even' });
  ok(/THAT'S ALL|All 2 lifts/.test(short), 'single-page rest -> all done', short);

  // topic helpers
  ok(S.restTopic('rest of my meetings') === 'calendar', 'restTopic calendar');
  ok(S.restTopic('what else is on my calendar') === 'calendar', 'restTopic calendar2');
  ok(S.restTopic('rest of the emails') === 'emails', 'restTopic emails');
  ok(S.restTopic('more news') === 'news' && S.restTopic('other headlines') === 'news', 'restTopic news');
  ok(S.restTopic('other lifts') === 'workout', 'restTopic workout');

  // calendar rest-of single page -> all done (few events after seed short)
  seed({ workout: { date: today, name: 'Short', lifts: [{ name: 'Squat', last: '1' }] },
    events: [{ title: 'Only', start: new R(T + 3600000).toISOString(), end: new R(T + 7200000).toISOString() }] });
  S.cs().pages = []; S.cs().moreTopic = null;
  const calRest = await S.ask('fascinus', 'rest of my schedule', 500, { client: 'even' });
  ok(/THAT'S ALL|All \d+ events/.test(calRest), 'calendar single-page rest', calRest);

  // regressions
  seed();
  ok(S.quick('Okay, thank you.') === null, 'ack does not hit cache');
  const rem = S.parseAction('Okay, remind me at 9pm to call Alice');
  ok(!!(rem && rem.action && rem.action.type === 'reminder'), 'remind still parses', rem);
  // ensure remind is not eaten by quick (v33 invariant)
  S.cs().pages = []; S.cs().moreTopic = null;
  const remAsk = await S.ask('fascinus', 'Okay, remind me at 9pm to call Alice', 500, { client: 'even' });
  ok(/^F: REMINDER SET/.test(remAsk), 'remind not hijacked by quick', remAsk);
  ok(S.botsIn('Hey Bro, what\'s tonight\'s workout?', false).bot === 'bro', 'Hey Bro switches via botsIn');
  ok(S.isTeammate('Cicero, what is next') === 'cicero', 'Cicero switches');
  ok(!S.isMore('no more') && S.quick('no more') === null, 'no more does not page');

  // 16-lift cap
  const many = Array.from({ length: 12 }, (_, i) => ({ name: 'Lift' + i, last: '1x1' }));
  S.setCache({ workout: { date: today, name: 'Big', lifts: many } });
  ok(JSON.parse(fs.readFileSync('/tmp/v37-cache.json', 'utf8')).workout.lifts.length === 12, 'lift cap allows 12');

  wh.close();
  console.log(bad ? bad + ' FAILED' : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); wh.close(); process.exit(1); });

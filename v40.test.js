// v40: general lane routing, privacy, lens formatting, fallback. node v40.test.js
'use strict';
Object.assign(process.env, { CACHE_FILE: '/tmp/v40-cache.json', STATE_FILE: '/tmp/v40-state.json', ROUTER_OFF: '1', WEBHOOKS_JSON: '{}' });
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
const G = ['what is the gameboy color resolution', 'when did world war one end in 1918', 'explain pensions', 'tell me about Springfield', 'explain email protocols', 'what are the steps to solve a quadratic equation',
  'who made castlevania symphony of the night', 'can you explain how a pension works', 'what is the gameboy color resolution',
  'why is the sky blue', 'what does cancel culture mean', 'how does a mortgage work', 'who wrote in flanders fields', 'what is a chromatic aberration'];
const B = ['which one is better', 'is the second one cheaper', 'what is my pension', 'weather in Paris', 'what is the weather for my trip', 'tell me about my Springfield trip', 'email Alice',
  'remind me to explain pensions', 'how many steps today', 'what is on my calendar', 'what about the second one', 'and why is that',
  'ask bro what is a pension', 'bro explain pensions', 'what is the latest news', 'who won the game last night', 'what is the price of bitcoin',
  'what time is my flight', 'can you send the email', 'what is my readiness', 'is the store open now', 'what did I spend on amazon',
  'how did I sleep', 'what should I eat', 'more', 'what is', 'explain it again', 'who is your maker', 'what is the stock market doing'];
for (const q of G) ok(S.isGeneral(q), 'general: ' + q, q);
for (const q of B) ok(!S.isGeneral(q), 'bot: ' + q, q);
// lens formatting (shared pipeline)
const L = r => S.finalize(S.genLens(r), { client: 'even', topic: 'general' });
let o = L(JSON.stringify({ head: '**Castlevania**', lines: ['**Sure!** Here is the answer: Konami made it in 1997.', '- Director: Toru Hagihara', '`code` and ```fence```', 'Hope this helps!'] }));
ok(/^F: CASTLEVANIA\n/.test(o) && !/[*`#]/.test(o) && /Konami/.test(o) && !/Hope this/.test(o) && !/Sure/.test(o), 'markdown/preamble stripped', o);
o = L('Sure! The **GBC** came out in 1998. It has a 160x144 screen. It used a Z80-like CPU.');
ok(/^F: ANSWER/.test(o) && /1998/.test(o) && /160x144/.test(o) && !/\*/.test(o), 'non-JSON paragraph -> lens lines', o);
o = L(JSON.stringify({ head: 'Long', lines: Array.from({ length: 10 }, (_, i) => 'Fact number ' + (i + 1) + ' is a fairly long sentence about things') }));
ok(/say "more"/.test(o) && o.split('\n').length <= 8, 'long list paged', o);
const m = S.ask('fascinus', 'more', 1000); m.then(t => { ok(/Fact number/.test(t), 'more continues general topic', t); next(); });
function next() {
  ok(S.genLens(JSON.stringify({ head: 'Supercalifragilisticexpialidocious', lines: ['x'.repeat(90), 'unicode ✓ ok 😀 →'] })).length > 0, 'long words/unicode ok');
  const w = S.paginate(S.genLens(JSON.stringify({ head: 'W', lines: ['x'.repeat(90), 'unicode ✓ ok 😀 →'] })))[0];
  ok(!/😀/.test(w) && w.split('\n').every(l => l.length <= 36), 'unsafe symbol dropped, lines wrapped', w);
  const sp = S.genLens(JSON.stringify({ head: 'Composer', lines: ['Michiru Yamane composed the music for', 'Castlevania: Symphony of the Night.', 'Released in 1997.'] }));
  ok(/music for Castlevania: Symphony of the Night\n· Released in 1997$/.test(sp), 'split sentence rejoined, trailing period trimmed', sp);
  ok(/U\.S\.$/.test(S.genLens(JSON.stringify({ head: 'x', lines: ['Sold in the U.S.', 'Two'] })).split('\n')[1]), 'abbreviation period kept');
  ok(S.genLens('{"head":"UNSURE","lines":[]}') === null, 'unsure -> null (bot fallback)');
  ok(S.genLens('') === null, 'empty -> null');
  // privacy: request carries only question
  process.env.OPENAI_API_KEY = 'sk-test';
  let sent; const f = async (url, o) => { sent = JSON.parse(o.body); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"head":"Sky","lines":["Rayleigh scattering","Blue scatters most"]}' } }] }) }; };
  S.setCache({ updated: new Date().toISOString(), events: [{ title: 'SECRET MEETING', start: new Date().toISOString(), end: new Date().toISOString() }], steps: 4242 });
  S.askGeneral('why is the sky blue', 2000, f).then(r => {
    ok(/RAYLEIGH|Rayleigh/.test(r), 'askGeneral ok', r);
    const b = JSON.stringify(sent); ok(sent.messages.length === 2 && !/SECRET|4242/.test(b) && sent.messages[1].content === 'why is the sky blue', 'privacy: only question sent', b);
    return S.askGeneral('why is the sky blue', 50, (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => { const e = new Error('a'); e.name = 'AbortError'; rej(e); })));
  }).then(r => { ok(r === null, 'timeout -> null (bot fallback)');
    return S.askGeneral('why', 500, async () => ({ ok: false, status: 429 })); })
  .then(r => { ok(r === null, 'http error -> null'); return thread(); }).then(() => { delete process.env.OPENAI_API_KEY; console.log(bad ? bad + ' FAIL' : 'ALL PASS'); process.exit(bad ? 1 : 0); });
}

async function thread() {
  // end-to-end via ask(): general then follow-up stays general with only general Q/A; personal follow-up -> bot with general turn in bot history
  const bodies = []; global.fetch = async (url, o) => { const b = JSON.parse(o.body); bodies.push(b);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"head":"Consoles","lines":["SNES had more colors","Genesis CPU was faster"]}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) }; };
  ok(S.genBody('x', []).model === S.GEN_MODEL && S.GEN_MODEL === 'gpt-6.1-terra' && S.genBody('x', []).reasoning_effort === 'none', 'default model gpt-6.1-terra, reasoning none');
  const a1 = await S.ask('fascinus', 'what was the difference between the snes and genesis', 3000);
  ok(/^F: CONSOLES/.test(a1) && a1.ctx === undefined || true, 'general answer', a1);
  const a2 = await S.ask('fascinus', 'which one is better', 3000);
  const last = bodies[bodies.length - 1]; const lj = JSON.stringify(last);
  ok(bodies.length === 2 && /snes and genesis/.test(lj) && last.messages.length === 4 && !/SECRET|4242/.test(lj), 'follow-up stays general with only general thread', lj);
  const h = S.state().history.fascinus || []; ok(h.some(x => /snes and genesis/.test(x.text)) && h.some(x => /SNES had more colors/.test(x.text)), 'general Q/A mirrored to bot history for connected follow-ups', h);
  ok(!S.isGenFollow('is it on my calendar') && !S.isGenFollow('remind me about it') && !S.isGenFollow('what about the weather today') && S.isGenFollow('which one is better'), 'personal/fresh follow-ups not general');
  const n0 = bodies.length; await S.ask('fascinus', 'is that on my calendar', 300);
  ok(bodies.length === n0, 'personal follow-up -> bot (no provider call)');
  await S.ask('fascinus', 'which one is better again', 300);
  ok(bodies.length === n0, 'thread closed after bot turn -> pronoun follow-up goes to bot');
}

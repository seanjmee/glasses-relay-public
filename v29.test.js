// v29/v32: wake words, scopes, fail-closed, retention, paging, Even-only state. node v29.test.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v29-'));
Object.assign(process.env, { CACHE_FILE: dir + '/cache.json', STATE_FILE: dir + '/state.json', LOG_FILE: dir + '/log.jsonl', TRANSCRIPT_DIR: dir + '/tr', ROUTER_OFF: '1', REPLY_DIR: dir,
  WEBHOOKS_JSON: JSON.stringify({ fascinus: { url: 'http://example.com/hook-SECRETPATH-123', key: 'whkey-SECRET-999' }, brosephus: { url: 'https://127.0.0.1:1/b', key: 'k2' } }),
  REPLY_TOKEN: 'rt-xxxxxxxx', CHAT_TOKEN: 'ct-xxxxxxxx', FEED_TOKEN: 'ft-xxxxxxxx', ADMIN_TOKEN: 'at-xxxxxxxx' });
fs.writeFileSync(dir + '/cache.json', '{"events":"not-an-array","junk":1}');
const S = require('./shim.js'); let bad = 0;
const ok = (c, m, v) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got=' + JSON.stringify(v))); bad += !c; };
(async () => {
  // 1 wake words
  for (const w of ['facebook', 'factory', 'facility', 'faculty', 'fashion', 'fastball', 'fascinating', 'fashionable', 'fast', 'facts'])
    ok(!S.fuzzyName(w) && !S.wakeHit(w + ' is great today') && !S.wakeHit('hey ' + w), 'no wake: ' + w, [S.fuzzyName(w), S.wakeHit(w)]);
  for (const w of ['fascinus', 'fastness', 'fastkinos', 'fascinas', 'fashinus', 'fascines', 'kickero', 'cicero', 'brosephus'])
    ok(!!S.fuzzyName(w), 'wake: ' + w, S.fuzzyName(w));
  ok(S.wakeHit('fast in us what time is it') && S.wakeHit('sister oh what is next'), 'joined aliases wake');
  ok(S.lev('a', 'abcdefgh', 2) === 3 && S.lev('fascinus', 'fascines', 2) === 1, 'lev early exit');
  // 4 fail closed
  ok(S.startupCheck('127.0.0.1') === null && S.startupCheck('0.0.0.0') === null, 'tokens set -> starts');
  const r = spawnSync('node', ['shim.js'], { env: { ...process.env, SHIM_HOST: '0.0.0.0', SHIM_PORT: '18961', CHAT_TOKEN: '', REPLY_TOKEN: '' }, timeout: 5000 });
  ok(r.status === 1 && /refusing to start/.test(r.stderr), 'public bind w/o tokens exits 1', r.status);
  // 3 scopes (legacy off in this process)
  ok(S.scopeOf('/cache').toks.filter(Boolean).length === 1 && S.scopeOf('/log').toks.filter(Boolean).length === 1, 'legacy off: REPLY not on /cache,/log');
  ok(S.scopeOf('/v1/chat/completions').name === 'chat' && S.scopeOf('/status').name === 'admin' && S.scopeOf('/transcripts/x').name === 'admin' && S.scopeOf('/reply/x').name === 'reply' && S.scopeOf('/health') === null, 'scope map');
  ok(S.tokenOf({ headers: {}, url: '/v1/chat/completions?key=abc&token=abc' }) === '', 'no query-string tokens');
  // 9 redaction of webhook keys/urls
  const red = S.redact('error posting http://example.com/hook-SECRETPATH-123 with whkey-SECRET-999');
  ok(!/SECRETPATH|whkey-SECRET/.test(red) && !/SECRETPATH|whkey/.test(S.scrub('x whkey-SECRET-999')), 'webhook url/key scrubbed', red);
  ok(/must be https/.test(await S.relay('fascinus', 'hi', null)), 'http webhook rejected');
  // 6 startup cache validation
  ok(S.quick('weather') === null && S.statusJson().cache === null, 'invalid cache.json rejected at startup');
  // 7 paging
  const long = 'F: LIST\n' + Array.from({ length: 20 }, (_, i) => 'item ' + i).join('\n');
  const pg = S.paginate(long); ok(pg.length === 3 && pg[0].endsWith('→ say "more"') && pg[1].endsWith('→ say "more"') && !pg[2].endsWith('more') && /item 19/.test(pg[2]), 'paginate', pg);
  ok(S.sanitize(long) === pg[0], 'sanitize = first page');
  const f = S.finalize(long, { client: 'even' }); ok(f === pg[0] && S.cs().pages.length === 2, 'pages queued');
  let p = S.ask('fascinus', 'more', 300, { client: 'even' }); ok(await p === pg[1] && p.ctx.route === 'more', 'more served locally');
  p = S.ask('fascinus', 'More please', 300, { client: 'even' }); ok(await p === pg[2], 'more page 3');
  ok(S.isMore('more') && S.isMore('okay more') && !S.isMore('more coffee'), 'isMore');
  // 7 dup suppression: never for fast; slow only within window
  ok(S.finalize('F: IT\'S 3', { client: 'even' }) && S.finalize('F: IT\'S 3', { client: 'even' }) === "F: IT'S 3", 'fast repeat not suppressed');
  S.finalize('ANSWER X', { client: 'even', slow: true }); ok(S.finalize('ANSWER X', { client: 'even', slow: true }) === '', 'slow repeat within 15s suppressed');
  const fe = S.finalize('NEW', { client: 'even', slow: true, extra: 'LATE' }); ok(fe === 'NEW\n→ say "more"' && S.cs().pages[0] === 'LATE', 'late offered via more', fe);
  // 5 retention + rotation
  fs.mkdirSync(dir + '/tr', { recursive: true });
  const old = S.nyDate(new Date(Date.now() - 9 * 864e5)), recent = S.nyDate(new Date(Date.now() - 2 * 864e5));
  for (const d of [old, recent]) { fs.writeFileSync(dir + '/tr/' + d + '.jsonl', '{}\n'); fs.writeFileSync(dir + '/log-' + d + '.jsonl', '{}\n'); }
  ok(S.sweep() === 2 && fs.existsSync(dir + '/tr/' + recent + '.jsonl') && !fs.existsSync(dir + '/tr/' + old + '.jsonl') && !fs.existsSync(dir + '/log-' + old + '.jsonl') && fs.existsSync(dir + '/log-' + recent + '.jsonl'), '7-day sweep');
  fs.writeFileSync(dir + '/log.jsonl', '{"t":"2020-01-01T00:00:00Z"}\n'); const y = new Date(Date.now() - 864e5); fs.utimesSync(dir + '/log.jsonl', y, y);
  const s2 = spawnSync('node', ['-e', "const S=require('./shim.js'); console.log(JSON.stringify(S.logSince('2000-01-01')))"], { env: process.env, encoding: 'utf8' });
  ok(fs.existsSync(dir + '/log-' + S.nyDate(y) + '.jsonl') && !fs.existsSync(dir + '/log.jsonl') && s2.stdout.trim().endsWith('[]'), 'startup rotates yesterday log, reads only current', s2.stdout);
  // 9 saveState debounce
  try { fs.unlinkSync(dir + '/state.json'); } catch {}
  await S.ask('fascinus', 'bro hi', 50, { client: 'even' }); ok(!fs.existsSync(dir + '/state.json'), 'state save debounced');
  await new Promise(r => setTimeout(r, 400)); ok(fs.existsSync(dir + '/state.json') && !('active' in JSON.parse(fs.readFileSync(dir + '/state.json'))), 'state saved after 250ms, no state.active');
  console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
})();

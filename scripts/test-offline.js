'use strict';
// Sequential offline runner. Tests bind fixed localhost ports and must not overlap.
// Provider credentials and proxies are removed so a developer shell cannot turn a
// fixture into a live model or webhook call. Each test supplies its own fakes.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const tests = fs.readdirSync(root).filter(f => f.endsWith('.test.js')).sort();
if (tests.length !== 19) {
  console.error('expected 19 offline test files, found ' + tests.length + ': ' + tests.join(', '));
  process.exit(1);
}

const env = { ...process.env };
for (const k of [
  'OPENAI_API_KEY', 'CHAT_TOKEN', 'REPLY_TOKEN', 'FEED_TOKEN', 'ADMIN_TOKEN', 'WEBHOOKS_JSON',
  'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy',
  'CALENDAR_HIDE', 'WEATHER_HEADER', 'WORK_KEYWORD', 'GENERAL_URL', 'ROUTER_URL',
  'GENERAL_OFF', 'ROUTER_OFF', 'GENERAL_MODEL', 'ROUTER_MODEL'
]) delete env[k];

for (const t of tests) {
  console.log('\n=== ' + t + ' ===');
  const r = spawnSync(process.execPath, [t], { cwd: root, env, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(t + ' exited ' + (r.status == null ? 'null (signal ' + r.signal + ')' : r.status));
    process.exit(r.status || 1);
  }
}
console.log('\n19 offline test files passed');

// v25 fuzzy switching, real transcripts from 2026-11-03 log. node switch.test.js
'use strict';
process.env.CACHE_FILE='/tmp/sw-cache.json'; process.env.STATE_FILE='/tmp/shim-sw-state.json'; process.env.ROUTER_OFF='1'; process.env.LOG_FILE='/tmp/sw-log.jsonl';
try{require('fs').unlinkSync('/tmp/shim-sw-state.json')}catch{}
process.env.WEBHOOKS_JSON=JSON.stringify({fascinus:{url:'http://127.0.0.1:1/f',key:'k'},brosephus:{url:'http://127.0.0.1:1/b',key:'k'},cicero:{url:'http://127.0.0.1:1/c',key:'k'}});
const S=require('./shim.js'); let bad=0; const st=()=>S.state().mate;
const ok=(c,m,v)=>{console.log((c?'PASS ':'FAIL ')+m+(c?'':' got='+JSON.stringify(v)));bad+=!c;};
(async()=>{
  const go=async q=>{const p=S.ask('fascinus',q,300); const a=await p; return {a,route:p.ctx.route};};
  let r=await go("Kickero, why don't you spin up some sub-bots and research jobs"); ok(st()==='cicero'&&r.route==='mate:cicero','Kickero -> cicero',r);
  r=await go('Nice. Do a really comprehensive brief'); ok(r.route==='mate:cicero','sticky cicero',r);
  r=await go('Perfect. Can you pass me over to Bro, please?'); ok(st()==='bro'&&r.route==='mate:brosephus','pass me over to Bro -> bro direct',r);
  r=await go('Thank you.'); ok(st()==='bro','"Thank you." does not release',st());
  r=await go('Okay. Bro, how long will my workout take tonight, do you estimate?'); ok(r.route==='mate:brosephus','Okay. Bro -> bro',r);
  r=await go('Back to fastness.'); ok(r.a==='F: Back with you.'&&!st(),'Back to fastness releases',r);
  let qi=0; for (const q of ['Back to fastkinos.','back to F','back to you','back to main','exit','done','stop',"that's all",'bye cicero','thanks bro','fast in us','Fascinus']) {
    await go('Cicero status number '+(qi++)); r=await go(q); ok(r.a==='F: Back with you.'&&!st(),'release: '+q,r); }
  await go('cicero hi'); r=await go('sister oh, what next'); ok(st()==='cicero','sister oh stays cicero');
  r=await go('hey bro what is up'); ok(st()==='bro','cicero -> bro (hey bro)');
  r=await go('ask cicero about tomorrow'); ok(st()==='cicero','bro -> cicero');
  r=await go('Fascinus, what time is it'); ok(!st()&&r.route==='fast','name F mid-sticky -> F handles question',r);
  r=await go("we're done"); ok(r.route!=='instant'||r.a!=='F: Back with you.','"done" not sticky -> no release reply',r);
  r=await go('my brother called'); ok(!st(),'brother not a switch when not sticky');
  ok(S.state().mate===null||S.state().mate===undefined,'clean');
  process.exit(bad?1:0);})();

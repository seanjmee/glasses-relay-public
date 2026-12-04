// v23 sticky teammate routing. node sticky.test.js
'use strict';
process.env.CACHE_FILE='/tmp/st-cache.json'; process.env.STATE_FILE='/tmp/shim-st-state.json'; process.env.ROUTER_OFF='1'; process.env.STICKY_MS='300000';
try{require('fs').unlinkSync('/tmp/shim-st-state.json')}catch{}
process.env.WEBHOOKS_JSON=JSON.stringify({fascinus:{url:'',key:''},brosephus:{url:'http://127.0.0.1:1/x',key:'k'},cicero:{url:'',key:''}});
const S=require('./shim.js'); let bad=0;
const ok=(c,m,v)=>{console.log((c?'PASS ':'FAIL ')+m+(c?'':' got='+JSON.stringify(v)));bad+=!c;};
(async()=>{
  ok(S.mateTarget('bro')==='brosephus','bro has url');
  ok(S.mateTarget('cicero')==='fascinus','cicero empty -> fascinus');
  let a=await S.askInner('fascinus','what time is it',300); ok(/^F: IT'S/.test(a),'no mate fast path',a);
  a=await S.askInner('fascinus','Bro, ping',300); ok(/Brosephus relay error/.test(a),'bro -> own webhook',a);
  ok(S.state().mate==='bro','sticky set');
  a=await S.askInner('fascinus','what time is it',300); ok(a===''||/Brosephus relay error/.test(a),'sticky skips fast path',a);
  a=await S.askInner('fascinus','hello?',300); ok(a===''||/Nothing pending|Brosephus/.test(a),'nudge still nudge',a);
  a=await S.askInner('fascinus','Cicero what is next',300); ok(/Fascinus relay/.test(a)&&S.state().mate==='cicero','switch to cicero (fallback fascinus)',a);
  a=await S.askInner('fascinus','Back to Fascinus',300); ok(a==='F: Back with you.'&&!S.state().mate,'release',a);
  a=await S.askInner('fascinus','what time is it',300); ok(/^F: IT'S/.test(a),'after release fast path',a);
  await S.askInner('fascinus','bro hi',300); S.state().mateAt=Date.now()-301000;
  a=await S.askInner('fascinus','what time is it',300); ok(/^F: IT'S/.test(a)&&!S.state().mate,'expires after 5 min',a);
  await S.askInner('fascinus','bro hi',300); a=await S.askInner('fascinus','back to F',300); ok(a==='F: Back with you.','back to F',a);
  process.exit(bad?1:0);})();

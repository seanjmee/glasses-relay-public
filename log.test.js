// v24 transcript log. node log.test.js
'use strict';
const fs=require('fs'); const LF='/tmp/glog-test.jsonl'; try{fs.unlinkSync(LF)}catch{}
Object.assign(process.env,{LOG_FILE:LF,CACHE_FILE:'/tmp/lg-cache.json',STATE_FILE:'/tmp/lg-state.json',ROUTER_OFF:'1',REPLY_TOKEN:'tok-abcdefgh-123',SHIM_PORT:'18977',WEBHOOKS_JSON:'{}'});
try{fs.unlinkSync('/tmp/lg-state.json')}catch{}
const S=require('./shim.js'); let bad=0; const ok=(c,m,v)=>{console.log((c?'PASS ':'FAIL ')+m+(c?'':' got='+JSON.stringify(v)));bad+=!c;};
const http=require('http');
const req=(p,h,b)=>new Promise(r=>{const q=http.request({host:'127.0.0.1',port:18977,path:p,method:b?'POST':'GET',headers:{'content-type':'application/json',...h}},s=>{let d='';s.on('data',x=>d+=x);s.on('end',()=>r({code:s.statusCode,body:d}))});b&&q.write(b);q.end();});
ok(!/tok-abcdefgh-123|sk-abcdefghijklmnop/.test(S.scrub('x tok-abcdefgh-123 sk-abcdefghijklmnop Bearer zzz')),'scrub secrets');
(async()=>{
  const t0=new Date().toISOString(); await new Promise(r=>setTimeout(r,5));
  const p=S.ask('fascinus','what time is it',300); await p; ok(p.ctx.route==='fast','route fast',p.ctx);
  const p2=S.ask('fascinus','bro hi',300); await p2; ok(p2.ctx.route==='mate:brosephus','route mate',p2.ctx);
  const p3=S.ask('fascinus','back to fascinus',300); ok(await p3==='F: Back with you.'&&p3.ctx.route==='instant','route instant');
  S.logEntry('q1','a1','fast',12); await new Promise(r=>setTimeout(r,50));
  const l=S.logSince(t0); ok(l.length===1&&l[0].q==='q1'&&l[0].route==='fast'&&l[0].ms===12,'logSince',l);
  ok(fs.readFileSync(LF,'utf8').trim().split('\n').length===1,'jsonl appended');
  ok(S.logSince(new Date(Date.now()+1000).toISOString()).length===0,'since future empty');
  require.main; process.env.x=1; const srv=require('http'); // start server via module
  process.exit(bad?1:0);})();

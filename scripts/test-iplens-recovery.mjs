import {spawn} from 'node:child_process';
import {build} from 'esbuild';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const interruptExit = process.argv[2] === 'exit';
if (!process.env.PW_SUBSTORE_BUNDLE) throw new Error('Set PW_SUBSTORE_BUNDLE to the Sub-Store backend bundle');
const {outputFiles}=await build({entryPoints:['src/iplens/engine.mjs'],write:false,format:'iife',globalName:'Engine',bundle:true,minify:true});
const op=outputFiles[0].text+`
const interruptExit=${JSON.stringify(interruptExit)};
const delays=[14, 9, 14, 14, 15, 15, 15, 14, 23, 20, 25, 16, 28, 24, 21, 19, 20, 19, 17, 13, 18, 19, 19, 18, 21, 20, 14, 13, 34, 35, 12, 13, 15, 14, 20, 25, 25, 21, 19, 18, 19, 19, 23, 26, 28, 27, 15, 14, 10, 8, 6, 6, 6, 6, 5, 6, 9, 9, 6, 6, 7, 8, 5, 5, 6, 6, 29, 29, 13, 13, 21, 21, 210, 20, 17, 14, 14, 6, 5, 5, 6, 7, 6, 20, 24, 6, 5, 13, 13, 12, 16, 6, 7, 22, 26, 21, 21, 27, 26, 6, 7, 18, 22, 14, 18, 28, 24, 20, 24, 16, 16, 7, 7, 34, 31, 21, 22, 6, 6, 9, 7, 7, 6, 5, 6, 18, 18, 8, 6, 4, 4, 4, 5, 6, 6, 7, 5, 5, 4, 23, 23, 24, 23, 19, 23, 15, 15, 15, 15, 14, 15, 24, 18, 24, 21, 25, 18, 5, 6, 6, 6, 6, 5, 5, 6, 5, 4, 4, 5, 17, 26, 17, 21, 22, 22];
let writes=0,probes=0,api=0,peak=0,active=0;
const cache={get:k=>scriptResourceCache.get(k),set:(...a)=>{writes++;scriptResourceCache.set(...a)}};
const nodes=Array.from({length:88},(_,i)=>({server:'192.0.2.'+(i+1),port:1080,type:'socks5',name:'Test'+i}));
const start=Date.now();
const res=await Engine.runIPLens(nodes,{cache,produce:x=>x,metaController:{start:async ns=>({proxies:ns.map(n=>n.server)}),stop:async()=>{}},
args:{channelProfile:'custom',enabledChannels:'dbip_web',dataConcurrency:2},
transport:async req=>{
const i=Number(req.proxy.split('.').pop())-1;
const ip='198.51.100.'+(1+i%65);
if(!req.channel){probes++;if(interruptExit) await new Promise(resolve=>setTimeout(resolve,80));return {status:200,body:ip}}
if(req.channel!=='dbip_web')throw Error('unexpected provider');
api++;peak=Math.max(peak,++active);
const n=i*2-(i>36?1:0)+(req.method==='GET'?0:1);
await new Promise(resolve=>setTimeout(resolve,delays[n]*5));active--;
if(n===72)throw Error('ETIMEDOUT');
if(req.method==='GET')return {status:200,body:'<div data-api-key="dummy-dbip-test"></div>'};
return {status:200,body:JSON.stringify({ipAddress:i<10?'203.0.113.253':ip,countryCode:i%2?'JP':'US',threatLevel:'low'})};
}});
$content=JSON.stringify({ms:Date.now()-start,probes,api,writes,peak,n:res.proxies.length,distinct:res.summary.uniqueExitIps,rows:res.proxies.map(n=>[n._pw.status,n._pw.iplens.grade,n._pw.attributes.riskScore,n._pw.attributes.country,Object.values(n._pw.iplens.channelSummary).map(x=>x.state)])});
`;
const dir=await mkdtemp(join(tmpdir(),'pf-native-'));
const srv=createServer().listen(0,'127.0.0.1'); await once(srv,'listening');const port=srv.address().port;srv.close();await once(srv,'close');
const base='http://127.0.0.1:'+port+'/api/';
const request=async(p,data)=>{const r=await fetch(base+p,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});if(!r.ok)throw Error(String(r.status));return r.json()};
let child;
let peak=0,first;
try{
for(let j=0;j<2;j++){
child=spawn(process.execPath,['--max-old-space-size=96',resolve(process.env.PW_SUBSTORE_BUNDLE)],{env:{PATH:process.env.PATH,SUB_STORE_BACKEND_API_HOST:'127.0.0.1',SUB_STORE_BACKEND_API_PORT:String(port),SUB_STORE_DATA_BASE_PATH:dir,SUB_STORE_FRONTEND_BACKEND_PATH:'/'},stdio:'ignore',cwd:dir});
for(let i=0;i<50;i++){if(await request('utils/env').catch(()=>null))break;await sleep(100)}
assert.equal((await request('utils/env')).data.version,'2.44.46');
if(!j)await request('files',{name:'synthetic',content:'test',source:'local',process:[{type:'Script Operator',args:{mode:'script',content:op}}]});
if(!j){
 const pending=request('file/synthetic').catch(()=>null);
 let count=0, tries=0;
 while(count<8 && tries++<300){
   await sleep(50);
   try {const root=JSON.parse(await readFile(join(dir,'root.json'),'utf8')); const cache=JSON.parse(root['sub-store-cached-script-resource']);count=Object.keys(cache).filter(k=>k.includes(interruptExit ? ':eip:' : ':ev-self:dbip_web:')).length;}catch{}
 }
 assert.ok(count>=8 && count<88, 'partial evidence must be persisted while still running');
 child.kill('SIGKILL');await once(child,'exit');child=null;await pending;
 const root=JSON.parse(await readFile(join(dir,'root.json'),'utf8'));const cache=JSON.parse(root['sub-store-cached-script-resource']);
 first=Object.keys(cache).filter(k=>k.includes(interruptExit ? ':eip:' : ':ev-self:dbip_web:')).length;
 console.log(JSON.stringify({phase:interruptExit?'interrupted-exit':'interrupted-evidence',persisted:first}));
 continue;
}
const data=await request('file/synthetic');
const {rows,...result}=data;
assert.equal(rows.length,88);
assert.equal(rows.filter(r=>r[4][0]==='parsed').length,77);
assert.equal(result.probes,interruptExit ? 3*(88-first) : 0);
assert.equal(result.api,interruptExit ? 175 : 175-first*2);
console.log(JSON.stringify({phase:interruptExit?'resumed-exit':'resumed-evidence',reused:first,...result,check:(await import('node:crypto')).createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0,12)}));
assert.equal((await import('node:crypto')).createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0,12),'2a828628c339');
child.kill();await once(child,'exit');child=null;
}
}finally{if(child?.exitCode===null){child.kill();await once(child,'exit')}await rm(dir,{recursive:true,force:true})}

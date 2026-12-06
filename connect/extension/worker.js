'use strict';
const HOST='org.plotbench.connect';
const SITE='https://plotbench-101.github.io/PlotBench-101/';
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
 const trusted=sender.id===chrome.runtime.id;
 const page=typeof sender.url==='string'&&sender.url.startsWith(SITE);
 const popup=sender.url===chrome.runtime.getURL('popup.html');
 if(!trusted||!((msg?.type==='export'&&page)||(msg?.type==='ping'&&(popup||page))))return false;
 if(msg.type==='export'&&(!msg.payload||msg.payload.schema!=='plotbench.graph.v1')){send({ok:false,message:'Invalid schema'});return false}
 let port;try{port=chrome.runtime.connectNative(HOST)}catch(e){send({ok:false,message:e.message});return false}
 let done=false;
 const finish=r=>{if(done)return;done=true;send(r);try{port.disconnect()}catch{}};
 port.onMessage.addListener(r=>finish(r));
 port.onDisconnect.addListener(()=>finish({ok:false,message:chrome.runtime.lastError?.message||'Native connector disconnected.'}));
 try{port.postMessage(msg.type==='ping'?{type:'ping'}:{type:'export',payload:msg.payload})}catch(e){finish({ok:false,message:e.message})}
 return true;
});

/* COD fallback: only read-only, whitelisted search parameters and seven-digit CIF IDs. */
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
 if(msg?.type!=='cod'||sender.id!==chrome.runtime.id||!sender.url?.startsWith(SITE))return false;
 (async()=>{try{
 const path=msg.path;if(typeof path!=='string'||path.length>1000)throw Error('Invalid COD request');
 const url=new URL(path,'https://www.crystallography.net/cod/');
 if(url.origin!=='https://www.crystallography.net'||url.hash||url.username||url.password)throw Error('Invalid COD destination');
 if(url.pathname==='/cod/result'){
 const allowed=/^(format|formula|text|id|el[1-8]|strictmin|strictmax)$/;
 if([...url.searchParams.keys()].some(k=>!allowed.test(k))||url.searchParams.get('format')!=='json'||![...url.searchParams.keys()].some(k=>/^(formula|text|id|el[1-8])$/.test(k)))throw Error('Invalid COD search');
 }else if(!/^\/cod\/\d{7}\.cif$/.test(url.pathname)||url.search)throw Error('Invalid CIF request');
 const r=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('COD HTTP '+r.status);
 const t=await r.text();if(t.length>12_000_000)throw Error('COD response too large');send({ok:true,text:t})
 }catch(e){send({ok:false,message:String(e.message||e)})}})();return true
});

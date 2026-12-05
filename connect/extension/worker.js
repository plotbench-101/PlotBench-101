'use strict';
const HOST='org.plotbench.connect';
const SITE='https://plotbench-101.github.io/PlotBench-101/';
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
 const trusted=sender.id===chrome.runtime.id;
 const page=typeof sender.url==='string'&&sender.url.startsWith(SITE);
 const popup=sender.url===chrome.runtime.getURL('popup.html');
 if(!trusted||!((msg?.type==='export'&&page)||(msg?.type==='ping'&&popup)))return false;
 if(msg.type==='export'&&(!msg.payload||msg.payload.schema!=='plotbench.graph.v1')){send({ok:false,message:'Invalid schema'});return false}
 let port;try{port=chrome.runtime.connectNative(HOST)}catch(e){send({ok:false,message:e.message});return false}
 let done=false;
 const finish=r=>{if(done)return;done=true;send(r);try{port.disconnect()}catch{}};
 port.onMessage.addListener(r=>finish(r));
 port.onDisconnect.addListener(()=>finish({ok:false,message:chrome.runtime.lastError?.message||'Native connector disconnected.'}));
 try{port.postMessage(msg.type==='ping'?{type:'ping'}:{type:'export',payload:msg.payload})}catch(e){finish({ok:false,message:e.message})}
 return true;
});

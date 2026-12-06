'use strict';
let busy=false;
window.addEventListener('message',async e=>{
 if(e.source!==window||e.origin!==location.origin||!location.pathname.startsWith('/PlotBench-101/')||e.data?.type!=='PB_CONNECT_EXPORT')return;
 const {id,payload}=e.data;if(typeof id!=='string'||id.length>100)return;
 const reply=message=>window.postMessage({type:'PB_CONNECT_RESULT',id,message},location.origin);
 if(busy){reply('An export is already in progress.');return}
 if(!payload||payload.schema!=='plotbench.graph.v1'||!Array.isArray(payload.curves)||payload.curves.length<1||payload.curves.length>50){reply('Invalid export package.');return}
 if(!window.confirm('PlotBench Connect: send '+payload.curves.length+' displayed curve(s) and associated measurement data to local Origin? This creates new worksheets and a graph.')){reply('Export cancelled.');return}
 busy=true;
 try{const response=await chrome.runtime.sendMessage({type:'export',payload});reply(response?.message||'No response from connector.')}catch(err){reply(String(err.message||err))}finally{busy=false}
});

window.addEventListener('message',async e=>{
 if(e.source!==window||e.origin!==location.origin||!location.pathname.startsWith('/PlotBench-101/')||e.data?.type!=='PB_COD_REQUEST')return;
 const {id,path}=e.data;if(typeof id!=='string'||id.length>100||typeof path!=='string')return;
 let r;try{r=await chrome.runtime.sendMessage({type:'cod',path})}catch(err){r={ok:false,message:String(err.message||err)}}
 window.postMessage({type:'PB_COD_RESULT',id,...r},location.origin)
});

// Check the native host only after an explicit page request; never transfer data here.
window.addEventListener('message',async e=>{
 if(e.source!==window||e.origin!==location.origin||!location.pathname.startsWith('/PlotBench-101/')||e.data?.type!=='PB_CONNECT_CHECK')return;
 const id=e.data.id;if(typeof id!=='string'||id.length>100)return;
 let r;try{r=await chrome.runtime.sendMessage({type:'ping'})}catch(err){r={ok:false,message:String(err.message||err)}}
 window.postMessage({type:'PB_CONNECT_CHECK_RESULT',id,ok:!!r?.ok,message:r?.message||'No native response.',extensionVersion:chrome.runtime.getManifest().version},location.origin)
});

// Lightweight presence handshake: no native process is started.
window.addEventListener('message',e=>{
 if(e.source!==window||e.origin!==location.origin||!location.pathname.startsWith('/PlotBench-101/')||e.data?.type!=='PB_CONNECT_HELLO')return;
 const id=e.data.id;if(typeof id!=='string'||id.length>100)return;
 window.postMessage({type:'PB_CONNECT_HELLO_RESULT',id,version:chrome.runtime.getManifest().version},location.origin)
});

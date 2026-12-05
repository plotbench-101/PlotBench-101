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

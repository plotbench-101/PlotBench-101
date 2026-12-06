'use strict';
(function(root){
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
const now=()=>new Date().toISOString(),slotList=(b={rows:9,cols:11})=>Array.from({length:b.rows*b.cols},(_,i)=>String.fromCharCode(64+b.rows-Math.floor(i/b.cols))+String(i%b.cols+1).padStart(2,'0'));
function fresh(){return {format:'PlotBench Electrode Tracker',version:1,id:uid(),revision:0,updated:now(),boxes:[{id:uid(),name:'Box 01',levels:4,rows:9,cols:11,type:'Mixed storage'}],projects:[],samples:[],history:[]};}
const copy=x=>JSON.parse(JSON.stringify(x));
function validate(s){if(!s||s.format!=='PlotBench Electrode Tracker'||s.version!==1||!Array.isArray(s.boxes)||!s.boxes.length||!Array.isArray(s.samples)||!Array.isArray(s.projects)||!Array.isArray(s.history))throw Error('Invalid inventory structure');let ids=new Set(),places=new Set(),boxes=new Map();for(let b of s.boxes){b.rows??=9;b.cols??=11;b.type??='Electrode storage';if(!Number.isInteger(b.rows)||b.rows<1||b.rows>26||!Number.isInteger(b.cols)||b.cols<1||b.cols>30||!['Electrode storage','Material samples','Mixed storage','Other / Custom'].includes(b.type))throw Error('Invalid box dimensions or type');if(typeof b.id!=='string'||boxes.has(b.id)||typeof b.name!=='string'||!Number.isInteger(b.levels)||b.levels<1||b.levels>99)throw Error('Invalid box');boxes.set(b.id,b);}for(let a of s.samples){a.category??='Electrode';a.parentId??='';if(typeof a.category!=='string'||!a.category.trim())throw Error('Invalid sample category');if(typeof a.id!=='string'||ids.has(a.id)||typeof a.name!=='string'||!a.name.trim())throw Error('Invalid sample ID/name');ids.add(a.id);if(!a.out){let b=boxes.get(a.box);if(!b||!Number.isInteger(a.level)||a.level<1||a.level>b.levels||!slotList(b).includes(a.slot))throw Error('Invalid sample location');let k=[a.box,a.level,a.slot].join('/');if(places.has(k))throw Error('Duplicate occupied slot: '+a.slot);places.add(k);}if(!Array.isArray(a.techniques)||!Array.isArray(a.images))throw Error('Invalid sample attachments or techniques');}for(let a of s.samples){if(a.parentId){let seen=new Set([a.id]),parent=a.parentId;while(parent){if(seen.has(parent))throw Error('Circular sample lineage');seen.add(parent);let q=s.samples.find(x=>x.id===parent);if(!q)throw Error('Parent sample not found');parent=q.parentId;}}}return s;}
function occupied(s,b,l,k,except){return s.samples.find(x=>!x.out&&x.id!==except&&x.box===b&&x.level===l&&x.slot===k);}
function upsert(s,a){let t=copy(s),old=t.samples.find(x=>x.id===a.id);if(!a.out&&occupied(t,a.box,a.level,a.slot,a.id))throw Error('Slot already occupied');let stamp=now();a={...a,id:a.id||uid(),created:old?.created||stamp,updated:stamp};if(old)t.samples[t.samples.indexOf(old)]=a;else t.samples.push(a);t.history.push({time:stamp,action:old?'Edit':'Register',sample:a.id,name:a.name,from:old?location(old):'',to:location(a)});return bump(t);}
function location(a){return a.out?'Checked out':[a.box,a.level,a.slot].join('/');}
function move(s,id,b,l,k,out=false){let t=copy(s),a=t.samples.find(x=>x.id===id);if(!a)throw Error('Sample not found');if(!out&&occupied(t,b,l,k,id))throw Error('Destination occupied');let from=location(a),previous={box:a.box,level:a.level,slot:a.slot,out:!!a.out};Object.assign(a,{box:b,level:l,slot:k,out,updated:now()});t.history.push({time:a.updated,action:out?'Checkout':previous.out?'Return':'Move',sample:id,name:a.name,from,to:location(a),previous});return bump(t);}
function undo(s){let t=copy(s),h=[...t.history].reverse().find(x=>x.previous&&!x.undone);if(!h)throw Error('No movement to undo');let a=t.samples.find(x=>x.id===h.sample);if(!a||location(a)!==h.to)throw Error('Sample location has changed since that move');let p=h.previous;if(!p.out&&occupied(t,p.box,p.level,p.slot,a.id))throw Error('Previous slot now occupied');Object.assign(a,p,{updated:now()});h.undone=true;t.history.push({time:a.updated,action:'Undo move',sample:a.id,name:a.name,from:h.to,to:location(a)});return bump(t);}
function bump(s){s.revision=(Number(s.revision)||0)+1;s.updated=now();return validate(s);}

// Structural deletion is transactional. Keep sample records by checking them out, or explicitly delete them.
function removeStorage(s,boxId,level=null,policy='keep'){
 const t=copy(s),b=t.boxes.find(x=>x.id===boxId),whole=level===null;
 if(!b)throw Error('Box not found');
 if(whole&&t.boxes.length===1)throw Error('Create another box before removing the last box.');
 if(!whole&&(!Number.isInteger(level)||level<1||level>b.levels||b.levels===1))throw Error('Cannot remove this level; keep at least one level.');
 if(!['keep','delete'].includes(policy))throw Error('Choose a sample handling option.');
 const affected=t.samples.filter(a=>a.box===boxId&&(whole||a.level===level)),removed=new Set(affected.map(a=>a.id)),stamp=now();
 const label=a=>b.name+' / L'+String(a.level).padStart(2,'0')+' / '+a.slot;
 for(const a of affected){
  const from=label(a);
  t.history.push({time:stamp,action:policy==='keep'?'Storage removed — checked out':'Delete with storage',sample:a.id,name:a.name,from,to:policy==='keep'?'Checked out':''});
  if(policy==='keep'){a.out=true;a.box='';a.level=null;a.slot='';a.updated=stamp;a.previousStorage=from;}
 }
 if(policy==='delete'){
  t.samples=t.samples.filter(a=>!removed.has(a.id));
  for(const a of t.samples)if(removed.has(a.parentId)){t.history.push({time:stamp,action:'Parent removed',sample:a.id,name:a.name,from:a.parentId,to:''});a.parentId='';a.updated=stamp;}
 }
 if(whole)t.boxes=t.boxes.filter(x=>x.id!==boxId);
 else{
  b.levels--;
  for(const a of t.samples)if(a.box===boxId&&a.level>level){const from=label(a);a.level--;a.updated=stamp;t.history.push({time:stamp,action:'Level renumbered',sample:a.id,name:a.name,from,to:label(a)});}
 }
 // Pre-removal undo targets no longer reliably refer to the same physical levels.
 for(const h of t.history)if(h.previous&&!h.undone&&(h.previous.box===boxId||h.from?.startsWith(boxId+'/')||h.to?.startsWith(boxId+'/')||removed.has(h.sample)))h.undone=true;
 t.history.push({time:stamp,action:whole?'Remove box':'Remove level',name:b.name,from:whole?b.name:b.name+' / L'+String(level).padStart(2,'0'),to:''});
 return bump(t);
}
root.ETCore={removeStorage,fresh,validate,copy,occupied,upsert,move,undo,bump,slotList,uid,location};if(typeof module!=='undefined')module.exports=root.ETCore;
})(globalThis);
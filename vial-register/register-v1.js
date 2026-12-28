/* Vial Register interface. The access key lives only in this page's memory. */
(function(){
'use strict';
const C=window.VialCore,$=id=>document.getElementById(id),REPO_KEY='plotbench.vialRegister.repo';
let store=null,busy=false,editing=null,suggested='';
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const stamp=()=>new Date().toISOString();
const plural=n=>`${n} ${n===1?'sample':'samples'}`;
const names=()=>$('names').value.split(/\r?\n/).map(C.clean).filter(Boolean);
try{$('repo').value=localStorage.getItem(REPO_KEY)||'';}catch{}
$('date').value=today();

async function run(label,errorBox,task){
 if(busy)return;busy=true;const before=$('state').textContent;$(errorBox).textContent='';$('state').textContent=label;
 const locked=[...document.querySelectorAll('button,input,textarea,select')].filter(e=>!e.disabled);locked.forEach(e=>e.disabled=true);
 let ok=false;
 try{await task();ok=true;}catch(e){$(errorBox).textContent=e.message;$('state').textContent=store?'Not saved':before;}
 finally{locked.forEach(e=>e.disabled=false);busy=false;if(store){render();preview();}}
 return ok;
}
function suggest(){const next=C.nextId(store.data.records);if(!$('firstId').value||$('firstId').value===suggested)$('firstId').value=next;suggested=next;}
function preview(){
 const n=names().length;let text='';
 if(n)try{const ids=C.idRange($('firstId').value,n);text=n===1?`Will be saved as ${ids[0]}`:`${n} samples: ${ids[0]} to ${ids[n-1]}`;}catch(e){text=e.message;}
 $('preview').textContent=text;
}
function render(){
 const all=store.data.records,q=$('search').value.toLowerCase().split(/\s+/).filter(Boolean),s=$('statusFilter').value;
 const shown=all.filter(r=>(!s||(r.status||'In use')===s)&&q.every(w=>Object.values(r).join('\n').toLowerCase().includes(w))).reverse();
 $('rows').replaceChildren(...shown.map(r=>{
  const tr=document.createElement('tr'),open=document.createElement('button');open.type='button';open.textContent=r.id||'(blank)';open.setAttribute('aria-label',`Edit ${r.id}`);
  const status=r.status||'In use';if(status!=='In use')tr.className='gone';
  for(const v of [open,r.name,r.date,r.project,status,r.notes]){const td=document.createElement('td');td.append(v||'');tr.append(td);}
  tr.addEventListener('click',()=>edit(r));return tr;
 }));
 $('count').textContent=shown.length===all.length?plural(all.length):`${shown.length} of ${plural(all.length)}`;
 $('empty').textContent=all.length?(shown.length?'':'No samples match this search.'):'No samples yet. Add your first one.';
 $('projects').replaceChildren(...[...new Set(all.map(r=>r.project).filter(Boolean))].sort().map(p=>{const o=document.createElement('option');o.value=p;return o;}));
}
function show(connected){$('connectView').hidden=connected;$('registerView').hidden=$('headerActions').hidden=!connected;}

$('connectForm').addEventListener('submit',async e=>{
 e.preventDefault();
 const m=/^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec($('repo').value.trim());
 if(!m){$('connectError').textContent='Enter the repository as account/name, for example your-account/sample-data.';return;}
 const ok=await run('Connecting…','connectError',async()=>{
  const s=new C.GitHubStore(m[1],m[2],$('token').value.trim());await s.connect();store=s;
  try{localStorage.setItem(REPO_KEY,`${m[1]}/${m[2]}`);}catch{}
  show(true);suggest();$('state').textContent=`Connected to ${m[1]}/${m[2]}`;
 });
 if(ok){$('token').value='';$('names').focus();}
});
$('addForm').addEventListener('submit',async e=>{
 e.preventDefault();const list=names();if(!list.length){$('addError').textContent='Enter at least one sample name.';return;}
 const ok=await run('Saving…','addError',async()=>{
  const ids=C.idRange($('firstId').value,list.length),updated=stamp();
  const added=list.map((name,i)=>({id:ids[i],name,date:$('date').value,project:C.clean($('project').value),status:'In use',notes:C.clean($('notes').value),updated}));
  await store.save(C.addRecords(added),ids.length===1?`Add ${ids[0]}`:`Add ${ids[0]} to ${ids.at(-1)}`);
  $('names').value=$('notes').value='';$('firstId').value='';$('search').value='';$('statusFilter').value='';suggest();
  $('state').textContent=`Saved ${plural(list.length)}`;
 });
 if(ok)$('names').focus();
});
function edit(r){
 if(busy)return;editing=r;$('editTitle').textContent=r.id;$('editName').value=r.name||'';$('editDate').value=r.date||'';$('editProject').value=r.project||'';$('editNotes').value=r.notes||'';$('editError').textContent='';
 const s=r.status||'In use',sel=$('editStatus');[...sel.options].filter(o=>o.dataset.extra).forEach(o=>o.remove());
 if(![...sel.options].some(o=>o.value===s)){const o=new Option(s,s);o.dataset.extra='1';sel.add(o);}sel.value=s;
 $('editor').showModal();
}
$('editForm').addEventListener('submit',async e=>{
 e.preventDefault();const before=editing;
 /* A date the picker cannot show (typed by hand on GitHub) is kept unless a new one is chosen. */
 const date=$('editDate').value||(/^\d{4}-\d\d-\d\d$/.test(before.date||'')?'':before.date||'');
 const after={...before,name:C.clean($('editName').value),date,project:C.clean($('editProject').value),status:$('editStatus').value,notes:C.clean($('editNotes').value),updated:stamp()};
 if(!after.name){$('editError').textContent='Enter a sample name.';return;}
 if(await run('Saving…','editError',async()=>{await store.save(C.replaceRecord(before,after),`Update ${before.id}`);$('state').textContent=`Saved ${before.id}`;}))$('editor').close();
});
$('remove').addEventListener('click',async()=>{
 const before=editing;
 if(!confirm(`Delete the entry for ${before.id}?\n\nIf a vial with this label still exists, set its status to Used up or Discarded instead, so the number is not reused.`))return;
 if(await run('Deleting…','editError',async()=>{await store.save(C.replaceRecord(before,null),`Delete ${before.id}`);suggest();$('state').textContent=`Deleted ${before.id}`;}))$('editor').close();
});
$('cancel').addEventListener('click',()=>$('editor').close());
$('editor').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('refresh').addEventListener('click',()=>run('Refreshing…','addError',async()=>{await store.load();suggest();$('state').textContent='Up to date';}));
$('download').addEventListener('click',()=>{const a=document.createElement('a'),u=URL.createObjectURL(new Blob([C.encode(store.data)],{type:'text/csv;charset=utf-8'}));a.href=u;a.download=`samples_${today()}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});
$('disconnect').addEventListener('click',()=>{if($('names').value.trim()&&!confirm('Disconnect and lose the samples you have not added yet?'))return;store=null;$('rows').replaceChildren();$('projects').replaceChildren();for(const id of ['names','notes','project','firstId','search','token'])$(id).value='';$('editForm').reset();editing=null;show(false);$('state').textContent='Not connected';});
$('search').addEventListener('input',render);$('statusFilter').addEventListener('change',render);
$('names').addEventListener('input',preview);$('firstId').addEventListener('input',preview);
window.addEventListener('beforeunload',e=>{if(busy||(store&&$('names').value.trim()))e.preventDefault();});
})();

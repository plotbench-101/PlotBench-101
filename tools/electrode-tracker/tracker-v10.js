'use strict';
const $=id=>document.getElementById(id),E=ETCore,el=(tag,t)=>{let x=document.createElement(tag);if(t!==undefined)x.textContent=t;return x},status=t=>$('status').textContent=t,tech=['SEM','TEM','EDX','XRD','XPS','FTIR','DRS','PL','TGA','BET','CV','LSV','EIS','CA','CP','Photocatalysis','Electrocatalysis','NMR','ICP','Raman','Other'];let state=null,recovery=null,boxId='',level=1,slot='',selectedId='',editImages=[],editing=null,destAction='',exportedRevision=-1,db=null,saveQueue=Promise.resolve(),openFromWelcome=false,photoBusy=false;
function openDB(){return new Promise((resolve,reject)=>{let req=indexedDB.open('PlotBenchElectrodeTracker',1);req.onupgradeneeded=()=>req.result.createObjectStore('inventory');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function dbRead(){return new Promise((resolve,reject)=>{let t=db.transaction('inventory','readonly'),r=t.objectStore('inventory').get('current');r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}
function dbWrite(value){return new Promise((resolve,reject)=>{let t=db.transaction('inventory','readwrite');t.objectStore('inventory').put(value,'current');t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Recovery save aborted'));});}
function dirty(){return !!state&&state.revision!==exportedRevision;}
function internalDirty(){return !!state&&(!internalWorkbook||internalId!==state.id||internalRevision!==state.revision);}
function paintSave(msg){$('save').classList.toggle('dirty',internalDirty());$('saveExcel').classList.toggle('dirty',dirty());$('saveState').textContent=msg||(internalDirty()?'Internal Excel update needed':'Internal Excel up to date')+(dirty()?' · Disk save pending':' · Disk saved');}
function persist(){if(!state)return Promise.resolve();let v={state:E.copy(state),exportedRevision,linkedFile,linkedStamp,linkInventoryId,autoUpdate,internalWorkbook,internalId,internalRevision};paintSave('Saving local recovery…');saveQueue=saveQueue.catch(()=>{}).then(async()=>{if(!db)throw Error('Local database unavailable');await dbWrite(v);paintSave();}).catch(e=>{paintSave('Recovery failed — export Excel now');status('Local recovery failed: '+e.message);});return saveQueue;}
function commit(next){state=E.validate(next);render();persist();scheduleExcel();}
function mutate(fn){try{let next=E.copy(state);fn(next);commit(E.bump(next));}catch(e){status(e.message);}}
const box=()=>state?.boxes.find(x=>x.id===boxId),sample=()=>state?.samples.find(x=>x.id===selectedId)||E.occupied(state,boxId,level,slot),loc=a=>a.out?(a.previousStorage?'Checked out · formerly '+a.previousStorage:'Checked out'):(state.boxes.find(b=>b.id===a.box)?.name||'?')+' / L'+String(a.level).padStart(2,'0')+' / '+a.slot;
function selectSample(a){selectedId=a.id;if(!a.out){boxId=a.box;level=a.level;slot=a.slot;}else slot='';render();}
function start(s,rev=-1){state=E.validate(s);exportedRevision=rev;boxId=s.boxes[0].id;level=1;slot='';selectedId='';if($('welcome').open)$('welcome').close();render();persist();paintLink();}
function opt(e,items,selected,empty){e.replaceChildren();if(empty!==undefined){let o=el('option',empty);o.value='';e.append(o);}for(let a of items){let [v,t]=Array.isArray(a)?a:[a,a],o=el('option',t);o.value=v;e.append(o);}if([...e.options].some(o=>o.value===selected))e.value=selected;}
const uniq=a=>[...new Set(a.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
function filters(){let s=state.samples;for(let [id,items] of [['categoryFilter',uniq(s.map(a=>a.category))],['projectFilter',uniq([...state.projects,...s.map(a=>a.project)])],['materialFilter',uniq(s.map(a=>a.material))],['conditionFilter',uniq(s.map(a=>a.condition))],['techFilter',tech]])opt($(id),items,$(id).value,'All');}
function matching(){let q=$('search').value.toLowerCase(),cat=$('categoryFilter').value,p=$('projectFilter').value,m=$('materialFilter').value,c=$('conditionFilter').value,t=$('techFilter').value;return state.samples.filter(a=>(!q||[a.name,a.material,a.id,a.project,a.comments,a.category,a.batchNumber,a.container].join(' ').toLowerCase().includes(q))&&(!cat||a.category===cat)&&(!p||a.project===p)&&(!m||a.material===m)&&(!c||a.condition===c)&&(!t||($('missing').checked?!a.techniques.includes(t):a.techniques.includes(t))));}
const boxColors={'Electrode storage':'#28736b','Material samples':'#557EBD','Mixed storage':'#a68045','Other / Custom':'#925278'};
function boxArt(levels,selectedLevel=0,type='Mixed storage'){
 const n=Math.max(1,Math.min(99,Number(levels)||1)),step=Math.min(9,53/n),depth=Math.min(8,step*.85),top=14,total=top+step*(n-1)+depth+5,color=boxColors[type]||'#a68045';
 // Give each physical tray a stable colour; selection is indicated by its displacement and the category-coloured edge.
 const palette=[['#dda12e','#ffc65b'],['#e1c59c','#f0dcb9'],['#ce7866','#e59a88'],['#28736b','#49998f']];
 let parts=[],pulled='';
 for(let i=n-1;i>=0;i--){
  let y=i*step+top,selected=i+1===selectedLevel,x=selected?13:0,[side,face]=palette[i%palette.length];
  let layer='<g transform="translate('+x+' 0)"><path d="M5 '+y+' L38 '+(y+12)+' L71 '+y+' V'+(y+depth)+' L38 '+(y+12+depth)+' L5 '+(y+depth)+' Z" fill="'+side+'" stroke="#fff" stroke-opacity=".65" stroke-width=".55"/><path d="M5 '+y+' L38 '+(y-12)+' L71 '+y+' L38 '+(y+12)+' Z" fill="'+face+'" stroke="#fff" stroke-opacity=".5" stroke-width=".55"/>'+(selected?'<path d="M5 '+y+' L38 '+(y+12)+' L71 '+y+'" fill="none" stroke="'+color+'" stroke-width="1.5" stroke-linejoin="round"/>':'')+'</g>';
  if(selected)pulled=layer;else parts.push(layer);
 }
 if(pulled)parts.push(pulled);
 return '<svg viewBox="0 0 90 '+Math.ceil(total+12)+'" aria-hidden="true">'+parts.join('')+'</svg>';
}
const touchLayout=()=>matchMedia('(pointer: coarse)').matches||matchMedia('(hover: none)').matches||window.innerWidth<=650;
function render(){if(!state)return;if(!box()){boxId=state.boxes[0].id;level=1;}level=Math.min(level,box().levels);let b=box();$('boxes').replaceChildren(...state.boxes.map(x=>{let k=el('button');k.className='boxCard'+(x.id===boxId?' selected':'');k.style.setProperty('--box-color',boxColors[x.type]||'#a68045');k.innerHTML=boxArt(x.levels,x.id===boxId?level:0,x.type);k.setAttribute('aria-pressed',String(x.id===boxId));let t=el('div');let kind=el('small',x.type);kind.className='boxType';t.append(el('strong',x.name),kind,el('small',x.levels+' levels · '+x.rows+'×'+x.cols),el('small',state.samples.filter(a=>a.box===x.id&&!a.out).length+' samples'));k.append(t);k.onclick=()=>{boxId=x.id;level=1;slot='';selectedId='';render()};return k;}));$('levelsTitle').textContent=b.name+' · Levels';$('levels').replaceChildren(...Array.from({length:b.levels},(_,i)=>{let k=el('button','L'+String(i+1).padStart(2,'0'));k.className=level===i+1?'selected':'';k.onclick=()=>{level=i+1;slot='';selectedId='';render()};return k;}));$('location').textContent=b.name+' / Level '+String(level).padStart(2,'0');filters();let matches=matching(),ids=new Set(matches.map(a=>a.id)),filtering=!!($('search').value||$('categoryFilter').value||$('projectFilter').value||$('materialFilter').value||$('conditionFilter').value||$('techFilter').value);$('slots').style.setProperty('--slot-cols',b.cols);$('slots').style.setProperty('--slot-rows',b.rows);$('slots').replaceChildren(...E.slotList(b).map(k=>{let a=E.occupied(state,boxId,level,k),bt=el('button',k);bt.className='slot'+(a?' occupied':'')+(slot===k?' selected':'')+(a&&filtering&&ids.has(a.id)?' match':'');if(a){bt.append(el('span',a.name));bt.title=a.name+' · '+a.category+' · '+a.material;}else bt.title=k+' · Empty';bt.onclick=e=>{slot=k;selectedId=a?.id||'';if(touchLayout()||e.pointerType==='touch'||e.detail===0){render();openEditor(a);}else{for(let node of $('slots').children)node.classList.toggle('selected',node===bt);$('selection').textContent=a?a.name+' · '+loc(a):k+' · Empty';$('register').disabled=false;for(let id of ['move','checkout','duplicate'])$(id).disabled=!a||id==='checkout'&&a.out;}};bt.ondblclick=()=>{if(!$('editor').open){slot=k;selectedId=a?.id||'';openEditor(a)}};return bt;}));let a=sample();$('selection').textContent=a?a.name+' · '+loc(a):slot?slot+' · Empty':'Select a slot';$('register').disabled=!slot&&!a;for(let id of ['move','checkout','duplicate'])$(id).disabled=!a||id==='checkout'&&a.out;$('count').textContent=state.samples.length+' registered · '+(state.boxes.reduce((sum,b)=>sum+b.levels*b.rows*b.cols,0)-state.samples.filter(a=>!a.out).length)+' free slots · '+matches.length+' matching';$('found').replaceChildren(...matches.map(a=>{let tr=el('tr');tr.append(el('td',a.name+' · '+a.category+(a.material?' · '+a.material:'')),el('td',loc(a)));tr.onclick=()=>{selectSample(a);if(touchLayout())openEditor(a);};tr.ondblclick=()=>{if(!$('editor').open)openEditor(a);};return tr;}));paintSave();}
for(let id of ['search','categoryFilter','projectFilter','materialFilter','conditionFilter','techFilter','missing'])$(id).addEventListener(id==='search'?'input':'change',()=>{if(state)render()});
function ask(t,v=''){let x=prompt(t,v);return x?.trim();}
let editingBoxId='';
function openBoxDialog(b){editingBoxId=b?.id||'';$('boxTitle').textContent=b?'Edit storage box':'Create storage box';$('boxName').value=b?.name||'Box '+String(state.boxes.length+1).padStart(2,'0');$('boxType').value=b?.type||'Mixed storage';$('boxLevels').value=b?.levels||4;$('boxRows').value=b?.rows||9;$('boxCols').value=b?.cols||11;$('boxError').textContent='';$('boxDialog').showModal();}
$('addBox').onclick=()=>openBoxDialog();$('renameBox').onclick=()=>openBoxDialog(box());
$('boxForm').onsubmit=e=>{e.preventDefault();try{const id=editingBoxId||E.uid(),b={id,name:$('boxName').value.trim(),type:$('boxType').value,levels:Number($('boxLevels').value),rows:Number($('boxRows').value),cols:Number($('boxCols').value)};if(!b.name)throw Error('Box name required');if(!Number.isInteger(b.rows)||b.rows<1||b.rows>26||!Number.isInteger(b.cols)||b.cols<1||b.cols>30||!Number.isInteger(b.levels)||b.levels<1||b.levels>99)throw Error('Invalid box dimensions');const valid=new Set(E.slotList(b));if(state.samples.some(a=>a.box===id&&(a.level>b.levels||!valid.has(a.slot))))throw Error('Cannot shrink: at least one sample has an assigned location outside this grid.');let next=E.copy(state),i=next.boxes.findIndex(x=>x.id===id);if(i<0)next.boxes.push(b);else next.boxes[i]=b;next=E.bump(next);boxId=id;level=Math.min(level,b.levels);slot='';selectedId='';commit(next);$('boxDialog').close();}catch(e){$('boxError').textContent=e.message;}};
let storageRemoval=null;
function openStorageRemoval(whole){
 const b=box();if(!b)return;
 if(whole&&state.boxes.length===1){alert('Create another box before removing the last remaining box.');return;}
 if(!whole&&b.levels===1){alert('This is the only level. Remove the box instead.');return;}
 const affected=state.samples.filter(a=>a.box===b.id&&(whole||a.level===level));
 storageRemoval={boxId:b.id,level:whole?null:level};
 $('removeStorageTitle').textContent=whole?'Remove '+b.name+'?':'Remove '+b.name+' / Level '+String(level).padStart(2,'0')+'?';
 $('removeStorageSummary').textContent=affected.length?affected.length+' assigned sample record(s) will be affected, including any checked-out samples.':'This storage location is empty.';
 $('removeStorageNote').textContent=whole?'The selected box and all its levels will be removed.':'Only the selected level will be removed. Higher-numbered levels will shift down by one, and their sample locations will be updated.';
 $('removeStorageChoices').hidden=!affected.length;
 $('removeStoragePolicy').value='keep';
 $('removeStorageConfirm').checked=false;
 $('removeStorageConfirmLabel').hidden=true;
 $('removeStorageError').textContent='';
 $('removeStorageDialog').showModal();
}
$('removeBox').onclick=()=>openStorageRemoval(true);
$('addLevel').onclick=()=>{if(box().levels<99)mutate(s=>s.boxes.find(b=>b.id===boxId).levels++);};
$('removeLevel').onclick=()=>openStorageRemoval(false);
$('removeStoragePolicy').onchange=()=>{$('removeStorageConfirmLabel').hidden=$('removeStoragePolicy').value!=='delete';$('removeStorageConfirm').checked=false;};
$('removeStorageForm').onsubmit=e=>{
 e.preventDefault();
 try{
  if(!storageRemoval)throw Error('Choose a storage location.');
  const policy=$('removeStoragePolicy').value;
  if(policy==='delete'&&!$('removeStorageConfirm').checked)throw Error('Confirm permanent deletion of the assigned sample records.');
  const target=storageRemoval,next=E.removeStorage(state,target.boxId,target.level,policy);
  if(target.level===null){boxId=next.boxes[0].id;level=1;}else level=Math.min(target.level,next.boxes.find(b=>b.id===target.boxId).levels);
  slot='';selectedId='';commit(next);$('removeStorageDialog').close();storageRemoval=null;
  status((target.level===null?'Box':'Selected level')+' removed. Inventory updated.');
 }catch(e){$('removeStorageError').textContent=e.message;}
};
function defaultCategory(){return box()?.type==='Electrode storage'?'Electrode':box()?.type==='Material samples'?'Powder':'Other';}
function makeRecord(name,material='',project='',k=slot){return {name,material,project,category:defaultCategory(),parentId:'',condition:'New',fabrication:'',comments:'',measurements:'',techniques:[],images:[],box:boxId,level,slot:k,out:false};}
for(let t of tech){let l=el('label');l.className='inline';let c=el('input');c.type='checkbox';c.value=t;l.append(c,document.createTextNode(t));$('techniques').append(l);}
function categoryFields(){$('electrodeFields').hidden=!/electrode/i.test($('category').value);}
$('category').addEventListener('input',categoryFields);
function openEditor(a){if(!state||$('editor').open||(!a&&!slot))return;editing=a?E.copy(a):makeRecord('');editImages=editing.images.slice();for(let id of ['name','material','project','condition','fabrication','comments','measurements','category','batchNumber','container','massMg','remainingMg','substrate','areaCm2','loadingMgCm2'])$(id).value=editing[id]??'';opt($('parentId'),state.samples.filter(x=>x.id!==editing.id).map(x=>[x.id,x.name+' · '+x.category]),editing.parentId,'None');categoryFields();if(!$('condition').value)$('condition').value='Other';$('projectNames').replaceChildren(...uniq([...state.projects,...state.samples.map(x=>x.project)]).map(t=>{let o=el('option');o.value=t;return o;}));for(let c of $('techniques').querySelectorAll('input'))c.checked=editing.techniques.includes(c.value);$('editTitle').textContent=a?'Edit '+a.name:'Register '+slot;$('deleteSample').hidden=!a;$('photos').value='';editorSession++;photoPending=0;photoBusy=false;photoMessage('');showImages();$('editorError').textContent='';resetEditorPosition();initialEditorFields=editorFieldsSnapshot();$('editor').showModal();if(!touchLayout())$('name').focus({preventScroll:true});else $('editTitle').focus({preventScroll:true});}
function showImages(){$('images').replaceChildren(...editImages.map((a,i)=>{let wrap=el('div'),im=el('img'),rm=el('button','Remove');if(/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(a.data))im.src=a.data;im.alt=a.name||'Attachment';rm.type='button';rm.onclick=()=>{editImages.splice(i,1);showImages()};wrap.append(im,rm);return wrap;}));}
let photoQueue=Promise.resolve(),editorSession=0,photoPending=0;
$('editor').addEventListener('close',()=>{editorSession++;photoPending=0;photoBusy=false;});
function photoMessage(t){$('photoStatus').textContent=t;}
function attachPhotos(files){
 const session=editorSession,items=Array.from(files||[]);if(!items.length)return;
 photoPending++;photoBusy=true;photoMessage('Adding images…');
 photoQueue=photoQueue.catch(()=>{}).then(async()=>{
  let errors=[],added=0;
  for(const f of items){
   if(session!==editorSession||!$('editor').open)break;
   if(!/^image\/(?:png|jpeg|webp|gif)$/i.test(f.type)||f.size>5*1024*1024){errors.push('Unsupported format or over 5 MB: '+(f.name||'clipboard image'));continue;}
   try{
    let data=await new Promise((resolve,reject)=>{let reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(f);});
    if(session!==editorSession||!$('editor').open)break;
    editImages.push({name:f.name||'Pasted-image-'+Date.now()+'.'+f.type.split('/')[1],data});added++;
   }catch(e){errors.push('Image could not be read: '+(f.name||'clipboard image'));}
  }
  if(session===editorSession&&$('editor').open){showImages();photoMessage([added?added+' image(s) added.':'',...errors].filter(Boolean).join(' · ')||'No image added.');}
 }).finally(()=>{if(session===editorSession){photoPending=Math.max(0,photoPending-1);photoBusy=photoPending>0;}});
}
$('photos').onchange=()=>{attachPhotos($('photos').files);$('photos').value='';};
$('editor').addEventListener('paste',e=>{const files=Array.from(e.clipboardData?.items||[]).filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);if(!files.length)return;e.preventDefault();attachPhotos(files);});
const drop=$('photoDrop');for(let ev of ['dragenter','dragover'])drop.addEventListener(ev,e=>{if(Array.from(e.dataTransfer?.types||[]).includes('Files')){e.preventDefault();drop.classList.add('drag');}});
drop.addEventListener('dragleave',()=>drop.classList.remove('drag'));drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('drag');attachPhotos(e.dataTransfer?.files);});
$('pastePhoto').onclick=async()=>{try{if(!navigator.clipboard?.read)throw Error('Clipboard button unavailable');let items=await navigator.clipboard.read(),files=[];for(let item of items){let type=item.types.find(t=>/^image\/(?:png|jpeg|webp|gif)$/.test(t));if(type){let blob=await item.getType(type);files.push(new File([blob],'Clipboard-'+Date.now()+'.'+type.split('/')[1],{type}));}}if(files.length)attachPhotos(files);else photoMessage('No image in clipboard. Copy a screenshot or image first.');}catch(e){photoMessage('Use Ctrl+V or Cmd+V to paste the image directly into this dialog.');}};
$('register').onclick=()=>openEditor(sample());$('editForm').onsubmit=e=>{e.preventDefault();$('editorError').textContent='';if(photoBusy){$('editorError').textContent='Images are still loading. Please save once they are ready.';return;}try{let a={...editing,images:editImages.slice(),techniques:[...$('techniques').querySelectorAll('input:checked')].map(c=>c.value)};for(let id of ['name','material','project','condition','fabrication','comments','measurements','category','parentId','batchNumber','container','substrate'])a[id]=$(id).value.trim();for(let id of ['massMg','remainingMg','areaCm2','loadingMgCm2']){let v=$(id).value;a[id]=v===''?null:Number(v);if(a[id]!==null&&(!Number.isFinite(a[id])||a[id]<0))throw Error('Invalid quantity');}if(a.massMg!==null&&a.remainingMg!==null&&a.remainingMg>a.massMg)throw Error('Remaining mass exceeds original mass');if(!a.name)throw Error('Sample name required');if(!a.category)throw Error('Sample type required');if(a.id&&JSON.stringify(a)===JSON.stringify(editing)){$('editor').close();return;}let s=E.upsert(state,a);if(a.project&&!s.projects.includes(a.project))s.projects.push(a.project);selectedId=a.id||s.samples.at(-1).id;commit(s);$('editor').close();status('Sample saved');}catch(e){$('editorError').textContent=e.message;status(e.message);}};

/* Native modal backdrop click: validate and submit the same form as Save sample. */
const editorDialog=$('editor'),editorForm=$('editForm'),editorHandle=$('editTitle');
let editorDrag=null,outsideStart=false,initialEditorFields='';
function editorFieldsSnapshot(){return JSON.stringify(Array.from($('editForm').querySelectorAll('input:not([type=file]),select,textarea')).map(x=>x.type==='checkbox'||x.type==='radio'?x.checked:x.value));}
function blankNewDraft(){return !editing?.id&&!$('name').value.trim()&&!photoBusy&&!editImages.length&&editorFieldsSnapshot()===initialEditorFields;}
function resetEditorPosition(){editorDialog.style.removeProperty('left');editorDialog.style.removeProperty('top');editorDialog.style.removeProperty('margin');editorDrag=null;outsideStart=false;}
function outsideEditor(e){const b=editorDialog.getBoundingClientRect();return e.target===editorDialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom);}
editorDialog.addEventListener('pointerdown',e=>{outsideStart=outsideEditor(e);});
editorDialog.addEventListener('pointercancel',()=>{outsideStart=false;});
editorDialog.addEventListener('click',e=>{
 const outside=outsideStart&&outsideEditor(e);outsideStart=false;
 if(!outside||editorDrag)return;
 // Untouched new drafts are cancelled; preserve partially completed drafts.
 if(blankNewDraft()){editorDialog.close();status('Empty registration cancelled.');return;}
 if(editorForm.reportValidity())editorForm.requestSubmit();
 else $('editorError').textContent='Complete the required fields, or use Cancel to discard this draft.';
});
function placeEditor(left,top){
 const rect=editorDialog.getBoundingClientRect(),vw=document.documentElement.clientWidth,vh=window.innerHeight;
 const maxX=Math.max(0,vw-rect.width),maxY=Math.max(0,vh-rect.height);
 editorDialog.style.margin='0';
 editorDialog.style.left=Math.max(0,Math.min(maxX,left))+'px';
 editorDialog.style.top=Math.max(0,Math.min(maxY,top))+'px';
}
editorHandle.addEventListener('pointerdown',e=>{
 if(e.button!==0||!editorDialog.open)return;
 const b=editorDialog.getBoundingClientRect();editorDrag={id:e.pointerId,x:e.clientX-b.left,y:e.clientY-b.top};outsideStart=false;
 editorHandle.setPointerCapture(e.pointerId);e.preventDefault();
});
editorHandle.addEventListener('pointermove',e=>{if(editorDrag?.id===e.pointerId)placeEditor(e.clientX-editorDrag.x,e.clientY-editorDrag.y);});
function stopEditorDrag(e){if(editorDrag?.id===e.pointerId)editorDrag=null;}
for(const type of ['pointerup','pointercancel','lostpointercapture'])editorHandle.addEventListener(type,stopEditorDrag);
editorDialog.addEventListener('close',resetEditorPosition);
window.addEventListener('resize',()=>{if(editorDialog.open&&editorDialog.style.left){const b=editorDialog.getBoundingClientRect();placeEditor(b.left,b.top);}});

$('deleteSample').onclick=()=>{if(!editing?.id)return;if(state.samples.some(a=>a.parentId===editing.id))return photoMessage('Remove child-sample links before deleting their parent.');if(!confirm('Permanently delete this sample record?'))return;mutate(s=>{s.samples=s.samples.filter(a=>a.id!==editing.id);s.history.push({time:new Date().toISOString(),action:'Delete',sample:editing.id,name:editing.name,from:E.location(editing),to:''});});selectedId='';$('editor').close();render();};
function destinations(){let b=state.boxes.find(x=>x.id===$('destBox').value);opt($('destLevel'),Array.from({length:b.levels},(_,i)=>[String(i+1),'Level '+(i+1)]),$('destLevel').value);freeSlots();}
function freeSlots(){opt($('destSlot'),E.slotList(state.boxes.find(b=>b.id===$('destBox').value)).filter(k=>!E.occupied(state,$('destBox').value,Number($('destLevel').value),k)),slot);}
function destination(action){let a=sample();if(!a)return;destAction=action;$('moveTitle').textContent=(action==='duplicate'?'Duplicate ':'Move / return ')+a.name;opt($('destBox'),state.boxes.map(b=>[b.id,b.name]),boxId);destinations();$('destination').showModal();}$('destBox').onchange=destinations;$('destLevel').onchange=freeSlots;$('move').onclick=()=>destination('move');$('duplicate').onclick=()=>destination('duplicate');$('moveForm').onsubmit=e=>{e.preventDefault();let a=sample(),b=$('destBox').value,l=Number($('destLevel').value),k=$('destSlot').value;if(!k)return status('No free slot on this level');try{let next=destAction==='duplicate'?E.upsert(state,{...E.copy(a),id:undefined,name:a.name+' copy',box:b,level:l,slot:k,out:false}):E.move(state,a.id,b,l,k,false);boxId=b;level=l;slot=k;selectedId=destAction==='duplicate'?next.samples.at(-1).id:a.id;commit(next);$('destination').close();}catch(e){status(e.message);}};
$('checkout').onclick=()=>{let a=sample();if(a&&confirm('Check out '+a.name+'?'))try{commit(E.move(state,a.id,a.box,a.level,a.slot,true));selectedId=a.id;slot='';render();}catch(e){status(e.message);}};$('undo').onclick=()=>{try{commit(E.undo(state));status('Last movement undone');}catch(e){status(e.message);}};
$('batch').onclick=()=>{$('batchCategory').value=defaultCategory();$('batchDialog').showModal();};$('batchForm').onsubmit=e=>{e.preventDefault();try{let names=$('batchNames').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),keys=E.slotList(box()),i=keys.indexOf(slot);if(i>=0)keys=[...keys.slice(i),...keys.slice(0,i)];keys=keys.filter(k=>!E.occupied(state,boxId,level,k));if(names.length>keys.length)throw Error('Not enough free slots on this level');let s=state,p=$('batchProject').value.trim();names.forEach((name,i)=>s=E.upsert(s,{...makeRecord(name,$('batchMaterial').value.trim(),p,keys[i]),category:$('batchCategory').value.trim()||defaultCategory()}));if(p&&!s.projects.includes(p))s.projects.push(p);commit(s);$('batchDialog').close();status(names.length+' samples registered');}catch(e){status(e.message);}};
$('projects').onclick=()=>{let name=ask('Add a project (existing: '+state.projects.join(', ')+')');if(name&&!state.projects.includes(name))mutate(s=>s.projects.push(name));};
$('inventory').onclick=()=>{$('listTitle').textContent='Inventory · '+state.samples.length+' records';let t=el('table');for(let a of state.samples){let tr=el('tr');tr.append(el('td',a.name),el('td',a.material||''),el('td',loc(a)));tr.onclick=()=>{$('listDialog').close();selectSample(a);openEditor(a)};t.append(tr);}$('listContent').replaceChildren(t);$('listDialog').showModal();};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
function download(blob,name){let url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function filename(suffix){return 'Sample-inventory-'+new Date().toISOString().slice(0,10)+'-r'+state.revision+'.'+suffix;}
let linkedFile=null,linkedStamp=null,autoUpdate=false,excelBusy=false,autoTimer=null,linkInventoryId=null,internalWorkbook=null,internalId=null,internalRevision=-1;
const canLink=typeof window.showSaveFilePicker==='function'&&typeof window.showOpenFilePicker==='function';
const excelType={description:'Excel inventory',accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}};
const fileStamp=f=>({size:f.size,modified:f.lastModified});
function paintLink(){
 $('linkedName').textContent=linkedFile?linkedFile.name:canLink?'No Excel file linked':'Browser download mode';
 $('linkedName').title=linkedFile?linkedFile.name:'Select a workbook to update directly';
 $('autoExcel').textContent='Auto-update '+(autoUpdate?'ON':'OFF');
 $('autoExcel').setAttribute('aria-pressed',String(autoUpdate));$('autoExcel').disabled=!state||excelBusy;
 $('changeExcel').textContent=canLink?'Change file':'Download mode';$('changeExcel').disabled=!canLink||excelBusy;
 $('save').disabled=$('saveExcel').disabled=$('saveExit').disabled=$('downloadExcel').disabled=excelBusy||!state;
}
function clearLink(){clearTimeout(autoTimer);linkedFile=null;linkedStamp=null;linkInventoryId=null;autoUpdate=false;internalWorkbook=null;internalId=null;internalRevision=-1;paintLink();}
async function permission(handle,interactive){
 if(!handle)return false;
 const opts={mode:'readwrite'};
 if(await handle.queryPermission(opts)==='granted')return true;
 return interactive&&(await handle.requestPermission(opts)==='granted');
}
function scheduleExcel(){
 clearTimeout(autoTimer);
 if(autoUpdate&&internalDirty()&&!excelBusy)
 autoTimer=setTimeout(()=>updateInternal(false),700);
}
async function workbookBytes(snap){
 if(internalWorkbook&&internalId===snap.id&&internalRevision===snap.revision)return internalWorkbook;
 const bytes=await ETWorkbook.write(snap);
 if(state?.id===snap.id){internalWorkbook=bytes;internalId=snap.id;internalRevision=snap.revision;}
 return bytes;
}
async function updateInternal(manual=true){
 if(!state||excelBusy)return;
 clearTimeout(autoTimer);excelBusy=true;paintLink();let completed=false;
 try{
  const snap=E.copy(state);status('Updating internal Excel workbook…');
  await workbookBytes(snap);await persist();completed=true;
  status('Internal Excel updated. No file downloaded or written to disk.');
 }catch(e){if(!manual){autoUpdate=false;await persist();}status('Internal Excel update failed: '+e.message+' · Inventory retained.');}
 finally{excelBusy=false;paintLink();paintSave();if(completed)scheduleExcel();}
}
async function chooseTarget(){
 // Run the picker directly from the user gesture, before asynchronous workbook generation.
 const handle=await window.showSaveFilePicker({suggestedName:'Sample_Inventory.xlsx',types:[excelType],excludeAcceptAllOption:true});
 // Save picker may return an existing file. Check its state before allowing replacement.
 const f=await handle.getFile();
 if(f.size){
  let existing;try{existing=await ETWorkbook.read(f);}catch{throw Error('Selected workbook is not a Sample Tracker inventory. Choose a new filename to avoid overwriting unrelated data.');}
  if(existing.id!==state.id)throw Error('That workbook belongs to another inventory. Choose a new filename or open that inventory first.');
  if(existing.revision>state.revision)throw Error('Selected workbook contains a newer inventory revision. Open it first or choose a new filename.');
  if(!confirm('Replace the existing inventory workbook '+handle.name+' with this session’s inventory?'))return false;
 }
 linkedFile=handle;linkedStamp=fileStamp(f);linkInventoryId=state.id;exportedRevision=-1;paintLink();await persist();return true;
}
async function downloadCopy(exit=false,markExport=false){
 if(!state||excelBusy)return false;
 excelBusy=true;paintLink();const snap=E.copy(state);
 try{
  status('Creating Excel workbook…');const data=await workbookBytes(snap);
  download(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'Sample-inventory-'+new Date().toISOString().slice(0,10)+'-r'+snap.revision+'.xlsx');
  if(markExport&&!linkedFile&&state.id===snap.id){exportedRevision=snap.revision;await persist();}
  await persist();status('Excel download initiated. Keep the latest workbook.');
  if(exit&&state.id===snap.id&&state.revision===snap.revision){allowExit=true;location.href='../../';}
  else if(exit)status('Inventory changed during export; save again before leaving.');
  return true;
 }catch(e){status('Excel download failed: '+e.message);return false;}
 finally{excelBusy=false;paintLink();paintSave();scheduleExcel();}
}
async function exportExcel(exit=false,interactive=true,change=false){
 if(!state||excelBusy)return;
 if(!canLink){if(interactive)await downloadCopy(exit,true);return;}
 clearTimeout(autoTimer);excelBusy=true;paintLink();let completed=false;
 try{
  if(change||!linkedFile||linkInventoryId!==state.id){if(!interactive)return;if(!await chooseTarget())return;}
  if(!await permission(linkedFile,interactive)){autoUpdate=false;await persist();status('Excel permission not granted. Click Save Excel to reconnect, or Download copy.');return;}
  const handle=linkedFile,snap=E.copy(state);
  // Detect external changes before and after generation, including edits made in desktop Excel.
  const check=async()=>{const f=await handle.getFile(),actual=fileStamp(f);if(linkedStamp&&(actual.size!==linkedStamp.size||actual.modified!==linkedStamp.modified))throw Error('Linked workbook changed outside Sample Tracker. Reopen it or choose a new file to avoid overwriting changes.');};
  await check();status('Updating '+handle.name+'…');const data=await workbookBytes(snap);await check();
  if(state.id!==snap.id||linkedFile!==handle)throw Error('Inventory or linked file changed; update again.');
  const stream=await handle.createWritable();try{await stream.write(data);await stream.close();}catch(e){try{await stream.abort();}catch{}throw e;}
  linkedStamp=fileStamp(await handle.getFile());exportedRevision=snap.revision;await persist();completed=true;
  status('Updated '+handle.name+' in place.');
  if(exit&&state.revision===snap.revision){allowExit=true;location.href='../../';}else if(exit)status('Inventory changed during save; update again before leaving.');
 }catch(e){if(e.name==='AbortError'){status('Excel selection cancelled.');}else{if(!interactive||autoUpdate){autoUpdate=false;await persist();}status('Excel update failed: '+e.message+' · Local inventory retained.');}}
 finally{excelBusy=false;paintLink();paintSave();if(completed)scheduleExcel();}
}
$('save').onclick=()=>updateInternal();$('saveExcel').onclick=()=>exportExcel();$('changeExcel').onclick=()=>exportExcel(false,true,true);$('downloadExcel').onclick=()=>downloadCopy();
$('autoExcel').onclick=async()=>{
 if(!state||excelBusy)return;
 autoUpdate=!autoUpdate;if(!autoUpdate)clearTimeout(autoTimer);
 paintLink();await persist();scheduleExcel();
};
$('backup').onclick=()=>{if(state)download(new Blob([JSON.stringify(state)],{type:'application/json'}),filename('json'));};
$('exit').onclick=()=>$('exitDialog').showModal();$('saveExit').onclick=()=>exportExcel(true);let allowExit=false;
$('leave').onclick=async()=>{if(excelBusy){status('Wait until the Excel write finishes.');return;}clearTimeout(autoTimer);await persist();allowExit=true;location.href='../../';};
$('back').onclick=e=>{if(state){e.preventDefault();$('exitDialog').showModal();}};
window.addEventListener('beforeunload',e=>{if(!allowExit&&(dirty()||excelBusy)){e.preventDefault();e.returnValue='';}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&state){e.preventDefault();updateInternal();}});
async function openInventory(){
 if(excelBusy)return;
 if(!canLink){$('file').click();return;}
 try{
  const [handle]=await window.showOpenFilePicker({types:[excelType,{description:'Inventory backup',accept:{'application/json':['.json']}}],multiple:false});
  const f=await handle.getFile(),s=await ETWorkbook.read(f);
  if((state||recovery)&&!confirm('Replace current local recovery inventory with '+f.name+'? Back up the current inventory first if needed.'))return;
  clearLink();if(/\.xlsx$/i.test(f.name)){linkedFile=handle;linkedStamp=fileStamp(f);linkInventoryId=s.id;}
  start(s,/\.xlsx$/i.test(f.name)?s.revision:-1);paintLink();status('Opened '+f.name);
 }catch(e){if(e.name!=='AbortError'){status('Import failed: '+e.message);if($('welcome').open)$('recoveryInfo').textContent='Import failed: '+e.message;}}
}
$('import').onclick=openInventory;$('openStart').onclick=openInventory;
$('file').onchange=async()=>{let f=$('file').files[0];$('file').value='';if(!f||excelBusy)return;try{let s=await ETWorkbook.read(f);if((state||recovery)&&!confirm('Replace the current local recovery inventory with '+f.name+'? Export or back up the old inventory first if needed.'))return;clearLink();start(s,/\.xlsx?$/i.test(f.name)?s.revision:-1);status('Opened '+f.name);}catch(e){status('Import failed: '+e.message);if($('welcome').open)$('recoveryInfo').textContent='Import failed: '+e.message;}};
$('newStart').onclick=()=>{if(recovery&&!confirm('Start a new inventory and replace the saved recovery copy?'))return;clearLink();start(E.fresh());};
$('resume').onclick=()=>{if(recovery){clearLink();if(canLink&&recovery.linkedFile&&recovery.linkInventoryId===recovery.state.id){linkedFile=recovery.linkedFile;linkedStamp=recovery.linkedStamp;linkInventoryId=recovery.linkInventoryId;autoUpdate=!!recovery.autoUpdate;}if(recovery.internalWorkbook&&recovery.internalId===recovery.state.id){internalWorkbook=recovery.internalWorkbook;internalId=recovery.internalId;internalRevision=recovery.internalRevision;}autoUpdate=!!recovery.autoUpdate;start(recovery.state,recovery.exportedRevision);paintLink();scheduleExcel();}};

/* Ordinary dialogs dismiss on backdrop clicks, not drags. Editor and startup have separate policies. */
function isDialogBackdrop(d,e){
 const b=d.getBoundingClientRect();
 return e.target===d&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom);
}
for(const d of document.querySelectorAll('dialog:not(#editor):not(#welcome)')){
 let startedOutside=false;
 d.addEventListener('pointerdown',e=>{startedOutside=e.button===0&&isDialogBackdrop(d,e);});
 d.addEventListener('pointercancel',()=>{startedOutside=false;});
 d.addEventListener('close',()=>{startedOutside=false;});
 d.addEventListener('click',e=>{
  const dismiss=d.open&&startedOutside&&isDialogBackdrop(d,e);
  startedOutside=false;
  if(!dismiss)return;
  e.preventDefault();e.stopPropagation();
  if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();
 });
}

$('welcome').addEventListener('cancel',e=>e.preventDefault());
(async()=>{try{db=await openDB();recovery=await dbRead();if(recovery)E.validate(recovery.state);$('resume').disabled=!recovery;$('recoveryInfo').textContent=recovery?'Saved recovery: '+recovery.state.samples.length+' records · '+new Date(recovery.state.updated).toLocaleString():'No local recovery inventory yet.';}catch(e){recovery=null;$('resume').disabled=true;$('recoveryInfo').textContent='Local recovery unavailable: '+e.message+' — export your workbook regularly.';}paintLink();$('welcome').showModal();})();

'use strict';
const $=id=>document.getElementById(id),E=ETCore,el=(tag,t)=>{let x=document.createElement(tag);if(t!==undefined)x.textContent=t;return x},status=t=>$('status').textContent=t,tech=['SEM','TEM','EDX','XRD','XPS','FTIR','DRS','PL','TGA','BET','CV','LSV','EIS','CA','CP','Photocatalysis','Electrocatalysis','NMR','ICP','Raman','Other'];let state=null,recovery=null,boxId='',level=1,slot='',selectedId='',editImages=[],editing=null,destAction='',exportedRevision=-1,db=null,saveQueue=Promise.resolve(),openFromWelcome=false,photoBusy=false;
function openDB(){return new Promise((resolve,reject)=>{let req=indexedDB.open('PlotBenchElectrodeTracker',1);req.onupgradeneeded=()=>req.result.createObjectStore('inventory');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function dbRead(){return new Promise((resolve,reject)=>{let t=db.transaction('inventory','readonly'),r=t.objectStore('inventory').get('current');r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}
function dbWrite(value){return new Promise((resolve,reject)=>{let t=db.transaction('inventory','readwrite');t.objectStore('inventory').put(value,'current');t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Recovery save aborted'));});}
function dirty(){return !!state&&state.revision!==exportedRevision;}
function internalDirty(){return !!state&&(!internalWorkbook||internalId!==state.id||internalRevision!==state.revision);}
function paintSave(msg){$('save').classList.toggle('dirty',internalDirty());$('saveExcel').classList.toggle('dirty',dirty());$('saveState').textContent=recoveryProblem?'Recovery failed — export backup':msg||(excelBusy?'Saving workbook…':recoveryPending?'Saving browser recovery…':dirty()?recoveryOK?'Browser saved · Excel pending':'Excel pending':linkedFile?'All changes saved · Excel synchronised':'Saved revision · no linked Excel file');}
function persist(){if(!state)return Promise.resolve();let v={state:E.copy(state),exportedRevision,linkedFile,linkedStamp,linkInventoryId,autoUpdate,saveMode,internalWorkbook,internalId,internalRevision};recoveryPending++;paintSave('Saving local recovery…');saveQueue=saveQueue.catch(()=>{}).then(async()=>{if(!db)throw Error('Local database unavailable');await dbWrite(v);recoveryOK=true;recoveryProblem='';await snapshotWrite(v.state).catch(e=>status('Inventory saved, but optional recovery snapshot failed: '+e.message));}).catch(e=>{recoveryOK=false;recoveryProblem=e.message;status('Local recovery failed: '+e.message);}).finally(()=>{recoveryPending--;paintSave();});return saveQueue;}
function commit(next){state=E.validate(next);render();persist();scheduleExcel();}
function mutate(fn){try{let next=E.copy(state);fn(next);commit(E.bump(next));}catch(e){status(e.message);}}
const box=()=>state?.boxes.find(x=>x.id===boxId),sample=()=>state?.samples.find(x=>x.id===selectedId)||E.occupied(state,boxId,level,slot),loc=a=>a.out?(a.previousStorage?'Checked out · formerly '+a.previousStorage:'Checked out'):(state.boxes.find(b=>b.id===a.box)?.name||'?')+' / L'+String(a.level).padStart(2,'0')+' / '+a.slot;
function selectSample(a){selectedId=a.id;if(!a.out){boxId=a.box;level=a.level;slot=a.slot;}else slot='';render();}
function start(s,rev=-1){state=E.validate(s);if(s.journalSchema===2){internalWorkbook=null;internalRevision=-1;}exportedRevision=rev;boxId=s.boxes[0].id;level=1;slot='';selectedId='';if($('welcome').open)$('welcome').close();render();persist();paintLink();}
function opt(e,items,selected,empty){e.replaceChildren();if(empty!==undefined){let o=el('option',empty);o.value='';e.append(o);}for(let a of items){let [v,t]=Array.isArray(a)?a:[a,a],o=el('option',t);o.value=v;e.append(o);}if([...e.options].some(o=>o.value===selected))e.value=selected;}
const uniq=a=>[...new Set(a.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
function filters(){let s=state.samples;opt($('customFilter'),state.customFields.map(f=>[f.id,f.name]),$('customFilter').value,'All');for(let [id,items] of [['categoryFilter',uniq(s.map(a=>a.category))],['projectFilter',uniq([...state.projects,...s.map(a=>a.project)])],['materialFilter',uniq(s.map(a=>a.material))],['conditionFilter',uniq(s.map(a=>a.condition))],['techFilter',tech]])opt($(id),items,$(id).value,'All');}
function matching(){let q=$('search').value.toLowerCase(),cat=$('categoryFilter').value,p=$('projectFilter').value,m=$('materialFilter').value,c=$('conditionFilter').value,t=$('techFilter').value;return state.samples.filter(a=>journalSampleMatch(a)&&(!q||[a.name,a.material,a.id,a.project,a.comments,a.category,a.batchNumber,a.container].join(' ').toLowerCase().includes(q))&&(!cat||a.category===cat)&&(!p||a.project===p)&&(!m||a.material===m)&&(!c||a.condition===c)&&(!t||($('missing').checked?!a.techniques.includes(t):a.techniques.includes(t))));}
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
function render(){if(!state)return;if(!box()){boxId=state.boxes[0].id;level=1;}level=Math.min(level,box().levels);let b=box();$('boxes').replaceChildren(...state.boxes.map(x=>{let k=el('button');k.className='boxCard'+(x.id===boxId?' selected':'');k.style.setProperty('--box-color',boxColors[x.type]||'#a68045');k.innerHTML=boxArt(x.levels,x.id===boxId?level:0,x.type);k.setAttribute('aria-pressed',String(x.id===boxId));let t=el('div');let kind=el('small',x.type);kind.className='boxType';t.append(el('strong',x.name),kind,el('small',x.levels+' levels · '+x.rows+'×'+x.cols),el('small',state.samples.filter(a=>a.box===x.id&&!a.out).length+' samples'));k.append(t);k.onclick=()=>{boxId=x.id;level=1;slot='';selectedId='';render()};return k;}));$('levelsTitle').textContent=b.name+' · Levels';$('levels').replaceChildren(...Array.from({length:b.levels},(_,i)=>{let k=el('button','L'+String(i+1).padStart(2,'0'));k.className=level===i+1?'selected':'';k.onclick=()=>{level=i+1;slot='';selectedId='';render()};return k;}));$('location').textContent=b.name+' / Level '+String(level).padStart(2,'0');filters();let matches=matching(),ids=new Set(matches.map(a=>a.id)),filtering=!!($('search').value||$('categoryFilter').value||$('projectFilter').value||$('materialFilter').value||$('conditionFilter').value||$('techFilter').value||$('dateFrom').value||$('dateTo').value||$('customFilter').value);$('slots').style.setProperty('--slot-cols',b.cols);$('slots').style.setProperty('--slot-rows',b.rows);$('slots').replaceChildren(...E.slotList(b).map(k=>{let a=E.occupied(state,boxId,level,k),bt=el('button',k);bt.className='slot'+(a?' occupied':'')+(slot===k?' selected':'')+(a&&filtering&&ids.has(a.id)?' match':'');if(a){bt.append(el('span',a.name));bt.title=a.name+' · '+a.category+' · '+a.material;}else bt.title=k+' · Empty';bt.onclick=e=>{slot=k;selectedId=a?.id||'';if(touchLayout()||e.pointerType==='touch'||e.detail===0){render();openEditor(a);}else{for(let node of $('slots').children)node.classList.toggle('selected',node===bt);$('selection').textContent=a?a.name+' · '+loc(a):k+' · Empty';$('register').disabled=false;for(let id of ['move','checkout','duplicate'])$(id).disabled=!a||id==='checkout'&&a.out;}};bt.ondblclick=()=>{if(!$('editor').open){slot=k;selectedId=a?.id||'';openEditor(a)}};return bt;}));let a=sample();$('selection').textContent=a?a.name+' · '+loc(a):slot?slot+' · Empty':'Select a slot';$('register').disabled=!slot&&!a;for(let id of ['move','checkout','duplicate'])$(id).disabled=!a||id==='checkout'&&a.out;$('count').textContent=state.samples.length+' registered · '+(state.boxes.reduce((sum,b)=>sum+b.levels*b.rows*b.cols,0)-state.samples.filter(a=>!a.out).length)+' free slots · '+matches.length+' matching';$('found').replaceChildren(...matches.map(a=>{let tr=el('tr');tr.append(el('td',a.name+' · '+a.category+(a.material?' · '+a.material:'')),el('td',loc(a)));tr.onclick=()=>{selectSample(a);if(touchLayout())openEditor(a);};tr.ondblclick=()=>{if(!$('editor').open)openEditor(a);};return tr;}));paintSave();}
for(let id of ['search','categoryFilter','projectFilter','materialFilter','conditionFilter','techFilter','missing','dateFrom','dateTo','customFilter','customFilterValue'])$(id).addEventListener(id==='search'?'input':'change',()=>{if(state)render()});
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
function makeRecord(name,material='',project='',k=slot){return {name,material,project,category:defaultCategory(),preparedDate:ETJournal.day(),registeredDate:ETJournal.day(),custom:{},experimentsMigrated:true,parentId:'',condition:'New',fabrication:'',comments:'',measurements:'',techniques:[],images:[],box:boxId,level,slot:k,out:false};}
for(let t of tech){let l=el('label');l.className='inline';let c=el('input');c.type='checkbox';c.value=t;l.append(c,document.createTextNode(t));$('techniques').append(l);}
function categoryFields(){$('electrodeFields').hidden=!/electrode/i.test($('category').value);}
$('category').addEventListener('input',categoryFields);
function openEditor(a){if(!state||$('editor').open||(!a&&!slot))return;editing=a?E.copy(a):makeRecord('');editImages=editing.images.slice();$('preparedDate').value=editing.preparedDate||'';$('registeredDate').value=editing.registeredDate||'';for(let id of ['name','material','project','condition','fabrication','comments','measurements','category','batchNumber','container','massMg','remainingMg','substrate','areaCm2','loadingMgCm2'])$(id).value=editing[id]??'';opt($('parentId'),state.samples.filter(x=>x.id!==editing.id).map(x=>[x.id,x.name+' · '+x.category]),editing.parentId,'None');categoryFields();sampleCustomDraft={...(editing.custom||{})};lastCustomProject=$('project').value.trim().toLowerCase();refreshSampleCustom();paintExperimentHistory();if(!$('condition').value)$('condition').value='Other';$('projectNames').replaceChildren(...uniq([...state.projects,...state.samples.map(x=>x.project)]).map(t=>{let o=el('option');o.value=t;return o;}));for(let c of $('techniques').querySelectorAll('input'))c.checked=editing.techniques.includes(c.value);$('editTitle').textContent=a?'Edit '+a.name:'Register '+slot;$('deleteSample').hidden=!a;$('deleteSample').textContent='Archive record';$('photos').value='';editorSession++;photoPending=0;photoBusy=false;photoMessage('');showImages();$('editorError').textContent='';resetEditorPosition();initialEditorFields=editorFieldsSnapshot();$('editor').showModal();if(!touchLayout())$('name').focus({preventScroll:true});else $('editTitle').focus({preventScroll:true});}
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
$('register').onclick=()=>openEditor(sample());$('editForm').onsubmit=e=>{e.preventDefault();$('editorError').textContent='';if(photoBusy){$('editorError').textContent='Images are still loading. Please save once they are ready.';return;}try{let a={...editing,preparedDate:$('preparedDate').value,registeredDate:$('registeredDate').value,custom:readCustom($('sampleCustom'),sampleCustomDraft),images:editImages.slice(),techniques:[...$('techniques').querySelectorAll('input:checked')].map(c=>c.value)};for(let id of ['name','material','project','condition','fabrication','comments','measurements','category','parentId','batchNumber','container','substrate'])a[id]=$(id).value.trim();for(let id of ['massMg','remainingMg','areaCm2','loadingMgCm2']){let v=$(id).value;a[id]=v===''?null:Number(v);if(a[id]!==null&&(!Number.isFinite(a[id])||a[id]<0))throw Error('Invalid quantity');}if(a.massMg!==null&&a.remainingMg!==null&&a.remainingMg>a.massMg)throw Error('Remaining mass exceeds original mass');if(!a.name)throw Error('Sample name required');if(!a.category)throw Error('Sample type required');if(a.id&&JSON.stringify(a)===JSON.stringify(editing)){$('editor').close();return;}let s=E.upsert(state,a);const saved=s.samples.find(x=>x.id===a.id)||s.samples.at(-1);for(const t of a.techniques)if(!s.experiments.some(x=>x.sampleId===saved.id&&x.technique===t))s.experiments.push({id:E.uid(),sampleId:saved.id,technique:t,date:'',project:a.project,notes:'',custom:{},legacy:true});ETJournal.syncTech(s);learnOptions(s,saved.custom);if(a.project&&!s.projects.includes(a.project))s.projects.push(a.project);selectedId=a.id||s.samples.at(-1).id;commit(s);$('editor').close();status('Sample saved');}catch(e){$('editorError').textContent=e.message;status(e.message);}};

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

$('deleteSample').onclick=()=>{if(!editing?.id)return;if(state.samples.some(a=>a.parentId===editing.id))return photoMessage('Remove child-sample links before deleting their parent.');if(!confirm('Archive this sample and retain its scientific history?'))return;mutate(s=>{let a=s.samples.find(a=>a.id===editing.id);a.out=true;a.archived=true;a.updated=new Date().toISOString();s.history.push({time:new Date().toISOString(),action:'Archive',sample:editing.id,name:editing.name,from:E.location(editing),to:''});});selectedId='';$('editor').close();render();};
function destinations(){let b=state.boxes.find(x=>x.id===$('destBox').value);opt($('destLevel'),Array.from({length:b.levels},(_,i)=>[String(i+1),'Level '+(i+1)]),$('destLevel').value);freeSlots();}
function freeSlots(){opt($('destSlot'),E.slotList(state.boxes.find(b=>b.id===$('destBox').value)).filter(k=>!E.occupied(state,$('destBox').value,Number($('destLevel').value),k)),slot);}
function destination(action){let a=sample();if(!a)return;destAction=action;$('moveTitle').textContent=(action==='duplicate'?'Duplicate ':'Move / return ')+a.name;opt($('destBox'),state.boxes.map(b=>[b.id,b.name]),boxId);destinations();$('destination').showModal();}$('destBox').onchange=destinations;$('destLevel').onchange=freeSlots;$('move').onclick=()=>destination('move');$('duplicate').onclick=()=>destination('duplicate');$('moveForm').onsubmit=e=>{e.preventDefault();let a=sample(),b=$('destBox').value,l=Number($('destLevel').value),k=$('destSlot').value;if(!k)return status('No free slot on this level');try{let next=destAction==='duplicate'?E.upsert(state,{...E.copy(a),id:undefined,techniques:[],preparedDate:'',registeredDate:ETJournal.day(),experimentsMigrated:true,name:a.name+' copy',box:b,level:l,slot:k,out:false}):E.move(state,a.id,b,l,k,false);boxId=b;level=l;slot=k;selectedId=destAction==='duplicate'?next.samples.at(-1).id:a.id;commit(next);$('destination').close();}catch(e){status(e.message);}};
$('checkout').onclick=()=>{let a=sample();if(a&&confirm('Check out '+a.name+'?'))try{commit(E.move(state,a.id,a.box,a.level,a.slot,true));selectedId=a.id;slot='';render();}catch(e){status(e.message);}};$('undo').onclick=()=>{try{commit(E.undo(state));status('Last movement undone');}catch(e){status(e.message);}};
$('projects').onclick=()=>{openJournal();projectOverview()};
$('inventory').onclick=()=>{$('listTitle').textContent='Inventory · '+state.samples.length+' records';let t=el('table');for(let a of state.samples){let tr=el('tr');tr.append(el('td',a.name),el('td',a.material||''),el('td',loc(a)));tr.onclick=()=>{$('listDialog').close();selectSample(a);openEditor(a)};t.append(tr);}$('listContent').replaceChildren(t);$('listDialog').showModal();};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
function download(blob,name){let url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function filename(suffix){return 'Sample-inventory-'+new Date().toISOString().slice(0,10)+'-r'+state.revision+'.'+suffix;}
let saveMode='manual',recoveryOK=false,recoveryPending=0,recoveryProblem='',linkedFile=null,linkedStamp=null,autoUpdate=false,excelBusy=false,autoTimer=null,linkInventoryId=null,internalWorkbook=null,internalId=null,internalRevision=-1;
const canLink=typeof window.showSaveFilePicker==='function'&&typeof window.showOpenFilePicker==='function';
const excelType={description:'Excel inventory',accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}};
const fileStamp=f=>({size:f.size,modified:f.lastModified});
function paintLink(){
 $('linkedName').textContent=linkedFile?linkedFile.name:canLink?'No Excel file linked':'Browser download mode';
 $('linkedName').title=linkedFile?linkedFile.name:'Select a workbook to update directly';
 $('saveMode').value=saveMode;$('saveMode').disabled=!state||excelBusy;$('autoExcel').textContent='Auto-update '+(autoUpdate?'ON':'OFF');
 $('autoExcel').setAttribute('aria-pressed',String(autoUpdate));$('autoExcel').disabled=!state||excelBusy;
 $('changeExcel').textContent=canLink?'Change file':'Download mode';$('changeExcel').disabled=!canLink||excelBusy;
 $('save').disabled=$('saveExcel').disabled=$('saveExit').disabled=$('downloadExcel').disabled=excelBusy||!state;
}
function clearLink(){clearTimeout(autoTimer);linkedFile=null;linkedStamp=null;linkInventoryId=null;autoUpdate=false;saveMode='manual';internalWorkbook=null;internalId=null;internalRevision=-1;paintLink();}
async function permission(handle,interactive){
 if(!handle)return false;
 const opts={mode:'readwrite'};
 if(await handle.queryPermission(opts)==='granted')return true;
 return interactive&&(await handle.requestPermission(opts)==='granted');
}
function scheduleExcel(){
 clearTimeout(autoTimer);
 if(!excelBusy&&state){if(saveMode==='disk'&&dirty()&&linkedFile)autoTimer=setTimeout(()=>exportExcel(false,false),3000);else if(saveMode==='internal'&&internalDirty())autoTimer=setTimeout(()=>updateInternal(false),700);}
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
 }catch(e){if(!manual){autoUpdate=false;saveMode='manual';await persist();}status('Internal Excel update failed: '+e.message+' · Inventory retained.');}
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
 linkedFile=handle;linkedStamp=fileStamp(f);linkInventoryId=state.id;saveMode='disk';autoUpdate=true;exportedRevision=-1;paintLink();await persist();return true;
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
  if(!await permission(linkedFile,interactive)){autoUpdate=false;saveMode='manual';await persist();status('Excel permission not granted. Click Save Excel to reconnect, or Download copy.');return;}
  const handle=linkedFile,snap=E.copy(state);
  // Detect external changes before and after generation, including edits made in desktop Excel.
  const check=async()=>{const f=await handle.getFile(),actual=fileStamp(f);if(linkedStamp&&(actual.size!==linkedStamp.size||actual.modified!==linkedStamp.modified))throw Error('Linked workbook changed outside Sample Tracker. Reopen it or choose a new file to avoid overwriting changes.');};
  await check();status('Updating '+handle.name+'…');const data=await workbookBytes(snap);await check();
  if(state.id!==snap.id||linkedFile!==handle)throw Error('Inventory or linked file changed; update again.');
  const stream=await handle.createWritable();try{await stream.write(data);await stream.close();}catch(e){try{await stream.abort();}catch{}throw e;}
  linkedStamp=fileStamp(await handle.getFile());exportedRevision=snap.revision;await persist();completed=true;
  status('Updated '+handle.name+' in place.');
  if(exit&&state.revision===snap.revision){allowExit=true;location.href='../../';}else if(exit)status('Inventory changed during save; update again before leaving.');
 }catch(e){if(e.name==='AbortError'){status('Excel selection cancelled.');}else{if(!interactive||saveMode!=='manual'){autoUpdate=false;saveMode='manual';await persist();}status('Excel update failed: '+e.message+' · Local inventory retained.');}}
 finally{excelBusy=false;paintLink();paintSave();if(completed)scheduleExcel();}
}
$('save').onclick=()=>updateInternal();$('saveExcel').onclick=()=>exportExcel();$('changeExcel').onclick=()=>exportExcel(false,true,true);$('downloadExcel').onclick=()=>downloadCopy();
$('saveMode').onchange=async()=>{if(!state||excelBusy)return;let requested=$('saveMode').value;if(requested==='disk'){if(!linkedFile){saveMode='manual';paintLink();await exportExcel(false,true);if(!linkedFile||dirty())return;}try{if(!await permission(linkedFile,true))throw Error('Permission not granted')}catch(e){saveMode='manual';paintLink();status(e.message);return}}saveMode=requested;autoUpdate=saveMode!=='manual';paintLink();await persist();scheduleExcel()};
$('backup').onclick=()=>{if(state)download(new Blob([JSON.stringify(state)],{type:'application/json'}),filename('json'));};
$('exit').onclick=()=>$('exitDialog').showModal();$('saveExit').onclick=()=>exportExcel(true);let allowExit=false;
$('leave').onclick=async()=>{if(excelBusy){status('Wait until the Excel write finishes.');return;}clearTimeout(autoTimer);await persist();allowExit=true;location.href='../../';};
$('back').onclick=e=>{if(state){e.preventDefault();$('exitDialog').showModal();}};
window.addEventListener('beforeunload',e=>{if(!allowExit&&(dirty()||excelBusy||recoveryPending||recoveryProblem||hasOpenDraft())){e.preventDefault();e.returnValue='';}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&state){e.preventDefault();updateInternal();}});
async function openInventory(){
 if(excelBusy)return;
 if(!canLink){$('file').click();return;}
 try{
  const [handle]=await window.showOpenFilePicker({types:[excelType,{description:'Inventory backup',accept:{'application/json':['.json']}}],multiple:false});
  const f=await handle.getFile(),s=await ETWorkbook.read(f);await acceptImport(f,s,handle);
 }catch(e){if(e.name!=='AbortError'){status('Import failed: '+e.message);if($('welcome').open)$('recoveryInfo').textContent='Import failed: '+e.message;}}
}
$('import').onclick=openInventory;$('openStart').onclick=openInventory;
$('file').onchange=async()=>{let f=$('file').files[0];$('file').value='';if(!f||excelBusy)return;try{let s=await ETWorkbook.read(f);await acceptImport(f,s,null);}catch(e){status('Import failed: '+e.message);if($('welcome').open)$('recoveryInfo').textContent='Import failed: '+e.message;}};
$('newStart').onclick=()=>{if((state||recovery)&&!confirm('Start a new inventory? The previous committed inventory remains in local recovery backups if browser storage is available.'))return;clearLink();start(E.fresh());};
$('resume').onclick=()=>{if(recovery){clearLink();if(canLink&&recovery.linkedFile&&recovery.linkInventoryId===recovery.state.id){linkedFile=recovery.linkedFile;linkedStamp=recovery.linkedStamp;linkInventoryId=recovery.linkInventoryId;autoUpdate=!!recovery.autoUpdate;}if(recovery.internalWorkbook&&recovery.internalId===recovery.state.id){internalWorkbook=recovery.internalWorkbook;internalId=recovery.internalId;internalRevision=recovery.internalRevision;}saveMode=recovery.saveMode||(linkedFile?'disk':recovery.autoUpdate?'internal':'manual');if(saveMode==='disk'&&!linkedFile)saveMode='manual';autoUpdate=saveMode!=='manual';start(recovery.state,recovery.exportedRevision);paintLink();scheduleExcel();}};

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
(async()=>{try{db=await openDB();recovery=await dbRead();if(recovery){E.validate(recovery.state);recoveryOK=true;}$('resume').disabled=!recovery;$('recoveryInfo').textContent=recovery?'Saved recovery: '+recovery.state.samples.length+' records · '+new Date(recovery.state.updated).toLocaleString():'No local recovery inventory yet.';}catch(e){recovery=null;$('resume').disabled=true;$('recoveryInfo').textContent='Local recovery unavailable: '+e.message+' — export your workbook regularly.';}paintLink();$('welcome').showModal();})();

const J=ETJournal;
function journalSampleMatch(a){const from=$('dateFrom').value,to=$('dateTo').value,id=$('customFilter').value,v=$('customFilterValue').value.toLowerCase(),es=J.events(state).filter(e=>e.sampleId===a.id&&J.matchesDate(e,from,to));if((from||to)&&!es.length)return false;if(!id)return true;return (!from&&!to&&String(a.custom?.[id]??'').toLowerCase().includes(v)&&Object.hasOwn(a.custom||{},id))||es.some(e=>Object.hasOwn(e.custom||{},id)&&String(e.custom[id]).toLowerCase().includes(v))||((from||to)&&Object.hasOwn(a.custom||{},id)&&String(a.custom[id]).toLowerCase().includes(v))}
function paintCustom(target,scope,project,values={}){target.replaceChildren();for(const f of J.activeFields(state,scope,project)){let l=el('label',f.name+(f.required?' *':'')),input=el(f.type==='fixed'?'select':'input');input.dataset.field=f.id;input.required=!!f.required;if(f.type==='fixed')opt(input,f.options,values[f.id]||'','Select');else{input.type=['date','number'].includes(f.type)?f.type:'text';if(f.type==='number')input.step='any';if(f.type==='combo'){let dl=el('datalist');dl.id=target.id+'-'+f.id;for(const val of f.options){let o=el('option');o.value=val;dl.append(o)}input.setAttribute('list',dl.id);l.append(dl)}input.value=values[f.id]??''}l.append(input);target.append(l)}}
function readCustom(target,base={}){let out={...base};for(const i of target.querySelectorAll('[data-field]')){if(!i.checkValidity())throw Error('Complete required custom fields');out[i.dataset.field]=i.value.trim()}return out}
function learnOptions(s,values){for(const f of s.customFields)if(f.type==='combo'&&values?.[f.id]&&!f.options.includes(values[f.id]))f.options.push(values[f.id])}
let sampleCustomDraft={};
function refreshSampleCustom(){
 const project=$('project').value.trim(),target=$('sampleCustom');
 paintCustom(target,'sample',project,sampleCustomDraft);
 const available=J.activeFields(state,'sample',project),all=state.customFields.filter(f=>!f.archived&&['sample','both'].includes(f.scope));
 $('sampleCustomSection').hidden=!all.length;
 $('sampleCustomHint').textContent=available.length?'':all.length?'Select the matching project to display its custom fields.':'';
 $('sampleCustomHint').hidden=!!available.length;
}
let lastCustomProject='';
$('project').addEventListener('input',()=>{
 if(!$('editor').open)return;
 const key=$('project').value.trim().toLowerCase();
 if(key===lastCustomProject)return;
 lastCustomProject=key;
 for(const i of $('sampleCustom').querySelectorAll('[data-field]'))sampleCustomDraft[i.dataset.field]=i.value;
 refreshSampleCustom();
});
function paintExperimentHistory(){const t=$('experimentHistory');t.replaceChildren();for(const e of state.experiments.filter(x=>x.sampleId===editing.id).sort((a,b)=>(b.date||'').localeCompare(a.date||''))){let r=el('div'),date=el('input');date.type='date';date.value=e.date||'';date.onchange=()=>{mutate(s=>{s.experiments.find(x=>x.id===e.id).date=date.value});paintExperimentHistory()};let del=el('button','Remove');del.type='button';del.onclick=()=>{if(confirm('Remove this experimental entry?')){mutate(s=>{s.experiments=s.experiments.filter(x=>x.id!==e.id);J.syncTech(s)});for(const c of $('techniques').querySelectorAll('input'))c.checked=state.samples.find(a=>a.id===editing.id).techniques.includes(c.value);paintExperimentHistory()}};r.className='activityRow';r.append(el('strong',e.technique),date,el('span',e.notes||(!e.date?'Date not recorded':'')),del);t.append(r)}}
let expIds=[],fieldEdit=null;
function openExperiments(ids){expIds=ids;$('expTarget').textContent=ids.length?'Experiments for selected sample':'Select samples for batch experiments';$('expSampleChoices').replaceChildren();if(!ids.length)for(const a of state.samples.filter(a=>!a.archived)){let l=el('label'),c=el('input');c.type='checkbox';c.value=a.id;l.append(c,document.createTextNode(a.name));$('expSampleChoices').append(l)}$('expDate').value=J.day();$('expSame').checked=true;$('expOther').value='';$('expNotes').value='';$('expTech').replaceChildren();for(const t of tech){let l=el('label'),c=el('input'),d=el('input');c.type='checkbox';c.value=t;d.type='date';d.value=J.day();d.hidden=true;d.className='individualDate';l.append(c,document.createTextNode(t),d);$('expTech').append(l)}paintCustom($('expCustom'),'experiment',state.samples.find(a=>a.id===ids[0])?.project||'',{});$('experimentDialog').showModal()}
$('expSame').onchange=()=>{for(const d of $('expTech').querySelectorAll('.individualDate'))d.hidden=$('expSame').checked};
$('addExperiment').onclick=()=>{if(!editing.id)return status('Save the new sample before adding experiments');openExperiments([editing.id])};
$('expSave').onclick=()=>{try{let ids=expIds.length?expIds:[...$('expSampleChoices').querySelectorAll('input:checked')].map(c=>c.value),ts=[...$('expTech').querySelectorAll('input:checked')].map(c=>({technique:c.value,date:$('expSame').checked?$('expDate').value:c.parentElement.querySelector('.individualDate').value}));if($('expOther').value.trim())ts.push({technique:$('expOther').value.trim(),date:$('expDate').value});if(!ids.length||!ts.length||ts.some(t=>!t.date))throw Error('Choose samples, techniques and dates');let custom=readCustom($('expCustom'));mutate(s=>{for(const id of ids){let a=s.samples.find(x=>x.id===id);for(const t of ts)s.experiments.push({...t,id:E.uid(),sampleId:id,project:a.project||'',notes:$('expNotes').value,custom:{...custom}})}learnOptions(s,custom);J.syncTech(s)});$('experimentDialog').close();if($('editor').open){for(const c of $('techniques').querySelectorAll('input'))c.checked=state.samples.find(a=>a.id===editing.id).techniques.includes(c.value);paintExperimentHistory()}if($('journalDialog').open)paintJournal()}catch(e){alert(e.message)}};
function openJournal(){opt($('journalProject'),uniq([...state.projects,...state.samples.map(a=>a.project)]),'','All');opt($('journalType'),uniq(J.events(state).map(e=>e.type)),'','All');$('journalFrom').value=$('journalTo').value=J.day();$('journalDialog').showModal();paintJournal()}
function paintJournal(){let events=J.events(state).filter(e=>J.matchesDate(e,$('journalFrom').value,$('journalTo').value)&&(!$('journalProject').value||e.project===$('journalProject').value)&&(!$('journalType').value||e.type===$('journalType').value));events.sort((a,b)=>$('journalSort').value==='Newest first'?(b.date||'').localeCompare(a.date||''):(a.date||'').localeCompare(b.date||''));let groups=new Map();for(const e of events){let k=$('journalGrouped').checked&&e.sampleId?e.sampleId+'|'+e.date:e.id;let g=groups.get(k)||[];g.push(e);groups.set(k,g)}let t=el('table');for(const g of groups.values()){let e=g[0],a=state.samples.find(x=>x.id===e.sampleId),r=el('tr');r.append(el('td',e.date||'Date not recorded'),el('td',a?.name||'Project activity'),el('td',g.map(x=>x.type).join(', ')),el('td',e.project||''),el('td',g.map(x=>x.notes).filter(Boolean).join(' · ')));if(a)r.onclick=()=>{$('journalDialog').close();selectSample(a);openEditor(a)};t.append(r)}$('journalResults').replaceChildren(el('p',events.length+' activities · '+groups.size+' rows'),t);paintCalendar()}
$('journalOpen').onclick=openJournal;for(const id of ['journalFrom','journalTo','journalProject','journalType','journalSort','journalGrouped'])$(id).onchange=paintJournal;
$('journalToday').onclick=()=>{$('journalFrom').value=$('journalTo').value=J.day();paintJournal()};$('journalAll').onclick=()=>{$('journalFrom').value=$('journalTo').value='';paintJournal()};
$('journalExperiment').onclick=()=>openExperiments([]);
$('journalCalendar').onclick=()=>{$('calendarPanel').hidden=!$('calendarPanel').hidden;if(!$('calendarMonth').value)$('calendarMonth').value=J.day().slice(0,7);paintCalendar()};
function paintCalendar(){if($('calendarPanel').hidden)return;let m=$('calendarMonth').value;if(!m)return;let [y,mo]=m.split('-').map(Number),n=new Date(y,mo,0).getDate(),days=$('calendarDays');days.replaceChildren();for(let i=1;i<=n;i++){let d=m+'-'+String(i).padStart(2,'0'),n=J.events(state).filter(e=>e.date===d).length,b=el('button',i+(n?' · '+n:''));b.onclick=()=>{$('journalFrom').value=$('journalTo').value=d;paintJournal()};days.append(b)}}$('calendarMonth').onchange=paintCalendar;
function projectOverview(){let t=el('table');for(const p of uniq([...state.projects,...state.samples.map(a=>a.project)])){let ev=J.events(state).filter(e=>e.project===p),r=el('tr');r.append(el('td',p),el('td',state.samples.filter(a=>a.project===p).length+' samples'),el('td',ev.length+' activities'),el('td',new Set(ev.map(e=>e.date).filter(Boolean)).size+' active days'));r.onclick=()=>{$('journalProject').value=p;$('journalFrom').value=$('journalTo').value='';paintJournal()};t.append(r)}$('journalResults').replaceChildren(t);let b=el('button','Add project');b.onclick=()=>{let p=prompt('Project name');if(p?.trim())mutate(s=>{if(!s.projects.includes(p.trim()))s.projects.push(p.trim())});projectOverview()};$('journalResults').append(b)}$('journalProjects').onclick=projectOverview;
$('journalAdd').onclick=()=>{$('noteDate').value=J.day();$('noteProject').value=$('journalProject').value;$('noteText').value='';opt($('noteSample'),state.samples.map(a=>[a.id,a.name]),'','No sample');$('noteDialog').showModal()};$('noteSave').onclick=()=>{if(!$('noteDate').value||!$('noteText').value.trim())return alert('Enter date and note');mutate(s=>s.journal.push({id:E.uid(),date:$('noteDate').value,project:$('noteProject').value,sampleId:$('noteSample').value,type:$('noteType').value,notes:$('noteText').value}));$('noteDialog').close();paintJournal()};
function fieldForm(f){fieldEdit=f?.id||null;for(const [id,k,d] of [['fieldName','name',''],['fieldScope','scope','sample'],['fieldType','type','combo'],['fieldProject','project','']])$(id).value=f?.[k]||d;$('fieldOptions').value=(f?.options||[]).join('\n');$('fieldRequired').checked=!!f?.required;$('fieldBatch').checked=f?.batch!==false}
function paintFields(){let t=$('customList');t.replaceChildren();for(const f of state.customFields){let r=el('div'),b=el('button','Edit'),a=el('button',f.archived?'Restore':'Archive');b.onclick=()=>fieldForm(f);a.onclick=()=>{mutate(s=>s.customFields.find(x=>x.id===f.id).archived=!f.archived);paintFields()};r.className='activityRow';r.append(el('strong',f.name),el('span',f.scope+' · '+f.type+(f.archived?' · archived':'')),b,a);t.append(r)}}
$('customOpen').onclick=()=>{fieldForm();paintFields();$('customDialog').showModal()};$('fieldNew').onclick=()=>fieldForm();$('fieldSave').onclick=()=>{let name=$('fieldName').value.trim();if(!name)return alert('Enter a field name');let f={id:fieldEdit||E.uid(),name,scope:$('fieldScope').value,type:$('fieldType').value,project:$('fieldProject').value.trim(),options:uniq($('fieldOptions').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)),required:$('fieldRequired').checked,batch:$('fieldBatch').checked};mutate(s=>{let old=s.customFields.find(x=>x.id===f.id);if(old)Object.assign(old,f);else s.customFields.push(f)});fieldForm();paintFields()};
const batchCols=[['name','Name'],['material','Material'],['substrate','Substrate'],['project','Project'],['batchNumber','Batch'],['preparedDate','Prepared','date'],['registeredDate','Registered','date'],['category','Sample type'],['areaCm2','Area (cm²)','number'],['loadingMgCm2','Loading','number'],['condition','Condition'],['fabrication','Procedure'],['comments','Comments']];
let batchRows=[],batchFields=[];
function common(){return Object.fromEntries([...$('batchCommon').querySelectorAll('[data-key]')].map(i=>[i.dataset.key,i.value]))}
function batchRead(){for(const [i,r] of [...$('batchTable').querySelectorAll('tbody tr')].entries()){batchRows[i].chosen=r.querySelector('input[type=checkbox]').checked;for(const c of r.querySelectorAll('[data-key]'))batchRows[i][c.dataset.key]=c.value}}
function batchPaint(){let t=$('batchTable');t.replaceChildren();let head=t.createTHead().insertRow();head.append(el('th','Select'));for(const [k,n] of batchFields)head.append(el('th',n));head.append(el('th','Slot'));let body=t.createTBody();for(const a of batchRows){let r=body.insertRow(),c=el('input');c.type='checkbox';c.checked=!!a.chosen;r.insertCell().append(c);for(const [k,n,type] of batchFields){let i=el('input');i.type=type||'text';i.dataset.key=k;i.value=a[k]??'';r.insertCell().append(i)}r.insertCell().textContent=a.slot||'—'}}
function batchAssign(){batchRead();let keys=E.slotList(box()),i=keys.indexOf(slot);if(i>=0)keys=[...keys.slice(i),...keys.slice(0,i)];keys=keys.filter(k=>!E.occupied(state,boxId,level,k));batchRows.forEach((a,i)=>a.slot=keys[i]||'');batchPaint();$('batchInfo').textContent=batchRows.length+' rows · '+keys.length+' free slots on current level';return keys.length>=batchRows.length}
$('batch').onclick=()=>{batchFields=[...batchCols,...state.customFields.filter(f=>!f.archived&&f.batch&&f.scope!=='experiment').map(f=>['custom:'+f.id,f.name,f.type==='date'||f.type==='number'?f.type:'text'])];$('batchCommon').replaceChildren();for(const [k,n,type] of batchFields.slice(1)){let l=el('label',n),i=el('input');i.type=type||'text';i.dataset.key=k;i.value=k==='preparedDate'||k==='registeredDate'?J.day():k==='category'?defaultCategory():k==='condition'?'New':'';l.append(i);$('batchCommon').append(l)}batchRows=[];batchPaint();$('batchDialog').showModal();$('batchGenerate').click()};
$('batchGenerate').onclick=()=>{if(batchRows.length&&!confirm('Replace current draft rows?'))return;batchRows=Array.from({length:Math.max(1,Math.min(500,Number($('batchCount').value)||1))},(_,i)=>({...common(),name:$('batchPrefix').value+'-'+String(i+1).padStart(2,'0'),chosen:true}));batchPaint();batchAssign()};
$('batchPaste').onclick=()=>{let s=prompt('Paste names or tab-separated rows in the displayed column order');if(!s)return;batchRead();for(const line of s.split(/\r?\n/).filter(Boolean)){let v=line.split('\t'),a={...common(),chosen:true};v.forEach((x,i)=>{if(batchFields[i])a[batchFields[i][0]]=x});batchRows.push(a)}batchPaint();batchAssign()};
$('batchApply').onclick=()=>{batchRead();for(const a of batchRows)if(a.chosen)Object.assign(a,common());batchPaint()};$('batchAdd').onclick=()=>{batchRead();batchRows.push({...common(),name:'',chosen:true});batchPaint()};$('batchRemove').onclick=()=>{batchRead();batchRows=batchRows.filter(a=>!a.chosen);batchPaint()};$('batchSlots').onclick=batchAssign;$('batchPreview').onclick=()=>{batchAssign();$('batchInfo').textContent=batchRows.map(a=>a.name+' → '+(a.slot||'no slot')).join(' | ')};
$('batchForm').onsubmit=e=>{e.preventDefault();try{if(!batchRows.length||!batchAssign())throw Error('Not enough free slots');let s=E.copy(state);for(const r of batchRows){if(!r.name?.trim())throw Error('Every row needs a sample name');let a={...makeRecord(r.name.trim(),r.material,r.project,r.slot),custom:{}};for(const [k] of batchFields){if(k.startsWith('custom:'))a.custom[k.slice(7)]=r[k]||'';else if(k!=='name')a[k]=r[k]||''}for(const k of ['areaCm2','loadingMgCm2']){a[k]=a[k]===''?null:Number(a[k]);if(a[k]!==null&&(!Number.isFinite(a[k])||a[k]<0))throw Error('Invalid quantity')}for(const f of J.activeFields(s,'sample',a.project))if(f.required&&!a.custom[f.id])throw Error('Required field: '+f.name);s=E.upsert(s,a);learnOptions(s,a.custom);if(a.project&&!s.projects.includes(a.project))s.projects.push(a.project)}commit(s);$('batchDialog').close();status(batchRows.length+' samples registered')}catch(e){$('batchInfo').textContent=e.message}};

function hasOpenDraft(){return ['editor','batchDialog','experimentDialog','noteDialog','customDialog'].some(id=>$(id)?.open)}
function compareInventory(a,b){if(!a||a.id!==b.id)return 'different';if(a.revision>b.revision)return 'newer';if(a.revision===b.revision&&JSON.stringify(a)!==JSON.stringify(b))return 'diverged';return 'ok'}
function readSnapshots(){return new Promise((resolve,reject)=>{if(!db)return resolve([]);let t=db.transaction('inventory','readonly'),r=t.objectStore('inventory').get('snapshots');r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error)})}
function snapshotWrite(s){return new Promise((resolve,reject)=>{if(!db)return reject(Error('Local database unavailable'));let t=db.transaction('inventory','readwrite'),o=t.objectStore('inventory'),r=o.get('snapshots');r.onsuccess=()=>{let a=r.result||[],last=a.at(-1);if(!last||last.id!==s.id||last.revision!==s.revision||last.updated!==s.updated){a.push(E.copy(s));o.put(a.slice(-10),'snapshots')}};t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Snapshot aborted'))})}
function downloadState(s){download(new Blob([JSON.stringify(s)],{type:'application/json'}),'Sample-recovery-r'+s.revision+'.json')}
function conflictChoice(local,file){return new Promise(resolve=>{let d=$('conflictDialog'),done=false;const finish=v=>{if(done)return;done=true;d.close();resolve(v)};$('conflictInfo').textContent='Browser revision '+local.revision+' ('+local.samples.length+' samples), selected file revision '+file.revision+' ('+file.samples.length+' samples). Choose which version to use.';$('conflictRecover').onclick=()=>finish('local');$('conflictFile').onclick=()=>{if(confirm('Open the selected version? Download the browser backup first if needed.'))finish('file')};$('conflictBackup').onclick=()=>downloadState(local);$('conflictCancel').onclick=()=>finish('cancel');d.addEventListener('close',()=>{if(!done){done=true;resolve('cancel')}},{once:true});d.showModal()})}
async function acceptImport(f,s,handle){
 await saveQueue;let local=state||recovery?.state;let choice=compareInventory(local,s);
 if(choice==='newer'||choice==='diverged'){let answer=await conflictChoice(local,s);if(answer==='cancel')return;if(answer==='local'){if(!state){$('resume').click()}status('Kept browser recovery. Use Save Excel to update a linked workbook.');return}}
 else if(local&&!confirm('Open '+f.name+'? The current committed inventory will remain in local recovery backups if storage is available.'))return;
 if(local){try{await snapshotWrite(local)}catch(e){if(!confirm('Local backup failed. Continue opening another inventory?'))return}}
 clearLink();if(handle&&/\.xlsx$/i.test(f.name)){linkedFile=handle;linkedStamp=fileStamp(f);linkInventoryId=s.id;saveMode='disk';autoUpdate=true;}
 start(s,/\.xlsx?$/i.test(f.name)?s.revision:-1);paintLink();scheduleExcel();status('Opened '+f.name);
}
async function showSnapshots(){try{await saveQueue;let rows=await readSnapshots(),d=$('snapshotList');d.replaceChildren();if(!rows.length)d.append(el('p','No recovery snapshots yet.'));for(const s of rows.slice().reverse()){let r=el('div'),b=el('button','Download'),restore=el('button','Restore');r.className='activityRow';r.append(el('span','Revision '+s.revision+' · '+s.samples.length+' samples · '+new Date(s.updated).toLocaleString()),b,restore);b.onclick=()=>downloadState(s);restore.onclick=async()=>{if(excelBusy||!confirm('Restore this committed snapshot? It will be unlinked from Excel to prevent overwriting a newer file.'))return;await saveQueue;if(state)await snapshotWrite(state).catch(()=>{});clearLink();$('snapshotsDialog').close();start(E.copy(s),-1);status('Snapshot restored. Save to a new Excel file.');};d.append(r)}$('snapshotsDialog').showModal()}catch(e){status('Recovery backups unavailable: '+e.message)}}
$('recoverySnapshots').onclick=$('recoveryOpen').onclick=showSnapshots;$('snapshotClose').onclick=()=>$('snapshotsDialog').close();

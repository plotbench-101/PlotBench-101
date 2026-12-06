'use strict';
const $=id=>document.getElementById(id), num=id=>Number($(id).value), val=id=>$(id).value, ck=id=>$(id).checked, S=PBSpectra;
var tgaExportOptions={tga:true,dtg:true,analysis:true,full:true,selected:false,legend:'right'};
let samples=[],sel=0,tab='Data',mode='inspect',view=null,history=[],future=[],frame=null,drag=null,refs=[],results=[],phaseOwner=null,style={font:20,xTick:0,yTick:0,xNumbers:true,yNumbers:true,xMarks:true,yMarks:true,xTitle:true,yTitle:true,xLine:true,yLine:true,title:'',xlabel:'',ylabel:'',width:10,height:7,dpi:150},serial=0;
let sampleSort='manual',sampleFilter='',groupFilter='',groupSerial=0,groups=[],listScroll=0,selectedIds=new Set();
const colors=['#2166ac','#d95f02','#238b45','#984ea3','#a6761d','#178a91','#e7298a','#555555'];
const status=t=>$('status').textContent=t, esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), max=a=>a.reduce((m,x)=>Math.max(m,x),-Infinity),min=a=>a.reduce((m,x)=>Math.min(m,x),Infinity);
const active=()=>samples[sel], schedule=()=>{if(frame===null)frame=requestAnimationFrame(()=>{frame=null;draw()})};


let selectedBandX=null,selectedLoss=null,manualRegions=[],resultKey='',dualRendering=false;
function trace(a){const key=val('xmode')+':'+num('smooth');if(a.cache?.key!==key)a.cache={key,t:PBTGA.trace(a,val('xmode'),num('smooth'),S)};return a.cache.t}
function channel(){return dualRendering||val('channel')==='dtg'?'dtg':val('ymode')}
function processedPairs(a){let t=trace(a),y=channel()==='dtg'?t.dtg:channel()==='mg'?t.mass:channel()==='loss'?t.pct.map(v=>100-v):t.pct;return t.x.map((x,i)=>[x,y[i]]).filter(p=>p.every(Number.isFinite)&&p[0]>=num('lo')&&p[0]<=num('hi'))}
function yLabel(){return isRows()?'Sample index':channel()==='dtg'?'−dMass/d'+(val('xmode')==='time'?'t (%/min)':'T (%/°C)'):channel()==='mg'?'Mass (mg)':channel()==='loss'?'Mass loss (%)':'Mass (%)'}
function xLabel(){return val('xmode')==='time'?'Time (min)':val('xmode')==='program'?'Program temperature (°C)':'Sample temperature (°C)'}
function reverseX(){return false}
function options(){return {smooth:num('smooth'),minLoss:num('minLoss'),prominence:num('stepProm'),separation:num('separation'),sensitivity:val('sensitivity'),multi:ck('multi'),custom:ck('customRange'),lo:ck('customRange')?num('from'):null,hi:ck('customRange')?num('to'):null}}
function autoSteps(a){let o=options(),key=trace(a)&&a.cache.key+JSON.stringify(o);if(a.stepCache?.key!==key)a.stepCache={key,rows:PBTGA.detect(trace(a),a.initial,o,S)};return a.stepCache.rows}

const expandedSamples=new Set(),reviewEdits=new Map();let lossMenu=null,reviewRevision=0;
function review(a){const original=autoSteps(a),key=a.stepCache.key;let e=reviewEdits.get(a.id);if(!e||e.key!==key){e={key,steps:original.map(s=>({...s})),undo:[]};reviewEdits.set(a.id,e)}return e}
function cachedInterval(a,t,l,h){let key=a.cache.key+':'+l+':'+h;if(!a.intervalCache||a.intervalCache.trace!==a.cache.key)a.intervalCache={trace:a.cache.key,values:new Map()};let m=a.intervalCache.values;if(!m.has(key)){if(m.size>=128)m.clear();m.set(key,PBTGA.interval(t,l,h,a.initial))}return m.get(key)}
function rowsFor(a){let t=trace(a),o=options(),lo=o.custom?Math.max(t.x[0],o.lo):t.x[0],hi=o.custom?Math.min(t.x.at(-1),o.hi):t.x.at(-1),r=[];let total=cachedInterval(a,t,lo,hi);if(total)r.push({...total,label:'Net loss',peak:null,a,total:true});if(val('summaryMode')!=='manual'&&ck('autoSteps'))review(a).steps.forEach((s,i)=>r.push({...s,label:'Step '+(i+1),a,stepIndex:i}));if(val('summaryMode')!=='auto')for(let [i,m] of manualRegions.entries()){let v=cachedInterval(a,t,m[0],m[1]);if(v)r.push({...v,label:'Region '+(i+1),a})}return r}
function lossRows(){return samples.filter(a=>a.visible).flatMap(rowsFor)}
function closeLossMenu(){lossMenu?.remove();lossMenu=null}
function editLoss(a,i,action){let e=review(a),s=e.steps;if(action==='undo'){if(e.undo.length)e.steps=e.undo.pop()}else if(action==='restore'){e.undo.push(s.map(v=>({...v})));e.steps=autoSteps(a).map(v=>({...v}))}else{if(!s[i])return;let j=i+(action==='previous'?-1:1);if(action!=='reject'&&!s[j])return;e.undo.push(s.map(v=>({...v})));if(action==='reject')s.splice(i,1);else{let l=Math.min(i,j),h=Math.max(i,j),v=PBTGA.interval(trace(a),s[l].start,s[h].end,a.initial);if(!v){e.undo.pop();return}s.splice(l,2,{...v,merged:true,edge_limited:s[l].edge_limited||s[h].edge_limited})}}reviewRevision++;selectedLoss=null;resultKey='';schedule();status('Mass-loss review updated: '+a.name+' · net loss remains unchanged')}
function openLossMenu(ev,a,i){ev.preventDefault();ev.stopPropagation();closeLossMenu();let e=review(a),m=document.createElement('div');m.className='sourceContextMenu';m.setAttribute('role','menu');for(let [action,label,disabled] of [['previous','Merge with previous step',i<=0],['next','Merge with next step',i<0||i>=e.steps.length-1],['reject','Reject this step',i<0],['undo','Undo last review edit',!e.undo.length],['restore','Restore automatic steps',false]]){let b=document.createElement('button');b.textContent=label;b.disabled=disabled;b.onclick=()=>{closeLossMenu();editLoss(a,i,action)};m.append(b)}document.body.append(m);lossMenu=m;m.style.left=Math.max(6,Math.min(ev.clientX,innerWidth-m.offsetWidth-6))+'px';m.style.top=Math.max(6,Math.min(ev.clientY,innerHeight-m.offsetHeight-6))+'px'}
document.addEventListener('pointerdown',e=>{if(lossMenu&&!lossMenu.contains(e.target))closeLossMenu()},true);document.addEventListener('keydown',e=>{if(e.key==='Escape')closeLossMenu()});window.addEventListener('resize',closeLossMenu);document.addEventListener('scroll',closeLossMenu,true);
let resultInputKey='',analysisTimer=null,analysisPending=false;
function updateResults(){if(analysisPending)return;let input=JSON.stringify([val('xmode'),options(),ck('autoSteps'),val('summaryMode'),ck('relativeLoss'),manualRegions,[...expandedSamples],samples.map(a=>[a.id,a.visible,a.name,a.color,a.initial,a.revision||0]),reviewRevision]);if(input===resultInputKey&&resultKey)return;resultInputKey=input;let rows=lossRows(),key=JSON.stringify(rows.map(r=>[r.a.id,r.a.name,r.a.color,r.label,r.start,r.end,r.loss,r.peak,r.residue,r.merged]))+ck('relativeLoss')+JSON.stringify([...expandedSamples]);if(key===resultKey)return;resultKey=key;let box=$('lossRows');box.replaceChildren();for(let a of samples.filter(a=>a.visible)){let group=rows.filter(r=>r.a===a),total=group.find(r=>r.total),steps=group.filter(r=>!r.total);if(!total)continue;let tr=document.createElement('tr');tr.className='lossTotal';tr.style.borderLeft='4px solid '+a.color;let td=document.createElement('td'),b=document.createElement('button');b.className='lossExpand';b.textContent=(expandedSamples.has(a.id)?'▾ ':'▸ ')+a.name;b.title=a.name+' · '+steps.length+' events';b.setAttribute('aria-expanded',String(expandedSamples.has(a.id)));b.onclick=()=>{expandedSamples.has(a.id)?expandedSamples.delete(a.id):expandedSamples.add(a.id);resultKey='';schedule()};td.append(b);tr.append(td);for(let v of [fmt(total.start)+'–'+fmt(total.end),fmt(total.loss), '—',fmt(total.residue)]){let c=document.createElement('td');c.textContent=v;tr.append(c)}tr.oncontextmenu=e=>openLossMenu(e,a,-1);box.append(tr);if(!expandedSamples.has(a.id))continue;for(let r of steps){let row=document.createElement('tr');row.className='lossStep';row.style.borderLeft='4px solid '+a.color;row.tabIndex=0;for(let v of [r.label+(r.merged?' (merged)':''),fmt(r.start)+'–'+fmt(r.end)+(r.edge_limited?' *':''),fmt(ck('relativeLoss')?r.relative:r.loss),r.peak==null?'—':fmt(r.peak),fmt(r.residue)]){let c=document.createElement('td');c.textContent=v;c.title=v;row.append(c)}let choose=()=>{selectedLoss=r;selectPattern(a,'legend');box.querySelectorAll('tr').forEach(e=>e.classList.toggle('lossSelected',e===row));schedule()};row.onclick=choose;row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose()}};if(r.stepIndex!=null)row.oncontextmenu=e=>openLossMenu(e,a,r.stepIndex);if(selectedLoss&&r.a===selectedLoss.a&&r.start===selectedLoss.start&&r.end===selectedLoss.end)row.classList.add('lossSelected');box.append(row)}}if(selectedLoss&&!rows.some(r=>r.a===selectedLoss.a&&r.start===selectedLoss.start&&r.end===selectedLoss.end))selectedLoss=null}
const layoutMode=()=>val('displayMode'), isRows=()=>['panels','heatmap'].includes(layoutMode()), isFocus=()=>layoutMode()==='focus';
function setLayout(reset=true){
 $('autoSpacing').disabled=true;
 if(reset){view=null;history=[];future=[]}
 $('rowOptions').hidden=!['manual','auto','panels','heatmap','waterfall'].includes(layoutMode());
 $('layoutHint').textContent=layoutMode()==='heatmap'?'Colour = relative intensity within each row (min–max). Horizontal zoom only.':layoutMode()==='panels'?'Each sample uses its own relative display range. Horizontal zoom shared.':layoutMode()==='auto'?'Guaranteed separation of complete curve envelopes; spacing controls the gap.':'Amplitude is display-only; use 100% for quantitative plots.';if(autoScrollSpacing())$('layoutHint').textContent='Auto spacing: Max = 1 before Y transform; offset controls extra gap. Display only.';
 $('offset').disabled=!['manual','auto','waterfall'].includes(layoutMode());
 $('peakHeight').disabled=layoutMode()==='heatmap';
 $('focusGroup').disabled=!isFocus();
 schedule()
}
function visibleFocus(c){let a=active();return !isFocus()||c.a===a||(ck('focusGroup')&&a?.groupId!=null&&c.a.groupId===a.groupId)}
function plotHeight(cs,normal){return ck('scrollPlot')&&['manual','auto','panels','heatmap','waterfall'].includes(layoutMode())?Math.max(normal,cs.length*num('rowHeight')+95):normal}
function rowTicks(g,r,cs,X,Y){g.save();g.font=Math.min(style.font,12)+'px Arial';g.textAlign='right';g.fillStyle='#444';let skip=Math.max(1,Math.ceil(cs.length/Math.max(1,(r.b-r.t)/15)));for(let i=0;i<cs.length;i+=skip){let c=cs[i],y=Y(i+.5);if(y>=r.t&&y<=r.b){if(style.yNumbers)g.fillText(String(i+1),r.l-8,y+4);if(style.yMarks){g.strokeStyle='#333';g.beginPath();g.moveTo(r.l-5,y);g.lineTo(r.l,y);g.stroke()}}}g.restore()}
function renderHeat(g,r,cs,X,Y){g.save();for(let c of cs){let p=c.points.slice().sort((a,b)=>a[0]-b[0]);let y0=Y(c.displayIndex+1),y1=Y(c.displayIndex);for(let i=0;i<p.length;i++){let left=i?(p[i-1][0]+p[i][0])/2:p[i][0],right=i+1<p.length?(p[i][0]+p[i+1][0])/2:p[i][0];let x0=Math.min(X(left),X(right)),x1=Math.max(X(left),X(right));if(x1<r.l||x0>r.r)continue;g.fillStyle=PBXRDLayout.heat((p[i][1]-c.displayIndex-.08)/.84);g.fillRect(x0,y0,Math.max(.5,x1-x0+.4),y1-y0)}g.strokeStyle='#fff';g.lineWidth=.5;g.beginPath();g.moveTo(r.l,y1);g.lineTo(r.r,y1);g.stroke()}g.restore()}
function drawRowNames(g,r,cs,Y){if(!ck('rowNames')||!isRows())return;g.save();g.font=Math.min(style.font,11)+'px Arial';g.textAlign='left';for(let c of cs){let y=Y(c.displayIndex+.9);if(y<r.t+10||y>r.b)continue;let label=legendName(c.a);while(label.length&&g.measureText(label).width>(r.r-r.l)*.6)label=label.slice(0,-1);if(label!==legendName(c.a))label+='…';let width=g.measureText(label).width;g.fillStyle='rgba(255,255,255,.82)';g.fillRect(r.l+3,y-11,width+6,14);g.fillStyle='#222';g.fillText(label,r.l+6,y)}g.restore()}
function fixedAxis(b,r){let f=$('fixedAxis'),scroll=ck('scrollPlot')&&['manual','auto','panels','heatmap','waterfall'].includes(layoutMode());f.hidden=!scroll||!!virtualStack;if(!scroll||virtualStack)return;f.style.height=(style.font*2.8+8)+'px';f.style.fontSize=style.font+'px';f.innerHTML='';f.style.borderTopColor=style.xLine?'':'transparent';if(style.xNumbers)for(let t of axisTicks(b[0],b[1],r.r-r.l,'x')){let s=document.createElement('span');s.textContent=fmt(t);s.style.left=(r.l+(r.r-r.l)*(reverseX()?(b[1]-t)/(b[1]-b[0]):(t-b[0])/(b[1]-b[0])))+'px';f.append(s)}let a=document.createElement('small');a.textContent=style.xlabel||xLabel();if(style.xTitle)f.append(a);if(style.xMarks)for(let t of axisTicks(b[0],b[1],r.r-r.l,'x')){let mark=document.createElement('i');mark.className='fixedTick';mark.style.left=(r.l+(r.r-r.l)*(reverseX()?(b[1]-t)/(b[1]-b[0]):(t-b[0])/(b[1]-b[0])))+'px';f.append(mark)}}
function autoScrollSpacing(){return false}
function stackedOrder(){return ['manual','auto','panels','heatmap','waterfall'].includes(layoutMode())}

function curves(){let out=[];if(!(num('hi')>num('lo')))return out;for(let a of samples.filter(a=>a.visible)){try{let points=processedPairs(a).map(p=>[p[0],p[1],p[0],p[1]]);if(points.length<5)continue;out.push({a,points})}catch(e){status(a.name+': '+e.message)}}
 if(stackedOrder())out.reverse();if(autoScrollSpacing())for(let c of out){let d=c.points.reduce((m,p)=>Math.max(m,Math.abs(p[1])),0)||1;c.points.forEach(p=>p[1]/=d)}
 if(layoutMode()==='manual'){return out.map((c,i)=>({...c,base:i*num('offset'),points:c.points.map(p=>[p[0],p[1]*num('peakHeight')/100+i*num('offset'),p[2],p[3]])}))}
 return PBXRDLayout.layout(out,autoScrollSpacing()?'auto':layoutMode(),num('peakHeight')/100,num('offset'))}
const canvas=$('plot'),ctx=canvas.getContext('2d');let rect=null,axes=null,plotCurves=[];
function bounds(cs){if(!cs.length)return [30,800,0,100];let xs=cs.flatMap(c=>c.points.map(p=>p[0])),ys=cs.flatMap(c=>c.points.map(p=>p[1])),x0=min(xs),x1=max(xs),y0=min(ys),y1=max(ys),dy=(y1-y0||1)*.07;return [x0,x1>x0?x1:x0+1,isRows()?0:y0-dy,isRows()?cs.length:y1+dy]}
function ticks(a,b,n=6,manual=0){
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)return [];
 let raw=(b-a)/Math.max(1,n),p=10**Math.floor(Math.log10(raw)),s=manual>0?manual:[1,2,2.5,5,10].find(v=>v*p>=raw)*p;
 if(!Number.isFinite(s)||s<=0)return [];
 // Prevent tiny intervals from freezing the browser; retain the requested interval in settings.
 if((b-a)/s>500)return ticks(a,b,n,0);
 let first=Math.ceil(a/s-1e-10),last=Math.floor(b/s+1e-10),r=[];
 if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last))return [];
 for(let i=first;i<=last&&r.length<501;i++)r.push(i*s);return r
}
function axisTicks(a,b,pixels,axis){return ticks(a,b,Math.max(2,Math.floor(pixels/(style.font*(axis==='x'?4.4:2.2)))),axis==='x'?style.xTick:style.yTick)}
function plotMargins(g,w,h,b){
 g.font=style.font+'px Arial';
 let labels=isRows()?['50']:axisTicks(b[2],b[3],h-100,'y').map(fmt);
 let widest=Math.max(0,...labels.map(t=>g.measureText(t).width));
 return {l:Math.min(w*.38,Math.max(76,widest+style.font*2.7+12)),t:Math.max(35,style.font*1.8),r:w-Math.max(25,style.font*1.8),b:h-Math.max(60,style.font*3.1)}
}
function tickField(key,label){return '<label>'+label+'<input id="'+key+'" type="number" min="0" step="any" value="'+(style[key]||'')+'" placeholder="Auto"></label>'}
function readTick(input){const s=input.value.trim(),v=Number(s);if(input.validity.badInput||s&&(!Number.isFinite(v)||v<0)){input.reportValidity();return null}return s?v:0}
const axisParts={Numbers:'Numerical labels',Marks:'Tick marks',Title:'Axis title',Line:'Axis line'};
let axisSelection=null;
function axisFields(axis,prefix){return Object.entries(axisParts).map(([k,label])=>'<label class="axisCheck"><input type="checkbox" id="'+prefix+axis+k+'" '+(style[axis+k]?'checked':'')+'> Show '+label.toLowerCase()+'</label>').join('')}
function axisEditor(axis,part){
 closeAxisMenu();const key=axis+'Tick',rows=axis==='y'&&isRows();
 modal('<h3>'+axis.toUpperCase()+' axis settings</h3>'+(rows?'<p>Sample index axis.</p>':tickField(key,'Major tick spacing'))+axisFields(axis,'dialog')+'<label>Axis title<input id="axisTitleEdit" type="text" value="'+esc(style[axis+'label'])+'" placeholder="Automatic title"></label><p>Blank or zero interval = automatic.</p><button id="applyAxisTick">Apply</button> <button id="restoreAxis">Restore defaults</button>');
 const input=rows?null:$('modalBody').querySelector('input[type=number]');if(input)input.id='modalAxisTick';
 const apply=()=>{let v=input?readTick(input):style[key];if(v===null)return;style[key]=v;for(let k of Object.keys(axisParts))style[axis+k]=$('dialog'+axis+k).checked;style[axis+'label']=$('axisTitleEdit').value.trim();$('modal').close();axisSelection=null;if(tab==='Style')refresh();schedule()};
 $('applyAxisTick').onclick=apply;$('restoreAxis').onclick=()=>{if(input)input.value='';for(let k of Object.keys(axisParts))$('dialog'+axis+k).checked=true;$('axisTitleEdit').value='';apply()};
 if(input)input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply()}};$('axisTitleEdit').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply()}};(part==='Title'?$('axisTitleEdit'):input||$('dialog'+axis+'Numbers')).focus()
}
function axisHit(e){if(!rect)return null;let [x,y]=xy(e),f=style.font;if(x>=rect.l-5&&x<=rect.r+5&&y>=rect.b-4)return {axis:'x',part:y>rect.b+f*1.65?'Title':y<=rect.b+6?'Line':'Numbers'};if(y>=rect.t&&y<=rect.b&&x<=rect.l+4)return {axis:'y',part:x<f*1.7?'Title':x>=rect.l-6?'Line':'Numbers'};return null}
function chooseAxis(hit){axisSelection=hit;schedule();if(hit)status(hit.axis.toUpperCase()+' axis '+axisParts[hit.part].toLowerCase()+' selected · Delete to hide')}
function closeAxisMenu(){document.getElementById('axisContextMenu')?.remove()}
function setAxisPart(axis,part,value){style[axis+part]=value;axisSelection=null;closeAxisMenu();if(tab==='Style')refresh();schedule()}
function openAxisMenu(e,hit){e.preventDefault();closeAxisMenu();chooseAxis(hit);let m=document.createElement('div');m.id='axisContextMenu';m.className='axisContextMenu';let head=document.createElement('strong');head.textContent=hit.axis.toUpperCase()+' axis';m.append(head);const item=(name,fn)=>{let b=document.createElement('button');b.type='button';b.textContent=name;b.onclick=()=>{closeAxisMenu();fn()};m.append(b)};item('Axis settings…',()=>axisEditor(hit.axis,hit.part));for(let k of Object.keys(axisParts))item((style[hit.axis+k]?'Hide ':'Show ')+axisParts[k].toLowerCase(),()=>setAxisPart(hit.axis,k,!style[hit.axis+k]));item('Restore all axis elements',()=>{for(let k of Object.keys(axisParts))style[hit.axis+k]=true;axisSelection=null;if(tab==='Style')refresh();schedule()});document.body.append(m);m.style.left=Math.max(4,Math.min(e.clientX,innerWidth-m.offsetWidth-5))+'px';m.style.top=Math.max(4,Math.min(e.clientY,innerHeight-m.offsetHeight-5))+'px'}
function drawAxisSelection(g,r){if(!axisSelection)return;let {axis,part}=axisSelection,f=style.font;g.save();g.strokeStyle='#557EBD';g.fillStyle='rgba(85,126,189,.09)';g.setLineDash([4,3]);let x,y,w,h;if(axis==='x'){x=r.l;y=part==='Title'?r.b+f*1.65:part==='Line'?r.b-4:r.b+6;w=r.r-r.l;h=part==='Line'?8:f*1.4}else{x=part==='Title'?4:part==='Line'?r.l-4:f*1.7;y=r.t;w=part==='Title'?f*1.5:part==='Line'?8:Math.max(4,r.l-x-5);h=r.b-r.t}g.fillRect(x,y,w,h);g.strokeRect(x,y,w,h);g.restore()}
function fmt(v){return Number(v.toPrecision(5)).toString()}
function render(target,g,w,h,cs,b){let r=plotMargins(g,w,h,b);if(ck('legend')&&!ck('directLabels')&&target!==canvas&&target!==$('dtgPlot')&&cs.length){let layout=legendLayout(g,w,h,cs);r.r-=layout.width;r.b-=layout.bottom;}let [x0,x1,y0,y1]=b;let X=x=>r.l+(reverseX()?(x1-x)/(x1-x0):(x-x0)/(x1-x0))*(r.r-r.l),Y=y=>r.b-(y-y0)/(y1-y0)*(r.b-r.t);g.fillStyle='white';g.fillRect(0,0,w,h);g.font=style.font+'px Arial';g.fillStyle='#222';g.strokeStyle='#222';g.lineWidth=1;g.beginPath();g.moveTo(r.l,r.t);g.lineTo(r.r,r.t);g.lineTo(r.r,r.b);if(style.xLine){g.moveTo(r.l,r.b);g.lineTo(r.r,r.b)}if(style.yLine){g.moveTo(r.l,r.t);g.lineTo(r.l,r.b)}g.stroke();g.textAlign='center';g.fillText(style.title,w/2,style.font+4);for(let x of axisTicks(x0,x1,r.r-r.l,'x')){let px=X(x);if(ck('grid')){g.strokeStyle='#ddd';g.beginPath();g.moveTo(px,r.b);g.lineTo(px,r.t);g.stroke()}if(style.xMarks){g.strokeStyle='#333';g.beginPath();g.moveTo(px,r.b);g.lineTo(px,r.b+5);g.stroke()}if(style.xNumbers)g.fillText(fmt(x),px,r.b+style.font+7)}g.textAlign='right';if(isRows()){if(style.yNumbers||style.yMarks)rowTicks(g,r,cs,X,Y);}else for(let y of axisTicks(y0,y1,r.b-r.t,'y')){let py=Y(y);if(ck('grid')){g.strokeStyle='#ddd';g.beginPath();g.moveTo(r.l,py);g.lineTo(r.r,py);g.stroke()}if(style.yMarks){g.strokeStyle='#333';g.beginPath();g.moveTo(r.l-5,py);g.lineTo(r.l,py);g.stroke()}if(style.yNumbers)g.fillText(fmt(y),r.l-8,py+style.font*.33)}g.textAlign='center';if(style.xTitle)g.fillText(style.xlabel||xLabel(),(r.l+r.r)/2,h-12);g.save();g.translate(style.font+3,(r.t+r.b)/2);g.rotate(-Math.PI/2);if(style.yTitle)g.fillText(style.ylabel||yLabel(),0,0);g.restore();g.save();g.beginPath();g.rect(r.l,r.t,r.r-r.l,r.b-r.t);g.clip();if(ck('region')&&!isRows()&&selectedLoss&&selectedLoss.a.visible){g.save();g.globalAlpha=.12;g.fillStyle=selectedLoss.a.color;g.fillRect(X(selectedLoss.start),r.t,X(selectedLoss.end)-X(selectedLoss.start),r.b-r.t);g.restore()}if(layoutMode()==='heatmap')renderHeat(g,r,cs,X,Y);else for(let c of cs){g.globalAlpha=1;g.strokeStyle=c.a.color;g.lineWidth=num('lw')*(isFocus()&&visibleFocus(c)?1.5:1);if(layoutMode()==='panels'){g.save();g.strokeStyle='#ddd';g.beginPath();g.moveTo(r.l,Y(c.displayIndex));g.lineTo(r.r,Y(c.displayIndex));g.stroke();g.restore()}g.beginPath();c.points.forEach((p,i)=>i?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])));if(layoutMode()==='waterfall'){g.lineTo(X(c.points.at(-1)[0]),Y(c.base));g.lineTo(X(c.points[0][0]),Y(c.base));g.closePath();g.fillStyle='rgba(255,255,255,.9)';g.fill()}g.stroke();

if(ck('stepLabels')&&!isRows()&&channel()!=='dtg'&&selectedLoss&&selectedLoss.a===c.a){let s=selectedLoss,pa=c.points.reduce((v,p)=>Math.abs(p[0]-s.start)<Math.abs(v[0]-s.start)?p:v),pb=c.points.reduce((v,p)=>Math.abs(p[0]-s.end)<Math.abs(v[0]-s.end)?p:v);g.save();g.strokeStyle=c.a.color;g.fillStyle=c.a.color;g.lineWidth=1;g.setLineDash([4,3]);g.beginPath();g.moveTo(X(s.start),Y(pa[1]));g.lineTo(X(s.end),Y(pa[1]));g.lineTo(X(s.end),Y(pb[1]));g.stroke();g.setLineDash([]);g.font='12px Arial';g.textAlign='right';g.fillText(fmt(s.loss)+'%',X(s.end)-4,(Y(pa[1])+Y(pb[1]))/2);g.restore()}
}g.globalAlpha=1;if(target===canvas)highlightCurve(g,r,cs,X,Y);drawRowNames(g,r,cs,Y);if(target===canvas&&selectedBandX!==null){g.save();g.setLineDash([5,4]);g.strokeStyle='#555';g.lineWidth=.8;g.beginPath();g.moveTo(X(selectedBandX),r.t);g.lineTo(X(selectedBandX),r.b);g.stroke();g.restore()}g.restore();if(ck('legend')&&!ck('directLabels')&&target!==canvas&&target!==$('dtgPlot')) exportLegend(g,r,cs,w,h);if(!cs.length){g.fillStyle='#777';g.textAlign='center';g.fillText('No TGA measurements loaded — click Add files',w/2,h/2)}return {r,X,Y}}
let virtualStack=null,virtualAnchor=null,virtualViewKey=null;
function scrollableStack(home){
 if(isRows()||!plotCurves.length)return false;
 if(ck('scrollPlot')&&['manual','auto','waterfall'].includes(layoutMode()))return true;
 if(!view)return false;
 home=home||bounds(plotCurves);
 const full=home[3]-home[2],span=view[3]-view[2];
 return span<full*(1-1e-8)||view[2]>home[2]+full*1e-8||view[3]<home[3]-full*1e-8;
}
function stackViewport(home,scroll,w,h){
 const v=view||home,marginTop=Math.max(35,style.font*1.8),marginBottom=Math.max(60,style.font*3.1),usable=Math.max(40,h-marginTop-marginBottom);
 const fullSpan=home[3]-home[2],base=Math.max(usable,plotHeight(plotCurves,h)-marginTop-marginBottom);
 const zoom=view?Math.max(.000001,Math.min(100000,fullSpan/(v[3]-v[2]))):1;
 const extentLo=Math.min(home[2],v[2]),extentHi=Math.max(home[3],v[3]),extent=extentHi-extentLo;
 const total=Math.max(usable,Math.min(8000000,base*zoom*extent/fullSpan)),scale=total/extent;
 const spacer=$('stackScrollSpace');const travel=Math.max(0,Math.ceil(total-usable));spacer.hidden=false;spacer.style.height=travel+'px';scroll.classList.toggle('intensityScrollable',travel>0);canvas.classList.add('virtualStackCanvas');
 const key=JSON.stringify([v[2],v[3]]);
 if(virtualAnchor){scroll.scrollTop=(extentHi-virtualAnchor.value)*scale-(virtualAnchor.y-marginTop);virtualAnchor=null}
 else if(virtualViewKey!==key&&view){scroll.scrollTop=(extentHi-(v[2]+v[3])/2)*scale-usable/2}
 else if(virtualViewKey!==key&&!view){scroll.scrollTop=0}
 virtualViewKey=key;
 const hi=extentHi-scroll.scrollTop/scale,lo=hi-usable/scale;
 virtualStack={scale,extentHi,usable,marginTop};
 return [v[0],v[1],lo,hi]
}

function drawSecondary(w){const c=$('dtgPlot');if(val('channel')!=='both'){c.hidden=true;return}c.hidden=false;dualRendering=true;try{const cs=curves(),b=bounds(cs);if(axes){b[0]=axes[0];b[1]=axes[1]}const w=c.clientWidth,h=Number(c.dataset.pbManualHeight)||Math.max(250,Math.min(420,Math.round(w*.40))),d=Math.min(3,Math.max(2,devicePixelRatio||1),Math.sqrt(24000000/(w*h)));if(c.style.height!==h+'px')c.style.height=h+'px';const pw=Math.round(w*d),ph=Math.round(h*d);if(c.width!==pw)c.width=pw;if(c.height!==ph)c.height=ph;let g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);render(c,g,w,h,cs,b)}finally{dualRendering=false}}
function draw(){plotCurves=curves();updateLegend(plotCurves);let scroll=$('plotScroll'),home=bounds(plotCurves),useVirtual=scrollableStack(home),w=scroll.clientWidth,h=useVirtual?scroll.clientHeight:plotHeight(plotCurves,scroll.clientHeight);if(w<100||h<100)return;let d=Math.min(3,Math.max(2,devicePixelRatio||1),Math.sqrt(24000000/(w*h)));if(canvas.style.height!==h+'px')canvas.style.height=h+'px';const pw=Math.round(w*d),ph=Math.round(h*d);if(canvas.width!==pw)canvas.width=pw;if(canvas.height!==ph)canvas.height=ph;ctx.setTransform(d,0,0,d,0,0);if(useVirtual){axes=stackViewport(home,scroll,w,h)}else{virtualStack=null;virtualViewKey=null;virtualAnchor=null;scroll.classList.remove('intensityScrollable');$('stackScrollSpace').hidden=true;canvas.classList.remove('virtualStackCanvas');axes=view?(isRows()?[view[0],view[1],home[2],home[3]]:view):home}rect=render(canvas,ctx,w,h,plotCurves,axes).r;drawSecondary(w);updateResults();fixedAxis(axes,rect);drawAxisSelection(ctx,rect);revealSelectedPlot(plotCurves,axes,rect);if(drag&&drag.action==='zoom'){ctx.strokeStyle='#557ebd';ctx.setLineDash([5,4]);ctx.strokeRect(drag.x,drag.y,drag.cx-drag.x,drag.cy-drag.y);ctx.setLineDash([])}}
function changeView(b){if(!b.every(Number.isFinite)||b[1]<=b[0]||b[3]<=b[2])return;history.push(view?view.slice():null);future=[];view=isRows()?[b[0],b[1],axes[2],axes[3]]:b;schedule()}
function xy(e){let r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
function data(x,y,b=axes){return [reverseX()?b[1]-(x-rect.l)/(rect.r-rect.l)*(b[1]-b[0]):b[0]+(x-rect.l)/(rect.r-rect.l)*(b[1]-b[0]),b[3]-(y-rect.t)/(rect.b-rect.t)*(b[3]-b[2])]}
function inside(x,y){return rect&&x>=rect.l&&x<=rect.r&&y>=rect.t&&y<=rect.b}
let wheelStamp=0;
canvas.addEventListener('contextmenu',e=>{let hit=axisHit(e);if(hit)openAxisMenu(e,hit);else e.preventDefault()});
canvas.addEventListener('auxclick',e=>{if(e.button===1||e.button===2)e.preventDefault()});
let wheelAxisMode='';
canvas.addEventListener('wheel',e=>{
 // Unmodified wheel remains native scrolling, even on tall stacks.
 if(!e.ctrlKey&&!e.altKey){wheelStamp=0;wheelAxisMode='';return}
 e.preventDefault();
 let [x,y]=xy(e);if(!inside(x,y)||drag||!plotCurves.length||!axes)return;
 const zx=e.ctrlKey,zy=(e.ctrlKey||e.altKey)&&!isRows();
 if(!zx&&!zy){status('Y zoom is unavailable on sample-index axes. Use a line plot or change row height.');return}
 const current=(virtualStack?axes:(view||axes)).slice();if(isRows()){current[2]=axes[2];current[3]=axes[3]}
 const [a,b]=data(x,y,axes),delta=(e.deltaY||e.deltaX)*(e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1);
 if(!delta)return;
 const f=Math.exp(Math.max(-1.5,Math.min(1.5,delta*.0015)));
 const next=current.slice();
 if(zx){next[0]=a+(current[0]-a)*f;next[1]=a+(current[1]-a)*f}
 if(zy){next[2]=b+(current[2]-b)*f;next[3]=b+(current[3]-b)*f}
 if(!next.every(Number.isFinite)||next[1]-next[0]<1e-10||next[3]-next[2]<1e-12)return;
 const now=performance.now(),kind=zx?(zy?'xy':'x'):'y';
 if(!wheelStamp||now-wheelStamp>220||kind!==wheelAxisMode){history.push(view?view.slice():null);future=[]}
 wheelStamp=now;wheelAxisMode=kind;
 if(virtualStack){
  // The requested Y span is expressed relative to the full unzoomed stack.
  // Keep the cursor's data coordinate stationary while the scroll extent grows.
  const home=bounds(plotCurves),old=view||home,span=old[3]-old[2];
  if(zy){const newSpan=span*f;next[2]=b-newSpan/2;next[3]=b+newSpan/2;virtualAnchor={value:b,y}}
  else {next[2]=old[2];next[3]=old[3]}
 }else if(zy){virtualAnchor={value:b,y}}
 view=next;schedule();
},{passive:false});
canvas.addEventListener('pointerdown',e=>{
 if(drag||![0,1,2].includes(e.button))return;if(e.button===0){let hit=axisHit(e);if(hit){chooseAxis(hit);canvas.focus({preventScroll:true});return}axisSelection=null;closeAxisMenu()}let [x,y]=xy(e);if(!inside(x,y)||!plotCurves.length)return;
 e.preventDefault();wheelStamp=0;
 const action=e.button===1||e.button===2?'pan':mode;
 drag={x,y,cx:x,cy:y,b:axes.slice(),previous:view?view.slice():null,action,pointer:e.pointerId,scrollTop:$('plotScroll').scrollTop,clientY:e.clientY};
 canvas.setPointerCapture(e.pointerId);if(action==='pan')canvas.classList.add('panning');
});
canvas.addEventListener('pointermove',e=>{
 if(!drag||drag.pointer!==e.pointerId)return;[drag.cx,drag.cy]=xy(e);
 if(drag.action==='pan'){
  const dx=(reverseX()?-1:1)*(drag.x-drag.cx)/(rect.r-rect.l)*(drag.b[1]-drag.b[0]);
  const verticalScroll=!!virtualStack||ck('scrollPlot')&&$('plotScroll').scrollHeight>$('plotScroll').clientHeight;
  const dy=isRows()||verticalScroll?0:(drag.cy-drag.y)/(rect.b-rect.t)*(drag.b[3]-drag.b[2]);
  if(verticalScroll)$('plotScroll').scrollTop=drag.scrollTop+drag.clientY-e.clientY;
  view=virtualStack?[drag.b[0]+dx,drag.b[1]+dx,(drag.previous||bounds(plotCurves))[2],(drag.previous||bounds(plotCurves))[3]]:[drag.b[0]+dx,drag.b[1]+dx,drag.b[2]+dy,drag.b[3]+dy];
 }schedule();
});
function endPlotDrag(e,cancel=false){
 if(!drag||drag.pointer!==e.pointerId)return;
 const [x,y]=xy(e),d=drag;drag=null;canvas.classList.remove('panning');
 if(cancel){view=d.previous;$('plotScroll').scrollTop=d.scrollTop;schedule();return}
 if(pickRegion!==null&&d.action==='inspect'&&inside(x,y)){let v=data(x,y,d.b)[0];if(!pickRegion.length){pickRegion.push(v);selectedBandX=v;status('First boundary: '+fmt(v)+' · click second boundary')}else{let a=Math.min(pickRegion[0],v),b=Math.max(pickRegion[0],v);cancelRegionPick();if(!addManual(a,b))status('No visible sample covers both boundaries. Try again.')}schedule();return}
 if(d.action==='zoom'&&Math.abs(x-d.x)>5&&(isRows()||Math.abs(y-d.y)>5)){
  let a=data(x,y,d.b),b=data(d.x,d.y,d.b);
  changeView([Math.min(a[0],b[0]),Math.max(a[0],b[0]),isRows()?d.b[2]:Math.min(a[1],b[1]),isRows()?d.b[3]:Math.max(a[1],b[1])]);
 }else if(d.action==='pan'){
  if(Math.abs(x-d.x)>1||Math.abs(e.clientY-d.clientY)>1){history.push(d.previous);future=[]}
  else view=d.previous;
 }else if(d.action==='inspect'&&plotCurves.length){
  let [a,yy]=data(x,y),best=null,dist=Infinity;
  for(let c of plotCurves.filter(c=>!isRows()||c.displayIndex===Math.floor(yy)))for(let p of c.points){let q=Math.abs(p[0]-a);if(q<dist){dist=q;best={c,p}}}
  if(best){selectedBandX=best.p[0];status(best.c.a.name+' · '+fmt(best.p[0])+' · '+fmt(best.p[3])+' '+yLabel())}
 }schedule()
}
canvas.addEventListener('pointerup',e=>endPlotDrag(e));
canvas.addEventListener('pointercancel',e=>endPlotDrag(e,true));
canvas.addEventListener('lostpointercapture',e=>endPlotDrag(e,true));
$('home').onclick=()=>{wheelStamp=0;history.push(view);view=null;future=[];schedule()};$('back').onclick=()=>{wheelStamp=0;if(history.length){future.push(view);view=history.pop();schedule()}};$('forward').onclick=()=>{wheelStamp=0;if(future.length){history.push(view);view=future.pop();schedule()}};for(let m of ['pan','zoom','inspect'])$(m).onclick=()=>{mode=m;for(let k of ['pan','zoom','inspect'])$(k).classList.toggle('active',k===m)};$('inspect').click();

function measurementStamp(text){
 for(const line of text.split(/\r?\n/).slice(0,250)){
  if(!/^\s*(?:scan\s*(?:start|date|time)|measurement\s*(?:start|date|time)|data\s+collected|start\s*(?:date|time)|date\s*(?:of measurement|measured)|acquisition\s*(?:date|time))\s*[:=,;\t]/i.test(line))continue;
  const m=line.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const d=line.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const a=m?[m[1],m[2],m[3],m[4],m[5],m[6]]:d?[d[3],d[2],d[1],d[4],d[5],d[6]]:null;
  if(a){let [y,mo,day,h=0,mi=0,s=0]=a.map(v=>v===undefined?undefined:Number(v));let t=Date.UTC(y,mo-1,day,h,mi,s),date=new Date(t);if(date.getUTCFullYear()===y&&date.getUTCMonth()===mo-1&&date.getUTCDate()===day&&h<24&&mi<60&&s<60)return t}
 }return null
}
function orderedSamples(){
 let a=samples.filter(a=>(!groupFilter||(groupFilter==='none'?a.groupId==null:String(a.groupId)===groupFilter))&&a.name.toLowerCase().includes(sampleFilter.toLowerCase()));
 if(sampleSort==='az'||sampleSort==='za')a.sort((x,y)=>(sampleSort==='az'?1:-1)*x.name.localeCompare(y.name,undefined,{numeric:true,sensitivity:'base'})||x.id-y.id);
 if(sampleSort==='old'||sampleSort==='new')a.sort((x,y)=>{let a=x.measurementTime,b=y.measurementTime;if(a==null||b==null)return a==null&&b==null?x.id-y.id:a==null?1:-1;return (sampleSort==='old'?1:-1)*(a-b)||x.id-y.id});
 if(sampleSort==='file')a.sort((x,y)=>(y.fileTime||0)-(x.fileTime||0)||x.id-y.id);
 if(sampleSort==='import')a.sort((x,y)=>x.id-y.id);
 return a
}
let legendKey='',highlightId=null,revealHighlight=false,separateLegendNames=false;
function legendName(a){return separateLegendNames&&a.legendName?.trim()?a.legendName:a.name}
function massText(a){return Number.isFinite(a.initial)?a.initial.toFixed(3)+' mg':'—'}
function massTag(a){let e=document.createElement('span');e.className='initialMass';e.textContent=massText(a);e.title='Initial baseline-corrected measured mass: '+a.initial+' mg';return e}
function weightedLegend(a){return legendName(a)}
function colorSwatch(a){
 const sw=document.createElement('span');sw.className='editableSwatch';sw.style.setProperty('--sample-color',a.color);sw.tabIndex=0;sw.setAttribute('role','button');sw.setAttribute('aria-label','Change colour of '+a.name);sw.title='Double-click to change sample colour';
 sw.addEventListener('click',e=>e.stopPropagation());
 sw.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();editSampleColor(a)});
 sw.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();editSampleColor(a)}});
 return sw
}
function editSampleColor(a){
 const original=a.color;
 modal('<h3>Sample colour</h3><p>'+esc(a.name)+'</p><div class="colorEditor"><input id="sampleColorPicker" type="color" value="'+esc(original)+'" aria-label="Choose sample colour"><label>Hex colour<input id="sampleColorHex" type="text" value="'+esc(original)+'" maxlength="7"></label></div><p>Click the colour picker for the full colour spectrum, or enter a hexadecimal colour.</p><div class="buttons"><button id="applySampleColor">Apply colour</button><button id="cancelSampleColor">Cancel</button></div>');
 const picker=$('sampleColorPicker'),hex=$('sampleColorHex'),valid=v=>/^#[0-9a-f]{6}$/i.test(v);
 picker.oninput=()=>{hex.value=picker.value};hex.oninput=()=>{if(valid(hex.value.trim()))picker.value=hex.value.trim()};
 const apply=()=>{const v=hex.value.trim();if(!valid(v)){hex.setCustomValidity('Enter a six-digit hex colour, e.g. #557EBD');hex.reportValidity();return}hex.setCustomValidity('');a.color=v.toLowerCase();$('modal').close();groupUI();schedule()};
 hex.addEventListener('input',()=>hex.setCustomValidity(''));hex.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply()}};$('applySampleColor').onclick=apply;$('cancelSampleColor').onclick=()=>$('modal').close()
}
function updateLegendNameControls(){
 const toggle=$('separateLegendNames'),input=$('customLegendName'),a=active();if(!toggle)return;toggle.checked=separateLegendNames;if(!input)return;input.disabled=!separateLegendNames||!a;input.value=a?(a.legendName||''):'';input.placeholder=a?.name||'Select a sample';
}
function editLegendLabel(a,labelNode){
 if(!separateLegendNames){status('Enable Separate legend names to edit legend labels independently.');return}
 const input=document.createElement('input');input.type='text';input.className='inlineLegendName';input.value=legendName(a);input.setAttribute('aria-label','Edit legend label for '+a.name);labelNode.replaceWith(input);let finished=false;
 const finish=commit=>{if(finished)return;finished=true;if(commit)a.legendName=input.value.trim();legendKey='';updateLegendNameControls();schedule()};
 input.addEventListener('click',e=>e.stopPropagation());input.addEventListener('dblclick',e=>e.stopPropagation());input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();finish(e.key==='Enter')}};input.onblur=()=>finish(true);input.focus();input.select()
}
function selectPattern(a,source){
 if(!a)return;
 sel=samples.indexOf(a);highlightId=a.id;revealHighlight=true;
 const list=$('sampleList');
 if(list){for(const row of list.querySelectorAll('.sampleRow')){const chosen=Number(row.dataset.sampleId)===a.id;row.classList.toggle('selected',chosen);row.querySelector('.sampleNameButton')?.setAttribute('aria-pressed',String(chosen));if(chosen&&source==='legend')row.scrollIntoView({block:'nearest',inline:'nearest'})}
 if($('sampleName'))$('sampleName').value=a.name;
 if($('sampleCounter'))$('sampleCounter').textContent=(sel+1)+' / '+samples.length;updateLegendNameControls();
 }else if(tab==='Analysis')refresh();
 if(!a.visible)status(a.name+' is hidden. Enable its visibility to highlight the curve.');
 else status('Selected: '+a.name);
 schedule()
}
function highlightCurve(g,r,cs,X,Y){
 const c=cs.find(c=>c.a===active());if(!c||!ck('highlightPattern'))return;
 g.save();g.globalAlpha=1;
 if(isRows()){let top=Y(c.displayIndex+1),bottom=Y(c.displayIndex);g.fillStyle='rgba(85,126,189,.09)';if(layoutMode()!=='heatmap')g.fillRect(r.l,top,r.r-r.l,bottom-top);g.strokeStyle=c.a.color;g.lineWidth=4;g.strokeRect(r.l+1,top+1,r.r-r.l-2,Math.max(1,bottom-top-2))}
 if(layoutMode()!=='heatmap'){
  g.lineJoin='round';g.lineCap='round';g.beginPath();c.points.forEach((p,i)=>i?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])));
  /* No opaque halo: preserve neighboring peaks at intersections. */
  g.strokeStyle=c.a.color;g.lineWidth=Math.max(4.5,num('lw')+3);g.stroke()
 }g.restore()
}
function revealSelectedPlot(cs,b,r){
 if(!revealHighlight)return;revealHighlight=false;
 if(!ck('highlightPattern')||(!ck('scrollPlot')&&!virtualStack))return;
 const c=cs.find(c=>c.a===active()),box=$('plotScroll');if(!c||!box||box.scrollHeight<=box.clientHeight)return;
 const within=c.points.filter(p=>p[0]>=b[0]&&p[0]<=b[1]);const range=PBXRDLayout.range(within.length?within:c.points),y=isRows()?c.displayIndex+.5:(range[0]+range[1])/2;
 if(virtualStack){if(y<b[2]||y>b[3])box.scrollTop=Math.max(0,(virtualStack.extentHi-y)*virtualStack.scale-virtualStack.usable/2);return}
 const py=r.b-(y-b[2])/(b[3]-b[2])*(r.b-r.t);
 if(py<box.scrollTop+30||py>box.scrollTop+box.clientHeight-30)box.scrollTop=Math.max(0,py-box.clientHeight/2)
}
function updateLegend(cs){
 if(stackedOrder())cs=cs.slice().reverse();
 let box=$('plotLegend'),visible=ck('legend')&&!ck('directLabels')&&cs.length>0;
 $('legendPane').hidden=!visible;box.style.fontSize=Math.max(12,num('legendSize'))+'px';
 let key=JSON.stringify([separateLegendNames,cs.map(c=>[c.a.id,c.a.name,legendName(c.a),c.a.color,c.a.initial,c.a.kind,c.a.unit,c.a.kindVerified])]);
 if(key===legendKey){for(const row of box.querySelectorAll('.legendItem')){let chosen=Number(row.dataset.legendId)===active()?.id;row.classList.toggle('selected',chosen);row.querySelector('.legendNameButton')?.setAttribute('aria-pressed',String(chosen))}const selected=box.querySelector('[data-legend-id="'+active()?.id+'"]');if(selected&&revealHighlight){let r=selected.getBoundingClientRect(),p=box.getBoundingClientRect();if(r.top<p.top||r.bottom>p.bottom)box.scrollTop+=r.top-p.top-box.clientHeight/2+r.height/2}return}legendKey=key;box.replaceChildren();
 for(const c of cs){let row=document.createElement('div');row.className='legendItem'+(c.a===active()?' selected':'');row.dataset.legendId=c.a.id;let line=colorSwatch(c.a);let name=document.createElement('button');name.type='button';name.className='legendNameButton';name.setAttribute('aria-pressed',String(c.a===active()));name.title=c.a.name+' | Double-click to edit legend label';name.textContent=legendName(c.a);name.dataset.sampleName=c.a.name;row.append(line,name);name.onclick=()=>{if(c.a!==active()){selectPattern(c.a,'legend')}else{revealHighlight=true;schedule()}};name.ondblclick=e=>{e.preventDefault();e.stopPropagation();editLegendLabel(c.a,name)};box.append(row)}
 const chosen=box.querySelector('[data-legend-id="'+active()?.id+'"]');if(chosen&&revealHighlight){const r=chosen.getBoundingClientRect(),p=box.getBoundingClientRect();if(r.top<p.top||r.bottom>p.bottom)box.scrollTop+=r.top-p.top-box.clientHeight/2+r.height/2}
}
function legendLayout(g,w,h,cs){let row=Math.max(15,style.font+5),height=Math.max(1,h-110),rows=Math.max(1,Math.floor(height/row)),cols=Math.ceil(cs.length/rows);let maxWidth=Math.max(...cs.map(c=>{g.font=style.font+'px Arial';return g.measureText(weightedLegend(c.a)).width}))+30;let width=Math.min(w*.42,Math.max(100,cols*Math.min(maxWidth,w*.42/cols)));return {width,bottom:0,rows,cols,row}}
function exportLegend(g,r,cs,w,h){
 if(stackedOrder())cs=cs.slice().reverse();
 let l=legendLayout(g,w,h,cs),colW=l.width/l.cols;g.save();g.textAlign='left';g.font=style.font+'px Arial';
 cs.forEach((c,i)=>{let col=Math.floor(i/l.rows),row=i%l.rows,x=r.r+9+col*colW,y=r.t+12+row*l.row;g.fillStyle=c.a.color;g.fillRect(x,y-4,12,3);g.fillStyle='#222';let text=weightedLegend(c.a),limit=Math.max(5,colW-20);if(g.measureText(text).width>limit){while(text.length&&g.measureText(text+'…').width>limit)text=text.slice(0,-1);text+='…'}g.fillText(text,x+17,y)});g.restore()
}
let draggedSampleId=null;
function moveSample(sourceId,targetId,after=false){
 if(sourceId===targetId)return false;
 const a=samples.find(s=>s.id===sourceId),b=samples.find(s=>s.id===targetId);
 if(!a||!b)return false;
 // A sorted list is only a browsing view. Reordering uses the actual plot order.
 // Preserve visible browsing order when a drag starts from a sorted or filtered list.
 const shown=orderedSamples(), shownSet=new Set(shown);
 const selected=active();
 if(sampleSort!=='manual'){let k=0;samples=samples.map(s=>shownSet.has(s)?shown[k++]:s)}
 samples.splice(samples.indexOf(a),1);
 samples.splice(samples.indexOf(b)+(after?1:0),0,a);
 sel=Math.max(0,samples.indexOf(selected));
 sampleSort='manual';
 if($('sampleSort'))$('sampleSort').value='manual';
 groupUI();if($('sampleCounter'))$('sampleCounter').textContent=(sel+1)+' / '+samples.length;revealHighlight=true;status('Plot order updated: '+a.name+' · position '+(samples.indexOf(a)+1)+' from top');schedule();return true
}
function wireRowDrag(grip,row,a,el){
 row.dataset.sampleId=String(a.id);grip.draggable=false;
 grip.addEventListener('dragstart',e=>e.preventDefault());
 grip.addEventListener('pointerdown',e=>{
  if(e.button!==0||draggedSampleId!=null)return;
  e.preventDefault();e.stopPropagation();
  const original=Array.from(el.querySelectorAll('.sampleRow')),initial=row.getBoundingClientRect(),pointer=e.pointerId,startY=e.clientY,startX=e.clientX;
  let ghost=null,slot=null,lastY=startY,lastX=startX,raf=0,done=false;
  function lift(){
   draggedSampleId=a.id;
   ghost=document.createElement('div');ghost.className='liftedSampleCard';ghost.setAttribute('aria-hidden','true');
   let handle=document.createElement('span');handle.className='liftedGrip';handle.textContent='⠿';
   let sw=document.createElement('span');sw.className='liftedSwatch';sw.style.background=a.color;
   let name=document.createElement('span');name.className='liftedName';name.textContent=a.name;
   ghost.append(handle,sw,name);document.body.append(ghost);
   const width=Math.min(Math.max(initial.width,300),window.innerWidth-20);
   ghost.style.width=width+'px';ghost.style.minHeight=Math.max(initial.height,36)+'px';
   slot=document.createElement('div');slot.className='liftedSlot';slot.style.height=initial.height+'px';row.before(slot);row.hidden=true;row.style.display='none';
   el.classList.add('sampleDragging');document.body.classList.add('dragInProgress');
   position();
  }
  function position(){
   if(!ghost)return;
   const width=ghost.offsetWidth;
   ghost.style.left=Math.max(5,Math.min(window.innerWidth-width-5,initial.left+lastX-startX+5))+'px';
   ghost.style.top=Math.max(3,Math.min(window.innerHeight-ghost.offsetHeight-3,initial.top+lastY-startY-5))+'px';
   const others=original.filter(n=>n!==row),target=others.find(n=>lastY<n.getBoundingClientRect().top+n.offsetHeight/2);
   const order=Array.from(el.children).filter(n=>n!==row);
   const oldIndex=order.indexOf(slot),newIndex=target?others.indexOf(target):others.length;
   if(oldIndex===newIndex)return;
   for(const n of others)n.getAnimations().forEach(an=>an.cancel());
   const before=new Map(others.map(n=>[n,n.getBoundingClientRect().top]));
   if(target)el.insertBefore(slot,target);else el.append(slot);
   if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)for(const n of others){const dy=before.get(n)-n.getBoundingClientRect().top;if(Math.abs(dy)>1)n.animate([{transform:'translateY('+dy+'px)'},{transform:'translateY(0)'}],{duration:120,easing:'ease-out'})}
  }
  function tick(){if(done||!ghost)return;const b=el.getBoundingClientRect();const dy=lastY<b.top+32?-Math.min(16,(b.top+32-lastY)*.45):lastY>b.bottom-32?Math.min(16,(lastY-b.bottom+32)*.45):0;if(dy){const old=el.scrollTop;el.scrollTop+=dy;if(el.scrollTop!==old)position()}raf=requestAnimationFrame(tick)}
  function move(ev){if(ev.pointerId!==pointer)return;ev.preventDefault();lastY=ev.clientY;lastX=ev.clientX;if(!ghost&&Math.hypot(lastY-startY,lastX-startX)<3)return;if(!ghost){lift();raf=requestAnimationFrame(tick)}else position()}
  function finish(ev,cancel=false){
   if(done||(ev&&ev.pointerId!=null&&ev.pointerId!==pointer))return;done=true;cancelAnimationFrame(raf);
   window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',abort,true);window.removeEventListener('blur',blur);document.removeEventListener('keydown',key,true);
   if(!ghost)return;
   const order=Array.from(el.children).filter(n=>n!==row),idx=order.indexOf(slot),originalIndex=original.indexOf(row),next=order[idx+1],prev=order[idx-1],dest=next||prev;
   const scroll=el.scrollTop,drop=slot.getBoundingClientRect();ghost.remove();slot.remove();row.hidden=false;row.style.display='';el.classList.remove('sampleDragging');document.body.classList.remove('dragInProgress');draggedSampleId=null;
   if(!cancel&&dest?.dataset.sampleId&&idx!==originalIndex){moveSample(a.id,Number(dest.dataset.sampleId),!next);el.scrollTop=scroll;const fresh=el.querySelector('[data-sample-id="'+a.id+'"]');if(fresh&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){const dy=drop.top-fresh.getBoundingClientRect().top;fresh.animate([{transform:'translateY('+dy+'px)',boxShadow:'0 5px 16px #0005'},{transform:'translateY(0)',boxShadow:'none'}],{duration:170,easing:'ease-out'})}}
   else el.scrollTop=scroll
  }
  const up=ev=>finish(ev),abort=ev=>finish(ev,true),blur=()=>finish(null,true),key=ev=>{if(ev.key==='Escape'){ev.preventDefault();finish(null,true)}};
  window.addEventListener('pointermove',move,{capture:true,passive:false});window.addEventListener('pointerup',up,true);window.addEventListener('pointercancel',abort,true);window.addEventListener('blur',blur);document.addEventListener('keydown',key,true);
 })
}

function groupUI(){
 let el=$('sampleList');if(!el)return;let scroll=el.childElementCount?el.scrollTop:listScroll;el.replaceChildren();let visible=orderedSamples();
 for(let a of visible){let row=document.createElement('div');row.className='sampleRow'+(a===active()?' selected':'');let pick=document.createElement('input');pick.type='checkbox';pick.checked=selectedIds.has(a.id);pick.title='Select for grouping';pick.setAttribute('aria-label','Select '+a.name+' for grouping');pick.onchange=()=>{if(pick.checked)selectedIds.add(a.id);else selectedIds.delete(a.id);$('pickedCount').textContent=selectedIds.size+' selected'};
 let eye=document.createElement('input');eye.type='checkbox';eye.checked=a.visible;eye.title='Show on plot';eye.setAttribute('aria-label','Show '+a.name);eye.onchange=()=>{a.visible=eye.checked;refreshGroupRows();schedule()};
 let b=document.createElement('button');b.textContent=a.name;b.title=a.name+' | '+(a.measurementTime!=null?'Measurement: '+new Date(a.measurementTime).toISOString().slice(0,16).replace('T',' '):'Measurement time unavailable')+(a.fileTime?' | File modified: '+new Date(a.fileTime).toLocaleString():'');b.className='sampleNameButton';b.title+=' | Double-click to rename';b.setAttribute('aria-pressed',String(a===active()));b.onclick=()=>selectPattern(a,'list');b.ondblclick=e=>{e.preventDefault();let input=document.createElement('input');input.type='text';input.className='inlineSampleName';input.value=a.name;input.setAttribute('aria-label','Rename sample');b.replaceWith(input);let finished=false;function finish(commit){if(finished)return;finished=true;let name=input.value.trim();if(commit&&name)a.name=name;listScroll=el.scrollTop;refresh();schedule()}input.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();finish(e.key==='Enter')}});input.addEventListener('blur',()=>finish(true));input.focus();input.select()};
 let sw=colorSwatch(a);let grip=document.createElement('button');grip.type='button';grip.className='dragGrip';grip.textContent='⠿';grip.title='Drag to change plot order; keyboard: Alt + Up/Down';grip.setAttribute('aria-label','Reorder '+a.name);wireRowDrag(grip,row,a,el);grip.addEventListener('keydown',e=>{if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();let list=orderedSamples(),j=list.indexOf(a)+(e.key==='ArrowUp'?-1:1);if(list[j]){moveSample(a.id,list[j].id,e.key==='ArrowDown');el.querySelector('[data-grip="'+a.id+'"]')?.focus()}});grip.dataset.grip=a.id;row.append(grip,pick,eye,sw,b,massTag(a));el.append(row)}
 if(!visible.length){let p=document.createElement('p');p.textContent='No matching samples';el.append(p)}
 el.scrollTop=scroll;el.onscroll=()=>listScroll=el.scrollTop;
 $('pickedCount').textContent=selectedIds.size+' selected';refreshGroupRows()
}
function refreshGroupRows(){
 let el=$('groupRows');if(!el)return;el.replaceChildren();
 for(let g of groups){let members=samples.filter(a=>a.groupId===g.id),row=document.createElement('div');row.className='groupRow';let cb=document.createElement('input');cb.type='checkbox';cb.checked=members.length>0&&members.every(a=>a.visible);cb.indeterminate=members.some(a=>a.visible)&&!cb.checked;cb.title='Show/hide group';cb.setAttribute('aria-label','Show group '+g.name);cb.onchange=()=>{members.forEach(a=>a.visible=cb.checked);groupUI();schedule()};let name=document.createElement('span');name.textContent=g.name+' ('+members.length+')';let rename=document.createElement('button');rename.textContent='Rename';rename.onclick=()=>{let n=prompt('Group name',g.name);if(n?.trim()){g.name=n.trim();refresh()}};let remove=document.createElement('button');remove.textContent='×';remove.title='Delete group (keep samples)';remove.onclick=()=>{members.forEach(a=>a.groupId=null);groups=groups.filter(x=>x!==g);if(groupFilter===String(g.id))groupFilter='';refresh();schedule()};row.append(cb,name,rename,remove);el.append(row)}
}
function wireGroups(){
 let sort=$('sampleSort'),filter=$('sampleFilter'),gf=$('groupFilter'),assign=$('assignGroup');sort.value=sampleSort;filter.value=sampleFilter;
 for(let g of groups){gf.add(new Option(g.name,String(g.id)));assign.add(new Option(g.name,String(g.id)))}
 gf.value=groupFilter;sort.onchange=()=>{sampleSort=sort.value;listScroll=0;groupUI();$('sampleList').scrollTop=0};filter.oninput=()=>{sampleFilter=filter.value;groupUI();$('sampleList').scrollTop=0};gf.onchange=()=>{groupFilter=gf.value;groupUI();$('sampleList').scrollTop=0};
 $('pickAll').onclick=()=>{orderedSamples().forEach(a=>selectedIds.add(a.id));groupUI()};$('pickNone').onclick=()=>{selectedIds.clear();groupUI()};
 $('newGroup').onclick=()=>{if(!selectedIds.size){status('Select samples using the first checkbox');return}let n=prompt('Name for selected sample group');if(!n?.trim())return;let g={id:++groupSerial,name:n.trim()};groups.push(g);samples.filter(a=>selectedIds.has(a.id)).forEach(a=>a.groupId=g.id);selectedIds.clear();refresh();schedule()};
 $('assignSelected').onclick=()=>{if(!selectedIds.size){status('Select samples first');return}let id=assign.value==='none'?null:Number(assign.value);samples.filter(a=>selectedIds.has(a.id)).forEach(a=>a.groupId=id);selectedIds.clear();groupUI();schedule()};
 $('showAll').onclick=()=>{samples.forEach(a=>a.visible=true);groupUI();schedule()};$('hideAll').onclick=()=>{samples.forEach(a=>a.visible=false);groupUI();schedule()};
 groupUI()
}


function updateRange(){if(samples.length){let ts=samples.map(trace),lo=min(ts.map(t=>t.x[0])),hi=max(ts.map(t=>t.x.at(-1)));for(let id of ['lowSlide','highSlide']){$(id).min=lo;$(id).max=hi}$('lo').value=$('lowSlide').value=lo;$('hi').value=$('highSlide').value=hi;if(!ck('customRange')){$('from').value=lo;$('to').value=hi}}view=null;schedule()}
let importingFiles=false;
function fileKey(name){return String(name).normalize('NFC').toLowerCase()}
function uniqueSampleName(base){const used=new Set(samples.map(a=>fileKey(a.name)));let name=base,n=2;while(used.has(fileKey(name)))name=base+' ('+(n++)+')';return name}
function duplicateChoice(f,matches,remaining){
 return new Promise(resolve=>{
  const dlg=$('modal');
  modal('<h3>File already loaded</h3><p>A dataset with the same original filename is already in this workspace.</p><div class="duplicateFile"><strong>'+esc(f.name)+'</strong><p>Incoming: '+esc((f.size/1024).toFixed(1))+' KB · '+esc(f.lastModified?new Date(f.lastModified).toLocaleString():'Date unavailable')+'</p></div><label>Existing dataset <select id="duplicateTarget">'+matches.map(a=>'<option value="'+a.id+'">'+esc(a.name)+(a.fileTime?' — '+esc(new Date(a.fileTime).toLocaleString()):'')+'</option>').join('')+'</select></label><p class="sampleHint">Replace updates measurement data but retains the sample name, colour, legend label, group and plot position. Matching filenames do not necessarily mean identical content.</p><label class="axisCheck"><input id="duplicateApplyAll" type="checkbox" '+(remaining?'':'disabled')+'> Apply to remaining conflicts</label><div class="duplicateActions"><button id="duplicateSkip" class="duplicatePrimary">Skip existing file</button><button id="duplicateReplace">Replace existing dataset</button><button id="duplicateKeep">Keep both</button><button id="duplicateCancel" class="duplicateCancel">Stop import</button></div>');
  dlg.classList.add('duplicateConfirm');$('closeModal').hidden=true;
  let settled=false;
  function finish(action,close=true){if(settled)return;settled=true;const all=$('duplicateApplyAll')?.checked||false,target=Number($('duplicateTarget')?.value);dlg.removeEventListener('cancel',cancel);dlg.removeEventListener('close',closed);dlg.classList.remove('duplicateConfirm');$('closeModal').hidden=false;if(close&&dlg.open)dlg.close();resolve({action,all,target})}
  const cancel=e=>{e.preventDefault();finish('cancel')},closed=()=>{if(!dlg.open)finish('cancel',false)};
  dlg.addEventListener('cancel',cancel);dlg.addEventListener('close',closed);
  $('duplicateSkip').onclick=()=>finish('skip');$('duplicateReplace').onclick=()=>finish('replace');$('duplicateKeep').onclick=()=>finish('keep');$('duplicateCancel').onclick=()=>finish('cancel');$('duplicateSkip').focus();
 })
}
async function addFiles(files){
 if(importingFiles){status('An import is already in progress.');return}
 importingFiles=true;
 const queue=Array.from(files),errors=[];let added=0,replaced=0,skipped=0,stopped=false,policy=null;
 try{
 if(samples.length+queue.length>50&&!window.confirm('This import may produce more than 50 datasets. Large datasets can reduce browser responsiveness. Continue?')){stopped=true;return}
 for(let index=0;index<queue.length;index++){
  const f=queue[index],key=fileKey(f.name),matches=samples.filter(a=>a.sourceFilename&&fileKey(a.sourceFilename)===key);
  let action='add',target=null;
  if(matches.length){
   const choice=policy&&(policy!=='replace'||matches.length===1)?{action:policy,target:matches[0].id}:await duplicateChoice(f,matches,index<queue.length-1);
   action=choice.action;if(choice.all&&action!=='cancel')policy=action;
   if(action==='cancel'){stopped=true;break}
   if(action==='skip'){skipped++;continue}
   if(action==='replace'){target=matches.find(a=>a.id===choice.target);if(!target){errors.push(f.name+': replacement target unavailable');continue}}
  }
  try{
   const text=await f.text(),p=PBTGA.parse(text),stamp=measurementStamp(text);const data={...p,sourceFilename:f.name,fileSize:f.size,measurementTime:stamp,fileTime:f.lastModified||null};
   if(target){
    Object.assign(target,data);target.revision=(target.revision||0)+1;delete target.cache;delete target.stepCache;delete target.intervalCache;reviewEdits.delete(target.id);selectedLoss=null;
    if(phaseOwner===target){results=[];phaseOwner=null}
    replaced++;
   }else{
    const base=f.name.replace(/\.[^.]+$/,''),name=uniqueSampleName(base);
    samples.push({id:++serial,name,...data,visible:true,groupId:null,color:colors[(serial-1)%colors.length]});added++;
   }
  }catch(e){errors.push(f.name+': '+e.message)}
  if(index%5===4)await new Promise(r=>setTimeout(r,0));
 }
 }finally{
  importingFiles=false;
  if(added||replaced){sel=Math.min(sel,Math.max(0,samples.length-1));updateRange();history=[];future=[];refresh();schedule()}
  status(added+' added · '+replaced+' replaced · '+skipped+' skipped · '+samples.length+' loaded'+(stopped?' · Import stopped':'')+(errors.length?' | '+errors.join(' | '):''));
 }
}
$('add').onclick=()=>$('files').click();$('files').onchange=async e=>{await addFiles(e.target.files);e.target.value=''};
for(let id of ['lo','hi','lowSlide','highSlide','offset','lw','smooth','legend','grid','legendSize','directLabels','yZoom','yCenter','xmode','ymode','channel','from','to','customRange','autoSteps','minLoss','stepProm','separation','sensitivity','multi','summaryMode','region','stepLabels','relativeLoss'])$(id).addEventListener('input',()=>{
 if(id==='lo')$('lowSlide').value=val(id);if(id==='hi')$('highSlide').value=val(id);if(id==='lowSlide')$('lo').value=val(id);if(id==='highSlide')$('hi').value=val(id);
 if(id==='xmode'){cancelRegionPick();manualRegions=[];selectedLoss=null;$('customRange').checked=false;updateRange()}
 if(['lo','hi','lowSlide','highSlide'].includes(id)){const old=axes?.slice(),home=bounds(curves());view=!ck('autoRangeY')&&old&&!isRows()?[home[0],home[1],old[2],old[3]]:null;history=[];future=[]}else if(['lo','hi','lowSlide','highSlide','offset','xmode','ymode','channel'].includes(id)){view=null;history=[];future=[]}
 if(['from','to','customRange','minLoss','stepProm','separation','sensitivity','multi','smooth'].includes(id))selectedLoss=null;
 if(id==='customRange'&&!ck('customRange'))updateRange();
 if(id==='yZoom'||id==='yCenter'){let h=bounds(curves()),span=(h[3]-h[2])*num('yZoom'),c=h[2]+num('yCenter')*(h[3]-h[2]);changeView([(view||h)[0],(view||h)[1],c-span/2,c+span/2])}
 let out=$(id).parentNode.querySelector('output');if(out)out.value=val(id);syncSignalControls();if(['from','to','customRange','minLoss','stepProm','separation','sensitivity','multi','smooth'].includes(id)){clearTimeout(analysisTimer);analysisTimer=setTimeout(()=>{analysisPending=false;resultKey='';schedule()},250);analysisPending=true;return}schedule()
});
function syncSignalControls(){const both=val('channel')==='both';$('dtgToggle').textContent=both?'▾ Hide DTG':'▸ Show DTG — derivative mass loss';$('dtgToggle').setAttribute('aria-expanded',String(both));$('from').disabled=$('to').disabled=!ck('customRange');$('stepProm').disabled=val('sensitivity')!=='Manual';$('dtgPlot').hidden=val('channel')!=='both'}
$('dtgToggle').onclick=()=>{const both=val('channel')==='both';const wasDTG=val('channel')==='dtg';$('channel').value=both?'tga':'both';if(wasDTG){view=null;history=[];future=[]}syncSignalControls();schedule()};
$('fullRange').onclick=()=>{$('customRange').checked=false;updateRange();syncSignalControls();selectedLoss=null;schedule()};
$('addRegion').onclick=()=>{if(!samples.length){status('Load measurements first.');return}let t=active()?trace(active()):trace(samples[0]),unit=val('xmode')==='time'?'min':'°C';let l=axes?Math.max(t.x[0],axes[0]):t.x[0],h=axes?Math.min(t.x.at(-1),axes[1]):t.x.at(-1);if(!(h>l)){l=t.x[0];h=t.x.at(-1)}modal('<h3>Add manual mass-loss region</h3><p>Choose an interval independently of automatic detection. It is calculated for every visible sample covering both endpoints.</p><div class="range"><label>From ('+unit+')<input id="manualFrom" type="number" step="any" value="'+l.toFixed(2)+'"></label><label>To ('+unit+')<input id="manualTo" type="number" step="any" value="'+h.toFixed(2)+'"></label></div><p>Tip: choose Pick on graph to select two boundaries directly.</p><div class="buttons"><button id="manualApply">Calculate region</button><button id="manualPick">Pick on graph</button></div><p id="manualError" role="status"></p>');$('manualApply').onclick=()=>{let a=num('manualFrom'),b=num('manualTo');if(!addManual(a,b)){$('manualError').textContent='Enter increasing limits covered by at least one visible sample.';return}$('modal').close()};$('manualPick').onclick=()=>{$('modal').close();$('inspect').click();pickRegion=[];canvas.classList.add('manualPicking');$('addRegion').textContent='Cancel region selection';status('Click the first boundary on the TGA graph, then the second. Escape cancels.');schedule()}};
let pickRegion=null;
function cancelRegionPick(){pickRegion=null;canvas.classList.remove('manualPicking');$('addRegion').textContent='Add manual region'}
function addManual(a,b){if(!Number.isFinite(a)||!Number.isFinite(b)||!(b>a))return false;let covered=samples.filter(s=>s.visible&&a>=trace(s).x[0]&&b<=trace(s).x.at(-1));if(!covered.length)return false;if(manualRegions.some(r=>Math.abs(r[0]-a)<1e-8&&Math.abs(r[1]-b)<1e-8)){status('This manual interval already exists.');return true}manualRegions.push([a,b]);$('summaryMode').value='both';for(let s of covered)expandedSamples.add(s.id);let sample=covered.includes(active())?active():covered[0],v=cachedInterval(sample,trace(sample),a,b);selectedLoss={...v,label:'Region '+manualRegions.length,a:sample};resultKey='';schedule();status('Manual region added: '+fmt(a)+'–'+fmt(b)+' · '+covered.length+' sample(s)');return true}
const openManual=$('addRegion').onclick;$('addRegion').onclick=()=>{if(pickRegion!==null){cancelRegionPick();schedule()}else openManual()};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&pickRegion!==null){cancelRegionPick();schedule()}});

$('clearRegions').onclick=()=>{cancelRegionPick();manualRegions=[];selectedLoss=null;schedule()};
$('clearHighlight').onclick=()=>{selectedLoss=null;resultKey='';schedule()};
function modal(html,kind='generic'){$('modal').classList.remove('launcherConfirm');$('modal').classList.toggle('datasetManager',kind==='manager');$('closeModal').hidden=false;$('modalBody').innerHTML=html;if(!$('modal').open)$('modal').showModal()}$('closeModal').onclick=()=>$('modal').close();
$('modal').addEventListener('close',()=>{if(!$('modal').open)$('modal').classList.remove('datasetManager')});

function manager(){modal('<div class="managerHeader"><div><h3>Manage datasets</h3><button id="mAdd">+ Add files</button></div><button id="managerClose" type="button" aria-label="Close dataset manager" title="Close (Esc)">×</button></div><table><thead><tr><th>Show</th><th>Name</th><th>Colour</th><th>Initial mg</th><th>Order</th><th>Remove</th></tr></thead><tbody>'+samples.map((a,i)=>'<tr><td><input data-show="'+i+'" type="checkbox" '+(a.visible?'checked':'')+'></td><td><input type="text" data-name="'+i+'" value="'+esc(a.name)+'"></td><td><input type="color" data-color="'+i+'" value="'+a.color+'"></td><td>'+fmt(a.initial)+'</td><td><button data-up="'+i+'">↑</button><button data-down="'+i+'">↓</button></td><td><button data-del="'+i+'">Remove</button></td></tr>').join('')+'</tbody></table>','manager');$('managerClose').onclick=()=>$('modal').close();$('mAdd').onclick=()=>{$('modal').close();$('add').click()};for(let k of ['show','name','color'])$('modalBody').querySelectorAll('[data-'+k+']').forEach(e=>e.oninput=()=>{samples[+e.dataset[k]][k==='show'?'visible':k]=k==='show'?e.checked:e.value;if(k==='kind'||k==='unit'){view=null;if(k==='kind'){samples[+e.dataset[k]].kindVerified=true;samples[+e.dataset[k]].kindOrigin='user'}delete samples[+e.dataset[k]].cache;delete samples[+e.dataset[k]].peakCache}refresh();schedule()});for(let k of ['up','down','del'])$('modalBody').querySelectorAll('[data-'+k+']').forEach(e=>e.onclick=()=>{let i=+e.dataset[k],a=active();if(k==='del'){if(highlightId===samples[i].id)highlightId=null;selectedIds.delete(samples[i].id);samples.splice(i,1);}else{let j=i+(k==='up'?-1:1);if(j>=0&&j<samples.length){[samples[i],samples[j]]=[samples[j],samples[i]];sampleSort='manual'}}sel=Math.max(0,samples.indexOf(a));refresh();schedule();manager()})}
$('manage').onclick=manager;
function save(name,content,type){let blob=content instanceof Blob?content:new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}

function quoteCSV(v){return '"'+String(v??'').replaceAll('"','""')+'"'}

function csv(){let rows=['Sample,Source_file,Time_min,Unsubtracted_mg,Baseline_mg,Corrected_mass_mg,Program_temperature_C,Sample_temperature_C,Mass_pct_initial'];for(let a of samples)for(let i=0;i<a.time.length;i++)rows.push([quoteCSV(a.name),quoteCSV(a.sourceFilename),a.time[i],a.raw[i],a.baseline[i],a.mass[i],a.program[i],a.sample[i],100*a.mass[i]/a.initial].join(','));save('TGA_data.csv',rows.join('\n'),'text/csv')}
function peakCsv(){let rows=['Sample,Type,Axis,Start,End,Peak,Loss_pct_initial,Loss_mg,Loss_pct_interval_start,Residue_pct,Edge_limited'];for(let r of lossRows())rows.push([quoteCSV(r.a.name),r.label,val('xmode'),r.start,r.end,r.peak??'',r.loss,r.mg,r.relative??'',r.residue,!!r.edge_limited].join(','));save('TGA_mass_loss.csv',rows.join('\n'),'text/csv')}
function dtgCsv(){let rows=['Sample,Axis,X,Mass_mg,Mass_pct,DTG_negative_pct_per_axis_unit'];for(let a of samples){let t=trace(a);t.x.forEach((x,i)=>rows.push([quoteCSV(a.name),val('xmode'),x,t.mass[i],t.pct[i],t.dtg[i]].join(',')))}save('TGA_DTG.csv',rows.join('\n'),'text/csv')}
function figure(){let c=document.createElement('canvas'),cs=curves(),scale=style.dpi/100,w=Math.round(style.width*style.dpi),h=Math.round(plotHeight(cs,style.height*100)*scale);if(w*h>50000000){status('Figure too large: reduce DPI or row height (50 megapixel limit).');return}c.width=w;c.height=h;let g=c.getContext('2d');g.scale(scale,scale);let b=virtualStack&&axes?axes.slice():view||bounds(cs);if(isRows()){let home=bounds(cs);b=[b[0],b[1],home[2],home[3]]}if(val('channel')==='both'){render(c,g,w/scale,h/scale*.55,cs,b);g.save();g.translate(0,h/scale*.55);dualRendering=true;try{let ds=curves(),db=bounds(ds);db[0]=b[0];db[1]=b[1];render(c,g,w/scale,h/scale*.45,ds,db)}finally{dualRendering=false;g.restore()}}else render(c,g,w/scale,h/scale,cs,b);c.toBlob(b=>{if(b)save('TGA.png',b,'image/png')})}$('save').onclick=figure;


function chemistryPanel(){let a=active();return '<div class="panel"><h3>Mass-loss analysis</h3><p>Automatic detection uses smoothed DTG; mass loss is quantified on original corrected mass. Select a result row to highlight its interval.</p><button id="analysisExport">Export loss summary</button><button id="analysisClear">Clear selected interval</button></div><div class="panel"><h3>Selected sample metadata</h3>'+(a?'<p>'+esc(a.name)+' · initial '+fmt(a.initial)+' mg</p>'+Object.entries(a.meta).filter(([k])=>['Sample ID','Sample Weight','Data Collected','Comment'].includes(k)).map(([k,v])=>'<p>'+esc(k)+': '+esc(v)+'</p>').join(''):'<p>No sample selected.</p>')+'</div>'}
function wireChemistry(){$('analysisExport').onclick=peakCsv;$('analysisClear').onclick=()=>{selectedLoss=null;resultKey='';schedule()}}
function peakTable(){tab='Analysis';refresh();$('lossPanel').scrollIntoView({block:'nearest'})}
function refresh(){ $('manage').textContent='Manage datasets ('+samples.length+')';$('tabs').innerHTML=['Data','Analysis','Style','Export'].map(t=>'<button data-section="'+t+'" class="'+(tab===t?'active':'')+'">'+t+'</button>').join('');$('tabs').querySelectorAll('button').forEach(b=>b.onclick=()=>{tab=b.dataset.section;refresh()});let a=active();if($('sampleList'))listScroll=$('sampleList').scrollTop;if(tab==='Data'){$('side').innerHTML='<div class="panel datasetCompact"><h3>Datasets <span class="datasetCount">'+samples.length+'</span></h3><div class="buttons"><button id="sideAdd">+ Add files</button><button id="sideManage">Manage…</button></div></div><div class="panel"><h3>Sample list</h3><label>Sort samples <select id="sampleSort"><option value="manual">Plot order (drag to reorder)</option><option value="import">Import order</option><option value="az">Name A–Z</option><option value="za">Name Z–A</option><option value="old">Measurement: oldest</option><option value="new">Measurement: newest</option><option value="file">File modified: newest</option></select></label><input id="sampleFilter" type="text" placeholder="Search sample names" aria-label="Search samples"><label>Filter group <select id="groupFilter"><option value="">All groups</option><option value="none">Ungrouped</option></select></label><p class="sampleHint">Double-click a name to rename; Enter saves, Esc cancels. Drag the grip to reorder (top of list = top of stack). First box: group selection · Second box: graph visibility.</p><div id="sampleList"></div><div class="buttons"><button id="pickAll">Select listed</button><button id="pickNone">Clear selection</button><span id="pickedCount"></span></div><div class="buttons"><button id="showAll">Show all</button><button id="hideAll">Hide all</button></div><div class="groupBox"><h3>Sample groups</h3><button id="newGroup">+ Group selected</button><label>Move selected to <select id="assignGroup"><option value="none">Ungrouped</option></select></label><button id="assignSelected">Apply group</button><div id="groupRows"></div><p class="sampleHint">Measurement dates are read from recognised headers only; unknown dates sort last. File modified is a separate sort.</p></div></div><div class="panel"><h3>Analysis</h3><button id="chemistryOpen">Mass-loss analysis…</button> <button id="research">Mass-loss table…</button></div>'; $('sideAdd').onclick=()=>$('add').click();$('sideManage').onclick=manager;wireGroups();$('chemistryOpen').onclick=()=>{tab='Analysis';refresh()};$('research').onclick=peakTable}
else if(tab==='Analysis'){$('side').innerHTML=chemistryPanel();wireChemistry()}
else if(tab==='Style'){$('side').innerHTML='<div class="panel"><h3>Plot style</h3><label>Font size<input id="font" type="number" min="8" max="30" value="'+style.font+'"></label><label>Title<input id="title" type="text" value="'+esc(style.title)+'"></label><label>X label<input id="xlabel" type="text" value="'+esc(style.xlabel)+'"></label><label>Y label<input id="ylabel" type="text" value="'+esc(style.ylabel)+'"></label><button id="styleReset">Reset style</button></div><div class="panel"><h3>Axis ticks</h3>'+tickField('xTick','X major interval')+tickField('yTick','Y major interval')+'<p>Blank or 0 = automatic. Right-click or double-click an axis.</p><h3>X axis visibility</h3>'+axisFields('x','style')+'<h3>Y axis visibility</h3>'+axisFields('y','style')+'</div>';for(let k of ['font','title','xlabel','ylabel'])$(k).oninput=()=>{style[k]=k==='font'?Math.max(8,Math.min(30,num(k)||20)):val(k);schedule()};for(let axis of ['x','y'])for(let k of Object.keys(axisParts))$('style'+axis+k).onchange=e=>{style[axis+k]=e.target.checked;schedule()};for(const key of ['xTick','yTick'])$(key).onchange=()=>{let v=readTick($(key));if(v!==null){style[key]=v;schedule()}};$('styleReset').onclick=()=>{Object.assign(style,{font:20,xTick:0,yTick:0,xNumbers:true,yNumbers:true,xMarks:true,yMarks:true,xTitle:true,yTitle:true,xLine:true,yLine:true,title:'',xlabel:'',ylabel:''});refresh();schedule()}}
else{
 const o=tgaExportOptions;
 $('side').innerHTML='<div class="panel tgaExportPanel"><h3>Choose exactly what to export</h3><p>Export respects visible samples and group filter. Optionally restrict to selected samples.</p><label>Width (in)<input id="width" type="number" min="2" max="20" value="'+style.width+'"></label><label>Height (in)<input id="height" type="number" min="2" max="20" value="'+style.height+'"></label><label>Resolution (DPI)<input id="dpi" type="number" min="72" max="600" value="'+style.dpi+'"></label><button id="png">Save current figure (PNG)</button><button id="exportDTG">Export processed TGA + DTG CSV</button><button id="csv">Export raw measurement CSV</button><button id="tgaEachCsv">Export one CSV per sample</button><button id="exportBands">Export analysis summary CSV</button><button id="tgaAutoCsv">Export automatic step table CSV</button></div><div class="panel tgaExportPanel"><h3>Origin project options</h3>'+[['full','Export full-resolution numerical data'],['tga','Include TGA graph page'],['dtg','Include DTG graph page'],['analysis','Include analysis results worksheet'],['selected','Selected samples only']].map(([k,t])=>'<label class="tgaExportCheck"><input data-tga-export="'+k+'" type="checkbox" '+(o[k]?'checked':'')+'>'+t+'</label>').join('')+'<label>Legend position<select id="tgaLegendPosition"><option value="right">Right — outside axes</option><option value="above">Above graph</option><option value="hidden">Hidden</option></select></label><button id="tgaOriginSend">Send to Origin (graphs + data, save later)</button></div><div class="panel tgaExportPanel"><h3>Session presets</h3><button id="tgaSaveSession">Save complete session</button><button id="tgaLoadSession">Load session JSON / project</button><button id="reset">Reset all controls</button></div>';
 for(let k of ['width','height','dpi'])$(k).onchange=()=>{style[k]=Math.max(k==='dpi'?72:2,Math.min(k==='dpi'?600:20,num(k)||style[k]));$(k).value=style[k]};
 document.querySelectorAll('[data-tga-export]').forEach(e=>e.onchange=()=>o[e.dataset.tgaExport]=e.checked);
 $('tgaLegendPosition').value=o.legend;$('tgaLegendPosition').onchange=()=>o.legend=val('tgaLegendPosition');
 $('png').onclick=figure;$('csv').onclick=csv;$('exportBands').onclick=()=>tgaAnalysisCsv(false);$('exportDTG').onclick=()=>tgaProcessedCsv(false);
 $('tgaEachCsv').onclick=()=>tgaProcessedCsv(true);$('tgaAutoCsv').onclick=()=>tgaAnalysisCsv(true);
 $('tgaOriginSend').onclick=openTGAOrigin;
 $('tgaSaveSession').onclick=()=>[...document.querySelectorAll('.toolbar button')].find(e=>e.textContent==='Save project')?.click();
 $('tgaLoadSession').onclick=()=>[...document.querySelectorAll('.toolbar button')].find(e=>e.textContent==='Open project')?.click();
 $('reset').onclick=()=>{for(const [k,v] of Object.entries({offset:0,lw:2.1,smooth:51,legendSize:12,yZoom:1,yCenter:.5,xmode:'sample',ymode:'pct',channel:'tga',minLoss:.2,stepProm:.01,separation:8,sensitivity:'Adaptive',summaryMode:'auto'}))$(k).value=v;for(let k of ['grid','directLabels','customRange','stepLabels','relativeLoss'])$(k).checked=false;for(let k of ['legend','autoSteps','multi','region'])$(k).checked=true;manualRegions=[];reviewEdits.clear();selectedLoss=null;updateRange();syncSignalControls();refresh()}}

}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;refresh()});new ResizeObserver(schedule).observe($('plotScroll'));for(const id of ['displayMode','peakHeight','scrollPlot','rowHeight','rowNames','focusGroup'])$(id).addEventListener('input',()=>{if(id==='peakHeight')$('peakHeightValue').value=val(id)+'%';setLayout(['displayMode','peakHeight'].includes(id))});$('fitPlot').onclick=()=>{$('scrollPlot').checked=false;view=null;setLayout(false)};syncSignalControls();setLayout(false);refresh();for(let e of document.querySelectorAll('input[type=range]')){let o=e.parentNode.querySelector('output');if(o)o.value=e.value}schedule();

$('highlightPattern').addEventListener('change',()=>{revealHighlight=$('highlightPattern').checked;schedule()});

canvas.addEventListener('dblclick',e=>{let hit=axisHit(e);if(hit){e.preventDefault();axisEditor(hit.axis,hit.part)}});const fixedHit=e=>({axis:'x',part:e.target.tagName==='SMALL'?'Title':e.target.classList.contains('fixedTick')?'Marks':'Numbers'});$('fixedAxis').addEventListener('click',e=>{chooseAxis(fixedHit(e));canvas.focus({preventScroll:true})});$('fixedAxis').addEventListener('dblclick',e=>axisEditor('x',fixedHit(e).part));$('fixedAxis').addEventListener('contextmenu',e=>openAxisMenu(e,fixedHit(e)));$('fixedAxis').title='Click to select, right-click for visibility, double-click for settings';document.addEventListener('pointerdown',e=>{if(!e.target.closest('#axisContextMenu'))closeAxisMenu();if(e.target!==canvas&&!e.target.closest('#fixedAxis,#axisContextMenu')&&axisSelection){axisSelection=null;schedule()}});document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeAxisMenu();axisSelection=null;schedule()}if(e.key==='Delete'&&axisSelection&&!e.target.closest('input,textarea,select,[contenteditable]')&&!$('modal').open){e.preventDefault();setAxisPart(axisSelection.axis,axisSelection.part,false)}});

$('autoSpacing').addEventListener('change',()=>setLayout(true));$('scrollPlot').addEventListener('change',()=>setLayout(true));

/* Revision 19: display viewport dimensions, independent of exported figure size. */
const displayGraph=document.querySelector('.graph'),displayW=$('displayGraphWidth'),displayH=$('displayGraphHeight'),displayAuto=$('displayGraphAuto');
let customGraphSize=true,requestedGraphSize=[1300,500];
const actualGraphSize=$('actualGraphSize');
function graphSizeReadout(){const b=displayGraph.getBoundingClientRect();const dims=requestedGraphSize||[Math.round(b.width),Math.round(b.height)];if(document.activeElement!==displayW)displayW.value=dims[0];if(document.activeElement!==displayH)displayH.value=dims[1]}
function fitGraphRatio(){if(!requestedGraphSize)return;const [w,h]=requestedGraphSize,area=document.querySelector('.plotarea'),available=Math.max(320,area.clientWidth);const scale=actualGraphSize.checked?1:available/w;displayGraph.classList.add('customGraphSize');displayGraph.style.width=Math.round(w*scale)+'px';displayGraph.style.height=Math.max(310,Math.round(h*scale))+'px';schedule()}
function setDisplayGraphSize(){const b=displayGraph.getBoundingClientRect(),w=Math.max(320,Math.min(2400,Math.round(Number(displayW.value)||b.width))),h=Math.max(260,Math.min(1800,Math.round(Number(displayH.value)||b.height)));requestedGraphSize=[w,h];customGraphSize=true;displayW.value=w;displayH.value=h;displayAuto.setAttribute('aria-pressed','false');fitGraphRatio()}
for(const input of [displayW,displayH]){input.addEventListener('change',setDisplayGraphSize);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();input.blur()}})}
actualGraphSize.onchange=()=>{if(requestedGraphSize)fitGraphRatio();else setDisplayGraphSize()};
displayAuto.onclick=()=>{customGraphSize=false;requestedGraphSize=null;actualGraphSize.checked=false;displayGraph.classList.remove('customGraphSize');displayGraph.style.removeProperty('width');displayGraph.style.removeProperty('height');displayAuto.setAttribute('aria-pressed','true');requestAnimationFrame(graphSizeReadout);schedule()};
new ResizeObserver(graphSizeReadout).observe(displayGraph);
let lastAreaWidth=0;new ResizeObserver(()=>{const w=document.querySelector('.plotarea').clientWidth;if(w!==lastAreaWidth){lastAreaWidth=w;if(customGraphSize&&!actualGraphSize.checked)fitGraphRatio()}}).observe(document.querySelector('.plotarea'));displayAuto.setAttribute('aria-pressed','false');graphSizeReadout();fitGraphRatio();
$('plotHelp').onclick=()=>modal('<h3>Plot navigation</h3><p>Ctrl + wheel: original X/Y zoom. Alt + wheel: Y-only zoom. Middle or right mouse drag: pan. Scroll normally to navigate the full intensity range after zooming, even when Vertical scroll is disabled. Y zoom is disabled in heatmap and aligned-panel modes, where Y represents sample indices. Right-click axis: visibility. Double-click axis: settings. Select an axis element and press Delete to hide it.</p>');
/* Preserve loaded work unless the user explicitly chooses to leave. */
let allowLauncherExit=false;
function hasAnalysis(){return samples.length>0}
function confirmLauncher(e){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0||!hasAnalysis())return;e.preventDefault();const url=e.currentTarget.href;modal('<div class="leaveHeading"><span class="leaveIcon" aria-hidden="true">!</span><div><h3>Return to launcher?</h3><p>Keep your current analysis open or leave this workspace.</p></div></div><p class="leaveNote">Returning in this tab discards loaded datasets, plot settings and analysis results. Your original files are safe.</p><button id="launcherNewTab" class="leavePrimary">Open launcher in new tab ↗</button><div class="leaveActions"><button id="launcherStay">Stay here</button><button id="launcherDiscard" class="leaveDanger">Discard and return</button></div>');$('modal').classList.add('launcherConfirm');$('closeModal').hidden=true;$('launcherNewTab').focus();$('launcherNewTab').onclick=()=>{window.open(url,'_blank','noopener');$('modal').close()};$('launcherStay').onclick=()=>$('modal').close();$('launcherDiscard').onclick=()=>{allowLauncherExit=true;location.assign(url)}}
$('backLauncher').addEventListener('click',confirmLauncher);document.querySelector('header .brand').addEventListener('click',confirmLauncher);
window.addEventListener('beforeunload',e=>{if(hasAnalysis()&&!allowLauncherExit){e.preventDefault();e.returnValue=''}});

updateLegendNameControls();$('separateLegendNames').onchange=e=>{separateLegendNames=e.target.checked;updateLegendNameControls();schedule()};$('legendHelp').onclick=()=>{let h=$('legendHelpText');h.hidden=!h.hidden;$('legendHelp').setAttribute('aria-expanded',String(!h.hidden))};

(function wireGraphScroll(){
 const column=document.querySelector('.plotColumn'),inner=$('plotScroll'),outer=document.querySelector('.plotarea');
 function consume(el,delta,axis){if(!el||!delta)return delta;const key=axis==='x'?'scrollLeft':'scrollTop',before=el[key],limit=axis==='x'?el.scrollWidth-el.clientWidth:el.scrollHeight-el.clientHeight;if(limit<=0)return delta;const target=Math.max(0,Math.min(limit,before+delta));el[key]=target;return delta-(target-before)}
 column.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented)return;
  const factor=e.deltaMode===1?16:e.deltaMode===2?Math.max(1,inner.clientHeight):1;
  let dy=e.deltaY*factor,dx=e.deltaX*factor;
  if(e.shiftKey&&!dx){dx=dy;dy=0}
  const restY=consume(inner,dy,'y'),restX=consume(inner,dx,'x');
  const finalY=consume(outer,restY,'y'),finalX=consume(outer,restX,'x');
  if(Math.abs(finalY-dy)>.01||Math.abs(finalX-dx)>.01)e.preventDefault();
 },{passive:false});
})();

$('plotScroll').addEventListener('scroll',()=>{if(virtualStack)schedule()},{passive:true});

$('rescaleRangeY').onclick=()=>{const current=(view||axes),cs=curves();if(!current||!cs.length||isRows())return;const yy=cs.flatMap(c=>c.points.filter(p=>p[0]>=current[0]&&p[0]<=current[1]).map(p=>p[1])).filter(Number.isFinite);if(!yy.length)return;const l=min(yy),h=max(yy),p=(h-l||1)*.07;changeView([current[0],current[1],l-p,h+p]);};$('autoRangeY').onchange=()=>{if(ck('autoRangeY'))$('rescaleRangeY').click();};
PBProject.register('tga',{hasData:()=>samples.length>0,validate:p=>!!p&&Array.isArray(p.samples)&&p.samples.every(a=>a&&typeof a.name==='string'&&Array.isArray(a.x)||ArrayBuffer.isView(a.x)||a.raw||a.data||a.trace||a.columns||a.run||a.temp||a.temperature),capture:()=>({samples,sel,tab,view:axes?.slice()||view,style,serial,sampleSort,sampleFilter,groupFilter,groupSerial,groups,selectedIds,separateLegendNames,requestedGraphSize,customGraphSize,manualRegions,expandedSamples,reviewEdits,reviewRevision}),restore:(p,controls)=>{samples=p.samples;sel=Math.max(0,Math.min(samples.length-1,p.sel||0));tab=p.tab||'Data';style=p.style||style;serial=p.serial||0;sampleSort=p.sampleSort||'manual';sampleFilter=p.sampleFilter||'';groupFilter=p.groupFilter||'';groupSerial=p.groupSerial||0;groups=p.groups||[];selectedIds=p.selectedIds||new Set();separateLegendNames=!!p.separateLegendNames;requestedGraphSize=p.requestedGraphSize||requestedGraphSize;customGraphSize=p.customGraphSize!==false;history=[];future=[];drag=null;view=null;manualRegions=p.manualRegions||[];expandedSamples.clear();for(const a of p.expandedSamples||[])expandedSamples.add(a);reviewEdits.clear();for(const [k,v] of p.reviewEdits||[])reviewEdits.set(k,v);reviewRevision=p.reviewRevision||0;selectedLoss=null;resultKey="";resultInputKey="";analysisPending=false;controls();updateRange();controls();setLayout(false);refresh();syncSignalControls();view=p.view||null;graphSizeReadout();fitGraphRatio();schedule();}});

function tgaExportSamples(){return orderedSamples().filter(a=>a.visible&&(!tgaExportOptions.selected||selectedIds.has(a.id)))}
function tgaAnalysisRows(autoOnly=false){
 return tgaExportSamples().flatMap(a=>{
  const rr=autoOnly?review(a).steps.map((r,i)=>({...r,label:'Step '+(i+1)})):rowsFor(a);
  return rr.map(r=>[a.name,r.label,xLabel(),r.start,r.end,r.peak??null,r.loss,r.mg,r.residue,!!r.edge_limited]);
 });
}
function tgaAnalysisCsv(autoOnly){
 const head='Sample,Event,Axis,Start,End,Peak,Loss_pct_initial,Loss_mg,Residue_pct,Edge_limited';
 save(autoOnly?'TGA_steps.csv':'TGA_analysis.csv',[head,...tgaAnalysisRows(autoOnly).map(r=>r.map(v=>typeof v==='string'?quoteCSV(v):v??'').join(','))].join('\n'),'text/csv');
}
function tgaProcessedCsv(each){
 const head='Sample,Axis,X,Mass_mg,Mass_pct,DTG_negative_pct_per_axis_unit',all=[head];
 for(const a of tgaExportSamples()){
  const t=trace(a),rows=t.x.map((x,i)=>[quoteCSV(a.name),val('xmode'),x,t.mass[i],t.pct[i],Number.isFinite(t.dtg[i])?t.dtg[i]:''].join(','));
  if(each)save(a.name.replace(/[\\/:*?"<>|]/g,'_')+'_TGA.csv',[head,...rows].join('\n'),'text/csv');else all.push(...rows);
 }
 if(!each)save('TGA_DTG_processed.csv',all.join('\n'),'text/csv');
}
function tgaOriginPayload(kind){
 const vis=tgaExportSamples();if(!vis.length||vis.length>50)throw Error('Select 1–50 visible samples.');
 const mode=layoutMode();if(!['manual','auto','overlay','focus'].includes(mode))throw Error('Select a line plot layout (not waterfall).');
 const old=val('channel'),oldDual=dualRendering;let cs;
 try{$('channel').value=kind==='dtg'?'dtg':'tga';dualRendering=false;cs=curves().filter(c=>vis.includes(c.a));}finally{$('channel').value=old;dualRendering=oldDual}
 if(!cs.length)throw Error('No valid data in the current range.');
 const clean=p=>p.filter(v=>v.every(Number.isFinite)).map(v=>[v[0],v[1]]);
 const curvesOut=cs.map(c=>{
  const a=c.a,t=trace(a),y=kind==='dtg'?t.dtg:val('ymode')==='mg'?t.mass:val('ymode')==='loss'?t.pct.map(v=>100-v):t.pct;
  const full=clean(t.x.map((x,i)=>[x,y[i]]));
  const shown=clean(c.points.map(p=>[p[0],p[1]]));
  const proc=tgaExportOptions.full?full:full.filter(p=>p[0]>=num('lo')&&p[0]<=num('hi'));
  const rx=val('xmode')==='time'?a.time:val('xmode')==='program'?a.program:a.sample;
  const raw=kind==='dtg'?full:clean(Array.from(rx,(x,i)=>[x,val('ymode')==='mg'?a.mass[i]:val('ymode')==='loss'?100-100*a.mass[i]/a.initial:100*a.mass[i]/a.initial]));
  return {name:a.name,label:legendName(a),color:a.color,raw:tgaExportOptions.full?raw:raw.filter(p=>p[0]>=num('lo')&&p[0]<=num('hi')),processed:proc,display:shown};
 });
 const b=bounds(cs);if(axes){b[0]=axes[0];b[1]=axes[1];}
 if((kind==='dtg'&&old==='dtg')||(kind==='tga'&&old!=='dtg')){if(axes){b[2]=axes[2];b[3]=axes[3];}}
 const ratio=kind==='dtg'&&old==='both'&&$('dtgPlot').clientWidth?$('dtgPlot').clientWidth/Math.max(1,$('dtgPlot').clientHeight):rect&&rect.b>rect.t&&rect.r>rect.l?(rect.r-rect.l)/(rect.b-rect.t):style.width/style.height;
 const axis=(title,l,h,k)=>({title,min:l,max:h,step:style[k+'Tick'],numbers:style[k+'Numbers'],marks:style[k+'Marks'],showTitle:style[k+'Title'],line:style[k+'Line']});
 const yt=kind==='dtg'?'DTG (−%/'+(val('xmode')==='time'?'min':'°C')+')':val('ymode')==='mg'?'Mass (mg)':val('ymode')==='loss'?'Mass loss (%)':'Mass (%)';
 return {schema:'plotbench.graph.v1',module:'TGA',exportRevision:11,graphKind:kind,combinedWorkbook:true,legendPosition:tgaExportOptions.legend,layout:mode,figure:{width:style.width,height:style.height,displayRatio:ratio,aspectRatio:Math.max(.1,Math.min(10,ratio)),font:style.font,title:(kind==='dtg'?'DTG':'TGA')+(style.title?' — '+style.title:''),lineWidth:num('lw'),legend:ck('legend')&&!ck('directLabels'),grid:ck('grid'),reverse:false},axes:{x:axis(style.xlabel||xLabel(),b[0],b[1],'x'),y:axis(yt,b[2],b[3],'y')},curves:curvesOut};
}
let tgaOriginBusy=false;
function openTGAOrigin(){
 try{
  const kinds=['tga','dtg'].filter(k=>tgaExportOptions[k]);if(!kinds.length)throw Error('Select at least one graph page.');
  const graphs=kinds.map(tgaOriginPayload);const payload={schema:'plotbench.graph.v1',module:'TGA',exportRevision:11,graphs,analysisRows:tgaExportOptions.analysis?tgaAnalysisRows():[]};
  modal('<h3>Send TGA / DTG to Origin</h3><p>'+graphs.length+' editable graph page(s), in one Origin project. Save later in Origin.</p><p><a href="'+PBLocalOrigin.download+'" target="_blank" rel="noopener">Download PlotBench Connect 2.2 beta</a></p><button id="tgaOriginCheck">Check connection</button> <button id="tgaOriginRun">Send to Origin</button><p id="tgaOriginStatus" role="status"></p><button id="tgaOriginPackage">Download graph package</button>');
  const report=$('tgaOriginStatus'),btn=$('tgaOriginRun'),check=$('tgaOriginCheck');
  async function run(send){if(tgaOriginBusy){report.textContent='Export already running.';return}tgaOriginBusy=true;btn.disabled=check.disabled=true;report.textContent='Connecting…';try{if(send){const r=await PBLocalOrigin.send(payload);report.textContent=r.message;}else{await PBLocalOrigin.connect(11,'TGA');report.textContent='Connector ready.';}}catch(e){report.textContent=e.message+' — check Origin before retrying.'}finally{tgaOriginBusy=false;btn.disabled=check.disabled=false;}}
  btn.onclick=()=>run(true);check.onclick=()=>run(false);$('tgaOriginPackage').onclick=()=>save('TGA-export.json',JSON.stringify(payload),'application/json');
 }catch(e){status(e.message)}
}
$('originExport').onclick=()=>{tab='Export';refresh();openTGAOrigin()};

'use strict';
const $=id=>document.getElementById(id), num=id=>Number($(id).value), val=id=>$(id).value, ck=id=>$(id).checked, S=PBSpectra;
var drsExportOptions={original:true,km:true,tauc:true,processed:true,legend:'right',transparent:false};
let samples=[],sel=0,tab='Data',mode='inspect',view=null,history=[],future=[],frame=null,drag=null,refs=[],results=[],phaseOwner=null,style={font:20,xTick:0,yTick:0,xNumbers:true,yNumbers:true,xMarks:true,yMarks:true,xTitle:true,yTitle:true,xLine:true,yLine:true,title:'',xlabel:'',ylabel:'',width:10,height:7,dpi:150},serial=0;
let sampleSort='manual',sampleFilter='',groupFilter='',groupSerial=0,groups=[],listScroll=0,selectedIds=new Set();
const colors=['#2166ac','#d95f02','#238b45','#984ea3','#a6761d','#178a91','#e7298a','#555555'];
const status=t=>$('status').textContent=t, esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), max=a=>a.reduce((m,x)=>Math.max(m,x),-Infinity),min=a=>a.reduce((m,x)=>Math.min(m,x),Infinity);
const active=()=>samples[sel], schedule=()=>{if(frame===null)frame=requestAnimationFrame(()=>{frame=null;draw()})};


let selectedBandX=null,fitDrag=null,fitTimer=null;
function model(a){return Number(a.model||val('globalModel'))}
function taucPairs(a){let k=[a.kind,a.unit,model(a),num('smooth')].join(':');if(a.taucCache?.key!==k)a.taucCache={key:k,pairs:PBDRS.tauc(a,model(a),S,num('smooth'))};return a.taucCache.pairs}
function fitRange(a){if(!a.range){let p=taucPairs(a),l=p[0][0],h=p.at(-1)[0];a.range=[Math.max(l,Math.min(2,h-.1)),Math.min(h,Math.max(3,l+.1))]}return a.range}
function runFit(a,automatic=false){try{let p=taucPairs(a),f=automatic?PBDRS.auto(p,num('autoPoints'),num('autoR2')):PBDRS.fit(p,...fitRange(a));a.fit={...f,method:automatic?'Automatic':'Manual',model:model(a)};a.range=[f.lo,f.hi];a.fitError=''}catch(e){a.fit=null;a.fitError=e.message}}
function syncFit(){let a=active();$('fitSample').textContent=a?a.name:'No sample selected';$('sampleModel').value=a?.model||'';if(a){let r=fitRange(a),p=taucPairs(a);for(let id of ['fitLowSlide','fitHighSlide']){$(id).min=p[0][0];$(id).max=p.at(-1)[0]}$('fitLow').value=$('fitLowSlide').value=r[0];$('fitHigh').value=$('fitHighSlide').value=r[1];for(let id of ['fitLowSlide','fitHighSlide'])$(id).parentNode.querySelector('output').value=Number($(id).value).toFixed(3)}$('fitStatus').textContent=a?.fitError||(a?.fit?'Eg = '+a.fit.eg.toFixed(3)+' eV · R² '+a.fit.r2.toFixed(4):'Choose a rising edge or auto-fit.')}
function updateFitTable(){let key=JSON.stringify(samples.map(a=>[a.id,a.name,a.color,a.visible,a.fit,a.fitError,a===active()]));if(key===updateFitTable.key)return;updateFitTable.key=key;let box=$('gapRows');box.replaceChildren();for(let a of samples){let tr=document.createElement('tr');tr.style.borderLeft='4px solid '+a.color;tr.classList.toggle('lossSelected',a===active());let b=document.createElement('button');b.textContent=a.name;b.title=a.name;b.onclick=()=>{selectPattern(a,'legend');showDetails()};let td=document.createElement('td');td.append(b);tr.append(td);td=document.createElement('td');td.textContent=a.fit?a.fit.eg.toFixed(3):'—';td.title=a.fitError||'';tr.append(td);box.append(tr)}}
function showDetails(){let a=active();if(!a)return;let f=a.fit;modal('<h3>'+esc(a.name)+'</h3><p>Source: '+esc(a.kind)+' · '+esc(a.unit)+'</p><p>'+ (f?'Eg '+f.eg.toFixed(4)+' eV · R² '+f.r2.toFixed(5)+' · '+f.method+'<br>Fit '+f.lo.toFixed(4)+'–'+f.hi.toFixed(4)+' eV · '+f.points+' points · exponent '+f.model+(f.spread!=null?'<br>Near-optimal window spread '+f.spread.toFixed(4)+' eV (not a confidence interval)':''):esc(a.fitError||'No fit yet'))+'</p><p>Tauc estimates depend on transition model and fit interval. Absorbance is a proxy for absorption coefficient; diffuse reflectance assumes Kubelka–Munk conditions.</p>')}
function signalTarget(a){return val('representation')}
function processedPairs(a){let key=[a.kind,a.unit,val('representation'),val('xmode'),num('lo'),num('hi'),num('smooth'),ck('baseline'),num('lam'),num('asym'),val('norm'),val('derivative'),num('normAt')].join(':');if(a.cache?.key===key)return a.cache.pairs;let y=PBDRS.optical(a,val('representation'));let w=num('smooth');if(w>=5&&w<y.length)y=S.savgol(y,w,3);if(ck('baseline')){let b=S.asls(y,10**num('lam'),num('asym'),8,true);y=y.map((v,i)=>v-b[i])}if(val('derivative')!=='none'){const grad=v=>v.map((q,i)=>(v[Math.min(v.length-1,i+1)]-v[Math.max(0,i-1)])/(a.x[Math.min(v.length-1,i+1)]-a.x[Math.max(0,i-1)]));y=grad(y);if(val('derivative')==='second')y=grad(y)}let p=a.x.map((x,i)=>[val('xmode')==='energy'?PBDRS.HC/x:val('xmode')==='wn'?1e7/x:x,y[i]]).sort((a,b)=>a[0]-b[0]);let inside=p.filter(v=>v[0]>=num('lo')&&v[0]<=num('hi')),n=val('norm'),v=(n.endsWith('view')&&inside.length?inside:p).map(v=>v[1]);if(n.startsWith('max')){let d=Math.max(Math.abs(min(v)),Math.abs(max(v)))||1;p=p.map(([x,y])=>[x,y/d])}else if(n.startsWith('min')){let l=min(v),d=max(v)-l||1;p=p.map(([x,y])=>[x,(y-l)/d])}else if(n==='at'){let x=num('normAt'),i=a.x.reduce((j,v,i)=>Math.abs(v-x)<Math.abs(a.x[j]-x)?i:j,0),d=y[i];if(Math.abs(d)>1e-12)p=p.map(([x,y])=>[x,y/d])}p=p.filter(v=>v.every(Number.isFinite)&&v[0]>=num('lo')&&v[0]<=num('hi'));a.cache={key,pairs:p};return p}
function yLabel(){let r=val('representation');return isRows()?'Sample index':(val('derivative')!=='none'?'Derivative of ':'')+({raw:'Measured A / R,T (%) — mixed units',percent:'R / T equivalent (%)',fraction:'R / T equivalent (fraction)',abs:'Absorbance / −log₁₀(R,T)',km:'F(R) / absorption proxy',proxy:'1 − R/T equivalent'})[r]+(val('norm')!=='None'?' (normalized)':'')}
function xLabel(){return ({nm:'Wavelength (nm)',energy:'Photon energy (eV)',wn:'Wavenumber (cm⁻¹)'})[val('xmode')]}
function reverseX(){return ck('invertX')}
function peakEntries(c){let y=c.points.map(p=>p[3]),rows=[];for(let sign of ck('negative')?[1,-1]:[1]){let r=S.findPeaks(y.map(v=>v*sign),(max(y)-min(y)||1)*num('prom')/100);r.idx.forEach((i,j)=>rows.push({i,sign,prom:r.prominences[j]}))}return rows.sort((a,b)=>b.prom-a.prom)}
const layoutMode=()=>val('displayMode'), isRows=()=>['panels','heatmap'].includes(layoutMode()), isFocus=()=>layoutMode()==='focus';
function setLayout(reset=true){
 $('autoSpacing').disabled=!ck('scrollPlot')||!['manual','auto'].includes(layoutMode());
 if(reset){view=null;history=[];future=[]}
 $('rowOptions').hidden=!['manual','auto','panels','heatmap','waterfall'].includes(layoutMode());
 $('layoutHint').textContent=layoutMode()==='heatmap'?'Colour = relative intensity within each row (min–max). Horizontal zoom only.':layoutMode()==='panels'?'Each sample uses its own relative display range. Horizontal zoom shared.':layoutMode()==='auto'?'Guaranteed separation of complete curve envelopes; spacing controls the gap.':'Peak height is a display-only scale.';if(autoScrollSpacing())$('layoutHint').textContent='Auto spacing: Max = 1 before Y transform; offset controls extra gap. Display only.';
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
function autoScrollSpacing(){return ck('scrollPlot')&&ck('autoSpacing')&&['manual','auto'].includes(layoutMode())}
function stackedOrder(){return ['manual','auto','panels','heatmap','waterfall'].includes(layoutMode())}

function curves(){let out=[];if(!(num('hi')>num('lo')))return out;for(let a of samples.filter(a=>a.visible)){try{let points=processedPairs(a).map(p=>[p[0],p[1],p[0],p[1]]);if(points.length<5)continue;out.push({a,points})}catch(e){status(a.name+': '+e.message)}}
 if(stackedOrder())out.reverse();if(autoScrollSpacing())for(let c of out){let d=c.points.reduce((m,p)=>Math.max(m,Math.abs(p[1])),0)||1;c.points.forEach(p=>p[1]/=d)}
 if(layoutMode()==='manual'&&!autoScrollSpacing()){let span=out.reduce((m,c)=>{let r=PBXRDLayout.range(c.points);return Math.max(m,r[1]-r[0])},0)||1;return out.map((c,i)=>({...c,base:i*num('offset')*span,points:c.points.map(p=>[p[0],p[1]*num('peakHeight')/100+i*num('offset')*span,p[2],p[3]])}))}
 return PBXRDLayout.layout(out,autoScrollSpacing()?'auto':layoutMode(),num('peakHeight')/100,num('offset'))}
const canvas=$('plot'),ctx=canvas.getContext('2d');let rect=null,axes=null,plotCurves=[];
function bounds(cs){if(!cs.length)return [200,800,0,1];let xs=cs.flatMap(c=>c.points.map(p=>p[0])),ys=cs.flatMap(c=>c.points.map(p=>p[1])),x0=min(xs),x1=max(xs),y0=min(ys),y1=max(ys),dy=(y1-y0||1)*.07;return [x0,x1>x0?x1:x0+1,isRows()?0:y0-dy,isRows()?cs.length:y1+dy]}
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
function drsMargins(g,w,h,b,optical){g.font=style.font+'px Arial';let ys=optical&&isRows()?['50']:ticks(b[2],b[3],Math.max(2,Math.floor((h-100)/(style.font*2.2)))).map(fmt),xs=[fmt(b[0]),fmt(b[1]),...ticks(b[0],b[1],5).map(fmt)];if(optical&&!isRows())ys.push(...axisTicks(b[2],b[3],h-100,'y').map(fmt));let yw=Math.max(0,...ys.map(s=>g.measureText(s).width)),xw=Math.max(0,...xs.map(s=>g.measureText(s).width));let left=Math.max(style.font*2.1+yw+12,xw/2+8),right=Math.max(16,xw/2+8);return {l:Math.min(w*.49,left),t:Math.max(25,style.font*1.6),r:w-Math.min(w*.22,right),b:h-Math.max(58,style.font*3.1)}}
function plotMargins(g,w,h,b){return drsMargins(g,w,h,b,true)}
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
function render(target,g,w,h,cs,b){let r=plotMargins(g,w,h,b);if(ck('legend')&&!ck('directLabels')&&target!==canvas&&cs.length){let layout=legendLayout(g,w,h,cs);r.r-=layout.width;r.b-=layout.bottom;}let [x0,x1,y0,y1]=b;let X=x=>r.l+(reverseX()?(x1-x)/(x1-x0):(x-x0)/(x1-x0))*(r.r-r.l),Y=y=>r.b-(y-y0)/(y1-y0)*(r.b-r.t);if(target===canvas||!drsExportOptions?.transparent){g.fillStyle='white';g.fillRect(0,0,w,h);}g.font=style.font+'px Arial';g.fillStyle='#222';g.strokeStyle='#222';g.lineWidth=1;g.beginPath();g.moveTo(r.l,r.t);g.lineTo(r.r,r.t);g.lineTo(r.r,r.b);if(style.xLine){g.moveTo(r.l,r.b);g.lineTo(r.r,r.b)}if(style.yLine){g.moveTo(r.l,r.t);g.lineTo(r.l,r.b)}g.stroke();g.textAlign='center';g.fillText(style.title,w/2,style.font+4);for(let x of axisTicks(x0,x1,r.r-r.l,'x')){let px=X(x);if(ck('grid')){g.strokeStyle='#ddd';g.beginPath();g.moveTo(px,r.b);g.lineTo(px,r.t);g.stroke()}if(style.xMarks){g.strokeStyle='#333';g.beginPath();g.moveTo(px,r.b);g.lineTo(px,r.b+5);g.stroke()}if(style.xNumbers)g.fillText(fmt(x),px,r.b+style.font+7)}g.textAlign='right';if(isRows()){if(style.yNumbers||style.yMarks)rowTicks(g,r,cs,X,Y);}else for(let y of axisTicks(y0,y1,r.b-r.t,'y')){let py=Y(y);if(ck('grid')){g.strokeStyle='#ddd';g.beginPath();g.moveTo(r.l,py);g.lineTo(r.r,py);g.stroke()}if(style.yMarks){g.strokeStyle='#333';g.beginPath();g.moveTo(r.l-5,py);g.lineTo(r.l,py);g.stroke()}if(style.yNumbers)g.fillText(fmt(y),r.l-8,py+style.font*.33)}g.textAlign='center';if(style.xTitle)g.fillText(style.xlabel||xLabel(),(r.l+r.r)/2,h-12,r.r-r.l);g.save();g.translate(style.font+3,(r.t+r.b)/2);g.rotate(-Math.PI/2);if(style.yTitle)g.fillText(style.ylabel||yLabel(),0,0,r.b-r.t);g.restore();g.save();g.beginPath();g.rect(r.l,r.t,r.r-r.l,r.b-r.t);g.clip();if(layoutMode()==='heatmap')renderHeat(g,r,cs,X,Y);else for(let c of cs){g.globalAlpha=1;g.strokeStyle=c.a.color;g.lineWidth=num('lw')*(isFocus()&&visibleFocus(c)?1.5:1);if(layoutMode()==='panels'){g.save();g.strokeStyle='#ddd';g.beginPath();g.moveTo(r.l,Y(c.displayIndex));g.lineTo(r.r,Y(c.displayIndex));g.stroke();g.restore()}g.beginPath();c.points.forEach((p,i)=>i?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])));if(layoutMode()==='waterfall'){g.lineTo(X(c.points.at(-1)[0]),Y(c.base));g.lineTo(X(c.points[0][0]),Y(c.base));g.closePath();g.fillStyle='rgba(255,255,255,.9)';g.fill()}g.stroke();
if(ck('zeroLines')&&!isRows()){g.save();g.setLineDash([3,4]);g.strokeStyle=c.a.color;g.lineWidth=.6;g.beginPath();g.moveTo(r.l,Y(c.base||0));g.lineTo(r.r,Y(c.base||0));g.stroke();g.restore()}
if(ck('peakLabels')&&!isRows()){g.save();g.font=num('labelSize')+'px Arial';let used=[];for(let hit of peakEntries(c)){let p=c.points[hit.i],x=X(p[0]),y=Y(p[1]);if(used.length>=num('maxLabels')||x<r.l||x>r.r||y<r.t||y>r.b||used.some(v=>Math.abs(v-x)<num('labelSize')*1.7))continue;used.push(x);let b=null;g.fillStyle=c.a.color;g.save();g.translate(x,y+(hit.sign>0?-4:4));g.rotate(-Math.PI/2);g.textAlign=hit.sign>0?'left':'right';g.fillText(fmt(p[0])+(b?' '+b.short:''),0,0);g.restore()}g.restore()}
if(ck('directLabels')&&!isRows()){let p=c.points[reverseX()?0:c.points.length-1];g.save();g.fillStyle=c.a.color;g.font=num('legendSize')+'px Arial';g.textAlign='right';g.fillText(legendName(c.a),X(p[0])-4,Y(p[1])-5);g.restore()}
}g.globalAlpha=1;if(target===canvas)highlightCurve(g,r,cs,X,Y);drawRowNames(g,r,cs,Y);if(target===canvas&&selectedBandX!==null){g.save();g.setLineDash([5,4]);g.strokeStyle='#555';g.lineWidth=.8;g.beginPath();g.moveTo(X(selectedBandX),r.t);g.lineTo(X(selectedBandX),r.b);g.stroke();g.restore()}g.restore();if(ck('legend')&&!ck('directLabels')&&target!==canvas) exportLegend(g,r,cs,w,h);if(!cs.length){g.fillStyle='#777';g.textAlign='center';g.fillText('No spectra loaded — click Add files',w/2,h/2)}return {r,X,Y}}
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

let taucGeometry=null,taucView=null,taucHome=null,taucHistory=[],taucFuture=[],taucMode='fit',taucDrag=null,taucWheelStamp=0;
function taucChange(v,record=true){if(!v.every(Number.isFinite)||v[1]-v[0]<1e-7||v[3]-v[2]<1e-10)return;if(record){taucHistory.push(taucView?.slice()||null);if(taucHistory.length>100)taucHistory.shift();taucFuture=[]}taucView=v;schedule()}
function taucYScroll(v){let span=v[3]-v[2],lo=taucHome[2],hi=taucHome[3];if(span>=hi-lo)return v;let y=Math.max(lo,Math.min(hi-span,v[2]));return [v[0],v[1],y,y+span]}
function syncTaucScroll(){let s=$('taucYScroll'),v=taucView||taucHome;if(!v||!taucHome)return;let span=v[3]-v[2],travel=taucHome[3]-taucHome[2]-span;s.hidden=travel<=1e-9;if(!s.hidden)s.value=1000*Math.max(0,Math.min(1,(taucHome[3]-v[3])/travel));$('taucBack').disabled=!taucHistory.length;$('taucForward').disabled=!taucFuture.length}
function drawTauc(){let c=$('taucPlot');if(!ck('showTauc')||!c.clientWidth)return;let w=c.clientWidth,h=Math.max(180,Math.round($('plotScroll').clientHeight||360)),d=Math.min(3,Math.max(2,devicePixelRatio||1));c.style.height=h+'px';if(c.width!==Math.round(w*d))c.width=Math.round(w*d);if(c.height!==Math.round(h*d))c.height=Math.round(h*d);let g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);g.fillStyle='white';g.fillRect(0,0,w,h);let cs=samples.filter(a=>a.visible).map(a=>({a,p:taucPairs(a)}));if(!cs.length){taucGeometry=null;return}let fullLo=min(cs.map(c=>c.p[0][0])),fullHi=max(cs.map(c=>c.p.at(-1)[0])),fullTop=max(cs.map(c=>max(c.p.map(p=>p[1]))))||1;taucHome=[fullLo,fullHi,Math.min(0,min(cs.map(c=>min(c.p.map(p=>p[1]))))),Math.max(1e-9,fullTop)];let [lo,hi,bottom,top]=taucView||taucHome,r=drsMargins(g,w,h,[lo,hi,bottom,top],false);let X=x=>r.l+(x-lo)/(hi-lo)*(r.r-r.l),Y=y=>r.b-(y-bottom)/(top-bottom)*(r.b-r.t);taucGeometry={r,lo,hi,bottom,top,X,Y};syncTaucScroll();g.font=style.font+'px Arial';g.fillStyle='#222';g.strokeStyle='#444';g.strokeRect(r.l,r.t,r.r-r.l,r.b-r.t);g.textAlign='center';for(let x of ticks(lo,hi,Math.max(2,Math.floor((r.r-r.l)/(style.font*3.4))))){let z=X(x);g.fillText(fmt(x),z,r.b+style.font+7)}for(let y of ticks(bottom,top,Math.max(2,Math.floor((r.b-r.t)/(style.font*2.2))))){g.textAlign='right';g.fillText(fmt(y),r.l-8,Y(y)+style.font*.33)}g.textAlign='center';g.fillText('Photon energy (eV)',(r.l+r.r)/2,h-12,r.r-r.l);g.save();g.translate(style.font+3,(r.t+r.b)/2);g.rotate(-Math.PI/2);g.fillText('Tauc ordinate (a.u.)',0,0,r.b-r.t);g.restore();g.save();g.beginPath();g.rect(r.l,r.t,r.r-r.l,r.b-r.t);g.clip();for(let {a,p} of cs){g.strokeStyle=a.color;g.lineWidth=a===active()&&ck('highlightPattern')?3:1.5;g.beginPath();p.forEach(([x,y],i)=>i?g.lineTo(X(x),Y(y)):g.moveTo(X(x),Y(y)));g.stroke();let f=a.fit;if(f&&ck('showFit')&&(!ck('fitOnly')||a===active())){g.setLineDash([6,3]);g.lineWidth=2;g.beginPath();g.moveTo(X(f.eg),Y(0));g.lineTo(X(f.hi),Y(f.m*f.hi+f.b));g.stroke();g.setLineDash([])}}let a=active();if(a){g.strokeStyle='#557EBD';g.setLineDash([4,4]);for(let x of fitRange(a)){g.beginPath();g.moveTo(X(x),r.t);g.lineTo(X(x),r.b);g.stroke()}g.setLineDash([])}g.restore();if(taucDrag?.type==='zoom'){g.strokeStyle='#557EBD';g.setLineDash([4,3]);g.strokeRect(taucDrag.x,taucDrag.y,taucDrag.cx-taucDrag.x,taucDrag.cy-taucDrag.y);g.setLineDash([])}}

const tc=$('taucPlot');
function taucXY(e){let r=tc.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
function taucInside(x,y,q){return x>=q.r.l&&x<=q.r.r&&y>=q.r.t&&y<=q.r.b}
function taucData(x,y,q){return [q.lo+(x-q.r.l)/(q.r.r-q.r.l)*(q.hi-q.lo),q.top-(y-q.r.t)/(q.r.b-q.r.t)*(q.top-q.bottom)]}
tc.addEventListener('contextmenu',e=>e.preventDefault());tc.addEventListener('auxclick',e=>e.preventDefault());
tc.addEventListener('wheel',e=>{let q=taucGeometry;if(!q)return;let [x,y]=taucXY(e);if(!taucInside(x,y,q))return;let delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?tc.clientHeight:1),v=taucView||taucHome;if(e.ctrlKey||e.altKey){e.preventDefault();let [a,b]=taucData(x,y,q),f=Math.exp(Math.max(-1,Math.min(1,delta*.0018))),next=[e.altKey?v[0]:a+(v[0]-a)*f,e.altKey?v[1]:a+(v[1]-a)*f,b+(v[2]-b)*f,b+(v[3]-b)*f],now=Date.now();taucChange(next,now-taucWheelStamp>350);taucWheelStamp=now}else if(v[3]-v[2]<taucHome[3]-taucHome[2]){let shift=-delta*(v[3]-v[2])/Math.max(100,q.r.b-q.r.t),next=taucYScroll([v[0],v[1],v[2]+shift,v[3]+shift]);if(Math.abs(next[2]-v[2])>1e-10){e.preventDefault();taucChange(next,false)}}},{passive:false});
tc.addEventListener('pointerdown',e=>{let a=active(),q=taucGeometry;if(!q)return;let [x,y]=taucXY(e);if(!taucInside(x,y,q))return;let type=e.button===1||e.button===2||taucMode==='pan'?'pan':taucMode==='zoom'?'zoom':'fit';if(type==='fit'){if(!a||e.button!==0)return;let r=fitRange(a),i=Math.abs(x-q.X(r[0]))<Math.abs(x-q.X(r[1]))?0:1;if(Math.abs(x-q.X(r[i]))>16)return;fitDrag={a,i}}else taucDrag={type,x,y,cx:x,cy:y,q,previous:taucView?.slice()||null};e.preventDefault();tc.setPointerCapture(e.pointerId)});
tc.addEventListener('pointermove',e=>{let q=taucGeometry;if(!q)return;let [x,y]=taucXY(e);if(fitDrag){let {a,i}=fitDrag,v=taucData(x,y,q)[0],r=fitRange(a).slice(),p=taucPairs(a);r[i]=Math.max(p[0][0],Math.min(p.at(-1)[0],v));if(r[1]>r[0])setRange(a,...r);return}if(!taucDrag)return;let d=taucDrag;d.cx=x;d.cy=y;if(d.type==='pan'){let a=taucData(d.x,d.y,d.q),b=taucData(x,y,d.q);taucChange([d.q.lo+a[0]-b[0],d.q.hi+a[0]-b[0],d.q.bottom+a[1]-b[1],d.q.top+a[1]-b[1]],false)}else schedule()});
function finishTauc(e,cancel=false){fitDrag=null;let d=taucDrag;taucDrag=null;if(!d)return;if(cancel){taucView=d.previous;schedule();return}if(d.type==='zoom'&&Math.abs(d.cx-d.x)>5&&Math.abs(d.cy-d.y)>5){let a=taucData(d.x,d.y,d.q),b=taucData(d.cx,d.cy,d.q);taucChange([Math.min(a[0],b[0]),Math.max(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[1],b[1])])}else if(d.type==='pan'&&(Math.abs(d.cx-d.x)>1||Math.abs(d.cy-d.y)>1)){taucHistory.push(d.previous);taucFuture=[]}schedule()}
tc.addEventListener('pointerup',e=>finishTauc(e));tc.addEventListener('pointercancel',e=>finishTauc(e,true));tc.addEventListener('lostpointercapture',e=>finishTauc(e,true));
$('taucHome').onclick=()=>{taucHistory.push(taucView?.slice()||null);taucFuture=[];taucView=null;taucWheelStamp=0;schedule()};$('taucBack').onclick=()=>{if(taucHistory.length){taucFuture.push(taucView?.slice()||null);taucView=taucHistory.pop();schedule()}};$('taucForward').onclick=()=>{if(taucFuture.length){taucHistory.push(taucView?.slice()||null);taucView=taucFuture.pop();schedule()}};
for(let [id,m] of [['taucFit','fit'],['taucPan','pan'],['taucZoom','zoom']])$(id).onclick=()=>{taucMode=m;for(let [k,v] of [['taucFit','fit'],['taucPan','pan'],['taucZoom','zoom']])$(k).setAttribute('aria-pressed',String(m===v));tc.style.cursor=m==='fit'?'ew-resize':m==='pan'?'grab':'crosshair'};
$('taucYScroll').oninput=()=>{let v=taucView||taucHome,span=v[3]-v[2],hi=taucHome[3]-num('taucYScroll')/1000*(taucHome[3]-taucHome[2]-span);taucChange([v[0],v[1],hi-span,hi],false)};
function draw(){const inspectorHeight=Math.max(240,Math.round(document.querySelector('.graph').getBoundingClientRect().height));document.querySelector('.drsTop').style.setProperty('--drs-inspector-height',inspectorHeight+'px');updateFitTable();plotCurves=curves();updateLegend(plotCurves);let scroll=$('plotScroll'),home=bounds(plotCurves),useVirtual=scrollableStack(home),w=scroll.clientWidth,h=useVirtual?scroll.clientHeight:plotHeight(plotCurves,scroll.clientHeight);if(w<100||h<100)return;let d=Math.min(3,Math.max(2,devicePixelRatio||1),Math.sqrt(24000000/(w*h)));canvas.style.height=h+'px';if(canvas.width!==Math.round(w*d))canvas.width=Math.round(w*d);if(canvas.height!==Math.round(h*d))canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);if(useVirtual){axes=stackViewport(home,scroll,w,h)}else{virtualStack=null;virtualViewKey=null;virtualAnchor=null;scroll.classList.remove('intensityScrollable');$('stackScrollSpace').hidden=true;canvas.classList.remove('virtualStackCanvas');axes=view?(isRows()?[view[0],view[1],home[2],home[3]]:view):home}rect=render(canvas,ctx,w,h,plotCurves,axes).r;drawTauc();fixedAxis(axes,rect);drawAxisSelection(ctx,rect);revealSelectedPlot(plotCurves,axes,rect);if(drag&&drag.action==='zoom'){ctx.strokeStyle='#557ebd';ctx.setLineDash([5,4]);ctx.strokeRect(drag.x,drag.y,drag.cx-drag.x,drag.cy-drag.y);ctx.setLineDash([])}}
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
 if(d.action==='zoom'&&Math.abs(x-d.x)>5&&(isRows()||Math.abs(y-d.y)>5)){
  let a=data(x,y,d.b),b=data(d.x,d.y,d.b);
  changeView([Math.min(a[0],b[0]),Math.max(a[0],b[0]),isRows()?d.b[2]:Math.min(a[1],b[1]),isRows()?d.b[3]:Math.max(a[1],b[1])]);
 }else if(d.action==='pan'){
  if(Math.abs(x-d.x)>1||Math.abs(e.clientY-d.clientY)>1){history.push(d.previous);future=[]}
  else view=d.previous;
 }else if(d.action==='inspect'&&plotCurves.length){
  let [a,yy]=data(x,y),best=null,dist=Infinity;
  for(let c of plotCurves.filter(c=>!isRows()||c.displayIndex===Math.floor(yy)))for(let p of c.points){let q=Math.abs(p[0]-a);if(q<dist){dist=q;best={c,p}}}
  if(best){selectedBandX=best.p[0];status(best.c.a.name+' · '+fmt(best.p[0])+' · '+fmt(best.p[3]))}
 }schedule()
}
canvas.addEventListener('pointerup',e=>endPlotDrag(e));
canvas.addEventListener('pointercancel',e=>endPlotDrag(e,true));
canvas.addEventListener('lostpointercapture',e=>endPlotDrag(e,true));
$('home').onclick=()=>{wheelStamp=0;history.push(view);view=null;future=[];schedule()};$('back').onclick=()=>{wheelStamp=0;if(history.length){future.push(view);view=history.pop();schedule()}};$('forward').onclick=()=>{wheelStamp=0;if(future.length){history.push(view);view=future.pop();schedule()}};for(let m of ['pan','zoom','inspect'])$(m).onclick=()=>{mode=m;for(let k of ['pan','zoom','inspect'])$(k).classList.toggle('active',k===m)};$('inspect').click();

function measurementStamp(text){
 for(const line of text.split(/\r?\n/).slice(0,250)){
  if(!/^\s*(?:scan\s*(?:start|date|time)|measurement\s*(?:start|date|time)|start\s*(?:date|time)|date\s*(?:of measurement|measured)|acquisition\s*(?:date|time))\s*[:=,;\t]/i.test(line))continue;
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
 }else if(tab==='Analysis')refresh();syncFit();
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
 let key=JSON.stringify([separateLegendNames,cs.map(c=>[c.a.id,c.a.name,legendName(c.a),c.a.color,c.a.kind,c.a.unit,c.a.kindVerified])]);
 if(key===legendKey){for(const row of box.querySelectorAll('.legendItem')){let chosen=Number(row.dataset.legendId)===active()?.id;row.classList.toggle('selected',chosen);row.querySelector('.legendNameButton')?.setAttribute('aria-pressed',String(chosen))}const selected=box.querySelector('[data-legend-id="'+active()?.id+'"]');if(selected&&revealHighlight){let r=selected.getBoundingClientRect(),p=box.getBoundingClientRect();if(r.top<p.top||r.bottom>p.bottom)box.scrollTop+=r.top-p.top-box.clientHeight/2+r.height/2}return}legendKey=key;box.replaceChildren();
 for(const c of cs){let row=document.createElement('div');row.className='legendItem'+(c.a===active()?' selected':'');row.dataset.legendId=c.a.id;let line=colorSwatch(c.a);let name=document.createElement('button');name.type='button';name.className='legendNameButton';name.setAttribute('aria-pressed',String(c.a===active()));name.title=c.a.name+' | Double-click to edit legend label';name.textContent=legendName(c.a);name.dataset.sampleName=c.a.name;row.append(line,name,sourceIndicator(c.a));name.onclick=()=>{if(c.a!==active()){selectPattern(c.a,'legend')}else{revealHighlight=true;schedule()}};name.ondblclick=e=>{e.preventDefault();e.stopPropagation();editLegendLabel(c.a,name)};box.append(row)}
 const chosen=box.querySelector('[data-legend-id="'+active()?.id+'"]');if(chosen&&revealHighlight){const r=chosen.getBoundingClientRect(),p=box.getBoundingClientRect();if(r.top<p.top||r.bottom>p.bottom)box.scrollTop+=r.top-p.top-box.clientHeight/2+r.height/2}
}
function legendLayout(g,w,h,cs){let row=Math.max(15,style.font+5),height=Math.max(1,h-110),rows=Math.max(1,Math.floor(height/row)),cols=Math.ceil(cs.length/rows);let maxWidth=Math.max(...cs.map(c=>{g.font=style.font+'px Arial';return g.measureText(legendName(c.a)).width}))+30;let width=Math.min(w*.42,Math.max(100,cols*Math.min(maxWidth,w*.42/cols)));return {width,bottom:0,rows,cols,row}}
function exportLegend(g,r,cs,w,h){
 if(stackedOrder())cs=cs.slice().reverse();
 let l=legendLayout(g,w,h,cs),colW=l.width/l.cols;g.save();g.textAlign='left';g.font=style.font+'px Arial';
 cs.forEach((c,i)=>{let col=Math.floor(i/l.rows),row=i%l.rows,x=r.r+9+col*colW,y=r.t+12+row*l.row;g.fillStyle=c.a.color;g.fillRect(x,y-4,12,3);g.fillStyle='#222';let text=legendName(c.a),limit=Math.max(5,colW-20);if(g.measureText(text).width>limit){while(text.length&&g.measureText(text+'…').width>limit)text=text.slice(0,-1);text+='…'}g.fillText(text,x+17,y)});g.restore()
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

function sourceIndicator(a){let e=document.createElement('button');e.type='button';e.className='sourceType';e.dataset.kind=a.kind;e.dataset.verified=String(!!a.kindVerified);e.textContent=a.kindVerified?({absorbance:'A',transmittance:'T',reflectance:'R',kubelka_munk:'F'})[a.kind]:'A?';e.title='Source signal: '+a.kind+(a.kind==='absorbance'?'':' · '+a.unit)+' · '+(a.kindVerified?'Header or user confirmed':'Assumed; no recognized signal metadata')+' · Left-click for details; right-click to change type';e.setAttribute('aria-label',e.title);e.onclick=ev=>{ev.stopPropagation();closeSourceMenu();editSource(a)};e.oncontextmenu=ev=>{ev.preventDefault();ev.stopPropagation();openSourceMenu(a,e,ev.clientX,ev.clientY)};e.onkeydown=ev=>{if(ev.key==='ContextMenu'||(ev.shiftKey&&ev.key==='F10')){ev.preventDefault();ev.stopPropagation();let r=e.getBoundingClientRect();openSourceMenu(a,e,r.left,r.bottom)}};return e}
let sourceMenu=null,sourceMenuAnchor=null;
function closeSourceMenu(restore=false){if(sourceMenu){sourceMenu.remove();sourceMenu=null}if(restore&&sourceMenuAnchor?.isConnected)sourceMenuAnchor.focus({preventScroll:true});sourceMenuAnchor=null}
function applySource(a,kind,unit){a.kind=kind;a.unit=unit;a.kindVerified=true;a.kindOrigin='user';a.fit=null;delete a.taucCache;delete a.cache;delete a.peakCache;view=null;history=[];future=[];legendKey='';refresh();schedule();status('Source confirmed: '+a.name+' · '+a.kind+(a.kind==='absorbance'?'':' · '+a.unit))}
function openSourceMenu(a,anchor,x,y){
 closeSourceMenu();sourceMenuAnchor=anchor;
 const m=document.createElement('div');m.className='sourceContextMenu';m.setAttribute('role','menu');m.setAttribute('aria-label','Original measurement type for '+a.name);
 const heading=document.createElement('div');heading.className='sourceMenuHeading';heading.textContent='Original measurement';m.append(heading);
 for(const [kind,label] of [['absorbance','A — Absorbance'],['transmittance','T — Transmittance'],['reflectance','R — Reflectance'],['kubelka_munk','F — Kubelka–Munk']]){
  const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(a.kind===kind));b.textContent=(a.kind===kind?'✓  ':'     ')+label;b.onclick=ev=>{ev.stopPropagation();closeSourceMenu();applySource(a,kind,kind==='absorbance'?'auto':kind===a.kind?a.unit:'auto')};m.append(b);
 }
 const details=document.createElement('button');details.type='button';details.className='sourceMenuDetails';details.setAttribute('role','menuitem');details.textContent='Signal type and units…';details.onclick=ev=>{ev.stopPropagation();closeSourceMenu();editSource(a)};m.append(details);
 sourceMenu=m;document.body.append(m);m.style.left=Math.max(6,Math.min(x,innerWidth-m.offsetWidth-6))+'px';m.style.top=Math.max(6,Math.min(y,innerHeight-m.offsetHeight-6))+'px';
 const buttons=[...m.querySelectorAll('button')];m.addEventListener('keydown',e=>{let i=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();e.stopPropagation();let j=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[j].focus()}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeSourceMenu(true)}else if(e.key==='Tab')closeSourceMenu()});(buttons.find(b=>b.getAttribute('aria-checked')==='true')||buttons[0]).focus({preventScroll:true})
}
document.addEventListener('pointerdown',e=>{if(sourceMenu&&!sourceMenu.contains(e.target))closeSourceMenu()},true);
document.addEventListener('contextmenu',e=>{if(sourceMenu&&!sourceMenu.contains(e.target)&&!e.target.closest?.('.sourceType'))closeSourceMenu()},true);
document.addEventListener('scroll',()=>closeSourceMenu(),true);window.addEventListener('resize',()=>closeSourceMenu());window.addEventListener('blur',()=>closeSourceMenu());
function editSource(a){const lo=min(a.y),hi=max(a.y);modal('<h3>Source signal type</h3><p><strong>'+esc(a.name)+'</strong></p><p>Original numeric range: '+fmt(lo)+' to '+fmt(hi)+'</p><p>'+ (a.kindVerified?'Type identified from header or confirmed by user.':'No recognized signal metadata. Absorbance is only an assumption. Check the original instrument export.')+'</p><label>Original measurement <select id="sourceKind">'+['absorbance','transmittance','reflectance','kubelka_munk'].map(k=>'<option '+(a.kind===k?'selected':'')+'>'+k+'</option>').join('')+'</select></label><label>Original R/T units <select id="sourceUnit">'+['auto','percent','fraction'].map(k=>'<option '+(a.unit===k?'selected':'')+'>'+k+'</option>').join('')+'</select></label><p class="sampleHint">Downward bands near 0.8–1 can indicate fractional T or R, but absorbance data can also have real negative-going bands. Confirm before changing. The original file is not modified.</p><button id="sourceApply">Confirm source type</button>');$('sourceApply').onclick=()=>{const kind=val('sourceKind'),unit=val('sourceUnit');$('modal').close();applySource(a,kind,unit)}}
function groupUI(){
 let el=$('sampleList');if(!el)return;let scroll=el.childElementCount?el.scrollTop:listScroll;el.replaceChildren();let visible=orderedSamples();
 for(let a of visible){let row=document.createElement('div');row.className='sampleRow'+(a===active()?' selected':'');let pick=document.createElement('input');pick.type='checkbox';pick.checked=selectedIds.has(a.id);pick.title='Select for grouping';pick.setAttribute('aria-label','Select '+a.name+' for grouping');pick.onchange=()=>{if(pick.checked)selectedIds.add(a.id);else selectedIds.delete(a.id);$('pickedCount').textContent=selectedIds.size+' selected'};
 let eye=document.createElement('input');eye.type='checkbox';eye.checked=a.visible;eye.title='Show on plot';eye.setAttribute('aria-label','Show '+a.name);eye.onchange=()=>{a.visible=eye.checked;refreshGroupRows();schedule()};
 let b=document.createElement('button');b.textContent=a.name;b.title=a.name+' | '+(a.measurementTime!=null?'Measurement: '+new Date(a.measurementTime).toISOString().slice(0,16).replace('T',' '):'Measurement time unavailable')+(a.fileTime?' | File modified: '+new Date(a.fileTime).toLocaleString():'');b.className='sampleNameButton';b.title+=' | Double-click to rename';b.setAttribute('aria-pressed',String(a===active()));b.onclick=()=>selectPattern(a,'list');b.ondblclick=e=>{e.preventDefault();let input=document.createElement('input');input.type='text';input.className='inlineSampleName';input.value=a.name;input.setAttribute('aria-label','Rename sample');b.replaceWith(input);let finished=false;function finish(commit){if(finished)return;finished=true;let name=input.value.trim();if(commit&&name)a.name=name;listScroll=el.scrollTop;refresh();schedule()}input.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();finish(e.key==='Enter')}});input.addEventListener('blur',()=>finish(true));input.focus();input.select()};
 let sw=colorSwatch(a);let grip=document.createElement('button');grip.type='button';grip.className='dragGrip';grip.textContent='⠿';grip.title='Drag to change plot order; keyboard: Alt + Up/Down';grip.setAttribute('aria-label','Reorder '+a.name);wireRowDrag(grip,row,a,el);grip.addEventListener('keydown',e=>{if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();let list=orderedSamples(),j=list.indexOf(a)+(e.key==='ArrowUp'?-1:1);if(list[j]){moveSample(a.id,list[j].id,e.key==='ArrowDown');el.querySelector('[data-grip="'+a.id+'"]')?.focus()}});grip.dataset.grip=a.id;row.append(grip,pick,eye,sw,b,sourceIndicator(a));el.append(row)}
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

function updateRange(){if(samples.length){let xx=samples.flatMap(a=>[a.x[0],a.x.at(-1)]).map(x=>val('xmode')==='energy'?PBDRS.HC/x:val('xmode')==='wn'?1e7/x:x),lo=min(xx),hi=max(xx);for(let id of ['lowSlide','highSlide']){ $(id).min=lo;$(id).max=hi }$('lo').value=$('lowSlide').value=lo;$('hi').value=$('highSlide').value=hi}view=null;schedule()}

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
   const text=await f.text(),p=PBDRS.parse(text),stamp=measurementStamp(text);let xy=p.p||p.points||p.data;
   if(!xy&&p.x&&p.y)xy=p.x.map((x,i)=>[x,p.y[i]]);
   if(!Array.isArray(xy)||xy.length<2)throw Error('No numeric angle/intensity pairs');
   xy=xy.filter(v=>Number.isFinite(v[0])&&Number.isFinite(v[1])).sort((a,b)=>a[0]-b[0]);if(xy.length<2)throw Error('Not enough points');
   const data={sourceFilename:f.name,fileSize:f.size,measurementTime:stamp,fileTime:f.lastModified||null,x:xy.map(p=>p[0]),y:xy.map(p=>p[1]),kind:p.kind,unit:p.unit||'auto',kindVerified:p.explicit,kindOrigin:p.explicit?'header':'assumed',meta:p.meta,fit:null,range:null,model:''};
   if(target){
    Object.assign(target,data);delete target.cache;delete target.peakCache;delete target.taucCache;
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
  if(added||replaced){taucView=null;taucHistory=[];taucFuture=[];sel=Math.min(sel,Math.max(0,samples.length-1));updateRange();syncFit();history=[];future=[];refresh();schedule()}
  status(added+' added · '+replaced+' replaced · '+skipped+' skipped · '+samples.length+' loaded'+(stopped?' · Import stopped':'')+(errors.length?' | '+errors.join(' | '):''));
 }
}
$('add').onclick=()=>$('files').click();$('files').onchange=async e=>{await addFiles(e.target.files);e.target.value=''};
for(let id of ['lo','hi','lowSlide','highSlide','offset','lw','smooth','lam','prom','baseline','legend','grid','peakLabels','norm','invertX','negative','zeroLines','labelSize','maxLabels','legendSize','directLabels','yZoom','yCenter','representation','xmode','asym','derivative','normAt','showTauc','showFit','fitOnly','liveFit','autoR2','autoPoints','globalModel'])$(id).addEventListener('input',()=>{
if(id==='lo')$('lowSlide').value=val(id);if(id==='hi')$('highSlide').value=val(id);if(id==='lowSlide')$('lo').value=val(id);if(id==='highSlide')$('hi').value=val(id);if(id==='xmode')updateRange();if(['lo','hi','lowSlide','highSlide'].includes(id)){const old=axes?.slice(),home=bounds(curves());view=!ck('autoRangeY')&&old&&!isRows()?[home[0],home[1],old[2],old[3]]:null;history=[];future=[]}else if(['lo','hi','lowSlide','highSlide','norm','offset','representation','baseline','xmode','derivative'].includes(id))view=null;
if(id==='smooth'||id==='globalModel'){taucView=null;taucHistory=[];taucFuture=[];for(let a of samples){a.fit=null;delete a.taucCache}syncFit()}
if(id==='yZoom'||id==='yCenter'){let h=bounds(curves()),span=(h[3]-h[2])*num('yZoom'),c=h[2]+num('yCenter')*(h[3]-h[2]);changeView([(view||h)[0],(view||h)[1],c-span/2,c+span/2])}
let out=$(id).parentNode.querySelector('output');if(out)out.value=val(id);syncSignalControls();schedule()});
function syncSignalControls(){$('taucPanel').hidden=!ck('showTauc');document.querySelector('.drsTop').classList.toggle('singlePlot',!ck('showTauc'));$('normAt').disabled=val('norm')!=='at'}
function setRange(a,l,h){if(!a||!(Number.isFinite(l)&&Number.isFinite(h)&&h>l))return;a.range=[l,h];a.fit=null;a.fitError='';syncFit();if(ck('liveFit')){clearTimeout(fitTimer);fitTimer=setTimeout(()=>{runFit(a);if(a===active())syncFit();schedule()},180)}schedule()}
for(let id of ['fitLow','fitHigh','fitLowSlide','fitHighSlide'])$(id).addEventListener(id.endsWith('Slide')?'input':'change',()=>{let a=active();if(!a)return;let r=fitRange(a),v=num(id);setRange(a,id.startsWith('fitLow')?v:r[0],id.startsWith('fitHigh')?v:r[1])});
$('sampleModel').onchange=()=>{let a=active();if(a){a.model=val('sampleModel');a.fit=null;delete a.taucCache;if(ck('liveFit'))runFit(a);syncFit();schedule()}};
function runFitScope(all,auto){clearTimeout(fitTimer);for(let a of all?samples.filter(a=>a.visible):active()?[active()]:[])runFit(a,auto);$('showTauc').checked=true;syncSignalControls();syncFit();schedule()}
for(let [button,scope,auto] of [['fitRun','fitScope',false],['autoRun','autoScope',true]]){const sync=()=>$(button).textContent=(auto?'Auto-fit ':'Fit ')+(val(scope)==='all'?'all':'selected');$(scope).onchange=sync;$(button).onclick=()=>runFitScope(val(scope)==='all',auto);sync()}

$('clearFits').onclick=()=>{clearTimeout(fitTimer);for(let a of samples){a.fit=null;a.fitError='';a.range=null}syncFit();schedule()};
$('fitDetails').onclick=showDetails;
function modal(html,kind='generic'){$('modal').classList.remove('launcherConfirm');$('modal').classList.toggle('datasetManager',kind==='manager');$('closeModal').hidden=false;$('modalBody').innerHTML=html;if(!$('modal').open)$('modal').showModal()}$('closeModal').onclick=()=>$('modal').close();
$('modal').addEventListener('close',()=>{if(!$('modal').open)$('modal').classList.remove('datasetManager')});

function manager(){modal('<div class="managerHeader"><div><h3>Manage datasets</h3><button id="mAdd">+ Add files</button></div><button id="managerClose" type="button" aria-label="Close dataset manager" title="Close (Esc)">×</button></div><table><thead><tr><th>Show</th><th>Name</th><th>Colour</th><th>Signal / units</th><th>Order</th><th>Remove</th></tr></thead><tbody>'+samples.map((a,i)=>'<tr><td><input data-show="'+i+'" type="checkbox" '+(a.visible?'checked':'')+'></td><td><input type="text" data-name="'+i+'" value="'+esc(a.name)+'"></td><td><input type="color" data-color="'+i+'" value="'+a.color+'"></td><td><select data-kind="'+i+'" aria-label="Signal type">'+['absorbance','reflectance','transmittance','kubelka_munk'].map(k=>'<option '+(a.kind===k?'selected':'')+'>'+k+'</option>').join('')+'</select><select data-unit="'+i+'" aria-label="R/T unit">'+['auto','percent','fraction'].map(k=>'<option '+(a.unit===k?'selected':'')+'>'+k+'</option>').join('')+'</select></td><td><button data-up="'+i+'">↑</button><button data-down="'+i+'">↓</button></td><td><button data-del="'+i+'">Remove</button></td></tr>').join('')+'</tbody></table>','manager');$('managerClose').onclick=()=>$('modal').close();$('mAdd').onclick=()=>{$('modal').close();$('add').click()};for(let k of ['show','name','color','kind','unit'])$('modalBody').querySelectorAll('[data-'+k+']').forEach(e=>e.oninput=()=>{samples[+e.dataset[k]][k==='show'?'visible':k]=k==='show'?e.checked:e.value;if(k==='kind'||k==='unit'){view=null;samples[+e.dataset[k]].fit=null;delete samples[+e.dataset[k]].taucCache;if(k==='kind'){samples[+e.dataset[k]].kindVerified=true;samples[+e.dataset[k]].kindOrigin='user'}delete samples[+e.dataset[k]].cache;delete samples[+e.dataset[k]].peakCache}refresh();schedule()});for(let k of ['up','down','del'])$('modalBody').querySelectorAll('[data-'+k+']').forEach(e=>e.onclick=()=>{let i=+e.dataset[k],a=active();if(k==='del'){if(highlightId===samples[i].id)highlightId=null;selectedIds.delete(samples[i].id);samples.splice(i,1);}else{let j=i+(k==='up'?-1:1);if(j>=0&&j<samples.length){[samples[i],samples[j]]=[samples[j],samples[i]];sampleSort='manual'}}sel=Math.max(0,samples.indexOf(a));refresh();schedule();manager()})}
$('manage').onclick=manager;
function save(name,content,type){let blob=content instanceof Blob?content:new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}

function quoteCSV(v){return '"'+String(v??'').replaceAll('"','""')+'"'}

function csv(){let rows=['Sample,Source_file,Source_kind,Source_unit,Wavelength_nm,Raw_signal'];for(let a of samples)a.x.forEach((x,i)=>rows.push([quoteCSV(a.name),quoteCSV(a.sourceFilename),a.kind,a.unit,x,a.y[i]].join(',')));save('DRS_raw.csv',rows.join('\n'),'text/csv')}
function peakCsv(){let rows=['Sample,Source_kind,Exponent,Method,Eg_eV,R2,Fit_min_eV,Fit_max_eV,Points,Slope,Intercept,Window_spread_eV'];for(let a of samples)if(a.fit){let f=a.fit;rows.push([quoteCSV(a.name),a.kind,f.model,f.method,f.eg,f.r2,f.lo,f.hi,f.points,f.m,f.b,f.spread??''].join(','))}save('DRS_fits.csv',rows.join('\n'),'text/csv')}
function processedCsv(){let rows=['Sample,X_unit,Representation,X,Processed'];for(let a of samples)for(let [x,y] of processedPairs(a))rows.push([quoteCSV(a.name),val('xmode'),val('representation'),x,y].join(','));save('DRS_processed.csv',rows.join('\n'),'text/csv')}
function figure(){let c=document.createElement('canvas'),cs=curves(),scale=style.dpi/100,w=Math.round(style.width*style.dpi),h=Math.round(plotHeight(cs,style.height*100)*scale);if(w*h>50000000){status('Figure too large: reduce DPI or row height (50 megapixel limit).');return}c.width=w;c.height=h;let g=c.getContext('2d');g.scale(scale,scale);let b=virtualStack&&axes?axes.slice():view||bounds(cs);if(isRows()){let home=bounds(cs);b=[b[0],b[1],home[2],home[3]]}render(c,g,w/scale,h/scale,cs,b);c.toBlob(b=>{if(b)save('DRS.png',b,'image/png')})}$('save').onclick=figure;


function chemistryPanel(){return '<div class="panel"><h3>Optical bandgap estimation</h3><p>Use the Tauc controls below the optical graph. Each sample retains its own fit limits and transition model. R² alone does not establish a physical bandgap.</p><button id="analysisAuto">Auto-fit all visible</button><button id="analysisDetails">Inspect selected fit</button></div>'}
function wireChemistry(){$('analysisAuto').onclick=()=>runFitScope(true,true);$('analysisDetails').onclick=showDetails}
function peakTable(){$('showTauc').checked=true;syncSignalControls();$('taucPanel').scrollIntoView({block:'nearest'});schedule()}
function refresh(){ $('manage').textContent='Manage datasets ('+samples.length+')';$('tabs').innerHTML=['Data','Analysis','Style','Export'].map(t=>'<button data-section="'+t+'" class="'+(tab===t?'active':'')+'">'+t+'</button>').join('');$('tabs').querySelectorAll('button').forEach(b=>b.onclick=()=>{tab=b.dataset.section;refresh()});let a=active();if($('sampleList'))listScroll=$('sampleList').scrollTop;if(tab==='Data'){$('side').innerHTML='<div class="panel datasetCompact"><h3>Datasets <span class="datasetCount">'+samples.length+'</span></h3><div class="buttons"><button id="sideAdd">+ Add files</button><button id="sideManage">Manage…</button></div></div><div class="panel"><h3>Sample list</h3><label>Sort samples <select id="sampleSort"><option value="manual">Plot order (drag to reorder)</option><option value="import">Import order</option><option value="az">Name A–Z</option><option value="za">Name Z–A</option><option value="old">Measurement: oldest</option><option value="new">Measurement: newest</option><option value="file">File modified: newest</option></select></label><input id="sampleFilter" type="text" placeholder="Search sample names" aria-label="Search samples"><label>Filter group <select id="groupFilter"><option value="">All groups</option><option value="none">Ungrouped</option></select></label><p class="sampleHint">Double-click a name to rename; Enter saves, Esc cancels. Drag the grip to reorder (top of list = top of stack). First box: group selection · Second box: graph visibility.</p><div id="sampleList"></div><div class="buttons"><button id="pickAll">Select listed</button><button id="pickNone">Clear selection</button><span id="pickedCount"></span></div><div class="buttons"><button id="showAll">Show all</button><button id="hideAll">Hide all</button></div><div class="groupBox"><h3>Sample groups</h3><button id="newGroup">+ Group selected</button><label>Move selected to <select id="assignGroup"><option value="none">Ungrouped</option></select></label><button id="assignSelected">Apply group</button><div id="groupRows"></div><p class="sampleHint">Measurement dates are read from recognised headers only; unknown dates sort last. File modified is a separate sort.</p></div></div><div class="panel"><h3>Analysis</h3><button id="chemistryOpen">Bandgap analysis…</button> <button id="research">Tauc plot…</button></div>'; $('sideAdd').onclick=()=>$('add').click();$('sideManage').onclick=manager;wireGroups();$('chemistryOpen').onclick=()=>{tab='Analysis';refresh()};$('research').onclick=peakTable}
else if(tab==='Analysis'){$('side').innerHTML=chemistryPanel();wireChemistry()}
else if(tab==='Style'){$('side').innerHTML='<div class="panel"><h3>Plot style</h3><label>Font size<input id="font" type="number" min="8" max="30" value="'+style.font+'"></label><label>Title<input id="title" type="text" value="'+esc(style.title)+'"></label><label>X label<input id="xlabel" type="text" value="'+esc(style.xlabel)+'"></label><label>Y label<input id="ylabel" type="text" value="'+esc(style.ylabel)+'"></label><button id="styleReset">Reset style</button></div><div class="panel"><h3>Axis ticks</h3>'+tickField('xTick','X major interval')+tickField('yTick','Y major interval')+'<p>Blank or 0 = automatic. Right-click or double-click an axis.</p><h3>X axis visibility</h3>'+axisFields('x','style')+'<h3>Y axis visibility</h3>'+axisFields('y','style')+'</div>';for(let k of ['font','title','xlabel','ylabel'])$(k).oninput=()=>{style[k]=k==='font'?Math.max(8,Math.min(30,num(k)||20)):val(k);schedule()};for(let axis of ['x','y'])for(let k of Object.keys(axisParts))$('style'+axis+k).onchange=e=>{style[axis+k]=e.target.checked;schedule()};for(const key of ['xTick','yTick'])$(key).onchange=()=>{let v=readTick($(key));if(v!==null){style[key]=v;schedule()}};$('styleReset').onclick=()=>{Object.assign(style,{font:20,xTick:0,yTick:0,xNumbers:true,yNumbers:true,xMarks:true,yMarks:true,xTitle:true,yTitle:true,xLine:true,yLine:true,title:'',xlabel:'',ylabel:''});refresh();schedule()}}
else{
 if(!drsExportOptions)drsExportOptions={original:true,km:true,tauc:true,processed:true,legend:'right',transparent:false};
 const o=drsExportOptions;
 $('side').innerHTML='<div class="panel drsExportPanel"><h3>Publication figures</h3><label>Width (in)<input id="width" type="number" min="2" max="20" value="'+style.width+'"></label><label>Height (in)<input id="height" type="number" min="2" max="20" value="'+style.height+'"></label><label>Resolution (DPI)<input id="dpi" type="number" min="72" max="600" value="'+style.dpi+'"></label><label><input id="drsTransparent" type="checkbox" '+(o.transparent?'checked':'')+'> Transparent PNG background</label><button id="png">Save optical figure (PNG)</button><button id="processedExport">Export current processed curves CSV</button><button id="csv">Export all raw spectra CSV</button><button id="exportBands">Export Tauc fit report CSV</button></div><div class="panel drsExportPanel"><h3>Origin export</h3>'+[['original','Original UV–Vis spectra'],['km','Kubelka–Munk / absorption proxy'],['tauc','Tauc and bandgap fits'],['processed','Include processed spectra workbook']].map(([k,t])=>'<label class="drsExportCheck"><input data-drs-export="'+k+'" type="checkbox" '+(o[k]?'checked':'')+'>'+t+'</label>').join('')+'<label>Legend position<select id="drsLegendPosition"><option value="right">Right — outside axes</option><option value="above">Above graph</option><option value="hidden">Hidden</option></select></label><button id="sideOriginExport">Finalize and export to Origin</button><button id="drsCurrentOrigin">Export current optical graph only</button></div><div class="panel drsExportPanel"><h3>Session and reproducibility</h3><button id="drsSaveSession">Save complete session</button><button id="drsLoadSession">Load session JSON / project</button><button id="drsRefresh">Refresh plot</button><button id="reset">Reset all processing controls</button></div>';
 for(let k of ['width','height','dpi'])$(k).onchange=()=>{style[k]=Math.max(k==='dpi'?72:2,Math.min(k==='dpi'?600:20,num(k)||style[k]));$(k).value=style[k]};
 document.querySelectorAll('[data-drs-export]').forEach(e=>e.onchange=()=>o[e.dataset.drsExport]=e.checked);
 $('drsLegendPosition').value=o.legend;$('drsLegendPosition').onchange=()=>o.legend=val('drsLegendPosition');
 $('drsTransparent').onchange=()=>o.transparent=ck('drsTransparent');
 $('png').onclick=figure;$('csv').onclick=csv;$('processedExport').onclick=processedCsv;$('exportBands').onclick=peakCsv;
 $('sideOriginExport').onclick=()=>openOriginDRS(false);$('drsCurrentOrigin').onclick=()=>openOriginDRS(true);
 $('drsSaveSession').onclick=()=>[...document.querySelectorAll('.toolbar button')].find(e=>e.textContent==='Save project')?.click();
 $('drsLoadSession').onclick=()=>[...document.querySelectorAll('.toolbar button')].find(e=>e.textContent==='Open project')?.click();
 $('drsRefresh').onclick=schedule;
 $('reset').onclick=()=>{for(let [k,v] of Object.entries({offset:0,lw:1.2,smooth:1,lam:6,prom:5,norm:'None',labelSize:7,maxLabels:15,legendSize:12,yZoom:1,yCenter:.5,representation:'km',xmode:'nm',asym:.01,derivative:'none',normAt:550}))$(k).value=v;for(let k of ['baseline','grid','negative','zeroLines','directLabels','invertX','peakLabels'])$(k).checked=false;$('legend').checked=true;for(let a of samples){a.fit=null;delete a.taucCache}updateRange();syncFit();refresh()}}

}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;refresh()});new ResizeObserver(schedule).observe($('plotScroll'));for(const id of ['displayMode','peakHeight','scrollPlot','rowHeight','rowNames','focusGroup'])$(id).addEventListener('input',()=>{if(id==='peakHeight')$('peakHeightValue').value=val(id)+'%';setLayout(['displayMode','peakHeight'].includes(id))});$('fitPlot').onclick=()=>{$('scrollPlot').checked=false;view=null;setLayout(false)};syncSignalControls();syncFit();setLayout(false);refresh();for(let e of document.querySelectorAll('input[type=range]')){let o=e.parentNode.querySelector('output');if(o)o.value=e.value}schedule();

$('highlightPattern').addEventListener('change',()=>{revealHighlight=$('highlightPattern').checked;schedule()});

canvas.addEventListener('dblclick',e=>{let hit=axisHit(e);if(hit){e.preventDefault();axisEditor(hit.axis,hit.part)}});const fixedHit=e=>({axis:'x',part:e.target.tagName==='SMALL'?'Title':e.target.classList.contains('fixedTick')?'Marks':'Numbers'});$('fixedAxis').addEventListener('click',e=>{chooseAxis(fixedHit(e));canvas.focus({preventScroll:true})});$('fixedAxis').addEventListener('dblclick',e=>axisEditor('x',fixedHit(e).part));$('fixedAxis').addEventListener('contextmenu',e=>openAxisMenu(e,fixedHit(e)));$('fixedAxis').title='Click to select, right-click for visibility, double-click for settings';document.addEventListener('pointerdown',e=>{if(!e.target.closest('#axisContextMenu'))closeAxisMenu();if(e.target!==canvas&&!e.target.closest('#fixedAxis,#axisContextMenu')&&axisSelection){axisSelection=null;schedule()}});document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeAxisMenu();axisSelection=null;schedule()}if(e.key==='Delete'&&axisSelection&&!e.target.closest('input,textarea,select,[contenteditable]')&&!$('modal').open){e.preventDefault();setAxisPart(axisSelection.axis,axisSelection.part,false)}});

$('autoSpacing').addEventListener('change',()=>setLayout(true));$('scrollPlot').addEventListener('change',()=>setLayout(true));

/* Revision 19: display viewport dimensions, independent of exported figure size. */
const displayGraph=document.querySelector('.graph'),displayW=$('displayGraphWidth'),displayH=$('displayGraphHeight'),displayAuto=$('displayGraphAuto');
let customGraphSize=true,requestedGraphSize=[1300,500];
const actualGraphSize=$('actualGraphSize');
function graphSizeReadout(){const b=displayGraph.getBoundingClientRect();const dims=requestedGraphSize||[Math.round(b.width),Math.round(b.height)];if(document.activeElement!==displayW)displayW.value=dims[0];if(document.activeElement!==displayH)displayH.value=dims[1]}
function fitGraphRatio(){if(!requestedGraphSize)return;const [w,h]=requestedGraphSize,area=document.querySelector('.opticalCell'),available=Math.max(320,area.clientWidth);const scale=actualGraphSize.checked?1:available/w;displayGraph.classList.add('customGraphSize');displayGraph.style.width=Math.round(w*scale)+'px';displayGraph.style.height=(Number(document.querySelector('.drsTop').dataset.manualHeight)||Math.max(360,Math.round(h*scale)))+'px';schedule()}
function setDisplayGraphSize(){const b=displayGraph.getBoundingClientRect(),w=Math.max(320,Math.min(2400,Math.round(Number(displayW.value)||b.width))),h=Math.max(260,Math.min(1800,Math.round(Number(displayH.value)||b.height)));requestedGraphSize=[w,h];customGraphSize=true;displayW.value=w;displayH.value=h;displayAuto.setAttribute('aria-pressed','false');fitGraphRatio()}
for(const input of [displayW,displayH]){input.addEventListener('change',setDisplayGraphSize);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();input.blur()}})}
actualGraphSize.onchange=()=>{if(requestedGraphSize)fitGraphRatio();else setDisplayGraphSize()};
displayAuto.onclick=()=>{customGraphSize=false;requestedGraphSize=null;actualGraphSize.checked=false;displayGraph.classList.remove('customGraphSize');displayGraph.style.removeProperty('width');displayGraph.style.removeProperty('height');displayAuto.setAttribute('aria-pressed','true');requestAnimationFrame(graphSizeReadout);schedule()};
new ResizeObserver(graphSizeReadout).observe(displayGraph);
let lastAreaWidth=0;new ResizeObserver(()=>{const w=document.querySelector('.opticalCell').clientWidth;if(w!==lastAreaWidth){lastAreaWidth=w;if(customGraphSize&&!actualGraphSize.checked)fitGraphRatio()}}).observe(document.querySelector('.opticalCell'));displayAuto.setAttribute('aria-pressed','false');graphSizeReadout();fitGraphRatio();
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

;(()=>{const top=document.querySelector('.drsTop'),handle=document.getElementById('drsSplit'),opt=top.querySelector('.opticalCell'),tauc=document.getElementById('taucPanel'),key='plotbench.drs.plotSplit.v2';let ratio=.55,drag=null,frame=0;
function apply(v,save=false){const total=opt.clientWidth+tauc.clientWidth,minimum=Math.min(.48,Math.max(.25,total>0?235/total:.25)),maximum=Math.max(.52,Math.min(.70,total>0?1-285/total:.70));ratio=Math.max(minimum,Math.min(maximum,v));top.style.setProperty('--optical-share',(2*ratio)+'fr');top.style.setProperty('--tauc-share',(2*(1-ratio))+'fr');handle.setAttribute('aria-valuenow',String(Math.round(ratio*100)));if(save)try{localStorage.setItem(key,String(ratio))}catch{}}
try{let v=localStorage.getItem(key);if(v!==null&&Number.isFinite(+v))ratio=Math.max(.25,Math.min(.70,+v))}catch{}apply(ratio);
handle.addEventListener('pointerdown',e=>{if(e.button!==0||tauc.hidden)return;drag={x:e.clientX,ratio,total:opt.clientWidth+tauc.clientWidth};handle.setPointerCapture(e.pointerId);handle.classList.add('dragging');e.preventDefault()});
handle.addEventListener('pointermove',e=>{if(!drag||!drag.total)return;let v=drag.ratio+(e.clientX-drag.x)/drag.total;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>apply(v))});
function finish(){if(!drag)return;drag=null;handle.classList.remove('dragging');requestAnimationFrame(()=>apply(ratio,true))}
handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);handle.addEventListener('lostpointercapture',finish);handle.addEventListener('dblclick',()=>apply(.55,true));handle.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();apply(ratio+(e.key==='ArrowLeft'?-.02:.02),true)}else if(e.key==='Home'){e.preventDefault();apply(.55,true)}});
})();

;(()=>{function bind(id,parent,property,key,defaultPct,minPx,remaining,sign){const handle=document.getElementById(id),root=document.querySelector(parent);let value=defaultPct,start=null,frame=0;function apply(v,save=false){const w=root.clientWidth;if(!w)return;const lo=Math.min(defaultPct,100*minPx/w),hi=Math.max(lo,Math.min(45,100*(w-remaining)/w));value=Math.max(lo,Math.min(hi,v));root.style.setProperty(property,value+'%');handle.setAttribute('aria-valuemin',String(Math.round(lo)));handle.setAttribute('aria-valuemax',String(Math.round(hi)));handle.setAttribute('aria-valuenow',String(Math.round(value)));if(save)try{localStorage.setItem(key,String(value))}catch{}}try{let v=localStorage.getItem(key);if(v!==null&&Number.isFinite(+v))value=+v}catch{}apply(value);handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;start={x:e.clientX,value,width:root.clientWidth};handle.setPointerCapture(e.pointerId);handle.classList.add('dragging');e.preventDefault()});handle.addEventListener('pointermove',e=>{if(!start)return;let v=start.value+sign*(e.clientX-start.x)*100/start.width;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>apply(v))});function finish(){if(!start)return;start=null;handle.classList.remove('dragging');requestAnimationFrame(()=>apply(value,true))}for(let e of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(e,finish);handle.addEventListener('dblclick',()=>apply(defaultPct,true));handle.addEventListener('keydown',e=>{if(e.key==='Home'){e.preventDefault();apply(defaultPct,true)}else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();apply(value+sign*(e.key==='ArrowRight'?2:-2),true)}})}
bind('sidebarSplit','.workspace','--sidebar-width','plotbench.drs.sidebarWidth',19,200,650,1);bind('fitSplit','.drsTop','--fit-width','plotbench.drs.fitWidth',20,180,550,-1);
})();

;(()=>{const top=document.querySelector('.drsTop'),graph=top.querySelector('.graph'),legend=document.getElementById('plotLegend'),area=document.querySelector('.plotarea');
function bindRow(id,key,read,apply,reset,lo,hi){const handle=document.getElementById(id);let drag=null,frame=0;
function set(v,save=false){v=Math.round(Math.max(lo,Math.min(hi,v)));apply(v);handle.setAttribute('aria-valuemin',String(lo));handle.setAttribute('aria-valuemax',String(hi));handle.setAttribute('aria-valuenow',String(v));handle.setAttribute('aria-valuetext',v+' pixels');if(save)try{localStorage.setItem(key,String(v))}catch{}}
function restore(){reset();try{localStorage.removeItem(key)}catch{}handle.setAttribute('aria-valuenow',String(Math.round(read())));}
try{const v=localStorage.getItem(key);if(v!==null&&Number.isFinite(+v))set(+v);else handle.setAttribute('aria-valuenow',String(Math.round(read())))}catch{}
handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={y:e.clientY,value:read()};handle.setPointerCapture(e.pointerId);handle.classList.add('dragging');e.preventDefault()});
handle.addEventListener('pointermove',e=>{if(!drag)return;const v=drag.value+e.clientY-drag.y;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>set(v))});
function finish(){if(!drag)return;drag=null;handle.classList.remove('dragging');requestAnimationFrame(()=>set(read(),true))}for(const ev of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(ev,finish);
handle.addEventListener('dblclick',restore);handle.addEventListener('keydown',e=>{if(e.key==='Home'){e.preventDefault();restore()}else if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();set(read()+(e.key==='ArrowDown'?16:-16),true)}})}
bindRow('legendHeightSplit','plotbench.drs.legendHeight',()=>legend.clientHeight||32,v=>{area.style.setProperty('--drs-legend-height',v+'px');legend.style.height=v+'px'},()=>{area.style.removeProperty('--drs-legend-height');legend.style.removeProperty('height')},28,320);
bindRow('graphHeightSplit','plotbench.drs.graphHeight',()=>graph.getBoundingClientRect().height,v=>{top.dataset.manualHeight=String(v);graph.style.height=v+'px';schedule()},()=>{delete top.dataset.manualHeight;if(requestedGraphSize)fitGraphRatio();else{graph.style.removeProperty('height');schedule()}},260,1000);
document.getElementById("displayGraphAuto")?.addEventListener('click',()=>{delete top.dataset.manualHeight;try{localStorage.removeItem('plotbench.drs.graphHeight')}catch{}},true);
})();

$('rescaleRangeY').onclick=()=>{const current=(view||axes),cs=curves();if(!current||!cs.length||isRows())return;const yy=cs.flatMap(c=>c.points.filter(p=>p[0]>=current[0]&&p[0]<=current[1]).map(p=>p[1])).filter(Number.isFinite);if(!yy.length)return;const l=min(yy),h=max(yy),p=(h-l||1)*.07;changeView([current[0],current[1],l-p,h+p]);};$('autoRangeY').onchange=()=>{if(ck('autoRangeY'))$('rescaleRangeY').click();};
PBProject.register('drs',{hasData:()=>samples.length>0,validate:p=>!!p&&Array.isArray(p.samples)&&p.samples.every(a=>a&&typeof a.name==='string'&&Array.isArray(a.x)||ArrayBuffer.isView(a.x)||a.raw||a.data||a.trace||a.columns||a.run||a.temp||a.temperature),capture:()=>({samples,sel,tab,view:axes?.slice()||view,style,serial,sampleSort,sampleFilter,groupFilter,groupSerial,groups,selectedIds,separateLegendNames,requestedGraphSize,customGraphSize,taucView,taucMode}),restore:(p,controls)=>{samples=p.samples;sel=Math.max(0,Math.min(samples.length-1,p.sel||0));tab=p.tab||'Data';style=p.style||style;serial=p.serial||0;sampleSort=p.sampleSort||'manual';sampleFilter=p.sampleFilter||'';groupFilter=p.groupFilter||'';groupSerial=p.groupSerial||0;groups=p.groups||[];selectedIds=p.selectedIds||new Set();separateLegendNames=!!p.separateLegendNames;requestedGraphSize=p.requestedGraphSize||requestedGraphSize;customGraphSize=p.customGraphSize!==false;history=[];future=[];drag=null;view=null;taucView=p.taucView||null;taucMode=p.taucMode||"fit";taucHistory=[];taucFuture=[];controls();updateRange();controls();setLayout(false);refresh();syncSignalControls();syncFit();view=p.view||null;graphSizeReadout();fitGraphRatio();schedule();}});


function originPayload(kind){
 const optical=kind==='optical',mode=optical?layoutMode():'overlay';
 if(optical&&!['manual','auto','overlay','focus'].includes(mode))throw Error('Select Manual stack, Auto non-overlap, Overlay or Focus.');
 const bb=displayGraph.getBoundingClientRect(),clean=p=>p.filter(v=>v.every(Number.isFinite)).map(v=>[v[0],v[1]]);
 const makeAxis=(title,l,h,k)=>({title,min:l,max:h,step:optical?style[k+'Tick']:0,numbers:optical?style[k+'Numbers']:true,marks:optical?style[k+'Marks']:true,showTitle:optical?style[k+'Title']:true,line:optical?style[k+'Line']:true});
 let cs=[],b,r;
 if(optical){
  const cc=curves();if(!cc.length)throw Error('Show at least one optical spectrum.');
  b=virtualStack&&axes?axes.slice():view||bounds(cc);r=rect;
  cs=cc.map(c=>({name:c.a.name,label:legendName(c.a),color:c.a.color,role:'sample',raw:clean(c.a.x.map((x,i)=>[x,c.a.y[i]])),processed:clean(processedPairs(c.a)),display:clean(c.points.map(p=>[p[0],p[1]]))}));
 }else{
  const vis=samples.filter(a=>a.visible).map(a=>({a,p:clean(taucPairs(a))})).filter(c=>c.p.length>=2);
  if(!vis.length)throw Error('Show at least one sample for a Tauc graph.');
  const xx=vis.flatMap(c=>c.p.map(p=>p[0])),yy=vis.flatMap(c=>c.p.map(p=>p[1]));
  b=taucView||[min(xx),max(xx),Math.min(0,min(yy)),Math.max(1e-9,max(yy))];r=taucGeometry?.r;
  for(const {a,p} of vis){
   const f=a.fit,meta=f&&['eg','m','b','r2','lo','hi','points','model'].every(k=>Number.isFinite(f[k]))?Object.fromEntries(['eg','m','b','r2','lo','hi','points','model'].map(k=>[k,f[k]])):null;
   cs.push({name:a.name,label:legendName(a),color:a.color,role:'sample',raw:clean(a.x.map((x,i)=>[x,a.y[i]])),processed:p,display:p,...(meta?{fit:meta}:{})});
   if(meta&&ck('showFit')&&(!ck('fitOnly')||a===active())){const line=[[f.eg,0],[f.hi,f.m*f.hi+f.b]];cs.push({name:a.name+' - Tauc fit',label:legendName(a)+' fit',color:a.color,role:'fit',raw:line,processed:line,display:line,fit:meta});}
  }
 }
 if(cs.length>50)throw Error('Export supports up to 50 curves including fit lines. Hide some samples.');
 if(cs.some(c=>['raw','processed','display'].some(k=>c[k].length<2)))throw Error('A spectrum has fewer than two valid points.');
 const ratio=r&&r.b>r.t&&r.r>r.l?(r.r-r.l)/(r.b-r.t):bb.width/bb.height;
 const notes=optical?['Peak labels, zero lines and direct labels are not included.']:['Fit limit guides are not exported. Existing fits are transferred without refitting. Mixed transition exponents are not directly comparable in ordinate magnitude.'];
 return {schema:'plotbench.graph.v1',module:'DRS',exportRevision:17,graphKind:kind,layout:mode,figure:{width:style.width,height:style.height,displayRatio:Math.max(.1,bb.width/Math.max(1,bb.height)),aspectRatio:Math.max(.1,Math.min(10,ratio)),font:style.font,title:optical?(style.title||'UV–Vis / DRS spectra'):'Tauc plot',lineWidth:num('lw'),legend:ck('legend'),grid:optical&&ck('grid'),reverse:optical&&reverseX()},axes:{x:makeAxis(optical?(style.xlabel||xLabel()):'Photon energy (eV)',b[0],b[1],'x'),y:makeAxis(optical?(style.ylabel||yLabel()):'Tauc ordinate (a.u.)',b[2],b[3],'y')},curves:cs,warnings:notes};
}


function desktopDRSPayload(kind){
 if(kind==='tauc'||kind==='optical'){
  const p=originPayload(kind);p.combinedWorkbook=true;p.legendPosition=drsExportOptions.legend;
  if(kind==='tauc')p.figure.title='DRS Tauc + band-gap fits';
  return p;
 }
 const clean=p=>p.filter(v=>v.every(Number.isFinite)).map(v=>[v[0],v[1]]);
 const vis=samples.filter(a=>a.visible);
 if(!vis.length)throw Error('Show at least one sample.');
 const cs=vis.map(a=>{
  const raw=clean(a.x.map((x,i)=>[x,a.y[i]]));
  let p;
  if(kind==='original'){const y=PBDRS.optical(a,'raw');p=clean(a.x.map((x,i)=>[x,y[i]]));}
  else if(kind==='processed'){p=clean(processedPairs(a));}
  else{let y=PBDRS.optical(a,'km');const w=num('smooth');if(w>=5&&w<y.length)y=S.savgol(y,w,3);p=clean(a.x.map((x,i)=>[x,y[i]]));}
  return {name:a.name,label:legendName(a),color:a.color,role:'sample',raw,processed:p,display:p};
 });
 if(cs.length>50||cs.some(c=>c.display.length<2))throw Error('Show 1–50 samples with valid data.');
 const xx=cs.flatMap(c=>c.display.map(p=>p[0])),yy=cs.flatMap(c=>c.display.map(p=>p[1])),lo=min(yy),hi=max(yy),pad=(hi-lo||1)*.07;
 const axis=(title,l,h)=>({title,min:l,max:h>l?h:l+1,step:0,numbers:true,marks:true,showTitle:true,line:true});
 const title=kind==='original'?'DRS Original UV–Vis':kind==='km'?'DRS Kubelka–Munk / absorption proxy':'DRS processed spectra';
 const ylabel=kind==='original'?(vis.every(a=>a.kind==='reflectance')?'Reflectance (%)':vis.every(a=>a.kind==='absorbance')?'Absorbance (a.u.)':vis.every(a=>a.kind==='transmittance')?'Transmittance (%)':'Original signal (mixed units)'):kind==='km'?'F(R) / absorption proxy (a.u.)':yLabel();
 const ratio=rect&&rect.b>rect.t&&rect.r>rect.l?(rect.r-rect.l)/(rect.b-rect.t):style.width/style.height;
 return {schema:'plotbench.graph.v1',module:'DRS',exportRevision:17,graphKind:kind==='processed'?'optical':kind,combinedWorkbook:true,dataOnly:kind==='processed',legendPosition:drsExportOptions.legend,layout:'overlay',figure:{width:style.width,height:style.height,displayRatio:ratio,aspectRatio:Math.max(.1,Math.min(10,ratio)),font:style.font,title,lineWidth:num('lw'),legend:ck('legend'),grid:ck('grid'),reverse:false},axes:{x:axis(kind==='processed'?xLabel():'Wavelength (nm)',min(xx),max(xx)),y:axis(ylabel,lo-pad,hi+pad)},curves:cs,warnings:kind==='original'?['Original signals retain their measurement types; mixed units are not directly comparable.']:[]};
}
function selectedDRSPayloads(){
 const kinds=['original','km','tauc','processed'].filter(k=>drsExportOptions[k]);
 if(!kinds.length)throw Error('Select at least one export item.');
 return kinds.map(desktopDRSPayload);
}
function chooseDRSExport(){
 modal('<h3>Finalize and export to Origin</h3><p>Choose graphs in the Export tab. Each selected graph creates a separate editable Origin page.</p><button id="originBatchNext">Continue with selected graphs</button><button id="originSingleNext">Current optical graph only</button>');
 $('originBatchNext').onclick=()=>openOriginDRS(false);$('originSingleNext').onclick=()=>openOriginDRS(true);
}
$('originExport').onclick=()=>{tab='Export';refresh();chooseDRSExport()};
// Export requests are serialized across dialogs; never retry automatically.
let originOperation=false;
function openOriginDRS(single=false){try{const payloads=single?[desktopDRSPayload('optical')]:selectedDRSPayloads();
 const store='https://chromewebstore.google.com/detail/ikligglaefaeipkikmdcmeakinlidhfo',release='https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/';
 modal('<h3><img src="../../favicon.svg" width="26" height="26" alt="" style="vertical-align:middle;margin-right:8px">Export editable graph to Origin</h3><p>Windows · Origin 2021 or newer. Measurement data stays on your computer.</p><details id="originLocalSection" open><summary><strong>Local connector (available now)</strong></summary><p><a href="'+release+'PlotBench_Connect.exe" target="_blank" rel="noopener">Download portable connector</a> (unsigned beta). Open it and keep it running while exporting.</p><p><button id="checkOriginLocal">Check local connection</button> <button id="sendOriginLocal">Send to Origin</button></p><p id="originLocalStatus" role="status">Open the companion, then check the connection or send your graph.</p></details><details id="originNativeSection"><summary><strong>Chrome extension (optional)</strong> · <span id="originExtensionPresence">Detecting…</span></summary><p><a href="'+store+'" target="_blank" rel="noopener">1. Install Chrome extension</a> (available after store approval)</p><p><a href="'+release+'PlotBench_Connect_Setup.exe" target="_blank" rel="noopener">2. Download Windows setup</a> (unsigned beta). Run Install / repair once.</p><p><button id="checkOriginNative">Check native connector</button> <button id="sendOrigin">Send via extension</button></p><p id="originNativeStatus" role="status"></p></details><p>'+esc([...new Set(payloads.flatMap(p=>p.warnings))].join(' '))+'</p><p><button id="downloadOrigin">Download graph package</button> <a href="../../connect/reviewer.html" target="_blank" rel="noopener">Setup guide / demo data</a></p><p id="originBusyStatus" role="status"></p>');
 const el=$('originBusyStatus'),local=$('originLocalStatus'),native=$('originNativeStatus'),presence=$('originExtensionPresence'),buttons=['checkOriginNative','sendOrigin','checkOriginLocal','sendOriginLocal'].map($);
 const show=(target,m)=>{if(target.isConnected)target.textContent=m};
 function lock(v){originOperation=v;buttons.forEach(b=>b.disabled=v)}
 if(originOperation)show(el,'An export or connection check is already running. Inspect the connector before retrying.');
 function bridge(type,result,data,timeout){return new Promise((resolve,reject)=>{const id=crypto.randomUUID();const listener=e=>{if(e.source!==window||e.origin!==location.origin||e.data?.type!==result||e.data.id!==id)return;clearTimeout(timer);window.removeEventListener('message',listener);resolve(e.data)};const timer=setTimeout(()=>{window.removeEventListener('message',listener);reject(Error('No response from the extension. Install or reload it, then refresh UV–Vis / DRS Studio.'))},timeout);window.addEventListener('message',listener);window.postMessage({type,id,...data},location.origin)})}
 async function detect(){try{const r=await bridge('PB_CONNECT_HELLO','PB_CONNECT_HELLO_RESULT',{},1500);show(presence,'Detected (v'+String(r.version||'?')+')');return true}catch{show(presence,'Not detected');return false}}
 async function action(target,fn){if(originOperation){show(el,'Another operation is in progress.');return}lock(true);try{await fn()}catch(e){show(target,e.message)}finally{lock(false);show(el,'')}}
 $('checkOriginNative').onclick=()=>action(native,async()=>{show(native,'Checking extension…');if(!await detect()){show(native,'Extension not detected. Install v0.5.0 or newer and refresh this page.');return}show(native,'Starting native host diagnostic…');const r=await bridge('PB_CONNECT_CHECK','PB_CONNECT_CHECK_RESULT',{},60000);show(native,r.ok?'Native connector ready. Origin licensing is checked on export.':'Native connector not ready: '+r.message)});
 $('sendOrigin').onclick=()=>action(native,async()=>{show(native,'Checking extension…');if(!await detect()){show(native,'Extension not detected. Use local connector instead.');return}show(native,'Checking native host version…');const ready=await bridge('PB_CONNECT_CHECK','PB_CONNECT_CHECK_RESULT',{},60000);if(!ready.ok||!String(ready.message).includes('DRS r17'))throw Error('Update the native host to PlotBench Connect 2.0 beta.');show(native,'Waiting for export approval…');try{let done=0;for(const payload of payloads){show(native,'Exporting '+(done+1)+' / '+payloads.length+'…');const r=await bridge('PB_CONNECT_EXPORT','PB_CONNECT_RESULT',{payload},240000);if(!r.ok)throw Error('Completed '+done+' items. '+r.message);done++;}show(native,'Completed '+done+' export items.')}catch(e){show(native,e.message+' Check Origin before retrying.')}});
 async function localAction(send){return action(local,async()=>{show(local,'Connecting / awaiting local approval…');try{if(send){let done=0;for(const payload of payloads){show(local,'Exporting '+(done+1)+' / '+payloads.length+'…');try{const r=await PBLocalOrigin.send(payload);done++;show(local,r.message||'Export complete.')}catch(e){throw Error('Completed '+done+' items. '+e.message)}}show(local,'Completed '+done+' export items. See Origin Project Explorer.')}else{await PBLocalOrigin.connect(17,'DRS');show(local,'Local connector ready: DRS r17.')}}catch(e){show(local,'Local connector: '+e.message+'. Check the companion and browser permissions. Check Origin before retrying.')}})}
 $('checkOriginLocal').onclick=()=>localAction(false);$('sendOriginLocal').onclick=()=>localAction(true);
 $('downloadOrigin').onclick=()=>save('DRS-export.json',JSON.stringify(payloads),'application/json');
 detect();
 }catch(e){status(e.message)}}


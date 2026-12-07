'use strict';
function parseCasa(text,file){
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/), out=[];
 for(let i=0;i<lines.length;i++){
  const h=lines[i].split('\t').map(s=>s.trim()), b=h.indexOf('B.E.'), k=h.indexOf('K.E.');
  if(b<0||k<0||h[b+1]!=='CPS')continue;
  let start=i-1;while(start>=0&&!/^Cycle\s/i.test(lines[start]))start--;
  const title=start>=0?lines[start].split(':'):[], sample=title.length>=3?title.slice(1,-1).join(':').trim():file.replace(/\.[^.]+$/,''), region=title.length>=3?title.at(-1).trim().replace(/\s+\d+$/,''):'Unknown region';
  const meta={};for(let j=Math.max(0,start+1);j<i;j++){const a=lines[j].split('\t');meta[a[0].trim()]=a.slice(2);}
  const rows=[];let j=i+1;
  for(;j<lines.length;j++){let a=lines[j].split('\t');if(!a[k]?.trim()||!a[b]?.trim()||!Number.isFinite(Number(a[k]))||!Number.isFinite(Number(a[b])))break;rows.push(h.map((_,n)=>a[n]?.trim()&&Number.isFinite(Number(a[n]))?Number(a[n]):null));}
  if(rows.length<2)continue;
  const components=[];for(let n=k+2;n<b;n++){if(!h[n]||/background|envelope/i.test(h[n]))continue;const ix=n-k-2;components.push({name:h[n],position:meta.Position?.[ix]||'',fwhm:meta.FWHM?.[ix]||'',area:meta.Area?.[ix]||'',shape:meta.Lineshape?.[ix]||''});}
  out.push({file,sample,region,headers:h,rows,b,k,components,meta});i=j-1;
 }
 if(!out.length)throw Error('No supported CasaXPS tab-separated binding-energy block found');return out;
}
if(typeof module!=='undefined')module.exports={parseCasa};
if(typeof document!=='undefined'){
const $=id=>document.getElementById(id), el=(tag,txt)=>{const a=document.createElement(tag);if(txt!==undefined)a.textContent=txt;return a;};
let xpsTab='Data';
let data=[],samples=new Map(),region='',combined=false,active='',view=[],peakRows=[],maps=[],logicalW=1300,logicalH=500,resizeFrame=0;
const palettes={publication:['#252525','#3569AD','#84913D','#B4182D','#7647B5','#E87920','#16A6AD','#8A8A8A','#AD7C1B','#D34D56'],bold:['#000000','#E8000B','#0040FF','#00A000','#E000E0','#FF8000','#7F00FF','#008B8B','#8B4513','#808000'],okabe:['#000000','#E69F00','#56B4E9','#009E73','#0072B2','#D55E00','#CC79A7','#999999'],tableau:['#4E79A7','#F28E2B','#E15759','#76B7B2','#59A14F','#EDC948','#B07AA1','#FF9DA7','#9C755F','#BAB0AC'],blue:['#08306B','#08519C','#2171B5','#4292C6','#6BAED6','#9ECAE1','#C6DBEF']};
const componentColors=['#397CBD','#D16B83','#59A14F','#E6A23C','#8E6BB8','#2BA3A8','#B07A3B','#5C6F91','#C4568F','#7F7F7F'];
const baseName=s=>s.replace(/\s*\(\d+\)$/,'');
let warnings=new Set();
function channels(d){const cps=$('unit').value==='CPS',start=cps?d.b+1:d.k+1,end=cps?d.headers.length:d.b;const cols=[];for(let j=start;j<end;j++){const name=d.headers[j];if(name)cols.push({j,name,type:j===start?'raw':/background/i.test(name)?'background':/envelope|total fit/i.test(name)?'envelope':'components'});}return cols;}
function syncComponents(){const old=$('normComponent').value,names=[...new Set(data.filter(d=>combined||$('layout').value==='regions'||d.region===region).flatMap(d=>channels(d).filter(c=>c.type==='components').map(c=>baseName(c.name))))];$('normComponent').replaceChildren(...names.map(n=>{const o=el('option',n);o.value=n;return o}));if(names.includes(old))$('normComponent').value=old;}
function absmax(a){let m=0;for(const v of a)if(Number.isFinite(v))m=Math.max(m,Math.abs(v));return m;}
function area(x,y){let s=0;for(let i=1;i<x.length;i++)if(Number.isFinite(y[i])&&Number.isFinite(y[i-1]))s+=Math.abs(x[i]-x[i-1])*(Math.max(0,y[i])+Math.max(0,y[i-1]))/2;return s;}
function prepared(d){const cols=channels(d),x=d.rows.map(a=>a[d.b]),get=c=>c?d.rows.map(a=>a[c.j]):null,raw=get(cols.find(c=>c.type==='raw')),fit=get(cols.find(c=>c.type==='envelope')),bg=get(cols.find(c=>c.type==='background')),comp=cols.filter(c=>c.type==='components').map(c=>({...c,values:get(c)}));let includes=true;if(bg&&comp.length){let a=0,b=0,k=Math.max(2,Math.floor(x.length/20));for(const c of comp)for(let i=0;i<x.length;i++)if(i<k||i>=x.length-k){const v=c.values[i];if(Number.isFinite(v)&&Number.isFinite(bg[i])){a+=Math.abs(v-bg[i]);b+=Math.abs(v)}}includes=a<=b;}return {d,x,cols,raw,fit,bg,comp,includes};}
function subtract(a,b){return a&&b?a.map((v,i)=>Number.isFinite(v)&&Number.isFinite(b[i])?v-b[i]:null):null;}
function factor(p,mode){const {d,x,raw,fit,bg,comp,includes}=p,corrected=subtract(fit,bg),measured=$('subtract').checked&&bg?subtract(raw,bg):raw;
 if(mode==='none')return 1;
 if(mode==='max')return absmax(raw||[]);
 if(mode==='minmax'){const [a,b]=bounds(measured||[]);return b-a;}
 if(mode==='peak')return corrected?absmax(corrected):NaN;
 if(mode==='area')return corrected?area(x,corrected):NaN;
 if(mode==='fitarea')return fit?area(x,fit):NaN;
 if(mode==='compheight'||mode==='comparea'){const name=$('normComponent').value,c=comp.find(c=>baseName(c.name)===name);if(!c)return NaN;const own=includes?subtract(c.values,bg):c.values;if(mode==='compheight')return own?absmax(own):NaN;const peak=d.components.find(q=>baseName(q.name)===name);return peak&&peak.area!==''&&Number.isFinite(Number(peak.area))?Math.abs(Number(peak.area)):NaN;}
 if(mode==='windowmax'||mode==='windowarea'){const y=subtract(raw,bg);if(!y)return NaN;let [lo,hi]=bounds(x);if($('normLo').value!=='')lo=Number($('normLo').value);if($('normHi').value!=='')hi=Number($('normHi').value);if(hi<lo)[lo,hi]=[hi,lo];const xx=[],yy=[];for(let i=0;i<x.length;i++)if(x[i]>=lo&&x[i]<=hi){xx.push(x[i]);yy.push(y[i]);}return mode==='windowmax'?absmax(yy):area(xx,yy);}
 return NaN;
}
function colorFor(q,shared){if(q.type==='components'){const names=[...new Set(data.flatMap(d=>channels(d).filter(c=>c.type==='components').map(c=>baseName(c.name))))];return componentColors[Math.max(0,names.indexOf(baseName(q.name)))%componentColors.length];}if(q.type==='background')return '#888888';if(q.type==='residual')return '#666666';return shared?(q.type==='raw'?'#252525':'#CC3838'):samples.get(q.d.sample).color;}

function status(s){$('status').textContent=s;}
function save(name,blob){const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function csv(rows){return rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\n');}
function list(){return [...new Set(data.map(d=>d.region))];}
function rowsFor(r){const rank=new Map([...samples.keys()].map((s,i)=>[s,i]));return data.filter(d=>d.region===r&&samples.get(d.sample).visible).sort((a,b)=>rank.get(a.sample)-rank.get(b.sample));}
function moveXPS(from,to,after){if(from===to||!samples.has(from)||!samples.has(to))return;const keys=[...samples.keys()].filter(k=>k!==from);keys.splice(keys.indexOf(to)+(after?1:0),0,from);const entries=keys.map(k=>[k,samples.get(k)]);samples.clear();for(const [k,v] of entries)samples.set(k,v);refresh();if($('manager').open)manager();}
function row(d,manage=false,legend=false){const s=samples.get(d),box=el('div');box.className='sample'+(active===d?' selected':'');const c=el('input');c.type='checkbox';c.checked=s.visible;c.setAttribute('aria-label','Show '+d);c.onchange=()=>{s.visible=c.checked;refresh()};const color=el('input');color.type='color';color.value=s.color;color.onchange=()=>{s.color=color.value;refresh()};const name=el('button',s.name);name.classList.add('xpsName');name.setAttribute('aria-label',s.name);name.onclick=()=>{active=d;refresh()};name.ondblclick=()=>{const inp=el('input');inp.value=s.name;name.replaceWith(inp);inp.focus();inp.select();let canceled=false;inp.onkeydown=e=>{if(e.key==='Escape'){canceled=true;inp.blur()}if(e.key==='Enter')inp.blur()};inp.onblur=()=>{if(!canceled&&inp.value.trim())s.name=inp.value.trim();refresh();if(manage)manager()};};box.append(c,color,name);if(!legend)pbOrderRow(box,d,moveXPS);if(manage){const del=el('button','Remove');del.onclick=()=>{data=data.filter(x=>x.sample!==d);samples.delete(d);refresh();manager()};box.append(del)}return box;}
function manager(){$('manageList').replaceChildren(...[...samples.keys()].map(s=>row(s,true)));}
function refresh(){const regs=list();if(!regs.includes(region))region=regs[0]||'';$('regions').replaceChildren(...regs.map(r=>{const b=el('button',r);b.setAttribute('role','tab');b.setAttribute('aria-selected',String(r===region&&!combined&&$('layout').value!=='regions'));b.onclick=()=>{region=r;combined=false;if($('layout').value==='regions')$('layout').value='overlay';$('xmin').value=$('xmax').value='';refresh()};return b}));$('combine').setAttribute('aria-pressed',String(combined||$('layout').value==='regions'));const relevant=[...samples.keys()].filter(s=>data.some(d=>d.sample===s&&(combined||$('layout').value==='regions'||d.region===region)));$('samples').replaceChildren(...relevant.filter(s=>samples.get(s).name.toLowerCase().includes($('search').value.toLowerCase())).map(s=>row(s)));$('legend').replaceChildren(...relevant.filter(s=>samples.get(s).visible).map(s=>row(s,false,true)));let ref=$('reference').value;$('reference').replaceChildren(el('option','No reference'),...relevant.map(s=>{let o=el('option',samples.get(s).name);o.value=s;return o}));$('reference').options[0].value='';if(relevant.includes(ref))$('reference').value=ref;if(document.querySelector('[data-xps-tab=Analysis][aria-selected=true]')&&!$('reference').value&&relevant.length)$('reference').selectedIndex=1;syncRatioOptions();$('manage').textContent='Manage ('+samples.size+')';syncSliders();syncComponents();render();}
function bounds(a){let lo=Infinity,hi=-Infinity;for(const x of a)if(Number.isFinite(x)){lo=Math.min(lo,x);hi=Math.max(hi,x)}return [lo,hi];}

// Sliders operate on the selected region's actual energy coverage, not a fixed survey range.
function energyExtent(){let lo=Infinity,hi=-Infinity;for(const d of rowsFor(region))for(const a of d.rows){const x=a[d.b];if(Number.isFinite(x)){lo=Math.min(lo,x);hi=Math.max(hi,x)}}return [lo,hi]}
function syncSliders(){
 const [lo,hi]=energyExtent(),multi=combined||$('layout').value==='regions',valid=Number.isFinite(lo)&&hi>lo&&!multi;
 for(const id of ['xmin','xmax']){
  const s=$(id+'Slider'),n=$(id);s.disabled=n.disabled=!valid;
  if(valid){s.min=lo;s.max=hi;s.step='any';s.value=n.value===''?(id==='xmin'?lo:hi):Number(n.value);}
 }
 $('resetRange').disabled=!valid;
 $('rangeNote').textContent=multi?'Each region uses its own full energy range.':valid?'Clear a numeric field for Auto.':'Import visible spectra to set the range.';
 for(const id of ['font','axisFont','line'])$(id+'Slider').value=$(id).value;
}
function editEnergy(id,fromSlider=false){const prior=maps.map(m=>({...m}));
 const [lo,hi]=energyExtent(),n=$(id),other=$(id==='xmin'?'xmax':'xmin');
 if(!Number.isFinite(lo)||hi<=lo)return;
 if(fromSlider)n.value=Number($(id+'Slider').value).toFixed(4).replace(/\.?0+$/,'');
 if(n.value!==''){
  const gap=Math.min(.01,(hi-lo)/2),bound=other.value===''?(id==='xmin'?hi:lo):Number(other.value);
  const x=Number(n.value);
  if(!Number.isFinite(x))return;
  const v=id==='xmin'?Math.min(Math.max(lo,x),bound-gap):Math.max(Math.min(hi,x),bound+gap);
  n.value=String(Number(v.toFixed(8)));
 }
 resetViews();if(!$("autoRangeY").checked)for(const m of prior){const l=$("xmin").value===""?m.full[0]:Number($("xmin").value),h=$("xmax").value===""?m.full[1]:Number($("xmax").value);if(h>l)panelViews.set(m.key,[l,h,m.ymin,m.ymax]);}syncSliders();schedule();
}

function curves(r,only=null){
 const peers=rowsFor(r).map(prepared),mode=$('norm').value,stack=$('layout').value==='stack',signal=$('signal').value;
 const ref=data.find(d=>d.region===r&&d.sample===$('reference').value)||rowsFor(r)[0];
 const refDen=ref?factor(prepared(ref),'peak'):NaN;
 const factors=peers.map(p=>mode==='refpeak'?refDen:factor(p,mode));
 const valid=factors.filter(v=>Number.isFinite(v)&&v>1e-12),universal=$('normScope').value==='universal'&&mode!=='refpeak';
 const groups=peers.map((p,i)=>{
 if(!Number.isFinite(factors[i])||factors[i]<=1e-12){warnings.add(p.d.sample+' / '+r+': normalization unavailable; spectrum omitted.');return null;}
 const den=universal?Math.max(...valid):factors[i],baseline=$('subtract').checked&&p.bg?p.bg:p.x.map(()=>0);
 if($('subtract').checked&&!p.bg)warnings.add(p.d.sample+' / '+r+': no background; measured intensity retained.');
 const raw=subtract(p.raw,baseline),[lo,hi]=bounds(raw||[]),base=mode==='minmax'?lo:0;
 const transform=v=>v.map((y,i)=>Number.isFinite(y)&&Number.isFinite(baseline[i])?(y-baseline[i]-base)/den:null);
 return {...p,den,base,baseline,transform,span:(hi-lo)/den};
 }).filter(g=>g&&(only===null||g.d.sample===only));
 const span=Math.max(1e-12,...groups.map(g=>Number.isFinite(g.span)?g.span:0));
 const result=groups.flatMap((g,index)=>{
 const offset=stack?(groups.length-1-index)*Number($('offset').value)*span:0,arr=[];
 const add=(c,values,kind=c.type,extra={})=>{if(!values)return;arr.push({d:g.d,name:c.name,type:kind,j:c.j,base:g.base,div:g.den,offset,x:g.x,y:values.map(v=>Number.isFinite(v)?v+offset:null),baseline:g.baseline,...extra});};
 for(const c of g.cols){const raw=g.d.rows.map(v=>v[c.j]);
 if(c.type==='raw'&&(signal==='both'||signal==='raw'))add(c,g.transform(raw));
 if(c.type==='envelope'&&(signal==='both'||signal==='fit'))add(c,g.transform(raw));
 if(c.type==='background'&&$('background').checked)add(c,g.transform(raw));
 if(c.type==='components'&&($('components').checked||$('fill').checked)){
 const values=!g.includes&&g.bg?raw.map((v,i)=>Number.isFinite(v)&&Number.isFinite(g.bg[i])?v+g.bg[i]:null):raw;
 const fillBase=$('fillTo').value==='bg'&&g.bg?g.transform(g.bg).map(v=>Number.isFinite(v)?v+offset:null):g.x.map(()=>offset);
 add(c,g.transform(values),c.type,{fillBase,outline:$('components').checked});}
 }
 if($('residual').checked&&g.fit){const res=subtract(g.raw,g.fit).map(v=>Number.isFinite(v)?v/g.den:null),f=g.transform(g.fit),[lo,hi]=bounds(f),[,rmax]=bounds(res);const shift=lo-rmax-.04*(hi-lo||1);add({name:'Residual (measured − fit)',j:null},res.map(v=>Number.isFinite(v)?v+shift:null),'residual',{residualShift:shift,sourceResidual:subtract(g.raw,g.fit)});}
 if($('annotations').checked&&g.fit){const f=g.transform(g.fit);for(const q of arr)q.labels=[];const first=arr.find(q=>q.type==='envelope')||arr[0];if(first)first.labels=g.d.components.filter(p=>p.position!==''&&Number.isFinite(Number(p.position))).map(p=>{let i=0;for(let j=1;j<g.x.length;j++)if(Math.abs(g.x[j]-Number(p.position))<Math.abs(g.x[i]-Number(p.position)))i=j;return {x:Number(p.position),y:f[i]+offset,name:p.name};});}
 return arr;});
 const arranged=stack&&$('evenStack').checked?evenSpacing(result,Number($('offset').value)):result;
 for(const q of arranged){const shift=manualOffsets.get(JSON.stringify([r,q.d.sample]))||0;if(!shift)continue;q.y=q.y.map(v=>Number.isFinite(v)?v+shift:null);if(q.fillBase)q.fillBase=q.fillBase.map(v=>Number.isFinite(v)?v+shift:null);for(const p of q.labels||[])p.y+=shift;q.offset+=shift;}return arranged;
}
function evenSpacing(curves,gap){
 const groups=new Map();for(const q of curves){const key=q.d.sample;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(q);}
 const sets=[...groups.values()].map(qs=>{let lo=Infinity,hi=-Infinity;for(const q of qs){for(const v of q.y)if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}for(const v of q.fillBase||[])if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}}return {qs,lo,hi};}).filter(g=>Number.isFinite(g.lo)&&Number.isFinite(g.hi));
 const span=Math.max(1e-12,...sets.map(g=>g.hi-g.lo)),pitch=span*(1+Math.max(0,gap));
 sets.forEach((g,i)=>{const shift=(sets.length-1-i)*pitch-g.lo;for(const q of g.qs){q.y=q.y.map(v=>Number.isFinite(v)?v+shift:null);if(q.fillBase)q.fillBase=q.fillBase.map(v=>Number.isFinite(v)?v+shift:null);for(const p of q.labels||[])p.y+=shift;q.offset+=shift;}});
 return curves;
}
const manualOffsets=new Map();let curveDrag=null;
let gridPreference=2,fitEverything=false;
function panelGrid(n,cols){n=Math.max(1,n);cols=Math.max(1,Math.min(n,Math.round(cols)||1));return {cols,rows:Math.ceil(n/cols)};}
const axisStyle={x:{Spacing:0,Decimals:1,Title:'',Labels:true,Ticks:true,Line:true,Caption:true},y:{Spacing:0,Decimals:0,Title:'',Labels:true,Ticks:true,Line:true,Caption:true}};
let selectedAxis=null,tickWarnings=new Set();
function majorTicks(lo,hi,spacing,target){
 const span=hi-lo;if(!(span>0&&Number.isFinite(span)))return [];
 let step=Number(spacing),fallback=false;
 if(!(step>0)||span/step>200){fallback=step>0;const rough=span/Math.max(2,target),power=10**Math.floor(Math.log10(rough)),q=rough/power;step=power*(q<=1?1:q<=2?2:q<=2.5?2.5:q<=5?5:10);}
 if(fallback)tickWarnings.add('Requested tick spacing is too small; automatic spacing used.');
 if(!(step>0&&Number.isFinite(step)))return [];
 const first=Math.ceil(lo/step-1e-10),last=Math.floor(hi/step+1e-10),out=[];
 for(let i=0;i<Math.min(201,last-first+1);i++){const v=(first+i)*step;if(Number.isFinite(v))out.push(Math.abs(v)<step*1e-9?0:v);}
 return out;
}
const panelViews=new Map(),history=[],future=[];
let navTool='',drag=null,wheelTime=0;
const panelKey=(r,s)=>JSON.stringify([r,s]);
const snapshot=()=>JSON.stringify([...panelViews]);
function restore(v){panelViews.clear();for(const [k,a] of JSON.parse(v))panelViews.set(k,a);schedule();}
function remember(){const s=snapshot();if(history.at(-1)!==s)history.push(s);if(history.length>80)history.shift();future.length=0;}
function resetViews(){panelViews.clear();history.length=0;future.length=0;}
function numeric(v){return v===null||v===undefined||String(v).trim()===''?NaN:Number(v);}
function maxPosition(d){let best=-Infinity,x=NaN;for(const row of d.rows){if(Number.isFinite(row[d.b+1])&&row[d.b+1]>best){best=row[d.b+1];x=row[d.b];}}return x;}
function fitEntries(d){return $('peakMethod').value==='max'?[{name:'Measured maximum',position:maxPosition(d),fwhm:'',area:'',shape:''}]:d.components;}
function syncRatioOptions(){const names=[...new Set(data.filter(d=>combined||$('layout').value==='regions'||d.region===region).flatMap(d=>d.components.map(p=>p.name)))];for(const id of ['ratioA','ratioB']){const e=$(id),old=e.value;e.replaceChildren(new Option('None',''),...names.map(n=>new Option(n,n)));if(names.includes(old))e.value=old;}}
function referenceFor(r){const matches=data.filter(d=>d.region===r&&d.sample===$('reference').value);return matches.length===1?matches[0]:null;}
function deltaFor(p,ref){const matches=ref?fitEntries(ref).filter(z=>z.name===p.name):[];const x=numeric(p.position),y=matches.length===1?numeric(matches[0].position):NaN;return Number.isFinite(x)&&Number.isFinite(y)?(x-y).toFixed(3):'';}
function updatePeakAnalysis(regs){peakRows=[];for(const r of regs){const ref=referenceFor(r);for(const d of data.filter(d=>d.region===r&&($('includeHidden').checked||samples.get(d.sample)?.visible))){const values=d.components.map(p=>numeric(p.area)),total=values.length&&values.every(v=>Number.isFinite(v)&&v>=0)?values.reduce((a,b)=>a+b,0):NaN;const a=d.components.filter(p=>p.name===$('ratioA').value),b=d.components.filter(p=>p.name===$('ratioB').value),ratio=a.length===1&&b.length===1&&numeric(a[0].area)>=0&&numeric(b[0].area)>0?(numeric(a[0].area)/numeric(b[0].area)).toPrecision(5):'';for(const p of fitEntries(d)){let area=numeric(p.area);peakRows.push([samples.get(d.sample).name,r,p.name,p.position,p.fwhm,p.area,p.shape,deltaFor(p,ref),total>0&&Number.isFinite(area)?(100*area/total).toFixed(2):'',ratio]);}}}
 $('analysisNote').textContent=$('reference').value?'ΔBE = sample − reference; unmatched or ambiguous components are blank.':'Select a reference sample to calculate shifts.';
 const signature=JSON.stringify(peakRows);if($('results').dataset.signature!==signature){$('results').dataset.signature=signature;$('results').replaceChildren(...peakRows.map(a=>{let tr=el('tr');tr.append(...a.map(v=>el('td',v)));tr.tabIndex=0;const open=()=>{const body=$('peakDetailsBody');body.replaceChildren(...['Sample','Region','Component','Position (eV)','FWHM (eV)','Area (source)','Line shape','Shift (eV)','Area %','Area ratio'].map((k,i)=>el('p',k+': '+(a[i]??'—'))));$('peakDetails').showModal();};tr.ondblclick=open;tr.onkeydown=e=>{if(e.key==='Enter')open()};return tr;}));}}
function drawReferencePeaks(ctx,r,s,X,Y,top,bottom,lo,hi,curves){
 const ref=referenceFor(r);if(!ref||xpsTab!=='Analysis')return;
 ctx.save();
 if($('referenceLines').checked){
  ctx.strokeStyle='#777';ctx.lineWidth=1;ctx.setLineDash([5,4]);
  for(const p of fitEntries(ref)){const x=numeric(p.position);if(x>=lo&&x<=hi){ctx.beginPath();ctx.moveTo(X(x),top);ctx.lineTo(X(x),bottom);ctx.stroke();}}
 }
 if($('shiftLabels').checked){
  const stacked=$('layout').value==='stack';let line=0;
  ctx.font='11px Arial';ctx.textAlign='left';ctx.setLineDash([2,3]);ctx.lineWidth=1;
  for(const d of data.filter(d=>d.region===r&&samples.get(d.sample)?.visible&&(s===null||d.sample===s))){
   const ys=curves.filter(q=>q.d===d).flatMap(q=>q.y),[low,high]=bounds(ys);
   if(!Number.isFinite(low)||!Number.isFinite(high))continue;
   const y1=stacked?Math.max(top,Y(high)):top,y2=stacked?Math.min(bottom,Y(low)):bottom;
   if(y2<=y1)continue;
   ctx.strokeStyle=ctx.fillStyle=samples.get(d.sample).color;
   for(const p of fitEntries(d)){
    const x=numeric(p.position),delta=deltaFor(p,ref);
    if(delta===''||x<lo||x>hi)continue;
    ctx.beginPath();ctx.moveTo(X(x),y1);ctx.lineTo(X(x),y2);ctx.stroke();
    if(Number(delta)!==0){const yy=stacked?Math.min(y2-2,y1+12):top+14+(line++%Math.max(1,Math.floor((bottom-top-14)/13)))*13;ctx.fillText('Δ '+delta+' eV',X(x)+3,yy);}
   }
  }
 }
 ctx.restore();
}
function curveLegendSeries(c){const by=new Map();for(const q of c){const id=q.d.sample;if(q.type!=='raw'&&q.type!=='envelope')continue;if(!by.has(id)||q.type==='raw')by.set(id,{name:samples.get(id).name,color:samples.get(id).color,points:q.x.map((x,i)=>[x,q.y[i]])});}return [...by.values()];}
 function xpsCurveLegend(g,m,c){return PBCurveLegend.objects(g,curveLegendSeries(c),[m.xmin,m.xmax,m.ymin,m.ymax],{l:m.left,r:m.right,t:m.top,b:m.bottom},$('reverse').checked);}
 function render(exporting=false){
 const canvas=$('canvas'),ctx=canvas.getContext('2d'),mode=$('layout').value,allRegions=combined||mode==='regions',regs=allRegions?list():region?[region]:[];
 const panels=regs.flatMap(r=>mode==='samples'?[...new Set(rowsFor(r).map(d=>d.sample))].map(s=>({r,s})): [{r,s:null}]);
 const requestedW=Math.max(300,Math.min(3000,Number($('gw').value)||1300)),requestedH=Math.max(220,Math.min(2000,Number($('gh').value)||500));
 const auto=$('autofit').checked&&!exporting,available=$('plotViewport').clientWidth;
 const multi=allRegions||mode==='samples',n=Math.max(1,panels.length),grid=panelGrid(n,multi?gridPreference:1),cols=grid.cols,nrows=grid.rows;
 $('panelGridOptions').hidden=!multi;$('panelCols').max=n;$('panelRows').max=n;$('panelCols').value=cols;$('panelRows').value=nrows;$('panelCount').textContent=panels.length+' panels · '+cols+' columns × '+nrows+' rows';
 $('evenRow').hidden=mode!=='stack';$('scrollStackRow').hidden=mode!=='stack';
 const manual=Number($('graph').dataset.pbManualHeight)||0,baseW=auto?Math.max(300,available):requestedW;
 const w=Math.max(baseW,multi?cols*230:300),baseH=manual||Math.round(baseW*requestedH/requestedW);
 const count=mode==='stack'?Math.max(1,rowsFor(region).length):1;
 const extended=mode==='stack'&&$('scrollStack').checked&&!fitEverything;
 const panelH=extended?Math.max(baseH,Math.ceil(count*90*(1+Number($('offset').value)))):fitEverything?Math.max(155,Math.floor(baseH/nrows)):auto?Math.max(250,manual?Math.floor((manual-4)/nrows):Math.round(baseW*requestedH/requestedW)):requestedH;
 const h=panelH*nrows; if(!exporting){const g=$('graph');g.style.setProperty('--xps-canvas-height',h+'px');}const dpr=Math.min(2,Math.sqrt(12000000/(w*h)),30000/h,30000/w);
 logicalW=w;logicalH=h;if(canvas.style.width!==w+'px')canvas.style.width=w+'px';if(canvas.style.height!==h+'px')canvas.style.height=h+'px';const bw=Math.max(1,Math.round(w*dpr)),bh=Math.max(1,Math.round(h*dpr));if(canvas.width!==bw)canvas.width=bw;if(canvas.height!==bh)canvas.height=bh;ctx.setTransform(bw/w,0,0,bh/h,0,0);ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.fillStyle='#20242a';ctx.font=(Number($('font').value)||20)+'px Arial';view=[];maps=[];peakRows=[];warnings=new Set();tickWarnings=new Set();$('tickNotice').textContent='';$('normNotice').textContent='';$('offsetValue').textContent=$('offset').value;
 if(!panels.length){ctx.textAlign='center';ctx.fillText('Import CasaXPS text files to begin',w/2,h/2);$('results').replaceChildren();return;}
 panels.forEach(({r,s},idx)=>{const c=curves(r,s);view.push(...c);const pw=w/cols,ox=idx%cols*pw,oy=Math.floor(idx/cols)*panelH,f=Number($('font').value)||14,af=Number($('axisFont').value)||16;let [xmin,xmax]=bounds(c.flatMap(q=>q.x)),[ymin,ymax]=bounds(c.flatMap(q=>q.y));if(!allRegions){if($('xmin').value!=='')xmin=Number($('xmin').value);if($('xmax').value!=='')xmax=Number($('xmax').value);}if(!(xmax>xmin)){xmin=0;xmax=1;}if($('autoRangeY').checked){let yy=bounds(c.flatMap(q=>q.y.filter((v,i)=>q.x[i]>=xmin&&q.x[i]<=xmax)));if(yy.every(Number.isFinite))[ymin,ymax]=yy;}if(!(ymax>ymin)){ymin=0;ymax=1;}const pad=(ymax-ymin)*.05;ymin-=pad;ymax+=pad;
 const key=panelKey(r,s),full=[xmin,xmax,ymin,ymax],stored=panelViews.get(key);if(stored)[xmin,xmax,ymin,ymax]=stored;
 const fmt=(v,id)=>v.toFixed(Math.max(0,Math.min(6,Math.round(Number(axisStyle[id[0]].Decimals)||0)))),fx=v=>fmt(v,'xDecimals'),fy=v=>fmt(v,'yDecimals');ctx.font=f+'px Arial';
 const left=ox+Math.max(55,Math.max(ctx.measureText(fy(ymax)).width,ctx.measureText(fy(ymin)).width)+af+f+10),right=ox+pw-Math.max(12,ctx.measureText(fx(xmax)).width/2+6,ctx.measureText(fx(xmin)).width/2+6),top=oy+af*2,bottom=oy+panelH-f-af-18;
 if(right<=left||bottom<=top)return;const X=x=>left+(($('reverse').checked?xmax-x:x-xmin)/(xmax-xmin))*(right-left),Y=y=>bottom-(y-ymin)/(ymax-ymin)*(bottom-top);maps.push({key,r,s,left,right,top,bottom,xmin,xmax,ymin,ymax,full});
 ctx.textAlign='center';ctx.fillStyle='#222';ctx.fillText(s===null?r:r+' · '+samples.get(s).name,(left+right)/2,oy+f*1.25,Math.max(20,right-left));ctx.strokeStyle='#222';ctx.lineWidth=1;
 const ax=axisStyle.x,ay=axisStyle.y;
 const xt=majorTicks(xmin,xmax,ax.Spacing,Math.max(2,Math.min(7,Math.floor((right-left)/Math.max(55,ctx.measureText(fx(xmax)).width+16))))),yt=majorTicks(ymin,ymax,ay.Spacing,5);
 const segment=(x1,y1,x2,y2)=>{ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();};
 if($('grid').checked){ctx.strokeStyle='#ddd';for(const x of xt)segment(X(x),top,X(x),bottom);for(const y of yt)segment(left,Y(y),right,Y(y));}
 ctx.strokeStyle='#222';ctx.fillStyle='#222';
 if(ax.Line)segment(left,bottom,right,bottom);
 if(ay.Line)segment(left,top,left,bottom);
 for(const x of xt){if(ax.Ticks)segment(X(x),bottom,X(x),bottom+5);if(ax.Labels){ctx.textAlign='center';ctx.fillText(fx(x),X(x),bottom+f+7);}}
 for(const y of yt){if(ay.Ticks)segment(left-5,Y(y),left,Y(y));if(ay.Labels){ctx.textAlign='right';ctx.fillText(fy(y),left-8,Y(y)+f*.3);}}
 ctx.font=af+'px Arial';ctx.textAlign='center';
 if(ax.Caption)ctx.fillText(ax.Title||'Binding energy (eV)',(left+right)/2,bottom+f+af+7);
 if(ay.Caption){ctx.save();ctx.translate(ox+af,(top+bottom)/2);ctx.rotate(-Math.PI/2);ctx.fillText(ay.Title||($('norm').value==='none'?$('unit').value:'Normalized intensity')+(mode==='stack'&&$('evenStack').checked?' (offset)':''),0,0);ctx.restore();}
 if(!exporting&&selectedAxis?.key===key){ctx.strokeStyle='#557EBD';ctx.setLineDash([3,3]);if(selectedAxis.axis==='x')ctx.strokeRect(left,bottom-5,right-left,f+af+14);else ctx.strokeRect(ox+2,top,left-ox+4,bottom-top);ctx.setLineDash([]);}
 ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();const shared=$('scheme').value==='shared'||$('scheme').value==='auto'&&new Set(c.map(q=>q.d.sample)).size===1;
 const ordered=[...c].sort((a,b)=>['background','components','residual','envelope','raw'].indexOf(a.type)-['background','components','residual','envelope','raw'].indexOf(b.type));
 if($('fill').checked)for(const q of ordered.filter(q=>q.type==='components')){ctx.fillStyle=colorFor(q,shared);ctx.globalAlpha=Number($('fillAlpha').value);for(let i=1;i<q.x.length;i++){if(![q.y[i-1],q.y[i],q.fillBase[i-1],q.fillBase[i]].every(Number.isFinite))continue;ctx.beginPath();ctx.moveTo(X(q.x[i-1]),Y(q.fillBase[i-1]));ctx.lineTo(X(q.x[i-1]),Y(q.y[i-1]));ctx.lineTo(X(q.x[i]),Y(q.y[i]));ctx.lineTo(X(q.x[i]),Y(q.fillBase[i]));ctx.closePath();ctx.fill();}ctx.globalAlpha=1;}
 for(const q of ordered){if(q.type==='components'&&!q.outline)continue;ctx.strokeStyle=ctx.fillStyle=colorFor(q,shared);ctx.lineWidth=q.type==='background'?Number($('bgWidth').value):q.type==='components'?Number($('compWidth').value):q.type==='residual'?.7:Number($('line').value)||1.5;if(!exporting&&$('highlight').checked&&q.d.sample===active&&q.type==='raw')ctx.lineWidth+=1.5;
 ctx.setLineDash(q.type==='background'?({solid:[],dash:[6,4],dot:[1,3],dashdot:[6,3,1,3]}[$('bgStyle').value]):[]);
 if(q.type==='raw'&&$('markers').checked){ctx.lineWidth=Number($('markerEdge').value)||.8;const skip=Math.max(1,Math.floor(q.x.length/Math.max(1,(right-left)/2)));for(let i=0;i<q.x.length;i+=skip){if(!Number.isFinite(q.y[i]))continue;ctx.beginPath();ctx.arc(X(q.x[i]),Y(q.y[i]),Number($('markerSize').value)||2,0,Math.PI*2);if($('hollow').checked)ctx.stroke();else ctx.fill();}}
 else{ctx.beginPath();let started=false;for(let i=0;i<q.x.length;i++){if(!Number.isFinite(q.y[i])){started=false;continue;}const x=X(q.x[i]),y=Y(q.y[i]);if(started)ctx.lineTo(x,y);else ctx.moveTo(x,y);started=true;}ctx.stroke();}}
 ctx.setLineDash([]);ctx.font=Math.max(10,f*.6)+'px Arial';ctx.fillStyle='#222';ctx.textAlign='left';for(const q of c)for(const p of q.labels||[]){if(!Number.isFinite(p.y))continue;ctx.save();ctx.translate(X(p.x),Y(p.y)-5);ctx.rotate(-.8);ctx.fillText(p.name+' '+p.x.toFixed(2),0,0);ctx.restore();}
 drawReferencePeaks(ctx,r,s,X,Y,top,bottom,xmin,xmax,c);const lm=maps.at(-1);PBCurveLegend.draw(ctx,xpsCurveLegend(ctx,lm,c),[xmin,xmax,ymin,ymax],{l:left,r:right,t:top,b:bottom},$('reverse').checked);ctx.restore();ctx.setLineDash([]);
 });$('tickNotice').textContent=[...tickWarnings].join(' ');$('normNotice').textContent=[...warnings].join(' • ');updatePeakAnalysis(regs);if(drag?.box&&drag.end&&!exporting){const a=drag.start,b=drag.end;ctx.strokeStyle='#557EBD';ctx.fillStyle='#557EBD22';ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);}
}
$('add').onclick=()=>$('files').click();$('files').onchange=async()=>{let good=0,errors=[];for(const f of $('files').files){try{let parsed=parseCasa(await f.text(),f.name);if(data.some(d=>d.file===f.name)&&!confirm('Keep another copy of '+f.name+'?'))continue;for(const d of parsed){if(!samples.has(d.sample))samples.set(d.sample,{name:d.sample,visible:true,color:palettes[$('palette').value][samples.size%palettes[$('palette').value].length]});data.push(d);good++;}}catch(e){errors.push(f.name+': '+e.message);}}$('files').value='';refresh();status(good+' region blocks imported. '+errors.join('; '));};
$('search').oninput=refresh;$('reference').onchange=()=>render();$('all').onclick=()=>{for(const s of samples.values())s.visible=true;refresh()};$('none').onclick=()=>{for(const s of samples.values())s.visible=false;refresh()};$('combine').onclick=()=>{if($('layout').value==='regions'){$('layout').value='overlay';combined=false}else combined=!combined;refresh()};$('manage').onclick=()=>{manager();$('manager').showModal()};$('closeManager').onclick=()=>$('manager').close();
for(const id of ['norm','offset','reverse','background','components','highlight','grid','gw','gh','signal','markers','fill','residual','annotations','normScope','normComponent','normLo','normHi','subtract','scheme','hollow','markerSize','markerEdge','bgWidth','bgStyle','compWidth','fillTo','fillAlpha'])$(id).addEventListener('input',()=>{if(['norm','offset','signal','background','components','fill','residual','normScope','normComponent','normLo','normHi','subtract'].includes(id))resetViews();schedule()});
$('unit').onchange=()=>{resetViews();syncComponents();render()};
$('palette').onchange=()=>{const p=palettes[$('palette').value];let i=0;for(const s of samples.values())s.color=p[i++%p.length];refresh()};
$('layout').onchange=()=>{combined=false;fitEverything=false;resetViews();refresh()};
$('panelCols').onchange=()=>{gridPreference=Math.max(1,Math.round(Number($('panelCols').value)||1));schedule()};
$('panelRows').onchange=()=>{const n=Math.max(1,Number($('panelCols').max)||1),r=Math.max(1,Math.round(Number($('panelRows').value)||1));gridPreference=Math.ceil(n/r);schedule()};
$('evenStack').onchange=()=>{resetViews();schedule()};
$('scrollStack').onchange=()=>{fitEverything=false;resetViews();schedule()};
$('fitAll').onclick=()=>{fitEverything=true;$('scrollStack').checked=false;panelViews.clear();$('xmin').value=$('xmax').value='';$('autofit').checked=true;syncSliders();$('plotViewport').scrollTop=0;$('plotViewport').scrollLeft=0;schedule()};
$('autofit').onchange=()=>{try{localStorage.setItem('plotbench.xps.autofit',String($('autofit').checked))}catch{}render()};
try{$('autofit').checked=localStorage.getItem('plotbench.xps.autofit')!=='false'}catch{}
const schedule=()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;render()})};
let lastSize='';new ResizeObserver(()=>{const v=$('plotViewport').clientWidth+'|'+($('graph').dataset.pbManualHeight||'');if(v!==lastSize){lastSize=v;schedule()}}).observe($('plotViewport'));
new MutationObserver(schedule).observe($('graph'),{attributes:true,attributeFilter:['data-pb-manual-height']});
$('graph').addEventListener('pb-resize-reset',schedule);
for(const id of ['xmin','xmax']){
 $(id+'Slider').addEventListener('input',()=>editEnergy(id,true));
 $(id).addEventListener('change',()=>editEnergy(id));
}
for(const id of ['font','axisFont','line']){
 const n=$(id),s=$(id+'Slider');
 s.addEventListener('input',()=>{n.value=s.value;schedule()});
 n.addEventListener('change',()=>{const v=Number(n.value);n.value=n.value!==''&&Number.isFinite(v)?Math.max(Number(s.min),Math.min(Number(s.max),v)):s.value;s.value=n.value;schedule()});
}
$('home').onclick=$('resetRange').onclick=()=>{remember();panelViews.clear();$('xmin').value=$('xmax').value='';syncSliders();render();};
$('back').onclick=()=>{if(history.length){future.push(snapshot());restore(history.pop());}};
$('forward').onclick=()=>{if(future.length){history.push(snapshot());restore(future.pop());}};
for(const name of ['pan','zoom'])$(name).onclick=()=>{navTool=navTool===name?'':name;for(const n of ['pan','zoom'])$(n).setAttribute('aria-pressed',String(navTool===n));$('canvas').style.cursor=navTool==='pan'?'grab':navTool==='zoom'?'crosshair':'';};
$('zoomHelp').onclick=()=>alert('Ctrl + wheel: cursor-centred X/Y zoom. Alt + wheel: Y only. Ordinary wheel: scroll; when Y is zoomed it pans intensity first. Middle/right drag or Pan: move view. Box zoom: drag a rectangle. Link panel zoom: same eV interval within the same region; equivalent fractional zoom for different elements. Home resets all views.');
const cv=$('canvas');
function point(e){const b=cv.getBoundingClientRect();return {x:(e.clientX-b.left)*logicalW/b.width,y:(e.clientY-b.top)*logicalH/b.height};}
function hit(p){return maps.find(m=>p.x>=m.left&&p.x<=m.right&&p.y>=m.top&&p.y<=m.bottom);}
const range=m=>[m.xmin,m.xmax,m.ymin,m.ymax];
function applyView(m,next,axes='xy',targets=maps){
 const old=range(m);
 if(!next.every(Number.isFinite)||next[1]-next[0]<1e-10||next[3]-next[2]<1e-10)return;
 panelViews.set(m.key,next);
 if(!$('linkZoom').checked)return;
 for(const t of targets){if(t.key===m.key)continue;const a=range(t),v=a.slice();
 for(const i of [0,2]){if(i===0&&!axes.includes('x')||i===2&&!axes.includes('y'))continue;
 if(i===0&&t.r===m.r){v[0]=next[0];v[1]=next[1];}
 else{const span=old[i+1]-old[i],ts=a[i+1]-a[i];v[i]=a[i]+(next[i]-old[i])/span*ts;v[i+1]=a[i]+(next[i+1]-old[i])/span*ts;}}
 if(v.every(Number.isFinite)&&v[1]>v[0]&&v[3]>v[2])panelViews.set(t.key,v);
 }
}
cv.addEventListener('wheel',e=>{const p=point(e),m=hit(p);if(!m)return;
 if(e.ctrlKey||e.altKey){e.preventDefault();const now=performance.now();if(now-wheelTime>350)remember();wheelTime=now;const a=range(m),k=Math.exp(Math.max(-300,Math.min(300,e.deltaY))*.002),px=(p.x-m.left)/(m.right-m.left),py=(m.bottom-p.y)/(m.bottom-m.top),ax=a[0]+($('reverse').checked?1-px:px)*(a[1]-a[0]),ay=a[2]+py*(a[3]-a[2]);const next=[e.altKey?a[0]:ax+(a[0]-ax)*k,e.altKey?a[1]:ax+(a[1]-ax)*k,ay+(a[2]-ay)*k,ay+(a[3]-ay)*k];applyView(m,next,e.altKey?'y':'xy');schedule();}
 else if(!e.shiftKey){const a=range(m),f=m.full,span=a[3]-a[2];if(span<f[3]-f[2]&&span>0){const low=Math.max(f[2],Math.min(f[3]-span,a[2]-e.deltaY*span/Math.max(1,m.bottom-m.top)));if(Math.abs(low-a[2])>1e-10){e.preventDefault();const now=performance.now();if(now-wheelTime>350)remember();wheelTime=now;applyView(m,[a[0],a[1],low,low+span],'y');schedule();}}}
},{passive:false});
function axisHit(p){
 for(const m of maps){const f=Number($('font').value)||14,af=Number($('axisFont').value)||16;
 if(p.x>=m.left-8&&p.x<=m.right+8&&p.y>=m.bottom-4&&p.y<=m.bottom+f+af+18){const dy=p.y-m.bottom;return {key:m.key,axis:'x',part:dy<=2?'Line':dy<=7?'Ticks':dy<=f+8?'Labels':'Caption'};}
 if(p.y>=m.top&&p.y<=m.bottom&&p.x<m.left+4&&p.x>=m.left-150){const dx=m.left-p.x;return {key:m.key,axis:'y',part:dx<=2?'Line':dx<=7?'Ticks':dx<=Math.max(35,m.left-((Number($('axisFont').value)||16)*2))?'Labels':'Caption'};}}
 return null;
}
function loadAxisDialog(){for(const a of ['x','y'])for(const [k,v] of Object.entries(axisStyle[a])){const n=$(a+k);if(typeof v==='boolean')n.checked=v;else n.value=k==='Decimals'?v:v||'';} }
function openAxes(a){loadAxisDialog();$('axisDialog').showModal();$(a+'Spacing').focus();}
$('axisSettings').onclick=()=>openAxes('x');
$('axisCancel').onclick=()=>$('axisDialog').close();
$('axisApply').onclick=()=>{for(const a of ['x','y'])for(const k of Object.keys(axisStyle[a])){const n=$(a+k);axisStyle[a][k]=n.type==='checkbox'?n.checked:k==='Spacing'?Math.max(0,Number(n.value)||0):k==='Decimals'?Math.max(0,Math.min(6,Math.round(Number(n.value)||0))):n.value.trim();}$('axisDialog').close();schedule();};
for(const a of ['x','y'])$(a+'Reset').onclick=()=>{for(const k of Object.keys(axisStyle[a])){const n=$(a+k);if(n.type==='checkbox')n.checked=true;else n.value=k==='Decimals'?(a==='x'?1:0):'';}};
function closeAxisMenu(){$('axisMenu').hidden=true;}
cv.addEventListener('dblclick',e=>{const a=axisHit(point(e));if(a){e.preventDefault();openAxes(a.axis);}});
cv.addEventListener('contextmenu',e=>{e.preventDefault();const a=axisHit(point(e));if(!a)return;const menu=$('axisMenu');menu.replaceChildren();for(const [k,t] of [['Labels','Numerical labels'],['Ticks','Tick marks'],['Caption','Axis title'],['Line','Axis line']]){const b=el('button',(axisStyle[a.axis][k]?'✓ ':'□ ')+t);b.setAttribute('role','menuitem');b.onclick=()=>{axisStyle[a.axis][k]=!axisStyle[a.axis][k];closeAxisMenu();schedule();};menu.append(b);}const b=el('button','Axis settings…');b.onclick=()=>{closeAxisMenu();openAxes(a.axis);};menu.append(b);menu.hidden=false;menu.style.left=Math.max(8,Math.min(e.clientX,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(e.clientY,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button').focus();});
document.addEventListener('pointerdown',e=>{if(!$('axisMenu').contains(e.target))closeAxisMenu();if(e.target!==cv&&selectedAxis){selectedAxis=null;schedule();}});
window.addEventListener('keydown',e=>{if(e.key==='Escape'){closeAxisMenu();selectedAxis=null;schedule();}if(e.key==='Delete'&&selectedAxis&&!e.target.closest?.('input,textarea,select,[contenteditable]')&&!$('axisDialog').open){e.preventDefault();axisStyle[selectedAxis.axis][selectedAxis.part]=false;selectedAxis=null;schedule();}});

$('resetCurveOffsets').onclick=()=>{manualOffsets.clear();panelViews.clear();schedule()};
$('dragCurves').onchange=()=>{if($('dragCurves').checked){navTool='';for(const n of ['pan','zoom'])$(n).setAttribute('aria-pressed','false');}cv.style.cursor=$('dragCurves').checked?'ns-resize':''};
cv.addEventListener('pointerdown',e=>{if(e.button===0&&$('dragCurves').checked&&!navTool){const p=point(e),m=hit(p);if(!m)return;const x=m.xmin+($('reverse').checked?1-(p.x-m.left)/(m.right-m.left):(p.x-m.left)/(m.right-m.left))*(m.xmax-m.xmin);let best=null,dist=Infinity;for(const q of view){if(q.d.region!==m.r||m.s!==null&&q.d.sample!==m.s||!['raw','envelope'].includes(q.type))continue;let i=0;for(let k=1;k<q.x.length;k++)if(Math.abs(q.x[k]-x)<Math.abs(q.x[i]-x))i=k;if(!Number.isFinite(q.y[i]))continue;const py=m.bottom-(q.y[i]-m.ymin)/(m.ymax-m.ymin)*(m.bottom-m.top),d=Math.abs(py-p.y);if(d<dist){dist=d;best=q;}}if(!best||dist>24)return;const key=JSON.stringify([m.r,best.d.sample]);curveDrag={key,y:p.y,base:manualOffsets.get(key)||0,m,prior:panelViews.get(m.key)};panelViews.set(m.key,range(m));active=best.d.sample;cv.setPointerCapture(e.pointerId);e.preventDefault();schedule();return;}const p=point(e),axis=axisHit(p);if(axis){if(e.button===0&&!navTool){selectedAxis=axis;schedule();}return;}const m=hit(p);if(!m||!(e.button===1||e.button===2||e.button===0&&navTool))return;e.preventDefault();remember();drag={m,start:p,end:p,box:e.button===0&&navTool==='zoom',targets:maps.slice(),original:snapshot()};cv.setPointerCapture(e.pointerId);});
cv.addEventListener('pointermove',e=>{if(curveDrag){const d=curveDrag,p=point(e);manualOffsets.set(d.key,d.base+(d.y-p.y)*(d.m.ymax-d.m.ymin)/(d.m.bottom-d.m.top));schedule();return;}if(!drag)return;const p=point(e),m=drag.m,a=range(m);drag.end={x:Math.max(m.left,Math.min(m.right,p.x)),y:Math.max(m.top,Math.min(m.bottom,p.y))};if(!drag.box){const dx=(p.x-drag.start.x)/(m.right-m.left)*(a[1]-a[0])*($('reverse').checked?1:-1),dy=(p.y-drag.start.y)/(m.bottom-m.top)*(a[3]-a[2]);applyView(m,[a[0]+dx,a[1]+dx,a[2]+dy,a[3]+dy],'xy',drag.targets);}schedule();});
cv.addEventListener('pointerup',()=>{if(curveDrag){const d=curveDrag;curveDrag=null;if(d.prior)panelViews.set(d.m.key,d.prior);else panelViews.delete(d.m.key);refresh();return;}if(!drag)return;const d=drag;drag=null;if(d.box&&Math.abs(d.end.x-d.start.x)>6&&Math.abs(d.end.y-d.start.y)>6){const m=d.m,x=p=>m.xmin+($('reverse').checked?1-(p.x-m.left)/(m.right-m.left):(p.x-m.left)/(m.right-m.left))*(m.xmax-m.xmin),y=p=>m.ymin+(m.bottom-p.y)/(m.bottom-m.top)*(m.ymax-m.ymin);const xx=[x(d.start),x(d.end)].sort((a,b)=>a-b),yy=[y(d.start),y(d.end)].sort((a,b)=>a-b);applyView(m,[...xx,...yy],'xy',d.targets);}schedule();});
function cancelCurveDrag(){if(!curveDrag)return;const d=curveDrag;manualOffsets.set(d.key,d.base);if(d.prior)panelViews.set(d.m.key,d.prior);else panelViews.delete(d.m.key);curveDrag=null;schedule();}
cv.addEventListener('pointercancel',()=>{cancelCurveDrag();if(drag){restore(drag.original);drag=null;schedule();}});
window.addEventListener('keydown',e=>{if(e.key==='Escape')cancelCurveDrag();if(e.key==='Escape'&&drag){restore(drag.original);drag=null;schedule();}});

$('canvas').onmousemove=e=>{const b=$('canvas').getBoundingClientRect(),x=(e.clientX-b.left)*logicalW/b.width,y=(e.clientY-b.top)*logicalH/b.height;const m=maps.find(m=>x>=m.left&&x<=m.right&&y>=m.top&&y<=m.bottom);if(m){let p=(x-m.left)/(m.right-m.left);$('cursor').textContent=(m.xmin+($('reverse').checked?1-p:p)*(m.xmax-m.xmin)).toFixed(3)+' eV';}};
$('png').onclick=()=>{render(true);$('canvas').toBlob(b=>{if(b)save('XPS.png',b);});render();};
$('csv').onclick=()=>{let rows=[['source file','sample','region','BE_eV','channel','unit','source value','normalization baseline','background subtracted value','normalization divisor','display offset','residual displacement','displayed value']];for(const q of view)for(let i=0;i<q.x.length;i++)rows.push([q.d.file,samples.get(q.d.sample).name,q.d.region,q.x[i],q.name,$('unit').value,q.j===null?q.sourceResidual[i]:q.d.rows[i][q.j],q.type==='residual'?0:q.base,q.type==='residual'?0:q.baseline[i],q.div,q.offset,q.residualShift||0,q.y[i]]);save('XPS-processed.csv',new Blob([csv(rows)],{type:'text/csv'}));};
$('peaks').onclick=()=>save('XPS-peaks.csv',new Blob([csv([['sample','region','component','position_eV','FWHM_eV','area_source','line shape','shift_eV','component_area_percent','area_ratio'],...peakRows])],{type:'text/csv'}));
let tipTimer,tipTarget,tipNode;

/* Export the exact numeric view, without re-fitting CasaXPS data. */
function originPeakObjects(m,c){
 const out=[],ref=referenceFor(m.r),span=m.ymax-m.ymin,dy=span/(m.bottom-m.top),dx=(m.xmax-m.xmin)/(m.right-m.left)*($('reverse').checked?-1:1);
 const inside=x=>Number.isFinite(x)&&x>=m.xmin&&x<=m.xmax;
 const text=(x,y,t,color,rotation=0)=>out.push({kind:'text',x,y,text:String(t).replace(/[\x00-\x1f]/g,' ').slice(0,512),color,rotation});
 if($('annotations').checked)for(const q of c)for(const p of q.labels||[])if(inside(p.x)&&Number.isFinite(p.y)&&p.y>=m.ymin&&p.y<=m.ymax)text(p.x,p.y+5*dy,p.name+' '+p.x.toFixed(2),'#222222',46);
 if(!ref||xpsTab!=='Analysis')return out;
 if($('referenceLines').checked)for(const p of fitEntries(ref)){const x=numeric(p.position);if(inside(x))out.push({kind:'line',x,y:m.ymin,y2:m.ymax,color:'#777777',style:'dash'});}
 if($('shiftLabels').checked){
  const stacked=$('layout').value==='stack';let line=0;
  for(const d of data.filter(d=>d.region===m.r&&samples.get(d.sample)?.visible&&(m.s===null||d.sample===m.s))){
   const [low,high]=bounds(c.filter(q=>q.d===d).flatMap(q=>q.y));
   if(!Number.isFinite(low)||!Number.isFinite(high))continue;
   const hi=stacked?Math.min(m.ymax,high):m.ymax,lo=stacked?Math.max(m.ymin,low):m.ymin;
   if(hi<=lo)continue;
   const color=samples.get(d.sample).color;
   for(const p of fitEntries(d)){const x=numeric(p.position),delta=deltaFor(p,ref);if(delta===''||!inside(x))continue;
    out.push({kind:'line',x,y:lo,y2:hi,color,style:'dot'});
    if(Number(delta)!==0){const y=stacked?Math.max(lo+2*dy,hi-12*dy):m.ymax-(14+(line++%Math.max(1,Math.floor((m.bottom-m.top-14)/13)))*13)*dy;text(x+3*dx,y,'Δ '+delta+' eV',color);}
   }
  }
 }
 return out;
}
function originXPSPayload(){
 render();
 const flat=[],panels=[],notes=[];
 const clean=v=>String(v??'').replace(/[\x00-\x1f]/g,' ').slice(0,512);
 const val=v=>Number.isFinite(v)?v:null;
 const axes=(key,min,max,title)=>({min,max,title:clean(axisStyle[key].Title||title),step:axisStyle[key].Spacing||0,showTitle:axisStyle[key].Caption,numbers:axisStyle[key].Labels,marks:axisStyle[key].Ticks,line:axisStyle[key].Line});
 for(const m of maps){
  const c=view.filter(q=>q.d.region===m.r&&(m.s===null||q.d.sample===m.s));
  const shared=$('scheme').value==='shared'||$('scheme').value==='auto'&&new Set(c.map(q=>q.d.sample)).size===1;
  const order=['components','background','envelope','raw','residual'];
  const indices=[];
  for(const q of [...c].sort((a,b)=>[...samples.keys()].indexOf(a.d.sample)-[...samples.keys()].indexOf(b.d.sample)||order.indexOf(a.type)-order.indexOf(b.type))){
   if(!q.y.some(Number.isFinite))continue;
   const source=q.j===null?q.sourceResidual:q.d.rows.map(row=>row[q.j]);
   const pairs=ys=>q.x.map((x,i)=>[x,val(ys[i])]);
   const name=clean(samples.get(q.d.sample).name);
   const channel=clean(q.name);
   const width=q.type==='background'?Number($('bgWidth').value):q.type==='components'?Number($('compWidth').value):q.type==='residual'?.7:Number($('line').value)||1.5;
   indices.push(flat.length);
   flat.push({name,label:clean(name+' · '+channel),sample:name,region:clean(q.d.region),channel,source:clean(q.d.file),kind:q.type,color:colorFor(q,shared),width,offset:q.offset,fill:q.type==='components'&&$('fill').checked,fillBase:q.type==='components'&&$('fill').checked?pairs(q.fillBase):null,fillAlpha:Number($('fillAlpha').value),hollow:$('hollow').checked,dash:q.type==='background'?$('bgStyle').value:'solid',markers:q.type==='raw'&&$('markers').checked,markerSize:Number($('markerSize').value)||2,raw:pairs(source),processed:pairs(q.y.map(v=>Number.isFinite(v)?v-q.offset-(q.residualShift||0):null)),display:pairs(q.y)});
  }
  if(indices.length)panels.push({title:clean('XPS - '+m.r+(m.s===null?'':' - '+samples.get(m.s).name)),indices,legendMode:PBCurveLegend.mode(),annotations:[...originPeakObjects(m,c),...xpsCurveLegend($('canvas').getContext('2d'),m,c)],region:clean(m.r),shared,stacked:$('layout').value==='stack',aspectRatio:Math.max(.1,Math.min(10,(m.right-m.left)/(m.bottom-m.top))),font:Number($('font').value)||14,axisFont:Number($('axisFont').value)||16,reverse:$('reverse').checked,grid:$('grid').checked,axes:{x:axes('x',m.xmin,m.xmax,'Binding energy (eV)'),y:axes('y',m.ymin,m.ymax,($('norm').value==='none'?$('unit').value:'Normalized intensity')+($('layout').value==='stack'?' (offset)':''))}});
 }
 if(!flat.length)throw Error('Load and show at least one XPS curve first.');
 if(flat.length>50)throw Error('Origin export supports up to 50 displayed curves at a time. Hide some samples/components or select a single region.');
 if(flat.reduce((n,c)=>n+c.raw.length+c.processed.length+c.display.length+(c.fillBase?.length||0),0)>2000000)throw Error('Export exceeds two million XY pairs. Export fewer curves.');
 if($('fill').checked)notes.push('Components export with individual fill references.');
 if($('annotations').checked||$('referenceLines').checked||$('shiftLabels').checked)notes.push('Visible peak labels and reference markers export as editable Origin objects.');
 return {schema:'plotbench.graph.v1',module:'XPS',exportRevision:28,curves:flat,panels,notes};
}
let originXPSBusy=false;
function openOriginXPS(){
 let payload;try{payload=originXPSPayload()}catch(e){status(e.message);return}
 const d=$('originXPSDialog'),out=$('originXPSStatus'),release='https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/';
 $('originXPSCount').textContent=payload.panels.length+' graph(s), '+payload.curves.length+' editable curve(s). '+payload.notes.join(' ');
 const buttons=['originXPSLocal','originXPSCheck','originXPSNative','originXPSNativeCheck'].map($);
 const show=m=>out.textContent=m;
 function bridge(type,result,data,timeout){return new Promise((resolve,reject)=>{const id=crypto.randomUUID();const listener=e=>{if(e.source!==window||e.origin!==location.origin||e.data?.type!==result||e.data.id!==id)return;clearTimeout(timer);window.removeEventListener('message',listener);resolve(e.data)};const timer=setTimeout(()=>{window.removeEventListener('message',listener);reject(Error('Extension not detected or no response. Check Origin before retrying an export.'))},timeout);window.addEventListener('message',listener);window.postMessage({type,id,...data},location.origin)})}
 async function run(fn){if(originXPSBusy)return;originXPSBusy=true;buttons.forEach(b=>b.disabled=true);try{await fn()}catch(e){show(e.message)}finally{originXPSBusy=false;buttons.forEach(b=>b.disabled=false)}}
 $('originXPSLocal').onclick=()=>run(async()=>{show('Connecting / awaiting local approval…');const r=await PBLocalOrigin.send(payload);show(r.message||'Export complete.')});
 $('originXPSCheck').onclick=()=>run(async()=>{show('Checking local connector…');await PBLocalOrigin.connect(28);show('Local connector ready: XPS r28.')});
 $('originXPSNativeCheck').onclick=()=>run(async()=>{show('Checking extension…');await bridge('PB_CONNECT_HELLO','PB_CONNECT_HELLO_RESULT',{},1500);show('Checking native connector…');const r=await bridge('PB_CONNECT_CHECK','PB_CONNECT_CHECK_RESULT',{},60000);show(r.message||'No status received.')});
 $('originXPSNative').onclick=()=>run(async()=>{show('Checking extension…');await bridge('PB_CONNECT_HELLO','PB_CONNECT_HELLO_RESULT',{},1500);show('Checking native host version…');const ready=await bridge('PB_CONNECT_CHECK','PB_CONNECT_CHECK_RESULT',{},60000);if(!ready.ok||!String(ready.message).includes('XPS r28'))throw Error('Update the installed native host to 2.4 beta / XPS r28.');show('Waiting for export approval…');const r=await bridge('PB_CONNECT_EXPORT','PB_CONNECT_RESULT',{payload},240000);show(r.message||'No status received.')});
 $('originXPSPackage').onclick=()=>save('XPS.pbplot',new Blob([JSON.stringify(payload)],{type:'application/json'}));
 $('originXPSClose').onclick=()=>{if(!originXPSBusy)d.close()};
 d.oncancel=e=>{if(originXPSBusy)e.preventDefault()};
 show(originXPSBusy?'Export in progress.':'Open the updated portable connector or use the official Chrome extension.');
 if(!d.open)d.showModal();
}
$('originExport').onclick=$('sideOriginExport').onclick=openOriginXPS;
function clearTip(){clearTimeout(tipTimer);tipTarget=null;tipNode?.remove();tipNode=null;}
document.addEventListener('pointerover',e=>{const b=e.target.closest?.('.xpsName');if(!b||b===tipTarget)return;clearTip();tipTarget=b;tipTimer=setTimeout(()=>{if(!b.isConnected||tipTarget!==b)return;tipNode=el('div',b.textContent);tipNode.className='xpsTooltip';document.body.append(tipNode);const r=b.getBoundingClientRect();tipNode.style.left=Math.max(8,Math.min(r.left,innerWidth-tipNode.offsetWidth-8))+'px';tipNode.style.top=(r.bottom+tipNode.offsetHeight+8<innerHeight?r.bottom+6:Math.max(8,r.top-tipNode.offsetHeight-6))+'px';},1000)});
document.addEventListener('pointerout',e=>{if(tipTarget?.contains(e.target)&&!tipTarget.contains(e.relatedTarget))clearTip()});
for(const event of ['pointerdown','scroll','keydown'])document.addEventListener(event,clearTip,true);window.addEventListener('blur',clearTip);
window.addEventListener('beforeunload',e=>{if(data.length){e.preventDefault();e.returnValue='';}});refresh();

function ensureAnalysisReference(){if(!$('reference').value&&$('reference').options.length>1)$('reference').selectedIndex=1;}
function reflowXPS(){schedule();requestAnimationFrame(()=>{const viewport=$('plotViewport');viewport.scrollLeft=0;viewport.scrollTop=0;schedule()});}
function showXpsTab(t){
 const changed=xpsTab!==t;xpsTab=t;
 for(const k of ['Data','Analysis','Style','Export'])$('xps'+k).hidden=k!==t;
 for(const b of document.querySelectorAll('[data-xps-tab]'))b.setAttribute('aria-selected',String(b.dataset.xpsTab===t));
 if(changed||t!=='Analysis')toggleAnalysis(false);
 if(t==='Analysis')ensureAnalysisReference();
 reflowXPS();
}
function toggleAnalysis(show){
 show=!!show&&xpsTab==='Analysis';
 $('lossPanel').hidden=!show;
 document.querySelector('.workspace').classList.toggle('xpsAnalysisOpen',show);
 $('showAnalysis').textContent=show?'Hide analysis table':'Show analysis table';
 $('showAnalysis').setAttribute('aria-expanded',String(show));
 reflowXPS();
}
for(const b of document.querySelectorAll('[data-xps-tab]'))b.onclick=()=>showXpsTab(b.dataset.xpsTab);
$('openAnalysis').onclick=()=>showXpsTab('Analysis');$('showAnalysis').onclick=()=>toggleAnalysis($('lossPanel').hidden);$('hideAnalysis').onclick=()=>toggleAnalysis(false);
for(const id of ['peakMethod','referenceLines','shiftLabels','includeHidden','ratioA','ratioB'])$(id).onchange=schedule;
for(const [a,b] of [['analysisCSV','peaks'],['railCSV','peaks'],['sidePeaks','peaks'],['sidePNG','png'],['sideCSV','csv'],['jumpAxis','axisSettings']])$(a).onclick=()=>$(b).click();
$('jumpStyle').onclick=()=>document.querySelector('.xpsSecondary').scrollIntoView({block:'start'});$('closePeakDetails').onclick=()=>$('peakDetails').close();
showXpsTab('Data');

$('rescaleRangeY').onclick=()=>{for(const m of maps){const cs=view.filter(q=>q.d.region===m.r&&(m.s===null||q.d.sample===m.s)),[l,h]=bounds(cs.flatMap(q=>q.y.filter((v,i)=>q.x[i]>=m.xmin&&q.x[i]<=m.xmax)));if(Number.isFinite(l)&&h>=l){const p=(h-l||1)*.05;panelViews.set(m.key,[m.xmin,m.xmax,l-p,h+p]);}}schedule();};$('autoRangeY').onchange=()=>{if($('autoRangeY').checked)$('rescaleRangeY').click();};

for(const id of ['pbCurveLegend','pbCurveLegendSize','pbCurveLegendX','pbCurveLegendY'])document.getElementById(id).addEventListener('input',()=>schedule());
PBProject.register('xps',{hasData:()=>data.length>0,validate:p=>!!p&&Array.isArray(p.data)&&p.samples instanceof Map&&p.data.every(d=>d&&Array.isArray(d.rows)&&Array.isArray(d.components)&&p.samples.has(d.sample)),capture:()=>({data,samples,region,combined,active,axisStyle,manualOffsets,panelViews,gridPreference,fitEverything,tab:document.querySelector('[data-xps-tab][aria-selected=true]')?.dataset.xpsTab||'Data',analysisOpen:!$('lossPanel').hidden}),restore:(p,controls)=>{data=p.data;samples=p.samples;region=p.region||'';combined=!!p.combined;active=p.active||'';Object.assign(axisStyle,p.axisStyle||{});manualOffsets.clear();for(const [k,v] of p.manualOffsets||[])manualOffsets.set(k,v);panelViews.clear();for(const [k,v] of p.panelViews||[])panelViews.set(k,v);gridPreference=p.gridPreference||2;fitEverything=!!p.fitEverything;history.length=future.length=0;controls();refresh();controls();syncSliders();showXpsTab(p.tab||'Data');toggleAnalysis(false);render();}});
}
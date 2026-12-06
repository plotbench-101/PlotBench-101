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
let data=[],samples=new Map(),region='',combined=false,active='',view=[],peakRows=[],maps=[],logicalW=1300,logicalH=500,resizeFrame=0;
const palette=['#2766a9','#c65336','#20866b','#8656a5','#b18422','#388a9c','#a54273','#536372'];
function status(s){$('status').textContent=s;}
function save(name,blob){const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function csv(rows){return rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\n');}
function list(){return [...new Set(data.map(d=>d.region))];}
function rowsFor(r){return data.filter(d=>d.region===r&&samples.get(d.sample).visible);}
function row(d,manage=false){const s=samples.get(d),box=el('div');box.className='sample'+(active===d?' selected':'');const c=el('input');c.type='checkbox';c.checked=s.visible;c.setAttribute('aria-label','Show '+d);c.onchange=()=>{s.visible=c.checked;refresh()};const color=el('input');color.type='color';color.value=s.color;color.onchange=()=>{s.color=color.value;refresh()};const name=el('button',s.name);name.classList.add('xpsName');name.setAttribute('aria-label',s.name);name.onclick=()=>{active=d;refresh()};name.ondblclick=()=>{const v=prompt('Sample display name',s.name);if(v?.trim()){s.name=v.trim();refresh()}};box.append(c,color,name);if(manage){const del=el('button','Remove');del.onclick=()=>{data=data.filter(x=>x.sample!==d);samples.delete(d);refresh();manager()};box.append(del)}return box;}
function manager(){$('manageList').replaceChildren(...[...samples.keys()].map(s=>row(s,true)));}
function refresh(){const regs=list();if(!regs.includes(region))region=regs[0]||'';$('regions').replaceChildren(...regs.map(r=>{const b=el('button',r);b.setAttribute('role','tab');b.setAttribute('aria-selected',String(r===region&&!combined&&$('layout').value!=='regions'));b.onclick=()=>{region=r;combined=false;if($('layout').value==='regions')$('layout').value='overlay';$('xmin').value=$('xmax').value='';refresh()};return b}));$('combine').setAttribute('aria-pressed',String(combined||$('layout').value==='regions'));const relevant=[...samples.keys()].filter(s=>data.some(d=>d.sample===s&&(combined||$('layout').value==='regions'||d.region===region)));$('samples').replaceChildren(...relevant.filter(s=>samples.get(s).name.toLowerCase().includes($('search').value.toLowerCase())).map(s=>row(s)));$('legend').replaceChildren(...relevant.filter(s=>samples.get(s).visible).map(s=>row(s)));let ref=$('reference').value;$('reference').replaceChildren(el('option','No reference'),...[...samples.keys()].map(s=>{let o=el('option',samples.get(s).name);o.value=s;return o}));$('reference').options[0].value='';if(samples.has(ref))$('reference').value=ref;$('manage').textContent='Manage ('+samples.size+')';syncSliders();render();}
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
 for(const id of ['font','line'])$(id+'Slider').value=$(id).value;
}
function editEnergy(id,fromSlider=false){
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
 syncSliders();schedule();
}

function curves(r,only=null){const ds=rowsFor(r).filter(d=>only===null||d.sample===only),u=$('unit').value,norm=$('norm').value,stack=$('layout').value==='stack';const groups=ds.map(d=>{const start=u==='CPS'?d.b+1:d.k+1,end=u==='CPS'?d.headers.length:d.b;const raw=d.rows.map(a=>a[start]),[lo,hi]=bounds(raw),base=norm==='minmax'?lo:0,div=(norm==='max'?Math.max(Math.abs(lo),Math.abs(hi)):norm==='minmax'?hi-lo:1)||1;return {d,start,end,base,div,span:(hi-lo)/div}});const span=Math.max(1e-12,...groups.map(g=>g.span));return groups.flatMap((g,index)=>{let a=[];for(let j=g.start;j<g.end;j++){const name=g.d.headers[j];if(!name)continue;const type=j===g.start?'raw':/background/i.test(name)?'background':/envelope/i.test(name)?'envelope':'components';if(!$(type).checked)continue;const offset=stack?(groups.length-1-index)*Number($('offset').value)*span:0;a.push({d:g.d,name,type,j,base:g.base,div:g.div,offset,x:g.d.rows.map(v=>v[g.d.b]),y:g.d.rows.map(v=>v[j]===null?null:(v[j]-g.base)/g.div+offset)});}return a;});}
function render(exporting=false){
 const canvas=$('canvas'),ctx=canvas.getContext('2d'),mode=$('layout').value,allRegions=combined||mode==='regions',regs=allRegions?list():region?[region]:[];
 const panels=regs.flatMap(r=>mode==='samples'?[...new Set(rowsFor(r).map(d=>d.sample))].map(s=>({r,s})): [{r,s:null}]);
 const requestedW=Math.max(300,Math.min(3000,Number($('gw').value)||1300)),requestedH=Math.max(220,Math.min(2000,Number($('gh').value)||500));
 const auto=$('autofit').checked&&!exporting,available=$('plotViewport').clientWidth;
 const w=auto?Math.max(300,available):requestedW,cols=allRegions&&mode!=='samples'&&w>=760?Math.min(2,Math.max(1,panels.length)):1;
 const nrows=Math.max(1,Math.ceil(panels.length/cols)),manual=Number($('graph').dataset.pbManualHeight)||0;
 const panelH=auto?Math.max(250,manual?Math.floor((manual-4)/nrows):Math.round(w*requestedH/requestedW)):requestedH;
 const h=panelH*nrows,dpr=Math.min(2,Math.sqrt(12000000/(w*h)),30000/h,30000/w);
 logicalW=w;logicalH=h;canvas.style.width=w+'px';canvas.style.height=h+'px';canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));ctx.scale(canvas.width/w,canvas.height/h);ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.fillStyle='#20242a';ctx.font=(Number($('font').value)||20)+'px Arial';view=[];maps=[];peakRows=[];$('offsetValue').textContent=$('offset').value;
 if(!panels.length){ctx.textAlign='center';ctx.fillText('Import CasaXPS text files to begin',w/2,h/2);$('results').replaceChildren();return;}
 panels.forEach(({r,s},idx)=>{const c=curves(r,s);view.push(...c);const pw=w/cols,ox=idx%cols*pw,oy=Math.floor(idx/cols)*panelH,f=Number($('font').value)||20;let [xmin,xmax]=bounds(c.flatMap(q=>q.x)),[ymin,ymax]=bounds(c.flatMap(q=>q.y));if(!allRegions){if($('xmin').value!=='')xmin=Number($('xmin').value);if($('xmax').value!=='')xmax=Number($('xmax').value);}if(!(xmax>xmin)){xmin=0;xmax=1;}if(!(ymax>ymin)){ymin=0;ymax=1;}const pad=(ymax-ymin)*.05;ymin-=pad;ymax+=pad;
 const fmt=v=>Math.abs(v)>=1e5||Math.abs(v)>0&&Math.abs(v)<.001?v.toExponential(2):Number(v.toPrecision(5)).toString();ctx.font=f+'px Arial';const left=ox+Math.max(80,ctx.measureText(fmt(ymax)).width+f*2.7),right=ox+pw-20,top=oy+f*2,bottom=oy+panelH-f*3.2;
 if(right<=left||bottom<=top)return;const X=x=>left+(($('reverse').checked?xmax-x:x-xmin)/(xmax-xmin))*(right-left),Y=y=>bottom-(y-ymin)/(ymax-ymin)*(bottom-top);maps.push({left,right,top,bottom,xmin,xmax});
 ctx.textAlign='center';ctx.fillStyle='#222';ctx.fillText(s===null?r:r+' · '+samples.get(s).name,(left+right)/2,oy+f*1.25,Math.max(20,right-left));ctx.strokeStyle='#222';ctx.lineWidth=1;ctx.strokeRect(left,top,right-left,bottom-top);
 for(let i=0;i<=5;i++){let x=xmin+(xmax-xmin)*i/5,y=ymin+(ymax-ymin)*i/5;ctx.fillStyle='#222';ctx.textAlign='center';ctx.fillText(fmt(x),X(x),bottom+f*1.25);ctx.textAlign='right';ctx.fillText(fmt(y),left-8,Y(y)+f*.3);if($('grid').checked){ctx.strokeStyle='#ddd';ctx.beginPath();ctx.moveTo(X(x),top);ctx.lineTo(X(x),bottom);ctx.moveTo(left,Y(y));ctx.lineTo(right,Y(y));ctx.stroke();}}
 ctx.textAlign='center';ctx.fillText('Binding energy (eV)',(left+right)/2,bottom+f*2.55);ctx.save();ctx.translate(ox+f, (top+bottom)/2);ctx.rotate(-Math.PI/2);ctx.fillText($('norm').value==='none'?$('unit').value:'Normalized intensity',0,0);ctx.restore();
 ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();for(const q of c){ctx.strokeStyle=samples.get(q.d.sample).color;ctx.lineWidth=Number($('line').value)||1.5;if(!exporting&&$('highlight').checked&&q.d.sample===active&&q.type==='raw')ctx.lineWidth+=2;ctx.setLineDash(q.type==='background'?[5,4]:q.type==='components'?[2,3]:q.type==='envelope'?[10,3]:[]);ctx.beginPath();let started=false;for(let i=0;i<q.x.length;i++){if(!Number.isFinite(q.y[i])){started=false;continue;}const x=X(q.x[i]),y=Y(q.y[i]);if(started)ctx.lineTo(x,y);else ctx.moveTo(x,y);started=true;}ctx.stroke();}ctx.restore();ctx.setLineDash([]);
 for(const d of rowsFor(r).filter(d=>s===null||d.sample===s)){let ref=rowsFor(r).find(a=>a.sample===$('reference').value);for(const p of d.components){const matches=ref?.components.filter(z=>z.name===p.name)||[],v=matches.length===1&&p.position!==''&&matches[0].position!==''?Number(p.position)-Number(matches[0].position):null;peakRows.push([samples.get(d.sample).name,r,p.name,p.position,p.fwhm,p.area,p.shape,Number.isFinite(v)?v.toFixed(3):'']);}if(!d.components.length){const maxPos=a=>{let best=-Infinity,x=null;for(const row of a.rows)if(Number.isFinite(row[a.b+1])&&row[a.b+1]>best){best=row[a.b+1];x=row[a.b];}return x;};let x=maxPos(d),rx=ref?maxPos(ref):null;peakRows.push([samples.get(d.sample).name,r,'Measured maximum (not fit)',x,'','','',rx===null?'':(x-rx).toFixed(3)]);}}
 });$('results').replaceChildren(...peakRows.map(a=>{let tr=el('tr');tr.append(...a.map(v=>el('td',v)));return tr;}));
}
$('add').onclick=()=>$('files').click();$('files').onchange=async()=>{let good=0,errors=[];for(const f of $('files').files){try{let parsed=parseCasa(await f.text(),f.name);if(data.some(d=>d.file===f.name)&&!confirm('Keep another copy of '+f.name+'?'))continue;for(const d of parsed){if(!samples.has(d.sample))samples.set(d.sample,{name:d.sample,visible:true,color:palette[samples.size%palette.length]});data.push(d);good++;}}catch(e){errors.push(f.name+': '+e.message);}}$('files').value='';refresh();status(good+' region blocks imported. '+errors.join('; '));};
$('search').oninput=refresh;$('reference').onchange=()=>render();$('all').onclick=()=>{for(const s of samples.values())s.visible=true;refresh()};$('none').onclick=()=>{for(const s of samples.values())s.visible=false;refresh()};$('combine').onclick=()=>{if($('layout').value==='regions'){$('layout').value='overlay';combined=false}else combined=!combined;refresh()};$('manage').onclick=()=>{manager();$('manager').showModal()};$('closeManager').onclick=()=>$('manager').close();
for(const id of ['norm','offset','unit','reverse','raw','background','envelope','components','highlight','grid','gw','gh'])$(id).addEventListener('input',()=>render());
$('layout').onchange=()=>{combined=false;refresh()};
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
for(const id of ['font','line']){
 const n=$(id),s=$(id+'Slider');
 s.addEventListener('input',()=>{n.value=s.value;schedule()});
 n.addEventListener('change',()=>{const v=Number(n.value);n.value=n.value!==''&&Number.isFinite(v)?Math.max(Number(s.min),Math.min(Number(s.max),v)):s.value;s.value=n.value;schedule()});
}
$('home').onclick=$('resetRange').onclick=()=>{$('xmin').value=$('xmax').value='';syncSliders();render();};
$('canvas').onmousemove=e=>{const b=$('canvas').getBoundingClientRect(),x=(e.clientX-b.left)*logicalW/b.width,y=(e.clientY-b.top)*logicalH/b.height;const m=maps.find(m=>x>=m.left&&x<=m.right&&y>=m.top&&y<=m.bottom);if(m){let p=(x-m.left)/(m.right-m.left);$('cursor').textContent=(m.xmin+($('reverse').checked?1-p:p)*(m.xmax-m.xmin)).toFixed(3)+' eV';}};
$('png').onclick=()=>{render(true);$('canvas').toBlob(b=>{if(b)save('XPS.png',b);});render();};
$('csv').onclick=()=>{let rows=[['source file','sample','region','BE_eV','channel','unit','source value','normalization baseline','normalization divisor','display offset','displayed value']];for(const q of view)for(let i=0;i<q.x.length;i++)rows.push([q.d.file,samples.get(q.d.sample).name,q.d.region,q.x[i],q.name,$('unit').value,q.d.rows[i][q.j],q.base,q.div,q.offset,q.y[i]]);save('XPS-processed.csv',new Blob([csv(rows)],{type:'text/csv'}));};
$('peaks').onclick=()=>save('XPS-peaks.csv',new Blob([csv([['sample','region','component','position_eV','FWHM_eV','area_source','line shape','shift_eV'],...peakRows])],{type:'text/csv'}));
let tipTimer,tipTarget,tipNode;
function clearTip(){clearTimeout(tipTimer);tipTarget=null;tipNode?.remove();tipNode=null;}
document.addEventListener('pointerover',e=>{const b=e.target.closest?.('.xpsName');if(!b||b===tipTarget)return;clearTip();tipTarget=b;tipTimer=setTimeout(()=>{if(!b.isConnected||tipTarget!==b)return;tipNode=el('div',b.textContent);tipNode.className='xpsTooltip';document.body.append(tipNode);const r=b.getBoundingClientRect();tipNode.style.left=Math.max(8,Math.min(r.left,innerWidth-tipNode.offsetWidth-8))+'px';tipNode.style.top=(r.bottom+tipNode.offsetHeight+8<innerHeight?r.bottom+6:Math.max(8,r.top-tipNode.offsetHeight-6))+'px';},1000)});
document.addEventListener('pointerout',e=>{if(tipTarget?.contains(e.target)&&!tipTarget.contains(e.relatedTarget))clearTip()});
for(const event of ['pointerdown','scroll','keydown'])document.addEventListener(event,clearTip,true);window.addEventListener('blur',clearTip);
window.addEventListener('beforeunload',e=>{if(data.length){e.preventDefault();e.returnValue='';}});refresh();
}
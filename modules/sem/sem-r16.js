'use strict';
const C=window.PBSem,$=id=>document.getElementById(id),cv=$('image'),ctx=cv.getContext('2d'),status=t=>$('status').textContent=t;
let samples=[],current=null,tool='select',selected=new Set(),draft=[],drag=null,zoom=1,fftResult=null;
let proposed=null,proposalIndex=0,magPoint=null;
const clone=x=>JSON.parse(JSON.stringify(x));
function snapshot(){return clone({particles:current.particles,roi:current.roi,scale:current.scale,unit:current.unit,bar:current.bar,next:current.next})}
let draftRedo=[];
function syncHistory(){const u=!!current&&(draft.length>0&&(tool==='polygon'||tool==='roi')||current.undo.length>0),r=!!current&&(draftRedo.length>0||(!draft.length&&current.redo.length>0));for(const id of ['undo','undoDraw'])if($(id))$(id).disabled=!u;for(const id of ['redo','redoDraw'])if($(id))$(id).disabled=!r;}
function remember(){draftRedo=[];current.undo.push(snapshot());if(current.undo.length>25)current.undo.shift();current.redo=[]}
function restore(s){Object.assign(current,s);selected.clear();render()}
function history(back){if(!current||drag)return;if(tool==='polygon'||tool==='roi'){if(back&&draft.length){draftRedo.push(draft.pop());draw();return}if(!back&&draftRedo.length){draft.push(draftRedo.pop());draw();return}if(draft.length)return;}let a=back?current.undo:current.redo,b=back?current.redo:current.undo;if(!a.length)return;draftRedo=[];b.push(snapshot());restore(a.pop());status(back?'Last action undone.':'Last action restored.');}
function loadImage(src){return new Promise((ok,no)=>{let i=new Image;i.onload=()=>ok(i);i.onerror=()=>no(Error('Image format not supported by this browser. Convert TIFF to PNG without resizing.'));i.src=src})}
async function makeSample(name,src){let img;
 const bytes=await (await fetch(src)).arrayBuffer(),b=new Uint8Array(bytes);
 const tiff=b.length>=4&&((b[0]===73&&b[1]===73&&(b[2]===42||b[2]===43)&&b[3]===0)||(b[0]===77&&b[1]===77&&b[2]===0&&(b[3]===42||b[3]===43)));
 if(tiff){const decoded=decodeMicroscopyTIFF(bytes);img=decoded.canvas;img.naturalWidth=img.width;img.naturalHeight=img.height;}
 else img=await loadImage(src);if(img.naturalWidth*img.naturalHeight>16000000)throw Error('Image exceeds 16 megapixels. Crop without changing pixel scale.');let c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;let g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0);let rgba=g.getImageData(0,0,c.width,c.height).data,gray=new Float32Array(c.width*c.height);for(let i=0;i<gray.length;i++)gray[i]=(rgba[4*i]*.299+rgba[4*i+1]*.587+rgba[4*i+2]*.114)/255;return {name,src,img,gray,w:c.width,h:c.height,particles:[],roi:null,scale:1,unit:'px',bar:null,next:1,undo:[],redo:[]}}
function read(f){return new Promise((ok,no)=>{let r=new FileReader;r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f)})}
function activate(s){current=s;$('analysisReport').disabled=!s.analysisReport;proposed=null;proposalIndex=0;hideMag();$('known').value=s.bar&&s.unit==='nm'?String(Number((Math.hypot(s.bar[1][0]-s.bar[0][0],s.bar[1][1]-s.bar[0][1])*s.scale).toPrecision(8))):'';$('unit').value='nm';selected.clear();draft=[];draftRedo=[];drag=null;fftResult=null;$('fft').getContext('2d').clearRect(0,0,256,256);$('fftResult').textContent='Select HRTEM FFT and run.';cv.width=s.w;cv.height=s.h;$('empty').hidden=true;fit();render();syncProposal();if(s.unit==='px')autoBar(false)}
function fit(){if(!current)return;zoom=Math.min(16,Math.max(.05,Math.min(($('viewport').clientWidth-10)/current.w,($('viewport').clientHeight-10)/current.h)));$('zoom').value=zoom;resize();$('viewport').scrollLeft=0;$('viewport').scrollTop=0;draw()}
function resize(){if(current){cv.style.width=current.w*zoom+'px';cv.style.height=current.h*zoom+'px';$('zoomReadout').textContent=Math.round(zoom*100)+'%'}}
function wheelZoom(e){
 if(!current||!e.ctrlKey)return;
 e.preventDefault();if(drag)return;
 const viewport=$('viewport'),before=cv.getBoundingClientRect(),v=viewport.getBoundingClientRect();
 const x=Math.max(0,Math.min(current.w,(e.clientX-before.left)/zoom)),y=Math.max(0,Math.min(current.h,(e.clientY-before.top)/zoom));
 const dx=e.clientX-v.left-viewport.clientLeft,dy=e.clientY-v.top-viewport.clientTop;
 const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
 const next=Math.max(.05,Math.min(16,zoom*Math.exp(-delta*.0025)));
 if(Math.abs(next-zoom)<1e-8)return;
 zoom=next;$('zoom').value=zoom;resize();
 const after=cv.getBoundingClientRect();
 viewport.scrollLeft+=after.left+x*zoom-e.clientX;
 viewport.scrollTop+=after.top+y*zoom-e.clientY;
 draw();if(magPoint)magnify([x,y],e);
}
$('viewport').addEventListener('wheel',wheelZoom,{passive:false});
function path(p){ctx.beginPath();p.forEach((v,i)=>i?ctx.lineTo(...v):ctx.moveTo(...v));ctx.closePath()}
function draw(){syncHistory();if(!current)return;let s=current,view=$('view').value;ctx.clearRect(0,0,s.w,s.h);if(view==='Mask'||view==='Labels'){ctx.fillStyle='#151515';ctx.fillRect(0,0,s.w,s.h)}else ctx.drawImage(s.img,0,0);let z=Math.max(.15,zoom);ctx.lineWidth=1.5/z;if(view!=='Original')for(let p of s.particles){let col=selected.has(p.id)?'#ffd75b':p.state==='pending'?'#ff9b43':'#43dbac';ctx.strokeStyle=col;ctx.fillStyle=view==='Mask'?'white':col+(view==='Labels'?'cc':'33');if(p.line){ctx.beginPath();ctx.moveTo(...p.points[0]);ctx.lineTo(...p.points[1]);ctx.stroke();continue}path(p.points);ctx.fill();ctx.stroke();if(p.rod){ctx.strokeStyle='#60baff';ctx.beginPath();ctx.moveTo(...p.rod.a);ctx.lineTo(...p.rod.b);ctx.stroke()}if(p.ring?.inner>0){ctx.strokeStyle='#7ccaff';ctx.setLineDash([4/z,3/z]);ctx.beginPath();ctx.arc(p.ring.cx,p.ring.cy,p.ring.inner/2,0,Math.PI*2);ctx.stroke();ctx.setLineDash([])}if($('ids').checked||view==='Labels'){let m=C.measure(p.points);ctx.font=12/z+'px Arial';ctx.fillStyle='white';ctx.fillText(p.id,m.x,m.y)}}if(s.roi){ctx.strokeStyle='#55baff';ctx.setLineDash([5/z,4/z]);path(s.roi);ctx.stroke();ctx.setLineDash([])}if(s.bar){ctx.strokeStyle='white';ctx.lineWidth=3/z;ctx.beginPath();ctx.moveTo(...s.bar[0]);ctx.lineTo(...s.bar[1]);ctx.stroke()}if(proposed){ctx.strokeStyle='#ffe16b';ctx.lineWidth=2/z;ctx.beginPath();ctx.moveTo(...proposed[0]);ctx.lineTo(...proposed[1]);ctx.stroke();for(const p of proposed){ctx.beginPath();ctx.arc(p[0],p[1],5/z,0,Math.PI*2);ctx.stroke()}}if(draft.length){ctx.strokeStyle='#ffe16b';ctx.lineWidth=2/z;ctx.beginPath();draft.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.stroke()}}
function ringMetrics(p,scale){let r=p.ring;return r?{outer_diameter:r.outer*scale,inner_diameter:r.inner==null?NaN:r.inner*scale,rim_thickness:r.rim==null?NaN:r.rim*scale}:{} }
function metric(p){if(p.rod)return PBRod.metrics(p.rod,current.scale);if(p.line){let length=Math.hypot(p.points[1][0]-p.points[0][0],p.points[1][1]-p.points[0][1])*current.scale;return {length}}return {...C.measure(p.points,current.scale),...PBSemAdvanced.platelet(p.points,current.scale),...ringMetrics(p,current.scale)}}
function fmt(v){return Number.isFinite(v)?Number(v.toPrecision(4)).toString():'—'}
function render(){if(!current)return;draw();$('cal').textContent=current.unit==='px'?'Uncalibrated (px)':fmt(current.scale)+' nm / px';$('samples').replaceChildren(...samples.map(s=>{let b=document.createElement('button');b.textContent=s.name;b.classList.toggle('active',s===current);b.onclick=()=>activate(s);return b}));let a=current.particles.filter(p=>p.state==='accepted'),pending=current.particles.length-a.length;$('counts').textContent=a.length+' accepted · '+pending+' pending · '+selected.size+' selected';$('accept').disabled=!current.particles.some(p=>p.state==='pending'&&selected.has(p.id));$('acceptAll').disabled=!pending;$('acceptAll').textContent='Accept all pending ('+pending+')';let key=$('metric').value,unit=['circularity','aspect_ratio'].includes(key)?'':key==='orientation_deg'?'°':current.unit+(key==='area'?'²':''),vals=a.map(p=>metric(p)[key]).filter(Number.isFinite).sort((a,b)=>a-b);let mean=vals.reduce((s,v)=>s+v,0)/vals.length,sd=vals.length>1?Math.sqrt(vals.reduce((s,v)=>s+(v-mean)**2,0)/(vals.length-1)):NaN;let quant=q=>{let k=(vals.length-1)*q,i=Math.floor(k);return vals[i]+(vals[Math.ceil(k)]-vals[i])*(k-i)};$('stats').textContent='n = '+vals.length+' | Mean '+fmt(mean)+' '+unit+' | SD '+fmt(sd)+' | D10 / D50 / D90 '+[.1,.5,.9].map(q=>fmt(quant(q))).join(' / ');hist(vals,unit);renderRingDistributions(a);renderRodDistributions(a);let table=document.createElement('table'),head=table.insertRow();for(let t of ['ID','State',key]){let h=document.createElement('th');h.textContent=t;head.append(h)}for(let p of current.particles){let tr=table.insertRow();tr.classList.toggle('selected',selected.has(p.id));for(let t of [p.id,p.state,fmt(metric(p)[key])])tr.insertCell().textContent=t;tr.onclick=e=>{select(p,e.ctrlKey||e.shiftKey||e.metaKey);render()};tr.oncontextmenu=e=>{e.preventDefault();if(!selected.has(p.id))select(p,false);menu(e);render()}}$('table').replaceChildren(table)}
function hist(v,unit,c=$('hist'),color='#557ebd'){let g=c.getContext('2d'),w=c.width,h=c.height;g.fillStyle='white';g.fillRect(0,0,w,h);g.fillStyle='#222';g.font='12px Arial';if(!v.length){g.fillText(current?.particles.some(p=>p.state==='accepted')?'No accepted values for this metric':'Accept particles to plot distribution',12,25);return}let lo=v[0],hi=v[v.length-1],bins=hi===lo?1:Math.max(1,Math.min(25,Math.ceil(Math.sqrt(v.length)))),step=(hi-lo||1)/bins,a=new Array(bins).fill(0);v.forEach(x=>a[Math.min(bins-1,Math.floor((x-lo)/step))]++);let max=Math.max(...a),bw=(w-50)/bins;g.fillStyle=color;a.forEach((n,i)=>g.fillRect(35+i*bw,h-30-n/max*(h-45),bw-2,n/max*(h-45)));g.strokeStyle='#222';g.beginPath();g.moveTo(35,10);g.lineTo(35,h-30);g.lineTo(w-10,h-30);g.stroke();g.fillStyle='#222';g.fillText(fmt(lo),35,h-12);g.textAlign='right';g.fillText(fmt(hi)+' '+unit,w-10,h-12);g.textAlign='left'}
function select(p,multi){if(!multi)selected.clear();if(multi&&selected.has(p.id))selected.delete(p.id);else selected.add(p.id)}
function hit(x,y){return [...current.particles].reverse().find(p=>p.line?Math.hypot(x-p.points[0][0],y-p.points[0][1])+Math.hypot(x-p.points[1][0],y-p.points[1][1])-Math.hypot(p.points[1][0]-p.points[0][0],p.points[1][1]-p.points[0][1])<3:C.inside(p.points,x,y))}
function hideMag(){$('magnifier').hidden=true;magPoint=null;if($('dockMag').checked){$('dockText').textContent='Move cursor over image';} }
function paintMagnifier(canvas,p,k,showTrace){
 const g=canvas.getContext('2d'),n=canvas.width,span=n/k,x=p[0],y=p[1],left=x-span/2,top=y-span/2;
 g.fillStyle='#111';g.fillRect(0,0,n,n);g.imageSmoothingEnabled=false;
 const image=showTrace?cv:current.img;
 const sx=Math.max(0,left),sy=Math.max(0,top),ex=Math.min(current.w,left+span),ey=Math.min(current.h,top+span);
 if(ex>sx&&ey>sy)g.drawImage(image,sx,sy,ex-sx,ey-sy,(sx-left)*k,(sy-top)*k,(ex-sx)*k,(ey-sy)*k);
 g.strokeStyle='#59e6b0';g.lineWidth=1;g.beginPath();g.moveTo(n/2,0);g.lineTo(n/2,n);g.moveTo(0,n/2);g.lineTo(n,n/2);g.stroke();
}
function magnify(p,e){
 if(!current)return;magPoint=p;const k=Number($($('dockMag').checked?'dockZoom':'magZoom').value)||8;
 if($('dockMag').checked){
  $('magnifier').hidden=true;paintMagnifier($('dockCanvas'),p,k,true);
  $('dockText').textContent=k+'× · x '+p[0].toFixed(1)+' · y '+p[1].toFixed(1)+' px';return;
 }
 if(tool!=='calibrate')return;
 paintMagnifier($('magCanvas'),p,k,false);
 $('magText').textContent=k+'× · x '+Math.round(p[0])+' · y '+Math.round(p[1])+' px';let m=$('magnifier');m.hidden=false;
 if(e){let left=e.clientX+22,top=e.clientY+22;if(left+m.offsetWidth>innerWidth)left=e.clientX-m.offsetWidth-22;if(top+m.offsetHeight>innerHeight)top=e.clientY-m.offsetHeight-22;m.style.left=Math.max(4,left)+'px';m.style.top=Math.max(4,top)+'px'}
}
function syncProposal(){
 let ids=['barX1','barY1','barX2','barY2'];ids.forEach((id,i)=>{$(id).value=proposed?Number(proposed[Math.floor(i/2)][i%2].toFixed(2)):'';$(id).disabled=!proposed});
 $('confirmBar').disabled=!proposed;$('cancelBar').disabled=!proposed;
 $('barInfo').textContent=proposed?'Proposed length: '+fmt(Math.hypot(proposed[1][0]-proposed[0][0],proposed[1][1]-proposed[0][1]))+' px. Enter printed scale value and confirm.':'No unconfirmed scale bar.';
 draw()
}
function autoBar(next=false){
 if(!current)return;
 if(!current.barCandidates)current.barCandidates=PBScale.candidates(current.gray,current.w,current.h);
 const a=current.barCandidates;if(!a.length){status('No confident scale-bar geometry found. Use Draw scale bar.');return}
 if(next)proposalIndex=(proposalIndex+1)%a.length;else proposalIndex=0;
 proposed=clone(a[proposalIndex].points);syncProposal();status('Scale-bar candidate '+(proposalIndex+1)+' of '+a.length+' — verify endpoints and type the printed value.');
}
function confirmBar(){
 if(!current||!proposed)return;let len=Math.hypot(proposed[1][0]-proposed[0][0],proposed[1][1]-proposed[0][1]),known=Number($('known').value);
 if(!(len>1&&known>0&&Number.isFinite(known)))return status('Enter a positive printed scale-bar length and verify both endpoints.');
 remember();current.scale=known*($('unit').value==='µm'?1000:1)/len;current.unit='nm';current.bar=clone(proposed);proposed=null;syncProposal();hideMag();render();status('Calibration confirmed: '+fmt(current.scale)+' nm / px.');
}
function pos(e){let r=cv.getBoundingClientRect();return [Math.max(0,Math.min(cv.width,(e.clientX-r.left)*cv.width/r.width)),Math.max(0,Math.min(cv.height,(e.clientY-r.top)*cv.height/r.height))]}
function add(points,raw=points,line=false,pixelArea=null){if(points.length<(line?2:3)||(!line&&C.area(points)<5))return status('Draw a larger outline.');if(!line&&current.particles.some(p=>!p.line&&p.points.some(v=>C.inside(points,...v))&&points.some(v=>C.inside(p.points,...v))))status('Possible overlap: review this proposal before accepting.');remember();let id=current.next++;current.particles.push({id,points,raw,state:'pending',line,pixelArea,mode:$('mode').value});selected=new Set([id]);render()}
function reviewTargets(particles,selection,action){
 if(action==='acceptAll')return particles.filter(p=>p.state==='pending').map(p=>p.id);
 return particles.filter(p=>selection.has(p.id)&&(action!=='accept'||p.state==='pending')&&(action!=='pending'||p.state==='accepted')).map(p=>p.id)
}
function action(a){
 if(a==='editRod')return editRod();
 if(a==='subdivide')return openSubdivision();
 if(!current)return status('Import an image first.');
 const ids=new Set(reviewTargets(current.particles,selected,a));
 if(!ids.size)return status(a==='acceptAll'?'No pending particles to accept.':a==='accept'?'Select one or more pending particles, or use Accept all pending.':'No applicable particles selected.');
 remember();
 if(a==='delete')current.particles=current.particles.filter(p=>!ids.has(p.id));
 else for(const p of current.particles)if(ids.has(p.id)){
  if(a==='restore'){p.points=clone(p.raw);p.ring=null;if(p.rawRod)p.rod=clone(p.rawRod)}
  else p.state=a==='accept'||a==='acceptAll'?'accepted':'pending';
 }
 if(a==='delete'||a==='accept'||a==='acceptAll')selected.clear();
 if((a==='accept'||a==='acceptAll')&&!current.particles.some(p=>p.state==='accepted'&&!p.line)&&current.particles.some(p=>p.state==='accepted'&&p.line))$('metric').value='length';
 render();
 status(ids.size+' '+(ids.size===1?'particle':'particles')+' '+(a==='accept'||a==='acceptAll'?'accepted':a==='delete'?'deleted':a==='restore'?'restored':'marked pending')+' · statistics and histogram updated.');
}
function menu(e){let m=$('context');m.querySelector('[data-action="editRod"]').disabled=!current||selected.size!==1||!current.particles.some(p=>selected.has(p.id)&&p.rod);m.querySelector('[data-action="subdivide"]').disabled=!current||current.particles.filter(p=>selected.has(p.id)&&!p.line&&!p.rod).length!==1||selected.size!==1;m.hidden=false;m.style.left=Math.min(e.clientX,innerWidth-m.offsetWidth-5)+'px';m.style.top=Math.min(e.clientY,innerHeight-m.offsetHeight-5)+'px'}
function finish(){if(!current||draft.length<3)return;let raw=clone(draft),p=raw;if(tool==='freehand'){if($('snap').checked)p=C.snap(p,current.gray,current.w,current.h);if($('shape').checked)p=C.shapeSnap(p);else p=C.simplify([...p,p[0]],1).slice(0,-1)}if(tool==='roi'){remember();current.roi=raw;render()}else add(p,raw);draft=[];draftRedo=[];draw()}
function smart(p){let s=current,x=Math.min(s.w-1,Math.floor(p[0])),y=Math.min(s.h-1,Math.floor(p[1])),r=45,l=Math.max(0,x-r),t=Math.max(0,y-r),w=Math.min(s.w,x+r+1)-l,h=Math.min(s.h,y+r+1)-t,mask=new Uint8Array(w*h),v=s.gray[y*s.w+x];for(let yy=0;yy<h;yy++)for(let xx=0;xx<w;xx++)mask[yy*w+xx]=Math.hypot(xx+l-x,yy+t-y)<=r&&Math.abs(s.gray[(yy+t)*s.w+xx+l]-v)<=.12;let k=(y-t)*w+x-l,part=C.components(mask,w,h,5).find(a=>a.includes(k));if(part)add(C.boundary(part,w,h).map(q=>[q[0]+l,q[1]+t]));else status('No reliable local outline; try freehand.')}
function constrainedPoint(a,p,shift){if(!shift)return p;return Math.abs(p[0]-a[0])>=Math.abs(p[1]-a[1])?[p[0],a[1]]:[a[0],p[1]]}
cv.onpointerdown=e=>{if(!current||e.button!==0)return;let p=pos(e);if(tool==='calibrate'){p=p.map(Math.round);magnify(p,e)}if(tool==='select'){let q=hit(...p);if(q)select(q,e.ctrlKey||e.shiftKey||e.metaKey);else selected.clear();render();return}if(tool==='smart')return smart(p);if(tool==='polygon'||tool==='roi'){draftRedo=[];draft.push(p);draw();return}drag={start:p,points:[p]};draft=[p];cv.setPointerCapture(e.pointerId)};
cv.onpointermove=e=>{if(!current)return;let p=pos(e);if(tool==='calibrate')p=p.map(Math.round);if(!drag){if(tool==='calibrate'||$('dockMag').checked)magnify(p,e);return;}if(tool==='calibrate'||tool==='length'||tool==='rod')p=constrainedPoint(drag.start,p,e.shiftKey);if(tool==='freehand'||tool==='brush'){if(Math.hypot(p[0]-draft.at(-1)[0],p[1]-draft.at(-1)[1])>1)draft.push(p)}else if(tool==='rectangle')draft=[drag.start,[p[0],drag.start[1]],p,[drag.start[0],p[1]]];else if(tool==='ellipse'||tool==='circle')draft=C.ellipse(drag.start,p,tool==='circle');else draft=[drag.start,p];draw();if(tool==='calibrate'||$('dockMag').checked)magnify(p,e)};
cv.onpointerup=e=>{if(!drag)return;let p=pos(e),a=drag.start;drag=null;if(tool==='calibrate'||tool==='length'||tool==='rod')p=constrainedPoint(a,p,e.shiftKey);if(tool==='calibrate'){p=p.map(Math.round);if(Math.hypot(p[0]-a[0],p[1]-a[1])>1){proposed=[a,p];syncProposal();status('Adjust endpoints if needed, enter the printed value, then confirm calibration.')}hideMag()}else if(tool==='rod'){if(Math.hypot(p[0]-a[0],p[1]-a[1])>1)openRodEditor({a,b:p,width:Math.max(1,Number($('rodWidth').value)/2)},null)}else if(tool==='length')add([a,p],[a,p],true);else if(tool==='brush'){let r=Math.max(1,Number($('radius').value)||7);selected=new Set(current.particles.filter(q=>draft.some(v=>C.inside(q.points,...v)||q.points.some(u=>Math.hypot(u[0]-v[0],u[1]-v[1])<=r))).map(q=>q.id));action('delete')}else if(tool==='freehand')finish();else add(draft);draft=[];draw()};
cv.onpointerleave=()=>{if(!drag&&!$('dockMag').checked)hideMag()};cv.onpointercancel=()=>{hideMag();drag=null;draft=[];draw()};cv.ondblclick=()=>{if(tool==='polygon'||tool==='roi')finish()};cv.oncontextmenu=e=>{e.preventDefault();if(!current)return;let p=hit(...pos(e));if(p&&!selected.has(p.id))select(p,false);if(selected.size){render();menu(e)}};
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>{tool=b.dataset.tool;draft=[];draftRedo=[];if(tool!=='calibrate')hideMag();document.querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x===b));status(tool==='polygon'||tool==='roi'?'Click vertices, then Finish polygon.':'Tool: '+tool);draw()});
$('autoBar').onclick=()=>autoBar(false);$('nextBar').onclick=()=>autoBar(true);$('confirmBar').onclick=confirmBar;$('cancelBar').onclick=()=>{proposed=null;syncProposal();hideMag()};$('magZoom').oninput=()=>{if(magPoint&&!$('dockMag').checked)magnify(magPoint)};$('dockZoom').oninput=()=>{$('dockZoomValue').textContent=Number($('dockZoom').value)+'×';if(current&&magPoint&&$('dockMag').checked)magnify(magPoint);try{localStorage.setItem('pb-sem-dock-zoom',String($('dockZoom').value))}catch{}};try{const saved=localStorage.getItem('pb-sem-dock-zoom');if(saved!==null&&Number.isFinite(Number(saved)))$('dockZoom').value=Math.max(2,Math.min(24,Number(saved)))}catch{}$('dockZoomValue').textContent=Number($('dockZoom').value)+'×';$('dockMag').onchange=()=>{if($('dockMag').checked&&$('semLayout').classList.contains('hideRight'))setPanel('right',false);$('dockPanel').hidden=!$('dockMag').checked;$('magnifier').hidden=true;if(magPoint&&$('dockMag').checked)magnify(magPoint);else if(!$('dockMag').checked)hideMag()};['barX1','barY1','barX2','barY2'].forEach((id,i)=>{$(id).onchange=()=>{if(!current||!proposed)return;let v=Number($(id).value);if(!Number.isFinite(v))return;proposed[Math.floor(i/2)][i%2]=Math.max(0,Math.min(i%2?current.h-1:current.w-1,v));syncProposal()}});syncProposal();
$('finish').onclick=finish;$('accept').onclick=()=>action('accept');$('acceptAll').onclick=()=>action('acceptAll');$('delete').onclick=()=>action('delete');$('restoreTrace').onclick=()=>action('restore');$('context').onclick=e=>{if(e.target.dataset.action)action(e.target.dataset.action);$('context').hidden=true};document.addEventListener('pointerdown',e=>{if(!$('context').contains(e.target))$('context').hidden=true});document.addEventListener('keydown',e=>{if(e.target.matches('input,select,textarea'))return;if(e.key==='Escape'){draft=[];draftRedo=[];selected.clear();$('context').hidden=true;render()}if(e.key==='Enter')finish();if(e.key==='Delete')action('delete');if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();history(!e.shiftKey)}});
for(const id of ['undo','undoDraw'])if($(id))$(id).onclick=()=>history(true);for(const id of ['redo','redoDraw'])if($(id))$(id).onclick=()=>history(false);syncHistory();$('clearROI').onclick=()=>{if(current){remember();current.roi=null;render()}};$('fit').onclick=fit;$('zoom').oninput=()=>{zoom=Number($('zoom').value);resize();draw();if(magPoint&&$('dockMag').checked)magnify(magPoint)};for(let id of ['view','ids','metric'])$(id).onchange=render;
for(let name of Object.keys(C.presets)){let o=document.createElement('option');o.textContent=name;$('mode').append(o)}function modeChange(){let p=C.presets[$('mode').value];$('profilePanel').hidden=!p.profile;for(const [id,k,d] of [['bgRadius','background',0],['opening','opening',0],['closing','closing',0],['min','min',20],['seedSpacing','spacing',12],['seedDepth','depth',4]])$(id).value=p[k]||d;$('holes').checked=!!p.holes;$('split').checked=!!p.spacing;$('thresholdMode').value=p.threshold!=null?'Manual':'Otsu';if(p.threshold!=null)$('threshold').value=p.threshold;$('metric').value=$('mode').value==='Rods / needles'?'length':'diameter';$('pythonOptions').hidden=!['TEM ring / core-rim','TEM dark particles','Rods / needles'].includes($('mode').value);$('rodControls').hidden=$('mode').value!=='Rods / needles';$('manualRod').hidden=$('mode').value!=='Rods / needles';if($('mode').value==='TEM ring / core-rim'){$('metric').value='outer_diameter';$('holes').checked=true} $('ringControls').hidden=$('mode').value!=='TEM ring / core-rim';if($('mode').value==='Platelet / Lath')$('metric').value='platelet_length';$('activeMode').textContent=$('mode').value;$('runAnalysis').textContent=p.fft?'▶ Run FFT':'▶ Run analysis';$('fftPanel').hidden=!p.fft;$('polarity').value=p.dark?'dark':'bright';$('smooth').value=p.smooth??1;$('modeNote').textContent=p.fft?'Hann-windowed FFT, central power-of-two crop (max 512 px).':p.unported?'Specialized detector not yet migrated — manual tools remain available.':p.profile?'Draw a Length line, then Run analysis to plot intensity.':$('mode').value==='TEM ring / core-rim'?'Experimental radial contrast boundaries; review outer and inner outlines.':$('mode').value==='Rods / needles'?'Visible rod-axis detection; review overlaps and hidden ends.':p.experimental?'Enhanced segmentation beta; review proposals. Not desktop-equivalent.':p.roi?'Draw an ROI around the particle surface first.':'Threshold + connected regions; review every proposal.'} $('mode').onchange=()=>{modeChange();if(current)render()};modeChange();
let activeWorker=null,progressClock=null,progressStart=0,progressFraction=0,progressStage='';
function durationText(seconds){seconds=Math.max(0,Math.round(seconds));return seconds>=60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds+'s'}
function updateAnalysisProgress(){
 const elapsed=(performance.now()-progressStart)/1000,p=progressFraction;
 $('analysisStage').textContent=progressStage;
 $('analysisProgress').value=p*100;
 $('analysisPercent').textContent=Math.round(p*100)+'%';
 $('analysisElapsed').textContent='Elapsed: '+durationText(elapsed);
 $('analysisETA').textContent=p>=1?'Finalizing results…':p>=.15&&elapsed>=2?'Estimated remaining: ~'+durationText(elapsed*(1-p)/p):'Estimating remaining time…';
}
function startProgress(mode){
 progressStart=performance.now();progressFraction=0;progressStage='Preparing '+mode;
 $('analysisDialog').showModal();updateAnalysisProgress();
 progressClock=setInterval(updateAnalysisProgress,250);
}
function reportProgress(p,stage){progressFraction=Math.max(progressFraction,Math.min(1,p));progressStage=stage;updateAnalysisProgress()}
function finishProgress(){clearInterval(progressClock);progressClock=null;if($('analysisDialog').open)$('analysisDialog').close()}
function runWorker(s,mode,options){
 return new Promise((resolve,reject)=>{
  const w=new Worker('sem-analysis-worker-v6.js');activeWorker=w;
  function clean(){w.terminate();activeWorker=null;$('cancelAnalysis').onclick=null}
  $('cancelAnalysis').onclick=()=>{clean();reject(Error('Analysis cancelled; existing measurements retained.'))};
  w.onmessage=e=>{const d=e.data;if(d.type==='progress')reportProgress(d.fraction*.95,d.stage);else if(d.type==='done'){clean();s.workerDiagnostics=d.diagnostics||null;resolve(d.result)}else if(d.type==='error'){clean();reject(Error(d.message))}};
  w.onerror=e=>{clean();reject(Error(e.message||'Analysis worker failed'))};
  w.postMessage({gray:s.gray,w:s.w,h:s.h,mode,options});
 });
}
$('analysisDialog').addEventListener('cancel',e=>{e.preventDefault();$('cancelAnalysis').click()});

let analysing=false;async function runAnalysis(){if(!current)return status('Import an image first.');if(analysing)return;if(tool==='roi'&&draft.length>=3&&!drag)finish();if(tool==='roi'&&draft.length)return status('Draw at least three ROI vertices.');let s=current,mode=$('mode').value;analysing=true;$('runAnalysis').disabled=$('detect').disabled=true;try{status('Processing locally…');startProgress(mode);await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));if(mode==='Profile / thickness'){drawProfile();return}if(mode==='HRTEM FFT'){fftResult=await runWorker(s,mode,{roi:s.roi});reportProgress(.97,'Rendering FFT');let {n,mag}=fftResult,c=$('fft');c.width=c.height=n;let g=c.getContext('2d'),im=g.createImageData(n,n),max=mag.reduce((a,b)=>Math.max(a,b),0)||1;for(let i=0;i<mag.length;i++){let v=Math.round(mag[i]/max*255);im.data.set([v,v,v,255],i*4)}g.putImageData(im,0,0);$('fftResult').textContent='Click a diffraction spot. FFT crop: '+n+' × '+n;status('FFT ready');return}let found=await runWorker(s,mode,{mode,python:$('pythonEngine').checked,desktopDefaults:$('desktopDefaults').checked,rodMin:Math.max(5,Number($('rodMin').value)||15),rodWidth:Math.max(1,Number($('rodWidth').value)||12),rodGap:Math.max(1,Number($('rodGap').value)||5),background:Math.max(0,Math.min(60,Number($('bgRadius').value))),opening:Math.max(0,Math.min(6,Math.round(Number($('opening').value)))),closing:Math.max(0,Math.min(6,Math.round(Number($('closing').value)))),holes:$('holes').checked,holeArea:Math.max(0,Number($('holeArea').value)),solidity:mode==='TEM ring / core-rim'?Number($('ringSolidity').value):undefined,innerContrast:Number($('ringContrast').value),coreLevel:Number($('ringLevel').value),split:$('split').checked,spacing:Math.max(1,Number($('seedSpacing').value)),depth:Math.max(.1,Number($('seedDepth').value)),local:$('thresholdMode').value==='Local',roi:s.roi,dark:$('polarity').value==='dark',smooth:Math.max(0,Math.min(8,Number($('smooth').value))),threshold:$('thresholdMode').value==='Manual'?Number($('threshold').value):null,min:Math.max(1,Number($('min').value)),max:Number($('max').value),exclude:$('edge').checked});if(current!==s)return;reportProgress(.97,'Updating particle proposals');remember();const python=$('pythonEngine').checked&&['TEM ring / core-rim','TEM dark particles','Rods / needles'].includes(mode);const clean=$('cleanRun').checked;s.particles=clean?[]:s.particles.filter(p=>p.state==='accepted'||!p.auto);const retained=[...s.particles];let count=0,skipped=0;for(let o of found){if((!python||!clean)&&(python?retained:s.particles).some(p=>o.rod?p.rod&&PBRod.duplicate(p.rod,o.rod):!p.line&&(C.inside(p.points,...o.points[0])||C.inside(o.points,...p.points[0])))){skipped++;continue;}if(!python&&count>=2000)break;s.particles.push({id:s.next++,points:o.points,raw:o.points,state:'pending',auto:true,mode,pixelArea:o.pixelArea,ring:o.ring||null,rod:o.rod||null,rawRod:o.rod?clone(o.rod):null});count++}selected.clear();render();s.analysisReport={...(s.workerDiagnostics||{engine:python?'desktop-python':'javascript'}),returned:found.length,displayed:count,skipped_overlap:skipped,retained:retained.length,clean,mode};$('analysisReport').disabled=false;status((python?'Python':'JavaScript')+' · '+count+' of '+found.length+' proposals displayed'+(skipped?' · '+skipped+' overlaps skipped':'')+(clean?' · clean reanalysis':' · existing review retained'))}catch(e){status(e.message);finishProgress();if(!String(e.message).startsWith('Analysis cancelled')){$('analysisErrorText').textContent=e.message;$('analysisError').showModal()}}finally{finishProgress();analysing=false;$('runAnalysis').disabled=$('detect').disabled=false}};
$('runAnalysis').onclick=$('detect').onclick=runAnalysis;$('clearResults').onclick=()=>{if(!current||analysing)return;if(current.particles.length&&confirm('Clear all accepted and pending measurements for this image? You can undo this.')){remember();current.particles=[];selected.clear();draft=[];render();status('Measurements cleared. Calibration and ROI retained.')}};
$('fft').onclick=e=>{if(!fftResult||!current)return;let r=e.target.getBoundingClientRect(),n=fftResult.n,fx=Math.floor((e.clientX-r.left)/r.width*n)-n/2,fy=Math.floor((e.clientY-r.top)/r.height*n)-n/2,g=Math.hypot(fx,fy)/(n*current.scale);$('fftResult').textContent=g?'Spacing '+fmt(1/g)+' '+current.unit+'; angle '+fmt((Math.atan2(-fy,fx)*180/Math.PI+360)%180)+'°':'DC centre: no lattice spacing'};
$('import').onclick=()=>$('files').click();$('files').onchange=async()=>{const files=Array.from($('files').files);let errors=[],loaded=0;for(let f of files)try{status('Reading '+f.name+'…');let s=await makeSample(f.name,await read(f));samples.push(s);activate(s);loaded++;}catch(e){errors.push(f.name+': '+String(e.message||e))}$('files').value='';status(loaded+' of '+files.length+' images loaded'+(errors.length?' · '+errors.join(' | '):'.'));};
function download(name,data,type){let a=document.createElement('a'),u=URL.createObjectURL(new Blob([data],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
$('csv').onclick=()=>{if(!current)return;let unit=current.unit,rows=[['id','state','mode','unit','area','equivalent_diameter','feret_max','min_width','perimeter','circularity','outer_diameter','inner_contrast_diameter','apparent_rim_thickness','rod_length','rod_width','rod_aspect_ratio','rod_orientation_deg']];for(let p of current.particles){let m=metric(p);rows.push([p.id,p.state,p.mode,unit,m.area,m.diameter,m.length,m.width,m.perimeter,m.circularity,m.outer_diameter,m.inner_diameter,m.rim_thickness,p.rod?m.length:null,p.rod?m.width:null,p.rod?m.aspect_ratio:null,p.rod?m.orientation_deg:null])}download(current.name+'-measurements.csv',rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n'),'text/csv')};
$('png').onclick=()=>{if(!current)return;let a=document.createElement('a');a.download=current.name+'-overlay.png';a.href=cv.toDataURL();a.click()};
$('save').onclick=()=>download('SEM-project.pbsem',JSON.stringify({version:1,samples:samples.map(s=>({name:s.name,src:s.src,particles:s.particles,roi:s.roi,scale:s.scale,unit:s.unit,bar:s.bar,next:s.next}))}),'application/json');
$('load').onclick=()=>$('project').click();$('project').onchange=async()=>{try{let d=JSON.parse(await $('project').files[0].text());if(d.version!==1||!Array.isArray(d.samples))throw Error('Invalid project');let next=[];for(let o of d.samples){let s=await makeSample(o.name,o.src);if(!Array.isArray(o.particles)||!Number.isFinite(o.scale)||o.scale<=0)throw Error('Invalid measurements');Object.assign(s,{particles:o.particles,roi:o.roi,scale:o.scale,unit:o.unit,bar:o.bar,next:o.next});next.push(s)}samples=next;if(samples.length)activate(samples[0]);status('Project opened')}catch(e){status(e.message)}$('project').value=''};
document.querySelector('[data-tool="select"]').click();
/* Independent panel widths; preserve image zoom during layout edits. */
const layout=$('semLayout');let panelPrefs={left:null,right:null,hideLeft:false,hideRight:false};
try{const p=JSON.parse(localStorage.getItem('pb-sem-layout-v1')||'null');if(p&&typeof p==='object')panelPrefs={...panelPrefs,...p}}catch{}
function saveLayout(){try{localStorage.setItem('pb-sem-layout-v1',JSON.stringify(panelPrefs))}catch{}}
function applyLayout(){
 for(const side of ['left','right']){
  const cap=side[0].toUpperCase()+side.slice(1),key='hide'+cap,v=panelPrefs[side];
  if(Number.isFinite(v))layout.style.setProperty('--'+side,Math.max(180,Math.min(v,Math.max(180,layout.clientWidth*.38)))+'px');else layout.style.removeProperty('--'+side);
  layout.classList.toggle(key,!!panelPrefs[key]);const btn=$('toggle'+cap);btn.textContent=(panelPrefs[key]?'Show ':'Hide ')+(side==='left'?'controls':'results');btn.setAttribute('aria-pressed',String(!!panelPrefs[key]));
 }
}
function setPanel(side,hidden){panelPrefs['hide'+side[0].toUpperCase()+side.slice(1)]=hidden;applyLayout();saveLayout()}
for(const side of ['left','right']){
 const cap=side[0].toUpperCase()+side.slice(1),grip=$(side+'Grip'),panel=$(side==='left'?'controlsPanel':'resultsPanel');
 $('toggle'+cap).onclick=()=>setPanel(side,!panelPrefs['hide'+cap]);
 let start=null;
 grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();start={x:e.clientX,w:panel.getBoundingClientRect().width};grip.setPointerCapture(e.pointerId)};
 grip.onpointermove=e=>{if(!start)return;const other=$(side==='left'?'resultsPanel':'controlsPanel').getBoundingClientRect().width;panelPrefs[side]=Math.max(180,Math.min(start.w+(e.clientX-start.x)*(side==='left'?1:-1),layout.clientWidth-other-280));applyLayout()};
 grip.onpointerup=grip.onpointercancel=()=>{start=null;saveLayout()};
 grip.onkeydown=e=>{if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;e.preventDefault();panelPrefs[side]=Math.max(180,panel.getBoundingClientRect().width+(e.key==='ArrowRight'?12:-12)*(side==='left'?1:-1));applyLayout();saveLayout()};
}
$('resetLayout').onclick=()=>{panelPrefs={left:null,right:null,hideLeft:false,hideRight:false};applyLayout();saveLayout();fit()};
applyLayout();window.addEventListener('resize',applyLayout);

/* Local presentation export, independent of current viewport and UI selection. */
let pptLibrary=null;
function loadPpt(){if(!pptLibrary)pptLibrary=new Promise((resolve,reject)=>{let script=document.createElement('script');script.src='vendor/pptxgen.bundle.js';script.onload=()=>typeof window.PptxGenJS==='function'?resolve(window.PptxGenJS):reject(Error('PowerPoint library unavailable'));script.onerror=()=>reject(Error('PowerPoint library could not load'));document.head.append(script)}).catch(e=>{pptLibrary=null;throw e});return pptLibrary}
function pptMeasure(s,p){if(p.rod)return PBRod.metrics(p.rod,s.scale);return p.line?{length:Math.hypot(p.points[1][0]-p.points[0][0],p.points[1][1]-p.points[0][1])*s.scale}:{...C.measure(p.points,s.scale),...PBSemAdvanced.platelet(p.points,s.scale),...ringMetrics(p,s.scale)}}
function pptOverlay(s,accepted){
 const c=document.createElement('canvas');c.width=s.w;c.height=s.h;const g=c.getContext('2d');g.drawImage(s.img,0,0);
 const z=Math.max(1,s.w/850);g.lineWidth=1.6*z;g.strokeStyle='#42d9a8';g.fillStyle='#42d9a825';
 for(const p of accepted){g.beginPath();p.points.forEach((v,i)=>i?g.lineTo(...v):g.moveTo(...v));if(!p.line){g.closePath();g.fill()}g.stroke();if($('ids').checked||/pore/i.test(p.mode)){let v=p.points[0];g.font=12*z+'px Arial';g.fillStyle='#fff';g.fillText(String(p.id),v[0],v[1]);g.fillStyle='#42d9a825'}}
 return c.toDataURL('image/png')
}
function pptSummary(s,accepted){
 const modes=[...new Set(accepted.map(p=>p.mode))],rod=modes.some(m=>/rods/i.test(m)),keys=modes.includes('TEM ring / core-rim')?['outer_diameter','inner_diameter','rim_thickness']:modes.includes('Platelet / Lath')?['platelet_length','platelet_width','diameter','area','circularity']:rod?['length','width','aspect_ratio']:['diameter','length','width','area','circularity'];
 const names={aspect_ratio:'Length / width',outer_diameter:'Outer diameter',inner_diameter:'Inner contrast diameter',rim_thickness:'Apparent rim thickness',platelet_length:'Projected platelet length',platelet_width:'Projected platelet width',diameter:'Equivalent diameter',length:'Feret max / length',width:'Minimum width',area:'Projected area',circularity:'Circularity'};
 const measured=accepted.map(p=>pptMeasure(s,p));
 return keys.map(key=>{let v=measured.map(m=>m[key]).filter(Number.isFinite).sort((a,b)=>a-b),n=v.length,mean=n?v.reduce((a,b)=>a+b,0)/n:NaN,sd=n>1?Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/(n-1)):NaN,median=n?(v[Math.floor((n-1)/2)]+v[Math.ceil((n-1)/2)])/2:NaN,unit=['circularity','aspect_ratio'].includes(key)?'':s.unit+(key==='area'?'²':'');return {key,name:names[key],unit,v,row:[names[key]+(unit?' ('+unit+')':''),String(n),fmt(mean),fmt(sd),fmt(median)]}}).filter(a=>a.v.length)
}
function pptHistogram(m){
 const v=m.v,lo=v[0],hi=v.at(-1),n=hi===lo?1:Math.max(1,Math.min(20,Math.ceil(Math.sqrt(v.length)))),step=(hi-lo||1)/n,counts=Array(n).fill(0);
 for(const x of v)counts[Math.min(n-1,Math.floor((x-lo)/step))]++;
 return {name:m.name,labels:counts.map((_,i)=>fmt(hi===lo?lo:lo+(i+.5)*step)),values:counts}
}
async function exportPpt(){
 if(!current)return status('Import images first.');$('pptGo').disabled=true;
 try{
 const P=await loadPpt(),deck=new P();deck.layout='LAYOUT_WIDE';deck.author='PlotBench';deck.title='SEM/TEM measurements';
 const list=$('pptScope').value==='all'?[...samples]:[current];
 for(const s of list){
  const accepted=s.particles.filter(p=>p.state==='accepted'),pending=s.particles.length-accepted.length,summary=pptSummary(s,accepted),modes=[...new Set(accepted.map(p=>p.mode))].join(', ')||'No accepted measurements';
  const slide=deck.addSlide();slide.background={color:'FFFFFF'};
  const t=(text,x,y,w,h,size,bold=false,color='19283E')=>slide.addText(text,{x,y,w,h,fontFace:'Arial',fontSize:size,bold,color,margin:0,breakLine:false});
  t(s.name,.35,.2,12.6,.5,22,true);t(modes+' | '+(s.unit==='px'?'Uncalibrated (px)':fmt(s.scale)+' nm/px')+' | '+accepted.length+' accepted; '+pending+' pending excluded',.35,.8,12.6,.5,11,false,'526276');
  const ratio=s.w/s.h,dw=Math.min(7.45,5.45*ratio),dh=dw/ratio;
  slide.addImage({data:pptOverlay(s,accepted),x:.38+(7.45-dw)/2,y:1.45+(5.45-dh)/2,w:dw,h:dh});
  const rod=(summary[0]?.key==='length'&&summary.some(m=>m.key==='width'))||summary[0]?.key==='platelet_length',plots=summary.slice(0,summary[0]?.key==='outer_diameter'?3:rod?2:1);
  if(plots.length){plots.forEach((m,i)=>{const w=4.95/plots.length;slide.addChart(deck.ChartType.bar,[pptHistogram(m)],{x:8.02+i*w,y:1.42,w:w-.04,h:2.5,barDir:'col',showLegend:false,showTitle:true,title:m.name+(m.unit?' ('+m.unit+')':''),titleFontSize:10,catAxisLabelFontSize:8,valAxisLabelFontSize:8,chartColors:[i?'DC8A37':'557EBD'],gapWidthPct:15,valAxisMinVal:0,showValue:false})})}
  else t('No accepted measurements for this image.',8.02,1.7,4.95,.8,14);
  t('Accepted measurements',8.02,3.98,4.95,.35,14,true);
  const rows=[['Measurement','n','Mean','SD','Median'],...summary.map(m=>m.row)].map((row,i)=>row.map(text=>({text,options:{bold:i===0,color:i===0?'FFFFFF':'19283E',fill:i===0?'19283E':i%2?'EFF3F8':'FAFBFD'}})));
  slide.addTable(rows,{x:8.02,y:4.38,w:4.95,colW:[2.05,.4,.83,.78,.89],rowH:.34,fontFace:'Arial',fontSize:10,margin:.04,border:{type:'solid',pt:.3,color:'DCE2E9'},autoPage:false});
  t('SD = sample standard deviation; — = unavailable. Per-image projected measurements; pending proposals excluded.'+(/pore/i.test(modes)?' Visible surface openings only; not BET porosity.':''),.38,7.03,12.6,.3,9,false,'526276');
 }
 await deck.writeFile({fileName:'PlotBench_SEM_results.pptx'});$('pptDialog').close();status('PowerPoint exported: '+list.length+' image slide(s).')
 }catch(e){status('PowerPoint export failed: '+String(e.message||e))}finally{$('pptGo').disabled=false}
}
$('pptExport').onclick=()=>{if(!current)return status('Import images first.');$('pptDialog').showModal()};
$('pptGo').onclick=exportPpt;

function profileRows(){if(!current)return [];let p=[...current.particles].reverse().find(p=>p.line&&(selected.has(p.id)||!selected.size));if(!p)throw Error('Draw or select a Length line first.');return PBSemAdvanced.profile(current.gray,current.w,current.h,p.points[0],p.points[1],current.scale)}
function drawProfile(){let rows=profileRows();if(!rows.length)return;let c=$('profilePlot'),g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.strokeStyle='#333';g.beginPath();g.moveTo(30,8);g.lineTo(30,150);g.lineTo(290,150);g.stroke();g.strokeStyle='#557ebd';g.beginPath();rows.forEach(([x,y],i)=>{let a=30+260*x/Math.max(1e-8,rows.at(-1)[0]),b=150-142*y;i?g.lineTo(a,b):g.moveTo(a,b)});g.stroke();g.fillStyle='#333';g.font='11px Arial';g.fillText('Distance ('+current.unit+')',105,173);g.fillText('1',13,12);g.fillText('0',13,150);$('profilePanel').hidden=false;status('Intensity profile ready; thickness requires user interpretation.')}
$('profileCsv').onclick=()=>{try{download('intensity-profile.csv','distance_'+current.unit+',normalized_intensity\n'+profileRows().map(r=>r.join(',')).join('\n'),'text/csv')}catch(e){status(e.message)}};


let splitState=null,splitTimer=null,splitWorker=null,splitSerial=0;
const splitColors=['#45e2ad','#ffcd63','#7cbcff','#e6a5ff','#ff9d8b','#b5e46d'];
function splitPaint(){
 if(!splitState)return;const s=splitState,c=$('splitCanvas'),g=c.getContext('2d'),r=s.region;
 g.fillStyle='#181818';g.fillRect(0,0,c.width,c.height);let k=Math.min(c.width/r.w,c.height/r.h),ox=(c.width-r.w*k)/2,oy=(c.height-r.h*k)/2;s.view={k,ox,oy};
 g.imageSmoothingEnabled=false;g.drawImage(s.sample.img,r.x0,r.y0,r.w,r.h,ox,oy,r.w*k,r.h*k);
 const trace=(p,col,fill)=>{g.beginPath();p.forEach((v,i)=>{let x=ox+(v[0]-r.x0)*k,y=oy+(v[1]-r.y0)*k;i?g.lineTo(x,y):g.moveTo(x,y)});g.closePath();g.strokeStyle=col;g.lineWidth=1.6;if(fill){g.fillStyle=fill;g.fill()}g.stroke()};
 trace(s.parent.points,'#ffde63',null);s.parts.forEach((p,i)=>trace(p.points,splitColors[i%splitColors.length],splitColors[i%splitColors.length]+'25'));
 for(const p of s.seeds){let x=ox+(p[0]-r.x0)*k,y=oy+(p[1]-r.y0)*k;g.strokeStyle='white';g.lineWidth=2;g.beginPath();g.moveTo(x-5,y);g.lineTo(x+5,y);g.moveTo(x,y-5);g.lineTo(x,y+5);g.stroke()}
}
function splitPreview(){
 if(!splitState)return;clearTimeout(splitTimer);if(splitWorker){splitWorker.terminate();splitWorker=null}
 const s=splitState,serial=++splitSerial;
 $('splitValue').textContent=$('splitSensitivity').value;$('splitApply').disabled=$('splitAccept').disabled=true;$('splitInfo').textContent='Updating preview…';s.parts=[];splitPaint();
 splitTimer=setTimeout(()=>{if(splitState!==s||serial!==splitSerial)return;
 try{const worker=new Worker('sem-split-worker-v1.js');splitWorker=worker;
 worker.onmessage=e=>{if(splitState!==s||serial!==splitSerial)return;worker.terminate();splitWorker=null;if(e.data.error){$('splitInfo').textContent=e.data.error;return}s.parts=e.data.parts;$('splitInfo').textContent=s.parts.length?s.parts.length+' proposed particles · original remains unchanged until applied.':'No reliable split at this setting. Increase sensitivity or add seeds.';$('splitApply').disabled=$('splitAccept').disabled=s.parts.length<2;splitPaint()};
 worker.onerror=e=>{if(splitState===s&&serial===splitSerial){worker.terminate();splitWorker=null;$('splitInfo').textContent=e.message||'Subdivision failed.'}};
 worker.postMessage({region:s.region,sensitivity:Number($('splitSensitivity').value),min:Math.max(1,Number($('splitMin').value)||1),seeds:s.seeds});
 }catch(e){$('splitInfo').textContent=e.message}
 },100)
}
function openSubdivision(){
 if(!current||selected.size!==1)return status('Select one outlined particle to subdivide.');
 const parent=current.particles.find(p=>selected.has(p.id)&&!p.line);if(!parent)return status('Select a particle outline, not a length measurement.');
 try{const region=PBSemSplit.prepare(current.gray,current.w,current.h,parent.points);splitState={sample:current,parent,region,seeds:[],parts:[],view:null};$('splitSensitivity').value=50;$('splitMin').value=Math.max(1,Math.min(Number($('min').value)||20,Math.floor(region.n/4)));$('splitDialog').showModal();splitPreview()}catch(e){status(e.message)}
}
function closeSubdivision(){clearTimeout(splitTimer);splitSerial++;if(splitWorker)splitWorker.terminate();splitWorker=null;splitState=null;if($('splitDialog').open)$('splitDialog').close()}
function applySubdivision(accept){
 const s=splitState;if(!s||s.sample!==current||s.parts.length<2||!current.particles.includes(s.parent))return;
 remember();const children=s.parts.map(p=>({id:current.next++,points:p.points,raw:clone(p.points),pixelArea:p.pixelArea,mode:s.parent.mode,state:accept?'accepted':'pending',auto:false,parentId:s.parent.id}));
 current.particles=current.particles.flatMap(p=>p===s.parent?children:[p]);selected=new Set(children.map(p=>p.id));closeSubdivision();render();status('Original particle replaced by '+children.length+' '+(accept?'accepted':'pending')+' particles. Undo restores the original.');
}
$('splitSensitivity').oninput=splitPreview;$('splitMin').oninput=splitPreview;
$('splitResetSeeds').onclick=()=>{if(splitState){splitState.seeds=[];splitPreview()}};
$('splitCanvas').onclick=e=>{const s=splitState;if(!s?.view)return;let r=e.target.getBoundingClientRect(),v=s.view,x=((e.clientX-r.left)*e.target.width/r.width-v.ox)/v.k+s.region.x0,y=((e.clientY-r.top)*e.target.height/r.height-v.oy)/v.k+s.region.y0;if(C.inside(s.parent.points,x,y)&&s.seeds.length<100){s.seeds.push([x,y]);splitPreview()}};
$('splitApply').onclick=()=>applySubdivision(false);$('splitAccept').onclick=()=>applySubdivision(true);$('splitCancel').onclick=closeSubdivision;$('splitDialog').addEventListener('cancel',e=>{e.preventDefault();closeSubdivision()});

function renderRingDistributions(accepted){
 const visible=$('mode').value==='TEM ring / core-rim';$('ringDistributions').hidden=!visible;$('hist').hidden=visible;$('stats').hidden=visible;if(!visible)return;
 const table=$('ringStats');table.replaceChildren();let header=table.insertRow();for(const t of ['Measurement','n','Mean','Median','SD']){let th=document.createElement('th');th.textContent=t;header.append(th)}
 for(const [key,name,id,col] of [['outer_diameter','Outer diameter','outerHist','#36a879'],['inner_diameter','Inner contrast diameter','innerHist','#dca82f'],['rim_thickness','Apparent rim','rimHist','#d99052']]){
 const v=accepted.map(p=>ringMetrics(p,current.scale)[key]).filter(Number.isFinite).sort((a,b)=>a-b),n=v.length,mean=n?v.reduce((a,b)=>a+b,0)/n:NaN,med=n?(v[(n-1)>>1]+v[n>>1])/2:NaN,sd=n>1?Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/(n-1)):NaN;
 hist(v,current.unit,$(id),col);let row=table.insertRow();for(const t of [name,n,fmt(mean),fmt(med),fmt(sd)])row.insertCell().textContent=t
 }
}

function renderRodDistributions(accepted){
 const visible=$('mode').value==='Rods / needles';$('rodDistributions').hidden=!visible;if(!visible)return;$('hist').hidden=true;$('stats').hidden=true;
 const table=$('rodStats');table.replaceChildren();let head=table.insertRow();for(const t of ['Metric','n','Mean','Median','SD']){let th=document.createElement('th');th.textContent=t;head.append(th)}
 const rods=accepted.filter(p=>p.rod);for(const [key,name,id,col] of [['length','Length','rodLengthHist','#65a1d1'],['width','Width','rodWidthHist','#e1a36b'],['aspect_ratio','L/W',null,'']]){
 let v=rods.map(p=>PBRod.metrics(p.rod,current.scale)[key]).filter(Number.isFinite).sort((a,b)=>a-b),n=v.length,mean=n?v.reduce((a,b)=>a+b,0)/n:NaN,med=n?(v[(n-1)>>1]+v[n>>1])/2:NaN,sd=n>1?Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/(n-1)):NaN;
 if(id)hist(v,current.unit,$(id),col);let row=table.insertRow();for(const t of [name,n,fmt(mean),fmt(med),fmt(sd)])row.insertCell().textContent=t
 }
}
let rodEditTarget=null,rodEditSample=null;
function openRodEditor(r,p){rodEditTarget=p;rodEditSample=current;['rodAX','rodAY','rodBX','rodBY','rodEditWidth'].forEach((id,i)=>$(id).value=[...r.a,...r.b,r.width][i].toFixed(2));$('rodDialog').showModal()}
function editRod(){if(!current||selected.size!==1)return;let p=current.particles.find(p=>selected.has(p.id)&&p.rod);if(p)openRodEditor(p.rod,p)}
$('rodSave').onclick=()=>{if(current!==rodEditSample)return;let [ax,ay,bx,by,width]=['rodAX','rodAY','rodBX','rodBY','rodEditWidth'].map(id=>Number($(id).value)),r={a:[ax,ay],b:[bx,by],width};if(![ax,ay,bx,by,width].every(Number.isFinite)||width<=0||Math.hypot(bx-ax,by-ay)<=1)return status('Enter valid rod endpoints and width.');let points=PBRod.rectangle(r.a,r.b,width);if(points.some(p=>p[0]<0||p[1]<0||p[0]>current.w||p[1]>current.h))return status('Rod extends beyond image.');remember();if(rodEditTarget){Object.assign(rodEditTarget,{rod:r,points,state:'pending'})}else{let id=current.next++;current.particles.push({id,rod:r,rawRod:clone(r),points,raw:clone(points),mode:'Rods / needles',state:'pending',auto:false});selected=new Set([id])}$('rodDialog').close();render();status('Rod updated; review and accept measurements.')};

$('analysisReport').onclick=()=>{if(current?.analysisReport)download(current.name+'-analysis-report.json',JSON.stringify(current.analysisReport,null,2),'application/json')};
'use strict';
// PowerPoint (PptxGenJS, loaded on demand) and Origin-ready CSV exports.
window.PBExport=(function(){
let loading=null;
function lib(){if(window.PptxGenJS)return Promise.resolve(window.PptxGenJS);return loading??=new Promise((ok,bad)=>{let sc=document.createElement('script');sc.src='vendor/pptxgen.bundle.js';sc.onload=()=>window.PptxGenJS?ok(window.PptxGenJS):bad(Error('PowerPoint library did not load'));sc.onerror=()=>{loading=null;bad(Error('PowerPoint library (vendor/pptxgen.bundle.js) could not be loaded'))};document.head.append(sc)})}
// slides: [{title, image:[dataURL,[w,h]], text}]
async function pptx(slides,file){const P=await lib(),p=new P();p.layout='LAYOUT_WIDE';p.title=slides[0]?.title||'PlotBench';p.company='PlotBench';
 for(const sl of slides){let s=p.addSlide();s.addText(sl.title||'',{x:.4,y:.2,w:12.5,h:.6,fontSize:22,bold:true,color:'1F3550',fontFace:'Calibri'});
  if(sl.image){let [u,[w,h]]=sl.image,maxW=sl.text?8.4:12.5,maxH=6.4,sc=Math.min(maxW/w,maxH/h);s.addImage({data:u,x:.4,y:.9,w:w*sc,h:h*sc})}
  if(sl.text){let lines=sl.text.split('\n'),x=sl.image?8.95:.4,wd=sl.image?4.0:12.5;s.addText(lines.slice(0,60).join('\n')+(lines.length>60?'\n…':''),{x,y:.9,w:wd,h:6.4,fontSize:sl.image?9:11,fontFace:'Consolas',color:'263640',valign:'top',fit:'shrink',margin:4})}
  s.addText('PlotBench · '+new Date().toISOString().slice(0,10),{x:.4,y:7.1,w:6,h:.3,fontSize:9,color:'7A8794'})}
 await p.writeFile({fileName:file})}
const split=t=>{let m=String(t||'').match(/^(.*?)\s*\(([^()]*)\)\s*$/);return m?[m[1],m[2]]:[String(t||''),'']};
const isNum=v=>v!==''&&v!==null&&v!==undefined&&Number.isFinite(Number(v));
// long table [header,...rows] -> Origin wide table with Long Name / Units / Comments rows
function origin(table,axes){let [head,...rows]=table;if(!rows.length)throw Error('Nothing to export: load data first.');
 const textual=v=>typeof v==='string'&&v.trim()!==''&&!/^(nan|[+-]?inf(inity)?)$/i.test(v.trim())&&!Number.isFinite(Number(v));let keyCols=head.map((h,j)=>{let ne=rows.filter(r=>r[j]!==''&&r[j]!=null);return ne.filter(r=>textual(r[j])).length>ne.length/2}),valCols=head.map((_,j)=>j).filter(j=>!keyCols[j]),groups=new Map();rows=rows.filter(r=>r.length<=head.length&&valCols.every(j=>!textual(r[j])));if(!rows.length||!valCols.length)throw Error('This table has no numeric columns to export for Origin.');
 for(const r of rows){let k=head.map((_,j)=>j).filter(j=>keyCols[j]).map(j=>r[j]).join(' · ');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
 let cols=[];for(const [k,rs] of groups)for(const j of valCols){let vals=rs.map(r=>r[j]);if(vals.every(v=>v===''||v==null))continue;let name=head[j],[n,u]=split(name);if(/^x$/i.test(name)){[n,u]=split(axes[0])}else if(/^y$/i.test(name)){[n,u]=split(axes[1])}cols.push({n,u,c:k,v:vals.map(v=>typeof v==='number'&&!Number.isFinite(v)?'':v)})}
 let L=Math.max(...cols.map(c=>c.v.length)),out=[cols.map(c=>c.n),cols.map(c=>c.u),cols.map(c=>c.c)];for(let i=0;i<L;i++)out.push(cols.map(c=>c.v[i]??''));return out}
function studioPptx(status){const X=window.PBStudioExport;if(!X)return;let msg=t=>{if(status)status.textContent=t};msg('Building PowerPoint …');let res=X.results().trim(),slides=[{title:X.title(),image:X.png(),text:res&&res.length<2500?res:''}];if(res.length>=2500)slides.push({title:X.title()+' — results',text:res});
 pptx(slides,`plotbench_${X.key()}.pptx`).then(()=>msg('PowerPoint slide saved.')).catch(e=>msg('PowerPoint export failed: '+e.message))}
function studioOrigin(status){const X=window.PBStudioExport;if(!X)return;try{let got=X.rows();if(!got)throw Error('Nothing to export.');let [rows,name]=got;csv(origin(rows,X.axes()),String(name||'plotbench.csv').replace(/\.csv$/,'')+'_origin.csv');if(status)status.textContent='Origin-ready table saved (row 1 Long Name, row 2 Units, row 3 Comments).'}catch(e){if(status)status.textContent=e.message}}
return {lib,pptx,origin,studioPptx,studioOrigin};
})();

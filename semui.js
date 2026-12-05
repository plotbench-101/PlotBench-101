'use strict';
// SEM/TEM automatic analysis panel (uses app.js microscopy state: image, canvas, particles, snapshot, update).
(function(){
const $=id=>document.getElementById(id);if(!$('saRun')||!window.PBSEM)return;
const F={saPolarity:'polarity',saThreshold:'threshold',saManual:'manual_threshold',saSens:'sensitivity',saDenoise:'denoise',saSmooth:'smooth',saBg:'background',saBgMethod:'background_method',saLow:'low_ratio',saOpen:'opening',saClose:'closing',saHoles:'holes',saMin:'min_area',saMax:'max_area',saSplit:'split',saDepth:'seed_depth',saSpacing:'seed_spacing',saEdge:'edge_weight',saExclude:'exclude_edge'};
function fill(s){for(const [id,k] of Object.entries(F)){const e=$(id);if(e.type==='checkbox')e.checked=!!s[k];else e.value=s[k]}}
function read(){const s={mode:$('saMode').value};for(const [id,k] of Object.entries(F)){const e=$(id);s[k]=e.type==='checkbox'?e.checked:e.tagName==='SELECT'?e.value:Number(e.value)}for(const k of ['opening','closing','holes','seed_spacing'])s[k]=Math.round(s[k]);return s}
$('saMode').onchange=()=>fill(PBSEM.preset($('saMode').value));fill(PBSEM.preset('Generic particles'));
function grayFloat(){// scikit-image rgb2gray on the original pixels
 const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const g=c.getContext('2d');g.drawImage(image,0,0);const d=g.getImageData(0,0,c.width,c.height).data,o=new Float32Array(c.width*c.height);
 let gray=true;for(let i=0;i<o.length&&gray;i+=97)gray=d[i*4]===d[i*4+1]&&d[i*4]===d[i*4+2];for(let i=0;i<o.length;i++)o[i]=gray?d[i*4]/255:(.2125*d[i*4]+.7154*d[i*4+1]+.0721*d[i*4+2])/255;return o}
// Keep CPU-intensive segmentation off the GUI thread on the hosted site.
const workerScript=document.currentScript?.src;let worker=null,job=0;
function idle(){if(worker){worker.terminate();worker=null}$('saRun').disabled=false;$('saCancel').hidden=true}
window.cancelSEMJob=()=>{job++;idle()};
$('saCancel').onclick=()=>{window.cancelSEMJob();$('saStatus').textContent='Analysis cancelled; previous measurements retained.'};
$('saRun').onclick=()=>{
 if(!image){$('saStatus').textContent='Open an image first.';return}
 if(pending){$('saStatus').textContent='Accept or discard the pending traced outline first.';return}
 const s=read();try{PBSEM.validate({...PBSEM.BASE,...s})}catch(e){$('saStatus').textContent=e.message;return}
 const token=++job,source=image,t0=performance.now(),w=image.width,h=image.height;
 $('saStatus').textContent='Analysing image…';$('saRun').disabled=true;$('saCancel').hidden=false;
 const finish=r=>{if(token!==job||source!==image)return;try{const manual=particles.filter(p=>!PBSEM.isCrack(p));let o=r.outlines.filter(p=>p&&p.length>=4),detected=o.length;o=o.filter(p=>!manual.some(q=>overlaps(p,q)));snapshot();particles=manual.concat(o);update();$('saStatus').textContent=`${o.length} particles detected (${s.mode}; threshold ${r.threshold.toFixed(4)}${s.exclude_edge?`, ${r.excludedEdge} edge-touching removed`:''}${detected!==o.length?`, ${detected-o.length} overlapping manual outlines skipped`:''}) in ${((performance.now()-t0)/1000).toFixed(1)} s. Traced outlines are retained.`}catch(e){$('saStatus').textContent='Analysis result could not be displayed: '+e.message}finally{idle()}};
 const fail=e=>{if(token!==job)return;$('saStatus').textContent='Analysis failed: '+(e?.message||String(e));idle()};
 // The small-image fallback also supports local file: previews where workers are blocked.
 const fallback=()=>{if(token!==job)return;if(worker){worker.terminate();worker=null}if(w*h>1500000){fail(Error('Background worker unavailable. Open PlotBench through GitHub Pages or use a smaller image for the local preview.'));return}setTimeout(()=>{if(token!==job||source!==image)return;try{const r=PBSEM.analyse(grayFloat(),w,h,s);finish({outlines:PBSEM.outlines(r.labels,w,h,r.n).slice(1),threshold:r.threshold,excludedEdge:r.excludedEdge})}catch(e){fail(e)}},0)};
 setTimeout(()=>{if(token!==job||source!==image)return;try{if(!workerScript||typeof Worker==='undefined'){fallback();return}const url=new URL('sem-worker.js',workerScript);url.search=new URL(workerScript).search;worker=new Worker(url);worker.onmessage=e=>{if(token!==job)return;e.data.error?fail(Error(e.data.error)):finish(e.data)};worker.onerror=e=>{e.preventDefault();fallback()};const data=grayFloat();worker.postMessage({data,w,h,s},[data.buffer])}catch(e){fallback()}},0);
};
$('saClear').onclick=()=>{if(!particles.some(p=>PBSEM.isCrack(p)))return;snapshot();particles=particles.filter(p=>!PBSEM.isCrack(p));update();$('saStatus').textContent='Automatic outlines removed.'};
for(const id of ['histMetric','histBins'])$(id).onchange=()=>update();
$('pptxMicro').onclick=()=>{if(!image){$('saStatus').textContent='Open an image first.';return}const can=$('microCanvas'),h=$('hist'),rows=$('particleRows').closest('table'),txt=[$('stats').textContent,$('calStatus').textContent,$('saStatus').textContent].filter(Boolean).join('\n\n'),tab=[...rows.querySelectorAll('tr')].slice(0,40).map(tr=>[...tr.children].map(td=>td.textContent).join('\t')).join('\n');
 PBExport.pptx([{title:'SEM / TEM — '+sourceName,image:[can.toDataURL('image/png'),[can.width,can.height]],text:txt},{title:'Size distribution',image:[h.toDataURL('image/png'),[h.width,h.height]],text:tab}],'plotbench_microscopy.pptx').catch(e=>$('saStatus').textContent='PowerPoint export failed: '+e.message)};
const mp=$('magPPTX');if(mp)mp.onclick=()=>{const c=$('magCanvas');PBExport.pptx([{title:'Magnetic susceptibility',image:[c.toDataURL('image/png'),[c.width,c.height]],text:$('magResult')?.textContent||''}],'plotbench_magnetic.pptx').catch(e=>{$('magStatus').textContent='PowerPoint export failed: '+e.message})};
})();

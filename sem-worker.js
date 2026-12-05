/* Local, same-origin worker for SEM segmentation. No network upload. */
'use strict';
const engine=new URL('sem.js',self.location.href);engine.search=self.location.search;importScripts(engine.href);
self.onmessage=({data:{data,w,h,s}})=>{try{const r=PBSEM.analyse(data,w,h,s);self.postMessage({outlines:PBSEM.outlines(r.labels,w,h,r.n).slice(1),threshold:r.threshold,excludedEdge:r.excludedEdge})}catch(e){self.postMessage({error:e.message||String(e)})}};

/* Local marker-controlled subdivision. All pixels stay inside the parent mask. */
(function(root){
const C=root.PBSem,A=root.PBSemAdvanced;
const neighbors=(i,w,h,fn)=>{let x=i%w,y=Math.floor(i/w);if(x)fn(i-1);if(x+1<w)fn(i+1);if(y)fn(i-w);if(y+1<h)fn(i+w)};
function prepare(gray,W,H,points){
 let x0=Math.max(0,Math.floor(Math.min(...points.map(p=>p[0])))-2),y0=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1])))-2),x1=Math.min(W,Math.ceil(Math.max(...points.map(p=>p[0])))+2),y1=Math.min(H,Math.ceil(Math.max(...points.map(p=>p[1])))+2),w=x1-x0,h=y1-y0;
 if(w*h>4000000)throw Error('Selected region too large; draw a smaller region first.');
 let m=new Uint8Array(w*h),g=new Float32Array(w*h),n=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=y*w+x;g[i]=gray[(y+y0)*W+x+x0];if(C.inside(points,x+x0+.5,y+y0+.5)){m[i]=1;n++}}
 if(n<10)throw Error('Region too small to subdivide.');
 let d=A.distance(m,w,h),smooth=A.gaussian(g,w,h,1),cost=new Float32Array(m.length),peaks=[],max=0;
 for(let i=0;i<d.length;i++)if(m[i]){max=Math.max(max,d[i]);let grad=0;neighbors(i,w,h,j=>{grad=Math.max(grad,Math.abs(smooth[i]-smooth[j]))});cost[i]=d[i]/(1+4*grad);let peak=true;neighbors(i,w,h,j=>{if(d[j]>d[i])peak=false});if(peak)peaks.push(i)}
 peaks.sort((a,b)=>d[b]-d[a]||a-b);return {w,h,x0,y0,m,g,d,cost,peaks,max,n};
}
function subdivide(r,sensitivity,minArea=10,manual=[]){
 const {w,h,m,d,cost,peaks,max,x0,y0,n}=r,level=Math.max(0,Math.min(100,sensitivity))/100;
 const spacing=Math.max(2,max*(2.2-1.95*level)),depth=Math.max(1,max*(.72-.65*level)),seeds=[];
 for(const p of manual){let x=Math.floor(p[0]-x0),y=Math.floor(p[1]-y0),i=y*w+x;if(x>=0&&y>=0&&x<w&&y<h&&m[i]&&!seeds.includes(i))seeds.push(i)}
 for(const i of peaks){if(d[i]<depth)continue;if(seeds.every(j=>Math.hypot(i%w-j%w,Math.floor(i/w)-Math.floor(j/w))>=spacing))seeds.push(i);if(seeds.length>=Math.min(256,Math.floor(n/Math.max(1,minArea))))break}
 if(!seeds.length)seeds.push(peaks[0]);if(seeds.length<2)return [];
 // Priority flood using distance and local image gradient. Seeds cannot be overwritten.
 let labels=new Int32Array(m.length),buckets=Array.from({length:Math.ceil(max*8)+1},()=>[]),top=buckets.length-1,parts=seeds.map(()=>[]);
 seeds.forEach((i,j)=>{labels[i]=j+1;buckets[Math.min(top,Math.floor(cost[i]*8))].push(i)});
 while(top>=0){if(!buckets[top].length){top--;continue}let i=buckets[top].pop(),l=labels[i];parts[l-1].push(i);neighbors(i,w,h,j=>{if(m[j]&&!labels[j]){labels[j]=l;buckets[Math.min(top,Math.floor(cost[j]*8))].push(j)}})}
 // Attach small fragments to their most frequent adjacent label, never silently drop area.
 for(let k=0;k<parts.length;k++){if(!parts[k].length||parts[k].length>=minArea)continue;let counts=new Map();for(let i of parts[k])neighbors(i,w,h,j=>{let l=labels[j]-1;if(l>=0&&l!==k&&parts[l].length)counts.set(l,(counts.get(l)||0)+1)});let target=[...counts].sort((a,b)=>b[1]-a[1]||parts[b[0]].length-parts[a[0]].length)[0]?.[0];if(target===undefined)return [];for(let i of parts[k]){labels[i]=target+1;parts[target].push(i)}parts[k]=[]}
 let out=[];for(const pix of parts){if(!pix.length)continue;let p=C.boundary(pix,w,h);if(p.length<3)return []; // retain exact pixel outline rather than smoothing beyond parent
 if(Math.abs(C.area(p)-pix.length)>Math.max(1,pix.length*.015))return [];out.push({points:p.map(q=>[q[0]+x0,q[1]+y0]),pixelArea:pix.length})}
 if(out.length<2||out.reduce((s,p)=>s+p.pixelArea,0)!==n)return [];return out
}
root.PBSemSplit={prepare,subdivide};
})(typeof module==='object'?globalThis:window);
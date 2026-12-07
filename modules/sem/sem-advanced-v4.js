/* Selective browser adaptation of AiSight v101 prepare, clean_mask, split_mask,
 platelet_dimensions and profile_record. Not a byte-equivalent SciPy port. */
(function(root){
const C=root.PBSem,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const P={
 'Generic particles':[1,0,1,2,20,12,4,.0],
 'Mixed morphology (review required)':[1,0,1,2,20,12,4,0],
 'SEM densely packed nanoparticles':[1.2,0,0,1,30,6,1,0],
 'SEM nanoparticle agglomerates':[1.2,0,0,1,30,0,0,0],
 'Visible surface pores':[1.4,14,1,0,20,0,0,0],
 'Crowded rounded particles':[2,0,2,2,100,24,10,.015],
 'Faceted crystals':[2,0,2,3,90,32,13,-.02],
 'Low contrast crystal':[2,0,3,2,1500,0,0,-.10],
 'Rods / needles':[.8,18,0,1,18,0,0,.02],
 'Porous aggregates':[2,0,1,1,150,50,22,-.02],
 'Pores':[1,12,0,1,8,5,2,0],
 'Grains':[1.5,0,1,2,50,15,7,0],
 'Contrast regions':[1,0,0,0,10,0,0,0],
 'TEM dark particles':[4,0,2,4,4000,100,16,0],
 'TEM ring / core-rim':[4,0,4,4,20000,120,20,0],
 'TEM textured / spiked particles':[4,0,2,4,4000,100,16,0],
 'Platelet / Lath':[1,0,0,0,30,0,0,0],
 'Fibrillar / Network':[1,0,0,0,30,0,0,0]};
const pending=new Set(['Mixed morphology (review required)','TEM textured / spiked particles','Fibrillar / Network']);
for(const [name,v] of Object.entries(P)){
 const [smooth,background,opening,closing,min,spacing,depth,bias]=v;
 C.presets[name]={...C.presets[name],smooth,background,opening,closing,min,spacing,depth,bias,dark:/TEM |Pores|surface pores/.test(name),roi:/^(Pores|Visible surface pores)$/.test(name),experimental:true,unported:pending.has(name),threshold:name==='Visible surface pores'?.32:name==='TEM dark particles'?.42:name==='TEM ring / core-rim'?.52:null,holes:['Crowded rounded particles','Faceted crystals','Low contrast crystal','Grains'].includes(name),solidity:name==='TEM ring / core-rim'?.90:name==='TEM dark particles'?.85:name==='Crowded rounded particles'?.82:name==='Visible surface pores'?.70:0};
}
C.presets['Profile / thickness']={profile:true};
function gaussian(g,w,h,s){if(!(s>0))return g;let r=Math.ceil(3*s),k=Array.from({length:2*r+1},(_,i)=>Math.exp(-((i-r)**2)/(2*s*s))),sum=k.reduce((a,b)=>a+b,0);k=k.map(x=>x/sum);let a=new Float32Array(g.length),b=new Float32Array(g.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=0;for(let i=-r;i<=r;i++)v+=g[y*w+clamp(x+i,0,w-1)]*k[i+r];a[y*w+x]=v}for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=0;for(let i=-r;i<=r;i++)v+=a[clamp(y+i,0,h-1)*w+x]*k[i+r];b[y*w+x]=v}return b}
function normalize(g){let hist=new Uint32Array(1024),lo=Infinity,hi=-Infinity;for(const x of g){lo=Math.min(lo,x);hi=Math.max(hi,x)}if(!(hi>lo))return new Float32Array(g.length);for(const x of g)hist[clamp(Math.round((x-lo)/(hi-lo)*1023),0,1023)]++;let l=0,r=1023,n=0;while(l<1023&&n+hist[l]<g.length*.002)n+=hist[l++];n=0;while(r>0&&n+hist[r]<g.length*.002)n+=hist[r--];let a=lo+(hi-lo)*l/1023,b=lo+(hi-lo)*r/1023;return Float32Array.from(g,x=>clamp((x-a)/Math.max(1e-8,b-a),0,1))}
function morph(m,w,h,r,dilate){if(!r)return m;let out=new Uint8Array(m.length),offset=[];for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)if(x*x+y*y<=r*r)offset.push([x,y]);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=dilate?0:1;for(const [dx,dy] of offset){let a=x+dx,b=y+dy,q=a>=0&&b>=0&&a<w&&b<h?m[b*w+a]:0;if(dilate?q:!q){v=dilate?1:0;break}}out[y*w+x]=v}return out}
function holes(m,w,h,maxArea=Infinity){let bg=Uint8Array.from(m,x=>1-x);for(const a of C.components(bg,w,h,1,maxArea,true))for(const i of a)m[i]=1;return m}
function distance(m,w,h){
 // Separable exact squared Euclidean distance transform, with a zero border.
 const W=w+2,H=h+2,tmp=new Float64Array(W*H),n=Math.max(W,H),v=new Int32Array(n),z=new Float64Array(n+1),f=new Float64Array(n),d=new Float64Array(n),out=new Float32Array(w*h),INF=1e15;
 function line(N){let k=0;v[0]=0;z[0]=-Infinity;z[1]=Infinity;for(let q=1;q<N;q++){let s;do{let p=v[k];s=((f[q]+q*q)-(f[p]+p*p))/(2*(q-p));if(s<=z[k])k--;else break}while(k>=0);k++;v[k]=q;z[k]=s;z[k+1]=Infinity}k=0;for(let q=0;q<N;q++){while(z[k+1]<q)k++;let p=v[k];d[q]=(q-p)**2+f[p]}}
 for(let y=0;y<H;y++){for(let x=0;x<W;x++)f[x]=x&&y&&x<W-1&&y<H-1&&m[(y-1)*w+x-1]?INF:0;line(W);for(let x=0;x<W;x++)tmp[y*W+x]=d[x]}
 for(let x=1;x<W-1;x++){for(let y=0;y<H;y++)f[y]=tmp[y*W+x];line(H);for(let y=1;y<H-1;y++)out[(y-1)*w+x-1]=Math.sqrt(d[y])}return out
}
function neighbors8(i,w,h,fn){let x=i%w,y=Math.floor(i/w);for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){let j=yy*w+xx;if(j!==i)fn(j)}}
function heap(compare){let a=[];return {get length(){return a.length},push(x){let i=a.length;a.push(x);while(i){let p=(i-1)>>1;if(!compare(x,a[p]))break;a[i]=a[p];i=p}a[i]=x},pop(){let x=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let j=i*2+1;if(j+1<a.length&&compare(a[j+1],a[j]))j++;if(!compare(a[j],last))break;a[i]=a[j];i=j}a[i]=last}return x}}}
function hMaxima(ds,m,w,h,depth){
 // Grayscale reconstruction by geodesic dilation of ds-depth beneath ds.
 // FIFO relaxation is exact up to Float32 tolerance; no sample-specific seeds.
 let rec=new Float32Array(ds.length),inQ=new Uint8Array(ds.length),q=new Int32Array(ds.length),head=0,tail=0,count=0;
 for(let i=0;i<ds.length;i++)if(m[i])rec[i]=Math.max(0,ds[i]-depth);
 function put(i){if(!inQ[i]){inQ[i]=1;q[tail]=i;tail=(tail+1)%q.length;count++}}
 for(let i=0;i<ds.length;i++)if(m[i]){let can=false;neighbors8(i,w,h,j=>{if(m[j]&&Math.min(rec[i],ds[j])>rec[j]+1e-5)can=true});if(can)put(i)}
 while(count){let i=q[head];head=(head+1)%q.length;count--;inQ[i]=0;neighbors8(i,w,h,j=>{if(!m[j])return;let v=Math.min(rec[i],ds[j]);if(v>rec[j]+1e-5){rec[j]=v;put(j)}})}
 let peaks=new Uint8Array(ds.length);for(let i=0;i<ds.length;i++)if(m[i]&&ds[i]-rec[i]>=depth-1e-4)peaks[i]=1;return peaks
}
function splitRegions(m,w,h,spacing,depth,smooth=1){
 const regions=C.components(m,w,h,1,Infinity,false);if(!spacing||!regions.length)return regions;
 const ds=gaussian(distance(m,w,h),w,h,Math.max(.7,smooth*.7)),maxima=hMaxima(ds,m,w,h,Math.max(.1,depth));
 const component=new Int32Array(m.length);regions.forEach((a,i)=>{for(const j of a)component[j]=i+1});
 const groups=regions.map(()=>[]);for(const a of C.components(maxima,w,h,1,Infinity,false)){let i=a.reduce((b,j)=>ds[j]>ds[b]?j:b,a[0]);if(component[i])groups[component[i]-1].push(i)}
 const labels=new Int32Array(m.length),out=[];let serial=0;
 for(let k=0;k<regions.length;k++){let a=regions[k],seeds=[];groups[k].sort((a,b)=>ds[b]-ds[a]);for(const i of groups[k]){if(seeds.every(j=>Math.hypot(i%w-j%w,Math.floor(i/w)-Math.floor(j/w))>=spacing))seeds.push(i)}
 if(!seeds.length)seeds=[a.reduce((b,j)=>ds[j]>ds[b]?j:b,a[0])];if(seeds.length===1){out.push(a);continue}
 const parts=seeds.map(()=>[]),pq=heap((a,b)=>a[0]>b[0]||(a[0]===b[0]&&a[1]<b[1]));
 seeds.forEach((i,j)=>{labels[i]=j+1;pq.push([ds[i],serial++,i])});
 while(pq.length){let [priority,_,i]=pq.pop(),l=labels[i];parts[l-1].push(i);neighbors8(i,w,h,j=>{if(component[j]===k+1&&!labels[j]){labels[j]=l;pq.push([Math.min(priority,ds[j]),serial++,j])}})}
 for(const p of parts)if(p.length)out.push(p)
 }return out
}
function hull(p){let a=[...p].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),l=[],u=[];for(let v of a){while(l.length>1&&cross(l.at(-2),l.at(-1),v)<=0)l.pop();l.push(v)}for(let v of a.reverse()){while(u.length>1&&cross(u.at(-2),u.at(-1),v)<=0)u.pop();u.push(v)}return l.slice(0,-1).concat(u.slice(0,-1))}
function platelet(points,scale=1){let h=hull(points),best=Infinity,L=0,W=0,angle=0;for(let i=0;i<h.length;i++){let a=h[i],b=h[(i+1)%h.length],t=Math.atan2(b[1]-a[1],b[0]-a[0]),c=Math.cos(t),s=Math.sin(t),x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(const [x,y] of h){let u=x*c+y*s,v=-x*s+y*c;x0=Math.min(x0,u);x1=Math.max(x1,u);y0=Math.min(y0,v);y1=Math.max(y1,v)}let x=x1-x0,y=y1-y0;if(x*y<best){best=x*y;L=Math.max(x,y);W=Math.min(x,y);angle=((-(t+(y>x?Math.PI/2:0))*180/Math.PI)%180+180)%180}}return {platelet_length:L*scale,platelet_width:W*scale,aspect_ratio:W?L/W:NaN,orientation_deg:angle}}
function detect(g,w,h,o,progress=()=>{}){
 let p=C.presets[o.mode];if(!p||p.fft||p.profile||p.unported)throw Error('Specialized detector not migrated: use manual tracing or a supported mode.');
 if(p.roi&&!o.roi)throw Error('Draw a surface ROI first; exterior voids are not pores.');
 progress(0.02,'Preparing image');let a=Float32Array.from(g,x=>o.dark?1-x:x);progress(.08,'Gaussian smoothing');a=gaussian(a,w,h,o.smooth??p.smooth);
 progress(.26,'Background correction');let bg=o.background??p.background;if(bg>0){let b=C.blur(C.blur(a,w,h,bg),w,h,bg);a=Float32Array.from(a,(x,i)=>x-b[i])}
 progress(.37,'Intensity normalization and ROI');a=normalize(a);let roi=null;if(o.roi){roi=new Uint8Array(g.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++)roi[y*w+x]=C.inside(o.roi,x+.5,y+.5)}
 progress(.48,'Thresholding');let t=o.threshold??C.otsu(a,roi),local=o.local?C.blur(a,w,h,Math.max(1,o.localRadius||25)):null,m=new Uint8Array(a.length);
 for(let i=0;i<a.length;i++)m[i]=(!roi||roi[i])&&a[i]>clamp((local?local[i]:t)-(o.bias??p.bias),0,1);
 progress(.57,'Morphological cleaning');let r=o.closing??p.closing;if(r)m=morph(morph(m,w,h,r,true),w,h,r,false);if(o.holes??p.holes)m=holes(m,w,h,o.mode==='TEM ring / core-rim'?(o.holeArea??48000):Infinity);r=o.opening??p.opening;if(r)m=morph(morph(m,w,h,r,false),w,h,r,true);if(roi)for(let i=0;i<m.length;i++)m[i]&=roi[i];
 progress(.72,'Separating touching particles');let regions=splitRegions(m,w,h,o.split?(o.spacing??p.spacing):0,o.depth??p.depth,o.smooth??p.smooth),out=[];
 let idx=0;for(const pix of regions){if(idx%Math.max(1,Math.ceil(regions.length/100))===0)progress(.85+.13*idx/Math.max(1,regions.length),'Measuring particles '+idx+' / '+regions.length);idx++;if(pix.length<o.min||(o.max>0&&pix.length>o.max)||o.exclude&&pix.some(i=>i%w===0||i%w===w-1||i<w||i>=w*(h-1)))continue;let b=C.boundary(pix,w,h);if(b.length<3)continue;let q=C.simplify([...b,b[0]],.5).slice(0,-1);if(q.length<3)q=b;
 if((o.solidity??p.solidity)&&pix.length/Math.max(1,C.area(hull(b)))<(o.solidity??p.solidity))continue;
 if(o.mode==='Platelet / Lath'||o.mode==='Rods / needles'){let v=platelet(q);if(v.aspect_ratio<(o.mode==='Platelet / Lath'?1.5:2))continue}
 out.push({points:q,pixelArea:pix.length});if(out.length>=2000)break;
 }progress(1,'Detection complete');return out
}
function profile(g,w,h,a,b,scale){let len=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(2,Math.ceil(len)+1),rows=[];for(let i=0;i<n;i++){let t=i/(n-1),x=clamp(a[0]+(b[0]-a[0])*t,0,w-1),y=clamp(a[1]+(b[1]-a[1])*t,0,h-1),ix=Math.floor(x),iy=Math.floor(y),jx=Math.min(w-1,ix+1),jy=Math.min(h-1,iy+1),u=x-ix,v=y-iy;rows.push([len*t*scale,(1-v)*((1-u)*g[iy*w+ix]+u*g[iy*w+jx])+v*((1-u)*g[jy*w+ix]+u*g[jy*w+jx])])}return rows}
root.PBSemAdvanced={hMaxima,hull,gaussian,normalize,morph,holes,distance,splitRegions,platelet,detect,profile};
})(typeof module==='object'?globalThis:window);
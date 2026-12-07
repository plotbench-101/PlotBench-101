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
const pending=new Set(['Mixed morphology (review required)','TEM ring / core-rim','TEM textured / spiked particles','Fibrillar / Network']);
for(const [name,v] of Object.entries(P)){
 const [smooth,background,opening,closing,min,spacing,depth,bias]=v;
 C.presets[name]={...C.presets[name],smooth,background,opening,closing,min,spacing,depth,bias,dark:/TEM |Pores|surface pores/.test(name),roi:/^(Pores|Visible surface pores)$/.test(name),experimental:true,unported:pending.has(name),threshold:name==='Visible surface pores'?.32:name==='TEM dark particles'?.42:null,holes:['Crowded rounded particles','Faceted crystals','Low contrast crystal','Grains'].includes(name),solidity:name==='TEM dark particles'?.85:name==='Crowded rounded particles'?.82:name==='Visible surface pores'?.70:0};
}
C.presets['Profile / thickness']={profile:true};
function gaussian(g,w,h,s){if(!(s>0))return g;let r=Math.ceil(3*s),k=Array.from({length:2*r+1},(_,i)=>Math.exp(-((i-r)**2)/(2*s*s))),sum=k.reduce((a,b)=>a+b,0);k=k.map(x=>x/sum);let a=new Float32Array(g.length),b=new Float32Array(g.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=0;for(let i=-r;i<=r;i++)v+=g[y*w+clamp(x+i,0,w-1)]*k[i+r];a[y*w+x]=v}for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=0;for(let i=-r;i<=r;i++)v+=a[clamp(y+i,0,h-1)*w+x]*k[i+r];b[y*w+x]=v}return b}
function normalize(g){let hist=new Uint32Array(1024),lo=Infinity,hi=-Infinity;for(const x of g){lo=Math.min(lo,x);hi=Math.max(hi,x)}if(!(hi>lo))return new Float32Array(g.length);for(const x of g)hist[clamp(Math.round((x-lo)/(hi-lo)*1023),0,1023)]++;let l=0,r=1023,n=0;while(l<1023&&n+hist[l]<g.length*.002)n+=hist[l++];n=0;while(r>0&&n+hist[r]<g.length*.002)n+=hist[r--];let a=lo+(hi-lo)*l/1023,b=lo+(hi-lo)*r/1023;return Float32Array.from(g,x=>clamp((x-a)/Math.max(1e-8,b-a),0,1))}
function morph(m,w,h,r,dilate){if(!r)return m;let out=new Uint8Array(m.length),offset=[];for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)if(x*x+y*y<=r*r)offset.push([x,y]);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=dilate?0:1;for(const [dx,dy] of offset){let a=x+dx,b=y+dy,q=a>=0&&b>=0&&a<w&&b<h?m[b*w+a]:0;if(dilate?q:!q){v=dilate?1:0;break}}out[y*w+x]=v}return out}
function holes(m,w,h){let bg=Uint8Array.from(m,x=>1-x);for(const a of C.components(bg,w,h,1,Infinity,true))for(const i of a)m[i]=1;return m}
function distance(m,w,h){let d=new Float32Array(m.length);for(let i=0;i<d.length;i++)d[i]=m[i]?Math.min(i%w+1,w-i%w,Math.floor(i/w)+1,h-Math.floor(i/w)):0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=y*w+x;if(x)d[i]=Math.min(d[i],d[i-1]+1);if(y)d[i]=Math.min(d[i],d[i-w]+1);if(x&&y)d[i]=Math.min(d[i],d[i-w-1]+Math.SQRT2);if(x+1<w&&y)d[i]=Math.min(d[i],d[i-w+1]+Math.SQRT2)}for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){let i=y*w+x;if(x+1<w)d[i]=Math.min(d[i],d[i+1]+1);if(y+1<h)d[i]=Math.min(d[i],d[i+w]+1);if(x+1<w&&y+1<h)d[i]=Math.min(d[i],d[i+w+1]+Math.SQRT2);if(x&&y+1<h)d[i]=Math.min(d[i],d[i+w-1]+Math.SQRT2)}return d}
function splitRegions(m,w,h,spacing,depth){
 const regions=C.components(m,w,h,1,Infinity,false);if(!spacing)return regions;
 const d=distance(m,w,h),labels=new Int32Array(m.length),out=[];
 for(const a of regions){
  let peaks=[],best=a[0];for(const i of a){if(d[i]>d[best])best=i;if(d[i]<depth)continue;let x=i%w,y=Math.floor(i/w),ok=true;for(let dy=-1;dy<=1&&ok;dy++)for(let dx=-1;dx<=1;dx++){let xx=x+dx,yy=y+dy;if(xx>=0&&yy>=0&&xx<w&&yy<h&&d[yy*w+xx]>d[i]){ok=false;break}}if(ok)peaks.push(i)}
  peaks.sort((a,b)=>d[b]-d[a]);let seeds=[];for(const i of peaks){if(seeds.every(j=>Math.hypot(i%w-j%w,Math.floor(i/w)-Math.floor(j/w))>=spacing))seeds.push(i);if(seeds.length>=256)break}
  if(!seeds.length)seeds=[best];if(seeds.length===1){out.push(a);continue}
  // Marker-guided distance-priority flood (approximate watershed).
  let buckets=Array.from({length:Math.ceil(d[best]*4)+1},()=>[]),top=buckets.length-1,parts=seeds.map(()=>[]);
  seeds.forEach((i,j)=>{labels[i]=j+1;buckets[Math.min(top,Math.floor(d[i]*4))].push(i)});
  while(top>=0){if(!buckets[top].length){top--;continue}let i=buckets[top].pop(),l=labels[i],x=i%w,y=Math.floor(i/w);parts[l-1].push(i);
   for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]){let xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;let j=yy*w+xx;if(m[j]&&!labels[j]){labels[j]=l;buckets[Math.min(top,Math.floor(d[j]*4))].push(j)}}
  }out.push(...parts.filter(p=>p.length))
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
 progress(.57,'Morphological cleaning');let r=o.closing??p.closing;if(r)m=morph(morph(m,w,h,r,true),w,h,r,false);if(o.holes??p.holes)m=holes(m,w,h);r=o.opening??p.opening;if(r)m=morph(morph(m,w,h,r,false),w,h,r,true);if(roi)for(let i=0;i<m.length;i++)m[i]&=roi[i];
 progress(.72,'Separating touching particles');let regions=splitRegions(m,w,h,o.split?(o.spacing??p.spacing):0,o.depth??p.depth),out=[];
 let idx=0;for(const pix of regions){if(idx%Math.max(1,Math.ceil(regions.length/100))===0)progress(.85+.13*idx/Math.max(1,regions.length),'Measuring particles '+idx+' / '+regions.length);idx++;if(pix.length<o.min||(o.max>0&&pix.length>o.max)||o.exclude&&pix.some(i=>i%w===0||i%w===w-1||i<w||i>=w*(h-1)))continue;let b=C.boundary(pix,w,h);if(b.length<3)continue;let q=C.simplify([...b,b[0]],.5).slice(0,-1);if(q.length<3)q=b;
 if(p.solidity&&pix.length/Math.max(1,C.area(hull(q)))<p.solidity)continue;
 if(o.mode==='Platelet / Lath'||o.mode==='Rods / needles'){let v=platelet(q);if(v.aspect_ratio<(o.mode==='Platelet / Lath'?1.5:2))continue}
 out.push({points:q,pixelArea:pix.length});if(out.length>=2000)break;
 }progress(1,'Detection complete');return out
}
function profile(g,w,h,a,b,scale){let len=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(2,Math.ceil(len)+1),rows=[];for(let i=0;i<n;i++){let t=i/(n-1),x=clamp(a[0]+(b[0]-a[0])*t,0,w-1),y=clamp(a[1]+(b[1]-a[1])*t,0,h-1),ix=Math.floor(x),iy=Math.floor(y),jx=Math.min(w-1,ix+1),jy=Math.min(h-1,iy+1),u=x-ix,v=y-iy;rows.push([len*t*scale,(1-v)*((1-u)*g[iy*w+ix]+u*g[iy*w+jx])+v*((1-u)*g[jy*w+ix]+u*g[jy*w+jx])])}return rows}
root.PBSemAdvanced={gaussian,normalize,morph,holes,distance,splitRegions,platelet,detect,profile};
})(typeof module==='object'?globalThis:window);
'use strict';
// SEM/TEM automatic particle analysis: port of AiSight Desktop v101 sem_particle_studio.py
// prepare -> threshold_image -> clean_mask -> split_mask (h-maxima markers + watershed) -> size/edge filter,
// and measurements()/statistics(). Uses the same algorithms as SciPy / scikit-image / OpenCV.
(function(root){
const PRESETS={
 'Generic particles':{smooth:1,background:0,threshold:'Otsu',sensitivity:0,low_ratio:.8,opening:1,closing:2,holes:0,min_area:20,split:true,seed_depth:4,seed_spacing:12,edge_weight:0},
 'Crowded rounded particles':{smooth:2,background:0,threshold:'Otsu',sensitivity:.015,low_ratio:.97,opening:2,closing:2,holes:-1,min_area:100,split:true,seed_depth:10,seed_spacing:24,edge_weight:.12,min_solidity:.82},
 'Faceted crystals':{smooth:2,background:0,threshold:'Otsu',sensitivity:-.02,low_ratio:.88,opening:2,closing:3,holes:-1,min_area:90,split:true,seed_depth:13,seed_spacing:32,edge_weight:.1},
 'Low contrast crystal':{smooth:2,background:0,threshold:'Otsu',sensitivity:-.1,low_ratio:.9,opening:3,closing:2,holes:-1,min_area:1500,split:false,seed_depth:12,seed_spacing:30,edge_weight:0},
 'Porous aggregates':{smooth:2,background:0,threshold:'Otsu',sensitivity:-.02,low_ratio:.88,opening:1,closing:1,holes:0,min_area:150,split:true,seed_depth:22,seed_spacing:50,edge_weight:.05},
 'Pores':{smooth:1,background:12,threshold:'Otsu',sensitivity:0,low_ratio:.85,opening:0,closing:1,holes:0,min_area:8,split:true,seed_depth:2,seed_spacing:5,edge_weight:0,polarity:'Dark'},
 'Grains':{smooth:1.5,background:0,threshold:'Otsu',sensitivity:0,low_ratio:.8,opening:1,closing:2,holes:-1,min_area:50,split:true,seed_depth:7,seed_spacing:15,edge_weight:.5},
 'Contrast regions':{smooth:1,background:0,threshold:'Otsu',sensitivity:0,low_ratio:1,opening:0,closing:0,holes:0,min_area:10,split:false,seed_depth:5,seed_spacing:10,edge_weight:0},
 'TEM dark particles':{smooth:4,background:0,threshold:'Manual',manual_threshold:.42,low_ratio:1,opening:2,closing:4,holes:0,min_area:4000,split:true,seed_depth:16,seed_spacing:100,edge_weight:0,min_solidity:.85,polarity:'Dark'}};
const BASE={mode:'Generic particles',threshold:'Otsu',polarity:'Bright',smooth:1,denoise:'Gaussian',background:0,background_method:'Top hat',sensitivity:0,manual_threshold:.5,low_ratio:.8,opening:1,closing:2,holes:0,min_area:20,max_area:0,split:true,seed_depth:4,seed_spacing:12,edge_weight:0,exclude_edge:true};
const preset=mode=>({...BASE,mode,...(PRESETS[mode]||{}),polarity:(PRESETS[mode]||{}).polarity||'Bright'});
function validate(s){for(const k of ['smooth','background','opening','closing','min_area','max_area','seed_depth','seed_spacing'])if(!Number.isFinite(s[k])||s[k]<0)throw Error(k+' must be nonnegative');
 if(!(s.low_ratio>=0&&s.low_ratio<=1&&s.edge_weight>=0&&s.edge_weight<=1&&s.manual_threshold>=0&&s.manual_threshold<=1))throw Error('Ratios and manual threshold must be 0–1.');
 if(!(s.sensitivity>=-.5&&s.sensitivity<=.5))throw Error('Sensitivity must be -0.5 to +0.5.');if(s.holes<-1||s.seed_spacing<1)throw Error('Invalid morphology / marker setting.');
 if(s.max_area&&s.max_area<s.min_area)throw Error('Maximum area is less than minimum area.');if(Math.max(s.opening,s.closing)>100||s.background>2000||s.smooth>100)throw Error('Filter radius too large.')}
// ------------------------------------------------------------ filters
const refl=(i,n)=>{if(n===1)return 0;let p=2*n;i%=p;if(i<0)i+=p;return i<n?i:p-1-i};
function gauss1d(sigma){let r=Math.floor(4*sigma+.5),k=new Float64Array(2*r+1),s=0;for(let i=-r;i<=r;i++){k[i+r]=Math.exp(-.5*i*i/(sigma*sigma));s+=k[i+r]}for(let i=0;i<k.length;i++)k[i]/=s;return [k,r]}
function gaussian(a,w,h,sigma){if(!(sigma>0))return Float64Array.from(a);let [k,r]=gauss1d(sigma),t=new Float64Array(w*h),o=new Float64Array(w*h),line=new Float64Array(Math.max(w,h)+2*r);
 for(let y=0;y<h;y++){let b=y*w;for(let i=-r;i<w+r;i++)line[i+r]=a[b+refl(i,w)];for(let x=0;x<w;x++){let s=0;for(let j=0;j<k.length;j++)s+=k[j]*line[x+j];t[b+x]=s}}
 for(let x=0;x<w;x++){for(let i=-r;i<h+r;i++)line[i+r]=t[refl(i,h)*w+x];for(let y=0;y<h;y++){let s=0;for(let j=0;j<k.length;j++)s+=k[j]*line[y+j];o[y*w+x]=s}}return o}
function median(a,w,h,size){let r=size>>1,o=new Float64Array(w*h),buf=new Float64Array(size*size);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let n=0;for(let dy=-r;dy<=r;dy++){let yy=refl(y+dy,h)*w;for(let dx=-r;dx<=r;dx++)buf[n++]=a[yy+refl(x+dx,w)]}let s=buf.subarray(0,n).sort();o[y*w+x]=s[n>>1]}return o}
function ellipseRows(r){let rows=[];for(let dy=-r;dy<=r;dy++)rows.push([dy,Math.round(Math.sqrt(Math.max(0,r*r-dy*dy)))]);return rows}
function runFilter(src,w,h,half,isMin,out){// 1D running min/max along rows, window [x-half,x+half], outside ignored (OpenCV default border)
 const n=2*half+1,g=new Float64Array(w+n),hh=new Float64Array(w+n),pad=isMin?Infinity:-Infinity,f=isMin?Math.min:Math.max;for(let y=0;y<h;y++){let b=y*w,L=w+2*half;for(let i=0;i<L;i++){let x=i-half;g[i]=x>=0&&x<w?src[b+x]:pad}for(let i=0;i<L;i++)hh[i]=i%n===0?g[i]:f(hh[i-1],g[i]);let rr=new Float64Array(L);for(let i=L-1;i>=0;i--)rr[i]=(i%n===n-1||i===L-1)?g[i]:f(rr[i+1],g[i]);for(let x=0;x<w;x++){let i=x,j=x+2*half;out[b+x]=half?f(rr[i],hh[j]):g[i]}}}
function morph(a,w,h,r,isMin){if(r<=0)return Float64Array.from(a);let out=new Float64Array(w*h).fill(isMin?Infinity:-Infinity),tmp=new Float64Array(w*h),f=isMin?Math.min:Math.max,cache=new Map();
 for(const [dy,dx] of ellipseRows(r)){if(!cache.has(dx)){let t=new Float64Array(w*h);runFilter(a,w,h,dx,isMin,t);cache.set(dx,t)}let t=cache.get(dx);for(let y=0;y<h;y++){let yy=y+dy;if(yy<0||yy>=h)continue;let b=y*w,c=yy*w;for(let x=0;x<w;x++)out[b+x]=f(out[b+x],t[c+x])}}return out}
const opening=(a,w,h,r)=>morph(morph(a,w,h,r,true),w,h,r,false),closing=(a,w,h,r)=>morph(morph(a,w,h,r,false),w,h,r,true);
function resize(src,sw,sh,w,h){let o=new Float64Array(w*h),fx=sw/w,fy=sh/h;for(let y=0;y<h;y++){let sy=(y+.5)*fy-.5,y0=Math.floor(sy),ty=sy-y0,ya=Math.min(sh-1,Math.max(0,y0)),yb=Math.min(sh-1,Math.max(0,y0+1));if(sy<0){ya=yb=0;ty=0}
 for(let x=0;x<w;x++){let sx=(x+.5)*fx-.5,x0=Math.floor(sx),tx=sx-x0,xa=Math.min(sw-1,Math.max(0,x0)),xb=Math.min(sw-1,Math.max(0,x0+1));if(sx<0){xa=xb=0;tx=0}o[y*w+x]=(1-ty)*((1-tx)*src[ya*sw+xa]+tx*src[ya*sw+xb])+ty*((1-tx)*src[yb*sw+xa]+tx*src[yb*sw+xb])}}return o}
function percentile(arr,qs){let s=Float64Array.from(arr).sort(),n=s.length;return qs.map(q=>{let p=q/100*(n-1),i=Math.floor(p),f=p-i;return i+1<n?s[i]+f*(s[i+1]-s[i]):s[n-1]})}
function prepare(img,w,h,s){let a=Float64Array.from(img,v=>s.polarity==='Bright'?v:1-v);
 if(s.smooth>0){if(s.denoise==='Median')a=median(a,w,h,2*Math.round(s.smooth)+1);else if(s.denoise==='Gaussian')a=gaussian(a,w,h,s.smooth)}
 if(s.background>0){if(s.background_method==='Gaussian'){let b=gaussian(a,w,h,s.background);a=a.map((v,i)=>v-b[i])}else{let r=Math.round(s.background),f=Math.max(1,Math.ceil(r/35)),rr=Math.max(1,Math.round(r/f)),sw=Math.ceil(w/f),sh=Math.ceil(h/f),small=new Float64Array(sw*sh);for(let y=0;y<sh;y++)for(let x=0;x<sw;x++)small[y*sw+x]=Math.fround(a[y*f*w+x*f]);let bg=opening(small,sw,sh,rr);if(f>1)bg=resize(bg,sw,sh,w,h);a=a.map((v,i)=>v-bg[i])}}
 let [lo,hi]=percentile(a,[.2,99.8]),d=Math.max(hi-lo,1e-8);return a.map(v=>Math.fround(Math.min(1,Math.max(0,(v-lo)/d))))}
// ------------------------------------------------------------ thresholds (scikit-image)
function histogram(v,nb=256){let mn=Infinity,mx=-Infinity;for(const x of v){if(x<mn)mn=x;if(x>mx)mx=x}let h=new Float64Array(nb),wd=(mx-mn)/nb;for(const x of v){let i=wd>0?Math.floor((x-mn)/wd):0;if(i>=nb)i=nb-1;h[i]++}return [h,Array.from({length:nb},(_,i)=>mn+wd*(i+.5)),mn,mx]}
function otsu(v){let [h,c,mn,mx]=histogram(v);if(mn===mx)return mn;let n=h.length,w1=new Float64Array(n),w2=new Float64Array(n),m1=new Float64Array(n),m2=new Float64Array(n),s=0,sc=0;for(let i=0;i<n;i++){s+=h[i];sc+=h[i]*c[i];w1[i]=s;m1[i]=sc/s}s=0;sc=0;for(let i=n-1;i>=0;i--){s+=h[i];sc+=h[i]*c[i];w2[i]=s;m2[i]=sc/s}let best=-1,bi=0;for(let i=0;i<n-1;i++){let v12=w1[i]*w2[i+1]*(m1[i]-m2[i+1])**2;if(v12>best){best=v12;bi=i}}return c[bi]}
function triangle(v){let [h,c]=histogram(v),nb=h.length,pk=0;for(let i=1;i<nb;i++)if(h[i]>h[pk])pk=i;let nz=[];h.forEach((x,i)=>{if(x)nz.push(i)});let lo=nz[0],hi=nz.at(-1);if(lo===hi)return v[0];let flip=pk-lo<hi-pk,hh=Array.from(h);if(flip){hh.reverse();lo=nb-hi-1;pk=nb-pk-1}let width=pk-lo,ph=hh[pk],norm=Math.sqrt(ph*ph+width*width);ph/=norm;width/=norm;let best=-Infinity,bi=0;for(let x=0;x<pk-lo;x++){let L=ph*x-width*hh[x+lo];if(L>best){best=L;bi=x}}let lev=bi+lo;if(flip)lev=nb-lev-1;return c[lev]}
function li(v){let s=Float64Array.from(v).sort(),mn=s[0];if(mn===s.at(-1))return mn;let tol=Infinity;for(let i=1;i<s.length;i++){let d=s[i]-s[i-1];if(d>0&&d<tol)tol=d}tol/=2;let mean=0;for(const x of v)mean+=x;mean/=v.length;let tn=mean-mn,tc=-2*tol;while(Math.abs(tn-tc)>tol){tc=tn;let sf=0,nf=0,sb=0,nb=0;for(const x0 of v){let x=x0-mn;if(x>tc){sf+=x;nf++}else{sb+=x;nb++}}let mf=sf/nf,mb=sb/nb;if(mb===0)break;tn=(mb-mf)/(Math.log(mb)-Math.log(mf))}return tn+mn}
const THRESHOLDS={Otsu:otsu,Li:li,Triangle:triangle};
function propagate(seed,allow,w,h){let m=new Uint8Array(w*h),st=[];for(let i=0;i<w*h;i++)if(seed[i]&&allow[i]){m[i]=1;st.push(i)}while(st.length){let i=st.pop(),x=i%w,y=(i-x)/w;for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,y>0?i-w:-1,y<h-1?i+w:-1])if(j>=0&&!m[j]&&allow[j]){m[j]=1;st.push(j)}}return m}
function thresholdImage(a,w,h,s){let mn=Infinity,mx=-Infinity;for(const v of a){if(v<mn)mn=v;if(v>mx)mx=v}if(mx-mn<1e-7)return [new Uint8Array(w*h),0];
 let t=s.threshold==='Manual'?s.manual_threshold:(THRESHOLDS[s.threshold]||otsu)(a);t=Math.min(1,Math.max(0,t-s.sensitivity));let b=percentile(a,[10])[0],low=Math.min(t,b+s.low_ratio*(t-b)),high=Uint8Array.from(a,v=>v>t?1:0);
 return [s.low_ratio<1?propagate(high,Uint8Array.from(a,v=>v>low?1:0),w,h):high,t]}
// ------------------------------------------------------------ binary morphology & labels
function bmorph(m,w,h,r,dil){// OpenCV ellipse SE; outside = 0 for dilation, 1 for erosion
 let a=Float64Array.from(m),o=morph(a,w,h,r,!dil);return Uint8Array.from(o,v=>v>.5?1:0)}
const bclose=(m,w,h,r)=>bmorph(bmorph(m,w,h,r,true),w,h,r,false),bopen=(m,w,h,r)=>bmorph(bmorph(m,w,h,r,false),w,h,r,true);
function label(m,w,h,conn8){let L=new Int32Array(w*h),n=0,st=[];for(let i=0;i<w*h;i++){if(!m[i]||L[i])continue;L[i]=++n;st.push(i);while(st.length){let k=st.pop(),x=k%w,y=(k-x)/w;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy||(!conn8&&dx&&dy))continue;let xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;let j=yy*w+xx;if(m[j]&&!L[j]){L[j]=n;st.push(j)}}}}return [L,n]}
function fillHoles(m,w,h,maxArea){let bg=Uint8Array.from(m,v=>v?0:1),[L,n]=label(bg,w,h,false),size=new Int32Array(n+1),edge=new Uint8Array(n+1);for(let i=0;i<w*h;i++){if(L[i]){size[L[i]]++;let x=i%w,y=(i-x)/w;if(x===0||y===0||x===w-1||y===h-1)edge[L[i]]=1}}
 return Uint8Array.from(m,(v,i)=>v||(L[i]&&!edge[L[i]]&&(maxArea<0||size[L[i]]<=maxArea))?1:0)}
function cleanMask(m,w,h,s){if(s.closing)m=bclose(m,w,h,s.closing);if(s.holes<0)m=fillHoles(m,w,h,-1);else if(s.holes>0)m=fillHoles(m,w,h,s.holes);if(s.opening)m=bopen(m,w,h,s.opening);return m}
// exact Euclidean distance transform (Felzenszwalb) to nearest zero pixel
function edt(m,w,h){const INF=1e20,f=new Float64Array(Math.max(w,h)),d=new Float64Array(Math.max(w,h)),v=new Int32Array(Math.max(w,h)),z=new Float64Array(Math.max(w,h)+1),D=new Float64Array(w*h);
 const dt=n=>{let k=0;v[0]=0;z[0]=-INF;z[1]=INF;for(let q=1;q<n;q++){let s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);while(s<=z[k]){k--;s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k])}k++;v[k]=q;z[k]=s;z[k+1]=INF}k=0;for(let q=0;q<n;q++){while(z[k+1]<q)k++;d[q]=(q-v[k])**2+f[v[k]]}};
 for(let x=0;x<w;x++){for(let y=0;y<h;y++)f[y]=m[y*w+x]?INF:0;dt(h);for(let y=0;y<h;y++)D[y*w+x]=d[y]}for(let y=0;y<h;y++){for(let x=0;x<w;x++)f[x]=D[y*w+x];dt(w);for(let x=0;x<w;x++)D[y*w+x]=Math.sqrt(d[x])}return D}
// grayscale reconstruction by dilation (Vincent hybrid algorithm, 8-connectivity)
function reconstruct(seed,mask,w,h){let J=Float64Array.from(seed,(v,i)=>Math.min(v,mask[i])),N=(x,y,f)=>{for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;let xx=x+dx,yy=y+dy;if(xx>=0&&yy>=0&&xx<w&&yy<h)f(yy*w+xx,dy*3+dx)}};
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=y*w+x,m=J[i];N(x,y,(j,o)=>{if(o<0&&J[j]>m)m=J[j]});J[i]=Math.min(m,mask[i])}
 let q=[];for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){let i=y*w+x,m=J[i];N(x,y,(j,o)=>{if(o>0&&J[j]>m)m=J[j]});J[i]=Math.min(m,mask[i]);N(x,y,(j,o)=>{if(o>0&&J[j]<J[i]&&J[j]<mask[j])q.push(j)})}
 for(let k=0;k<q.length;k++){let p=q[k],x=p%w,y=(p-x)/w;N(x,y,j=>{if(J[j]<J[p]&&mask[j]!==J[j]){J[j]=Math.min(J[p],mask[j]);q.push(j)}})}return J}
function hMaxima(img,w,h,hh){let mn=Infinity,mx=-Infinity;for(const v of img){if(v<mn)mn=v;if(v>mx)mx=v}if(hh>mx-mn)return new Uint8Array(w*h);const eps=2*2.220446049250313e-16;
 let res=img.map(v=>eps*Math.abs(v)),hc=new Float64Array(w*h),sh=new Float64Array(w*h);for(let i=0;i<w*h;i++){let H=hh<res[i]?res[i]:hh;hc[i]=H-res[i]/2;sh[i]=img[i]-H}
 let rec=reconstruct(sh,img,w,h);return Uint8Array.from(img,(v,i)=>v-rec[i]>=hc[i]?1:0)}
function sobel(a,w,h){let o=new Float64Array(w*h),g=(x,y)=>a[refl(y,h)*w+refl(x,w)];for(let y=0;y<h;y++)for(let x=0;x<w;x++){let gx=((g(x+1,y-1)-g(x-1,y-1))+2*(g(x+1,y)-g(x-1,y))+(g(x+1,y+1)-g(x-1,y+1)))/4,gy=((g(x-1,y+1)-g(x-1,y-1))+2*(g(x,y+1)-g(x,y-1))+(g(x+1,y+1)-g(x+1,y-1)))/4;o[y*w+x]=Math.sqrt((gx*gx+gy*gy)/2)}return o}
class Heap{constructor(){this.a=[]}push(v){let a=this.a;a.push(v);let i=a.length-1;while(i){let p=(i-1)>>1;if(this.lt(a[i],a[p])){[a[i],a[p]]=[a[p],a[i]];i=p}else break}}pop(){let a=this.a,t=a[0],l=a.pop();if(a.length){a[0]=l;let i=0;for(;;){let L=2*i+1,R=L+1,m=i;if(L<a.length&&this.lt(a[L],a[m]))m=L;if(R<a.length&&this.lt(a[R],a[m]))m=R;if(m===i)break;[a[i],a[m]]=[a[m],a[i]];i=m}}return t}lt(x,y){return x[0]<y[0]||(x[0]===y[0]&&x[1]<y[1])}get size(){return this.a.length}}
function watershed(topo,markers,mask,w,h){let L=Int32Array.from(markers),hp=new Heap(),age=0;for(let i=0;i<w*h;i++)if(L[i]){let x=i%w,y=(i-x)/w;for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,y>0?i-w:-1,y<h-1?i+w:-1])if(j>=0&&!L[j]&&mask[j]){hp.push([topo[i],age++,i]);break}}
 while(hp.size){let [,,i]=hp.pop(),x=i%w,y=(i-x)/w;for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,y>0?i-w:-1,y<h-1?i+w:-1]){if(j<0||L[j]||!mask[j])continue;L[j]=L[i];hp.push([topo[j],age++,j])}}return L}
function splitMask(m,a,w,h,s){let [cc,ncc]=label(m,w,h,true),markers=new Int32Array(w*h);if(!s.split||!ncc)return [cc,markers];
 let dist=edt(m,w,h),ds=gaussian(dist,w,h,Math.max(.7,s.smooth*.7)),mx=hMaxima(ds,w,h,Math.max(.1,s.seed_depth));for(let i=0;i<w*h;i++)mx[i]&=m[i];
 let [ml,nm]=label(mx,w,h,true),best=new Int32Array(nm+1).fill(-1);for(let i=0;i<w*h;i++){let k=ml[i];if(k&&(best[k]<0||ds[i]>ds[best[k]]))best[k]=i}
 let coords=Array.from(best.slice(1)).filter(i=>i>=0).sort((p,q)=>ds[q]-ds[p]),kept=[];for(const p of coords){let px=p%w,py=(p-px)/w;if(!kept.some(q=>{let qx=q%w,qy=(q-qx)/w;return cc[p]===cc[q]&&Math.hypot(px-qx,py-qy)<s.seed_spacing}))kept.push(p)}
 kept.forEach((p,i)=>markers[p]=i+1);let nid=kept.length+1,has=new Uint8Array(ncc+1),bi=new Int32Array(ncc+1).fill(-1);for(let i=0;i<w*h;i++){let c=cc[i];if(!c)continue;if(markers[i])has[c]=1;if(bi[c]<0||ds[i]>ds[bi[c]])bi[c]=i}for(let c=1;c<=ncc;c++)if(!has[c])markers[bi[c]]=nid++;
 let dm=0;for(const v of ds)if(v>dm)dm=v;let topo=new Float64Array(w*h);if(s.edge_weight>0){let g=sobel(a,w,h),gm=[];for(let i=0;i<w*h;i++)if(m[i])gm.push(g[i]);let p=Math.max(percentile(gm,[99])[0],1e-8);for(let i=0;i<w*h;i++)topo[i]=-(1-s.edge_weight)*ds[i]/Math.max(dm,1e-8)+s.edge_weight*Math.min(2,Math.max(0,g[i]/p))}else for(let i=0;i<w*h;i++)topo[i]=-ds[i]/Math.max(dm,1e-8);
 return [watershed(topo,markers,m,w,h),markers]}
function analyse(img,w,h,settings,progress=()=>{}){let s={...BASE,...settings};validate(s);progress('Preprocessing');let a=prepare(img,w,h,s);progress('Thresholding');let [m,t]=thresholdImage(a,w,h,s);m=cleanMask(m,w,h,s);progress('Separating regions');let [L]=splitMask(m,a,w,h,s);
 let n=0;for(const v of L)if(v>n)n=v;let cnt=new Int32Array(n+1);for(const v of L)cnt[v]++;let keep=Uint8Array.from(cnt,(c,k)=>k>0&&c>=s.min_area&&(!s.max_area||c<=s.max_area)?1:0);let edge=new Set();
 if(s.exclude_edge){for(let x=0;x<w;x++){edge.add(L[x]);edge.add(L[(h-1)*w+x])}for(let y=0;y<h;y++){edge.add(L[y*w]);edge.add(L[y*w+w-1])}}
 let map=new Int32Array(n+1),k=0;for(let i=1;i<=n;i++)if(keep[i]&&!edge.has(i))map[i]=++k;for(let i=0;i<w*h;i++)L[i]=map[L[i]];return {labels:L,n:k,threshold:t,work:a,mask:m,excludedEdge:[...edge].filter(v=>v>0&&keep[v]).length}}
// ------------------------------------------------------------ contours (pixel-crack outlines, holes ignored)
function outlines(L,w,h,n){let out=Array.from({length:n+1},()=>[]),lab=(x,y)=>x<0||y<0||x>=w||y>=h?0:L[y*w+x];
 for(let k=1;k<=n;k++)out[k]=null;let first=new Int32Array(n+1).fill(-1);for(let i=0;i<w*h;i++)if(L[i]&&first[L[i]]<0)first[L[i]]=i;
 for(let k=1;k<=n;k++){if(first[k]<0)continue;let x0=first[k]%w,y0=(first[k]-x0)/w,x=x0,y=y0,dir=0,pts=[],guard=0;// start at top-left corner of the first (top-most, left-most) pixel, walking right along its top edge; region kept on the right
  const ins=(cx,cy)=>lab(cx,cy)===k;// corner walk: at corner (x,y) heading dir (0 E,1 S,2 W,3 N)
  for(;;){let right=[[ins(x,y),ins(x,y-1)],[ins(x-1,y),ins(x,y)],[ins(x-1,y-1),ins(x-1,y)],[ins(x,y-1),ins(x-1,y-1)]],d=-1;// per heading: [pixel on the right, pixel on the left]
   for(const nd of [(dir+3)%4,dir,(dir+1)%4]){let [fr,fl]=right[nd];if(fr&&!fl){d=nd;break}}// left turn first keeps 8-connected pixels in one outline
   if(d<0||(pts.length&&x===x0&&y===y0&&d===0)||++guard>4*w*h+8)break;pts.push([x,y]);dir=d;x+=[1,0,-1,0][dir];y+=[0,1,0,-1][dir]}
  let c=[];for(let i=0;i<pts.length;i++){let p=pts[(i+pts.length-1)%pts.length],q=pts[i],r=pts[(i+1)%pts.length];if((q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0])!==0)c.push(q)}out[k]=c}return out}
// ------------------------------------------------------------ measurements
const shoelace=p=>{let a=0;for(let i=0;i<p.length;i++){let q=p[(i+1)%p.length];a+=p[i][0]*q[1]-q[0]*p[i][1]}return a/2};
const isCrack=p=>p._auto!==false&&p.length>=4&&p.every((v,i)=>{let q=p[(i+1)%p.length];return Number.isInteger(v[0])&&Number.isInteger(v[1])&&(v[0]===q[0]||v[1]===q[1])});
function midContour(p){let c=[];for(let i=0;i<p.length;i++){let a=p[i],b=p[(i+1)%p.length],dx=Math.sign(b[0]-a[0]),dy=Math.sign(b[1]-a[1]),n=Math.abs(b[0]-a[0])+Math.abs(b[1]-a[1]);for(let k=0;k<n;k++)c.push([a[0]+dx*(k+.5),a[1]+dy*(k+.5)])}return c}
function hull(pts){let p=pts.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),lo=[],up=[];for(const q of p){while(lo.length>=2&&cr(lo.at(-2),lo.at(-1),q)<=0)lo.pop();lo.push(q)}for(const q of p.reverse()){while(up.length>=2&&cr(up.at(-2),up.at(-1),q)<=0)up.pop();up.push(q)}lo.pop();up.pop();return lo.concat(up)}
function dp(c0,eps){// OpenCV approxPolyDP (closed curve) -> number of vertices
 let src=c0.concat([c0[0]]),count=src.length,top=0,stack=[],out=[],pos=0,start=null,pt,end,rs=[0,0],sl=[0,0],le=false;if(count<2)return count;eps*=eps;
 const RD=()=>{let p=src[pos];if(++pos>=count)pos=0;return p};
 for(let i=0;i<3;i++){let md=0;pos=(pos+rs[0])%count;start=RD();for(let j=1;j<count;j++){pt=RD();let d=(pt[0]-start[0])**2+(pt[1]-start[1])**2;if(d>md){md=d;rs[0]=j}}le=md<=eps}
 if(!le){rs[1]=sl[0]=pos%count;sl[1]=rs[0]=(rs[0]+sl[0])%count;stack.push(rs.slice(),sl.slice())}else out.push(start);
 while(stack.length){let s2=stack.pop();sl=s2;end=src[sl[1]];pos=sl[0];start=RD();if(pos!==sl[1]){let dx=end[0]-start[0],dy=end[1]-start[1],L2=dx*dx+dy*dy,mx=0;while(pos!==sl[1]){pt=RD();let pr=(pt[0]-start[0])*dx+(pt[1]-start[1])*dy,d2;if(pr<0)d2=((pt[0]-start[0])**2+(pt[1]-start[1])**2)*L2;else if(pr>L2)d2=((pt[0]-end[0])**2+(pt[1]-end[1])**2)*L2;else{let d=(pt[1]-start[1])*dx-(pt[0]-start[0])*dy;d2=d*d}if(d2>mx){mx=d2;rs[0]=(pos+count-1)%count}}le=!(mx>eps*L2)}else{le=true;start=src[sl[0]]}
  if(le)out.push(start);else{rs[1]=sl[1];sl=[sl[0],rs[0]];stack.push(rs.slice(),sl.slice())}}
 let dst=out,n=dst.length,nc=n;pos=n-1;const RDD=()=>{let p=dst[pos];if(++pos>=n)pos=0;return p};start=RDD();let wpos=pos;pt=RDD();
 for(let i=0;i<n&&nc>2;i++){end=RDD();let dx=end[0]-start[0],dy=end[1]-start[1],dist=Math.abs((pt[0]-start[0])*dy-(pt[1]-start[1])*dx),sip=(pt[0]-start[0])*(end[0]-pt[0])+(pt[1]-start[1])*(end[1]-pt[1]);
  if(dist*dist<=.5*eps*(dx*dx+dy*dy)&&(dx!==0||dy!==0)&&sip>=0){nc--;dst[wpos]=start=end;if(++wpos>=n)wpos=0;pt=RDD();i++;continue}dst[wpos]=start=pt;if(++wpos>=n)wpos=0;pt=end}return nc}
function minRect(H){if(H.length<3)return [NaN,NaN];let best=Infinity,res=[NaN,NaN];for(let i=0;i<H.length;i++){let a=H[i],b=H[(i+1)%H.length],ex=b[0]-a[0],ey=b[1]-a[1],l=Math.hypot(ex,ey);if(!l)continue;ex/=l;ey/=l;let u0=Infinity,u1=-Infinity,v0=Infinity,v1=-Infinity;for(const p of H){let u=p[0]*ex+p[1]*ey,v=-p[0]*ey+p[1]*ex;u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v)}let A=(u1-u0)*(v1-v0);if(A<best){best=A;res=[Math.max(u1-u0,v1-v0),Math.min(u1-u0,v1-v0)]}}return res}
function shapeName(circ,elong,sol,n){if(sol<.8)return 'Irregular / concave';if(elong>=3)return 'Rod-like';if(elong>=1.45)return 'Elongated';if(n===3&&sol>.9)return 'Triangular';if(n===4&&sol>.9)return 'Quadrilateral';if((n===5||n===6)&&sol>.9)return 'Faceted';return circ>=.85&&elong<1.2?'Circular':'Near-circular'}
const pip=(x,y,p)=>{let ok=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let [a,b]=p[i],[c,d]=p[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)ok=!ok}return ok};
function measure(p,cal=1,gray=null,gw=0){let crack=isCrack(p),A=Math.abs(shoelace(p)),c=crack?midContour(p):p,per=0;for(let i=0;i<c.length;i++){let q=c[(i+1)%c.length];per+=Math.hypot(q[0]-c[i][0],q[1]-c[i][1])}
 let H=hull(c),hp=0,fmax=0,fmin=0;for(let i=0;i<H.length;i++){let q=H[(i+1)%H.length];hp+=Math.hypot(q[0]-H[i][0],q[1]-H[i][1]);for(let j=i+1;j<H.length;j++)fmax=Math.max(fmax,Math.hypot(H[i][0]-H[j][0],H[i][1]-H[j][1]))}
 if(H.length>=3){fmin=Infinity;for(let i=0;i<H.length;i++){let q=H[(i+1)%H.length],ex=q[0]-H[i][0],ey=q[1]-H[i][1],l=Math.max(Math.hypot(ex,ey),1e-12),nx=-ey/l,ny=ex/l,lo=Infinity,hi=-Infinity;for(const r of H){let v=r[0]*nx+r[1]*ny;lo=Math.min(lo,v);hi=Math.max(hi,v)}fmin=Math.min(fmin,hi-lo)}}
 // area moments of the polygon (for pixel outlines these equal the pixel moments + 1/12, as in the desktop)
 let a2=0,cx=0,cy=0,sxx=0,syy=0,sxy=0;for(let i=0;i<p.length;i++){let [x0,y0]=p[i],[x1,y1]=p[(i+1)%p.length],cr=x0*y1-x1*y0;a2+=cr;cx+=(x0+x1)*cr;cy+=(y0+y1)*cr;sxx+=(x0*x0+x0*x1+x1*x1)*cr;syy+=(y0*y0+y0*y1+y1*y1)*cr;sxy+=(x0*y1+2*x0*y0+2*x1*y1+x1*y0)*cr}
 let sa=a2/2;cx/=3*a2;cy/=3*a2;let Ixx=sxx/12/sa-cx*cx,Iyy=syy/12/sa-cy*cy,Ixy=sxy/24/sa-cx*cy;let tr=(Ixx+Iyy)/2,dd=Math.sqrt(((Ixx-Iyy)/2)**2+Ixy*Ixy),e1=Math.max(tr+dd,1e-12),e0=Math.max(tr-dd,1e-12),major=4*Math.sqrt(e1),minor=4*Math.sqrt(e0);
 let vx=Ixy,vy=e1-Ixx;if(Math.abs(vx)<1e-15&&Math.abs(vy)<1e-15){vx=Ixx>=Iyy?1:0;vy=Ixx>=Iyy?0:1}let orient=((Math.atan2(-vy,vx)*180/Math.PI)%180+180)%180;
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(const q of p){x0=Math.min(x0,q[0]);x1=Math.max(x1,q[0]);y0=Math.min(y0,q[1]);y1=Math.max(y1,q[1])}
 let convex=Math.abs(shoelace(H)),mi=NaN;if(crack){// skimage solidity: pixel area / pixel count of the convex hull image; mean intensity over the region
  let cnt=0,sum=0,ns=0,inH=(X,Y)=>{for(let i=0;i<H.length;i++){let a=H[i],b=H[(i+1)%H.length];if((b[0]-a[0])*(Y-a[1])-(b[1]-a[1])*(X-a[0])< -1e-10)return false}return true};for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){let X=x+.5,Y=y+.5;if(inH(X,Y))cnt++;if(gray&&pip(X,Y,p)){sum+=gray[y*gw+x];ns++}}convex=Math.max(cnt,A);if(ns)mi=sum/ns/255}
 else if(gray){let sum=0,ns=0;for(let y=Math.max(0,Math.floor(y0));y<Math.ceil(y1);y++)for(let x=Math.max(0,Math.floor(x0));x<Math.ceil(x1);x++)if(pip(x+.5,y+.5,p)){sum+=gray[y*gw+x];ns++}if(ns)mi=sum/ns/255}
 let sol=Math.min(1,A/Math.max(convex,1e-12)),circ=Math.min(1,4*Math.PI*A/Math.max(per,1e-9)**2),elong=major/minor,n=dp(c,.02*per),[rl,rw]=minRect(H),rect=rw>0?Math.min(1,A/(rl*rw)):NaN,edgeL=rw>0&&rl/rw<=1.25&&rect>=.86?(rl+rw)/2:NaN,f=cal;
 return {x_px:cx,y_px:cy,x:cx*f,y:cy*f,area:A*f*f,ecd:2*Math.sqrt(A/Math.PI)*f,feret_max:fmax*f,feret_min:fmin*f,major_axis:major*f,minor_axis:minor*f,perimeter:per*f,aspect_ratio:fmax/Math.max(fmin,1e-12),elongation:elong,circularity:circ,solidity:sol,convexity:Math.min(1,hp/Math.max(per,1e-12)),eccentricity:Math.sqrt(Math.max(0,1-(minor/major)**2)),orientation_deg:orient,polygon_vertices:n,mean_intensity:mi,shape:shapeName(circ,elong,sol,n),extent:A/Math.max((x1-x0)*(y1-y0),1e-12),rect_length:rl*f,rect_width:rw*f,rectangularity:rect,edge_length:edgeL*f,auto:crack}}
function nearest(rows){rows.forEach(r=>{let b=Infinity;for(const q of rows)if(q!==r)b=Math.min(b,Math.hypot(q.x-r.x,q.y-r.y));r.nearest_center=rows.length>1?b:NaN});return rows}
function statistics(values){let a=values.filter(Number.isFinite);if(!a.length)return {n:0};let s=a.slice().sort((x,y)=>x-y),n=s.length,q=p=>{let k=p/100*(n-1),i=Math.floor(k);return i+1<n?s[i]+(k-i)*(s[i+1]-s[i]):s[n-1]},mean=a.reduce((x,y)=>x+y,0)/n,sd=n>1?Math.sqrt(a.reduce((x,y)=>x+(y-mean)**2,0)/(n-1)):NaN,[d10,d50,d90]=[q(10),q(50),q(90)];
 return {n,mean,sd,median:d50,min:s[0],max:s[n-1],D10:d10,D50:d50,D90:d90,span:d50>0?(d90-d10)/d50:NaN,cv_percent:mean?100*sd/mean:NaN}}
const COLUMNS=['id','x_px','y_px','x','y','area','ecd','feret_max','feret_min','major_axis','minor_axis','perimeter','aspect_ratio','elongation','circularity','solidity','convexity','eccentricity','orientation_deg','polygon_vertices','mean_intensity','shape','extent','nearest_center','rect_length','rect_width','rectangularity','edge_length','source'];
root.PBSEM={PRESETS,BASE,preset,validate,prepare,thresholdImage,cleanMask,splitMask,analyse,outlines,measure,nearest,statistics,COLUMNS,otsu,li,triangle,gaussian,edt,hMaxima,label,isCrack};
if(typeof module!=='undefined')module.exports=root.PBSEM;
})(typeof window==='undefined'?globalThis:window);

(function(root){
const C=root.PBSem,A=root.PBSemAdvanced;
const median=a=>{a=a.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:NaN};
function radial(gray,w,h,p,options={}){
 let sum=0,cx=0,cy=0;for(let i=0;i<p.length;i++){let a=p[i],b=p[(i+1)%p.length],z=a[0]*b[1]-b[0]*a[1];sum+=z;cx+=(a[0]+b[0])*z;cy+=(a[1]+b[1])*z}if(Math.abs(sum)<1e-8)return null;cx/=3*sum;cy/=3*sum;
 const area=C.area(p),r=Math.sqrt(area/Math.PI),base={outer:2*r,cx,cy};if(r<12||!C.inside(p,cx,cy))return base;
 if(area/Math.max(1,C.area(A.hull(p)))<.85||A.platelet(p).aspect_ratio>1.35)return base;
 let pad=Math.ceil(r*1.1)+5,x0=Math.max(0,Math.floor(cx)-pad),y0=Math.max(0,Math.floor(cy)-pad),x1=Math.min(w,Math.ceil(cx)+pad+1),y1=Math.min(h,Math.ceil(cy)+pad+1),W=x1-x0,H=y1-y0,g=new Float32Array(W*H);for(let y=0;y<H;y++)g.set(gray.subarray((y+y0)*w+x0,(y+y0)*w+x1),y*W);g=A.gaussian(g,W,H,Math.max(1,r*.012));
 const sample=(x,y)=>{x=Math.max(0,Math.min(W-1,x-x0));y=Math.max(0,Math.min(H-1,y-y0));let a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b,c=Math.min(W-1,a+1),d=Math.min(H-1,b+1);return (1-v)*((1-u)*g[b*W+a]+u*g[b*W+c])+v*((1-u)*g[d*W+a]+u*g[d*W+c])};
 const cs=Array.from({length:180},(_,i)=>[Math.cos(i*Math.PI/90),Math.sin(i*Math.PI/90)]),vals=Array.from({length:201},(_,i)=>cs.map(([c,s])=>sample(cx+r*i/200*c,cy+r*i/200*s))),raw=vals.map(median),weights=Array.from({length:13},(_,i)=>Math.exp(-((i-6)**2)/8)),den=weights.reduce((a,b)=>a+b,0),prof=raw.map((_,i)=>weights.reduce((s,k,j)=>s+k*raw[Math.max(0,Math.min(200,i+j-6))],0)/den);
 const center=median(prof.slice(10,50));let j=90;for(let i=91;i<=170;i++)if(prof[i]<prof[j])j=i;let rim=prof[j],contrast=center-rim;if(contrast<(options.innerContrast??.025))return {...base,contrast};
 let level=center-(center-rim)*(options.coreLevel??.5),k=-1;for(let i=30;i<j;i++)if(prof[i]<level&&prof[i+1]<level){k=i;break}if(k<0)return {...base,contrast};
 let frac=Math.max(0,Math.min(1,(prof[k-1]-level)/Math.max(1e-9,prof[k-1]-prof[k]))),pos=(k-1+frac)/200;if(pos<.18||pos>.8)return {...base,contrast};
 let supported=0;for(let a=0;a<180;a++){let c=median(vals.slice(10,50).map(v=>v[a])),b=median(vals.slice(Math.max(90,j-5),Math.min(171,j+6)).map(v=>v[a]));if(c-b>=(options.innerContrast??.025)*.5)supported++}if(supported/180<.6)return {...base,contrast};
 return {...base,inner:2*r*pos,rim:r*(1-pos),contrast}
}
function detect(gray,w,h,o,report){let found=A.detect(gray,w,h,{...o,mode:'TEM ring / core-rim'},report);return found.filter(a=>A.platelet(a.points).aspect_ratio<=1.35)}
root.PBRing={radial,detect};
})(window);
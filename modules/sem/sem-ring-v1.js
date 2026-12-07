(function(root){
const C=root.PBSem,A=root.PBSemAdvanced;
function radial(gray,w,h,p){
 const m=C.measure(p),r=m.diameter/2;if(r<5)return null;
 // Polygon centroid rather than contour vertex average.
 let sum=0,cx=0,cy=0;for(let i=0;i<p.length;i++){let a=p[i],b=p[(i+1)%p.length],z=a[0]*b[1]-b[0]*a[1];sum+=z;cx+=(a[0]+b[0])*z;cy+=(a[1]+b[1])*z}if(Math.abs(sum)<1e-8)return null;cx/=3*sum;cy/=3*sum;
 if(!C.inside(p,cx,cy))return null;
 const n=48,prof=[],bilinear=(x,y)=>{let ix=Math.floor(x),iy=Math.floor(y);if(ix<0||iy<0||ix+1>=w||iy+1>=h)return NaN;let u=x-ix,v=y-iy;return (1-v)*((1-u)*gray[iy*w+ix]+u*gray[iy*w+ix+1])+v*((1-u)*gray[(iy+1)*w+ix]+u*gray[(iy+1)*w+ix+1])};
 for(let j=0;j<=n;j++){let rr=r*j/n,vals=[];for(let k=0;k<64;k++){let a=2*Math.PI*k/64,x=cx+rr*Math.cos(a),y=cy+rr*Math.sin(a),z=bilinear(x,y);if(Number.isFinite(z)&&C.inside(p,x,y))vals.push(z)}prof.push(vals.length>=32?vals.reduce((a,b)=>a+b,0)/vals.length:NaN)}
 const s=prof.map((v,i)=>{let a=prof.slice(Math.max(0,i-2),i+3).filter(Number.isFinite);return a.length?a.reduce((a,b)=>a+b,0)/a.length:NaN});
 let best=0,index=-1;for(let i=8;i<39;i++){let v=Math.abs(s[i+2]-s[i-2]);if(v>best){best=v;index=i}}
 // Do not infer a rim where radial contrast is weak or where no interior boundary is resolved.
 if(index<0||best<.025||m.circularity<.45)return {outer:2*r,cx,cy};
 let inner=2*r*index/n;return {outer:2*r,inner,rim:(2*r-inner)/2,cx,cy,contrast:best};
}
function detect(gray,w,h,o,report){
 const p=C.presets['TEM ring / core-rim']; const base={...o,mode:'TEM ring / core-rim',holes:true};
 // Filled outer silhouettes are segmented before radial intensity is evaluated on original pixels.
 const found=A.detect(gray,w,h,base,(f,s)=>report(f*.82,s));
 let out=[];for(let i=0;i<found.length;i++){let a=found[i],m=C.measure(a.points);if(m.circularity<.45)continue;let ring=radial(gray,w,h,a.points);if(ring)out.push({...a,ring});if(i%10===0)report(.82+.18*i/Math.max(1,found.length),'Measuring radial contrast '+i+' / '+found.length)}report(1,'Core-rim proposals ready');return out
}
root.PBRing={radial,detect};
})(window);
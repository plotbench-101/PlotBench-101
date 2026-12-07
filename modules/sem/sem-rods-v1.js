/* Visible rod segments: Zhang-Suen skeleton, deterministic Hough voting,
 distance-transform width and duplicate suppression. No hidden-end reconstruction. */
(function(root){
const C=root.PBSem,A=root.PBSemAdvanced;
function skeleton(mask,w,h){let a=mask.slice(),changed=true;while(changed){changed=false;for(let pass=0;pass<2;pass++){let del=[];for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){let i=y*w+x;if(!a[i])continue;let p=[a[i-w],a[i-w+1],a[i+1],a[i+w+1],a[i+w],a[i+w-1],a[i-1],a[i-w-1]],n=p.reduce((s,v)=>s+v,0),t=p.reduce((s,v,j)=>s+(!v&&p[(j+1)%8]?1:0),0);if(n<2||n>6||t!==1)continue;if(pass===0?(p[0]*p[2]*p[4]||p[2]*p[4]*p[6]):(p[0]*p[2]*p[6]||p[0]*p[4]*p[6]))continue;del.push(i)}if(del.length)changed=true;for(let i of del)a[i]=0}}return a}
function rectangle(a,b,width){let dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy)||1,x=-dy/l*width/2,y=dx/l*width/2;return [[a[0]+x,a[1]+y],[b[0]+x,b[1]+y],[b[0]-x,b[1]-y],[a[0]-x,a[1]-y]]}
function metrics(r,scale=1){let l=Math.hypot(r.b[0]-r.a[0],r.b[1]-r.a[1]);return {length:l*scale,width:r.width*scale,aspect_ratio:l/r.width,orientation_deg:((Math.atan2(r.a[1]-r.b[1],r.b[0]-r.a[0])*180/Math.PI)%180+180)%180}}
function duplicate(a,b){let dx=a.b[0]-a.a[0],dy=a.b[1]-a.a[1],l=Math.hypot(dx,dy),ux=dx/l,uy=dy/l,ex=b.b[0]-b.a[0],ey=b.b[1]-b.a[1],L=Math.hypot(ex,ey);if(Math.abs((ux*ex+uy*ey)/L)<Math.cos(12*Math.PI/180))return false;let proj=p=>[(p[0]-a.a[0])*ux+(p[1]-a.a[1])*uy,-(p[0]-a.a[0])*uy+(p[1]-a.a[1])*ux],p=proj(b.a),q=proj(b.b);return Math.abs((p[1]+q[1])/2)<Math.max(1,Math.min(a.width,b.width)*.65)&&Math.max(0,Math.min(l,Math.max(p[0],q[0]))-Math.max(0,Math.min(p[0],q[0])))>.55*Math.min(l,L)}
function detect(gray,w,h,o,report=()=>{}){
 let min=Math.max(5,o.rodMin||15),maxWidth=Math.max(1,o.rodWidth||12),gap=Math.max(1,o.rodGap||5);
 report(.03,'Preparing rod foreground');let g=A.gaussian(Float32Array.from(gray,v=>o.dark?1-v:v),w,h,o.smooth??.8);
 if(o.background>0){let bg=C.blur(C.blur(g,w,h,Math.round(o.background)),w,h,Math.round(o.background));g=Float32Array.from(g,(v,i)=>v-bg[i])}g=A.normalize(g);
 let t=o.threshold??C.otsu(g),local=o.local?C.blur(g,w,h,25):null,m=new Uint8Array(g.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=y*w+x;m[i]=(!o.roi||C.inside(o.roi,x+.5,y+.5))&&g[i]>(local?local[i]:t)-.02?1:0}
 if(o.closing)m=A.morph(A.morph(m,w,h,o.closing,true),w,h,o.closing,false);if(o.opening)m=A.morph(A.morph(m,w,h,o.opening,false),w,h,o.opening,true);
 if(o.roi)for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(!C.inside(o.roi,x+.5,y+.5))m[y*w+x]=0;
 report(.22,'Skeletonising rods');let dt=A.distance(m,w,h),sk=skeleton(m,w,h),pts=[];for(let i=0;i<sk.length;i++)if(sk[i])pts.push([i%w,Math.floor(i/w)]);
 if(!pts.length)return [];
 report(.42,'Voting for visible rod axes');const angles=90,R=Math.ceil(Math.hypot(w,h)),stride=2*R+1,acc=new Uint32Array(angles*stride),cs=Array.from({length:angles},(_,i)=>[Math.cos(i*Math.PI/angles),Math.sin(i*Math.PI/angles)]);
 for(let [x,y] of pts)for(let a=0;a<angles;a++){let [c,s]=cs[a];acc[a*stride+Math.round(x*c+y*s)+R]++}
 let peaks=[];for(let a=0;a<angles;a++)for(let r=1;r<stride-1;r++){let k=a*stride+r,v=acc[k];if(v>=Math.max(6,min/3)&&v>=acc[k-1]&&v>=acc[k+1])peaks.push([v,a,r-R])}peaks.sort((a,b)=>b[0]-a[0]);
 // Bin skeleton points by projection along a candidate axis, splitting large gaps.
 let proposals=[];const limit=Math.min(peaks.length,Math.max(500,Math.min(6000,pts.length*2)));
 for(let j=0;j<limit;j++){if(j%100===0)report(.55+.35*j/Math.max(1,limit),'Measuring rod segments');let [_,ai,rho]=peaks[j],[c,s]=cs[ai],line=[];for(let [x,y] of pts)if(Math.abs(x*c+y*s-rho)<=1.4)line.push(-x*s+y*c);line.sort((a,b)=>a-b);let start=0;
 for(let end=1;end<=line.length;end++){if(end<line.length&&line[end]-line[end-1]<=gap+1)continue;let lo=line[start],hi=line[end-1];start=end;if(!(hi-lo>=min))continue;
 let a=[rho*c-lo*s,rho*s+lo*c],b=[rho*c-hi*s,rho*s+hi*c],n=Math.ceil(hi-lo)+1,widths=[],support=0;for(let i=0;i<n;i++){let u=i/(n-1),x=Math.round(a[0]+u*(b[0]-a[0])),y=Math.round(a[1]+u*(b[1]-a[1]));if(x>=0&&y>=0&&x<w&&y<h&&m[y*w+x]){support++;widths.push(dt[y*w+x]*2)}}if(support/n<.75)continue;widths.sort((a,b)=>a-b);let width=widths[widths.length>>1];if(!(width>0&&width<=maxWidth&&hi-lo>=2.5*width))continue;
 let rod={a,b,width},points=rectangle(a,b,width);if(o.exclude&&points.some(p=>p[0]<1||p[1]<1||p[0]>=w-1||p[1]>=h-1))continue;if(o.roi&&points.some(p=>!C.inside(o.roi,...p)))continue;if(proposals.some(p=>duplicate(p.rod,rod)))continue;proposals.push({rod,points,pixelArea:C.area(points)});if(proposals.length>=2000)break
 }if(proposals.length>=2000)break}
 proposals.sort((a,b)=>metrics(b.rod).length-metrics(a.rod).length);report(1,'Visible rod proposals ready');return proposals
}
root.PBRod={skeleton,rectangle,metrics,duplicate,detect};
})(window);
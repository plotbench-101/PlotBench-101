'use strict';
// Geometric approximation, not image classification. Equal arc-length resampling.
function fitShape(p,kind){
 const d=p.map((a,i)=>Math.hypot(a[0]-p[(i+1)%p.length][0],a[1]-p[(i+1)%p.length][1]));const total=d.reduce((a,b)=>a+b,0);if(!total)return p;
 const q=[];let j=0,start=0;for(let i=0;i<128;i++){const t=total*i/128;while(j<d.length-1&&start+d[j]<t){start+=d[j++]}const f=(t-start)/(d[j]||1),a=p[j],b=p[(j+1)%p.length];q.push([a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1])])}
 const cx=q.reduce((s,a)=>s+a[0],0)/q.length,cy=q.reduce((s,a)=>s+a[1],0)/q.length;let xx=0,yy=0,xy=0;for(const [x,y] of q){xx+=(x-cx)**2;yy+=(y-cy)**2;xy+=(x-cx)*(y-cy)}const t=.5*Math.atan2(2*xy,xx-yy),c=Math.cos(t),s=Math.sin(t);const uv=p.map(([x,y])=>[(x-cx)*c+(y-cy)*s,-(x-cx)*s+(y-cy)*c]);const u=uv.map(a=>a[0]),v=uv.map(a=>a[1]),lo=Math.min(...u),hi=Math.max(...u),bot=Math.min(...v),top=Math.max(...v);const a=(hi-lo)/2,b=(top-bot)/2,mu=(hi+lo)/2,mv=(top+bot)/2;const back=(x,y)=>[cx+x*c-y*s,cy+x*s+y*c];if(kind==='rectangle')return [[lo,bot],[hi,bot],[hi,top],[lo,top]].map(([x,y])=>back(x,y));if(kind==='circle'){const r=q.reduce((sum,[x,y])=>sum+Math.hypot(x-cx,y-cy),0)/q.length;return Array.from({length:96},(_,i)=>[cx+r*Math.cos(i*Math.PI/48),cy+r*Math.sin(i*Math.PI/48)])}return Array.from({length:96},(_,i)=>back(mu+a*Math.cos(i*Math.PI/48),mv+b*Math.sin(i*Math.PI/48)));
}
if(typeof module!=='undefined')module.exports={fitShape};

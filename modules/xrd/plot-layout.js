/* Display-only layout calculations. Raw and processed values are never modified. */
(function(root){
function range(points){let lo=Infinity,hi=-Infinity;for(const p of points){lo=Math.min(lo,p[1]);hi=Math.max(hi,p[1])}return [lo,hi]}
function layout(curves,mode,amplitude,spacing){
 const out=curves.map(c=>({...c,points:c.points.map(p=>p.slice())}));
 if(!out.length)return out;
 const ranges=out.map(c=>range(c.points)), globalLo=Math.min(...ranges.map(r=>r[0])),globalHi=Math.max(...ranges.map(r=>r[1])),span=globalHi-globalLo||1;
 let base=0;
 for(let i=0;i<out.length;i++){
  const c=out[i], [lo,hi]=ranges[i],localSpan=hi-lo;
  c.displayIndex=i;
  if(mode==='auto'||mode==='panels'||mode==='heatmap'){
   const height=localSpan*amplitude;
   if(mode==='auto'){c.base=base;c.height=height;c.points.forEach(p=>p[1]=base+(p[1]-lo)*amplitude);base+=height+spacing*span*.15}
   else{c.base=i;c.height=1;c.points.forEach(p=>p[1]=i+0.08+(localSpan?(p[1]-lo)/localSpan:0)*.84*(mode==='panels'?amplitude:1))}
  }else if(mode==='waterfall'){c.base=i*spacing*span;c.height=localSpan*amplitude;c.points.forEach(p=>p[1]=globalLo+(p[1]-globalLo)*amplitude+c.base)}
  else{let offset=mode==='manual'?i*spacing*span:0;c.points.forEach(p=>p[1]=globalLo+(p[1]-globalLo)*amplitude+offset)}
 }
 return out
}
function heat(t){t=Math.max(0,Math.min(1,t));let stops=[[23,25,55],[42,78,132],[33,145,140],[133,200,91],[253,231,37]];let u=t*(stops.length-1),i=Math.min(stops.length-2,Math.floor(u)),f=u-i;return 'rgb('+stops[i].map((v,j)=>Math.round(v+(stops[i+1][j]-v)*f)).join(',')+')'}
root.PBXRDLayout={layout,heat,range};
})(typeof globalThis!=='undefined'?globalThis:this);
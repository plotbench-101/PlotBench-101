/* Shared curve labels: anchor to displayed data, not unprocessed intensity. */
window.PBCurveLegend=(()=>{
 const get=id=>document.getElementById(id);
 const mode=()=>get('pbCurveLegend')?.value||'standard';
 const direct=()=>['left','right','above'].includes(mode());
 const n=(id,d,lo,hi)=>{const v=Number(get(id)?.value);return Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):d};
 function objects(g,series,b,r,reverse=false){
  if(!direct())return [];
  const [xmin,xmax,ymin,ymax]=b,w=r.r-r.l,h=r.b-r.t;
  if(!(w>0&&h>0&&xmax>xmin&&ymax>ymin))return [];
  const size=n('pbCurveLegendSize',12,6,36),dx=n('pbCurveLegendX',0,-100,100),dy=n('pbCurveLegendY',0,-100,100);
  const xpix=x=>(reverse?xmax-x:x-xmin)/(xmax-xmin)*w;
  const xdata=p=>reverse?xmax-p/w*(xmax-xmin):xmin+p/w*(xmax-xmin);
  const ydata=p=>ymax-p/h*(ymax-ymin);
  const result=[];g.save();g.font=size+'px Arial';
  for(const s of series){
   const pts=s.points.filter(p=>Number.isFinite(p[0])&&Number.isFinite(p[1])&&p[0]>=xmin&&p[0]<=xmax&&p[1]>=ymin&&p[1]<=ymax);
   if(!pts.length)continue;
   const target=mode()==='left'?0:mode()==='right'?w:w/2;
   let p=pts.reduce((a,v)=>Math.abs(xpix(v[0])-target)<Math.abs(xpix(a[0])-target)?v:a);
   const maxWidth=Math.max(10,w*.48);let text=String(s.name).replace(/[\x00-\x1f]/g,' ').slice(0,512);
   if(g.measureText(text).width>maxWidth){while(text.length&&g.measureText(text+'…').width>maxWidth)text=text.slice(0,-1);text+='…'}
   const tw=g.measureText(text).width;
   let px=mode()==='left'?xpix(p[0])+6:mode()==='right'?xpix(p[0])-tw-6:xpix(p[0])-tw/2;
   let py=(ymax-p[1])/(ymax-ymin)*h-size-5;
   px=Math.max(2,Math.min(w-tw-2,px+dx));py=Math.max(0,Math.min(h-size,py-dy));
   result.push({kind:'text',x:xdata(px),y:ydata(py),text,color:s.color,font:size,rotation:0,curveLabel:true,frameWidth:w,frameHeight:h,textWidth:tw});
  }g.restore();return result;
 }
 function draw(g,items,b,r,reverse=false){g.save();g.textAlign='left';g.textBaseline='top';for(const a of items){g.font=a.font+'px Arial';g.fillStyle=a.color;g.fillText(a.text,r.l+(reverse?b[1]-a.x:a.x-b[0])/(b[1]-b[0])*(r.r-r.l),r.t+(b[3]-a.y)/(b[3]-b[2])*(r.b-r.t))}g.restore()}
 return {mode,direct,objects,draw};
})();
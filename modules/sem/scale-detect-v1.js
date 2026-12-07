/* Conservative scale-bar geometry proposals. No OCR or calibration inference. */
(function(root){
function candidates(g,w,h){
 const result=[],min=Math.max(8,Math.round(w*.015)),max=Math.round(w*.65),start=Math.floor(h*.72);
 for(const polarity of [1,-1]){
  const bright=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&(polarity===1?g[y*w+x]>.82:g[y*w+x]<.18);
  const contrast=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&(polarity===1?g[y*w+x]<.38:g[y*w+x]>.62);
  for(let y=start;y<h-2;y++){
   let x=0;
   while(x<w){if(!bright(x,y)){x++;continue}let a=x;while(x<w&&bright(x,y))x++;let b=x-1,len=b-a+1;if(len<min||len>max)continue;
    let cy=y,rows=1;while(cy+1<h&&rows<12&&bright(a+Math.floor(len/2),cy+1)&&bright(a+Math.floor(len/4),cy+1)&&bright(b-Math.floor(len/4),cy+1)){cy++;rows++}
    if(y>start&&bright(a+Math.floor(len/2),y-1)&&bright(a+Math.floor(len/4),y-1)&&bright(b-Math.floor(len/4),y-1))continue;
    let mid=(y+cy)/2,offset=Math.max(2,Math.ceil(rows/2)+2),clean=0,total=0;
    for(let i=1;i<=9;i++){let xx=Math.round(a+len*i/10);for(const yy of [Math.floor(mid)-offset,Math.ceil(mid)+offset]){total++;if(contrast(xx,yy))clean++}}
    if(clean/total<.7)continue;
    function tick(xx){let n=0;for(let d=1;d<=Math.min(14,Math.max(4,Math.round(len*.22)));d++){if(bright(xx,y-d))n++;if(bright(xx,cy+d))n++;}return n}
    function end(xx){let best=xx,score=tick(xx);for(let d=-Math.min(5,Math.round(len*.08));d<=Math.min(5,Math.round(len*.08));d++){let t=tick(xx+d);if(t>score){best=xx+d;score=t}}return [best,score]}
    let [aa,ta]=end(a),[bb,tb]=end(b);if(bb-aa<min)continue;
    let score=clean/total*4+Math.min(ta,tb)*.25+Math.min(2,len/w*5)+(y/h)*.5;
    result.push({points:[[aa,mid],[bb,mid]],score,polarity,ticks:Math.min(ta,tb)>=3});
   }
  }
 }
 result.sort((a,b)=>b.score-a.score);let out=[];
 for(const a of result){if(out.some(b=>Math.abs(a.points[0][0]-b.points[0][0])<8&&Math.abs(a.points[1][0]-b.points[1][0])<8&&Math.abs(a.points[0][1]-b.points[0][1])<8))continue;out.push(a);if(out.length===6)break}
 return out
}
root.PBScale={candidates};
})(typeof module==='object'?module.exports:window);
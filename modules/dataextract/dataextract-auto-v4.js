/* Original region-constrained pixel tracing. No DOM. */
(function(root){
function detectFrame(im){const {width:w,height:h,data}=im;const dark=(x,y)=>{const i=4*(y*w+x);return data[i+3]>100&&Math.max(data[i],data[i+1],data[i+2])<110;};function scan(horizontal){const a=[],n=horizontal?h:w,m=horizontal?w:h;for(let i=0;i<n;i++){let start=0,last=-4,best=0,L=0,R=0;for(let j=0;j<m;j++)if(horizontal?dark(j,i):dark(i,j)){if(j-last>3)start=j;last=j;if(j-start+1>best){best=j-start+1;L=start;R=j;}}if(best>=.4*m)a.push({p:i,L,R,len:best});}return a;}
const H=scan(true),V=scan(false);if(!H.length||!V.length)return {left:0,right:w-1,top:0,bottom:h-1,confidence:.2};let b=H.at(-1),v=V[0],left=v.p,right=b.R,top=v.L,bottom=b.p;return {left,right,top,bottom,confidence:right-left>w*.35&&bottom-top>h*.25?.75:.3};}
function colorMatch(rgb,c,tol,mode='auto'){
 const [r,g,b]=rgb,[R,G,B]=c,spread=Math.max(R,G,B)-Math.min(R,G,B),s=Math.max(r,g,b)-Math.min(r,g,b);
 if(mode==='rgb'||spread<35)return (r-R)**2+(g-G)**2+(b-B)**2<=tol*tol;
 // Chromatic direction removes dependence on brightness and rejects neutral text.
 const u=[R-G,G-B,B-R],v=[r-g,g-b,b-r],un=Math.hypot(...u),vn=Math.hypot(...v);
 if(s<Math.max(28,spread*.24)||vn<1)return false;
 const cos=u.reduce((a,x,i)=>a+x*v[i],0)/(un*vn);
 return cos>=Math.cos(Math.min(42,Math.max(8,tol*.36))*Math.PI/180)&&s>=Math.max(30,spread*.25);
}
function trace(im,r,opt={}){
 const {width:w,height:h,data}=im,l=Math.max(0,Math.ceil(r.left)),rr=Math.min(w-1,Math.floor(r.right)),t=Math.max(0,Math.ceil(r.top)),b=Math.min(h-1,Math.floor(r.bottom)),W=rr-l+1,H=b-t+1;
 if(W<4||H<4)throw Error('Select a larger region');
 const color=opt.color||[0,0,0],tol=Math.max(5,opt.tolerance||65),step=Math.max(1,Math.floor(opt.step||1)),mask=new Uint8Array(W*H),rowCount=new Uint32Array(H),colCount=new Uint32Array(W);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){let i=4*((t+y)*w+l+x),a=data[i+3]/255,dr=data[i]*a+255*(1-a)-color[0],dg=data[i+1]*a+255*(1-a)-color[1],db=data[i+2]*a+255*(1-a)-color[2];if(colorMatch([dr+color[0],dg+color[1],db+color[2]],color,tol,opt.colorMode)){mask[y*W+x]=1;rowCount[y]++;colCount[x]++;}}
 let removed=0,masked=0,annotations=0;

 // Explicit per-series exclusions, stored in original image coordinates.
 function erase(x,y){const i=y*W+x;if(mask[i]){mask[i]=0;masked++;}}
 for(const q of opt.masks||[]){
 if(q.kind==='rect'){for(let y=Math.max(0,Math.ceil(q.top-t));y<=Math.min(H-1,Math.floor(q.bottom-t));y++)for(let x=Math.max(0,Math.ceil(q.left-l));x<=Math.min(W-1,Math.floor(q.right-l));x++)erase(x,y);}
 else if(q.kind==='brush'){const radius=Math.max(1,Math.min(100,q.radius||5));for(const p of q.points||[])for(let y=Math.max(0,Math.ceil(p.py-t-radius));y<=Math.min(H-1,Math.floor(p.py-t+radius));y++)for(let x=Math.max(0,Math.ceil(p.px-l-radius));x<=Math.min(W-1,Math.floor(p.px-l+radius));x++)if(Math.hypot(x+l-p.px,y+t-p.py)<=radius)erase(x,y);}
 }
 rowCount.fill(0);colCount.fill(0);for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(mask[y*W+x]){rowCount[y]++;colCount[x]++;}

 if(opt.rejectBorders!==false){const margin=Math.max(3,Math.min(12,Math.ceil(H*.06))),edgeX=Math.max(2,Math.min(8,Math.ceil(W*.02)));
 for(let y=0;y<H;y++)if(rowCount[y]>=W*.78&&(y<margin||H-1-y<margin||(Number.isFinite(opt.axisY)&&Math.abs(t+y-opt.axisY)<=4))){mask.fill(0,y*W,(y+1)*W);removed++;}
 for(let x=0;x<W;x++)if(colCount[x]>=H*.78&&(x<edgeX||W-1-x<edgeX||(Number.isFinite(opt.axisX)&&Math.abs(l+x-opt.axisX)<=4))){for(let y=0;y<H;y++)mask[y*W+x]=0;removed++;}
 }

 // Conservative annotation filter: only remove disconnected compact components.
 // Protect any component close to a user guide and any component spanning >= 8% width.
 if(opt.ignoreLabels!==false){
 const seen=new Uint8Array(W*H),queue=new Int32Array(W*H),components=[];
 for(let i=0;i<mask.length;i++){if(!mask[i]||seen[i])continue;let head=0,tail=1;queue[0]=i;seen[i]=1;let minX=W,maxX=0,minY=H,maxY=0;while(head<tail){const k=queue[head++],x=k%W,y=(k/W)|0;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;const n=yy*W+xx;if(mask[n]&&!seen[n]){seen[n]=1;queue[tail++]=n;}}}
 const bw=maxX-minX+1,bh=maxY-minY+1,near=(opt.guides||[]).some(p=>p.px>=l+minX-4&&p.px<=l+maxX+4&&p.py>=t+minY-4&&p.py<=t+maxY+4);
 // Only label-like compact blobs; isolated short thin curve fragments remain.
 if(!near&&bw<=Math.max(4,Math.min(30,W*.055))&&bh>=4&&bh<=Math.max(8,Math.min(65,H*.42))&&tail>=6&&tail/(bw*bh)>.12&&bw>=3&&bh/bw>=.45){components.push({pixels:queue.slice(0,tail),minX,maxX,minY,maxY});}
 }
 // Avoid removing fragments close to a long coherent curve: check surrounding ink.
 for(const c of components){let neighbor=0;for(let x=Math.max(0,c.minX-5);x<=Math.min(W-1,c.maxX+5);x++){if(x>=c.minX&&x<=c.maxX)continue;for(let y=Math.max(0,c.minY-3);y<=Math.min(H-1,c.maxY+3);y++)if(mask[y*W+x])neighbor++;}if(neighbor<3){for(const i of c.pixels)mask[i]=0;annotations++;}}
 }
 const columns=[];for(let x=0;x<W;x++){let runs=[];for(let y=0;y<H;){if(!mask[y*W+x]){y++;continue;}const a=y;while(y<H&&mask[y*W+x])y++;runs.push({lo:t+a,hi:t+y-1,mid:t+(a+y-1)/2,n:y-a});}columns.push(runs);}
 const guides=(opt.guides||[]).filter(p=>Number.isFinite(p.px)&&Number.isFinite(p.py)&&p.px>=l&&p.px<=rr).sort((a,b)=>a.px-b.px);
 const median=a=>{a.sort((x,y)=>x-y);return a[Math.floor(a.length/2)]||2;};
 const thickness=Math.max(1,median(columns.flatMap(c=>c.map(r=>r.n)).filter(n=>n<Math.max(4,H*.12))));
 function target(x){if(!guides.length)return null;if(x<=guides[0].px)return guides[0].py;if(x>=guides.at(-1).px)return guides.at(-1).py;let i=1;while(guides[i].px<x)i++;const a=guides[i-1],z=guides[i];return a.py+(z.py-a.py)*(x-a.px)/Math.max(1e-9,z.px-a.px);}
 const layers=[];let previous=null;
 for(let x=0;x<W;x++){const runs=columns[x];if(!runs.length)continue;const goal=target(l+x),cost=[],back=[];for(let j=0;j<runs.length;j++){let q=runs[j],guideCost=goal===null?0:Math.min(12,Math.max(0,q.lo-goal,goal-q.hi)/Math.max(4,H*.12))*.65;
 if(goal!==null&&guides.some(p=>Math.abs(p.px-(l+x))<=1))guideCost+=Math.max(0,q.lo-goal,goal-q.hi)*4;
 const pref=opt.mode==='upper'?(q.mid-t)/H*.8:opt.mode==='lower'?(b-q.mid)/H*.8:0,base=guideCost+pref;
 if(!previous){cost.push(base);back.push(-1);continue;}
 let best=Infinity,idx=0;for(let k=0;k<previous.runs.length;k++){const p=previous.runs[k],gap=Math.max(0,p.lo-q.hi,q.lo-p.hi),dx=x-previous.x,transition=2*Math.log1p(gap/Math.max(1,thickness*dx))+.05*Math.abs(q.mid-p.mid)/Math.max(1,thickness*dx);const v=previous.cost[k]+transition+base;if(v<best){best=v;idx=k;}}cost.push(best);back.push(idx);}
 previous={x,runs,cost,back};layers.push(previous);}
 if(!layers.length)return {points:[],confidence:0,removed,masked,annotations,ambiguous:0};
 let index=layers.at(-1).cost.reduce((i,v,j,a)=>v<a[i]?j:i,0),path=[];
 for(let i=layers.length-1;i>=0;i--){const a=layers[i];path.push({x:l+a.x,run:a.runs[index],alternatives:a.runs.length});index=a.back[index];}path.reverse();
 const points=[];let prev=null,ambiguous=0,real=0;
 for(let i=0;i<path.length;i++){const p=path[i],q=p.run;if((p.x-l)%step!==0)continue;let y=q.mid;
 if(opt.peaks!=='center'&&q.n>Math.max(3,thickness*2.5)){const left=path[i-1]?.run,right=path[i+1]?.run;
 if(left&&right){const near=(a,b)=>Math.max(0,a.lo-b.hi,b.lo-a.hi),upper={lo:q.lo,hi:q.lo+thickness},lower={lo:q.hi-thickness,hi:q.hi},up=near(left,upper)+near(right,upper),down=near(left,lower)+near(right,lower);
 if(opt.peaks==='up'&&up<=down+thickness)y=q.lo+(thickness-1)/2;else if(opt.peaks==='down'&&down<=up+thickness)y=q.hi-(thickness-1)/2;}}
 const v={px:p.x,py:y,manual:false};if(p.alternatives>1)ambiguous++;real++;
 if(prev&&v.px-prev.px>step&&v.px-prev.px-step<=(opt.gap||0))for(let x=prev.px+step;x<v.px;x+=step)points.push({px:x,py:prev.py+(v.py-prev.py)*(x-prev.px)/(v.px-prev.px),interpolated:true});points.push(v);prev=v;}
 return {points,confidence:real/(Math.floor((W-1)/step)+1),removed,masked,annotations,ambiguous:real?ambiguous/real:0};
}
root.PBExtract={detectFrame,trace,colorMatch};if(typeof module!=='undefined')module.exports=root.PBExtract;
})(globalThis);
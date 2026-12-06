/* DataExtract r1: original numerical kernel. No DOM or network. */
(function(root){
'use strict';
function calibration(x,y,xlog=false,ylog=false){
 if(x.length!==2||y.length!==2)throw Error('Choose two points on each axis.');
 const all=[...x,...y];if(!all.every(p=>p&&[p.px,p.py,p.value].every(Number.isFinite)))throw Error('Invalid calibration point.');
 const [a,b]=x,[c,d]=y,dx=b.px-a.px,dy=b.py-a.py,ex=d.px-c.px,ey=d.py-c.py,det=dx*ey-dy*ex;
 if(Math.abs(det)<1e-8||Math.abs(det)/(Math.hypot(dx,dy)*Math.hypot(ex,ey))<.05)throw Error('Calibration axes are parallel or coincident.');
 const transform=(v,log)=>{if(log&&v<=0)throw Error('Logarithmic values must be positive.');return log?Math.log10(v):v;};
 const u=transform(a.value,xlog),v=transform(c.value,ylog),du=transform(b.value,xlog)-u,dv=transform(d.value,ylog)-v;
 if(!du||!dv)throw Error('Axis values must differ.');
 const A=du*ey/det,B=-du*ex/det,C=-dv*dy/det,D=dv*dx/det,F=u-A*a.px-B*a.py,G=v-C*c.px-D*c.py,delta=A*D-B*C;
 return {pixelToData(px,py){const U=A*px+B*py+F,V=C*px+D*py+G;return {x:xlog?10**U:U,y:ylog?10**V:V};},dataToPixel(x,y){const U=transform(x,xlog)-F,V=transform(y,ylog)-G;return {px:(D*U-B*V)/delta,py:(A*V-C*U)/delta};}};
}
function number(v,n=6){return Number.isFinite(v)?String(Number(v.toPrecision(n))):'';}
function exportText(series,{format='csv',digits=6,header=true,flags=false,sort=false,xTitle='X',yTitle='Y'}={}){
 const sep=format==='csv'?',':format==='txt'?'\t':' ',quote=v=>{v=String(v);return format==='csv'&&/[,"\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v.replace(/[\t\r\n]/g,' ');};
 const rows=series.map(s=>sort?[...s.points].sort((a,b)=>a.x-b.x):s.points),lines=[];
 if(header)lines.push((format==='dat'?'# ':'')+series.flatMap(s=>[xTitle+'_'+s.name,yTitle+'_'+s.name,...(flags?['flag_'+s.name]:[])]).map(quote).join(sep));
 const n=Math.max(0,...rows.map(r=>r.length));for(let i=0;i<n;i++)lines.push(rows.flatMap(r=>{const p=r[i];return p?[number(p.x,digits),number(p.y,digits),...(flags?[p.manual?'manual':p.interpolated?'interpolated':'extracted']:[])]:['','',...(flags?['']:[])];}).join(sep));
 return lines.join('\n')+'\n';
}
function resample(points,count){const p=[...points].sort((a,b)=>a.x-b.x);if(p.length<2||p.some((q,i)=>i&&q.x<=p[i-1].x))throw Error('Resampling requires unique X values.');count=Math.max(2,Math.min(100000,Math.floor(count)));let j=0;return Array.from({length:count},(_,i)=>{const x=p[0].x+(p.at(-1).x-p[0].x)*i/(count-1);while(j<p.length-2&&p[j+1].x<x)j++;return {x,y:p[j].y+(p[j+1].y-p[j].y)*(x-p[j].x)/(p[j+1].x-p[j].x),interpolated:true};});}
root.PBDIG={calibration,exportText,resample,number};if(typeof module!=='undefined')module.exports=root.PBDIG;
})(typeof globalThis!=='undefined'?globalThis:this);
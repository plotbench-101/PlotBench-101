'use strict';
function parsePL(text,name=''){
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/),i=lines.findIndex(l=>/^(Wavelength\[(?:m|nm)\]|Time\[(?:s|ns|us|ms)\])/i.test(l.trim()));
 if(i<0)throw Error('Missing supported EasyTau wavelength/time header');
 const h=lines[i].trim().split('\t'),time=/^Time/i.test(h[0]),unit=h[0].match(/\[(.*?)\]/)[1],scale=({m:1e9,nm:1,s:1e9,ns:1,us:1000,ms:1e6})[unit];if(!scale)throw Error('Unsupported axis unit');
 const channels=[];if(time){for(let j=0;j+1<h.length;j+=2)channels.push({name:h[j+1],x:[],y:[],xi:j,yi:j+1});}else for(let j=1;j<h.length;j++)channels.push({name:h[j],x:[],y:[],xi:0,yi:j});
 const num=s=>s!=null&&s.trim()!==''&&s.trim()!=='-'?Number(s.replace(',','.')):NaN;
 for(let k=i+1;k<lines.length;k++){const a=lines[k].split('\t');for(const c of channels){const x=num(a[c.xi]),y=num(a[c.yi]);if(Number.isFinite(x)&&Number.isFinite(y)){c.x.push(x*scale);c.y.push(y);}}}
 if(!channels[0]||channels[0].x.length<2)throw Error('No valid measurement points');
 const kind=time?'decay':channels.length>1?'map':'spectra';
 if(kind==='map'&&channels.some(c=>c.x.length!==channels[0].x.length||c.x.some((x,i)=>x!==channels[0].x[i])))throw Error('Incomplete or inconsistent map grid');
 return {kind,subtype:kind==='spectra'?(/exc(?:itation|spectrum)/i.test(name)?'Excitation (filename inference)':'Emission / unspecified'):kind,channels,sourceUnit:unit,header:h,source:name};
}
function extent(a){let lo=Infinity,hi=-Infinity;for(const x of a)if(Number.isFinite(x)){lo=Math.min(lo,x);hi=Math.max(hi,x);}return [lo,hi];}
function excitationAxis(n,start,step){if(!Number.isFinite(start)||start<=0||!Number.isFinite(step)||step<=0)throw Error('Enter positive start and interval');return Array.from({length:n},(_,i)=>start+i*step);}
function fitTail(x,y,lo,hi,bg){let n=0,sx=0,sy=0,sxx=0,sxy=0,rows=[];for(let i=0;i<x.length;i++){if(x[i]<lo||x[i]>hi||y[i]<=bg)continue;const t=x[i]-lo,z=Math.log(y[i]-bg);n++;sx+=t;sy+=z;sxx+=t*t;sxy+=t*z;rows.push([t,z]);}const den=n*sxx-sx*sx;if(n<3||den<=0)throw Error('Insufficient positive decay points');const m=(n*sxy-sx*sy)/den,b=(sy-m*sx)/n;if(!(m<0))throw Error('Decay slope must be negative');let ss=0,err=0;for(const [t,z] of rows){ss+=(z-sy/n)**2;err+=(z-m*t-b)**2;}return {tau:-1/m,A:Math.exp(b),bg,lo,hi,n,r2:ss>0?1-err/ss:NaN};}
if(typeof module!=='undefined')module.exports={parsePL,extent,excitationAxis,fitTail};

/* Positive exponential tail model, fixed user background, weighted nonlinear
   least squares in original intensity units. Time is conditioned by ROI span. */
function fitDecay(x,y,lo,hi,bg,n=2){
 if(![lo,hi,bg].every(Number.isFinite)||hi<=lo||!Number.isInteger(n)||n<1||n>4)throw Error('Invalid fit interval or model');
 const pts=[];for(let i=0;i<x.length;i++)if(x[i]>=lo&&x[i]<=hi&&Number.isFinite(y[i]))pts.push([x[i],y[i]]);
 if(pts.length<Math.max(12,4*n+2))throw Error('Too few points in fitting interval');
 const span=hi-lo,scale=Math.max(1,...pts.map(p=>Math.abs(p[1]-bg))),stride=Math.max(1,Math.ceil(pts.length/6000)),p=pts.filter((_,i)=>i%stride===0).map(([t,v])=>[(t-lo)/span,(v-bg)/scale,1/Math.sqrt(Math.max(1,Math.abs(v)))*Math.sqrt(scale)]);
 const predict=(t,q)=>{let v=0;for(let j=0;j<n;j++)v+=Math.exp(q[2*j]-t/Math.exp(q[2*j+1]));return v;};
 const cost=q=>p.reduce((s,[t,v,w])=>s+((predict(t,q)-v)*w)**2,0);
 const clamp=(v,j)=>Math.max(j%2?-18:-25,Math.min(j%2?7:4,v));
 function solve(a,b){const m=b.length;for(let i=0;i<m;i++){let k=i;for(let j=i+1;j<m;j++)if(Math.abs(a[j][i])>Math.abs(a[k][i]))k=j;[a[i],a[k]]=[a[k],a[i]];[b[i],b[k]]=[b[k],b[i]];if(Math.abs(a[i][i])<1e-20)return null;const d=a[i][i];for(let j=i;j<m;j++)a[i][j]/=d;b[i]/=d;for(let k=0;k<m;k++)if(k!==i){const f=a[k][i];for(let j=i;j<m;j++)a[k][j]-=f*a[i][j];b[k]-=f*b[i];}}return b;}
 let best=null;
 for(const seed of [.015,.05,.15]){
 let q=Array.from({length:2*n},(_,j)=>j%2?Math.log(seed*Math.pow(6,(j-1)/2)):Math.log(Math.max(.001,1/n))),err=cost(q),lambda=.01,converged=false;
 for(let it=0;it<160;it++){
 const m=q.length,a=Array.from({length:m},()=>Array(m).fill(0)),b=Array(m).fill(0);
 for(const [t,v,w] of p){const jac=[],r=(v-predict(t,q))*w;for(let j=0;j<n;j++){const u=t/Math.exp(q[2*j+1]),z=Math.exp(q[2*j]-u)*w;jac.push(z,z*u);}for(let j=0;j<m;j++){b[j]+=jac[j]*r;for(let k=0;k<m;k++)a[j][k]+=jac[j]*jac[k];}}
 for(let j=0;j<m;j++)a[j][j]+=lambda*Math.max(a[j][j],1e-10);
 const delta=solve(a,b);if(!delta)break;const next=q.map((v,j)=>clamp(v+delta[j],j)),e=cost(next);
 if(e<err){const improvement=err-e;q=next;err=e;lambda=Math.max(1e-9,lambda/3);if(improvement<1e-9*Math.max(1,err)){converged=true;break;}}else{lambda*=5;if(lambda>1e12)break;}
 }
 if(!best||err<best.err)best={q,err,converged};
 }
 const components=Array.from({length:n},(_,i)=>({A:scale*Math.exp(best.q[2*i]),tau:span*Math.exp(best.q[2*i+1])})).sort((a,b)=>a.tau-b.tau);
 const calc=t=>bg+components.reduce((s,c)=>s+c.A*Math.exp(-(t-lo)/c.tau),0),mean=pts.reduce((s,p)=>s+p[1],0)/pts.length,ss=pts.reduce((s,p)=>s+(p[1]-mean)**2,0),sse=pts.reduce((s,p)=>s+(p[1]-calc(p[0]))**2,0);
 const a=components.reduce((s,c)=>s+c.A,0),b=components.reduce((s,c)=>s+c.A*c.tau,0),c=components.reduce((s,c)=>s+c.A*c.tau*c.tau,0);
 return {components,lo,hi,bg,n:pts.length,r2:ss>0?1-sse/ss:NaN,amplitudeMean:b/a,intensityMean:c/b,converged:best.converged,method:'Weighted nonlinear tail fit; fixed background; no IRF reconvolution'};
}
function decayValue(f,t){return f.bg+f.components.reduce((s,c)=>s+c.A*Math.exp(-(t-f.lo)/c.tau),0);}
if(typeof module!=='undefined')Object.assign(module.exports,{fitDecay,decayValue});

'use strict';
// Port of AiSight Desktop v101 pl_plotter.fit_decay: multi-exponential TRPL fit (Poisson deviance, weighted or plain
// least squares), optional background and measured-IRF reconvolution; bounded Levenberg–Marquardt in place of SciPy TRF.
(function(root){
const pct=(a,q)=>{let b=Float64Array.from(a).sort(),k=(b.length-1)*q/100,f=Math.floor(k),c=Math.ceil(k);return b[f]+(b[c]-b[f])*(k-f)};
function solve(A,b){let n=b.length,M=A.map((r,i)=>[...r,b[i]]);for(let i=0;i<n;i++){let m=i;for(let r=i+1;r<n;r++)if(Math.abs(M[r][i])>Math.abs(M[m][i]))m=r;[M[i],M[m]]=[M[m],M[i]];if(Math.abs(M[i][i])<1e-300)return null;for(let r=i+1;r<n;r++){let f=M[r][i]/M[i][i];for(let j=i;j<=n;j++)M[r][j]-=f*M[i][j]}}let x=new Array(n);for(let i=n-1;i>=0;i--){let s=M[i][n];for(let j=i+1;j<n;j++)s-=M[i][j]*x[j];x[i]=s/M[i][i]}return x}
function pinv(A){let n=A.length,I=A.map((_,i)=>A.map((_,j)=>i===j?1:0)),cols=I.map(e=>solve(A.map(r=>r.slice()),e));return cols.some(c=>!c)?null:A.map((_,i)=>cols.map(c=>c[i]))}
function fitDecay(t,y,n,start,end,{background=true,method='Poisson',irf=null,reconvolve=false}={}){
 let idx=t.map((v,i)=>i).filter(i=>Number.isFinite(t[i])&&Number.isFinite(y[i])&&t[i]>=start&&t[i]<=end),tt=idx.map(i=>t[i]),yy=idx.map(i=>y[i]);
 if(tt.length<Math.max(18,5*n))throw Error('Too few points in fitting interval');let span=Math.max(tt.at(-1)-tt[0],1e-6),t0=tt[0],u=tt.map(v=>v-t0),d=tt.slice(1).map((v,i)=>v-tt[i]).sort((a,b)=>a-b),dt=d.length?(d.length%2?d[(d.length-1)/2]:(d[d.length/2-1]+d[d.length/2])/2):0;if(!(dt>0))throw Error('Time axis must increase');
 let kernel=null;if(reconvolve){if(!irf||irf.length!==t.length)throw Error('Measured IRF is required for reconvolution');let z=irf.map(v=>Math.max(Number.isFinite(v)?v:0,0));if(z.reduce((a,b)=>a+b,0)<20)throw Error('IRF has too few counts for reliable reconvolution');let k=z.filter((_,i)=>Number.isFinite(t[i])),pk=k.indexOf(Math.max(...k));k=k.slice(pk,pk+Math.min(k.length-pk,tt.length));let s=k.reduce((a,b)=>a+b,0);kernel=k.map(v=>v/s)}
 const np=2*n+(background?1:0),calc=p=>{let sig=u.map(x=>{let s=0;for(let j=0;j<n;j++)s+=p[j]*Math.exp(-x/p[n+j]);return s});if(kernel){let c=new Array(u.length).fill(0);for(let i=0;i<u.length;i++){let s=0;for(let k=0;k<kernel.length&&k<=i;k++)s+=sig[i-k]*kernel[k];c[i]=s}sig=c}let b=background?p[np-1]:0;return sig.map(v=>v+b)};
 const resid=p=>{let m=calc(p).map(v=>Math.max(v,1e-9));return m.map((mi,i)=>{let yi=yy[i];if(method==='Poisson'){let dev=2*(mi-yi+(yi>0?yi*Math.log(Math.max(yi,1e-12)/mi):0));return Math.sign(yi-mi)*Math.sqrt(Math.max(dev,0))}return method==='Weighted LS'?(mi-yi)/Math.sqrt(Math.max(yi,1)):mi-yi})};
 let ymax=Math.max(...yy),ymin=Math.min(...yy),amp=Math.max(ymax-ymin,1),a0=Math.max(dt,span/30),a1=Math.max(dt*2,span/2);
 let p=[...Array(n).fill(amp/n),...Array.from({length:n},(_,j)=>n===1?a0:a0*(a1/a0)**(j/(n-1))),...(background?[Math.max(0,pct(yy,5))]:[])];
 let lo=[...Array(n).fill(0),...Array(n).fill(Math.max(dt*.25,1e-6)),...(background?[0]:[])],hi=[...Array(n).fill(Math.max(ymax*100,1e4)),...Array(n).fill(span*100),...(background?[Math.max(ymax*2,1)]:[])];
 const clip=q=>q.map((v,i)=>Math.min(hi[i],Math.max(lo[i],v)));p=clip(p);const cost=r=>r.reduce((s,v)=>s+v*v,0);
 const jac=q=>{let r0=resid(q),J=r0.map(()=>new Array(np));for(let j=0;j<np;j++){let h=1e-7*Math.max(Math.abs(q[j]),1e-3),q2=q.slice();q2[j]=q[j]+h>hi[j]?q[j]-h:q[j]+h;let hh=q2[j]-q[j],r1=resid(q2);for(let i=0;i<r0.length;i++)J[i][j]=(r1[i]-r0[i])/hh}return [r0,J]};
 let lam=1e-3,r=resid(p),c=cost(r),iter=0,ok=false;
 for(;iter<400;iter++){let [r0,J]=jac(p),JTJ=Array.from({length:np},()=>new Array(np).fill(0)),g=new Array(np).fill(0);for(let i=0;i<r0.length;i++)for(let a=0;a<np;a++){g[a]+=J[i][a]*r0[i];for(let b=0;b<np;b++)JTJ[a][b]+=J[i][a]*J[i][b]}
  let improved=false;for(let tries=0;tries<12;tries++){let A=JTJ.map((row,a)=>row.map((v,b)=>a===b?v+lam*Math.max(v,1e-12):v)),step=solve(A,g.map(v=>-v));if(!step){lam*=10;continue}let q=clip(p.map((v,i)=>v+step[i])),rq=resid(q),cq=cost(rq);if(cq<c){let rel=(c-cq)/Math.max(c,1e-300);p=q;r=rq;c=cq;lam=Math.max(lam/3,1e-12);improved=true;if(rel<1e-12)ok=true;break}lam*=4}
  if(!improved||ok){ok=true;break}}
 let order=Array.from({length:n},(_,j)=>j).sort((a,b)=>p[n+a]-p[n+b]),A=order.map(j=>p[j]),tau=order.map(j=>p[n+j]),b=background?p[np-1]:0,pred=calc(p),res=yy.map((v,i)=>v-pred[i]),dof=Math.max(yy.length-np,1),rr=resid(p),chi=cost(rr)/dof;
 let err=new Array(np).fill(NaN);try{let [,J]=jac(p),JTJ=Array.from({length:np},(_,a)=>Array.from({length:np},(_,bb)=>J.reduce((s,row)=>s+row[a]*row[bb],0))),C=pinv(JTJ);if(C)err=C.map((row,i)=>Math.sqrt(Math.max(row[i]*chi,0)))}catch{}
 let sA=A.reduce((s,v)=>s+v,0),ints=A.map((v,i)=>v*tau[i]),sI=ints.reduce((s,v)=>s+v,0),k=np,N=yy.length,score=cost(rr),mse=res.reduce((s,v)=>s+v*v,0)/N;
 return {t:tt,y:yy,fit:pred,residual:res,A,tau,errA:order.map(j=>err[j]),errTau:order.map(j=>err[n+j]),b,af:sA>0?A.map(v=>v/sA):A.map(()=>0),inf:sI>0?ints.map(v=>v/sI):ints.map(()=>0),aavg:sA>0?sI/sA:NaN,iavg:sI>0?A.reduce((s,v,i)=>s+v*tau[i]*tau[i],0)/sI:NaN,chi,aicc:method==='Poisson'?score+2*k+2*k*(k+1)/Math.max(N-k-1,1):N*Math.log(Math.max(mse,1e-20))+2*k+2*k*(k+1)/Math.max(N-k-1,1),success:ok,iterations:iter,irfUsed:!!kernel,components:A.map((a,i)=>u.map(x=>a*Math.exp(-x/tau[i]))),t0}}
root.PBPL={fitDecay};if(typeof module!=='undefined')module.exports=root.PBPL;
})(typeof window==='undefined'?globalThis:window);

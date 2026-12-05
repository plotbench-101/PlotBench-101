'use strict';
// Spectral processing ported from AiSight Desktop v101: scipy savgol_filter (mode 'interp'),
// spectra_common.asls_baseline and scipy.signal.find_peaks(prominence=...), as used by xrd_plotter / ftir_plotter.
(function(root){
function polyfitEval(x,y,deg,at){let n=deg+1,A=Array.from({length:n},()=>new Float64Array(n)),b=new Float64Array(n);for(let k=0;k<x.length;k++){let p=[1];for(let j=1;j<2*n;j++)p.push(p[j-1]*x[k]);for(let i=0;i<n;i++){b[i]+=p[i]*y[k];for(let j=0;j<n;j++)A[i][j]+=p[i+j]}}for(let i=0;i<n;i++){let m=i;for(let r=i+1;r<n;r++)if(Math.abs(A[r][i])>Math.abs(A[m][i]))m=r;[A[i],A[m]]=[A[m],A[i]];[b[i],b[m]]=[b[m],b[i]];for(let r=i+1;r<n;r++){let f=A[r][i]/A[i][i];for(let j=i;j<n;j++)A[r][j]-=f*A[i][j];b[r]-=f*b[i]}}let c=new Float64Array(n);for(let i=n-1;i>=0;i--){let s=b[i];for(let j=i+1;j<n;j++)s-=A[i][j]*c[j];c[i]=s/A[i][i]}return at.map(v=>c.reduceRight((s,q)=>s*v+q,0))}
const coeffCache=new Map();
function sgCoeffs(w,order){let key=w+':'+order;if(coeffCache.has(key))return coeffCache.get(key);let h=(w-1)/2,x=Array.from({length:w},(_,i)=>i-h),c=x.map((_,k)=>polyfitEval(x,x.map((_,i)=>i===k?1:0),order,[0])[0]);coeffCache.set(key,c);return c}
// scipy.signal.savgol_filter(y, w, order) with default mode='interp'
function savgol(y,w,order){y=Array.from(y,Number);w=Math.trunc(w);if(w%2===0||w<=order||w>y.length)return y;let h=(w-1)/2,c=sgCoeffs(w,order),out=y.slice();for(let i=h;i<y.length-h;i++){let s=0;for(let k=0;k<w;k++)s+=c[k]*y[i-h+k];out[i]=s}
 let xs=Array.from({length:w},(_,i)=>i),L=polyfitEval(xs,y.slice(0,w),order,xs.slice(0,h)),R=polyfitEval(xs,y.slice(-w),order,xs.slice(w-h));for(let i=0;i<h;i++){out[i]=L[i];out[y.length-h+i]=R[i]}return out}
// spectra_common.asls_baseline(y, lam, p=0.01, niter=10, ties_low=False)
function asls(y,lam,p=.01,niter=10,tiesLow=false){const n=y.length;if(n<5)return y.map(()=>0);const band=Array.from({length:n},()=>new Float64Array(5));for(let k=0;k<n-2;k++){const id=[k,k+1,k+2],v=[1,-2,1];for(let a=0;a<3;a++)for(let b=0;b<3;b++)band[id[a]][id[b]-id[a]+2]+=lam*v[a]*v[b]}let w=new Float64Array(n).fill(1),z=Float64Array.from(y);
 for(let it=0;it<niter;it++){const A=band.map((r,i)=>{let q=Float64Array.from(r);q[2]+=w[i];return q}),b=Float64Array.from(y,(v,i)=>w[i]*v);for(let i=0;i<n;i++)for(let r=i+1;r<=Math.min(i+2,n-1);r++){const f=A[r][i-r+2]/A[i][2];if(!f)continue;for(let j=i;j<=Math.min(i+2,n-1);j++)A[r][j-r+2]-=f*A[i][j-i+2];b[r]-=f*b[i]}
  for(let i=n-1;i>=0;i--){let s=b[i];for(let j=i+1;j<=Math.min(i+2,n-1);j++)s-=A[i][j-i+2]*z[j];z[i]=s/A[i][2]}for(let i=0;i<n;i++)w[i]=y[i]>z[i]?p:(tiesLow?y[i]<=z[i]:y[i]<z[i])?1-p:0}return Array.from(z)}
// scipy.signal.find_peaks(x, prominence=prom): local maxima (plateau midpoints), then prominence filter
function findPeaks(x,prom){let n=x.length,peaks=[],i=1;while(i<n-1){if(x[i-1]<x[i]){let ahead=i+1;while(ahead<n-1&&x[ahead]===x[i])ahead++;if(x[ahead]<x[i]){peaks.push(Math.floor((i+ahead-1)/2));i=ahead}}i++}
 let out=[],proms=[];for(let pk of peaks){let lm=x[pk],j=pk;while(j>=0&&x[j]<=x[pk]){if(x[j]<lm)lm=x[j];j--}let rm=x[pk];j=pk;while(j<n&&x[j]<=x[pk]){if(x[j]<rm)rm=x[j];j++}let pr=x[pk]-Math.max(lm,rm);if(pr>=prom){out.push(pk);proms.push(pr)}}return {idx:out,prominences:proms}}
root.PBSpectra={savgol,asls,findPeaks};if(typeof module!=='undefined')module.exports=root.PBSpectra;
})(typeof window==='undefined'?globalThis:window);

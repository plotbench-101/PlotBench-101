'use strict';
// Browser-only numerical kernels; no network or external dependencies.
// v1.4.1: readers aligned with AiSight Desktop v101 (xrd load_xy, ftir loader, drs reader, bet branch split,
// emerson date formats / channels / flow conversion).
(function(root){
const num=s=>{s=String(s??'').trim().replace(/^"|"$/g,'');return s===''?NaN:Number(s.replace(',','.'))};
// Tab > semicolon > whitespace (decimal commas allowed) > comma.
function split(s){s=String(s??'').trim();if(s.includes('\t'))return s.split('\t').map(t=>t.trim());if(s.includes(';'))return s.split(';').map(t=>t.trim());const ws=s.split(/\s+/);if(ws.length>1&&!ws.slice(0,-1).some(t=>t.endsWith(',')))return ws;return s.split(/\s*,\s*/)}
const pair=(lines,a=0,b=1)=>lines.map(l=>split(l)).map(t=>[num(t[a]),num(t[b])]).filter(p=>p.every(Number.isFinite));
const dataLines=lines=>lines.filter(s=>{const t=s.trim();return t&&!'#!%/[*'.includes(t[0])});
function fit(p){if(p.length<3)throw Error('At least three points required');let n=p.length,x=p.reduce((s,v)=>s+v[0],0)/n,y=p.reduce((s,v)=>s+v[1],0)/n,xx=0,xy=0,yy=0;for(const [a,b] of p){xx+=(a-x)**2;xy+=(a-x)*(b-y);yy+=(b-y)**2}if(!xx)throw Error('No x variation');let m=xy/xx;return {m,b:y-m*x,r2:yy?xy*xy/xx/yy:0}}

// JCAMP-DX: AFFN (uncompressed) ##XYDATA=(X++(Y..Y)) and ##XYPOINTS=(XY..XY).
function jcamp(l){const hdr={};for(const s of l){const m=s.match(/^##\s*([^=]+?)\s*=\s*(.*)$/);if(m)hdr[m[1].toUpperCase().replace(/[\s_-]/g,'')]=m[2].trim()}
 const start=l.findIndex(s=>/^##\s*(XYDATA|XYPOINTS|PEAKTABLE)\s*=/i.test(s.trim()));if(start<0)return null;
 const xf=num(hdr.XFACTOR)||1,yf=num(hdr.YFACTOR)||1,body=[];for(const s of l.slice(start+1)){if(/^##/.test(s.trim()))break;if(s.trim()&&!s.trim().startsWith('$$'))body.push(s.replace(/\$\$.*$/,''))}
 const p=[];if(/XYDATA\s*=\s*\(X\+\+\(Y\.\.Y\)\)/i.test(l[start])){const n=num(hdr.NPOINTS),x0=num(hdr.FIRSTX),x1=num(hdr.LASTX),dx=Number.isFinite(n)&&n>1?(x1-x0)/(n-1):NaN;
  for(const s of body){const t=s.trim().replace(/([0-9.])([+-])/g,'$1 $2').split(/[\s,]+/).filter(Boolean);if(t.some(v=>!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v)))throw Error('Compressed JCAMP-DX (ASDF/SQZ/DIF) is not supported; export the spectrum as AFFN JCAMP, CSV or TXT');
   const x=Number(t[0])*xf;t.slice(1).forEach((v,k)=>p.push([Number.isFinite(dx)?x+k*dx:x,Number(v)*yf]))}}
 else for(const s of body){const t=s.trim().split(/[\s,;]+/).map(Number);for(let k=0;k+1<t.length;k+=2)p.push([t[k]*xf,t[k+1]*yf])}
 return {p:p.filter(v=>v.every(Number.isFinite)),xunits:hdr.XUNITS||'',yunits:hdr.YUNITS||''}}

// Emerson X-STREAM timestamps: the eight AiSight desktop formats; first one that parses every row and runs forward.
const DATE_FORMATS=[['mdy','/',true],['dmy','/',true],['dmy','.',true],['ymd','-',true],['ymd','/',true],['mdy','/',false],['dmy','.',false],['ymdT','-',true]];
function parseStamp(s,[order,sep,sec]){const e=sep==='.'?'\\.':sep,tail=sec?'(\\d{1,2}):(\\d{1,2}):(\\d{1,2}(?:\\.\\d+)?)':'(\\d{1,2}):(\\d{1,2})';let re;
 if(order==='ymdT')re=new RegExp('^(\\d{4})-(\\d{1,2})-(\\d{1,2})T'+tail+'$');else if(order==='ymd')re=new RegExp('^(\\d{4})'+e+'(\\d{1,2})'+e+'(\\d{1,2})\\s+'+tail+'$');else re=new RegExp('^(\\d{1,2})'+e+'(\\d{1,2})'+e+'(\\d{4})\\s+'+tail+'$');
 const m=String(s).trim().match(re);if(!m)return NaN;let Y,M,D;if(order.startsWith('ymd'))[Y,M,D]=[m[1],m[2],m[3]];else if(order==='mdy')[M,D,Y]=[m[1],m[2],m[3]];else [D,M,Y]=[m[1],m[2],m[3]];
 Y=+Y;M=+M;D=+D;const h=+m[4],mi=+m[5],se=sec?+m[6]:0;if(M<1||M>12||D<1||h>23||mi>59||se>=61)return NaN;const t=Date.UTC(Y,M-1,D,h,mi,Math.floor(se),Math.round((se%1)*1000));const d=new Date(t);if(d.getUTCDate()!==D||d.getUTCMonth()!==M-1)return NaN;return t}
function parseTimes(stamps){for(const f of DATE_FORMATS){const t=stamps.map(s=>parseStamp(s,f));if(t.some(v=>!Number.isFinite(v)))continue;let back=0;for(let k=1;k<t.length;k++)if(t[k]<t[k-1])back++;if(back<=Math.max(1,Math.floor(t.length/100)))return t}throw Error('Date/time format not recognised (expected e.g. 25.11.2026 14:30:58 or 2/4/2025 14:30:58)')}

function parse(i,text){const l=text.replace(/^﻿/,'').split(/\r?\n/), meta=l.join(' ');let p=[],extra={},kind='';
if(i===0){let k=l.findIndex(s=>s.trim().toLowerCase()==='[scan points]');if(k>=0){do k++;while(k<l.length&&!l[k].trim());let h=split(l[k]||'').map(s=>s.trim().toLowerCase().replace(/ /g,''));let a=h.findIndex(s=>/^(angle|2theta|2θ)$/.test(s)),b=h.findIndex(s=>/^(intensity|counts|intensity\(counts\))$/.test(s));if(a<0||b<0)throw Error('Angle/intensity columns missing');p=pair(l.slice(k+1),a,b)}else{const j=jcamp(l);p=j?j.p:pair(dataLines(l))}}
if(i===1||i===2){const j=jcamp(l);let xunits='';if(j){p=j.p;xunits=j.xunits}else{let k=l.findIndex(s=>/^(#DATA|XYDATA)$/i.test(s.trim()));p=pair(k>=0?l.slice(k+1):dataLines(l));xunits=(l.find(s=>/^#*\s*XUNITS/i.test(s.trim()))||'').replace(/^#*\s*XUNITS\s*[=:,;\t ]?\s*/i,'')}
 kind=/absorb/i.test(meta)?'absorbance':/transmitt|transmission|%T\b/i.test(meta)?'transmittance':/reflect|%R\b/i.test(meta)?'reflectance':'unknown';
 if(i===1&&kind==='unknown')kind='absorbance';// desktop ftir loader default
 if(i===2){if(/wavenumber|cm-1|cm\^-1|1\/cm/i.test(xunits))p=p.map(([x,y])=>[1e7/x,y]);else if(/\bEV\b|electronvolt/i.test(xunits))p=p.map(([x,y])=>[1239.841984/x,y]);else if(/micron|micrometer|\bum\b|µm/i.test(xunits))p=p.map(([x,y])=>[1000*x,y]);else if(!xunits.trim()&&p.length&&Math.max(...p.map(v=>v[0]))<=10&&Math.min(...p.map(v=>v[0]))>0)throw Error('Ambiguous X units: values ≤ 10 look like eV; add XUNITS NANOMETERS or ELECTRONVOLTS to the file');
  if(p.some(([x])=>x<=0))throw Error('Wavelength must be positive');
  if(kind==='unknown'&&p.length){const ys=p.map(v=>v[1]);if(Math.max(...ys)>1.05&&Math.min(...ys)>=0)kind='reflectance';}// desktop drs default
 }
 if((kind==='reflectance'||kind==='transmittance')&&p.length){const ys=p.map(v=>v[1]);if(Math.min(...ys)<0)extra.warning='Negative reflectance/transmittance values present';extra.fraction=Math.max(...ys)<=1.05}}
if(i===3){let k=l.findIndex(s=>s.split('\t').includes('B.E.')&&s.split('\t').includes('CPS'));if(k<0)throw Error('Expected CasaXPS B.E. / CPS header');let h=l[k].split('\t'),a=h.indexOf('B.E.'),b=h.indexOf('CPS');p=pair(l.slice(k+1),a,b);extra.curves=h.flatMap((v,j)=>j>a&&j!==b&&v.trim()?[{name:v,points:pair(l.slice(k+1),a,j)}]:[]);extra.region=l[0].split(':').pop().trim();}
if(i===4){let k=l.findIndex(s=>/^\s*Time\s*[,;\t]/i.test(s));let rows=l.slice(k+1).map(split).filter(r=>r.length>=(k<0?7:5)).map(r=>r.slice(0,5).map(num)).filter(r=>r.every(Number.isFinite));if(rows.length<10)throw Error('Expected PerkinElmer time, weight, baseline, program and sample temperature');if(rows.some((r,j)=>j&&r[0]<rows[j-1][0]))throw Error('Time column must increase (PerkinElmer export)');p=rows.map(r=>[r[4],r[1]-r[2]]);extra.initial=p[0][1];if(extra.initial<=0)throw Error('Invalid initial mass');}
if(i===5){let h=split(l[1]||'');kind=/time/i.test(h[0])?'Lifetime':h.length>2?'EEM':'Emission';if(kind==='EEM')throw Error('EEM matrix migration not available');p=pair(l.slice(2));if(kind==='Lifetime'&&/\[s\]/i.test(h[0]))p=p.map(([x,y])=>[x*1e9,y]);}
if(i===6){let k=l.findIndex(s=>!/^\s*(#|<|$)/.test(s));let h=l[k].split('\t'),a=h.findIndex(s=>/^motor.*x$/i.test(s)),b=h.findIndex(s=>/^motor.*y$/i.test(s));if(a<0||b<0)throw Error('Expected Motor-x and Motor-y columns');let rows=l.slice(k+1).map(s=>s.split('\t'));extra.channels=h.flatMap((v,j)=>j!==a&&j!==b&&!/^motor/i.test(v)?[{name:v,points:rows.map(r=>[num(r[a]),num(r[b]),num(r[j])]).filter(r=>r.every(Number.isFinite))}]:[]).filter(c=>c.points.length>1);if(!extra.channels.length)throw Error('No numeric map channels');p=extra.channels[0].points.map(([x,y,z])=>[x,z]);}
if(i===7){let all=pair(dataLines(l));if(all.length<3)throw Error('Expected relative pressure and uptake columns (cm³ STP/g)');
 // desktop default branch mode: split at maximum P/P0; the adsorption branch is used for BET.
 let im=0;all.forEach((v,j)=>{if(v[0]>all[im][0])im=j});let ads=all.slice(0,im+1),des=all.slice(im+1);
 if(ads.some(([x])=>x>1.5))throw Error('Relative pressure above 1.5: convert absolute pressure to P/P0 first');
 if(des.length)extra.desorption=des;ads=ads.filter(([x])=>x>0&&x<1);if(ads.some(([,y])=>y<0))throw Error('Negative uptake in adsorption branch');p=ads;
 if(des.length)extra.note=`Combined isotherm: ${p.length} adsorption points used, ${des.length} desorption points kept for display only`;}
if(i===8){let k=l.findIndex(s=>/^#?\s*Date[\s,;]+Time\b/i.test(s.trim()));if(k>=0){let sep=l[k].includes('\t')?'\t':l[k].includes(';')?';':',';let h=l[k].replace(/^#\s*/,'').split(sep).map(s=>s.trim());
  let chans=h.flatMap((v,j)=>{if(j<2)return [];let f=/ppb/i.test(v)?1e-3:/%/.test(v)?1e4:/ppm/i.test(v)?1:0;return f?[{j,name:v,f}]:[]});if(!chans.length)throw Error('No ppm / ppb / % channel in the X-STREAM header');
  let rows=l.slice(k+1).filter(s=>s.trim()&&!s.trim().startsWith('#')).map(s=>s.split(sep).map(t=>t.trim())).filter(r=>r.length>2);if(rows.length<2)throw Error('No X-STREAM data rows');
  let t=parseTimes(rows.map(r=>r[0]+' '+r[1])),t0=Math.min(...t);
  extra.channels=chans.map(c=>({name:c.name+(c.f!==1?' → ppm':''),points:rows.map((r,q)=>[(t[q]-t0)/60000,num(r[c.j])*c.f]).filter(v=>v.every(Number.isFinite)).sort((a,b)=>a[0]-b[0])})).filter(c=>c.points.length>1);
  if(!extra.channels.length)throw Error('No numeric channel values');let first=extra.channels.findIndex(c=>/ppm/i.test(c.name));extra.channel=Math.max(0,first);p=extra.channels[extra.channel].points;extra.start=new Date(t0).toISOString().replace('T',' ').slice(0,19);}
 else p=pair(dataLines(l));}
if(p.length<2)throw Error('No supported measurement rows found');if(i!==4&&i!==8)p.sort((a,b)=>a[0]-b[0]);return {p,extra,kind};}

// Signal denominator: blank / 'Auto' = 1 for fractions (max ≤ 1.05), else 100 — as the desktop DRS reader.
function denominator(s,o){let v=o.scale;if(v===''||v==null||/^auto$/i.test(String(v)))return s.extra?.fraction?1:100;v=Number(v);if(!(v>0))throw Error('Signal denominator must be positive (blank = automatic)');return v}
function interpAt(p,y){for(let j=1;j<p.length;j++){let a=p[j-1],b=p[j];if((a[1]-y)*(b[1]-y)<=0&&b[1]!==a[1])return a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])}return NaN}
function transform(i,s,o){let p=s.p.map(v=>v.slice()), info=[];let lo=Number(o.lo),hi=Number(o.hi), range=q=>q.filter(([x])=>x>=lo&&x<=hi);let mode=o.mode;if([0,2,4,5,7].includes(i)&&!(hi>lo))throw Error('Upper limit must exceed lower limit');if(i===8&&(!(Number(o.vm)>0)||!(Number(o.flow)>0)||!(Number(o.timeScale)>0)))throw Error('Flow, molar volume and time divisor must be positive');
if(i===0&&mode==='Scherrer'){let q=range(p);if(q.length<3)throw Error('Select a peak range');let baseline=Math.min(...q.map(v=>v[1])),max=Math.max(...q.map(v=>v[1])),k=q.findIndex(v=>v[1]===max),half=(baseline+max)/2;let a=k,b=k;while(a>0&&q[a][1]>half)a--;while(b<q.length-1&&q[b][1]>half)b++;if(q[a][1]>half||q[b][1]>half||a===k||b===k)throw Error('Select full isolated peak with baseline');let cross=(u,v)=>u[0]+(half-u[1])*(v[0]-u[0])/(v[1]-u[1]);let width=cross(q[b-1],q[b])-cross(q[a],q[a+1]);let beta=Math.sqrt(width**2-Number(o.correction)**2)*Math.PI/180;if(!(beta>0))throw Error('Instrument broadening exceeds FWHM');info.push(`Peak ${q[k][0].toFixed(3)}° · FWHM ${width.toFixed(3)}° · D ${(Number(o.factor)*Number(o.wavelength)/beta/Math.cos(q[k][0]*Math.PI/360)).toFixed(3)} nm`)}
if(i===1&&mode!=='Raw'){let kind=o.signal==='Auto'?s.kind:o.signal.toLowerCase();if(kind==='unknown')throw Error('Select measured signal type');let sc=kind==='absorbance'?1:denominator(s,o);if(mode==='Absorbance'&&kind!=='absorbance')p=p.map(([x,y])=>[x,y>0?-Math.log10(y/sc):NaN]);if(mode==='Fraction'&&kind==='absorbance')p=p.map(([x,y])=>[x,10**(-y)]);else if(mode==='Fraction')p=p.map(([x,y])=>[x,y/sc]);}
if(i===2&&mode!=='Raw'){let kind=o.signal==='Auto'?s.kind:o.signal.toLowerCase();if(kind==='unknown')throw Error('Select measured signal type');let sc=kind==='absorbance'?1:denominator(s,o);if(kind==='transmittance')info.push('Transmittance treated as reflectance proxy; not measured diffuse reflectance');p=p.map(([x,y])=>{let r=y/sc,f=kind!=='absorbance'?(r>0&&r<=1?(1-r)**2/(2*r):NaN):y;return mode==='Kubelka–Munk'?[x,f]:[1239.841984/x,(f*1239.841984/x)**(mode==='Direct Tauc'?2:.5)]}).filter(v=>v.every(Number.isFinite)).sort((a,b)=>a[0]-b[0]);if(mode.includes('Tauc')){let f=fit(range(p));if(f.m<=0)throw Error('Fit slope must be positive');info.push(`Eg ${(-f.b/f.m).toFixed(3)} eV · R² ${f.r2.toFixed(4)}`);}}
if(i===4){p=p.map(([x,y])=>[x,100*y/s.extra.initial]);if(mode==='DTG')p=p.slice(1,-1).map((v,j)=>[v[0],-(p[j+2][1]-p[j][1])/(p[j+2][0]-p[j][0])]);else{let q=range(p);if(q.length>1)info.push(`Selected interval loss ${(q[0][1]-q.at(-1)[1]).toFixed(3)} percentage points`);}}
if(i===5&&mode==='Lifetime fit'){if(s.kind!=='Lifetime')throw Error('Select a lifetime dataset');let q=range(p).filter(v=>v[1]>Number(o.correction)).map(([x,y])=>[x,Math.log(y-Number(o.correction))]),f=fit(q);if(f.m>=0)throw Error('Not a decaying fit');info.push(`Single exponential τ ${(-1/f.m).toFixed(3)} ns · log-space R² ${f.r2.toFixed(4)}`);}
if(i===7&&s.extra?.note)info.push(s.extra.note);
if(i===7&&mode==='BET'){let iso=p.filter(v=>v[1]>0);p=iso.map(([x,y])=>[x,x/(y*(1-x))]);let sel=range(p),f=fit(sel),vm=1/(f.m+f.b),C=1+f.m/f.b;if(!(vm>0&&C>0))throw Error('Nonphysical BET fit (negative C or monolayer capacity): choose a lower P/P0 range');info.push(`Vm ${vm.toFixed(4)} cm³ STP/g · C ${C.toFixed(3)} · N₂ area ${(vm*4.3526).toFixed(3)} m²/g · R² ${f.r2.toFixed(4)} · ${sel.length} points`);
 // Rouquerol consistency criteria (as reported by the desktop BET studio, tolerance 20 %).
 let r=iso.filter(([x])=>x>=lo&&x<=hi),inc=r.every((v,j)=>!j||v[1]*(1-v[0])>=r[j-1][1]*(1-r[j-1][0])),pm=1/(Math.sqrt(C)+1),pn=interpAt(iso,vm),inRange=pm>=lo&&pm<=hi,cons=Number.isFinite(pn)&&Math.abs(pm-pn)/pn<=.2,ok=v=>v?'✓':'✗';
 info.push(`Rouquerol: n(1−p) increasing ${ok(inc)} · C > 0 ✓ · 1/(√C+1) = ${pm.toFixed(4)} in range ${ok(inRange)} · consistency vs isotherm (±20 %) ${ok(cons)}${inc&&inRange&&cons?'':' — fit range not fully valid; adjust limits'}`)}
if(i===8){let base=Number(o.correction)||0;p=p.map(([x,y])=>[x,y-base]);if(mode==='Rate'){const dil=o.flowAt!=='Analyser inlet';p=p.map(([x,y])=>{let c=y*1e-6;if(dil)c=c/Math.max(1-c,1e-6);return [x,c*Number(o.flow)/Number(o.vm)*60e6]});let tot=0;for(let j=1;j<p.length;j++)tot+=(p[j][0]-p[j-1][0])/60*(p[j][1]+p[j-1][1])/2;let pk=p.reduce((a,v)=>v[1]>a[1]?v:a,p[0]);info.push(`Total evolved ${tot.toPrecision(4)} µmol over the whole log (trapezoid, baseline-corrected) · peak ${pk[1].toPrecision(4)} µmol/h at ${pk[0].toFixed(1)} min · V_m ${Number(o.vm)} mL/mol${dil?' · inlet-flow dilution correction x/(1−x)':''}`)}p=p.map(([x,y])=>[x/Number(o.timeScale),y]);}
p=p.filter(v=>v.every(Number.isFinite));if(p.length<2)throw Error('No finite transformed values');return {p,info};}

// Port of drs_plotter.automatic_tauc_fit (desktop v101): rank contiguous rising-edge windows.
function percentile(a,q){let b=[...a].sort((x,y)=>x-y),k=(b.length-1)*q/100,f=Math.floor(k),c=Math.ceil(k);return b[f]+(b[c]-b[f])*(k-f)}
function taucCurve(s,o){let kind=o.signal==='Auto'?s.kind:String(o.signal).toLowerCase();let proxy=kind==='absorbance'?s.p:transform(2,s,{...o,mode:'Kubelka–Munk'}).p,n=o.tauc==='Indirect Tauc'?.5:2;return proxy.map(([x,v])=>[1239.841984/x,(Math.max(v*1239.841984/x,0))**n]).filter(v=>v.every(Number.isFinite)).sort((a,b)=>a[0]-b[0])}
function autoTauc(p,{minPoints=12,maxPoints=90,minR2=.985,minFraction=.12,maxFraction=.75}={}){p=p.filter(([e,y])=>Number.isFinite(e)&&Number.isFinite(y)&&e>0&&y>=0).sort((a,b)=>a[0]-b[0]);const E=p.map(v=>v[0]),y=p.map(v=>v[1]);if(E.length<minPoints+4)throw Error('Not enough valid Tauc data');
 const low=percentile(y,5),high=percentile(y,95),span=high-low;if(!(span>0))throw Error('No usable Tauc signal variation');maxPoints=Math.min(maxPoints,E.length-2);minPoints=Math.min(minPoints,maxPoints);let c=[];
 for(let n=minPoints;n<=maxPoints;n+=3)for(let st=0;st<=E.length-n;st+=Math.max(1,Math.floor(n/12))){const xx=E.slice(st,st+n),yy=y.slice(st,st+n);if(xx.at(-1)-xx[0]<.08)continue;const rise=yy.at(-1)-yy[0];if(rise<=minFraction*span||rise>maxFraction*span)continue;if(yy[0]<low-.08*span||yy.at(-1)>high+.12*span)continue;
  const f=fit(xx.map((x,k)=>[x,yy[k]]));if(f.m<=0)continue;const eg=-f.b/f.m;if(!(E[0]<=eg&&eg<xx[0]&&xx[0]-eg<=Math.max(.65,2*(xx.at(-1)-xx[0]))))continue;if(f.r2<minR2)continue;const width=xx.at(-1)-xx[0],cov=rise/span;
  c.push({eg,slope:f.m,intercept:f.b,r2:f.r2,lo:xx[0],hi:xx.at(-1),points:n,score:(f.r2-.95)*12+.55*cov+.12*Math.min(width,.8)-.25*(xx[0]-eg)})}
 if(!c.length)throw Error('No credible rising-edge window found; use manual fitting and do not report an automatic Eg');c.sort((a,b)=>b.score-a.score);const best=c[0],near=c.filter(v=>v.score>=best.score-.08).map(v=>v.eg);if(near.length>1){const m=near.reduce((a,b)=>a+b,0)/near.length;best.spread=Math.sqrt(near.reduce((a,b)=>a+(b-m)**2,0)/near.length)}else best.spread=0;best.candidates=c.length;return best}
root.PBScience={parse,transform,fit,split,parseTimes,autoTauc,taucCurve};if(typeof module!=='undefined')module.exports=root.PBScience;
})(typeof window==='undefined'?globalThis:window);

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

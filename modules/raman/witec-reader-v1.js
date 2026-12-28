/* WITec WIT_PR06 point-spectrum reader. Format and grating calibration reference:
 * J. T. Holmi, WITio (SoftwareX 2022), https://gitlab.com/jtholmi/wit_io;
 * Python implementation witio (MIT-0), https://github.com/iCalculate/witio.
 * No external services, no guessed axes, no execution of embedded text. */
(function(root){
'use strict';
function parse(buffer){
 const d=new DataView(buffer), bytes=new Uint8Array(buffer), dec=new TextDecoder('windows-1252');
 const str=(a,b)=>dec.decode(bytes.subarray(a,b));
 if(!['WIT_PR06','WIT_DA06'].includes(str(0,8)))throw Error('Unsupported WITec header (expected WIT_PR06 or WIT_DA06).');
 let count=0;
 function tree(p,end,depth=0){if(depth>32)throw Error('WITec tag nesting too deep');let out=Object.create(null);while(p<end){if(++count>250000||p+24>end)throw Error('Invalid WITec tag header');let n=d.getUint32(p,true);if(n>4096||p+24+n>end)throw Error('Invalid WITec tag name');let name=str(p+4,p+4+n),q=p+4+n,t=d.getInt32(q,true),a=Number(d.getBigUint64(q+4,true)),z=Number(d.getBigUint64(q+12,true));if(a!==q+20||z<a||z>end)throw Error('Invalid WITec tag offsets');out[name]=t===0?tree(a,z,depth+1):{t,a,z};p=z;}return out;}
 function scalar(t){if(!t||t.z-t.a<4)throw Error('Missing numeric WITec field');if(t.t===5)return d.getInt32(t.a,true);if(t.t===2&&t.z-t.a>=8)return d.getFloat64(t.a,true);if(t.t===3)return d.getFloat32(t.a,true);throw Error('Unsupported WITec numeric field');}
 function string(t){if(!t||t.t!==9||t.z-t.a<4)return '';const n=d.getUint32(t.a,true);if(n>t.z-t.a-4)throw Error('Invalid WITec string');return str(t.a+4,t.a+4+n);}
 function doubles(t){if(!t||t.t!==2||(t.z-t.a)%8)throw Error('Invalid polynomial');return Array.from({length:(t.z-t.a)/8},(_,i)=>d.getFloat64(t.a+8*i,true));}
 const top=tree(8,bytes.length), project=Object.values(top)[0], data=project?.Data;if(!data)throw Error('No WITec project data tree');const entries=[], byId=new Map();
 for(const key of Object.keys(data)){let match=/^Data (\d+)$/.exec(key);if(!match)continue;let e=data[key],name=string(e.TData?.Caption),kind=string(data['DataClassName '+match[1]]),id=scalar(e.TData?.ID);let item={id,name,kind,e};entries.push(item);byId.set(id,item);}
 const spectra=[],images=[],warnings=[];
 function spatial(g){try{const e=byId.get(scalar(g.SpaceTransformationID))?.e,t=e?.TDTransformation,v=e?.TDSpaceTransformation?.ViewPort3D;if(!v||!t||string(t.StandardUnit)!=='µm'||!t.IsCalibrated||!bytes[t.IsCalibrated.a])return null;const arr=k=>{const a=v[k+'_D']||v[k];return a.t===2?doubles(a):a.t===3?Array.from({length:(a.z-a.a)/4},(_,i)=>d.getFloat32(a.a+4*i,true)):[];};const m=arr('ModelOrigin'),w=arr('WorldOrigin'),S=arr('Scale'),R=arr('Rotation');if(m.length!==3||w.length!==3||S.length!==9||R.length!==9||![...m,...w,...S,...R].every(Number.isFinite))return null;const A=Array.from({length:9},(_,i)=>[0,1,2].reduce((n,k)=>n+R[Math.floor(i/3)*3+k]*S[k*3+i%3],0));return {m,w,A};}catch{return null;}}
 function axis(g,n){const tr=byId.get(scalar(g.XTransformationID))?.e, ip=byId.get(scalar(g.XInterpretationID))?.e, p=tr?.TDSpectralTransformation;if(!p||string(tr.TDTransformation?.StandardUnit)!=='nm'||!ip?.TDSpectralInterpretation)throw Error('Missing supported wavelength calibration');if(tr.TDTransformation?.IsCalibrated&&bytes[tr.TDTransformation.IsCalibrated.a]===0)throw Error('Wavelength calibration marked invalid');
 const laser=scalar(ip.TDSpectralInterpretation.ExcitationWaveLength),kind=scalar(p.SpectralTransformationType);if(!(laser>0))throw Error('Invalid excitation wavelength');let wavelength;
 if(kind===1){const {nC,LambdaC,Gamma,Delta,m,d:groove,x,f}=Object.fromEntries(['nC','LambdaC','Gamma','Delta','m','d','x','f'].map(k=>[k,scalar(p[k])]));const a=Math.asin(LambdaC*m/groove/(2*Math.cos(Gamma/2)))-Gamma/2;wavelength=i=>groove/m*(Math.sin(a)+Math.sin(Gamma+a-Delta-Math.atan2(x*(nC-i)-f*Math.sin(Delta),f*Math.cos(Delta))));}
 else if(kind===0||kind===2){let c=doubles(kind===0?p.Polynom:p.FreePolynom),order=kind===0?Math.min(2,c.length-1):Math.min(scalar(p.FreePolynomOrder),c.length-1);if(order<0||order>30)throw Error('Unsupported polynomial order');let lo=kind===2?scalar(p.FreePolynomStartBin):-Infinity,hi=kind===2?Math.max(lo,scalar(p.FreePolynomStopBin)):Infinity;wavelength=i=>{let v=Math.min(hi,Math.max(lo,i)),sum=0;for(let k=order;k>=0;k--)sum=sum*v+c[k];return sum;};}
 else throw Error('Unsupported spectral calibration type '+kind);
 let x=Array.from({length:n},(_,i)=>{let l=wavelength(i);return l>0?1e7*(1/laser-1/l):NaN;});if(!x.every(Number.isFinite)||(!x.every((v,i)=>!i||v>x[i-1])&&!x.every((v,i)=>!i||v<x[i-1])))throw Error('Invalid or nonmonotonic Raman calibration');return {x,laser};}
 function intensities(g,n){const t=g.GraphData?.Data,k=scalar(g.GraphData?.DataType),types={2:[4,'getInt32'],3:[2,'getInt16'],4:[1,'getInt8'],5:[4,'getUint32'],6:[2,'getUint16'],7:[1,'getUint8'],9:[4,'getFloat32'],10:[8,'getFloat64']},fmt=types[k];if(!t||!fmt||t.z-t.a!==n*fmt[0])throw Error('Unsupported or inconsistent intensity array');return Array.from({length:n},(_,i)=>d[fmt[1]](t.a+i*fmt[0],true));}
 function metadata(name){const prefix=name.replace(/--Spec\.Data.*$/i,'');const info=entries.find(e=>e.kind==='TDText'&&e.name===prefix+'--Information');const t=info?.e?.TDStream?.StreamData;if(!t)return {};const raw=str(t.a,t.z);const fields={};for(const line of raw.split(/\\par\b/)){let clean=line.replace(/\\'[0-9a-f]{2}/gi,m=>String.fromCharCode(parseInt(m.slice(2),16))).replace(/\\tab\b ?/g,'\t').replace(/\\[a-z]+-?\d* ?/gi,'').replace(/[{}\r\n\0]/g,'').trim();let i=clean.indexOf(':\t');if(i>0)fields[clean.slice(0,i).trim()]=clean.slice(i+2).trim();}return fields;}
 for(const item of entries){try{if(item.kind==='TDGraph'){const g=item.e.TDGraph;if(scalar(g.SizeX)!==1||scalar(g.SizeY)!==1)throw Error('Map or line scan not supported in this preview');const n=scalar(g.SizeGraph);if(n<3||n>1000000)throw Error('Invalid spectrum size');if(g.LineValid&&bytes[g.LineValid.a]===0)throw Error('Invalid acquisition line');const {x,laser}=axis(g,n),y=intensities(g,n);if(!y.every(Number.isFinite))throw Error('Nonfinite counts');spectra.push({id:item.id,name:item.name,x,y,laser,metadata:metadata(item.name),spatial:spatial(g)});}
 else if(item.kind==='TDBitmap'){const g=item.e.TDBitmap,w=scalar(g.SizeX),h=scalar(g.SizeY),t=g.BitmapData?.Data;if(!t||w<=0||h<=0||w*h>16000000||scalar(g.BitmapData.DataType)!==2||t.z-t.a!==w*h*4)throw Error('Unsupported bitmap layout');images.push({id:item.id,name:item.name,width:w,height:h,offset:t.a,spatial:spatial(g)});}}
 catch(e){warnings.push(item.name+': '+e.message);}}
 return {spectra,images,warnings,version:scalar(project.Version),bytes};
}
function imageData(project,img){const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d'),im=ctx.createImageData(img.width,img.height);for(let i=0;i<im.data.length;i+=4){im.data[i]=project.bytes[img.offset+i];im.data[i+1]=project.bytes[img.offset+i+1];im.data[i+2]=project.bytes[img.offset+i+2];im.data[i+3]=255;}ctx.putImageData(im,0,0);return {name:img.name+'.png',data:c.toDataURL('image/png')};}
function matchImage(sp,images){
 const key=name=>{const m=/^(.*?)--(?:Spectrum|Video Image)--(\d+)/i.exec(name);return m?{name:m[1].trim().toLowerCase(),n:Number(m[2])}:null;};
 const q=key(sp.name);if(!q)return null;
 const candidates=images.map(im=>({im,k:key(im.name)})).filter(v=>v.k&&v.k.n<q.n);
 const exact=candidates.filter(v=>v.k.name===q.name).sort((a,b)=>b.k.n-a.k.n);
 if(exact.length)return {id:exact[0].im.id,reason:'Same sample · nearest preceding image'};
 const related=candidates.filter(v=>q.name.startsWith(v.k.name+'_')||q.name.startsWith(v.k.name+' ')).sort((a,b)=>b.k.name.length-a.k.name.length||b.k.n-a.k.n);
 if(related.length)return {id:related[0].im.id,reason:'Related sample name · preceding image (check)'};
 return null;
}
function siliconDiagnostic(sp,target=520.7,opt={}){
 const window=Number(opt.window??20),snr=Number(opt.snr??10),maxWidth=Number(opt.maxWidth??20),maxShift=Number(opt.maxShift??12),out={fit:null,reason:'',points:[],candidate:null};
 const fail=reason=>({...out,reason});
 if(!Number.isFinite(target)||target<500||target>540||!Number.isFinite(window)||window<5||window>100||!(snr>=1&&snr<=50)||!(maxWidth>=1&&maxWidth<=100)||!(maxShift>=1&&maxShift<=100))return fail('Invalid calibration parameters.');
 const p=sp.x.map((x,i)=>[x,sp.y[i]]).filter(v=>v[0]>=target-window&&v[0]<=target+window&&v.every(Number.isFinite)).sort((a,b)=>a[0]-b[0]);out.points=p;if(p.length<5)return fail('Only '+p.length+' data points in the search window; at least five are required. Increase the window.');
 const n=Math.max(1,Math.min(3,Math.floor(p.length/5))),left=p.slice(0,n),right=p.slice(-n),avg=(a,k)=>a.reduce((n,v)=>n+v[k],0)/a.length,x0=avg(left,0),x1=avg(right,0),y0=avg(left,1),y1=avg(right,1);if(!(x1>x0))return fail('Reference axis is not valid.');
 const z=p.map(([x,y])=>y-y0-(y1-y0)*(x-x0)/(x1-x0)),j=z.indexOf(Math.max(...z));out.baseline=p.map(([x])=>y0+(y1-y0)*(x-x0)/(x1-x0));out.candidate=p[j][0];
 if(j<1||j>=p.length-1||z[j]<=0)return fail('Maximum lies at the search-window edge or has no positive height above baseline.');
 const noise=Math.max(1e-12,...z.slice(0,n).map(Math.abs),...z.slice(-n).map(Math.abs)),ratio=z[j]/noise;out.ratio=ratio;
 let l=j,r=j;while(l>0&&z[l]>z[j]/2)l--;while(r<z.length-1&&z[r]>z[j]/2)r++;
 const cross=(i,k)=>p[i][0]+(z[j]/2-z[i])*(p[k][0]-p[i][0])/(z[k]-z[i]);
 const width=z[l]<=z[j]/2&&z[r]<=z[j]/2?cross(r-1,r)-cross(l,l+1):NaN;out.width=width;
 const a=p[j-1][0]-p[j][0],b=p[j+1][0]-p[j][0],u=(z[j-1]-z[j])/a,v=(z[j+1]-z[j])/b,A=(v-u)/(b-a),B=u-A*a,dx=-B/(2*A);
 if(!(A<0)||!Number.isFinite(dx)||dx<a||dx>b)return fail('Local quadratic peak fit is unstable. Inspect the peak and use manual selection if appropriate.');
 const center=p[j][0]+dx,shift=target-center;out.candidate=center;out.shift=shift;
 if(ratio<snr)return fail('Peak-to-edge-residual ratio '+ratio.toFixed(2)+' is below the required '+snr+'.');
 if(!Number.isFinite(width)||width<1||width>maxWidth)return fail('Estimated half-height width '+(Number.isFinite(width)?width.toFixed(2)+' cm⁻¹':'unresolved')+' is outside 1–'+maxWidth+' cm⁻¹.');
 if(Math.abs(shift)>maxShift)return fail('Proposed offset '+shift.toFixed(3)+' cm⁻¹ exceeds ±'+maxShift+' cm⁻¹.');
 out.fit={reference:sp.name,referenceId:sp.id,center,target,shift,width,method:'Local quadratic peak fit after endpoint baseline subtraction',parameters:{window,snr,maxWidth,maxShift}};return out;
}
function siliconFit(sp,target=520.7,opt={}){return siliconDiagnostic(sp,target,opt).fit;}
function siliconReference(sp){return /^(?:si(?:o2)?|silicon)(?:[\s_-]*(?:ref(?:erence)?))?(?:--spectrum--|$)/i.test(sp.name);}
function imageAnnotation(sp,img){
 const t=img.spatial;if(!t)return null;const a=t.A,scale=Math.hypot(a[0],a[3],a[6]);if(!(scale>0))return null;
 const max=img.width*scale*.23,power=10**Math.floor(Math.log10(max)),length=[5,2,1].map(v=>v*power).find(v=>v<=max)||power/2;
 let marker=null;if(sp.spatial){const q=sp.spatial,world=q.w.map((v,i)=>v-q.A[i*3]*q.m[0]-q.A[i*3+1]*q.m[1]-q.A[i*3+2]*q.m[2]),dx=world[0]-t.w[0],dy=world[1]-t.w[1],det=a[0]*a[4]-a[1]*a[3];if(Math.abs(det)>1e-12&&Math.abs(a[2])+Math.abs(a[5])+Math.abs(a[6])+Math.abs(a[7])<1e-8){const x=(a[4]*dx-a[1]*dy)/det+t.m[0],y=(-a[3]*dx+a[0]*dy)/det+t.m[1];if(x>=0&&x<img.width&&y>=0&&y<img.height)marker={x:x/img.width,y:y/img.height};}}
 return {marker,scaleFraction:length/(scale*img.width),scaleLabel:length+' µm',source:'Calibrated WITec spatial transform'};
}
root.PBWitec={siliconDiagnostic,imageAnnotation,parse,imageData,matchImage,siliconFit,siliconReference};
})(typeof window==='undefined'?globalThis:window);

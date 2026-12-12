const number=v=>v==null||String(v).trim()===''?NaN:Number(String(v).trim().replace(',','.'));
function split(s,d){let a=[],v='',q=false;for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){v+='"';i++;}else q=!q;}else if(c===d&&!q){a.push(v);v='';}else v+=c;}a.push(v);return a;}
function timestamp(d,t){let s=String(d||'').trim(), h=String(t||'').trim().replace(',','.');let m=s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);if(m)s=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');let x=Date.parse(s+'T'+h);return Number.isFinite(x)?x/1000:NaN;}
function experimentalMetadata(rows,stop){let out={};const patterns=[['date',/^(?:date and time measurement|measurement date(?: and time)?|date of measurement|start date(?: and time)?)$/i],['applied',/^(?:applied potential|potential applied|set potential|potential setpoint)(?:\s*\(v\))?$/i],['temperature',/^(?:sample temperature|measurement temperature|temperature)(?:\s*\([^)]*\))?$/i],['reference',/^reference electrode$/i],['electrolyte',/^electrolyte(?: composition)?$/i],['ph',/^ph$/i],['area',/^electrode area(?:\s*\([^)]*\))?$/i],['loading',/^catalyst loading(?:\s*\([^)]*\))?$/i]];for(let row of rows.slice(0,stop)){for(let i=0;i<row.length;i++){let raw=String(row[i]??'').trim(),colon=raw.indexOf(':'),key=(colon>=0?raw.slice(0,colon):raw).trim(),value=(colon>=0?raw.slice(colon+1).trim():'')||String(row[i+1]??'').trim();if(!value)continue;for(let [id,re] of patterns)if(re.test(key)&&!out[id])out[id]={value:value+(key.match(/\([^)]*\)$/)&&!/[a-z°²]/i.test(value)?' '+key.match(/\(([^)]*)\)$/)[1]:''),source:'Imported header'};}}return out;}
function channelSummary(points,key,unit){let n=0,lo=Infinity,hi=-Infinity,sum=0;for(let p of points){let v=p[key];if(!Number.isFinite(v))continue;n++;lo=Math.min(lo,v);hi=Math.max(hi,v);sum+=v;}if(!n)return null;return {value:(hi-lo<.005?(sum/n).toFixed(2):lo.toFixed(2)+' – '+hi.toFixed(2)+' (mean '+(sum/n).toFixed(2)+')')+' '+unit,source:'Imported channel'};}
function attachExperimental(result,rows,stop){let m=experimentalMetadata(rows,stop),p=result.points||[];for(let [id,key,unit] of [['applied','applied','V'],['working','measured','V'],['cell','cell','V'],['temperature','temp','°C']]){let v=channelSummary(p,key,unit);if(v){if(m[id])m[id+'Header']=m[id];m[id]=v;}}result.experimentalImported=m;return result;}


// Two-row potentiostat exports: explicit technique label, followed by physical units.

function shortSeries(rows){
 const norm=v=>String(v??'').replace(/\uFEFF/g,'').trim().replace(/\s+/g,' '),unit=v=>norm(v).toLowerCase().replace(/μ|µ/g,'u').replace(/\s+/g,'');
 const current={a:1,ma:1e-3,ua:1e-6,na:1e-9,pa:1e-12},time={s:1,ms:1e-3,min:60,h:3600},voltage={v:1,mv:1e-3},charge={c:1,mc:1e-3,uc:1e-6,nc:1e-9,'∫ads':1,'∫mads':1e-3,'∫uads':1e-6,'∫nads':1e-9,'a·s':1,'ma·s':1e-3,'ua·s':1e-6,as:1,mas:1e-3,uas:1e-6};
 let descriptors=[];
 for(let j=0;j<rows.length;j++)for(let k=0;k<rows[j].length;k++){
  let label=norm(rows[j][k]),short=label.replace(/^(?:cyclic voltammetry|linear sweep voltammetry|chronoamperometry|open circuit potentiometry|pulsed amperometric detection|mixed mode):\s*/i,''),m=short.match(/^(CV|LSV|CA|OCP|PAD|MIX)\s+(i vs [et]|e vs t|cell potential|measured we potential)(?:\s+scan\s+(\d+))?$/i);
  if(!m)continue;
  let technique=m[1].toUpperCase(),channel=m[2].toLowerCase(),cycle=m[3]?Number(m[3]):1;
  let kind=channel.startsWith('i vs')?'current':channel==='cell potential'?'cell':channel==='measured we potential'?'measured':'potential';
  descriptors.push({j,k,label,technique,kind,xKind:['CV','LSV'].includes(technique)?'potential':'time',cycle});
 }
 let out=[];
 for(let d of descriptors){
  let {j,k,label,technique,xKind,cycle}=d,kind=d.kind,stop=rows.length;
  for(let q of descriptors){if(q.k===k&&q.j>j){stop=q.j;break;}}
  let u=-1,xs,ys;
  for(let z=j+1;z<Math.min(stop,j+60);z++){
   let row=rows[z],xu=unit(row[k]),yu=unit(row[k+1]);xs=(xKind==='potential'?voltage:time)[xu];if(!xs)continue;
   if(kind==='current'&&technique==='CA'&&Object.hasOwn(charge,yu)){kind='charge';ys=charge[yu];}
   else ys=(kind==='current'?current:voltage)[yu];
   if(ys){u=z;break;}
  }
  if(u<0)throw Error('Unsupported or missing units for '+label);
  let points=[];for(let z=u+1;z<stop;z++){let row=rows[z],x=number(row[k])*xs,y=number(row[k+1])*ys;if(Number.isFinite(x)&&Number.isFinite(y))points.push([x,y]);}
  if(points.length)out.push({kind,technique,xKind,cycle,points,header:j,unitRow:u});
 }
 if(descriptors.length&&!out.length)throw Error('Recognized measurement header but no numeric data');
 return out;
}
function shortMetadata(rows){
 let date=rows.find(r=>/^date and time measurement\s*:/i.test(String(r[0]))),session=rows.find(r=>/^session file path\s*:/i.test(String(r[0])));
 return {start:date?Date.parse(String(date[1]).replace(' ','T'))/1000:NaN,sessionName:String(session?.[1]||'').split(/[\\/]/).pop().replace(/\.pssession$/i,'')};
}
function shortMeasurement(ss,rows){
 let s=ss[0],meta=shortMetadata(rows),type=['PAD','MIX'].includes(s.technique)?'CA':s.technique;
 let points=[];for(let z of ss.sort((a,b)=>a.cycle-b.cycle))for(let [x,y] of z.points){
  let t=z.xKind==='time'?x:NaN,v=z.xKind==='potential'?x:z.kind==='potential'?y:NaN;
  points.push({t,i:z.kind==='current'?y:NaN,v,cell:z.kind==='cell'?y:NaN,measured:z.kind==='measured'?y:NaN,cycle:z.cycle,clock:Number.isFinite(t)?meta.start+t:NaN,...(z.kind==='charge'?{p:y}:{})});
 }
 return attachExperimental({type,quantity:s.kind,sourceTechnique:s.technique,sessionName:meta.sessionName,points},rows,s.unitRow);
}
function shortDatasets(rows){
 let ss=shortSeries(rows),groups=new Map();
 for(let s of ss){let key=s.technique+'|'+s.kind;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(s);}
 let output=[];for(let series of groups.values()){
  let seen=new Set();for(let s of series){if(seen.has(s.cycle))throw Error('Repeated scan/channel identifier; split independent measurements before import');seen.add(s.cycle);}
  output.push(shortMeasurement(series,rows));
 }
 return mergeVoltageDatasets(output);
}
function mergeVoltageDatasets(output){
 let currents=output.filter(d=>d.type==='CA'&&d.quantity==='current');
 if(currents.length!==1)return output;
 let c=currents[0],map=new Map(c.points.map(q=>[q.t,q]));
 return output.filter(d=>{
  if(d.type!=='CA'||!['cell','measured','potential'].includes(d.quantity)||d.sourceTechnique!==c.sourceTechnique)return true;
  let key=d.quantity==='potential'?'measured':d.quantity,src=d.quantity==='potential'?'v':key;
  if(!d.points.every(q=>map.has(q.t)))return true;
  if(d.points.some(q=>Number.isFinite(map.get(q.t)[key])&&map.get(q.t)[key]!==q[src]))return true;
  for(let q of d.points)map.get(q.t)[key]=q[src];let summary=channelSummary(c.points,key,'V');if(summary)c.experimentalImported[key==='measured'?'working':'cell']=summary;return false;
 });
}
function parseWorkbook(w,fileName,onSheet=()=>{}){
 let output=[],warnings=[];
 for(let [i,n] of w.SheetNames.entries()){
  onSheet(i,w.SheetNames.length);let rows=XLSX.utils.sheet_to_json(w.Sheets[n],{header:1,defval:''});if(!rows.some(r=>r.some(v=>String(v??'').trim())))continue;
  try{let ds=shortDatasets(rows);if(!ds.length)ds=[parse(rows,fileName)];for(let d of ds)output.push({name:fileName+' / '+n+(ds.length>1?' · '+d.quantity:''),...d});}catch(e){warnings.push(n+': '+e.message);}
 }
 output=mergeVoltageDatasets(output);if(!output.length)throw Error(warnings.join('; ')||'No recognized data header');if(warnings.length)output[0].importWarnings=warnings;return output;
}
function parseTextRows(text,name){
 let lines=text.split(/\r?\n/).filter(s=>s.trim());
 let candidates=['\t',';',','].map(delim=>{let rows=lines.slice(0,200).map(s=>split(s,delim));let score=rows.reduce((n,r)=>n+(r.length>=2&&/^(?:s|ms|min|h|v|mv)$/i.test(String(r[0]).trim())?20:0)+(r.length>=2&&Number.isFinite(number(r[0]))&&Number.isFinite(number(r[1]))?1:0)+(r.length>=2&&/we\(1\)|current|potential|oxygen/i.test(r.join(' '))?2:0),0);return {delim,score};}).sort((a,b)=>b.score-a.score);
 let rows=lines.map(s=>split(s,candidates[0].delim)),ds=shortDatasets(rows);if(!ds.length){
 if(rows.some(r=>r.some(v=>/impedance spectroscopy|freq\s*\/\s*hz/i.test(String(v)))))throw Error('EIS detected: requires impedance analysis, not a current/potential trace.');
 ds=[parse(rows,name)];
 }
 return ds.map(d=>({name:name+(ds.length>1?' · '+d.quantity:''),...d}));
}

function parse(rows,name){
 let recognized=shortDatasets(rows);if(recognized.length)return recognized[0];
 let caHeader=rows.findIndex(r=>r.some(v=>/chronoamperometry:\s*ca i vs t/i.test(String(v))));if(caHeader>=0){let col=rows[caHeader].findIndex(v=>/ca i vs t/i.test(String(v))),vc=rows[caHeader].findIndex(v=>/ca cell potential/i.test(String(v))),u=rows.findIndex((r,j)=>j>caHeader&&String(r[col]).trim()==='s'&&/^[µμum]?a$/i.test(String(r[col+1]).trim()));if(u<0)throw Error('CA units row missing');let unit=String(rows[u][col+1]).toLowerCase(),scale=/[µμu]a/.test(unit)?1e-6:unit==='ma'?1e-3:1;let meta=rows.find(r=>/^date and time measurement:/i.test(String(r[0]))),start=meta?Date.parse(String(meta[1]).replace(' ','T'))/1000:NaN;let points=rows.slice(u+1).map(r=>({t:number(r[col]),i:number(r[col+1])*scale,cell:vc>=0&&number(r[vc])===number(r[col])?number(r[vc+1]):NaN,v:NaN,cycle:1,clock:start+number(r[col])})).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.i));if(!points.length)throw Error('No CA points');return attachExperimental({type:'CA',points},rows,caHeader);}
 
 let hi=rows.findIndex(r=>r.some(v=>/oxygen \(%o2\)|we\(1\)\.current|we\(1\)\.potential|potential applied|current\s*[\[(]|^current$|cell potential|^time\s*[\[(]/i.test(String(v)))&&!String(r[0]).startsWith('#'));
 if(hi<0)throw Error('No recognized data header');
 let h=rows[hi].map(v=>String(v||'').trim().toLowerCase()), find=re=>h.findIndex(v=>re.test(v)), gas=find(/oxygen \(%o2\)/)>=0;
 const read=(r,i)=>number(r[i]), p=[];
 if(gas){
 for(let ch=1;ch<=2;ch++){let suffix='ch.'+ch+' main', idx=h.findIndex(v=>v.includes('oxygen (%o2)')&&v.includes(suffix));if(idx<0)continue;let t=h.findIndex(v=>v.includes('dt (s)')&&v.includes(suffix)),date=h.findIndex(v=>v.startsWith('date')&&v.includes(suffix)),clock=h.findIndex(v=>v.startsWith('time')&&v.includes(suffix)),st=h.findIndex(v=>v.startsWith('status')&&v.includes(suffix)),temp=h.findIndex(v=>v.includes('sample temp')&&v.includes('ch.'+ch+' compt')),pr=h.findIndex(v=>v.includes('pressure (mbar)')&&v.includes('ch.'+ch+' compp'));
 let points=rows.slice(hi+1).map(r=>({t:read(r,t),o:read(r,idx),temp:read(r,temp),p:read(r,pr),clock:timestamp(r[date],r[clock])})).filter((v,i)=>Number.isFinite(v.t)&&Number.isFinite(v.o)&&(st<0||String(rows[hi+1+i][st]).trim()==='OK'));if(points.length)p.push({ch,points});}
 if(!p.length)throw Error('No valid oxygen readings');return {type:'Gas',channels:p};
 }
 let ti=find(/^corrected time/);if(ti<0)ti=find(/^(?:elapsed )?time(?:\s|$|\[|\()/);let ci=find(/we\(1\)\.current|^current(?:\s|$|\[|\()/),vi=find(/we\(1\)\.potential|^potential(?:\s|$|\[|\()/);if(vi<0)vi=find(/potential applied/);let applied=find(/^potential applied|^applied potential|^potential setpoint/),measured=find(/we\(1\)\.potential/),temp=find(/^(?:sample |measurement )?temperature\s*\(\s*°?c\s*\)/),cell=find(/cell potential|cell voltage/),scan=find(/^scan$|^cycle(?: number)?$/),date=find(/^date$/),clock=find(/^time of day$|^clock time$|^timestamp$|^date.time$/);
 let scale=ci<0?1:/[µμu]a\b/.test(h[ci])?1e-6:/ma\b/.test(h[ci])?1e-3:1;
 let type=ci<0&&vi>=0||/\bocp\b/i.test(name)?'OCP':scan>=0||/\bcv\b/i.test(name)?'CV':/\blsv\b/i.test(name)?'LSV':/ca[_ .-]|chronoamper/i.test(name)||cell>=0?'CA':vi>=0?'LSV':'CA';
 let points=rows.slice(hi+1).map(r=>({t:read(r,ti),i:read(r,ci)*scale,v:read(r,vi),applied:read(r,applied),measured:read(r,measured),temp:read(r,temp),cell:read(r,cell),cycle:scan>=0?read(r,scan):1,clock:date>=0&&clock>=0?timestamp(r[date],r[clock]):NaN})).filter(v=>Number.isFinite(v.t)&&(type==='OCP'?Number.isFinite(v.v):Number.isFinite(v.i))&&(!['CV','LSV'].includes(type)||Number.isFinite(v.v)));
 if(!points.length)throw Error('No numeric rows matched the expected columns: '+h.join(' | '));
 let zero=points[0].t;points.forEach(v=>v.t-=zero);return attachExperimental({type,points},rows,hi);
}

// Stream large CA text exports without retaining the original text or split rows.
async function streamCA(file){
 let head=new Uint8Array(await file.slice(0,262144).arrayBuffer()),enc=head[0]===255&&head[1]===254?'utf-16le':head[0]===254&&head[1]===255?'utf-16be':head[1]===0?'utf-16le':'utf-8';
 let lines=new TextDecoder(enc).decode(head).split(/\r?\n/),header=lines.find(s=>/chronoamperometry:\s*ca i vs t/i.test(s));
 if(!header||lines.some(s=>/ca measured we potential|∫/i.test(s)))return null;
 let unitLine=lines.find(s=>/^s[,;\t]/i.test(s))||header;let delim=['\t',';',','].sort((a,b)=>split(unitLine,b).length-split(unitLine,a).length)[0],reader=file.stream().getReader(),decoder=new TextDecoder(enc),carry='',meta=[],col=-1,vc=-1,scale=1,start=NaN,ready=false,rows=0,bytes=0,total=0,buf=new Float64Array(32768*4),n=0,cellMin=Infinity,cellMax=-Infinity,cellSum=0,cellN=0;
 function flush(){if(!n)return;let a=buf.subarray(0,n*4);self.postMessage({chunk:true,buffer:a.buffer,count:n},[a.buffer]);buf=new Float64Array(32768*4);n=0;}
 function line(text){if(!text.trim())return;rows++;let r=split(text,delim);if(!ready){if(col<0){col=r.findIndex(v=>/chronoamperometry:\s*ca i vs t/i.test(String(v)));if(col>=0){vc=r.findIndex(v=>/ca cell potential/i.test(String(v)));let m=meta.find(r=>/^date and time measurement:/i.test(String(r[0])));start=m?Date.parse(String(m[1]).replace(' ','T'))/1000:NaN;}else if(meta.length<10000)meta.push(r);return;}if(String(r[col]).trim()==='s'&&/^[µμum]?a$/i.test(String(r[col+1]).trim())){let u=String(r[col+1]).toLowerCase();scale=/[µμu]a/.test(u)?1e-6:u==='ma'?1e-3:1;ready=true;}return;}let t=number(r[col]),i=number(r[col+1])*scale;if(!Number.isFinite(t)||!Number.isFinite(i))return;let cell=vc>=0&&number(r[vc])===t?number(r[vc+1]):NaN;buf.set([t,i,cell,start+t],n*4);n++;total++;if(Number.isFinite(cell)){cellMin=Math.min(cellMin,cell);cellMax=Math.max(cellMax,cell);cellSum+=cell;cellN++;}if(n===32768)flush();}
 try{while(true){let {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;let block=carry+decoder.decode(value,{stream:true}),arr=block.split('\n');carry=arr.pop();for(let x of arr)line(x.replace(/\r$/,''));if(rows%1===0)self.postMessage({stage:'Streaming CA: '+Math.min(99,Math.floor(100*bytes/file.size))+'% · '+total.toLocaleString()+' points'});}line(carry+decoder.decode());flush();}finally{reader.releaseLock();}
 if(!ready||!total)throw Error('No CA points or units row missing');let experimentalImported=experimentalMetadata(meta,meta.length);if(cellN)experimentalImported.cell={value:(cellMax-cellMin<.005?(cellSum/cellN).toFixed(2):cellMin.toFixed(2)+' – '+cellMax.toFixed(2)+' (mean '+(cellSum/cellN).toFixed(2)+')')+' V',source:'Imported channel'};
 return [{name:file.name,type:'CA',streamed:true,experimentalImported}];
}

async function load(file){self.postMessage({stage:'Reading file'});if(file.size>4*1024*1024&&!/\.(xlsx|xls)$/i.test(file.name)){let streamed=await streamCA(file);if(streamed)return streamed;}let ab=await file.arrayBuffer();self.postMessage({stage:'Identifying technique and parsing data'});if(/\.(xlsx|xls)$/i.test(file.name)){if(!self.XLSX)importScripts('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');if(!self.XLSX)throw Error('Excel reader unavailable');let w=XLSX.read(ab,{type:'array'});return parseWorkbook(w,file.name,(i,n)=>self.postMessage({stage:'Processing worksheet '+(i+1)+' / '+n}));}
 let b=new Uint8Array(ab),enc=b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':b[1]===0?'utf-16le':'utf-8';return parseTextRows(new TextDecoder(enc).decode(ab),file.name);}


self.onmessage=async e=>{try{self.postMessage({ok:true,data:await load(e.data)});}catch(err){self.postMessage({ok:false,error:err.message});}};
const number=v=>v==null||String(v).trim()===''?NaN:Number(String(v).trim().replace(',','.'));
function split(s,d){let a=[],v='',q=false;for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){v+='"';i++;}else q=!q;}else if(c===d&&!q){a.push(v);v='';}else v+=c;}a.push(v);return a;}
function timestamp(d,t){let s=String(d||'').trim(), h=String(t||'').trim().replace(',','.');let m=s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);if(m)s=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');let x=Date.parse(s+'T'+h);return Number.isFinite(x)?x/1000:NaN;}
function experimentalMetadata(rows,stop){let out={};const patterns=[['date',/^(?:date and time measurement|measurement date(?: and time)?|date of measurement|start date(?: and time)?)$/i],['applied',/^(?:applied potential|potential applied|set potential|potential setpoint)(?:\s*\(v\))?$/i],['temperature',/^(?:sample temperature|measurement temperature|temperature)(?:\s*\([^)]*\))?$/i],['reference',/^reference electrode$/i],['electrolyte',/^electrolyte(?: composition)?$/i],['ph',/^ph$/i],['area',/^electrode area(?:\s*\([^)]*\))?$/i],['loading',/^catalyst loading(?:\s*\([^)]*\))?$/i]];for(let row of rows.slice(0,stop)){for(let i=0;i<row.length;i++){let raw=String(row[i]??'').trim(),colon=raw.indexOf(':'),key=(colon>=0?raw.slice(0,colon):raw).trim(),value=(colon>=0?raw.slice(colon+1).trim():'')||String(row[i+1]??'').trim();if(!value)continue;for(let [id,re] of patterns)if(re.test(key)&&!out[id])out[id]={value:value+(key.match(/\([^)]*\)$/)&&!/[a-z°²]/i.test(value)?' '+key.match(/\(([^)]*)\)$/)[1]:''),source:'Imported header'};}}return out;}
function channelSummary(points,key,unit){let n=0,lo=Infinity,hi=-Infinity,sum=0;for(let p of points){let v=p[key];if(!Number.isFinite(v))continue;n++;lo=Math.min(lo,v);hi=Math.max(hi,v);sum+=v;}if(!n)return null;return {value:(hi-lo<.005?(sum/n).toFixed(2):lo.toFixed(2)+' – '+hi.toFixed(2)+' (mean '+(sum/n).toFixed(2)+')')+' '+unit,source:'Imported channel'};}
function attachExperimental(result,rows,stop){let m=experimentalMetadata(rows,stop),p=result.points||[];for(let [id,key,unit] of [['applied','applied','V'],['working','measured','V'],['cell','cell','V'],['temperature','temp','°C']]){let v=channelSummary(p,key,unit);if(v){if(m[id])m[id+'Header']=m[id];m[id]=v;}}result.experimentalImported=m;return result;}


// Two-row potentiostat exports: explicit technique label, followed by physical units.
function shortSeries(rows){
 const norm=v=>String(v??'').trim().replace(/\s+/g,' '), unit=v=>norm(v).toLowerCase().replace(/μ|µ/g,'u');
 const currentScale={a:1,ma:1e-3,ua:1e-6,na:1e-9}, timeScale={s:1,ms:1e-3,min:60,h:3600}, voltageScale={v:1,mv:1e-3};
 const series=[];
 for(let j=0;j<Math.min(rows.length-1,200);j++){
  let h=rows[j],u=rows[j+1];
  for(let k=0;k<h.length;k++){
   let label=norm(h[k]),kind=/^(?:chronoamperometry:\s*)?ca i vs t$/i.test(label)?'CA':/^lsv i vs e$/i.test(label)?'LSV':/^cv i vs e$/i.test(label)?'CV':/^ca cell potential$/i.test(label)?'cell':/^ca measured we potential$/i.test(label)?'measured':null;
   if(!kind)continue;
   let chargeUnit=unit(u[k+1]).replace(/\s+/g,'');const chargeScale={'c':1,'mc':1e-3,'uc':1e-6,'nc':1e-9,'∫ads':1,'∫mads':1e-3,'∫uads':1e-6,'∫nads':1e-9,'a·s':1,'ma·s':1e-3,'ua·s':1e-6,'as':1,'mas':1e-3,'uas':1e-6};if(kind==='CA'&&Object.hasOwn(chargeScale,chargeUnit))kind='charge';let xs=(kind==='LSV'||kind==='CV'?voltageScale:timeScale)[unit(u[k])],ys=kind==='charge'?chargeScale[chargeUnit]:(['CA','LSV','CV'].includes(kind)?currentScale:voltageScale)[unit(u[k+1])];
   if(!xs||!ys)throw Error('Unsupported or missing units for '+label);
   let points=[];for(let r of rows.slice(j+2)){let x=number(r[k])*xs,y=number(r[k+1])*ys;if(Number.isFinite(x)&&Number.isFinite(y))points.push([x,y]);}
   if(!points.length)throw Error('No numeric rows for '+label);
   series.push({kind,points,header:j});
  }
  if(series.length)break;
 }
 return series;
}
function shortMeasurement(s,rows){
 let points=s.points.map(([x,y])=>({t:['CA','charge'].includes(s.kind)?x:NaN,i:s.kind==='charge'?NaN:y,v:['CA','charge'].includes(s.kind)?NaN:x,cell:NaN,measured:NaN,cycle:1,clock:NaN,...(s.kind==='charge'?{p:y}:{})}));
 return attachExperimental({type:s.kind==='charge'?'CA':s.kind,quantity:s.kind==='charge'?'charge':'current',points},rows,s.header);
}
function mergeShortVoltage(d,voltage){
 if(d.type!=='CA')return;
 for(let s of voltage){
  let byTime=new Map(s.points);for(let q of d.points){if(byTime.has(q.t))q[s.kind]=byTime.get(q.t);}
  let summary=channelSummary(d.points,s.kind,'V');if(summary)d.experimentalImported[s.kind==='measured'?'working':'cell']=summary;
 }
}
function parseWorkbook(w,fileName,onSheet=()=>{}){
 let output=[],warnings=[],voltage=[],shortCA=[];
 for(let [i,n] of w.SheetNames.entries()){
  onSheet(i,w.SheetNames.length);
  let rows=XLSX.utils.sheet_to_json(w.Sheets[n],{header:1,defval:''});
  if(!rows.some(r=>r.some(v=>String(v??'').trim())))continue;
  try{
   // Keep the legacy prefixed format on its existing parser.
   let ss=rows.some(r=>r.some(v=>/chronoamperometry:\s*ca i vs t/i.test(String(v))))?[]:shortSeries(rows);
   if(ss.length){
    for(let s of ss){if(['cell','measured'].includes(s.kind)){voltage.push({...s,sheet:n});continue;}let d={name:fileName+' / '+n,...shortMeasurement(s,rows)};output.push(d);if(s.kind==='CA')shortCA.push(d);}
   }else output.push({name:fileName+' / '+n,...parse(rows,fileName)});
  }catch(e){warnings.push(n+': '+e.message);}
 }
 if(shortCA.length===1){mergeShortVoltage(shortCA[0],voltage);}
 else if(voltage.length)warnings.push('Voltage sheets not merged: expected exactly one matching CA current measurement.');
 if(!output.length)throw Error(warnings.join('; ')||'No recognized data header');
 if(warnings.length)output[0].importWarnings=warnings;
 return output;
}

function parse(rows,name){
 let caHeader=rows.findIndex(r=>r.some(v=>/chronoamperometry:\s*ca i vs t/i.test(String(v))));if(caHeader>=0){let col=rows[caHeader].findIndex(v=>/ca i vs t/i.test(String(v))),vc=rows[caHeader].findIndex(v=>/ca cell potential/i.test(String(v))),u=rows.findIndex((r,j)=>j>caHeader&&String(r[col]).trim()==='s'&&/^[µμum]?a$/i.test(String(r[col+1]).trim()));if(u<0)throw Error('CA units row missing');let unit=String(rows[u][col+1]).toLowerCase(),scale=/[µμu]a/.test(unit)?1e-6:unit==='ma'?1e-3:1;let meta=rows.find(r=>/^date and time measurement:/i.test(String(r[0]))),start=meta?Date.parse(String(meta[1]).replace(' ','T'))/1000:NaN;let points=rows.slice(u+1).map(r=>({t:number(r[col]),i:number(r[col+1])*scale,cell:vc>=0&&number(r[vc])===number(r[col])?number(r[vc+1]):NaN,v:NaN,cycle:1,clock:start+number(r[col])})).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.i));if(!points.length)throw Error('No CA points');return attachExperimental({type:'CA',points},rows,caHeader);}
 
 let hi=rows.findIndex(r=>r.some(v=>/oxygen \(%o2\)|we\(1\)\.current|we\(1\)\.potential|potential applied|current\s*[\[(]|^current$|cell potential|^time\s*[\[(]/i.test(String(v)))&&!String(r[0]).startsWith('#'));
 if(hi<0){const ss=shortSeries(rows),m=ss.find(s=>['CA','LSV','CV','charge'].includes(s.kind));if(m){let d=shortMeasurement(m,rows);mergeShortVoltage(d,ss.filter(s=>['cell','measured'].includes(s.kind)));return d;}throw Error('No recognized data header');}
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
 if(!header)return null;
 let delim=['\t',';',','].sort((a,b)=>split(header,b).length-split(header,a).length)[0],reader=file.stream().getReader(),decoder=new TextDecoder(enc),carry='',meta=[],col=-1,vc=-1,scale=1,start=NaN,ready=false,rows=0,bytes=0,total=0,buf=new Float64Array(32768*4),n=0,cellMin=Infinity,cellMax=-Infinity,cellSum=0,cellN=0;
 function flush(){if(!n)return;let a=buf.subarray(0,n*4);self.postMessage({chunk:true,buffer:a.buffer,count:n},[a.buffer]);buf=new Float64Array(32768*4);n=0;}
 function line(text){if(!text.trim())return;rows++;let r=split(text,delim);if(!ready){if(col<0){col=r.findIndex(v=>/chronoamperometry:\s*ca i vs t/i.test(String(v)));if(col>=0){vc=r.findIndex(v=>/ca cell potential/i.test(String(v)));let m=meta.find(r=>/^date and time measurement:/i.test(String(r[0])));start=m?Date.parse(String(m[1]).replace(' ','T'))/1000:NaN;}else if(meta.length<10000)meta.push(r);return;}if(String(r[col]).trim()==='s'&&/^[µμum]?a$/i.test(String(r[col+1]).trim())){let u=String(r[col+1]).toLowerCase();scale=/[µμu]a/.test(u)?1e-6:u==='ma'?1e-3:1;ready=true;}return;}let t=number(r[col]),i=number(r[col+1])*scale;if(!Number.isFinite(t)||!Number.isFinite(i))return;let cell=vc>=0&&number(r[vc])===t?number(r[vc+1]):NaN;buf.set([t,i,cell,start+t],n*4);n++;total++;if(Number.isFinite(cell)){cellMin=Math.min(cellMin,cell);cellMax=Math.max(cellMax,cell);cellSum+=cell;cellN++;}if(n===32768)flush();}
 try{while(true){let {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;let block=carry+decoder.decode(value,{stream:true}),arr=block.split('\n');carry=arr.pop();for(let x of arr)line(x.replace(/\r$/,''));if(rows%1===0)self.postMessage({stage:'Streaming CA: '+Math.min(99,Math.floor(100*bytes/file.size))+'% · '+total.toLocaleString()+' points'});}line(carry+decoder.decode());flush();}finally{reader.releaseLock();}
 if(!ready||!total)throw Error('No CA points or units row missing');let experimentalImported=experimentalMetadata(meta,meta.length);if(cellN)experimentalImported.cell={value:(cellMax-cellMin<.005?(cellSum/cellN).toFixed(2):cellMin.toFixed(2)+' – '+cellMax.toFixed(2)+' (mean '+(cellSum/cellN).toFixed(2)+')')+' V',source:'Imported channel'};
 return [{name:file.name,type:'CA',streamed:true,experimentalImported}];
}

async function load(file){self.postMessage({stage:'Reading file'});if(file.size>4*1024*1024&&!/\.(xlsx|xls)$/i.test(file.name)){let streamed=await streamCA(file);if(streamed)return streamed;}let ab=await file.arrayBuffer();self.postMessage({stage:'Identifying technique and parsing data'});if(/\.(xlsx|xls)$/i.test(file.name)){if(!self.XLSX)importScripts('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');if(!self.XLSX)throw Error('Excel reader unavailable');let w=XLSX.read(ab,{type:'array'});return parseWorkbook(w,file.name,(i,n)=>self.postMessage({stage:'Processing worksheet '+(i+1)+' / '+n}));}
 let b=new Uint8Array(ab), enc=b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':b[1]===0?'utf-16le':'utf-8';let lines=new TextDecoder(enc).decode(ab).split(/\r?\n/).filter(s=>s.trim());let header=lines.find(s=>!s.startsWith('#')&&/oxygen \(%o2\)|we\(1\)|potential applied|chronoamperometry:/i.test(s))||lines[0];let delim=['\t',';',','].sort((a,b)=>split(header,b).length-split(header,a).length)[0];self.postMessage({stage:'Processing '+lines.length.toLocaleString()+' text rows'});return [{name:file.name,...parse(lines.map(s=>split(s,delim)),file.name)}];}

self.onmessage=async e=>{try{self.postMessage({ok:true,data:await load(e.data)});}catch(err){self.postMessage({ok:false,error:err.message});}};
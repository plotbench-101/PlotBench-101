/* Vial Register: CSV, numbering and GitHub storage. No DOM access. */
(function(root){
'use strict';
const FIELDS=['id','name','date','project','status','notes','updated'];
const clean=v=>String(v??'').replace(/\r\n?/g,'\n').trim();
const keyOf=id=>clean(id).toUpperCase();

function parseCsv(text){
 text=text.replace(/^\uFEFF/,'');
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
  else if(c==='"'&&cell==='')quoted=true;
  else if(c===','){row.push(cell);cell='';}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';}
  else cell+=c;
 }
 if(quoted)throw new Error('samples.csv has an unclosed quotation mark. Fix it on GitHub before continuing.');
 if(cell!==''||row.length){row.push(cell);rows.push(row);}
 return rows.filter(r=>r.some(v=>v!==''));
}
/* Extra columns added by hand are kept, so saving never drops them. */
function decode(text){
 const rows=parseCsv(text);
 if(!rows.length)return {columns:[...FIELDS],records:[]};
 const header=rows[0].map(h=>h.trim());
 const lower=header.map(h=>FIELDS.includes(h.toLowerCase())?h.toLowerCase():h);
 if(!lower.includes('id'))throw new Error('samples.csv has no "id" column, so it was left untouched.');
 if(lower.some(h=>!h)||new Set(lower).size!==lower.length)throw new Error('samples.csv has blank or repeated column headings, so it was left untouched.');
 const records=rows.slice(1).map((r,n)=>{
  if(r.length>lower.length)throw new Error(`Row ${n+2} of samples.csv has more values than there are columns. Fix it on GitHub first.`);
  return Object.fromEntries(lower.map((h,i)=>[h,r[i]??'']));
 });
 return {columns:[...lower,...FIELDS.filter(f=>!lower.includes(f))],records};
}
const quote=v=>{v=String(v??'');return /[",\r\n]|^\s|\s$/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
function encode(data){return '\uFEFF'+[data.columns,...data.records.map(r=>data.columns.map(c=>r[c]??''))].map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n';}

function splitId(id){const m=/^(.*?)(\d+)$/.exec(clean(id));return m?{prefix:m[1],number:Number(m[2]),width:m[2].length}:null;}
function nextId(records){
 for(let i=records.length-1;i>=0;i--){
  const last=splitId(records[i].id);if(!last)continue;
  let max=last.number,width=last.width;
  for(const r of records){const p=splitId(r.id);if(p&&p.prefix.toUpperCase()===last.prefix.toUpperCase()){max=Math.max(max,p.number);width=Math.max(width,p.width);}}
  return last.prefix+String(max+1).padStart(width,'0');
 }
 return 'SM-001';
}
function idRange(first,count){
 first=clean(first);if(count===1&&first)return [first];
 const p=splitId(first);if(!p)throw new Error('The first number must end in digits, for example SM-001.');
 return Array.from({length:count},(_,i)=>p.prefix+String(p.number+i).padStart(p.width,'0'));
}
const same=(a,b)=>[...Object.keys(a),...Object.keys(b)].every(k=>(a[k]??'')===(b[k]??''));

/* True when a retry finds its own earlier save, whose reply was lost: only the save time differs. */
const repeated=(a,b)=>same({...a,updated:''},{...b,updated:''});

/* Each change is a function of the newest data, so it can be replayed after a conflict. */
function addRecords(added){return data=>{
 const byId=new Map(data.records.map(r=>[keyOf(r.id),r]));
 const fresh=added.filter(r=>{const e=byId.get(keyOf(r.id));if(e&&!repeated(e,r))throw new Error(`${r.id} is already used for "${e.name}". Nothing was saved.`);return !e;});
 return fresh.length?{columns:data.columns,records:[...data.records,...fresh]}:data;
};}
function replaceRecord(before,after){return data=>{
 const hits=data.records.filter(r=>keyOf(r.id)===keyOf(before.id));
 if(hits.length===1&&after&&!same(hits[0],before)&&repeated(hits[0],after))return data;
 if(!hits.length&&!after)return data;
 if(hits.length!==1)throw new Error(hits.length?`${before.id} appears more than once in samples.csv. Fix it on GitHub first.`:`${before.id} was removed elsewhere. Nothing was saved.`);
 if(!same(hits[0],before))throw new Error(`${before.id} was changed elsewhere since you opened it. Close this window and open the sample again.`);
 return {columns:data.columns,records:data.records.flatMap(r=>r===hits[0]?(after?[after]:[]):[r])};
};}

const toBase64=text=>{const b=new TextEncoder().encode(text);let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s);};
const fromBase64=s=>new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0)));

class GitHubStore{
 constructor(owner,repo,token,fetcher){this.owner=owner;this.repo=repo;this.token=token;this.fetcher=fetcher||((...a)=>root.fetch(...a));this.sha=null;this.data=null;}
 async call(path,options={}){
  let res;
  try{res=await this.fetcher(`https://api.github.com/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}${path}`,{...options,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',Authorization:'Bearer '+this.token,...(options.body?{'Content-Type':'application/json'}:{})}});}
  catch{throw Object.assign(new Error('Could not reach GitHub. Check your connection, then try again.'),{status:0});}
  const body=await res.json().catch(()=>({}));
  if(res.ok)return body;
  const text={401:'GitHub did not accept this access key. It may be mistyped or expired.',403:'GitHub refused this. Check that the key has "Contents: Read and write", or wait a few minutes if you have made many requests.',404:'Not found. Check the repository name and that the key has access to it.'}[res.status]||`GitHub returned an error (${res.status}).`;
  throw Object.assign(new Error(text),{status:res.status});
 }
 async checkPrivate(){const r=await this.call('');if(r.private!==true)throw new Error('This repository is public, so sample names saved there would be visible to everyone. Choose a private repository.');}
 async connect(){await this.checkPrivate();return this.load();}
 async load(){
  let file;
  try{file=await this.call('/contents/samples.csv');}
  catch(e){if(e.status!==404)throw e;this.sha=null;this.data={columns:[...FIELDS],records:[]};return this.data;}
  if(file.encoding!=='base64'||typeof file.content!=='string')throw new Error('samples.csv is too large or is not a normal file, so it was left untouched.');
  let text;try{text=fromBase64(file.content);}catch{throw new Error('samples.csv is not saved as UTF-8 text, so it was left untouched.');}
  const data=decode(text);this.sha=file.sha;this.data=data;return data;
 }
 async save(change,message){
  await this.checkPrivate();
  for(let attempt=0;;attempt++){
   const next=change(this.data);if(next===this.data)return next;
   try{
    const r=await this.call('/contents/samples.csv',{method:'PUT',body:JSON.stringify({message,content:toBase64(encode(next)),...(this.sha?{sha:this.sha}:{})})});
    this.sha=r.content.sha;this.data=next;return next;
   }catch(e){
    if(![409,422].includes(e.status))throw e;
    if(attempt>=3)throw new Error('GitHub is busy with another change. Nothing was saved; try again in a moment.');
    await new Promise(r=>setTimeout(r,attempt*700));await this.load();
   }
  }
 }
}
root.VialCore={FIELDS,clean,keyOf,decode,encode,nextId,idRange,addRecords,replaceRecord,GitHubStore};
})(typeof window==='undefined'?globalThis:window);

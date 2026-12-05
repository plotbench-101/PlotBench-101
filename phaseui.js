'use strict';
// XRD "Phase ID" page and FTIR "Assignments" page (desktop xrd_plotter phase window / ftir_plotter chemistry dialog).
window.PBPhase=(function(){
const C=window.PBPhaseCore,F=window.PBFTIRLib,esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const SCOPES=['This sample','All samples (this formula)','All samples (own formulas)'],STICK=8,cod={entries:new Map(),refs:new Map()};
const cfg=s=>{s.phaseCfg??={...C.DEFAULTS,scope:SCOPES[0]};for(const [k,v] of Object.entries(C.DEFAULTS))s.phaseCfg[k]??=v;return s.phaseCfg};
const colorOf=(s,code)=>{s.phaseColors??={};if(!s.phaseColors[code])s.phaseColors[code]=C.COLORS[(Object.keys(s.phaseColors).length+1)%C.COLORS.length];return s.phaseColors[code]};
const visible=a=>a?.xrdPhase?a.xrdPhase.phases.filter(p=>p.visible):[];
const wlOf=a=>10*(Number(a?.opts?.wavelength)||.15406);
// ---------------------------------------------------------------- XRD page
function sidebar(card,s,selected,draw,getXY){const render=()=>build(card,s,selected,draw,getXY);render()}
function build(card,s,selected,draw,getXY){let o=cfg(s),a=selected(),res=a?.xrdPhase;
 card.innerHTML=`<h3>Phase identification</h3><p class="note">Matches the detected peaks (Analysis → peak prominence and the 2θ range) against reference patterns calculated from crystal structures. Online search uses the Crystallography Open Database (COD); you can also load your own CIF files. Scores are suggestions: verify every phase.</p>
 <label>Elements or formula (e.g. Fe2O3 | Fe O | BaTiO3, TiO2)<input id="phFormula" value="${esc(a?.formula||'')}" ${a?'':'disabled'}></label>
 ${C.SLIDERS.map(([k,l,lo,hi,st])=>`<label>${l}<input type="number" data-ph="${k}" min="${lo}" max="${hi}" step="${st}" value="${o[k]}"></label>`).join('')}
 <label>Apply to<select id="phScope">${SCOPES.map(v=>`<option ${v===o.scope?'selected':''}>${v}</option>`).join('')}</select></label>
 ${C.FLAGS.map(([k,l])=>`<label><input type="checkbox" data-phf="${k}" ${o[k]?'checked':''}> ${l}</label>`).join('')}
 <div class="magbuttons"><button id="phCod" class="primary">Search COD (online)</button><button id="phCifBtn">Add CIF files</button><input id="phCif" type="file" accept=".cif,.CIF,text/plain" multiple hidden><button id="phLocal" ${(s.phaseCifs||[]).length?'':'disabled'}>Match loaded CIFs</button><button id="phClear">Clear results</button><button id="phReport">Save report</button></div>
 <div class="ph-cifs">${(s.phaseCifs||[]).map((c,i)=>`<div style="display:flex;align-items:center;gap:6px"><span style="flex:1">${esc(c.name)} <small>${esc(c.formula)} ${esc(c.sg)}</small></span><button data-phdel="${i}" title="Remove CIF" style="width:auto;padding:2px 8px">×</button></div>`).join('')}</div>
 <pre id="phStatus" class="note" style="white-space:pre-wrap"></pre>
 <div id="phRes">${results(s,a)}</div>`;
 const st=t=>{let e=card.querySelector('#phStatus');if(e)e.textContent=t},q=x=>card.querySelector(x);
 q('#phFormula')?.addEventListener('input',e=>{if(a)a.formula=e.target.value});
 card.querySelectorAll('[data-ph]').forEach(e=>e.onchange=()=>{let k=e.dataset.ph,d=C.SLIDERS.find(v=>v[0]===k),v=Math.min(d[3],Math.max(d[2],Number(e.value)));if(!Number.isFinite(v))v=C.DEFAULTS[k];if(d[4]>=1)v=Math.round(v);o[k]=v;e.value=v});
 card.querySelectorAll('[data-phf]').forEach(e=>e.onchange=()=>{o[e.dataset.phf]=e.checked;if(['sticks','mark','hkl'].includes(e.dataset.phf))draw()});
 q('#phScope').onchange=e=>o.scope=e.target.value;
 q('#phCifBtn').onclick=()=>q('#phCif').click();q('#phCif').onchange=async e=>{let bad=[];s.phaseCifs??=[];for(const f of e.target.files){try{let text=await f.text(),c=C.parseCif(text);C.unitCellAtoms(c);if(C.patternBuiltin(c,1).d.length<1)throw Error('no reflections');s.phaseCifs.push({name:f.name,text,formula:String(c['_chemical_formula_sum']||'').replace(/\s+/g,''),sg:String(c['_symmetry_space_group_name_h-m']||c['_space_group_name_h-m_alt']||'')})}catch(err){bad.push(f.name+': '+err.message)}}build(card,s,selected,draw,getXY);if(bad.length)q('#phStatus').textContent=bad.join('\n')};
 card.querySelectorAll('[data-phdel]').forEach(e=>e.onclick=()=>{s.phaseCifs.splice(Number(e.dataset.phdel),1);build(card,s,selected,draw,getXY)});
 q('#phClear').onclick=()=>{for(const b of targets(s,a))b.xrdPhase=null;build(card,s,selected,draw,getXY);draw()};
 q('#phReport').onclick=()=>report(s);
 card.querySelectorAll('[data-phvis]').forEach(e=>e.onchange=()=>{let p=a?.xrdPhase?.phases[Number(e.dataset.phvis)];if(p){p.visible=e.checked;draw()}});
 const run=async online=>{if(s._phaseBusy){st('A phase search is already running …');return}if(!a){st('Add an XRD pattern first.');return}
  s._phaseBusy=true;q('#phCod').disabled=q('#phLocal').disabled=true;
  try{s._phaseMsg=await search(s,a,online,getXY,st)}catch(err){s._phaseMsg=err.message}finally{s._phaseBusy=false;build(card,s,selected,draw,getXY);draw()}};
 q('#phCod').onclick=()=>run(true);q('#phLocal').onclick=()=>run(false);
 if(s._phaseMsg)st(s._phaseMsg)}
const targets=(s,a)=>cfg(s).scope===SCOPES[0]?[a].filter(Boolean):s.samples;
function results(s,a){let res=a?.xrdPhase;if(!a)return '';if(!res)return '<p class="note">No search run for this sample yet.</p>';let h=`<p><b>${esc(a.name)}</b>: query '${esc(res.query)}' (${esc(res.system)}) – ${res.n_obs} observed peaks, ${res.n_scored} reference phases scored</p>`;
 if(res.phases.length)h+=res.phases.map((p,k)=>`<label style="color:${colorOf(s,p.code)};font-weight:600"><input type="checkbox" data-phvis="${k}" ${p.visible?'checked':''}> ${k+1}. ${esc(p.name)} ${esc(p.sg)} [${esc(p.src)} ${esc(p.code)}] score ${p.fom.toFixed(2)} (${p.n_hit}/${p.n_ref} ref. peaks matched, shift ${(p.shift>=0?'+':'')+p.shift.toFixed(2)}°)${p.star?' ★ formula':''}</label>`).join('')+'<p class="note">References (tick to show / hide):<br>'+res.phases.map((p,k)=>`[${k+1}] ${esc(p.citation)} ${p.url?`<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>`:''}`).join('<br>')+'</p>';
 else h+=`<p class="note">No phase reached the minimum score (${res.min_score.toFixed(2)}). Lower 'Min score', widen the tolerance or check the formula.</p>`;
 if(res.others.length)h+='<p class="note">Next best: '+res.others.map(([n,f])=>`${esc(n)} (${f.toFixed(2)})`).join('; ')+'</p>';
 return h+`<p class="note">Patterns: ${esc(res.method)} | wavelength ${res.wl.toFixed(4)} Å | tolerance ${res.tol.toFixed(2)}° | data: ${esc(res.source)}</p>`}
function observed(s,a,getXY){let [x,y]=getXY(a);if(x.length<5)return {t:[],I:[],lo:0,hi:0};let lo=Math.min(...x),hi=Math.max(...x);if(s.view&&s.view.every(Number.isFinite)&&s.view[1]>s.view[0]){lo=Math.max(lo,s.view[0]);hi=Math.min(hi,s.view[1])}let [t,I]=C.observedPeaks(x,y,lo,hi,Number(s.peakProm)||5);return {t,I,lo,hi}}
async function pool(items,n,fn){let i=0,out=[];await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){let k=i++;out[k]=await fn(items[k],k)}}));return out}
function localCands(s,targets){return (s.phaseCifs||[]).map((c,k)=>{let cif=C.parseCif(c.text),comp=C.normalized(C.codFormula(c.formula)),mineral=String(cif['_chemical_name_mineral']||'').trim(),name=(mineral?mineral+' ':'')+(c.formula||c.name),code=c.name;
 let cit=[cif['_publ_author_name'],cif['_journal_year']&&`(${cif['_journal_year']})`,cif['_journal_name_full'],cif['_journal_volume'],cif['_journal_page_first']].flat().filter(Boolean).join(' ');
 return {code,src:'CIF',cif,entry:Object.fromEntries(['a','b','c','alpha','beta','gamma'].map(q=>[q,cif['_cell_length_'+q]??cif['_cell_angle_'+q]])),comp,n_similar:1,star:targets.some(t=>Object.keys(comp).length&&C.sameComposition(comp,t)),name,sg:c.sg,citation:(cit?cit+'. ':'')+`[file ${c.name}]`,url:'',div_key:'cif:'+k}})}
async function search(s,a,online,getXY,st){let o=cfg(s),scope=o.scope,jobs=new Map();
 if(scope===SCOPES[0])jobs.set((a.formula||'').trim(),[a]);else if(scope===SCOPES[1]){let t=(a.formula||'').trim();s.samples.forEach(b=>b.formula=t);jobs.set(t,s.samples.slice())}else for(const b of s.samples){let t=(b.formula||'').trim();if(t||!online){if(!jobs.has(t))jobs.set(t,[]);jobs.get(t).push(b)}}
 if(online&&(!jobs.size||jobs.has('')))throw Error('Enter elements or a chemical formula first.');
 for(const t of jobs.keys())if(t)try{C.parseQuery(t)}catch(e){throw Error(`Cannot read '${t}': ${e.message}`)}
 if(!online&&!(s.phaseCifs||[]).length)throw Error('Load one or more CIF files first.');
 let obs=new Map();for(const list of jobs.values())for(const b of list)obs.set(b,observed(s,b,getXY));
 if([...obs.values()].every(v=>!v.t.length))throw Error("No peaks found in the 2θ range – lower 'Peak prominence (%)'.");
 let n_ok=0;
 for(const [text,list] of jobs){let [elements,tg]=text?C.parseQuery(text):[[],[]],cands,systems=[elements],source,errors=0,refs={};
  let ttHi=Math.min(Math.max(...list.map(b=>obs.get(b).hi))+3,170),wl=wlOf(list[0]),dmin=wl/(2*Math.sin(ttHi/2*Math.PI/180));
  if(online){systems=C.chemSystems(elements,o.subsystems);let entries=[];for(const [k,sy] of systems.entries()){st(`[${text}] COD query ${k+1}/${systems.length}: ${sy.join('-')} …`);let key=sy.join('-');if(!cod.entries.has(key)){try{cod.entries.set(key,await C.codSearch(sy))}catch(e){throw Error(netMsg(e))}}entries.push(...cod.entries.get(key))}
   cands=C.selectCandidates(entries,tg,o.ambient,o.max_cand).map(c=>({...c,src:'COD'}));if(!cands.length)st(`[${text}] COD has no matching structures.`);
   await pool(cands,6,async(c,k)=>{try{let m=cod.refs.get(c.code);if(!m||m.dmin>dmin*1.0001){m={...C.patternBuiltin(C.parseCif(await C.codCif(c.code)),dmin),dmin};cod.refs.set(c.code,m)}refs[c.code]=m}catch(e){errors++}if((k+1)%5===0)st(`[${text}] reference patterns ${Object.keys(refs).length}/${cands.length} (${entries.length} COD entries, ${cands.length} distinct structures)`)});
   if(cands.length&&!Object.keys(refs).length)throw Error(`COD returned ${cands.length} structures but none of their CIF files could be downloaded (${errors} errors). Check the connection, or download the CIFs from crystallography.net and use “Add CIF files”.`);
   source='COD (www.crystallography.net)'}
  else{cands=localCands(s,tg);for(const c of cands){try{refs[c.code]={...C.patternBuiltin(c.cif,dmin),dmin}}catch(e){errors++}}source='local CIF files'}
  for(const b of list){let r=C.scoreSample(obs.get(b),cands,refs,{...o,wl:wlOf(b)});Object.assign(r,{query:text||'(loaded CIFs)',system:online?elements.join('-')+(systems.length>1?' + sub-systems':''):`${cands.length} CIF file(s)`,method:'built-in kinematic',errors,source});b.xrdPhase=r;r.phases.forEach(p=>colorOf(s,p.code));n_ok++}}
 return s._phaseMsg=`Phase search finished for ${n_ok} sample(s).`}
function netMsg(e){return /Failed to fetch|NetworkError|Load failed|CORS/i.test(e.message)?'The COD server could not be reached from the browser (offline, blocked network or cross-origin policy). Download CIF files from www.crystallography.net and use “Add CIF files”, then “Match loaded CIFs”.':e.message}
function report(s){let done=s.samples.filter(a=>a.xrdPhase);if(!done.length){s._phaseMsg='No phase-search results to report yet.';return}let out=['XRD phase identification report',`Created ${new Date().toISOString().slice(0,16).replace('T',' ')}`,'Reference data: Crystallography Open Database (COD), https://www.crystallography.net and/or user CIF files','Database citation: Grazulis, S. et al. (2009). Crystallography Open Database - an open-access collection of crystal structures. J. Appl. Cryst. 42, 726-729. doi:10.1107/S0021889809016690','Scores are automatic suggestions; verify the phases before using them.',''],refs={};
 for(const a of done){let r=a.xrdPhase;out.push('='.repeat(78),`Sample: ${a.name}`,`Query: '${r.query}'  ->  ${r.system}`,`Searched ${r.time}; pattern calculation: ${r.method}; wavelength ${r.wl.toFixed(4)} Å; tolerance ${r.tol.toFixed(3)}°; max shift ${r.max_shift.toFixed(3)}°; min score ${r.min_score.toFixed(2)}`,`Observed peaks: ${r.n_obs} in ${r.obs.lo.toFixed(2)}-${r.obs.hi.toFixed(2)}° 2θ; reference phases scored: ${r.n_scored}`,'');if(!r.phases.length)out.push('No phase above the score threshold.');
  r.phases.forEach((p,k)=>{let e=p.entry||{};out.push(`${k+1}. ${p.name}   space group ${p.sg}   cell (${['a','b','c','alpha','beta','gamma'].map(q=>e[q]).join(', ')})`,`   score ${p.fom.toFixed(3)}  (ref. intensity matched ${p.R.toFixed(2)}, observed intensity explained ${p.E.toFixed(2)}, ${p.n_hit}/${p.n_ref} ref. peaks, shift ${(p.shift>=0?'+':'')+p.shift.toFixed(3)}°, ${p.n_similar} similar entries)`,`   Reference: ${p.citation}`,`   ${p.url}`);refs[p.code]=p.citation});
  let as={};r.phases.forEach((p,k)=>p.pairs.forEach(([ot,h,rt])=>{let key=ot.toFixed(4);(as[key]??=[]).push(`${k+1}:${h}@${rt.toFixed(2)}`)}));out.push('','   2θ obs   I obs   assignment (phase:hkl@2θ ref)');r.obs.t.forEach((t,i)=>out.push(`   ${t.toFixed(3).padStart(7)}  ${r.obs.I[i].toFixed(1).padStart(6)}   ${(as[t.toFixed(4)]||[]).join(', ')||'unassigned'}`));if(r.others.length)out.push('','   Other candidates: '+r.others.map(([n,f])=>`${n} (${f.toFixed(2)})`).join('; '));out.push('')}
 out.push('='.repeat(78),'References','[COD] Grazulis, S. et al. (2009). J. Appl. Cryst. 42, 726-729.',...Object.entries(refs).map(([c,t])=>`[${c}] ${t}`));download(new Blob([out.join('\n')+'\n'],{type:'text/plain'}),'xrd_phase_report.txt')}
// drawing helpers (desktop _draw_phases)
function extendY(lines,s,y0,y1){let o=cfg(s);if(o.hkl&&lines.some(l=>visible(l.sample).length))y1+=(y1-y0)*.12;if(!o.sticks)return [y0,y1];for(const l of lines){let n=visible(l.sample).length;if(!n||!l.p.length)continue;let ys=l.p.map(v=>v[1]),mn=Math.min(...ys),row=STICK/100*Math.max(Math.max(...ys)-mn,1e-12);y0=Math.min(y0,mn-n*row*1.25)}return [y0,y1]}
function overlay(g,lines,s,X,Y,box){let o=cfg(s),legend=[];g.save();g.beginPath();g.rect(box.L,box.T,box.R-box.L,box.B-box.T);g.clip();let seen=new Set();
 for(const l of lines){let vis=visible(l.sample);if(!vis.length||!l.p.length)continue;let xs=l.p.map(v=>v[0]),ys=l.p.map(v=>v[1]),lo=Math.min(...xs),hi=Math.max(...xs),mn=Math.min(...ys),row=STICK/100*Math.max(Math.max(...ys)-mn,1e-12),wl=wlOf(l.sample);
  vis.forEach((ph,j)=>{let col=colorOf(s,ph.code);if(o.sticks){let [tt,I]=C.refAt(ph.ref,wl,lo,hi),y0=mn-(j+1)*row*1.25;g.strokeStyle=col;g.lineWidth=1;g.beginPath();tt.forEach((t,k)=>{let x=X(t+ph.shift);g.moveTo(x,Y(y0));g.lineTo(x,Y(y0+row*Math.min(1,Math.max(.1,I[k]/100))))});g.stroke()}
   if(!legend.some(v=>v[0]===ph.code))legend.push([ph.code,col,`${ph.name} [${ph.src} ${ph.code}]`+(Math.abs(ph.shift)>=.005?` (Δ${(ph.shift>=0?'+':'')+ph.shift.toFixed(2)}°)`:'')])});
  if(o.mark||o.hkl)for(const ph of vis){let col=colorOf(s,ph.code);for(const [ot,h] of ph.pairs){let key=ot.toFixed(4);if(ot<lo||ot>hi||seen.has(key))continue;seen.add(key);let k=xs.findIndex(v=>v>=ot),yv=k<=0?ys[0]:ys[k-1]+(ys[k]-ys[k-1])*(ot-xs[k-1])/((xs[k]-xs[k-1])||1),px=X(ot),py=Y(yv);g.strokeStyle=g.fillStyle=col;if(o.mark){g.lineWidth=1.2;g.beginPath();g.arc(px,py,5,0,7);g.stroke()}if(o.hkl){g.save();g.translate(px,py-(s.peakLabels?34:8));g.rotate(-Math.PI/2);g.font='11px system-ui';g.textAlign='left';g.fillText(h,0,4);g.restore()}}}}
 g.restore();g.font='12px system-ui';g.textAlign='right';legend.forEach(([,col,t],k)=>{g.fillStyle=col;g.fillText(t.slice(0,60),box.R-8,box.T+16+k*16)})}
// ---------------------------------------------------------------- FTIR page
function ftirSidebar(card,s,draw){let prof=s.ftirProfile??=[],sug=F.suggest(s.samples.map(a=>a.name));s.assignPeaks??=true;s.refBands??=false;
 card.innerHTML=`<h3>Band assignments</h3><p class="note">Select elements and functional groups actually present. Filename suggestions are not applied automatically. These are approximate reference ranges, not proof of composition.</p>
 <div class="chem-grid" style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px">${F.OPTIONS.map(n=>`<label><input type="checkbox" data-chem="${n}" ${prof.includes(n)?'checked':''}> ${n}</label>`).join('')}</div>
 <p class="note">Filename suggestions: ${sug.join(', ')||'none'} ${sug.length?'<button id="chemSug">Use suggestions</button>':''}</p>
 <label><input type="checkbox" id="chemAssign" ${s.assignPeaks?'checked':''}> Assign peaks (label = best match)</label><label><input type="checkbox" id="chemBands" ${s.refBands?'checked':''}> Reference bands</label>
 <p class="note">Active chemistry: ${prof.length?prof.slice().sort().join(', '):'none (general bands only)'}. Click in the plot to read a position and list candidate assignments.</p><pre id="chemInfo" class="note" style="white-space:pre-wrap">${esc(s._ftirInfo||'')}</pre><button id="chemCSV">Peak table with assignments (CSV)</button>`;
 card.querySelectorAll('[data-chem]').forEach(e=>e.onchange=()=>{let n=e.dataset.chem;s.ftirProfile=e.checked?[...new Set([...s.ftirProfile,n])]:s.ftirProfile.filter(v=>v!==n);ftirSidebar(card,s,draw);draw()});
 card.querySelector('#chemSug')?.addEventListener('click',()=>{s.ftirProfile=[...new Set([...s.ftirProfile,...sug])];ftirSidebar(card,s,draw);draw()});
 card.querySelector('#chemAssign').onchange=e=>{s.assignPeaks=e.target.checked;draw()};card.querySelector('#chemBands').onchange=e=>{s.refBands=e.target.checked;draw()};
 card.querySelector('#chemCSV').onclick=()=>{draw();csv([['sample','wavenumber_cm-1','signal_as_displayed','prominence','polarity','candidate_assignments'],...(s._peakRows||[]).map(r=>[r.sample,r.x.toFixed(2),r.y.toPrecision(6),r.prom.toPrecision(6),r.sign>0?'band':'dip',F.match(r.x,0,3,s.ftirProfile).map(a=>a.short).join('; ')])],'ftir_peaks_assignments.csv')}}
function ftirInfo(s,x,peaks){let k=-1,d=Infinity;(peaks||[]).forEach((p,i)=>{let e=Math.abs(p-x);if(e<d){d=e;k=i}});if(k>=0&&d<12)x=peaks[k];let hits=F.match(x,8,3,s.ftirProfile||[]),t=[`x = ${x.toFixed(1)} cm⁻¹`];if(!hits.length)t.push('No matching reference region for selected chemistry');hits.forEach(a=>t.push('• '+a.name));s._ftirInfo=t.join('\n');s._ftirSel=x;return s._ftirInfo}
function ftirBands(g,s,X,box,x0,x1){if(!s.refBands)return;g.save();g.beginPath();g.rect(box.L,box.T,box.R-box.L,box.B-box.T);g.clip();for(const a of F.active(s.ftirProfile)){if(a.hi<x0||a.lo>x1)continue;let u=X(Math.max(a.lo,x0)),v=X(Math.min(a.hi,x1));g.globalAlpha=.08;g.fillStyle=a.color;g.fillRect(Math.min(u,v),box.T,Math.abs(v-u),box.B-box.T);g.globalAlpha=.9;g.save();g.translate((u+v)/2,box.T+4);g.rotate(Math.PI/2);g.font='10px system-ui';g.textAlign='left';g.fillText(a.short,0,3);g.restore();g.globalAlpha=1}if(Number.isFinite(s._ftirSel)&&s._ftirSel>=x0&&s._ftirSel<=x1){g.strokeStyle='#d62728';g.setLineDash([4,3]);g.beginPath();g.moveTo(X(s._ftirSel),box.T);g.lineTo(X(s._ftirSel),box.B);g.stroke();g.setLineDash([])}g.restore()}
const label=(s,x)=>{if(!s.assignPeaks)return '';let m=F.match(x,0,1,s.ftirProfile||[]);return m.length?' '+m[0].short:''};
return {sidebar,extendY,overlay,report,ftirSidebar,ftirInfo,ftirBands,label,cfg,SCOPES};
})();

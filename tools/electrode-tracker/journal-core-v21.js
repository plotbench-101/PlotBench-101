'use strict';
(function(root){
const E=root.ETCore,oldValidate=E.validate,oldFresh=E.fresh;
const day=()=>{let d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
function validDate(v){if(v==='')return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;let d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v}
function migrate(s){oldValidate(s);if(s.journalSchema>2)throw Error('Inventory uses a newer journal schema');s.customFields??=[];s.experiments??=[];s.journal??=[];for(const a of s.samples){a.preparedDate??='';a.registeredDate??=(typeof a.created==='string'&&validDate(a.created.slice(0,10))?a.created.slice(0,10):'');a.custom??={};if(!a.experimentsMigrated){for(const technique of a.techniques)if(!s.experiments.some(e=>e.sampleId===a.id&&e.technique===technique))s.experiments.push({id:E.uid(),sampleId:a.id,technique,date:'',project:a.project||'',notes:'',custom:{},legacy:true});a.experimentsMigrated=true;}}
s.journalSchema=2;for(const a of s.samples)if(!validDate(a.preparedDate)||!validDate(a.registeredDate))throw Error('Invalid sample date');const ids=new Set();for(const e of [...s.experiments,...s.journal]){if(!e.id||ids.has(e.id)||!validDate(e.date||''))throw Error('Invalid activity record');ids.add(e.id);e.custom??={};}return s}
E.validate=migrate;E.fresh=()=>migrate(oldFresh());
function events(s){return [...s.samples.flatMap(a=>[{id:a.id+'-p',sampleId:a.id,date:a.preparedDate,type:'Preparation',project:a.project,notes:a.fabrication},{id:a.id+'-r',sampleId:a.id,date:a.registeredDate,type:'Registration',project:a.project,notes:''}]),...s.experiments.map(e=>({...e,type:e.technique})),...s.journal.map(e=>({...e,type:e.type||'Journal note'}))]}
function matchesDate(e,from,to){return (!from&&!to)||!!e.date&&(!from||e.date>=from)&&(!to||e.date<=to)}
function activeFields(s,scope,project){return s.customFields.filter(f=>!f.archived&&(f.scope===scope||f.scope==='both')&&(!f.project||f.project.trim().toLowerCase()===String(project||'').trim().toLowerCase()))}
function syncTech(s){for(const a of s.samples)a.techniques=[...new Set(s.experiments.filter(e=>e.sampleId===a.id).map(e=>e.technique))]}
root.ETJournal={day,validDate,migrate,events,matchesDate,activeFields,syncTech};
})(globalThis);

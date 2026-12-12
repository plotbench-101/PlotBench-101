/* EChem optional condition-based styling. No measurement values are modified. */
(function(root){
'use strict';
const defaults=()=>({mode:'individual',preview:true,linked:true,compact:false,rules:[{label:'Dark',keywords:'dark',dash:'solid'},{label:'Light',keywords:'light, illuminated',dash:'longdash'},{label:'Chopped light',keywords:'chopped, chopped_light, chopped light',dash:'dash'}],colors:{}});
const normalize=x=>String(x??'').trim().toLowerCase().replace(/[\s_-]+/g,'_');
function detect(name,rules){
 let stem=String(name??'').replace(/\s+\/\s+[^/]*$/,'').replace(/\.(xlsx?|csv|txt|tsv|dat)$/i,'').trim(),norm=normalize(stem);
 let hits=[];for(const [i,r] of rules.entries())for(const k of String(r.keywords??'').split(',').map(normalize).filter(Boolean)){if(norm.endsWith('_'+k))hits.push({i,k});}
 hits.sort((a,b)=>b.k.length-a.k.length);if(!hits.length)return null;
 let best=hits[0];if(hits.some(x=>x.k===best.k&&x.i!==best.i))return null;
 let base=norm.slice(0,-best.k.length-1);if(!base)return null;
 return {key:base,label:stem.replace(new RegExp('[\\s_-]+'+best.k.split('_').map(x=>x.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')).join('[\\s_-]+')+'$','i'),''),condition:rules[best.i].label};
}
function assignment(d,settings){if(settings.mode==='individual')return null;let a=d.groupAssignment;if(a?.excluded)return null;if(a&&a.key)return a;return settings.mode==='automatic'?d.detectedGroup||null:null;}
function groupKey(d,a){return d.type+'|'+a.key;}
function nextColor(key,settings,palette){if(!Object.prototype.hasOwnProperty.call(settings.colors,key)){let used=new Set(Object.values(settings.colors)),c=palette.find(x=>!used.has(x));if(!c){let i=Object.keys(settings.colors).length,h=(i*137.508)%360,s=.62,l=.46;let f=n=>{let k=(n+h/30)%12;return Math.round(255*(l-s*Math.min(l,1-l)*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')};c='#'+f(0)+f(8)+f(4);}settings.colors[key]=c;}return settings.colors[key];}
function effective(d,base,settings,palette){let a=assignment(d,settings);if(!a)return {...base};let r=settings.rules.find(x=>x.label===a.condition);return {...base,color:settings.linked?nextColor(groupKey(d,a),settings,palette):base.color,dash:d.groupDashOverride||r?.dash||base.dash};}
root.EChemGrouping={defaults,detect,assignment,groupKey,nextColor,effective};
})(globalThis);

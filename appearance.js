/* Global appearance preferences; no scientific data is stored here. */
(function(){
'use strict';
const key='plotbench.appearance.v2', defaults={brightness:100,accent:'#3B6FD4'};
const root=document.documentElement;
const valid=(v)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
function normalize(v){return {brightness:Number.isFinite(Number(v?.brightness))&&v?.brightness!=null?Math.min(100,Math.max(15,Math.round(Number(v.brightness)))):defaults.brightness,accent:valid(v?.accent)?v.accent.toUpperCase():defaults.accent};}
let state={...defaults};try{state=normalize(JSON.parse(localStorage.getItem(key))||defaults);}catch{}
const rgb=n=>`rgb(${n},${n},${n})`;
function luminance(hex){return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);}
function apply(save=false){
 const b=Math.round(35+2*state.brightness), p=Math.min(250,b+17), c=Math.min(252,b+26), dark=b<118;
 const vars={'bg':rgb(b),'panel':rgb(p),'control':rgb(c),'rail':rgb(Math.max(28,b-12)),'border':rgb(dark?Math.min(200,b+46):Math.max(40,b-37)),'ink':dark?'#F5F5F5':'#20242A','muted':dark?'#E0E0E0':'#373C43','accent':state.accent,'accent-ink':luminance(state.accent)>.179?'#000000':'#FFFFFF','header':'#292D34'};
 for(const [k,v] of Object.entries(vars))root.style.setProperty('--pb-'+k,v);
 root.style.colorScheme=dark?'dark':'light';
 if(save)try{localStorage.setItem(key,JSON.stringify(state));}catch{}
}
apply();
const dialog=document.getElementById('appearanceDialog'), slider=document.getElementById('appearanceBrightness'), value=document.getElementById('appearanceValue'), picker=document.getElementById('appearanceAccent'), hex=document.getElementById('appearanceHex');
function refresh(){slider.value=state.brightness;value.textContent=state.brightness+'%';picker.value=state.accent;hex.value=state.accent;dialog.querySelectorAll('[data-accent]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.accent.toUpperCase()===state.accent)));}
function update(v){state=normalize({...state,...v});apply(true);refresh();}
slider.addEventListener('input',()=>update({brightness:Number(slider.value)}));picker.addEventListener('input',()=>update({accent:picker.value}));hex.addEventListener('change',()=>{if(valid(hex.value))update({accent:hex.value});else refresh();});
dialog.querySelectorAll('[data-accent]').forEach(b=>b.addEventListener('click',()=>update({accent:b.dataset.accent})));
document.getElementById('appearanceReset').addEventListener('click',()=>update(defaults));document.getElementById('theme').addEventListener('click',()=>{refresh();dialog.showModal();});document.getElementById('appearanceClose').addEventListener('click',()=>dialog.close());refresh();
})();

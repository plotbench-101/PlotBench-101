/* PlotBench shared UI sizing: update the readout immediately, commit layout on release. */
(function(){
 'use strict';
 const input=document.getElementById('uiScale'),out=document.getElementById('uiScaleValue'),reset=document.getElementById('uiScaleReset');
 if(!input||!out)return;
 const key='plotbench.drs.uiScale.v2',fallback=100;
 const clamp=v=>Math.max(85,Math.min(140,Math.round(Number.isFinite(+v)?+v:fallback)));
 function read(){try{const v=localStorage.getItem(key);return v===null?fallback:clamp(v)}catch{return fallback}}
 let applied=null;
 function preview(value){const n=clamp(value);input.setAttribute('aria-valuetext',n+' percent');out.value=n+'%';out.textContent=n+'%';return n}
 function apply(value,save){const n=preview(value);input.value=String(n);if(applied!==n){applied=n;document.documentElement.style.fontSize=(15*n/100)+'px';document.documentElement.style.setProperty('--pb-ui-scale',String(n/100))}if(save)try{localStorage.setItem(key,String(n))}catch{}}
 input.addEventListener('input',()=>preview(input.value));
 input.addEventListener('change',()=>apply(input.value,true));
 input.addEventListener('pointercancel',()=>{input.value=String(applied);preview(applied)});
 input.addEventListener('blur',()=>{if(+input.value!==applied)apply(input.value,true)});
 if(reset)reset.addEventListener('click',()=>apply(fallback,true));
 apply(read(),false);
})();

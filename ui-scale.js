/* Shared PlotBench interface sizing. Graph fonts and scientific data are independent. */
(function(){
 'use strict';
 const input=document.getElementById('uiScale'),out=document.getElementById('uiScaleValue'),reset=document.getElementById('uiScaleReset');
 if(!input||!out)return;
 const key='plotbench.uiScale',fallback=110;
 function read(){try{const v=localStorage.getItem(key);return v===null?fallback:Number(v)}catch{return fallback}}
 function apply(value,save){const n=Math.max(85,Math.min(140,Math.round((Number.isFinite(+value)?+value:fallback)/5)*5));document.documentElement.style.fontSize=(15*n/100)+'px';document.documentElement.style.setProperty('--pb-ui-scale',String(n/100));input.value=String(n);input.setAttribute('aria-valuetext',n+' percent');out.value=n+'%';out.textContent=n+'%';if(save)try{localStorage.setItem(key,String(n))}catch{}}
 input.addEventListener('input',()=>apply(input.value,true));
 if(reset)reset.addEventListener('click',()=>apply(fallback,true));
 apply(read(),false);
})();

/* Migrate only XPS workspace sizing; preserve all other preferences. */
(()=>{const prefix='plotbench.resize.xps.';function clear(){try{for(const key of Object.keys(localStorage))if(key.startsWith(prefix))localStorage.removeItem(key)}catch{}}
try{if(localStorage.getItem('plotbench.xps.layoutRevision')!=='21'){clear();localStorage.setItem('plotbench.xps.layoutRevision','21')}}catch{}
document.getElementById('xpsResetLayout').onclick=()=>{clear();for(const h of document.querySelectorAll('.workspace .pbResize'))h.dispatchEvent(new MouseEvent('dblclick',{bubbles:false}));document.querySelector('.workspace').style.removeProperty('--pb-sidebar');document.querySelector('.workspace').style.removeProperty('--pb-results');};
})();

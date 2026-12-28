/* PlotBench shared light-dismiss policy. Outside click always cancels, never confirms. */
(()=>{
 const starts=new WeakMap();
 function outside(d,e){const r=d.getBoundingClientRect();return e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)}
 document.addEventListener('pointerdown',e=>{const d=e.target;if(d instanceof HTMLDialogElement&&d.open){starts.set(d,e.button===0&&outside(d,e)?e.pointerId:null)}},true);
 document.addEventListener('pointercancel',e=>{if(e.target instanceof HTMLDialogElement)starts.delete(e.target)},true);
 document.addEventListener('click',e=>{const d=e.target;if(!(d instanceof HTMLDialogElement)||!d.open)return;const started=starts.get(d);starts.delete(d);if(started==null||!outside(d,e))return;e.preventDefault();e.stopImmediatePropagation();
 // Dispatch cancel so duplicate import promises and any future explicit cancellation
 // handlers follow the same path as Escape. Native dialogs without handlers close.
 if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();
 },true);
 document.addEventListener('close',e=>{if(e.target instanceof HTMLDialogElement)starts.delete(e.target)},true);
 // Inline legend help is not modal; dismiss it without changing settings.
 function dismissHelp(e){const h=document.getElementById('legendHelpText'),b=document.getElementById('legendHelp');if(!h||h.hidden||!b)return;if(e.type==='keydown'?e.key==='Escape':!h.contains(e.target)&&!b.contains(e.target)){h.hidden=true;b.setAttribute('aria-expanded','false')}}
 document.addEventListener('pointerdown',dismissHelp,true);document.addEventListener('keydown',dismissHelp,true);
})();
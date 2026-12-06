/* Shared native drag ordering, with keyboard alternatives. */
function pbOrderRow(row,key,move,enabled=true){
 if(!enabled)return;const grip=document.createElement('button');grip.type='button';grip.className='pbOrderGrip';grip.textContent='⠿';grip.title='Drag to reorder; Alt+Up/Down also works';grip.setAttribute('aria-label','Reorder sample');grip.draggable=true;row.prepend(grip);
 grip.addEventListener('dragstart',e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(key));row.classList.add('pbOrderDragging');});
 grip.addEventListener('dragend',()=>{document.querySelectorAll('.pbOrderTarget,.pbOrderDragging').forEach(n=>n.classList.remove('pbOrderTarget','pbOrderDragging'))});
 row.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='move';row.classList.add('pbOrderTarget');const p=row.parentElement,r=p.getBoundingClientRect();if(e.clientY<r.top+28)p.scrollTop-=12;if(e.clientY>r.bottom-28)p.scrollTop+=12});
 row.addEventListener('dragleave',e=>{if(!row.contains(e.relatedTarget))row.classList.remove('pbOrderTarget')});
 row.addEventListener('drop',e=>{e.preventDefault();row.classList.remove('pbOrderTarget');const r=row.getBoundingClientRect();move(e.dataTransfer.getData('text/plain'),String(key),e.clientY>r.top+r.height/2)});
 grip.addEventListener('keydown',e=>{if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const n=e.key==='ArrowUp'?row.previousElementSibling:row.nextElementSibling;if(n?.dataset.orderKey)move(String(key),n.dataset.orderKey,e.key==='ArrowDown')});
 row.dataset.orderKey=String(key);
}

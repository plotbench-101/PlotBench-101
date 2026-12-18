/* PlotBench: copy the current graph locally, without changing its view. */
(()=>{
'use strict';
const q=id=>document.getElementById(id);
const selectors='canvas#plot,canvas#canvas,canvas#taucPlot,canvas#dtgPlot,canvas#anchorCanvas,canvas#preview,.js-plotly-plot';
let popup=null,down=null,dragged=false;
const visible=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&!!e.getBoundingClientRect().width;
function close(){popup?.remove();popup=null;}
function notice(message){
 const n=document.createElement('div');n.setAttribute('role','status');n.textContent=message;
 Object.assign(n.style,{position:'fixed',bottom:'20px',left:'50%',transform:'translateX(-50%)',zIndex:'2147483647',background:'#263446',color:'white',padding:'10px 18px',borderRadius:'8px',boxShadow:'0 2px 12px #0003',font:'14px system-ui',pointerEvents:'none'});
 (document.querySelector('dialog[open]:modal')||document.body).append(n);setTimeout(()=>n.remove(),3500);
}
function intersect(a,b){return {left:Math.max(a.left,b.left),top:Math.max(a.top,b.top),right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)};}
function region(c){let r=c.getBoundingClientRect(),v={left:r.left,top:r.top,right:r.right,bottom:r.bottom};for(let p=c.parentElement;p&&p!==document.body;p=p.parentElement){let s=getComputedStyle(p),b=p.getBoundingClientRect();if(/auto|scroll|hidden|clip/.test(s.overflowX)){v.left=Math.max(v.left,b.left+p.clientLeft);v.right=Math.min(v.right,b.left+p.clientLeft+p.clientWidth);}if(/auto|scroll|hidden|clip/.test(s.overflowY)){v.top=Math.max(v.top,b.top+p.clientTop);v.bottom=Math.min(v.bottom,b.top+p.clientTop+p.clientHeight);}}return {r,v};}
function legendRows(target){
 if(!['plot','canvas'].includes(target.id))return [];
 const l=q('plotLegend');if(!visible(l))return [];
 return [...l.children].filter(visible).map(row=>{
 const name=row.querySelector('.legendNameButton,button:not([title="Remove dataset"])')||row;
 const sw=row.querySelector('input[type=color],.colorSwatch,.swatch')||row.firstElementChild;
 const st=getComputedStyle(name),cs=sw&&getComputedStyle(sw);
 let color=sw?.value||cs?.backgroundColor;
 if(!color||color==='rgba(0, 0, 0, 0)'||color==='transparent')color=cs?.borderColor||'#777';
 return {name:(name.textContent||'').trim(),color,font:st.fontSize+' '+st.fontFamily,size:parseFloat(st.fontSize)||12,ink:st.color};
 }).filter(x=>x.name);
}
function canvasBlob(target){
 return new Promise((resolve,reject)=>{
 try{
 const {r,v}=region(target),w=v.right-v.left,h=v.bottom-v.top;
 if(w<=0||h<=0||!target.width||!target.height)throw Error('No visible graph to copy');
 const ratio=Math.min(3,Math.max(1,target.width/r.width,target.height/r.height));
 const fixed=target.id==='plot'?q('fixedAxis'):null;
 const axis=visible(fixed)&&fixed instanceof HTMLCanvasElement?fixed:null;
 const ar=axis?region(axis):null,ah=ar?Math.max(0,ar.v.bottom-ar.v.top):0;
 const rows=legendRows(target),out=document.createElement('canvas'),g=out.getContext('2d');
 let lw=0,lh=0;for(const row of rows){g.font=row.font;lw=Math.max(lw,g.measureText(row.name).width+44);lh+=Math.max(18,row.size+8);}
 lw=Math.min(650,lw);const width=w+lw,height=Math.max(h+ah,lh+16);
 const scale=Math.min(ratio,8192/Math.max(width,height),Math.sqrt(24000000/(width*height)));
 out.width=Math.max(1,Math.ceil(width*scale));out.height=Math.max(1,Math.ceil(height*scale));g.scale(scale,scale);
 g.fillStyle='#fff';g.fillRect(0,0,width,height);
 function draw(c,a,destY){const rr=a.r,vv=a.v,ww=vv.right-vv.left,hh=vv.bottom-vv.top;if(ww>0&&hh>0)g.drawImage(c,(vv.left-rr.left)*c.width/rr.width,(vv.top-rr.top)*c.height/rr.height,ww*c.width/rr.width,hh*c.height/rr.height,0,destY,ww,hh);}
 draw(target,{r,v},0);if(ar&&ah)draw(axis,ar,h);
 if(rows.length){let y=10;g.textBaseline='middle';for(const row of rows){const rh=Math.max(18,row.size+8);g.fillStyle=row.color;g.fillRect(w+10,y+rh/2-2,16,3);g.font=row.font;g.fillStyle='#222';g.fillText(row.name,w+32,y+rh/2,Math.max(1,lw-36));y+=rh;}}
 out.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png');
 }catch(e){reject(e);}
 });
}
async function plotlyBlob(target){
 const r=target.getBoundingClientRect();
 const url=await window.Plotly.toImage(target,{format:'png',width:Math.round(r.width),height:Math.round(r.height),scale:2});
 return (await fetch(url)).blob();
}
async function copy(target){
 try{
 if(!navigator.clipboard?.write||!window.ClipboardItem)throw Error('Image clipboard is unavailable in this browser');
 const blob=target instanceof HTMLCanvasElement?canvasBlob(target):plotlyBlob(target);
 await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
 notice('Image copied to clipboard');
 }catch(e){notice('Could not copy image: '+(e.message||'clipboard permission denied')+'. Use the PNG export instead.');}
}
function add(menu,target,onClose){
 if(!menu||!target)return;
 menu.querySelector('[data-pb-copy-image]')?.remove();
 const b=document.createElement('button');b.type='button';b.dataset.pbCopyImage='1';b.textContent='Copy as image';b.setAttribute('role','menuitem');
 b.addEventListener('click',()=>{onClose?.();copy(target);});menu.append(b);
}
function position(menu,e){menu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-menu.offsetWidth-5))+'px';menu.style.top=Math.max(4,Math.min(e.clientY,innerHeight-menu.offsetHeight-5))+'px';}
function open(e,target,items=[]){
 e.preventDefault();close();const m=document.createElement('div');popup=m;m.setAttribute('role','menu');
 Object.assign(m.style,{position:'fixed',zIndex:'2147483646',background:'var(--pb-panel,#fff)',color:'var(--pb-text,#222)',border:'1px solid #9ca3af',borderRadius:'7px',padding:'5px',minWidth:'150px',boxShadow:'0 4px 16px #0003',display:'grid',gap:'3px'});
 for(const [label,fn] of items){const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('role','menuitem');b.onclick=()=>{close();fn();};m.append(b);}
 add(m,target,close);(target.closest('dialog[open]')||document.body).append(m);position(m,e);m.querySelector('button')?.focus({preventScroll:true});
}
window.PBGraphCopy={open,copy};
document.addEventListener('pointerdown',e=>{if(!popup?.contains(e.target))close();if(e.button===2){down=[e.clientX,e.clientY];dragged=false;}},true);
document.addEventListener('pointermove',e=>{if(down&&(e.buttons&2)&&Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)dragged=true;},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
window.addEventListener('resize',close);
document.addEventListener('contextmenu',e=>{
 const target=e.target.closest?.(selectors)||(e.target.closest?.('#fixedAxis')?q('plot'):null);
 if(!target||!visible(target))return;
 e.preventDefault();
 if(dragged){down=null;dragged=false;return;}
 down=null;
 // Let the module's synchronous context-menu handler run first.
 setTimeout(()=>{
 if(popup?.isConnected)return;
 const existing=['axisContextMenu','axisMenu','plAxisMenu'].map(q).find(m=>visible(m)&&!m.hidden);
 if(existing){add(existing,target,()=>{if(existing.id==='axisContextMenu')existing.remove();else existing.hidden=true;});position(existing,e);}
 else open(e,target);
 },0);
},true);
})();

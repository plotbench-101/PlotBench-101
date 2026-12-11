/* Per-technique axis formatting; displayed time units never alter raw timestamps. */
(()=>{
'use strict';
const by=id=>document.getElementById(id),plot=by('plot'),dlg=by('axisSettingsDialog');
let settings={},axisKey='xaxis',currentMode='',originalTitle='',busy=false;
const timeModes=['CA','OCP','Gas / FE'];
const timeAxis=k=>k.startsWith('x')&&timeModes.includes(mode);
const get=(k)=>settings[mode]?.[k]||{};
function put(k,v){(settings[mode]||={})[k]=v;}
function decorate(layout){for(let k of Object.keys(layout).filter(k=>/^[xy]axis\d*$/.test(k))){let a=layout[k],s=get(k),base=typeof a.title==='string'?a.title:a.title?.text||'';a.title={text:s.hideTitle?'':s.title??base,font:{size:s.titleFont||16}};a.tickfont={size:s.tickFont||13};a.showticklabels=!s.hideTicks;if(s.step>0){a.tickmode='linear';a.dtick=s.step;}if(Number.isInteger(s.decimals)&&s.decimals>=0)a.tickformat='.'+s.decimals+'f';}}
function axisHit(e){let target=e.target.closest?.('[class]');if(!target)return null;for(let el=target;el&&el!==plot;el=el.parentElement){let c=el.getAttribute('class')||'',m=c.match(/(?:^|\s)([xy])(\d*)(?:tick|title)(?:\s|$)/);if(m)return {key:m[1]+'axis'+m[2],title:c.includes('title')};}return null;}
function show(k){let a=plot._fullLayout?.[k];if(!a)return;axisKey=k;currentMode=mode;let s=get(k);originalTitle=defaultTitle(k,a);by('axisDialogTitle').textContent=(k.startsWith('x')?'X':'Y')+'-axis settings'+(k.slice(5)?' · panel '+k.slice(5):'');by('axisTimeRow').hidden=!timeAxis(k);by('axisTimeUnit').value=by('timeUnit').value;by('axisCustomTitle').value=s.title??'';by('axisCustomTitle').placeholder=originalTitle;by('axisTickStep').value=s.step||'';by('axisTickStep').placeholder=Number.isFinite(a.dtick)?String(Number(a.dtick.toPrecision(6))):'Automatic';by('axisDecimals').value=s.decimals??'';by('axisTitleFont').value=s.titleFont||16;by('axisTickFont').value=s.tickFont||13;by('axisHideTitle').checked=!!s.hideTitle;by('axisHideTicks').checked=!!s.hideTicks;dlg.showModal();}
function defaultTitle(k,a){if(timeAxis(k))return 'Time ('+({1:'Seconds',60:'Minutes',3600:'Hours'}[by('timeUnit').value]||'Seconds')+')';return a.title?.text||'';}
function readNumber(id,min,max,integer=false){let v=by(id).value.trim();if(!v)return undefined;let n=Number(v);if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))throw Error('Invalid '+by(id).getAttribute('aria-label'));return n;}
async function apply(reset=false){if(busy||currentMode!==mode)return;busy=true;try{let old=Number(by('timeUnit').value),next=timeAxis(axisKey)?Number(by('axisTimeUnit').value):old,ratio=old/next;let s=reset?{}:{title:by('axisCustomTitle').value.trim()||undefined,step:readNumber('axisTickStep',Number.MIN_VALUE,1e100),decimals:readNumber('axisDecimals',0,10,true),titleFont:readNumber('axisTitleFont',8,40,true)||16,tickFont:readNumber('axisTickFont',8,40,true)||13,hideTitle:by('axisHideTitle').checked,hideTicks:by('axisHideTicks').checked};let zoom={};for(let [k,a] of Object.entries(plot._fullLayout||{}))if(/^[xy]axis\d*$/.test(k)&&Array.isArray(a.range)){zoom[k+'.range']=a.range.map(x=>k.startsWith('x')&&timeAxis(k)?x*ratio:x);zoom[k+'.autorange']=false;}
if(next!==old){for(let [k,v] of Object.entries(settings[mode]||{}))if(timeAxis(k)&&v.step>0)v.step*=ratio;if(s.step>0)s.step*=ratio;by('timeUnit').value=String(next);}
put(axisKey,s);dlg.close();await draw();if(Object.keys(zoom).length)await Plotly.relayout(plot,zoom);refreshVisibleDetail();}catch(e){by('axisError').textContent=e.message;}finally{busy=false;}}
plot.addEventListener('dblclick',e=>{let h=axisHit(e);if(!h)return;e.preventDefault();e.stopImmediatePropagation();by('axisError').textContent='';show(h.key);},true);
plot.addEventListener('contextmenu',e=>{let h=axisHit(e);if(!h)return;e.preventDefault();e.stopImmediatePropagation();let s={...get(h.key)};if(h.title)s.hideTitle=true;else s.hideTicks=true;put(h.key,s);Plotly.relayout(plot,h.title?{[h.key+'.title.text']:''}:{[h.key+'.showticklabels']:false});},true);
by('axisApply').onclick=()=>apply();by('axisReset').onclick=()=>apply(true);by('axisCancel').onclick=()=>dlg.close();
dlg.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName!=='BUTTON'){e.preventDefault();apply();}});
let down=false;function outside(e){let r=dlg.getBoundingClientRect();return e.target===dlg&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom);}dlg.addEventListener('pointerdown',e=>down=outside(e));dlg.addEventListener('click',e=>{if(down&&outside(e))dlg.close();down=false;});
by('axisSettingsButton').onclick=()=>{by('axisError').textContent='';show(by('axisWhich').value);};
window.EChemAxes={decorate,serialize:()=>settings,restore:v=>{settings=v&&typeof v==='object'&&!Array.isArray(v)?v:{};}};
})();
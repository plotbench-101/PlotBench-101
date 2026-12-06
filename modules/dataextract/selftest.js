const D=typeof require==='function'?require('./dataextract-core.js'):globalThis.PBDIG;
function assert(ok,msg){if(!ok)throw Error(msg);}
const t=Math.PI/180,rot=(x,y)=>({px:100+x*Math.cos(t)-y*Math.sin(t),py:50+x*Math.sin(t)+y*Math.cos(t)});
for(const log of [false,true]){const x=[{...rot(0,200),value:log?1:0},{...rot(400,200),value:log?100:10}],y=[{...rot(0,200),value:log?1:0},{...rot(0,0),value:log?1000:20}],c=D.calibration(x,y,log,log);const p=rot(200,100),v=c.pixelToData(p.px,p.py),q=c.dataToPixel(v.x,v.y);assert(Math.hypot(q.px-p.px,q.py-p.py)<.01,'affine roundtrip');assert(Math.abs(v.x-(log?10:5))<1e-8,'x midpoint');assert(Math.abs(v.y-(log?Math.sqrt(1000):10))<1e-8,'y midpoint');}
const s=[{name:'A',points:[{x:1,y:2},{x:3,y:4}]}];for(const [format,expected] of [['csv','X_A,Y_A\n1,2\n3,4\n'],['txt','X_A\tY_A\n1\t2\n3\t4\n'],['dat','# X_A Y_A\n1 2\n3 4\n']])assert(D.exportText(s,{format})===expected,format+' export');
assert(D.resample(s[0].points,3)[1].y===3,'resample');
console.log('PASS: rotated linear/log calibration, exact CSV/TXT/DAT exports and resampling');
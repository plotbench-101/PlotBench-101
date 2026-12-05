const assert=require('node:assert/strict'), S=require('./science.js');
const base={lo:0,hi:1000,signal:'Auto',scale:100,correction:0,factor:.9,wavelength:.15406,flow:50,vm:24465,timeScale:1};
function test(name,fn){fn();console.log('PASS '+name)}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('XRD PANalytical angle/intensity not time',()=>{let a=S.parse(0,'[Scan points]\nAngle,TimePerStep,Intensity,Other\n10,5,100,0\n11,5,200,0');assert.deepEqual(a.p,[[10,100],[11,200]])});
test('XRD Scherrer isolated peak',()=>{let a=S.parse(0,'20 0\n21 2\n22 8\n23 10\n24 8\n25 2\n26 0');assert.match(S.transform(0,a,{...base,mode:'Scherrer'}).info[0],/FWHM/)});
test('FTIR #DATA and transmittance',()=>{let a=S.parse(1,'Transmittance %\n#DATA\n1000 50\n1100 25');near(S.transform(1,a,{...base,mode:'Absorbance'}).p[0][1],Math.log10(2))});
test('DRS JASCO reflectance and KM',()=>{let a=S.parse(2,'YUNITS\tREFLECTANCE\nXYDATA\n400\t50\n500\t25\n600\t40');near(S.transform(2,a,{...base,mode:'Kubelka–Munk'}).p[0][1],.25)});
test('Tauc recovers Eg',()=>{let a={kind:'absorbance',p:[2.5,3,3.5,4].map(E=>[1239.841984/E,Math.sqrt(E-2)/E])};assert.match(S.transform(2,a,{...base,mode:'Direct Tauc',lo:2.4,hi:4.1}).info[0],/Eg 2.000/)});
test('CasaXPS component and signal columns',()=>{let a=S.parse(3,'X: Sample: N1s\nB.E.\tCPS\tEnvelope CPS\n400\t20\t21\n401\t30\t31');assert.deepEqual(a.p,[[400,20],[401,30]]);assert.equal(a.extra.curves[0].points[0][1],21)});
test('TGA baseline and initial mass',()=>{let a=S.parse(4,'Time,Weight,Baseline,Program Temperature,Sample Temperature\n'+Array.from({length:10},(_,i)=>`${i},${11-i/10},1,${20+i},${21+i}`).join('\n'));near(S.transform(4,a,{...base,mode:'Mass %'}).p[0][1],100);near(S.transform(4,a,{...base,mode:'Mass %'}).p[9][1],91)});
test('PL lifetime in seconds and single exponential',()=>{let a=S.parse(5,'Title\nTime [s]\tCounts\n'+Array.from({length:10},(_,i)=>`${i*1e-9}\t${100*Math.exp(-i/3)}`).join('\n'));assert.match(S.transform(5,a,{...base,mode:'Lifetime fit'}).info[0],/τ 3.000/)});
test('XRF map coordinates',()=>{let a=S.parse(6,'#meta\nMotor-x\tMotor-y\tFe\n0\t0\t10\n1\t1\t20');assert.deepEqual(a.extra.channels[0].points,[[0,0,10],[1,1,20]])});
test('BET known Vm and C',()=>{let p=[.05,.1,.15,.2,.25,.3].map(x=>[x,20*50*x/((1-x)*(1+49*x))]);let a={p};assert.match(S.transform(7,a,{...base,lo:.05,hi:.3,mode:'BET'}).info[0],/Vm 20.0000.*C 50.000/)});
test('Gas XStream ppm channel and rate',()=>{let a=S.parse(8,'# Date\tTime\tCh1: CO: ppm\n2026-01-01\t10:00:00\t10\n2026-01-01\t10:01:00\t20');assert.deepEqual(a.p,[[0,10],[1,20]]);near(S.transform(8,a,{...base,mode:'Rate'}).p[0][1],10*50*60/24465)});
// Desktop v101 synthetic trace cross-check, documented in README.
{const t=require('./thermal.js'),p=Array.from({length:1200},(_,i)=>{let x=25+i*.65;return [x,100-15/(1+Math.exp(-(x-150)/5))-30/(1+Math.exp(-(x-400)/9))]});let a=t.analyze(p,100);if(a.events.length!==2||Math.abs(a.events[0].loss-14.937686099235433)>.01||Math.abs(a.events[1].loss-29.45620842699209)>.01)throw Error('TGA desktop comparison mismatch');if(t.analyze(p,100,{minLoss:20}).events.length!==1)throw Error('TGA minimum loss filtering');console.log('PASS TGA automatic multistep detection vs desktop v101, min-loss filter');}

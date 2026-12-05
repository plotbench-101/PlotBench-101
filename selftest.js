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
test('Gas XStream ppm channel and rate',()=>{let a=S.parse(8,'# Date\tTime\tCh1: CO: ppm\n2026-01-01\t10:00:00\t10\n2026-01-01\t10:01:00\t20');assert.deepEqual(a.p,[[0,10],[1,20]]);near(S.transform(8,a,{...base,mode:'Rate',flowAt:'Analyser inlet'}).p[0][1],10*50*60/24465);let x=10e-6;near(S.transform(8,a,{...base,mode:'Rate'}).p[0][1],x/(1-x)*50/24465*60e6)});
// Desktop v101 synthetic trace cross-check, documented in README.
{const t=require('./thermal.js'),p=Array.from({length:1200},(_,i)=>{let x=25+i*.65;return [x,100-15/(1+Math.exp(-(x-150)/5))-30/(1+Math.exp(-(x-400)/9))]});let a=t.analyze(p,100);if(a.events.length!==2||Math.abs(a.events[0].loss-14.937686099235433)>.01||Math.abs(a.events[1].loss-29.45620842699209)>.01)throw Error('TGA desktop comparison mismatch');if(t.analyze(p,100,{minLoss:20}).events.length!==1)throw Error('TGA minimum loss filtering');console.log('PASS TGA automatic multistep detection vs desktop v101, min-loss filter');}

// ---- v1.4.1 regression tests (desktop v101 parity fixes) ----
const log=(stamp)=>'# Date\tTime\tCh1: H2: ppm\tCh2: O2: %\n'+stamp.map((d,i)=>`${d}\t${10+i}`+'\t0.5').join('\n');
test('Gas European dd.mm.yyyy timestamps',()=>{let a=S.parse(8,log(['25.11.2026\t23:59:00','26.11.2026\t00:01:00','26.11.2026\t00:02:00']));assert.deepEqual(a.p.map(v=>v[0]),[0,2,3])});
test('Gas day ≤ 12 not read as month',()=>{let a=S.parse(8,log(['05.12.2026\t10:00:00','05.12.2026\t10:01:00']));assert.deepEqual(a.p.map(v=>v[0]),[0,1])});
test('Gas US m/d/Y and header without #',()=>{let a=S.parse(8,'Date\tTime\tH2 ppm\n2/4/2025\t14:30:58\t1\n2/4/2025\t14:31:58\t2');assert.deepEqual(a.p,[[0,1],[1,2]])});
test('Gas all channels with % → ppm',()=>{let a=S.parse(8,log(['25.11.2026\t10:00:00','25.11.2026\t10:01:00']));assert.equal(a.extra.channels.length,2);near(a.extra.channels[1].points[0][1],5000)});
test('Gas total evolved',()=>{let a={p:[[0,100],[60,100]],extra:{}};assert.match(S.transform(8,a,{...base,flow:10,vm:22414,mode:'Rate',flowAt:'Analyser inlet'}).info[0],/Total evolved 2.677/)});
test('XRD .xye three columns',()=>{assert.equal(S.parse(0,'10.00 120 11\n10.02 125 11\n10.04 130 12').p.length,3)});
test('XRD Rigaku .ras',()=>{assert.deepEqual(S.parse(0,'*RAS_DATA_START\n*MEAS_SCAN_START "10.0"\n*RAS_INT_START\n10.00 120 1.0\n10.02 125 1.0\n*RAS_INT_END').p,[[10,120],[10.02,125]])});
test('XRD PANalytical blank line after [Scan points]',()=>{assert.deepEqual(S.parse(0,'[Scan points]\n\nAngle,Intensity\n10,100\n11,200').p,[[10,100],[11,200]])});
test('FTIR decimal comma with space separator',()=>{assert.deepEqual(S.parse(1,'4000,5 95,1\n3998,5 94,2').p,[[3998.5,94.2],[4000.5,95.1]])});
test('FTIR comma CSV with spaces',()=>{assert.deepEqual(S.parse(1,'4000.0, 95.1\n3998.0, 94.2').p,[[3998,94.2],[4000,95.1]])});
test('FTIR no metadata defaults to absorbance (desktop)',()=>{assert.equal(S.parse(1,'4000 0.1\n3998 0.2').kind,'absorbance')});
test('FTIR JCAMP AFFN X++(Y..Y)',()=>{let a=S.parse(1,'##TITLE=x\n##YUNITS=TRANSMITTANCE\n##XUNITS=1/CM\n##FIRSTX=4000\n##LASTX=3990\n##NPOINTS=6\n##XFACTOR=1\n##YFACTOR=0.01\n##XYDATA=(X++(Y..Y))\n4000 9500 9400 9300\n3994 9200 9100 9000\n##END=');assert.equal(a.kind,'transmittance');assert.equal(a.p.length,6);near(a.p[0][0],3990);near(a.p.at(-1)[1],95)});
test('JCAMP compressed rejected clearly',()=>{assert.throws(()=>S.parse(1,'##XYDATA=(X++(Y..Y))\n4000@A1%J2\n##END='),/Compressed JCAMP/)});
test('DRS fractional reflectance auto denominator',()=>{let a=S.parse(2,'YUNITS\tREFLECTANCE\nXUNITS\tNANOMETERS\nXYDATA\n400\t0.5\n500\t0.25\n600\t0.4');near(S.transform(2,a,{...base,scale:'',mode:'Kubelka–Munk'}).p[0][1],.25)});
test('DRS percent reflectance auto denominator',()=>{let a=S.parse(2,'YUNITS\tREFLECTANCE\nXYDATA\n400\t50\n500\t25');near(S.transform(2,a,{...base,scale:'',mode:'Kubelka–Munk'}).p[0][1],.25)});
test('DRS three columns and unknown % → reflectance',()=>{let a=S.parse(2,'Wavelength nm\n400\t50\t0\n500\t25\t0');assert.equal(a.kind,'reflectance');assert.equal(a.p.length,2)});
test('DRS eV x-values without units rejected',()=>{assert.throws(()=>S.parse(2,'YUNITS REFLECTANCE\n2.5 50\n3.0 40'),/Ambiguous X units/)});
test('DRS XUNITS EV converted',()=>{let a=S.parse(2,'YUNITS REFLECTANCE\nXUNITS ELECTRONVOLTS\n2.5 50\n3.0 40');near(a.p[0][0],1239.841984/3)});
test('BET combined isotherm split at max P/P0',()=>{let ads=[.05,.1,.15,.2,.25,.3,.6,.95].map(x=>[x,20*50*x/((1-x)*(1+49*x))]),des=[[.8,300],[.5,100]];let a=S.parse(7,'P/P0 Quantity\n'+[...ads,...des].map(v=>v.join(' ')).join('\n'));assert.equal(a.p.length,8);assert.equal(a.extra.desorption.length,2);let r=S.transform(7,a,{...base,lo:.05,hi:.3,mode:'BET'}).info.join(' ');assert.match(r,/Vm 20.0000/);assert.match(r,/Rouquerol/)});
test('BET Rouquerol flags invalid high range',()=>{let p=[.05,.1,.15,.2,.25,.3,.35,.4,.45,.5].map(x=>[x,20*50*x/((1-x)*(1+49*x))]);let r=S.transform(7,{p,extra:{}},{...base,lo:.3,hi:.5,mode:'BET'}).info.join(' ');assert.match(r,/in range ✗/)});
test('DRS automatic Tauc fit (desktop algorithm port; identity checked against Python separately)',()=>{let E=[],y=[];for(let wl=250;wl<800;wl++){let e=1239.841984/wl;E.push(e);let F=Math.max(e>2.6?6*Math.sqrt(e-2.6):0,0)+.05;y.push((F*e)**2)}let r=S.autoTauc(E.map((e,i)=>[e,y[i]]));assert.ok(r.eg>2.4&&r.eg<3.2&&r.r2>=.985&&r.points>=12)});

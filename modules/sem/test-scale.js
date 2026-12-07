const assert=require('node:assert/strict'),P=require('./scale-detect-v1.js').PBScale;
let w=240,h=140,g=new Float32Array(w*h).fill(.05);for(let y=0;y<100;y++)for(let x=0;x<w;x++)g[y*w+x]=.45;
for(let x=20;x<=80;x++)g[120*w+x]=1;for(let y=114;y<=126;y++){g[y*w+20]=1;g[y*w+80]=1}
let c=P.candidates(g,w,h);assert(c.length);assert.equal(c[0].points[0][0],20);assert.equal(c[0].points[1][0],80);assert.equal(P.candidates(new Float32Array(w*h).fill(.5),w,h).length,0);console.log('scale geometry tests passed');
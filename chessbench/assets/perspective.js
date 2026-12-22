import * as T from "https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js";
export function createPerspective(host,cb){
const scene=new T.Scene(),camera=new T.PerspectiveCamera(38,1,.1,100),renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:"low-power"});
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.setClearColor(0x000000,0);renderer.outputColorSpace=T.SRGBColorSpace;host.replaceChildren(renderer.domElement);
scene.add(new T.HemisphereLight(0xfffaf0,0x777e70,2.1));const light=new T.DirectionalLight(0xffffff,2.0);light.position.set(-5,10,5);scene.add(light);
const group=new T.Group();scene.add(group);const ray=new T.Raycaster(),pointer=new T.Vector2(),plane=new T.Plane(new T.Vector3(0,1,0),0),hit=new T.Vector3();
const geom=[],materials=[];function mat(color){const m=new T.MeshStandardMaterial({color,roughness:.72,metalness:.02});materials.push(m);return m}
const white=mat(0xf4eee1),black=mat(0x343936),lightTile=mat(0xebecd0),darkTile=mat(0x779455),baseMat=mat(0x586348),lastLight=mat(0xdcd898),lastDark=mat(0x98a34c),selLight=mat(0xe4cf83),selDark=mat(0xa6a14e);
function mesh(g,m,parent=group){const x=new T.Mesh(g,m);parent.add(x);return x}
const box=new T.BoxGeometry(1,.12,1),base=new T.BoxGeometry(8.15,.22,8.15);geom.push(box,base);
const profiles={p:[[0,0],[.28,0],[.30,.06],[.24,.13],[.16,.22],[.12,.43],[.19,.47],[.19,.52],[.10,.54],[0,.54]],r:[[0,0],[.32,0],[.33,.07],[.26,.14],[.22,.25],[.19,.64],[.29,.70],[.29,.81],[0,.81]],b:[[0,0],[.31,0],[.32,.07],[.24,.16],[.15,.40],[.19,.48],[.13,.53],[.22,.66],[.12,.83],[0,.91]],q:[[0,0],[.33,0],[.34,.07],[.25,.17],[.15,.48],[.23,.57],[.20,.63],[.30,.83],[.24,.89],[0,.89]],k:[[0,0],[.34,0],[.35,.07],[.26,.17],[.16,.49],[.23,.58],[.18,.64],[.30,.82],[.24,.92],[0,.93]],n:[[0,0],[.32,0],[.33,.07],[.25,.15],[.21,.23],[0,.23]]};
const lathe={};for(const [k,p] of Object.entries(profiles)){lathe[k]=new T.LatheGeometry(p.map(([x,y])=>new T.Vector2(x,y)),24);geom.push(lathe[k])}
const sphere=new T.SphereGeometry(1,18,12);geom.push(sphere);
const crossA=new T.BoxGeometry(.10,.30,.10),crossB=new T.BoxGeometry(.25,.09,.10),rookTop=new T.BoxGeometry(.13,.15,.13);geom.push(crossA,crossB,rookTop);
const knightShape=new T.Shape();knightShape.moveTo(-.22,.20);knightShape.bezierCurveTo(-.18,.44,.03,.49,.09,.64);knightShape.lineTo(-.10,.52);knightShape.lineTo(-.32,.60);knightShape.lineTo(-.27,.73);knightShape.lineTo(-.10,.84);knightShape.lineTo(-.09,.98);knightShape.lineTo(.06,.89);knightShape.bezierCurveTo(.36,.86,.37,.49,.23,.20);knightShape.closePath();const knightGeo=new T.ExtrudeGeometry(knightShape,{depth:.20,bevelEnabled:true,bevelThickness:.045,bevelSize:.045,bevelSegments:2,steps:1,curveSegments:8});geom.push(knightGeo);
const shadowCanvas=document.createElement("canvas");shadowCanvas.width=shadowCanvas.height=64;const ctx=shadowCanvas.getContext("2d");const gradient=ctx.createRadialGradient(32,32,1,32,32,31);gradient.addColorStop(0,"rgba(0,0,0,.8)");gradient.addColorStop(1,"rgba(0,0,0,0)");ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);const tex=new T.CanvasTexture(shadowCanvas),shadowMat=new T.MeshBasicMaterial({map:tex,transparent:true,opacity:.30,depthWrite:false}),shadowGeo=new T.PlaneGeometry(.94,.94);geom.push(shadowGeo);materials.push(shadowMat);
const ringGeo=new T.RingGeometry(.34,.40,24),dotGeo=new T.CircleGeometry(.11,20);geom.push(ringGeo,dotGeo);const hintMat=new T.MeshBasicMaterial({color:0x346d42,transparent:true,opacity:.65,side:T.DoubleSide});materials.push(hintMat);
let state=null,disposed=false,down=null,drag=null,temporary=[],pieceGroups=new Map(),squareLabels=[];
function pos(s){const f=s.charCodeAt(0)-97,r=Number(s[1])-1;return new T.Vector3((state.flip?7-f:f)-3.5,0,(state.flip?r:7-r)-3.5)}
function squareAt(x,z){const f=Math.floor(x+4),r=Math.floor(z+4);if(f<0||f>7||r<0||r>7)return null;return "abcdefgh"[state.flip?7-f:f]+(state.flip?r+1:8-r)}
function draw(){if(!disposed&&state)renderer.render(scene,camera)}
function resize(){if(disposed)return;const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();draw()}
const observer=new ResizeObserver(resize);observer.observe(host);
function cameraUpdate(c){const a=c.angle*Math.PI/180,d=16.8/(c.zoom/100);camera.position.set(0,Math.sin(a)*d,Math.cos(a)*d);camera.lookAt(0,0,0);shadowMat.opacity=c.shadow/100*.65;resize()}
function addPiece(p){const holder=new T.Group(),m=p.color==="w"?white:black;holder.position.copy(pos(p.square));group.add(holder);pieceGroups.set(p.square,holder);const shadow=mesh(shadowGeo,shadowMat,holder);shadow.rotation.x=-Math.PI/2;shadow.position.set(.08,.071,.06);const body=new T.Group();holder.add(body);body.position.y=.075;mesh(lathe[p.type],m,body);
function ball(x,y,z,scale){const a=mesh(sphere,m,body);a.position.set(x,y,z);a.scale.setScalar(scale)}
if(p.type==="p")ball(0,.64,0,.15);
if(p.type==="b")ball(0,.92,0,.055);
if(p.type==="n"){const n=mesh(knightGeo,m,body);n.position.z=-.10;n.rotation.y=p.color==="w"?0:Math.PI}
if(p.type==="r")for(let i=0;i<6;i++){const a=i*Math.PI/3;const x=mesh(rookTop,m,body);x.position.set(.22*Math.cos(a),.84,.22*Math.sin(a));x.rotation.y=-a}
if(p.type==="q"){for(let i=0;i<5;i++){const a=i*2*Math.PI/5;ball(.23*Math.cos(a),.91,.23*Math.sin(a),.07)}ball(0,.97,0,.085)}
if(p.type==="k"){const a=mesh(crossA,m,body),b=mesh(crossB,m,body);a.position.y=1.05;b.position.y=1.10}
}
function arrow(a){let from=pos(a.from),to=pos(a.to);from.y=to.y=.10;const d=to.clone().sub(from);let len=d.length();if(len<.01){let m=new T.MeshBasicMaterial({color:a.color,transparent:true,opacity:.8,side:T.DoubleSide});temporary.push(m);let x=mesh(ringGeo,m);x.position.copy(from);x.rotation.x=-Math.PI/2;return}const direction=d.normalize();let ar=new T.ArrowHelper(direction,from,len,a.color,Math.min(.33,len*.35),.24);group.add(ar);temporary.push(ar.line.material,ar.cone.material); }
function update(next){if(disposed)return;state=next;drag=null;down=null;group.clear();for(const t of temporary)t.dispose();temporary=[];pieceGroups.clear();squareLabels=[];const b=mesh(base,baseMat);b.position.y=-.17;
for(let f=0;f<8;f++)for(let r=0;r<8;r++){const s=squareAt(f-3.5,r-3.5);let dark=(f+r)%2===1;let m=s===state.selected?(dark?selDark:selLight):state.last&&(s===state.last.from||s===state.last.to)?(dark?lastDark:lastLight):dark?darkTile:lightTile;let tile=mesh(box,m);tile.position.set(f-3.5,0,r-3.5);if(state.targets.includes(s)){let x=mesh(dotGeo,hintMat);x.position.set(f-3.5,.075,r-3.5);x.rotation.x=-Math.PI/2}}
for(const p of state.pieces)addPiece(p);for(const a of state.arrows)arrow(a);cameraUpdate(state.camera);draw()}
function pick(e){const rect=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-rect.left)/rect.width*2-1,-((e.clientY-rect.top)/rect.height)*2+1);ray.setFromCamera(pointer,camera);return ray.ray.intersectPlane(plane,hit)?hit.clone():null}
function pickedSquare(e,p){ray.setFromCamera(pointer,camera);const objects=ray.intersectObjects([...pieceGroups.values()],true);for(const x of objects){let o=x.object;while(o.parent&&o.parent!==group)o=o.parent;for(const [sq,h] of pieceGroups)if(h===o&&x.object.geometry!==shadowGeo)return sq}return p?squareAt(p.x,p.z):null}
const canvas=renderer.domElement;
const touches=new Map();let pinch=null,gesture=false;
function touchDistance(){const [a,b]=[...touches.values()];return a&&b?Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)):1}
function changeCamera(patch){if(!state)return;state.camera={...state.camera,...patch};cameraUpdate(state.camera);cb.camera?.(state.camera)}
function zoomTo(z){changeCamera({zoom:Math.round(Math.max(65,Math.min(180,z)))})}
canvas.addEventListener("wheel",e=>{if(!state||(!e.ctrlKey&&!e.shiftKey))return;e.preventDefault();if(e.ctrlKey)zoomTo(state.camera.zoom*Math.exp(-e.deltaY*(e.deltaMode===1?.035:.0015)));else changeCamera({angle:Math.round(Math.max(45,Math.min(82,state.camera.angle-e.deltaY*.04)))})},{passive:false});
canvas.oncontextmenu=e=>e.preventDefault();
canvas.onpointerdown=e=>{if(!state)return;if(e.pointerType==="touch"){touches.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);if(touches.size>=2){if(drag&&down)drag.position.copy(pos(down.s));drag=null;down=null;gesture=true;pinch={distance:touchDistance(),zoom:state.camera.zoom};draw();return}if(gesture)return}if(!e.isPrimary||(e.button!==0&&e.button!==2))return;const p=pick(e),s=pickedSquare(e,p);if(!s)return;down={id:e.pointerId,x:e.clientX,y:e.clientY,s,button:e.button};canvas.setPointerCapture(e.pointerId)};
canvas.onpointermove=e=>{if(touches.has(e.pointerId)){touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(gesture){if(touches.size>=2&&pinch)zoomTo(pinch.zoom*touchDistance()/pinch.distance);return}}if(!down||down.id!==e.pointerId||down.button!==0||!cb.canDrag(down.s))return;if(!drag&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<5)return;const p=pick(e);if(!p)return;drag=pieceGroups.get(down.s)||null;if(drag){drag.position.set(p.x,.20,p.z);draw()}};
canvas.onpointerup=e=>{if(touches.has(e.pointerId)){touches.delete(e.pointerId);if(gesture){if(!touches.size){gesture=false;pinch=null}return}}if(!down||down.id!==e.pointerId)return;const d=down,p=pick(e),s=p?squareAt(p.x,p.z):null,moved=Math.hypot(e.clientX-d.x,e.clientY-d.y)>=5;down=null;if(drag){drag.position.copy(pos(d.s));drag=null;draw()}if(d.button===2){if(s)cb.mark(d.s,s)}else if(moved&&cb.canDrag(d.s)){if(s&&s!==d.s)cb.drag(d.s,s)}else cb.click(d.s)};
canvas.onpointercancel=e=>{touches.delete(e.pointerId);if(!touches.size){gesture=false;pinch=null}if(drag&&down)drag.position.copy(pos(down.s));drag=null;down=null;draw()};
function lost(e){e.preventDefault();cb.failure(new Error("WebGL context lost"))}canvas.addEventListener("webglcontextlost",lost);
return {update,dispose(){if(disposed)return;disposed=true;observer.disconnect();canvas.removeEventListener("webglcontextlost",lost);group.clear();for(const g of geom)g.dispose();for(const m of [...materials,...temporary])m.dispose();tex.dispose();renderer.dispose();canvas.remove()}};
}

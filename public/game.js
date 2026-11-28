import * as THREE from "three";

const $ = (id) => document.getElementById(id);
const screens = ["deviceScreen", "menuScreen", "gameScreen"];
let mode = "pc", ws = null, myId = null, roomCode = "", scene, camera, renderer, clock;
let local = { x: 0, z: 0, yaw: 0, pitch: 0 }, keys = {}, remotes = new Map();
let moveTouch = { x: 0, y: 0 }, lookTouch = null, running = false, lastSend = 0, sensitivity = 1;
let socketReady = false, reconnectTimer = null;

function showScreen(id) { screens.forEach(s => $(s).classList.toggle("hidden", s !== id)); }
function status(s) { $("menuStatus").textContent = s; }
function toast(s) { const t = $("toast"); t.textContent = s; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2300); }
function getWsUrl() {
  const configured = window.GAME_CONFIG?.WS_URL || "";
  if (configured && !configured.includes("YOUR-RENDER")) return configured;
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return "ws://localhost:3000";
  return "";
}
function connect() {
  const url = getWsUrl();
  if (!url) { status("Укажите адрес Render в public/config.js"); return; }
  status("Подключаемся к серверу...");
  try {
    ws = new WebSocket(url);
    ws.onopen = () => { socketReady = true; status("Сетевой узел подключён."); };
    ws.onclose = () => { socketReady = false; status("Нет соединения. Обновите страницу или попробуйте позже."); };
    ws.onerror = () => status("Ошибка подключения к серверу.");
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      handleMessage(m);
    };
  } catch { status("Не удалось открыть WebSocket."); }
}
function send(data) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function enterRoom(type) {
  if (!socketReady) { status("Сначала дождитесь подключения к серверу."); return; }
  const name = $("playerName").value.trim() || "Survivor";
  send(type === "create" ? { type, name } : { type, name, code: $("roomCode").value });
}
function handleMessage(m) {
  if (m.type === "hello") myId = m.id;
  if (m.type === "error") toast(m.message);
  if (m.type === "joined") {
    myId = m.id; roomCode = m.room; $("roomLabel").textContent = roomCode;
    remotes.clear();
    (m.players || []).forEach(p => { if (p.id !== myId) upsertRemote(p); });
    showScreen("gameScreen"); initGame(); updatePlayers();
    toast("Вы подключились к комнате " + roomCode);
  }
  if (m.type === "player-joined") { upsertRemote(m.player); updatePlayers(); toast(m.player.name + " присоединился"); }
  if (m.type === "player-left") { removeRemote(m.id); updatePlayers(); }
  if (m.type === "state") (m.players || []).forEach(p => { if (p.id !== myId) upsertRemote(p); });
  if (m.type === "chat") addChat(m.name, m.text);
}
function upsertRemote(p) {
  if (!scene) { remotes.set(p.id, { ...p }); return; }
  let r = remotes.get(p.id);
  if (!r || !r.mesh) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(.32, .65, 3, 6), new THREE.MeshStandardMaterial({ color: 0x87919b, roughness: 1 }));
    body.position.y = .85; group.add(body);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(.23, 1), new THREE.MeshStandardMaterial({ color: 0xb9c0c4 }));
    head.position.y = 1.48; group.add(head);
    const glow = new THREE.PointLight(0xc9d9ff, .35, 3); glow.position.set(0,1.5,0); group.add(glow);
    scene.add(group); r = { mesh: group, ...p }; remotes.set(p.id, r);
  }
  Object.assign(r, p);
  if (r.mesh) { r.mesh.position.set(p.x, 0, p.z); r.mesh.rotation.y = p.yaw || 0; }
}
function removeRemote(id) { const r = remotes.get(id); if (r?.mesh) scene.remove(r.mesh); remotes.delete(id); }
function updatePlayers() {
  $("playerCount").textContent = String(remotes.size + 1);
  $("playerList").innerHTML = "<h3>В КОМНАТЕ</h3>" + `<div>● ${escapeHtml($("playerName").value || "Вы")} (вы)</div>` + [...remotes.values()].map(p => `<div>● ${escapeHtml(p.name || "Игрок")}</div>`).join("");
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }
function addChat(name, text) {
  const el = document.createElement("div"); el.className = "chat-line";
  el.innerHTML = `<b>${escapeHtml(name)}:</b> ${escapeHtml(text)}`;
  $("chatMessages").appendChild(el); $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
  while ($("chatMessages").children.length > 30) $("chatMessages").firstChild.remove();
}

function chooseDevice(which) {
  mode = which;
  if (which === "mobile") {
    document.documentElement.requestFullscreen?.().catch(() => {});
    screen.orientation?.lock?.("landscape").catch(() => {});
  }
  $("mobileControls").classList.toggle("hidden", which !== "mobile");
  showScreen("menuScreen");
  connect();
}
$("pcChoice").onclick = () => chooseDevice("pc");
$("mobileChoice").onclick = () => chooseDevice("mobile");
$("createBtn").onclick = () => enterRoom("create");
$("joinBtn").onclick = () => enterRoom("join");
$("settingsBtn").onclick = () => $("settingsModal").classList.remove("hidden");
$("closeSettings").onclick = () => $("settingsModal").classList.add("hidden");
$("sensitivity").oninput = e => sensitivity = Number(e.target.value);
$("leaveBtn").onclick = () => { if (ws) ws.close(); remotes.clear(); scene = null; showScreen("menuScreen"); connect(); };
$("chatForm").onsubmit = e => { e.preventDefault(); const text = $("chatInput").value.trim(); if (text) send({ type: "chat", text }); $("chatInput").value = ""; };

function initGame() {
  if (renderer) { renderer.dispose(); $("gameCanvas").innerHTML = ""; }
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x101923); scene.fog = new THREE.FogExp2(0x101923, .035);
  camera = new THREE.PerspectiveCamera(76, innerWidth / innerHeight, .1, 180);
  camera.position.set(local.x, 1.65, local.z); camera.rotation.order = "YXZ";
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7)); renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; $("gameCanvas").appendChild(renderer.domElement);
  clock = new THREE.Clock(); buildWorld();
  remotes.forEach(p => { const data = { ...p }; remotes.delete(p.id); upsertRemote(data); });
  animate();
}
function mat(color, roughness=1) { return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true }); }
function box(w,h,d,x,y,z,material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), material);
  mesh.position.set(x,y,z); mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); return mesh;
}
function buildWorld() {
  scene.add(new THREE.HemisphereLight(0x657184, 0x14120f, 1.15));
  const moon = new THREE.DirectionalLight(0x91a9c5, 1.0); moon.position.set(-15,25,10); moon.castShadow = true; scene.add(moon);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400,400), mat(0x252b28)); ground.rotation.x=-Math.PI/2; ground.position.y=-.04; ground.receiveShadow=true; scene.add(ground);
  // Old manor in front of the player
  box(15,8,1,0,4,-18,mat(0x343638)); box(17,1,2,0,8,-18,mat(0x202326));
  const roof = new THREE.Mesh(new THREE.ConeGeometry(11,5,4), mat(0x242326)); roof.position.set(0,10,-18); roof.rotation.y=Math.PI/4; roof.scale.z=.75; scene.add(roof);
  for (let x of [-5,-2.5,2.5,5]) {
    const win = box(1.1,1.7,.12,x,4.7,-17.42,mat(0x101a22));
    const glow = new THREE.PointLight(0xd3a66d,.65,5); glow.position.set(x,4.7,-16.5); scene.add(glow);
    box(1.25,.12,.15,x,4.7,-17.3,mat(0x17191b));
  }
  box(2.1,3.2,.2,0,1.6,-17.35,mat(0x171514));
  // Broken fence and path
  for(let x=-13;x<=13;x+=2) { box(.16,1.2,.16,x,.6,-5,mat(0x3c3934)); box(1.9,.12,.12,x,1,-5,mat(0x403b35)); }
  box(4,.05,30,0,.01,-9,mat(0x3b3b37));
  // Low-poly trees around the clearing
  for(let i=0;i<42;i++){
    const a=i*2.399, radius=18+(i%7)*3, x=Math.cos(a)*radius, z=-8+Math.sin(a)*radius;
    const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.16,.28,2.5,5),mat(0x443329));trunk.position.set(x,1.25,z);scene.add(trunk);
    const crown=new THREE.Mesh(new THREE.ConeGeometry(1.7,4.3,5),mat(i%3===0?0x263c32:0x1d302b));crown.position.set(x,4,z);crown.rotation.y=a; crown.castShadow=true;scene.add(crown);
    if(i%3===0){const crown2=new THREE.Mesh(new THREE.ConeGeometry(1.25,3.3,5),mat(0x304438));crown2.position.set(x,5.3,z);scene.add(crown2);}
  }
  // Rocks and scattered debris
  for(let i=0;i<22;i++){const rock=new THREE.Mesh(new THREE.DodecahedronGeometry(.35+Math.random()*.65,0),mat(0x444746));rock.position.set((Math.random()-.5)*36,.3,-15+Math.random()*30);rock.rotation.set(Math.random(),Math.random(),Math.random());scene.add(rock);}
  // Player flashlight
  const spot = new THREE.SpotLight(0xffe6c1, 2.8, 24, Math.PI/7, .45, 1.2);
  camera.add(spot); spot.position.set(0,-.08,0); spot.target.position.set(0,0,-1); camera.add(spot.target); scene.add(camera);
  const fill = new THREE.PointLight(0x8296ae,.15,6); camera.add(fill); fill.position.set(0,-.3,0);
}
function animate() {
  if (!renderer || $("gameScreen").classList.contains("hidden")) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), .05);
  updateMovement(dt);
  camera.position.set(local.x,1.65,local.z); camera.rotation.set(local.pitch,local.yaw,0,"YXZ");
  const now=performance.now();
  if(now-lastSend>50){send({type:"move",position:{x:local.x,z:local.z,yaw:local.yaw,pitch:local.pitch}});lastSend=now;}
  renderer.render(scene,camera);
}
function updateMovement(dt) {
  let forward=(keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0)-moveTouch.y;
  let side=(keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0)+moveTouch.x;
  const len=Math.hypot(forward,side); if(len>1){forward/=len;side/=len;}
  const speed=(running||keys.ShiftLeft?7.2:4.2)*dt;
  const sin=Math.sin(local.yaw), cos=Math.cos(local.yaw);
  local.x += (side*cos + forward*sin)*speed;
  local.z += (side*sin - forward*cos)*speed;
  local.x=Math.max(-90,Math.min(90,local.x)); local.z=Math.max(-90,Math.min(90,local.z));
}
addEventListener("keydown",e=>{keys[e.code]=true;if(["Space","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.code))e.preventDefault();});
addEventListener("keyup",e=>keys[e.code]=false);
addEventListener("resize",()=>{if(camera&&renderer){camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}});
const canvasHost=$("gameCanvas");
canvasHost.addEventListener("click",()=>{if(mode==="pc"&&document.pointerLockElement!==renderer?.domElement)renderer?.domElement.requestPointerLock?.();});
document.addEventListener("mousemove",e=>{if(mode==="pc"&&document.pointerLockElement===renderer?.domElement){local.yaw-=e.movementX*.002*sensitivity;local.pitch-=e.movementY*.002*sensitivity;local.pitch=Math.max(-1.45,Math.min(1.45,local.pitch));}});
function bindJoystick(){
 const joy=$("joystick"), stick=$("stick"); if(!joy)return;
 let active=false, rect;
 joy.addEventListener("pointerdown",e=>{active=true;rect=joy.getBoundingClientRect();joy.setPointerCapture(e.pointerId);moveStick(e);});
 joy.addEventListener("pointermove",e=>{if(active)moveStick(e);});
 const end=()=>{active=false;moveTouch={x:0,y:0};stick.style.transform="translate(0,0)";};
 joy.addEventListener("pointerup",end);joy.addEventListener("pointercancel",end);
 function moveStick(e){const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;let dx=e.clientX-cx,dy=e.clientY-cy;const max=38,l=Math.hypot(dx,dy);if(l>max){dx=dx/l*max;dy=dy/l*max;}stick.style.transform=`translate(${dx}px,${dy}px)`;moveTouch.x=dx/max;moveTouch.y=dy/max;}
}
bindJoystick();
$("runBtn").addEventListener("pointerdown",e=>{running=true;e.preventDefault();});
["pointerup","pointercancel","pointerleave"].forEach(ev=>$("runBtn").addEventListener(ev,()=>running=false));
$("gameCanvas").addEventListener("pointerdown",e=>{if(mode!=="mobile"||e.target.closest("button"))return;lookTouch={x:e.clientX,y:e.clientY};});
$("gameCanvas").addEventListener("pointermove",e=>{if(mode==="mobile"&&lookTouch){const dx=e.clientX-lookTouch.x,dy=e.clientY-lookTouch.y;local.yaw-=dx*.006*sensitivity;local.pitch=Math.max(-1.45,Math.min(1.45,local.pitch-dy*.006*sensitivity));lookTouch={x:e.clientX,y:e.clientY};}});
["pointerup","pointercancel"].forEach(ev=>$("gameCanvas").addEventListener(ev,()=>lookTouch=null));

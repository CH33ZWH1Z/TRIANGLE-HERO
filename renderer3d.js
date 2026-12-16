/* =====================================================================
   TRIANGLE HERO — moteur de rendu 3D (Three.js + WebGL)
   Une vraie scène : caméra en perspective, manche de guitare en 3D qui
   défile, rails chromés, frettes métalliques sur les temps, bouton de
   frappe, gemmes triangulaires laquées et flammes. Le fond est la
   vidéo bg.mp4 (balise <video> derrière le canvas transparent).

   game.js garde toute la mécanique (temps, score, pannes) et appelle
   chaque image :  TH3D.frame(info)
   et à chaque événement :  TH3D.hit()  /  TH3D.popup(texte, couleur)
   ===================================================================== */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* ---------- Dimensions (unités de la scène) ---------- */
const VIEW_D = 900;          // distance de jeu visible (unités de piste de game.js)
const LEN = 36;              // longueur 3D correspondante
const K = LEN / VIEW_D;      // 1 unité de piste → K unités 3D
const NECK_W = 3.9;          // largeur du manche
const NECK_NEAR = 4;         // le manche dépasse un peu devant la cible
const NECK_FAR = LEN + 6;
const NECK_TOTAL = NECK_NEAR + NECK_FAR;
const TEX_UNITS = 12;        // longueur couverte par une répétition de la texture du manche
const GEM = 1.6;            // côté d'une gemme triangulaire

const YELLOW = new THREE.Color('#f2dc2c');

/* ---------- Moteur ---------- */
const canvas = document.getElementById('stage3d');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setClearColor(0x000000, 0); // transparent : la vidéo bg.mp4 se voit derrière

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 400);
scene.add(camera);

const pmrem = new THREE.PMREMGenerator(renderer);
const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// Au loin, la piste s'efface en transparence (on voit la vidéo de fond à travers),
// au lieu de se fondre dans du noir
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    gl_FragColor *= 1.0 - fogFactor;
#endif`;
scene.fog = new THREE.Fog(0x000000, LEN * 0.6, LEN + 3);

/* ---------- Textures générées ---------- */
function canvasTex(w, h, draw, repeat) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
    return t;
}

function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

// Manche : palissandre sombre, incrustations de nacre en triangle, bords assombris
const neckTex = canvasTex(512, 1024, (c, w, h) => {
    const r = rng(11);
    c.fillStyle = '#1a110c';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
        const x = r() * w;
        c.strokeStyle = `rgba(${60 + r() * 50},${35 + r() * 25},${20 + r() * 15},${0.15 + r() * 0.25})`;
        c.lineWidth = 1 + r() * 3;
        c.beginPath();
        c.moveTo(x, 0);
        for (let y = 0; y <= h; y += 64) c.lineTo(x + Math.sin(y * 0.01 + i) * 6 + (r() - 0.5) * 4, y);
        c.stroke();
    }
    // incrustations : petits points de nacre près des bords (discrets, pour ne pas ressembler à des notes)
    const inlay = (cx, cy) => {
        const g = c.createRadialGradient(cx - 4, cy - 4, 0, cx, cy, 16);
        g.addColorStop(0, '#f4efe6'); g.addColorStop(0.6, '#a9b8c6'); g.addColorStop(1, '#6f7f8c');
        c.fillStyle = g;
        c.globalAlpha = 0.35;
        c.beginPath(); c.arc(cx, cy, 15, 0, 6.3); c.fill();
        c.globalAlpha = 1;
    };
    inlay(w * 0.2, h * 0.5); inlay(w * 0.8, h * 0.5);
    // ombrage des bords
    const e = c.createLinearGradient(0, 0, w, 0);
    e.addColorStop(0, 'rgba(0,0,0,.85)'); e.addColorStop(0.12, 'rgba(0,0,0,0)');
    e.addColorStop(0.88, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,.85)');
    c.fillStyle = e;
    c.fillRect(0, 0, w, h);
}, true);
neckTex.repeat.set(1, NECK_TOTAL / TEX_UNITS);

const glowTex = canvasTex(128, 128, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, w);
});

const flameTex = canvasTex(128, 256, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h * 0.68, 0, w / 2, h * 0.6, w * 0.5);
    g.addColorStop(0, 'rgba(255,250,200,1)'); g.addColorStop(0.3, 'rgba(255,200,60,.95)');
    g.addColorStop(0.65, 'rgba(255,110,0,.55)'); g.addColorStop(1, 'rgba(255,60,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(w / 2, 0);
    c.bezierCurveTo(w * 0.95, h * 0.45, w, h * 0.95, w / 2, h);
    c.bezierCurveTo(0, h * 0.95, w * 0.05, h * 0.45, w / 2, 0);
    c.fill();
});

/* ---------- Matériaux ---------- */
const chrome = new THREE.MeshStandardMaterial({ color: '#d4d8de', metalness: 1, roughness: 0.2, envMap, envMapIntensity: 0.8 });
const darkMetal = new THREE.MeshStandardMaterial({ color: '#1d1f24', metalness: 0.85, roughness: 0.4, envMap, envMapIntensity: 0.5 });

/* =====================================================================
   PISTE (le manche)
   ===================================================================== */
const hw = new THREE.Group();
scene.add(hw);

const neckMat = new THREE.MeshStandardMaterial({ map: neckTex, roughness: 0.92, metalness: 0.0 });
const neck = new THREE.Mesh(new THREE.PlaneGeometry(NECK_W, NECK_TOTAL), neckMat);
neck.rotation.x = -Math.PI / 2;
neck.position.set(0, 0, NECK_NEAR - NECK_TOTAL / 2);
hw.add(neck);

// Épaisseur du manche
const neckBody = new THREE.Mesh(new THREE.BoxGeometry(NECK_W + 0.36, 0.34, NECK_TOTAL), darkMetal);
neckBody.position.set(0, -0.18, neck.position.z);
hw.add(neckBody);

// Rails chromés + filet lumineux
const railGlowMat = new THREE.MeshBasicMaterial({ color: YELLOW, toneMapped: false });
for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, NECK_TOTAL), chrome);
    rail.position.set(s * (NECK_W / 2 + 0.08), 0.06, neck.position.z);
    hw.add(rail);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, NECK_TOTAL), railGlowMat);
    glow.position.set(s * (NECK_W / 2 - 0.03), 0.02, neck.position.z);
    hw.add(glow);
}

// Frettes (sur les temps de la chanson)
const fretMat = new THREE.MeshStandardMaterial({ color: '#c7ccd3', metalness: 1, roughness: 0.25, envMap, envMapIntensity: 1 });
const frets = [];
for (let i = 0; i < 40; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(NECK_W, 0.035, 0.07), fretMat);
    f.visible = false;
    hw.add(f);
    frets.push(f);
}

// Barre de frappe (métal satiné : pas de reflet aveuglant)
function fretMatStrike() { return new THREE.MeshStandardMaterial({ color: '#9aa0a8', metalness: 0.9, roughness: 0.45, envMap, envMapIntensity: 0.35 }); }
const strikeBar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, NECK_W + 0.32, 16), fretMatStrike());
strikeBar.rotation.z = Math.PI / 2;
strikeBar.position.set(0, 0.07, 0.95);
hw.add(strikeBar);

/* ---------- Bouton de frappe (façon bouton de frette Guitar Hero) ---------- */
const fret = new THREE.Group();
fret.scale.setScalar(1.3);
hw.add(fret);
const fretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.92, 0.2, 48), darkMetal);
fretBase.position.y = 0.1;
fret.add(fretBase);
const rimMat = new THREE.MeshStandardMaterial({ color: YELLOW, metalness: 0.5, roughness: 0.4, envMap, envMapIntensity: 0.4 });
const rim = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.11, 18, 48), rimMat);
rim.rotation.x = -Math.PI / 2;
rim.position.y = 0.22;
fret.add(rim);
const capMat = new THREE.MeshStandardMaterial({ color: '#16161a', metalness: 0.7, roughness: 0.45, envMap, envMapIntensity: 0.4 });
const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.62, 0.12, 48), capMat);
cap.position.y = 0.22;
fret.add(cap);
// emblème triangle sur le bouton
function triShape(size, open) {
    const h = size * 0.866;
    const s = new THREE.Shape();
    s.moveTo(0, h * 0.62);
    s.lineTo(size / 2, -h * 0.38);
    s.lineTo(-size / 2, -h * 0.38);
    s.closePath();
    if (open) {
        const k = 0.62;
        const hole = new THREE.Path();
        hole.moveTo(0, h * 0.62 * k);
        hole.lineTo(-size / 2 * k, -h * 0.38 * k);
        hole.lineTo(size / 2 * k, -h * 0.38 * k);
        hole.closePath();
        s.holes.push(hole);
    }
    return s;
}
const emblemMat = new THREE.MeshStandardMaterial({ color: '#b8bcc4', metalness: 1, roughness: 0.35, envMap, envMapIntensity: 0.5 });
const emblem = new THREE.Mesh(new THREE.ShapeGeometry(triShape(0.7, true)), emblemMat);
emblem.rotation.x = -Math.PI / 2;
emblem.position.y = 0.285;
fret.add(emblem);

/* ---------- Gemmes triangulaires ---------- */
const gemGeo = new THREE.ExtrudeGeometry(triShape(GEM, false), { depth: 0.16, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 4 });
gemGeo.rotateX(-Math.PI / 2);
const gemBaseGeo = new THREE.ExtrudeGeometry(triShape(GEM * 1.14, false), { depth: 0.08, bevelEnabled: false });
gemBaseGeo.rotateX(-Math.PI / 2);
const gemCoreGeo = new THREE.ExtrudeGeometry(triShape(GEM * 0.42, false), { depth: 0.05, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 });
gemCoreGeo.rotateX(-Math.PI / 2);

const gemMats = {
    live: {
        body: new THREE.MeshPhysicalMaterial({ color: YELLOW, metalness: 0.15, roughness: 0.18, clearcoat: 0.5, clearcoatRoughness: 0.3, envMap, envMapIntensity: 0.25 }),
        base: new THREE.MeshStandardMaterial({ color: '#08080a', metalness: 0.6, roughness: 0.4 }),
        core: new THREE.MeshStandardMaterial({ color: '#d8d8d8', metalness: 0.2, roughness: 0.4, envMap, envMapIntensity: 0.25 }),
    },
    hot: null,
    passed: {
        body: new THREE.MeshStandardMaterial({ color: '#5a5530', metalness: 0.2, roughness: 0.5, transparent: true, opacity: 0.45 }),
        base: new THREE.MeshStandardMaterial({ color: '#08080a', transparent: true, opacity: 0.4 }),
        core: new THREE.MeshStandardMaterial({ color: '#777', transparent: true, opacity: 0.45 }),
    },
};
gemMats.hot = gemMats.live; // pas de surbrillance dans la zone de frappe

const gemPool = [];
const gemOf = new WeakMap();
function makeGem() {
    const g = new THREE.Group();
    const base = new THREE.Mesh(gemBaseGeo, gemMats.live.base);
    base.position.y = -0.02;
    const body = new THREE.Mesh(gemGeo, gemMats.live.body);
    body.position.y = 0.05;
    const core = new THREE.Mesh(gemCoreGeo, gemMats.live.core);
    core.position.set(0, 0.32, 0.02);
    g.add(base, body, core);
    g.userData = { base, body, core };
    hw.add(g);
    return g;
}
function gemFor(n) {
    let g = gemOf.get(n);
    if (!g) {
        g = gemPool.find((x) => !x.userData.used) || (gemPool.push(makeGem()), gemPool[gemPool.length - 1]);
        g.userData.used = true;
        gemOf.set(n, g);
    }
    return g;
}
function setGemMats(g, set) {
    const u = g.userData;
    if (u.set === set) return;
    u.set = set;
    u.base.material = set.base; u.body.material = set.body; u.core.material = set.core;
}

/* ---------- Effets ---------- */
const fxGroup = new THREE.Group();
hw.add(fxGroup);
const flames = [];
const sparks = [];
const rings = [];
const popups = [];

const ringGeo = new THREE.ShapeGeometry(triShape(1.4, true));
ringGeo.rotateX(-Math.PI / 2);

function hit() {
    for (let i = 0; i < 8; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        s.position.set((Math.random() - 0.5) * 1.2, 0.4, (Math.random() - 0.5) * 0.6);
        const sc = 0.5 + Math.random() * 0.7;
        s.scale.set(sc * 0.6, sc, 1);
        fxGroup.add(s);
        flames.push({ s, vx: (Math.random() - 0.5) * 1.2, vy: 2.2 + Math.random() * 3, life: 0, max: 0.28 + Math.random() * 0.3, sc });
    }
    for (let i = 0; i < 12; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: Math.random() < 0.4 ? '#fff57a' : '#ff8c00', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        s.position.set(0, 0.4, 0);
        s.scale.set(0.16, 0.16, 1);
        fxGroup.add(s);
        const a = Math.random() * Math.PI * 2;
        const sp = 2 + Math.random() * 5;
        sparks.push({ s, vx: Math.cos(a) * sp, vy: 3 + Math.random() * 5, vz: Math.sin(a) * sp * 0.6, life: 0, max: 0.4 + Math.random() * 0.4 });
    }
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#c9b52a', transparent: true, depthWrite: false }));
    ring.position.y = 0.3;
    fxGroup.add(ring);
    rings.push({ m: ring, life: 0 });
    shake = 1;
}

let fontReady = false;
document.fonts && document.fonts.load('80px "New Rocker"').then(() => { fontReady = true; }).catch(() => {});
const textCache = new Map();
function textTexture(text, color) {
    const key = text + color + fontReady;
    if (textCache.has(key)) return textCache.get(key);
    const t = canvasTex(512, 160, (c, w, h) => {
        // Lettrage rock : dégradé métal chaud (ou rouge pour les erreurs), gros contour noir
        c.font = `86px ${fontReady ? '"New Rocker"' : 'Georgia'}, serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineJoin = 'round';
        const bad = color === '#d92626';
        c.fillStyle = '#000';
        c.fillText(text, w / 2 + 5, h / 2 + 7);
        c.lineWidth = 14;
        c.strokeStyle = '#120600';
        c.strokeText(text, w / 2, h / 2);
        const g = c.createLinearGradient(0, h / 2 - 38, 0, h / 2 + 34);
        if (bad) { g.addColorStop(0, '#ffd9c8'); g.addColorStop(0.45, '#ff4a1c'); g.addColorStop(1, '#7a0800'); }
        else { g.addColorStop(0, '#fffbe0'); g.addColorStop(0.42, '#ffd23a'); g.addColorStop(1, '#e0560a'); }
        c.fillStyle = g;
        c.fillText(text, w / 2, h / 2);
    });
    textCache.set(key, t);
    return t;
}
function popup(text, color) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(text, color), transparent: true, depthWrite: false, depthTest: false, fog: false }));
    s.position.set((Math.random() - 0.5) * 0.6, 1.6, -0.6);
    s.renderOrder = 1000; // par-dessus le voile noir de la panne
    fxGroup.add(s);
    popups.push({ s, life: 0 });
}

/* ---------- Panne : voile noir, chandelles dans la foule ---------- */
const veil = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial({ color: '#010103', transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false }));
veil.position.z = -0.5;
veil.renderOrder = 900;
camera.add(veil);

const darkGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#fff5dc', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false }));
darkGlow.scale.set(1.6, 1.6, 1);
darkGlow.position.set(0, 0.6, 0);
darkGlow.renderOrder = 960;
hw.add(darkGlow);

/* ---------- Lumières générales ---------- */
const ambient = new THREE.AmbientLight('#4a4060', 0.35);
const hemi = new THREE.HemisphereLight('#8a7aa8', '#120a10', 0.35);
const key = new THREE.DirectionalLight('#fff2e0', 1.1);
key.position.set(3, 10, 6);
const rimLight = new THREE.DirectionalLight('#b06aff', 0.8);
rimLight.position.set(-6, 4, -20);
scene.add(ambient, hemi, key, rimLight);
const lightBase = { ambient: 0.35, hemi: 0.35, key: 1.1, rimLight: 0.8 };

/* =====================================================================
   CAMÉRA + REDIMENSIONNEMENT
   ===================================================================== */
let W = 1, H = 1, mobile = false;
function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    mobile = W / H < 0.8;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.fov = mobile ? 50 : 40;
    camera.updateProjectionMatrix();
    placeCamera(0);
}
const camBase = new THREE.Vector3(0, 5, 9);
const camLook = new THREE.Vector3(0, 0, -12);
function placeCamera(dx) {
    if (mobile) camera.position.set(dx, 8, 13); else camera.position.set(camBase.x + dx, camBase.y, camBase.z);
    camera.lookAt(camLook.x, camLook.y, camLook.z);
}
window.addEventListener('resize', resize);
resize();

// Largeur à l'écran du manche au niveau de la cible (pour placer le HUD de chaque côté)
const _v = new THREE.Vector3();
function screenHalfWidth() {
    _v.set(NECK_W / 2 + 0.2, 0, 0.8).project(camera);
    return Math.max(60, (_v.x * 0.5) * W);
}

/* =====================================================================
   IMAGE
   ===================================================================== */
let shake = 0;
let lastHW = -1;
const railCol = new THREE.Color();

function frame(info) {
    const { dt, time, screen } = info;
    const lvl = screen === 'play' ? info.lightLevel : 1;
    const hype = info.excitement;

    // Défilement du manche (même vitesse que les notes)
    neckTex.offset.y = (info.scroll * K / TEX_UNITS) % 1;

    // Frettes : sur les temps de la chanson (ou à intervalle régulier hors chanson)
    let fi = 0;
    for (const b of info.beats) {
        if (fi >= frets.length) break;
        if (b.d < -100 || b.d > VIEW_D + 40) continue;
        const f = frets[fi++];
        f.visible = true;
        f.position.set(0, 0.02, -b.d * K);
        f.scale.set(1, b.strong ? 1.8 : 1, b.strong ? 1.6 : 1);
    }
    for (; fi < frets.length; fi++) frets[fi].visible = false;

    // Gemmes
    for (const g of gemPool) g.userData.seen = false;
    const hideNotes = screen === 'play' && info.dark && info.lightLevel === 0;
    for (const n of info.notes) {
        if (n.d > VIEW_D) continue;
        const g = gemFor(n.ref);
        g.userData.seen = true;
        g.visible = !hideNotes;
        g.position.set(0, 0.06, -n.d * K);
        const inWindow = Math.abs(n.d) <= info.hitWindow;
        setGemMats(g, n.d < -info.hitWindow ? gemMats.passed : inWindow ? gemMats.hot : gemMats.live);

    }
    for (const g of gemPool) {
        if (!g.userData.seen && g.userData.used) { g.userData.used = false; g.visible = false; }
    }

    // Bouton de frappe
    const press = info.pressFlash, flash = info.hitFlash;
    cap.position.y = 0.22 - press * 0.07;
    emblem.position.y = 0.285 - press * 0.07;

    // Rails : jaune, rouge (danger), violet (grosse série)
    railCol.setRGB(info.rail[0] / 255, info.rail[1] / 255, info.rail[2] / 255, THREE.SRGBColorSpace);
    railGlowMat.color.copy(railCol).multiplyScalar(0.7);

    // Lumières générales
    ambient.intensity = lightBase.ambient * lvl;
    hemi.intensity = lightBase.hemi * lvl;
    key.intensity = lightBase.key * lvl;
    rimLight.intensity = lightBase.rimLight * lvl;

    // Effets de frappe
    for (let i = flames.length - 1; i >= 0; i--) {
        const f = flames[i];
        f.life += dt;
        const t = f.life / f.max;
        if (t >= 1) { fxGroup.remove(f.s); f.s.material.dispose(); flames.splice(i, 1); continue; }
        f.s.position.x += f.vx * dt;
        f.s.position.y += f.vy * dt;
        f.s.material.opacity = (1 - t) * 0.5;
        const sc = f.sc * (1 - t * 0.4);
        f.s.scale.set(sc * 0.6, sc, 1);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.life += dt;
        const t = p.life / p.max;
        if (t >= 1) { fxGroup.remove(p.s); p.s.material.dispose(); sparks.splice(i, 1); continue; }
        p.vy -= 14 * dt;
        p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
        p.s.material.opacity = (1 - t) * 0.6;
    }
    for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.life += dt;
        const t = r.life / 0.45;
        if (t >= 1) { fxGroup.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); continue; }
        r.m.scale.setScalar(1 + t * 1.6);
        r.m.material.opacity = (1 - t) * 0.6;
    }
    for (let i = popups.length - 1; i >= 0; i--) {
        const q = popups[i];
        q.life += dt;
        const t = q.life / 0.75;
        if (t >= 1) { fxGroup.remove(q.s); q.s.material.dispose(); popups.splice(i, 1); continue; }
        const s = t < 0.15 ? 0.6 + (t / 0.15) * 0.5 : 1.1 - (t - 0.15) * 0.15;
        q.s.scale.set(2.6 * s, 0.81 * s, 1);
        q.s.position.y = 1.6 + t * 0.9;
        q.s.material.opacity = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
    }

    // Panne
    const dark = 1 - lvl;
    // Opacité en espace linéaire : il faut viser le noir complet, sinon la piste reste lisible
    veil.material.opacity = Math.min(1, dark * 1.02);
    veil.visible = dark > 0.001;
    darkGlow.material.opacity = 0;

    // Caméra : léger tremblement à la frappe
    shake = Math.max(0, shake - dt * 6);
    placeCamera(Math.sin(time * 60) * 0.025 * shake);
    camera.position.y += shake * 0.03;

    renderer.render(scene, camera);

    const half = Math.round(screenHalfWidth());
    if (half !== lastHW) {
        lastHW = half;
        document.documentElement.style.setProperty('--hw', half + 'px');
    }
}

window.TH3D = { frame, hit, popup, resize, debug: { THREE, scene, camera, renderer, neckMat, gemPool, key, ambient, hemi } };
canvas.classList.add('on');
const bgVideo = document.getElementById('bg');
if (bgVideo) { bgVideo.classList.add('on'); bgVideo.play().catch(() => {}); }

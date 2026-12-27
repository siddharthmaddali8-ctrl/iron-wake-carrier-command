// Iron Wake 3D — Real Military GLB Model Loader & High-Detail PBR Asset Pipeline
// Models: Eurofighter Typhoon FGR4, USS Carl Vinson (CVN-70 Nimitz), CG-57 Aegis Cruiser,
// LPD-17 San Antonio Warship, Foch Rival Carrier, AIM-120 AMRAAM Missiles.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);
const glbCache = new Map();

// Procedural high-detail aircraft panel-line & rivet PBR texture
let cachedJetPanelTex = null;
function getJetPanelTexture() {
  if (cachedJetPanelTex) return cachedJetPanelTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  // Naval air-superiority ghost-gray base
  ctx.fillStyle = '#9aa6b5';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle tactical camo / weathered metal variation
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(72, 84, 98, 0.16)' : 'rgba(182, 194, 208, 0.14)';
    ctx.fillRect((i * 67) % 512, (i * 113) % 512, 84, 48);
  }

  // Crisp riveted panel seams
  ctx.strokeStyle = 'rgba(34, 42, 52, 0.45)';
  ctx.lineWidth = 1.5;
  for (let x = 0; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 0; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Rivet dots along panel edges
  ctx.fillStyle = 'rgba(28, 34, 42, 0.45)';
  for (let x = 4; x < 512; x += 64) {
    for (let y = 8; y < 512; y += 16) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Subtle squadron hi-vis stripe accents
  ctx.fillStyle = 'rgba(224, 161, 54, 0.35)';
  ctx.fillRect(0, 240, 512, 8);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedJetPanelTex = tex;
  return tex;
}

// Procedural PMREM environment cubemap for bright daylight-maritime PBR reflections
export function createPBREnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(60, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 zenith = vec3(0.18, 0.36, 0.60);
        vec3 horizon = vec3(0.76, 0.82, 0.88);
        vec3 sea = vec3(0.08, 0.20, 0.32);
        vec3 col = h > 0.0 ? mix(horizon, zenith, pow(h, 0.55)) : mix(horizon * 0.6, sea, pow(-h, 0.4));
        vec3 sunDir = normalize(vec3(0.65, 0.44, 0.62));
        float sun = pow(max(dot(normalize(vDir), sunDir), 0.0), 40.0);
        col += vec3(1.0, 0.88, 0.66) * sun * 2.5;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const rt = pmrem.fromScene(envScene, 0.04);
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return rt;
}

function loadGLBOnce(url) {
  if (!glbCache.has(url)) {
    const p = new Promise((resolve, reject) => {
      loader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          console.warn(`Failed to load GLB ${url}:`, err);
          reject(err);
        }
      );
    });
    glbCache.set(url, p);
  }
  return glbCache.get(url);
}

// Explicitly orient a loaded GLB without guessing on ships (prevents tipping cruisers on their side)
function normalizeAsset(
  rawScene,
  targetLength,
  {
    zUp = false,
    flipY = false,
    sinkRatio = 0.0,
    yawFix = 0,
    hideGear = false,
    hideWake = false,
    brightenNaval = false,
    applyJetPanels = false,
    tintHex = null
  } = {}
) {
  const clone = rawScene.clone(true);

  const toRemove = [];
  clone.traverse((obj) => {
    const n = (obj.name || '').toLowerCase();
    if (hideGear && (n.includes('gear') || n.includes('wheel') || n.includes('strut') || n.includes('tire') || n.includes('door'))) {
      obj.visible = false;
    }
    if (hideWake && n.includes('wake')) {
      toRemove.push(obj);
    }
  });
  for (const r of toRemove) {
    if (r.parent) r.parent.remove(r);
  }

  const zUpPivot = new THREE.Group();
  zUpPivot.add(clone);
  if (zUp) {
    zUpPivot.rotation.x = -Math.PI / 2;
  } else if (flipY) {
    // GeoFS ships exported with +90deg X quaternion have +Z mapped to -Y (keel up); flip 180deg so superstructure rises upright
    zUpPivot.rotation.x = Math.PI;
  }

  const yawPivot = new THREE.Group();
  yawPivot.add(zUpPivot);

  const holder = new THREE.Group();
  holder.add(yawPivot);

  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(zUpPivot);
  let size = new THREE.Vector3();
  box.getSize(size);

  // Align longest horizontal dimension along Z
  if (size.x > size.z * 1.1) {
    yawPivot.rotation.y += Math.PI / 2;
  }
  if (yawFix !== 0) {
    yawPivot.rotation.y += yawFix;
  }

  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(yawPivot);
  box.getSize(size);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetLength / maxDim;
  yawPivot.scale.multiplyScalar(scale);

  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(yawPivot);
  const center = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  yawPivot.position.x -= center.x;
  yawPivot.position.z -= center.z;
  if (sinkRatio > 0) {
    yawPivot.position.y -= box.min.y + size.y * sinkRatio;
  } else {
    yawPivot.position.y -= center.y;
  }

  const panelTex = applyJetPanels ? getJetPanelTexture() : null;
  const tintColor = tintHex ? new THREE.Color(tintHex) : null;
  const navalGray = new THREE.Color('#8e9aa8');

  clone.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const upgraded = mats.map((m) => {
        const cm = m.clone();
        if ('envMapIntensity' in cm) cm.envMapIntensity = 1.65;
        if ('roughness' in cm) cm.roughness = Math.min(cm.roughness ?? 0.45, 0.55);
        if ('metalness' in cm) cm.metalness = Math.max(cm.metalness ?? 0.35, 0.42);
        if (brightenNaval && cm.color) {
          // Ensure naval hulls & superstructures read as crisp haze-gray instead of dark silhouettes
          const lum = cm.color.r * 0.3 + cm.color.g * 0.59 + cm.color.b * 0.11;
          if (lum < 0.32) {
            cm.color.lerp(navalGray, 0.58);
          }
        }
        if (applyJetPanels && panelTex && !cm.map && cm.color) {
          cm.map = panelTex;
          cm.roughness = 0.34;
          cm.metalness = 0.68;
          cm.needsUpdate = true;
        }
        if (tintColor && cm.color) {
          cm.color.lerp(tintColor, 0.25);
        }
        return cm;
      });
      obj.material = Array.isArray(obj.material) ? upgraded : upgraded[0];
    }
  });

  return holder;
}

// Create Detailed Real 3D Fighter Jet (Eurofighter Typhoon GLB + Nav Lights + Under-Wing Missiles + Mach Diamond Burners)
export function createJetModel(spec, isEnemy = false) {
  const group = new THREE.Group();

  // Dual-layer Mach-diamond afterburner plumes (outer amber + inner blue-white core)
  const outerBurnerMat = new THREE.MeshBasicMaterial({
    color: isEnemy ? '#ff4d2e' : '#ff9f2e',
    transparent: true,
    opacity: 0.85
  });
  const innerBurnerMat = new THREE.MeshBasicMaterial({
    color: isEnemy ? '#ffd166' : '#d6f2ff'
  });

  const outerGeo = new THREE.ConeGeometry(0.36, 3.4, 10);
  outerGeo.rotateX(Math.PI / 2);
  const innerGeo = new THREE.ConeGeometry(0.2, 2.1, 8);
  innerGeo.rotateX(Math.PI / 2);

  const burners = [];
  for (const sx of [-0.46, 0.46]) {
    const outer = new THREE.Mesh(outerGeo, outerBurnerMat);
    outer.position.set(sx, -0.08, 6.4);
    group.add(outer);

    const inner = new THREE.Mesh(innerGeo, innerBurnerMat);
    inner.position.set(sx, -0.08, 5.8);
    group.add(inner);
    burners.push(outer, inner);
  }
  group.userData.burners = burners;

  // Wingtip aviation navigation lights (Port Red, Starboard Green, Dorsal White Strobe)
  const navGeo = new THREE.SphereGeometry(0.14, 6, 6);
  const portLight = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  portLight.position.set(-4.65, -0.15, 2.6);
  const stbdLight = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: '#34c759' }));
  stbdLight.position.set(4.65, -0.15, 2.6);
  const tailStrobe = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  tailStrobe.position.set(0, 2.35, 4.1);
  group.add(portLight, stbdLight, tailStrobe);

  // Under-wing AIM-120 ordnance rails & missiles
  const missileBodyGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6);
  missileBodyGeo.rotateX(Math.PI / 2);
  const missileMat = new THREE.MeshStandardMaterial({ color: '#dce4ee', metalness: 0.55, roughness: 0.32 });
  const warheadMat = new THREE.MeshStandardMaterial({ color: '#e0a136', metalness: 0.4, roughness: 0.4 });
  for (const wx of [-2.4, -3.4, 2.4, 3.4]) {
    const m = new THREE.Mesh(missileBodyGeo, missileMat);
    m.position.set(wx, -0.45, 1.3);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.45, 6), warheadMat);
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(wx, -0.45, -0.15);
    group.add(m, tip);
  }

  const tint = isEnemy ? '#a6343a' : (spec?.id === 'lightning' ? '#4a5568' : null);

  loadGLBOnce('assets/models/fighter.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 13.5, {
        zUp: true,
        tintHex: tint,
        yawFix: 0,
        hideGear: true,
        applyJetPanels: true
      });
      group.add(normalized);
    })
    .catch(() => {
      const fb = new THREE.Mesh(
        new THREE.ConeGeometry(1.1, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#9aa6b5', metalness: 0.7, roughness: 0.3 })
      );
      fb.rotation.x = -Math.PI / 2;
      group.add(fb);
    });

  return group;
}

// Create real 3D USS Carl Vinson (CVN-70) Nimitz-class Aircraft Carrier
export function createCarrierModel() {
  const group = new THREE.Group();

  loadGLBOnce('assets/models/carrier.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 230, {
        zUp: false,
        sinkRatio: 0.14,
        hideWake: true,
        brightenNaval: true
      });
      group.add(normalized);
    })
    .catch(() => {
      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(40, 14, 210),
        new THREE.MeshStandardMaterial({ color: '#707d8c', metalness: 0.55, roughness: 0.45 })
      );
      fb.position.y = 6;
      group.add(fb);
    });

  return group;
}

// Create real 3D Enemy Warships (CG-57 Ticonderoga Aegis Cruiser, LPD-17 Warship, Foch Rival Carrier)
export function createEnemyShipModel(spec) {
  const group = new THREE.Group();

  let url = 'assets/models/cruiser.glb';
  let targetLen = 105;
  let zUp = false; // cruiser.glb & warship.glb already have internal +90deg X rotation (Y-up!)

  if (spec.id === 'carrier') {
    url = 'assets/models/rival_carrier.glb';
    targetLen = 195;
    zUp = false;
  } else if (spec.id === 'battleship') {
    url = 'assets/models/cruiser.glb';
    targetLen = 155;
  } else if (spec.id === 'cruiser' || spec.id === 'destroyer') {
    url = 'assets/models/cruiser.glb';
    targetLen = spec.id === 'cruiser' ? 128 : 112;
  } else if (spec.id === 'frigate') {
    url = 'assets/models/warship.glb';
    targetLen = 98;
  } else if (spec.id === 'patrol') {
    url = 'assets/models/cruiser.glb';
    targetLen = 86;
  }

  // Hostile target radar diamond marker floating cleanly above mast
  const beacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(2.2, 0),
    new THREE.MeshBasicMaterial({ color: '#ff4d4f' })
  );
  beacon.position.set(0, targetLen * 0.34, 0);
  group.add(beacon);

  loadGLBOnce(url)
    .then((raw) => {
      const normalized = normalizeAsset(raw, targetLen, {
        zUp,
        flipY: false,
        sinkRatio: 0.06,
        hideWake: true,
        brightenNaval: true,
        tintHex: '#7a6870'
      });
      group.add(normalized);
    })
    .catch(() => {
      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(16, 12, targetLen),
        new THREE.MeshStandardMaterial({ color: '#6b7582', metalness: 0.55, roughness: 0.45 })
      );
      fb.position.y = 5;
      group.add(fb);
    });

  return group;
}

// Create real 3D AIM-120 Missile mesh
export function createMissileModel() {
  const group = new THREE.Group();
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 6, 6),
    new THREE.MeshBasicMaterial({ color: '#ffae33' })
  );
  glow.position.z = 2.6;
  group.add(glow);

  loadGLBOnce('assets/models/missile.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 5.4, { zUp: false });
      group.add(normalized);
    })
    .catch(() => {});

  return group;
}

// Iron Wake 3D — Real Military GLB Model Loader & PBR Asset Pipeline
// Models: Eurofighter Typhoon FGR4, USS Carl Vinson (CVN-70), CG-57 Aegis Cruiser,
// LPD-17 Warship, Foch Rival Carrier, AIM-120 AMRAAM Missile.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const glbCache = new Map();

// Procedural PMREM environment cubemap for crisp PBR metallic reflections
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
        vec3 zenith = vec3(0.11, 0.22, 0.38);
        vec3 horizon = vec3(0.58, 0.66, 0.74);
        vec3 sea = vec3(0.05, 0.11, 0.18);
        vec3 col = h > 0.0 ? mix(horizon, zenith, pow(h, 0.55)) : mix(horizon * 0.45, sea, pow(-h, 0.4));
        vec3 sunDir = normalize(vec3(0.45, 0.28, -0.84));
        float sun = pow(max(dot(normalize(vDir), sunDir), 0.0), 48.0);
        col += vec3(1.0, 0.82, 0.55) * sun * 2.2;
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

// Auto-orient a loaded GLB so Y is up and -Z is forward, then scale to targetLength
function normalizeAsset(rawScene, targetLength, { sinkRatio = 0.0, tintHex = null, yawFix = 0, hideGear = false, hideWake = false } = {}) {
  const clone = rawScene.clone(true);

  // Strip baked wake planes (which bloat bounding boxes 5x) and optional landing gear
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

  // Separate pivots so Z-up -> Y-up rotation never gimbal-mixes with Y yaw rotation
  const zUpPivot = new THREE.Group();
  zUpPivot.add(clone);

  const yawPivot = new THREE.Group();
  yawPivot.add(zUpPivot);

  const holder = new THREE.Group();
  holder.add(yawPivot);

  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(clone);
  let size = new THREE.Vector3();
  box.getSize(size);

  // If Z is clearly the smallest axis (Z-up export), rotate -90 deg around X on inner pivot
  if (size.z < size.y * 0.65 && size.z < size.x * 0.65) {
    zUpPivot.rotation.x = -Math.PI / 2;
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(zUpPivot);
    box.getSize(size);
  }

  // Ensure longest horizontal axis runs along Z (-Z forward) on outer yawPivot
  if (size.x > size.z * 1.15) {
    yawPivot.rotation.y += Math.PI / 2;
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(yawPivot);
    box.getSize(size);
  }

  if (yawFix !== 0) {
    yawPivot.rotation.y += yawFix;
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(yawPivot);
    box.getSize(size);
  }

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
    // Sit hull cleanly on waterline
    yawPivot.position.y -= box.min.y + size.y * sinkRatio;
  } else {
    yawPivot.position.y -= center.y;
  }

  // Enhance PBR response for crisp metallic speculars & optional faction tint
  const tintColor = tintHex ? new THREE.Color(tintHex) : null;
  clone.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const upgraded = mats.map((m) => {
        const cm = m.clone();
        if ('envMapIntensity' in cm) cm.envMapIntensity = 1.45;
        if ('roughness' in cm && cm.roughness > 0.72) cm.roughness = 0.52;
        if ('metalness' in cm && cm.metalness < 0.25) cm.metalness = 0.38;
        if (tintColor && cm.color) {
          cm.color.lerp(tintColor, 0.24);
        }
        return cm;
      });
      obj.material = Array.isArray(obj.material) ? upgraded : upgraded[0];
    }
  });

  return holder;
}

// Create real 3D Fighter Jet (async swaps in Eurofighter Typhoon GLB with afterburner plumes)
export function createJetModel(spec, isEnemy = false) {
  const group = new THREE.Group();
  const burnerMat = new THREE.MeshBasicMaterial({
    color: isEnemy ? '#ff5733' : '#ffaa33'
  });
  const plumeGeo = new THREE.ConeGeometry(0.32, 3.0, 10);
  plumeGeo.rotateX(Math.PI / 2);

  const burners = [];
  for (const sx of [-0.46, 0.46]) {
    const plume = new THREE.Mesh(plumeGeo, burnerMat);
    plume.position.set(sx, -0.1, 6.2);
    group.add(plume);
    burners.push(plume);
  }
  group.userData.burners = burners;

  const tint = isEnemy ? '#8a2b30' : (spec?.id === 'lightning' ? '#2c3440' : null);

  loadGLBOnce('assets/models/fighter.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 13.0, { tintHex: tint, yawFix: 0, hideGear: true });
      group.add(normalized);
    })
    .catch(() => {
      // Minimal fallback if GLB fails
      const fb = new THREE.Mesh(
        new THREE.ConeGeometry(1.1, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#6c7785', metalness: 0.7, roughness: 0.3 })
      );
      fb.rotation.x = -Math.PI / 2;
      group.add(fb);
    });

  return group;
}

// Create real 3D USS Carl Vinson Nimitz-class Aircraft Carrier
export function createCarrierModel() {
  const group = new THREE.Group();

  loadGLBOnce('assets/models/carrier.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 210, { sinkRatio: 0.08, hideWake: true });
      group.add(normalized);
    })
    .catch(() => {
      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(34, 12, 160),
        new THREE.MeshStandardMaterial({ color: '#323a45', metalness: 0.6, roughness: 0.45 })
      );
      fb.position.y = 5;
      group.add(fb);
    });

  return group;
}

// Create real 3D Enemy Warships (CG-57 Aegis Cruiser, LPD-17 Warship, Foch Rival Carrier)
export function createEnemyShipModel(spec) {
  const group = new THREE.Group();

  let url = 'assets/models/cruiser.glb';
  let targetLen = 92;
  if (spec.id === 'carrier') {
    url = 'assets/models/rival_carrier.glb';
    targetLen = 175;
  } else if (spec.id === 'battleship') {
    url = 'assets/models/cruiser.glb';
    targetLen = 148;
  } else if (spec.id === 'cruiser' || spec.id === 'destroyer') {
    url = 'assets/models/cruiser.glb';
    targetLen = spec.id === 'cruiser' ? 122 : 106;
  } else if (spec.id === 'frigate') {
    url = 'assets/models/warship.glb';
    targetLen = 92;
  } else if (spec.id === 'patrol') {
    url = 'assets/models/cruiser.glb';
    targetLen = 76;
  }

  // Subtle hostile radar marker beacon above mast for long-range target spotting
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#e5484d' })
  );
  beacon.position.set(0, targetLen * 0.34, 0);
  group.add(beacon);

  loadGLBOnce(url)
    .then((raw) => {
      const normalized = normalizeAsset(raw, targetLen, { sinkRatio: 0.08, tintHex: '#5a363c', hideWake: true });
      group.add(normalized);
    })
    .catch(() => {
      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(14, 10, targetLen),
        new THREE.MeshStandardMaterial({ color: '#3a2d33', metalness: 0.65, roughness: 0.4 })
      );
      fb.position.y = 4;
      group.add(fb);
    });

  return group;
}

// Create real 3D AIM-120 Missile mesh
export function createMissileModel() {
  const group = new THREE.Group();
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(0.45, 6, 6),
    new THREE.MeshBasicMaterial({ color: '#ffae33' })
  );
  glow.position.z = 2.6;
  group.add(glow);

  loadGLBOnce('assets/models/missile.glb')
    .then((raw) => {
      const normalized = normalizeAsset(raw, 5.2);
      group.add(normalized);
    })
    .catch(() => {});

  return group;
}

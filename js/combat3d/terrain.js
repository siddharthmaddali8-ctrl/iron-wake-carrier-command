// Iron Wake 3D — Colorful Ridged Multifractal Canyon Terrain with Procedural Rock Strata PBR

import * as THREE from 'three';

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uz = fz * fz * (3.0 - 2.0 * fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

// Ridged multifractal noise (sharp dramatic canyon ridges & peaks)
export function ridgedFBM(x, z, octaves = 5) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  let weight = 1.0;

  for (let i = 0; i < octaves; i++) {
    let n = noise2D(x * freq, z * freq) * 2.0 - 1.0;
    n = 1.0 - Math.abs(n);
    n = n * n * weight;
    weight = Math.max(0.2, Math.min(1.0, n * 1.8));
    sum += n * amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum;
}

export function canyonCenterX(z) {
  return Math.sin(z * 0.0022) * 260 + Math.cos(z * 0.0011) * 140;
}

export function getTerrainHeight(x, z) {
  const centerX = canyonCenterX(z);
  const distFromChannel = Math.abs(x - centerX);

  const southOpen = Math.max(0, (z - 340) / 360);
  const northOpen = Math.max(0, (-760 - z) / 380);
  const channelHalfWidth = 175 + southOpen * 520 + northOpen * 460;

  // Flat harbor shelf on the east side for the procedural city
  const cityDist = Math.hypot((x - (centerX + 340)) * 0.9, (z - 60) * 0.65);
  if (cityDist < 190) {
    const t = Math.max(0, Math.min(1, (cityDist - 125) / 65));
    const shelf = 8.5 * (1 - t) + ridgedFBM(x * 0.0024, z * 0.0024, 4) * 120 * t;
    return shelf;
  }

  const wallFactor = Math.max(0, Math.min(1, (distFromChannel - channelHalfWidth) / 260));
  const smoothWall = wallFactor * wallFactor * (3 - 2 * wallFactor);

  if (smoothWall <= 0.001) {
    return -18;
  }

  const ridge = ridgedFBM(x * 0.0022, z * 0.0022, 5);
  const detail = ridgedFBM(x * 0.009 + 13.7, z * 0.009 - 4.2, 3) * 18;
  return (ridge * 225 + detail) * smoothWall - (1 - smoothWall) * 16;
}

// Procedural rock strata & micro-detail canvas texture
function createRockStrataTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#d4d4d4';
  ctx.fillRect(0, 0, 512, 512);

  // Sedimentary cliff strata bands
  for (let y = 0; y < 512; y += 6) {
    const shade = 182 + Math.floor(Math.sin(y * 0.14) * 28 + Math.cos(y * 0.05) * 18);
    ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 10})`;
    ctx.fillRect(0, y, 512, 6);
  }

  // Craggy rock fracture grain
  for (let i = 0; i < 900; i++) {
    const x = (i * 97) % 512;
    const y = (i * 193) % 512;
    const w = 6 + (i % 24);
    const h = 3 + (i % 9);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(60,55,48,0.16)' : 'rgba(255,248,236,0.12)';
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRidgedTerrain() {
  const size = 2600;
  const segs = 180;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getTerrainHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  // Biome-rich slope & elevation coloring (coastal sand, emerald meadows, warm terracotta/sandstone cliffs, alpine snow)
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  const cShore = new THREE.Color('#b09a78');   // Warm sunlit coastal sand/limestone
  const cForest = new THREE.Color('#3e6e3e');  // Lush emerald coastal pine slope
  const cMeadow = new THREE.Color('#5a8048');  // Sunlit highland grass
  const cCliff = new THREE.Color('#8a6b52');   // Warm ochre/sandstone canyon wall
  const cGranite = new THREE.Color('#6b737e'); // High alpine granite
  const cSnow = new THREE.Color('#dce5ee');    // Sunlit ridge snow caps
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const slope = 1.0 - Math.max(0, norm.getY(i)); // 0 = flat, 1 = vertical cliff
    const nVar = noise2D(x * 0.015, z * 0.015);

    if (y < 5.5) {
      tmp.copy(cShore);
    } else if (y < 78) {
      tmp.copy(cForest).lerp(cMeadow, nVar * 0.65);
      // Steep slopes expose warm sandstone/terracotta cliff rock
      tmp.lerp(cCliff, Math.min(1, slope * 2.2));
    } else if (y < 142) {
      tmp.copy(cCliff).lerp(cGranite, Math.min(1, (y - 78) / 58));
      if (slope < 0.32) tmp.lerp(cForest, (0.32 - slope) * 1.4);
    } else {
      tmp.copy(cGranite).lerp(cSnow, Math.min(1, (y - 142) / 52));
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const rockTex = createRockStrataTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: rockTex,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

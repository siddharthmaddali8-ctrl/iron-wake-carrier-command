// Iron Wake 3D — Ridged Multifractal Canyon Terrain Generator

import * as THREE from 'three';

// Deterministic hash & 2D value noise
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

// Ridged multifractal noise (sharp canyon peaks & dramatic ridges)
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

// Winding sea canyon centerline x(z) so the player can weave through cliffs
export function canyonCenterX(z) {
  return Math.sin(z * 0.0022) * 260 + Math.cos(z * 0.0011) * 140;
}

// World height query (y = 0 is sea level)
export function getTerrainHeight(x, z) {
  // Keep open ocean bay near the carrier spawn (z > 420) and enemy fleet bay (z < -720)
  const centerX = canyonCenterX(z);
  const distFromChannel = Math.abs(x - centerX);

  // Channel width widens into open sea at carrier end and enemy bay end
  const southOpen = Math.max(0, (z - 340) / 360);
  const northOpen = Math.max(0, (-760 - z) / 380);
  const channelHalfWidth = 175 + southOpen * 520 + northOpen * 460;

  // Flat harbor shelf on the east side near z in [-140, 260] for the procedural city
  const cityDist = Math.hypot((x - (centerX + 340)) * 0.9, (z - 60) * 0.65);
  if (cityDist < 190) {
    const t = Math.max(0, Math.min(1, (cityDist - 125) / 65));
    const shelf = 8.5 * (1 - t) + ridgedFBM(x * 0.0024, z * 0.0024, 4) * 120 * t;
    return shelf;
  }

  // Smooth canyon wall rise outside channel
  const wallFactor = Math.max(0, Math.min(1, (distFromChannel - channelHalfWidth) / 260));
  const smoothWall = wallFactor * wallFactor * (3 - 2 * wallFactor);

  if (smoothWall <= 0.001) {
    return -18; // Deep seabed
  }

  const ridge = ridgedFBM(x * 0.0022, z * 0.0022, 5);
  const detail = ridgedFBM(x * 0.009 + 13.7, z * 0.009 - 4.2, 3) * 18;
  const peakHeight = (ridge * 225 + detail) * smoothWall - (1 - smoothWall) * 16;

  return peakHeight;
}

export function createRidgedTerrain() {
  const size = 2600;
  const segs = 180;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color('#4a463d');
  const cRock = new THREE.Color('#2d3138');
  const cMoss = new THREE.Color('#273b2c');
  const cPeak = new THREE.Color('#6f747e');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    if (y < 3) {
      tmp.copy(cSand);
    } else if (y < 42) {
      tmp.copy(cRock).lerp(cMoss, Math.min(1, (y - 3) / 36) * 0.72);
    } else if (y < 120) {
      tmp.copy(cMoss).lerp(cRock, Math.min(1, (y - 42) / 65));
    } else {
      tmp.copy(cRock).lerp(cPeak, Math.min(1, (y - 120) / 85));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.06,
    flatShading: false
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

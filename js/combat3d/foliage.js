// Iron Wake 3D — Organic Multi-Tiered Procedural Conifer & Coastal Forest (Instanced PBR)

import * as THREE from 'three';
import { canyonCenterX, getTerrainHeight } from './terrain.js';

// Procedural pine-needle foliage texture for organic needle grain (eliminates flat plastic cone look)
function createNeedleTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#2d442b';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 1400; i++) {
    const x = (i * 73) % 256;
    const y = (i * 139) % 256;
    const len = 6 + (i % 10);
    const ang = ((i % 12) - 6) * 0.14;
    ctx.strokeStyle = i % 3 === 0
      ? 'rgba(72, 108, 62, 0.75)'
      : (i % 3 === 1 ? 'rgba(26, 44, 24, 0.8)' : 'rgba(98, 128, 76, 0.5)');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(ang) * len, y + Math.cos(ang) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Create an organic jagged pine-bough tier geometry (not a smooth geometric cone)
function createOrganicBoughGeo(radius, height, yOffset, seedOffset) {
  const geo = new THREE.ConeGeometry(radius, height, 9, 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.15) {
      const ang = Math.atan2(z, x);
      // Irregular branch lobes & droop
      const lobe = 1.0 + Math.sin(ang * 4.0 + seedOffset) * 0.22 + Math.cos(ang * 7.0 - seedOffset) * 0.14;
      const droop = (y < 0) ? -0.45 * lobe : 0;
      pos.setXYZ(i, x * lobe, y + droop, z * lobe);
    }
  }
  geo.translate(0, yOffset, 0);
  geo.computeVertexNormals();
  return geo;
}

export function createProceduralFoliage() {
  const group = new THREE.Group();
  const maxTrees = 1800;
  const placements = [];

  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let attempt = 0; attempt < 9500 && placements.length < maxTrees; attempt++) {
    const z = -950 + rand() * 1700;
    const cx = canyonCenterX(z);
    const side = rand() > 0.5 ? 1 : -1;
    // Keep trees slightly back from immediate cliff lip so they frame the canyon naturally
    const x = cx + side * (195 + rand() * 520);
    const y = getTerrainHeight(x, z);

    if (y < 9 || y > 118) continue;
    // Skip procedural city concrete shelf
    if (x > cx + 185 && x < cx + 525 && z > -150 && z < 265 && y < 20) continue;

    const hdx = getTerrainHeight(x + 8, z) - y;
    const hdz = getTerrainHeight(x, z + 8) - y;
    if (Math.hypot(hdx, hdz) > 9.0) continue;

    placements.push({
      x,
      y,
      z,
      scale: 0.95 + rand() * 1.15,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.08,
      tiltZ: (rand() - 0.5) * 0.08
    });
  }

  const needleTex = createNeedleTexture();

  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.65, 5.4, 6);
  trunkGeo.translate(0, 2.7, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: '#4a3628',
    roughness: 0.94,
    metalness: 0.0
  });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);

  // 4 overlapping organic bough tiers for realistic Pacific-Northwest conifer silhouettes
  const tier1Geo = createOrganicBoughGeo(3.8, 4.4, 5.0, 0.5);
  const tier2Geo = createOrganicBoughGeo(3.1, 4.2, 7.6, 1.9);
  const tier3Geo = createOrganicBoughGeo(2.3, 3.8, 10.0, 3.4);
  const tier4Geo = createOrganicBoughGeo(1.4, 3.2, 12.2, 5.1);

  const boughMat = new THREE.MeshStandardMaterial({
    map: needleTex,
    color: '#c8d6c4',
    roughness: 0.88,
    metalness: 0.02
  });

  const t1 = new THREE.InstancedMesh(tier1Geo, boughMat, placements.length);
  const t2 = new THREE.InstancedMesh(tier2Geo, boughMat, placements.length);
  const t3 = new THREE.InstancedMesh(tier3Geo, boughMat, placements.length);
  const t4 = new THREE.InstancedMesh(tier4Geo, boughMat, placements.length);

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  placements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y - 0.9, p.z);
    dummy.rotation.set(p.tiltX, p.rotY, p.tiltZ);
    dummy.scale.set(p.scale, p.scale * (0.88 + (idx % 5) * 0.07), p.scale);
    dummy.updateMatrix();

    trunks.setMatrixAt(idx, dummy.matrix);
    t1.setMatrixAt(idx, dummy.matrix);
    t2.setMatrixAt(idx, dummy.matrix);
    t3.setMatrixAt(idx, dummy.matrix);
    t4.setMatrixAt(idx, dummy.matrix);

    // Subtle natural spruce/cedar color variation
    const hue = 0.29 + (idx % 7) * 0.012;
    const sat = 0.26 + (idx % 4) * 0.04;
    const lit = 0.58 + (idx % 5) * 0.06;
    tint.setHSL(hue, sat, lit);
    t1.setColorAt(idx, tint);
    t2.setColorAt(idx, tint);
    tint.offsetHSL(-0.01, 0.02, 0.06);
    t3.setColorAt(idx, tint);
    t4.setColorAt(idx, tint);
  });

  for (const m of [trunks, t1, t2, t3, t4]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  group.add(trunks, t1, t2, t3, t4);
  return group;
}

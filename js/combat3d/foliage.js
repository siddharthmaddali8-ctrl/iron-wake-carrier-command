// Iron Wake 3D — Procedural Instanced Foliage on Canyon Ridges

import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

export function createProceduralFoliage() {
  const group = new THREE.Group();
  const maxTrees = 750;
  const placements = [];

  // Deterministic pseudo-random scatter across canyon slopes & plateaus
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let attempt = 0; attempt < 4200 && placements.length < maxTrees; attempt++) {
    const x = (rand() - 0.5) * 2100;
    const z = (rand() - 0.5) * 2100;
    const y = getTerrainHeight(x, z);

    // Grow on mid-elevation coastal ridges, not underwater, not on flat city concrete, not on bare alpine peaks
    if (y < 11 || y > 96) continue;
    // Skip city harbor plateau
    if (x > 160 && x < 560 && z > -140 && z < 260 && y < 16) continue;

    // Slope check
    const hdx = getTerrainHeight(x + 8, z) - y;
    const hdz = getTerrainHeight(x, z + 8) - y;
    if (Math.hypot(hdx, hdz) > 7.5) continue;

    placements.push({
      x,
      y,
      z,
      scale: 0.75 + rand() * 1.15,
      rotY: rand() * Math.PI * 2
    });
  }

  // Instanced trunks
  const trunkGeo = new THREE.CylinderGeometry(0.45, 0.75, 4.5, 5);
  trunkGeo.translate(0, 2.25, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: '#3c2e22',
    roughness: 0.92,
    metalness: 0.02
  });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);

  // Instanced lower canopy cone
  const cone1Geo = new THREE.ConeGeometry(3.4, 7.5, 6);
  cone1Geo.translate(0, 6.2, 0);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: '#1f3b28',
    roughness: 0.85,
    metalness: 0.04
  });
  const cones1 = new THREE.InstancedMesh(cone1Geo, foliageMat, placements.length);

  // Instanced upper crown cone
  const cone2Geo = new THREE.ConeGeometry(2.3, 6.0, 6);
  cone2Geo.translate(0, 10.2, 0);
  const foliageTopMat = new THREE.MeshStandardMaterial({
    color: '#294c34',
    roughness: 0.82,
    metalness: 0.04
  });
  const cones2 = new THREE.InstancedMesh(cone2Geo, foliageTopMat, placements.length);

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  placements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y - 0.5, p.z);
    dummy.rotation.set(0, p.rotY, 0);
    dummy.scale.set(p.scale, p.scale * (0.9 + (idx % 5) * 0.06), p.scale);
    dummy.updateMatrix();

    trunks.setMatrixAt(idx, dummy.matrix);
    cones1.setMatrixAt(idx, dummy.matrix);
    cones2.setMatrixAt(idx, dummy.matrix);

    tint.setHSL(0.36 + (idx % 7) * 0.008, 0.34, 0.16 + (idx % 4) * 0.025);
    cones1.setColorAt(idx, tint);
    tint.offsetHSL(0, 0.03, 0.04);
    cones2.setColorAt(idx, tint);
  });

  trunks.instanceMatrix.needsUpdate = true;
  cones1.instanceMatrix.needsUpdate = true;
  cones2.instanceMatrix.needsUpdate = true;
  if (cones1.instanceColor) cones1.instanceColor.needsUpdate = true;
  if (cones2.instanceColor) cones2.instanceColor.needsUpdate = true;

  group.add(trunks, cones1, cones2);
  return group;
}

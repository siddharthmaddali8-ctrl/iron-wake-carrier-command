// Iron Wake 3D — Procedural Coastal Naval Port City (Instanced PBR)

import * as THREE from 'three';
import { canyonCenterX, getTerrainHeight } from './terrain.js';

function createWindowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#181e28';
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 8; y < 248; y += 14) {
    for (let x = 8; x < 120; x += 14) {
      const lit = Math.random() > 0.42;
      ctx.fillStyle = lit
        ? (Math.random() > 0.25 ? '#e6c587' : '#9cc8e8')
        : '#0e131a';
      ctx.fillRect(x, y, 8, 8);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createProceduralCity() {
  const group = new THREE.Group();
  const centerX = canyonCenterX(60) + 340;
  const centerZ = 60;

  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const buildings = [];
  const beacons = [];

  // Grid blocks with avenues along the harbor shelf
  for (let gx = -5; gx <= 5; gx++) {
    for (let gz = -7; gz <= 7; gz++) {
      const x = centerX + gx * 24 + (rand() - 0.5) * 4;
      const z = centerZ + gz * 24 + (rand() - 0.5) * 4;
      const dist = Math.hypot((x - centerX) * 0.9, (z - centerZ) * 0.65);
      if (dist > 132) continue;
      const y = getTerrainHeight(x, z);
      if (y < 2.5 || y > 22) continue;

      // Taller towers toward downtown core, lower warehouses near docks
      const coreFactor = Math.max(0.2, 1 - dist / 145);
      const w = 10 + rand() * 10;
      const d = 10 + rand() * 10;
      const h = 14 + Math.pow(rand(), 1.35) * 88 * coreFactor;

      buildings.push({ x, y, z, w, h, d });
      if (h > 52) {
        beacons.push({ x, y: y + h + 2.5, z });
      }
    }
  }

  // PBR Glass/Concrete Skyscrapers (Instanced)
  const winTex = createWindowTexture();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);

  const bldMat = new THREE.MeshStandardMaterial({
    color: '#8894a8',
    map: winTex,
    emissive: '#d8a855',
    emissiveMap: winTex,
    emissiveIntensity: 0.55,
    roughness: 0.32,
    metalness: 0.65
  });

  const mesh = new THREE.InstancedMesh(boxGeo, bldMat, buildings.length);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  buildings.forEach((b, i) => {
    dummy.position.set(b.x, b.y - 1.5, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);

    const shade = 0.72 + (i % 5) * 0.07;
    col.setRGB(shade * 0.92, shade * 0.96, shade);
    mesh.setColorAt(i, col);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  group.add(mesh);

  // Rooftop aviation warning beacons
  if (beacons.length > 0) {
    const beaconGeo = new THREE.SphereGeometry(1.1, 6, 6);
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#ff4d4f' });
    const beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, beacons.length);
    beacons.forEach((bc, i) => {
      dummy.position.set(bc.x, bc.y, bc.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconMesh.setMatrixAt(i, dummy.matrix);
    });
    beaconMesh.instanceMatrix.needsUpdate = true;
    group.add(beaconMesh);
  }

  // Harbor concrete seawall & piers jutting into the channel
  const pierGeo = new THREE.BoxGeometry(46, 3.2, 12);
  const pierMat = new THREE.MeshStandardMaterial({
    color: '#3a414d',
    roughness: 0.85,
    metalness: 0.15
  });
  for (let p = -2; p <= 2; p++) {
    const pier = new THREE.Mesh(pierGeo, pierMat);
    pier.position.set(centerX - 135, 1.8, centerZ + p * 44);
    group.add(pier);
  }

  return group;
}

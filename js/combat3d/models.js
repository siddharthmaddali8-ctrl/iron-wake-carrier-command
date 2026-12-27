// Iron Wake 3D — PBR Environment, Fighter Jets, Carrier & Enemy Warships

import * as THREE from 'three';

// Procedural PMREM environment cubemap for crisp PBR metallic reflections
export function createPBREnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  // Sky-to-ocean gradient dome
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

// Detailed multi-part PBR Fighter Jet
export function createJetModel(spec, isEnemy = false) {
  const group = new THREE.Group();

  const hullColor = isEnemy ? '#4a262c' : (spec?.id === 'lightning' ? '#2c323b' : '#6c7785');
  const accentColor = isEnemy ? '#e5484d' : (spec?.color || '#e0a136');

  const bodyMat = new THREE.MeshStandardMaterial({
    color: hullColor,
    metalness: 0.74,
    roughness: 0.28,
    envMapIntensity: 1.35
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    metalness: 0.6,
    roughness: 0.35,
    envMapIntensity: 1.2
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: '#0c1a26',
    metalness: 0.18,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.8
  });

  const burnerMat = new THREE.MeshBasicMaterial({
    color: isEnemy ? '#ff5733' : '#ffaa33'
  });

  // Main fuselage (points along -Z forward)
  const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.95, 9.2, 8), bodyMat);
  fuselage.rotation.x = -Math.PI / 2;
  fuselage.scale.set(1.1, 1.0, 0.65);
  group.add(fuselage);

  // Rear engine housing
  const rear = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 3.8), bodyMat);
  rear.position.set(0, -0.05, 2.1);
  group.add(rear);

  // Swept main wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, -1.8);
  wingShape.lineTo(5.6, 1.6);
  wingShape.lineTo(5.6, 2.7);
  wingShape.lineTo(0, 1.8);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.16, bevelEnabled: false });
  wingGeo.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeo, bodyMat);
  rightWing.position.set(0.3, 0.05, 0.2);
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  leftWing.position.x = -0.3;
  group.add(leftWing);

  // Horizontal stabilizers
  const stabGeo = new THREE.BoxGeometry(4.4, 0.12, 1.3);
  const stab = new THREE.Mesh(stabGeo, bodyMat);
  stab.position.set(0, 0.05, 3.6);
  group.add(stab);

  // Twin canted vertical tail fins
  const finGeo = new THREE.BoxGeometry(0.14, 1.65, 1.7);
  const finL = new THREE.Mesh(finGeo, trimMat);
  finL.position.set(-0.9, 0.85, 3.1);
  finL.rotation.z = 0.28;
  group.add(finL);

  const finR = new THREE.Mesh(finGeo, trimMat);
  finR.position.set(0.9, 0.85, 3.1);
  finR.rotation.z = -0.28;
  group.add(finR);

  // Glass clearcoat cockpit canopy
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.72, 12, 10), canopyMat);
  canopy.scale.set(0.82, 0.65, 2.35);
  canopy.position.set(0, 0.48, -1.2);
  group.add(canopy);

  // Twin afterburner nozzles + glowing inner plumes
  const nozzleGeo = new THREE.CylinderGeometry(0.34, 0.42, 0.9, 8);
  nozzleGeo.rotateX(Math.PI / 2);
  const plumeGeo = new THREE.ConeGeometry(0.3, 2.6, 8);
  plumeGeo.rotateX(Math.PI / 2);

  const burners = [];
  for (const sx of [-0.52, 0.52]) {
    const noz = new THREE.Mesh(nozzleGeo, new THREE.MeshStandardMaterial({ color: '#1b1f26', metalness: 0.9, roughness: 0.25 }));
    noz.position.set(sx, -0.05, 4.15);
    group.add(noz);

    const plume = new THREE.Mesh(plumeGeo, burnerMat);
    plume.position.set(sx, -0.05, 5.5);
    group.add(plume);
    burners.push(plume);
  }

  group.userData.burners = burners;
  return group;
}

// Detailed PBR 3D Aircraft Carrier (CVN-41 Resolute)
export function createCarrierModel() {
  const group = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#323a45',
    metalness: 0.65,
    roughness: 0.42,
    envMapIntensity: 1.2
  });

  const deckMat = new THREE.MeshStandardMaterial({
    color: '#252a32',
    metalness: 0.3,
    roughness: 0.72
  });

  const stripeMat = new THREE.MeshBasicMaterial({ color: '#dce2eb' });
  const catMat = new THREE.MeshBasicMaterial({ color: '#e0a136' });

  // Lower armored hull
  const hull = new THREE.Mesh(new THREE.BoxGeometry(28, 10, 126), hullMat);
  hull.position.set(0, 3.5, 0);
  group.add(hull);

  // Flight deck overhang
  const deck = new THREE.Mesh(new THREE.BoxGeometry(36, 1.8, 134), deckMat);
  deck.position.set(0, 9.2, 0);
  group.add(deck);

  // Runway centerline stripes
  for (let z = -54; z <= 54; z += 14) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 7.5), stripeMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(-4, 10.18, z);
    group.add(dash);
  }

  // Forward catapult rails
  for (const cx of [3.5, 9.5]) {
    const rail = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 48), catMat);
    rail.rotation.x = -Math.PI / 2;
    rail.position.set(cx, 10.18, -36);
    group.add(rail);
  }

  // Starboard island tower
  const island = new THREE.Mesh(new THREE.BoxGeometry(8, 18, 22), hullMat);
  island.position.set(13.5, 18, 12);
  group.add(island);

  // Bridge windows
  const bridge = new THREE.Mesh(
    new THREE.BoxGeometry(8.3, 2.4, 14),
    new THREE.MeshPhysicalMaterial({ color: '#0b141e', metalness: 0.2, roughness: 0.08, clearcoat: 1 })
  );
  bridge.position.set(13.5, 22, 10);
  group.add(bridge);

  // Rotating AEGIS radar bar
  const radar = new THREE.Mesh(new THREE.BoxGeometry(7.5, 1.1, 1.2), new THREE.MeshStandardMaterial({ color: '#c4cdd9', metalness: 0.85, roughness: 0.2 }));
  radar.position.set(13.5, 29, 12);
  group.add(radar);
  group.userData.radar = radar;

  return group;
}

// Detailed PBR 3D Enemy Warship
export function createEnemyShipModel(spec) {
  const group = new THREE.Group();
  const scale = spec.size / 18;

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#3a2d33',
    metalness: 0.68,
    roughness: 0.38,
    envMapIntensity: 1.25
  });
  const topMat = new THREE.MeshStandardMaterial({
    color: '#523b42',
    metalness: 0.55,
    roughness: 0.45
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: '#e5484d' });

  const len = 36 * scale;
  const wid = (spec.launchesJets ? 14 : 9.5) * scale;
  const hgt = 5.5 * scale;

  const hull = new THREE.Mesh(new THREE.BoxGeometry(wid, hgt, len), hullMat);
  hull.position.y = hgt * 0.4;
  group.add(hull);

  // Bow wedge
  const bow = new THREE.Mesh(new THREE.ConeGeometry(wid * 0.62, len * 0.28, 4), hullMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, hgt * 0.42, -len * 0.58);
  group.add(bow);

  // Superstructure / Island
  const sup = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.58, hgt * 1.45, len * 0.34), topMat);
  sup.position.set(spec.launchesJets ? wid * 0.26 : 0, hgt * 1.35, len * 0.05);
  group.add(sup);

  // Naval radar mast + red hostile beacon
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, hgt * 1.3, 6), topMat);
  mast.position.set(sup.position.x, hgt * 2.55, sup.position.z);
  group.add(mast);

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.05 * Math.max(0.8, scale * 0.6), 8, 8), beaconMat);
  beacon.position.set(sup.position.x, hgt * 3.25, sup.position.z);
  group.add(beacon);

  return group;
}

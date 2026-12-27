// Iron Wake 3D — Third-Person Fighter Jet & Naval Carrier Combat Engine

import * as THREE from 'three';
import { ENEMY_SHIP_TYPES, JET_CATALOG } from '../data.js';
import { getCarrierStats, getWeather } from '../state.js';
import { audio } from '../audio.js';
import { canyonCenterX, createRidgedTerrain, getTerrainHeight } from './terrain.js';
import { createProceduralFoliage } from './foliage.js';
import { createProceduralCity } from './city.js';
import { createCarrierModel, createEnemyShipModel, createJetModel, createMissileModel, createPBREnvironment } from './models.js';
import { createOceanWaveSpectrum, createRayMarchedVaporCone, createVolumetricCloudSky } from './shaders.js';
import { ParticleSystem3D } from './particles.js';
import { NavalPostFX } from './postfx.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class NavalCombat3DEngine {
  constructor(canvas, state, operation, onBattleEnd, onHudSync) {
    this.canvas = canvas;
    this.state = state;
    this.operation = operation;
    this.onBattleEnd = onBattleEnd;
    this.onHudSync = onHudSync;

    this.stats = getCarrierStats(state);
    this.weather = getWeather(operation.weather);

    this.time = 0;
    this.ended = false;
    this.hudSyncTimer = 0;
    this.nextId = 1;

    // Input state
    this.keys = new Set();
    this.firingCannon = false;

    // Renderer
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(
      this.weather.fogAlpha > 0.2 ? '#4d5c6d' : '#1b2836',
      0.00038 + this.weather.fogAlpha * 0.00095
    );

    this.camera = new THREE.PerspectiveCamera(64, w / h, 1.0, 3400);
    // Golden-hour cross-lighting so mountain faces, foliage, Nimitz carrier, and jets are richly illuminated
    this.sunDir = new THREE.Vector3(0.65, 0.44, 0.62).normalize();

    // PBR Environment & Lighting
    this.envRT = createPBREnvironment(this.renderer);
    this.scene.environment = this.envRT.texture;

    const sunLight = new THREE.DirectionalLight('#ffe4bc', 3.4);
    sunLight.position.copy(this.sunDir).multiplyScalar(800);
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight('#8ec5fc', 1.25);
    rimLight.position.set(-500, 320, -600);
    this.scene.add(rimLight);

    const hemiLight = new THREE.HemisphereLight('#a8d0f0', '#2b3e30', 1.45);
    this.scene.add(hemiLight);

    // 1. Volumetric Clouds Sky Dome
    this.skyDome = createVolumetricCloudSky(this.sunDir, this.weather);
    this.scene.add(this.skyDome);

    // 2. Ocean Wave Spectrum
    this.ocean = createOceanWaveSpectrum(this.sunDir, this.weather);
    this.scene.add(this.ocean);

    // 3. Ridged Multifractal Canyon Terrain
    this.terrain = createRidgedTerrain();
    this.scene.add(this.terrain);

    // 4. Procedural Foliage on Canyon Ridges
    this.foliage = createProceduralFoliage();
    this.scene.add(this.foliage);

    // 5. Procedural Coastal Port City
    this.city = createProceduralCity();
    this.scene.add(this.city);

    // 6. GPU Particle Simulation
    this.particles = new ParticleSystem3D(this.scene, 1600);

    // 7. Multi-pass PostFX (SSR + God Rays + Anamorphic Lens)
    const dpr = this.renderer.getPixelRatio();
    this.postFX = new NavalPostFX(this.renderer, Math.floor(w * dpr), Math.floor(h * dpr));

    // Carrier state & 3D USS Carl Vinson Nimitz positioned right below your launch path
    const startZ = 560;
    const startX = canyonCenterX(startZ);
    this.carrier = {
      x: startX + 28,
      y: 0,
      z: startZ - 140,
      hp: state.hull,
      maxHp: this.stats.maxHull,
      fuel: state.fuel,
      ordnance: state.ordnance,
      catapultCooldown: 0,
      salvoCooldown: 0,
      ecmCooldown: 0,
      ecmActiveTimer: 0,
      dcuCooldown: 0,
      launchesMade: 1
    };
    this.carrierMesh = createCarrierModel();
    this.carrierMesh.position.set(this.carrier.x, 0, this.carrier.z);
    this.scene.add(this.carrierMesh);

    // Map persistent air wing slots
    this.deckJets = state.jets.map((j) => ({
      uid: j.uid,
      typeId: j.typeId,
      callsign: j.callsign,
      spec: JET_CATALOG[j.typeId],
      condition: j.condition,
      fuel: j.fuel,
      ammo: j.ammo,
      kills: j.kills,
      sorties: j.sorties,
      state: j.condition < 20 ? 'DAMAGED' : 'DECK',
      serviceProgress: 0,
      isPlayer: false,
      entity: null
    }));

    // Assign first ready jet as the Player's 3rd-Person Jet!
    const playerSlot = this.deckJets.find((j) => j.state === 'DECK') || this.deckJets[0];
    playerSlot.state = 'AIRBORNE';
    playerSlot.isPlayer = true;
    playerSlot.sorties += 1;

    this.playerMesh = createJetModel(playerSlot.spec, false);
    this.vaporCone = createRayMarchedVaporCone();
    this.playerMesh.add(this.vaporCone);
    this.scene.add(this.playerMesh);

    this.player = {
      slot: playerSlot,
      spec: playerSlot.spec,
      pos: new THREE.Vector3(startX, 46, startZ - 85),
      yaw: 0, // 0 faces -Z (into the canyon toward enemy fleet)
      pitch: -0.02,
      roll: 0,
      speed: 145,
      hp: Math.round(playerSlot.spec.hp * (playerSlot.condition / 100)) * 2.2,
      maxHp: playerSlot.spec.hp * 2.2,
      cannonCooldown: 0,
      afterburner: false
    };

    // Snap chase camera behind player jet on frame 0
    this.camera.position.set(startX, 53.2, startZ - 62.5);
    this.camera.lookAt(startX, 46, startZ - 160);

    // Battle entities
    this.wingmen = [];
    this.enemyShips = [];
    this.enemyJets = [];
    this.projectiles = [];
    this.lockedTargetId = null;

    // Telemetry
    this.bountyEarned = 0;
    this.shipsSunk = 0;
    this.jetsLost = 0;
    this.fuelSpent = 0;
    this.ordnanceSpent = 0;

    // Shared projectile geometries/materials
    this.projGeo = new THREE.BoxGeometry(0.45, 0.45, 5.2);
    this.friendlyBulletMat = new THREE.MeshBasicMaterial({ color: '#ffd166' });
    this.friendlyMissileMat = new THREE.MeshBasicMaterial({ color: '#ff9f1c' });
    this.enemyProjMat = new THREE.MeshBasicMaterial({ color: '#ff4d4f' });

    this.spawnEnemyFleet();
    this.cycleTarget();
    this.bindEvents();
    audio.playLaunch();
  }

  spawnEnemyFleet() {
    const list = this.operation.enemies;
    list.forEach((typeId, idx) => {
      const spec = ENEMY_SHIP_TYPES[typeId];
      // Place enemy ships along the canyon channel and northern enemy bay
      const z = -120 - idx * 145;
      const cx = canyonCenterX(z);
      const offsetX = ((idx % 3) - 1) * 85;
      const x = cx + offsetX;

      const mesh = createEnemyShipModel(spec);
      mesh.position.set(x, 0, z);
      this.scene.add(mesh);

      this.enemyShips.push({
        id: `eship-${this.nextId++}`,
        typeId,
        spec,
        mesh,
        pos: mesh.position,
        hp: spec.hp,
        maxHp: spec.hp,
        fireCooldown: 2.0 + Math.random() * spec.fireRate,
        launchTimer: spec.launchesJets ? 6.0 : 999
      });
    });
  }

  bindEvents() {
    this._onResize = () => this.resize();
    this._onKeyDown = (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this.triggerSalvo();
      } else if (e.code === 'KeyE') {
        this.triggerECM();
      } else if (e.code === 'KeyF') {
        this.triggerDamageControl();
      } else if (e.code === 'KeyL') {
        this.launchNextReadyJet();
      } else if (e.code === 'KeyR') {
        this.cycleTarget();
      } else if (e.code.startsWith('Digit')) {
        const num = parseInt(e.code.replace('Digit', ''), 10);
        if (num >= 1 && num <= this.deckJets.length) {
          this.handleJetSlotAction(this.deckJets[num - 1].uid);
        }
      }
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseDown = (e) => {
      if (e.button === 0) this.firingCannon = true;
      if (e.button === 2) this.triggerSalvo();
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.firingCannon = false;
    };
    this._onContextMenu = (e) => e.preventDefault();

    window.addEventListener('resize', this._onResize);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.canvas.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);

    this.particles.dispose();
    this.postFX.dispose();
    this.envRT.dispose();
    this.projGeo.dispose();
    this.friendlyBulletMat.dispose();
    this.friendlyMissileMat.dispose();
    this.enemyProjMat.dispose();
    this.renderer.dispose();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    const dpr = this.renderer.getPixelRatio();
    this.postFX.resize(Math.floor(w * dpr), Math.floor(h * dpr));
  }

  // --- PLAYER & CARRIER COMMANDS ---

  handleJetSlotAction(uid) {
    const slot = this.deckJets.find((j) => j.uid === uid);
    if (!slot || slot.isPlayer) return;
    if (slot.state === 'DECK') this.launchWingman(slot);
  }

  launchNextReadyJet() {
    const ready = this.deckJets.find((j) => j.state === 'DECK');
    if (ready) this.launchWingman(ready);
  }

  launchWingman(slot) {
    if (this.carrier.catapultCooldown > 0 || slot.state !== 'DECK') return false;
    this.carrier.catapultCooldown = this.stats.launchCycle * this.weather.launchDelayMult;
    this.carrier.launchesMade += 1;
    slot.state = 'AIRBORNE';
    slot.sorties += 1;

    const mesh = createJetModel(slot.spec, false);
    mesh.position.set(this.carrier.x + (Math.random() - 0.5) * 20, 26, this.carrier.z - 45);
    this.scene.add(mesh);

    const wing = {
      id: `wing-${this.nextId++}`,
      slot,
      spec: slot.spec,
      mesh,
      pos: mesh.position,
      yaw: 0,
      hp: slot.spec.hp * 1.4,
      maxHp: slot.spec.hp * 1.4,
      fireCooldown: 0.8
    };
    slot.entity = wing;
    this.wingmen.push(wing);
    audio.playLaunch();
    return true;
  }

  orderAllRTB() {
    this.cycleTarget();
  }

  cycleTarget() {
    const all = [...this.enemyShips, ...this.enemyJets];
    if (all.length === 0) {
      this.lockedTargetId = null;
      return;
    }
    const idx = all.findIndex((t) => t.id === this.lockedTargetId);
    const next = all[(idx + 1) % all.length];
    this.lockedTargetId = next.id;
    audio.playClick();
  }

  getLockedTarget() {
    if (!this.lockedTargetId) return this.enemyShips[0] || this.enemyJets[0] || null;
    return (
      this.enemyShips.find((s) => s.id === this.lockedTargetId) ||
      this.enemyJets.find((j) => j.id === this.lockedTargetId) ||
      this.enemyShips[0] ||
      this.enemyJets[0] ||
      null
    );
  }

  triggerSalvo() {
    if (this.carrier.salvoCooldown > 0) return false;
    const needed = Math.min(this.stats.salvoCount, 4);
    if (this.carrier.ordnance < needed) return false;

    this.carrier.salvoCooldown = Math.max(3.5, this.stats.salvoCooldown * 0.45);
    this.carrier.ordnance -= needed;
    this.ordnanceSpent += needed;

    const target = this.getLockedTarget();
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'));

    for (let i = 0; i < needed; i++) {
      const side = (i - (needed - 1) / 2) * 3.2;
      const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.player.yaw);
      const startPos = this.player.pos.clone().addScaledVector(right, side).addScaledVector(forward, 5);
      this.spawnProjectile('friendly', 'missile', startPos, forward.clone().multiplyScalar(320), 68 + this.state.upgrades.defense * 14, target?.id || null, this.player.slot);
    }
    audio.playMissile();
    return true;
  }

  triggerECM() {
    if (this.carrier.ecmCooldown > 0) return false;
    this.carrier.ecmCooldown = this.stats.ecmCooldown;
    this.carrier.ecmActiveTimer = 5.5;
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'));
    this.particles.spawnFlares(
      this.player.pos.x, this.player.pos.y, this.player.pos.z,
      forward.x * this.player.speed, forward.y * this.player.speed, forward.z * this.player.speed
    );
    // Deflect incoming enemy missiles
    for (const p of this.projectiles) {
      if (p.team === 'enemy') {
        p.targetId = null;
        p.vel.y -= 95;
        p.life = Math.min(p.life, 0.5);
      }
    }
    audio.playSonar();
    return true;
  }

  triggerDamageControl() {
    if (this.carrier.dcuCooldown > 0) return false;
    this.carrier.dcuCooldown = 18;
    const heal = Math.min(this.carrier.maxHp - this.carrier.hp, this.stats.dcuHealAmount);
    this.carrier.hp += heal;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.maxHp * 0.35);
    audio.playClick();
    return true;
  }

  retreat() {
    if (!this.ended) this.finishBattle('retreat');
  }

  spawnProjectile(team, kind, pos, vel, damage, targetId, ownerSlot = null) {
    let mesh;
    if (kind === 'missile') {
      mesh = createMissileModel();
    } else {
      const mat = team === 'friendly' ? this.friendlyBulletMat : this.enemyProjMat;
      mesh = new THREE.Mesh(this.projGeo, mat);
    }
    mesh.position.copy(pos);
    mesh.lookAt(pos.clone().add(vel));
    this.scene.add(mesh);

    this.projectiles.push({
      id: `p-${this.nextId++}`,
      team,
      kind,
      mesh,
      pos: mesh.position,
      vel,
      speed: vel.length(),
      damage,
      targetId,
      ownerSlot,
      life: kind === 'missile' ? 5.0 : 1.6
    });
  }

  // --- SIMULATION UPDATE ---

  update(dt) {
    if (this.ended) return;
    this.time += dt;

    // Update shaders
    this.ocean.material.uniforms.uTime.value = this.time;
    this.skyDome.material.uniforms.uTime.value = this.time;
    this.vaporCone.material.uniforms.uTime.value = this.time;
    if (this.carrierMesh.userData.radar) {
      this.carrierMesh.userData.radar.rotation.y += dt * 1.8;
    }

    // Cooldowns
    this.carrier.catapultCooldown = Math.max(0, this.carrier.catapultCooldown - dt);
    this.carrier.salvoCooldown = Math.max(0, this.carrier.salvoCooldown - dt);
    this.carrier.ecmCooldown = Math.max(0, this.carrier.ecmCooldown - dt);
    this.carrier.ecmActiveTimer = Math.max(0, this.carrier.ecmActiveTimer - dt);
    this.carrier.dcuCooldown = Math.max(0, this.carrier.dcuCooldown - dt);

    this.updatePlayerFlight(dt);
    this.updateWingmen(dt);
    this.updateEnemyShips(dt);
    this.updateEnemyJets(dt);
    this.updateProjectiles(dt);
    this.particles.update(dt);

    // Victory / Defeat checks
    if (this.player.hp <= 0 || this.carrier.hp <= 0) {
      this.particles.spawnExplosion(this.player.pos.x, this.player.pos.y, this.player.pos.z, 2.2);
      audio.playExplosion(true);
      this.finishBattle('defeat');
      return;
    }
    if (this.enemyShips.length === 0 && this.enemyJets.length === 0) {
      this.finishBattle('victory');
      return;
    }

    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.1) {
      this.hudSyncTimer = 0;
      if (this.onHudSync) this.onHudSync(this.getHudSnapshot());
    }
  }

  updatePlayerFlight(dt) {
    const p = this.player;
    let turnInput = 0;
    let pitchInput = 0;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) turnInput += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) turnInput -= 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) pitchInput += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) pitchInput -= 1;

    p.afterburner = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && this.carrier.fuel > 5;
    const targetSpeed = p.afterburner ? 245 : 148;
    p.speed += (targetSpeed - p.speed) * Math.min(1, dt * 3.5);

    p.yaw += turnInput * 1.45 * dt;
    p.pitch = clamp(p.pitch + pitchInput * 1.15 * dt, -0.58, 0.58);
    if (pitchInput === 0) p.pitch *= Math.pow(0.25, dt);

    const targetRoll = turnInput * 0.72;
    p.roll += (targetRoll - p.roll) * Math.min(1, dt * 6.5);

    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(p.pitch, p.yaw, 0, 'YXZ'));
    p.pos.addScaledVector(forward, p.speed * dt);

    // Keep within battle theater & safe altitude above ocean + ridged terrain
    p.pos.x = clamp(p.pos.x, -1100, 1100);
    p.pos.z = clamp(p.pos.z, -1150, 1050);
    const groundY = Math.max(0, getTerrainHeight(p.pos.x, p.pos.z));
    const minAlt = groundY + 18;
    if (p.pos.y < minAlt) {
      p.pos.y = minAlt;
      p.pitch = Math.max(p.pitch, 0.14);
    }
    p.pos.y = clamp(p.pos.y, minAlt, 360);

    // Fuel draw
    const burn = (p.afterburner ? 4.2 : 1.5) * this.weather.fuelBurnMult * dt;
    this.carrier.fuel = Math.max(0, this.carrier.fuel - burn);
    this.fuelSpent += burn;

    // Position player jet & animate afterburners + ray-marched transonic vapor cone
    this.playerMesh.position.copy(p.pos);
    this.playerMesh.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ');

    const burnerScale = p.afterburner ? 1.85 + Math.sin(this.time * 40) * 0.25 : 0.85;
    for (const b of this.playerMesh.userData.burners || []) {
      b.scale.set(1, 1, burnerScale);
    }

    // Ray-marched vapor intensifies during afterburner or high-G banking
    const vaporTarget = (p.afterburner ? 0.75 : 0.12) + Math.abs(p.roll) * 0.48;
    const curVapor = this.vaporCone.material.uniforms.uIntensity.value;
    this.vaporCone.material.uniforms.uIntensity.value = curVapor + (vaporTarget - curVapor) * Math.min(1, dt * 6);

    // Emit subtle afterburner exhaust particles
    const exhaustPos = p.pos.clone().addScaledVector(forward, -6.2);
    this.particles.emit(
      exhaustPos.x + (Math.random() - 0.5) * 0.8,
      exhaustPos.y + (Math.random() - 0.5) * 0.6,
      exhaustPos.z + (Math.random() - 0.5) * 0.8,
      -forward.x * 22, -forward.y * 22, -forward.z * 22,
      1.0, p.afterburner ? 0.68 : 0.55, p.afterburner ? 0.25 : 0.35,
      p.afterburner ? 5.0 : 3.0,
      0.24,
      0.92
    );

    // Vulcan 20mm autocannon fire
    p.cannonCooldown = Math.max(0, p.cannonCooldown - dt);
    if (this.firingCannon && p.cannonCooldown <= 0) {
      p.cannonCooldown = 0.095;
      audio.playCIWS();
      const bulletPos = p.pos.clone().addScaledVector(forward, 6.5);
      this.spawnProjectile(
        'friendly',
        'bullet',
        bulletPos,
        forward.clone().multiplyScalar(540),
        18 * this.stats.pilotSkillMult,
        null,
        p.slot
      );
    }

    // Smooth 3rd-person chase camera with dynamic FOV & sky dome centering
    const camOffset = new THREE.Vector3(0, 7.2, 22.5).applyEuler(new THREE.Euler(p.pitch * 0.55, p.yaw, p.roll * 0.2, 'YXZ'));
    const desiredCam = p.pos.clone().add(camOffset);
    this.camera.position.lerp(desiredCam, Math.min(1, dt * 8.5));

    const lookAtPos = p.pos.clone().addScaledVector(forward, 75);
    this.camera.lookAt(lookAtPos);

    const targetFov = p.afterburner ? 76 : 64;
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5);
      this.camera.updateProjectionMatrix();
    }

    this.skyDome.position.copy(this.camera.position);
  }

  updateWingmen(dt) {
    for (let i = this.wingmen.length - 1; i >= 0; i--) {
      const w = this.wingmen[i];
      w.fireCooldown = Math.max(0, w.fireCooldown - dt);
      const target = this.enemyShips[0] || this.enemyJets[0];
      const tx = target ? target.pos.x : this.player.pos.x + 40;
      const tz = target ? target.pos.z : this.player.pos.z - 40;
      const desiredYaw = Math.atan2(w.pos.x - tx, w.pos.z - tz);

      let diff = desiredYaw - w.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      w.yaw += clamp(diff, -2.0 * dt, 2.0 * dt);

      const fwd = new THREE.Vector3(-Math.sin(w.yaw), 0, -Math.cos(w.yaw));
      w.pos.addScaledVector(fwd, w.spec.speed * 0.8 * dt);
      const groundY = Math.max(0, getTerrainHeight(w.pos.x, w.pos.z));
      w.pos.y += (Math.max(groundY + 34, 58) - w.pos.y) * Math.min(1, dt * 2.5);
      w.mesh.rotation.set(0, w.yaw, clamp(diff * 0.8, -0.6, 0.6), 'YXZ');

      if (target && w.fireCooldown <= 0 && w.pos.distanceTo(target.pos) < 380) {
        w.fireCooldown = 1.6;
        const dir = target.pos.clone().sub(w.pos).normalize();
        this.spawnProjectile('friendly', 'missile', w.pos.clone(), dir.multiplyScalar(270), w.spec.antiShip * 1.1, target.id, w.slot);
      }

      if (w.hp <= 0) {
        this.particles.spawnExplosion(w.pos.x, w.pos.y, w.pos.z, 1.5);
        this.scene.remove(w.mesh);
        w.slot.state = 'DESTROYED';
        this.jetsLost += 1;
        this.wingmen.splice(i, 1);
      }
    }
  }

  updateEnemyShips(dt) {
    for (let i = this.enemyShips.length - 1; i >= 0; i--) {
      const ship = this.enemyShips[i];
      ship.fireCooldown = Math.max(0, ship.fireCooldown - dt);
      ship.launchTimer -= dt;

      // Gentle patrol weave in channel
      ship.pos.z += Math.sin(this.time * 0.3 + i) * 4 * dt;

      const dToPlayer = ship.pos.distanceTo(this.player.pos);
      if (dToPlayer < 460 && ship.fireCooldown <= 0) {
        ship.fireCooldown = ship.spec.fireRate * (this.carrier.ecmActiveTimer > 0 ? 1.8 : 1.0);
        const dir = this.player.pos.clone().sub(ship.pos).normalize();
        this.spawnProjectile('enemy', 'missile', ship.pos.clone().add(new THREE.Vector3(0, 12, 0)), dir.multiplyScalar(175), ship.spec.damage * 0.45, 'player');
      }

      // Rival carriers launch enemy 3D fighters
      if (ship.spec.launchesJets && ship.launchTimer <= 0 && this.enemyJets.length < 4) {
        ship.launchTimer = ship.spec.launchInterval;
        const ejMesh = createJetModel(null, true);
        ejMesh.position.set(ship.pos.x, 38, ship.pos.z);
        this.scene.add(ejMesh);
        this.enemyJets.push({
          id: `ejet-${this.nextId++}`,
          mesh: ejMesh,
          pos: ejMesh.position,
          yaw: Math.PI,
          hp: 80,
          maxHp: 80,
          fireCooldown: 1.5
        });
      }

      if (ship.hp <= 0) {
        this.particles.spawnExplosion(ship.pos.x, 12, ship.pos.z, 2.8);
        audio.playExplosion(true);
        this.bountyEarned += ship.spec.bounty;
        this.shipsSunk += 1;
        this.scene.remove(ship.mesh);
        if (this.lockedTargetId === ship.id) this.lockedTargetId = null;
        this.enemyShips.splice(i, 1);
      }
    }
  }

  updateEnemyJets(dt) {
    for (let i = this.enemyJets.length - 1; i >= 0; i--) {
      const ej = this.enemyJets[i];
      ej.fireCooldown = Math.max(0, ej.fireCooldown - dt);

      const desiredYaw = Math.atan2(ej.pos.x - this.player.pos.x, ej.pos.z - this.player.pos.z);
      let diff = desiredYaw - ej.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      ej.yaw += clamp(diff, -1.8 * dt, 1.8 * dt);

      const fwd = new THREE.Vector3(-Math.sin(ej.yaw), 0, -Math.cos(ej.yaw));
      ej.pos.addScaledVector(fwd, 130 * dt);
      ej.pos.y += (this.player.pos.y - ej.pos.y) * Math.min(1, dt * 1.5);
      ej.mesh.rotation.set(0, ej.yaw, clamp(diff, -0.6, 0.6), 'YXZ');

      if (ej.fireCooldown <= 0 && ej.pos.distanceTo(this.player.pos) < 340) {
        ej.fireCooldown = 1.9;
        const dir = this.player.pos.clone().sub(ej.pos).normalize();
        this.spawnProjectile('enemy', 'missile', ej.pos.clone(), dir.multiplyScalar(210), 12, 'player');
      }

      if (ej.hp <= 0) {
        this.particles.spawnExplosion(ej.pos.x, ej.pos.y, ej.pos.z, 1.4);
        audio.playExplosion(false);
        this.bountyEarned += 75;
        this.scene.remove(ej.mesh);
        if (this.lockedTargetId === ej.id) this.lockedTargetId = null;
        this.enemyJets.splice(i, 1);
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Homing guidance
      if (p.kind === 'missile' && p.targetId) {
        let tgtPos = null;
        if (p.targetId === 'player') {
          tgtPos = this.player.pos;
        } else {
          const s = this.enemyShips.find((x) => x.id === p.targetId) || this.enemyJets.find((x) => x.id === p.targetId);
          if (s) tgtPos = s.pos.clone().add(new THREE.Vector3(0, 8, 0));
        }
        if (tgtPos) {
          const desired = tgtPos.clone().sub(p.pos).normalize().multiplyScalar(p.speed);
          p.vel.lerp(desired, Math.min(1, dt * 5.2)).normalize().multiplyScalar(p.speed);
        }
        // Missile smoke trail particle
        this.particles.emit(p.pos.x, p.pos.y, p.pos.z, 0, 2, 0, 0.85, 0.88, 0.92, 4.2, 0.45, 0.95);
      }

      p.pos.addScaledVector(p.vel, dt);
      p.mesh.lookAt(p.pos.clone().add(p.vel));

      let hit = false;
      if (p.team === 'friendly') {
        for (const ship of this.enemyShips) {
          if (p.pos.distanceTo(ship.pos) < ship.spec.size * 1.45 + 14) {
            ship.hp -= p.damage;
            if (ship.hp <= 0 && p.ownerSlot) p.ownerSlot.kills += 1;
            this.particles.spawnExplosion(p.pos.x, Math.max(4, p.pos.y), p.pos.z, 1.1);
            audio.playExplosion(false);
            hit = true;
            break;
          }
        }
        if (!hit) {
          for (const ej of this.enemyJets) {
            if (p.pos.distanceTo(ej.pos) < 18) {
              ej.hp -= p.damage;
              if (ej.hp <= 0 && p.ownerSlot) p.ownerSlot.kills += 1;
              this.particles.spawnExplosion(p.pos.x, p.pos.y, p.pos.z, 0.9);
              hit = true;
              break;
            }
          }
        }
      } else {
        if (p.pos.distanceTo(this.player.pos) < 12) {
          const dmg = Math.max(2, Math.round(p.damage * (1 - this.stats.armorReduction)));
          this.player.hp -= dmg;
          this.carrier.hp = Math.max(20, this.carrier.hp - Math.round(dmg * 0.4));
          this.particles.spawnExplosion(p.pos.x, p.pos.y, p.pos.z, 0.8);
          hit = true;
        }
      }

      // Ocean splash
      if (!hit && p.pos.y <= 0.5) {
        this.particles.emit(p.pos.x, 1.5, p.pos.z, 0, 24, 0, 0.78, 0.88, 0.95, 7.5, 0.55, 0.92);
        hit = true;
      }

      if (hit) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  render() {
    this.postFX.render(this.scene, this.camera, this.sunDir, this.time);
  }

  getHudSnapshot() {
    const tgt = this.getLockedTarget();
    const tgtDist = tgt ? Math.round(this.player.pos.distanceTo(tgt.pos)) : null;

    return {
      hp: Math.round(this.carrier.hp),
      maxHp: this.carrier.maxHp,
      fuel: Math.round(this.carrier.fuel),
      maxFuel: this.stats.maxFuel,
      ordnance: Math.round(this.carrier.ordnance),
      maxOrdnance: this.stats.maxOrdnance,
      speed: Math.round(this.player.speed * 2.4), // Knots readout
      alt: Math.round(this.player.pos.y * 12),
      lockedName: tgt ? (tgt.spec ? tgt.spec.code : 'Bandit') : null,
      lockedDist: tgtDist,
      catapultCooldown: this.carrier.catapultCooldown,
      salvoCooldown: this.carrier.salvoCooldown,
      ecmCooldown: this.carrier.ecmCooldown,
      dcuCooldown: this.carrier.dcuCooldown,
      enemiesLeft: this.enemyShips.length,
      enemyJetsLeft: this.enemyJets.length,
      bountyEarned: this.bountyEarned,
      weather: this.weather,
      deckJets: this.deckJets.map((j) => ({
        uid: j.uid,
        code: j.spec.code,
        callsign: j.isPlayer ? `${j.callsign} (You)` : j.callsign,
        role: j.spec.role,
        color: j.spec.color,
        state: j.state,
        fuelPct: Math.round((this.carrier.fuel / this.stats.maxFuel) * 100),
        ammo: j.ammo,
        maxAmmo: j.spec.maxAmmo,
        condition: j.condition,
        serviceProgress: j.serviceProgress
      }))
    };
  }

  finishBattle(outcome) {
    this.ended = true;
    const opReward = outcome === 'victory' ? this.operation.reward : 0;
    const totalEarned = this.bountyEarned + opReward;

    this.state.day += 1;
    this.state.funds += totalEarned;
    this.state.stats.battlesFought += 1;
    this.state.stats.shipsSunk += this.shipsSunk;
    this.state.stats.jetsLost += this.jetsLost;
    this.state.stats.totalEarned += totalEarned;

    if (outcome === 'victory') {
      this.state.stats.battlesWon += 1;
      if (!this.state.completedOps.includes(this.operation.id)) {
        this.state.completedOps.push(this.operation.id);
      }
      this.state.morale = clamp(this.state.morale + 6, 15, 100);
    } else if (outcome === 'defeat') {
      this.state.morale = clamp(this.state.morale - 14, 15, 100);
    } else {
      this.state.morale = clamp(this.state.morale - 5, 15, 100);
    }

    this.state.hull = outcome === 'defeat' ? Math.round(this.carrier.maxHp * 0.25) : Math.max(50, Math.round(this.carrier.hp));
    this.state.fuel = Math.max(0, Math.round(this.carrier.fuel));
    this.state.ordnance = Math.max(0, Math.round(this.carrier.ordnance));

    const catWear = Math.round(this.carrier.launchesMade * 2.2 * this.weather.launchDelayMult);
    const radarWear = Math.round((4 + this.operation.difficulty * 1.4) * (2 - this.weather.radarMult));
    this.state.catapultHealth = clamp(this.state.catapultHealth - catWear, 15, 100);
    this.state.radarCalibration = clamp(this.state.radarCalibration - radarWear, 20, 100);
    this.state.fatigue = clamp(this.state.fatigue + 10 + this.operation.difficulty * 2, 0, 100);

    const debrief = {
      outcome,
      operationName: this.operation.name,
      sector: this.operation.sector,
      opReward,
      bountyEarned: this.bountyEarned,
      totalEarned,
      shipsSunk: this.shipsSunk,
      jetsLost: this.jetsLost,
      fuelSpent: Math.round(this.fuelSpent),
      ordnanceSpent: this.ordnanceSpent,
      catWear,
      radarWear
    };
    this.state.lastDebrief = debrief;

    this.destroy();
    if (this.onBattleEnd) this.onBattleEnd(debrief);
  }
}

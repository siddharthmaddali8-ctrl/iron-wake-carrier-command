// IRON WAKE: Carrier Command — Real-Time Top-Down Naval Combat Engine

import { ENEMY_SHIP_TYPES, JET_CATALOG } from './data.js';
import { getCarrierStats, getWeather } from './state.js';
import { audio } from './audio.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function angleTo(ax, ay, bx, by) {
  return Math.atan2(by - ay, bx - ax);
}

function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class NavalCombatEngine {
  constructor(canvas, state, operation, onBattleEnd, onHudSync) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = state;
    this.operation = operation;
    this.onBattleEnd = onBattleEnd;
    this.onHudSync = onHudSync;

    this.stats = getCarrierStats(state);
    this.weather = getWeather(operation.weather);

    this.worldW = 2400;
    this.worldH = 1500;
    this.time = 0;
    this.ended = false;
    this.hudSyncTimer = 0;

    // Input state
    this.keys = new Set();
    this.waypoint = null;
    this.priorityTargetId = null;

    // Carrier entity
    this.carrier = {
      x: 420,
      y: this.worldH / 2,
      vx: 0,
      vy: 0,
      angle: 0,
      speed: 0,
      maxSpeed: this.stats.speed,
      turnRate: this.stats.turnRate,
      hp: state.hull,
      maxHp: this.stats.maxHull,
      fuel: state.fuel,
      ordnance: state.ordnance,
      catapultCooldown: 0,
      ciwsCooldown: 0,
      salvoCooldown: 0,
      ecmCooldown: 0,
      ecmActiveTimer: 0,
      dcuCooldown: 0,
      radarAngle: 0,
      launchesMade: 0,
      wakeTimer: 0
    };

    // Track hangar & airborne jets mapped to persistent state jets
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
      state: j.condition < 20 ? 'DAMAGED' : 'DECK', // DECK | AIRBORNE | RTB | SERVICING | DESTROYED | DAMAGED
      serviceProgress: 0,
      entity: null
    }));

    this.friendlyJets = [];
    this.enemyShips = [];
    this.enemyJets = [];
    this.projectiles = [];
    this.particles = [];
    this.wakes = [];
    this.floatingTexts = [];
    this.rainDrops = [];

    // Battle telemetry
    this.bountyEarned = 0;
    this.shipsSunk = 0;
    this.jetsLost = 0;
    this.fuelSpent = 0;
    this.ordnanceSpent = 0;
    this.nextEntityId = 1;

    this.camera = { x: this.carrier.x, y: this.carrier.y };
    this.initRain();
    this.spawnEnemyFleet();
    this.bindEvents();
    this.resize();
    audio.playSonar();
  }

  initRain() {
    const count = Math.floor(this.weather.rainIntensity * 140);
    for (let i = 0; i < count; i++) {
      this.rainDrops.push({
        x: Math.random() * 1600,
        y: Math.random() * 1000,
        len: 10 + Math.random() * 14,
        speed: 450 + Math.random() * 250
      });
    }
  }

  spawnEnemyFleet() {
    const list = this.operation.enemies;
    const baseX = this.worldW - 420;
    const centerY = this.worldH / 2;
    list.forEach((typeId, idx) => {
      const spec = ENEMY_SHIP_TYPES[typeId];
      const row = idx % 3;
      const col = Math.floor(idx / 3);
      const offsetY = (row - 1) * 190 + (Math.random() - 0.5) * 80;
      const offsetX = col * 150 + (Math.random() - 0.5) * 90;
      this.enemyShips.push({
        id: `eship-${this.nextEntityId++}`,
        typeId,
        spec,
        x: clamp(baseX - offsetX, 1100, this.worldW - 140),
        y: clamp(centerY + offsetY, 160, this.worldH - 160),
        angle: Math.PI,
        hp: spec.hp,
        maxHp: spec.hp,
        fireCooldown: 1 + Math.random() * spec.fireRate,
        aaCooldown: 0.5 + Math.random(),
        launchTimer: spec.launchesJets ? 4.5 + Math.random() * 3 : 999,
        wakeTimer: 0,
        preferredDist: spec.range * 0.78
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
        this.orderAllRTB();
      } else if (e.code.startsWith('Digit')) {
        const num = parseInt(e.code.replace('Digit', ''), 10);
        if (num >= 1 && num <= this.deckJets.length) {
          this.handleJetSlotAction(this.deckJets[num - 1].uid);
        }
      }
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onClick = (e) => {
      const world = this.screenToWorld(e.clientX, e.clientY);
      // Check if clicking an enemy ship
      let hitEnemy = null;
      for (const ship of this.enemyShips) {
        if (dist(world.x, world.y, ship.x, ship.y) <= ship.spec.size + 26) {
          hitEnemy = ship;
          break;
        }
      }
      if (hitEnemy) {
        this.priorityTargetId = hitEnemy.id;
        audio.playClick();
        this.addFloatingText(hitEnemy.x, hitEnemy.y - 28, 'TARGET LOCKED', '#f59e0b');
      } else {
        this.waypoint = {
          x: clamp(world.x, 100, this.worldW - 100),
          y: clamp(world.y, 100, this.worldH - 100)
        };
        audio.playClick();
      }
    };
    this._onContextMenu = (e) => {
      e.preventDefault();
      const world = this.screenToWorld(e.clientX, e.clientY);
      this.waypoint = {
        x: clamp(world.x, 100, this.worldW - 100),
        y: clamp(world.y, 100, this.worldH - 100)
      };
    };

    window.addEventListener('resize', this._onResize);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    this.canvas.addEventListener('click', this._onClick);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = rect.width;
    this.viewH = rect.height;
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: sx + this.camera.x - this.viewW / 2,
      y: sy + this.camera.y - this.viewH / 2
    };
  }

  // --- PLAYER COMMANDS ---

  handleJetSlotAction(uid) {
    const slot = this.deckJets.find((j) => j.uid === uid);
    if (!slot) return;
    if (slot.state === 'DECK') {
      this.launchJet(slot);
    } else if (slot.state === 'AIRBORNE' && slot.entity) {
      slot.state = 'RTB';
      slot.entity.mode = 'RTB';
      this.addFloatingText(slot.entity.x, slot.entity.y - 16, `${slot.callsign} RTB`, '#38bdf8');
      audio.playClick();
    }
  }

  launchNextReadyJet() {
    const ready = this.deckJets.find((j) => j.state === 'DECK');
    if (ready) this.launchJet(ready);
  }

  launchAllReady() {
    const ready = this.deckJets.find((j) => j.state === 'DECK');
    if (ready) this.launchJet(ready);
  }

  launchJet(slot) {
    if (this.carrier.catapultCooldown > 0) return false;
    if (slot.state !== 'DECK') return false;
    if (slot.fuel < 15) {
      this.addFloatingText(this.carrier.x, this.carrier.y - 40, 'NO FUEL', '#ef4444');
      return false;
    }

    const cycle = this.stats.launchCycle * this.weather.launchDelayMult;
    this.carrier.catapultCooldown = cycle;
    this.carrier.launchesMade += 1;

    slot.state = 'AIRBORNE';
    slot.sorties += 1;

    const launchAngle = this.carrier.angle;
    const jetEntity = {
      id: `fjet-${this.nextEntityId++}`,
      slot,
      spec: slot.spec,
      x: this.carrier.x + Math.cos(launchAngle) * 32,
      y: this.carrier.y + Math.sin(launchAngle) * 32,
      angle: launchAngle,
      hp: Math.round(slot.spec.hp * (slot.condition / 100)),
      maxHp: slot.spec.hp,
      fuel: slot.fuel,
      ammo: slot.ammo,
      fireCooldown: 0.4,
      mode: 'COMBAT', // COMBAT | RTB
      orbitAngle: Math.random() * Math.PI * 2
    };
    slot.entity = jetEntity;
    this.friendlyJets.push(jetEntity);

    // Catapult steam puff
    for (let i = 0; i < 8; i++) {
      this.particles.push({
        x: jetEntity.x,
        y: jetEntity.y,
        vx: Math.cos(launchAngle + (Math.random() - 0.5) * 0.6) * (35 + Math.random() * 45),
        vy: Math.sin(launchAngle + (Math.random() - 0.5) * 0.6) * (35 + Math.random() * 45),
        life: 0.5 + Math.random() * 0.35,
        maxLife: 0.85,
        size: 4 + Math.random() * 5,
        color: 'rgba(226, 232, 240, 0.7)'
      });
    }

    audio.playLaunch();
    this.addFloatingText(this.carrier.x, this.carrier.y - 44, `${slot.callsign} LAUNCHED`, '#38bdf8');
    return true;
  }

  orderAllRTB() {
    let count = 0;
    for (const jet of this.friendlyJets) {
      if (jet.mode !== 'RTB') {
        jet.mode = 'RTB';
        jet.slot.state = 'RTB';
        count++;
      }
    }
    if (count > 0) {
      audio.playClick();
      this.addFloatingText(this.carrier.x, this.carrier.y - 46, 'ALL WINGS RTB', '#38bdf8');
    }
  }

  triggerSalvo() {
    if (this.carrier.salvoCooldown > 0) return false;
    if (this.enemyShips.length === 0) return false;
    const neededOrd = this.stats.salvoCount;
    if (this.carrier.ordnance < neededOrd) {
      this.addFloatingText(this.carrier.x, this.carrier.y - 42, 'LOW ORDNANCE', '#ef4444');
      return false;
    }

    this.carrier.salvoCooldown = this.stats.salvoCooldown;
    this.carrier.ordnance -= neededOrd;
    this.ordnanceSpent += neededOrd;

    const target = this.getPriorityEnemyShip() || this.getNearestEnemyShip(this.carrier.x, this.carrier.y);
    for (let i = 0; i < this.stats.salvoCount; i++) {
      const spread = (i - (this.stats.salvoCount - 1) / 2) * 0.16;
      const aimAngle = target ? angleTo(this.carrier.x, this.carrier.y, target.x, target.y) + spread : this.carrier.angle + spread;
      this.projectiles.push({
        id: `proj-${this.nextEntityId++}`,
        team: 'friendly',
        kind: 'missile',
        x: this.carrier.x + Math.cos(aimAngle) * 18,
        y: this.carrier.y + Math.sin(aimAngle) * 18,
        vx: Math.cos(aimAngle) * 280,
        vy: Math.sin(aimAngle) * 280,
        speed: 280,
        damage: 42 + this.state.upgrades.defense * 10,
        targetId: target ? target.id : null,
        life: 5.5,
        color: '#f59e0b'
      });
    }
    audio.playMissile();
    this.addFloatingText(this.carrier.x, this.carrier.y - 48, `SALVO x${this.stats.salvoCount}`, '#f59e0b');
    return true;
  }

  triggerECM() {
    if (this.carrier.ecmCooldown > 0) return false;
    this.carrier.ecmCooldown = this.stats.ecmCooldown;
    this.carrier.ecmActiveTimer = 5.5;
    audio.playSonar();
    this.addFloatingText(this.carrier.x, this.carrier.y - 48, 'ECM JAMMING ACTIVE', '#a78bfa');

    // Confuse nearby enemy missiles
    for (const p of this.projectiles) {
      if (p.team === 'enemy' && p.kind === 'missile') {
        if (dist(this.carrier.x, this.carrier.y, p.x, p.y) < 360) {
          p.targetId = null;
          const randAngle = Math.random() * Math.PI * 2;
          p.vx = Math.cos(randAngle) * p.speed;
          p.vy = Math.sin(randAngle) * p.speed;
          p.life = Math.min(p.life, 0.7);
        }
      }
    }
    return true;
  }

  triggerDamageControl() {
    if (this.carrier.dcuCooldown > 0) return false;
    if (this.carrier.hp >= this.carrier.maxHp) return false;
    this.carrier.dcuCooldown = 22;
    const heal = Math.min(this.carrier.maxHp - this.carrier.hp, this.stats.dcuHealAmount);
    this.carrier.hp += heal;
    audio.playClick();
    this.addFloatingText(this.carrier.x, this.carrier.y - 48, `+${Math.round(heal)} HULL REPAIRED`, '#22c55e');
    return true;
  }

  retreat() {
    if (this.ended) return;
    this.finishBattle('retreat');
  }

  // --- SIMULATION STEP ---

  update(dt) {
    if (this.ended) return;
    this.time += dt;

    this.updateCarrier(dt);
    this.updateDeckServicing(dt);
    this.updateFriendlyJets(dt);
    this.updateEnemyShips(dt);
    this.updateEnemyJets(dt);
    this.updateProjectiles(dt);
    this.updateParticles(dt);
    this.updateRain(dt);
    this.updateCamera(dt);

    // Check victory / defeat
    if (this.carrier.hp <= 0) {
      this.carrier.hp = 0;
      this.spawnExplosion(this.carrier.x, this.carrier.y, 44, '#ef4444');
      audio.playExplosion(true);
      this.finishBattle('defeat');
      return;
    }
    if (this.enemyShips.length === 0 && this.enemyJets.length === 0) {
      this.finishBattle('victory');
      return;
    }

    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.12) {
      this.hudSyncTimer = 0;
      if (this.onHudSync) this.onHudSync(this.getHudSnapshot());
    }
  }

  updateCarrier(dt) {
    const c = this.carrier;
    c.radarAngle = (c.radarAngle + dt * 1.45) % (Math.PI * 2);
    c.catapultCooldown = Math.max(0, c.catapultCooldown - dt);
    c.ciwsCooldown = Math.max(0, c.ciwsCooldown - dt);
    c.salvoCooldown = Math.max(0, c.salvoCooldown - dt);
    c.ecmCooldown = Math.max(0, c.ecmCooldown - dt);
    c.ecmActiveTimer = Math.max(0, c.ecmActiveTimer - dt);
    c.dcuCooldown = Math.max(0, c.dcuCooldown - dt);

    // Manual keyboard helm overrides waypoint
    let manualTurn = 0;
    let manualThrottle = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) manualTurn -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) manualTurn += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) manualThrottle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) manualThrottle -= 1;

    if (manualTurn !== 0 || manualThrottle !== 0) {
      this.waypoint = null;
      c.angle += manualTurn * c.turnRate * dt;
      if (manualThrottle > 0) {
        c.speed = clamp(c.speed + 45 * dt, -14, c.maxSpeed);
      } else if (manualThrottle < 0) {
        c.speed = clamp(c.speed - 45 * dt, -14, c.maxSpeed);
      }
    } else if (this.waypoint) {
      const d = dist(c.x, c.y, this.waypoint.x, this.waypoint.y);
      if (d < 28) {
        this.waypoint = null;
      } else {
        const desired = angleTo(c.x, c.y, this.waypoint.x, this.waypoint.y);
        const diff = angleDiff(c.angle, desired);
        c.angle += clamp(diff, -c.turnRate * dt, c.turnRate * dt);
        const targetSpeed = d > 110 ? c.maxSpeed : c.maxSpeed * 0.55;
        c.speed += (targetSpeed - c.speed) * Math.min(1, dt * 2.2);
      }
    } else {
      // Gentle water drag
      c.speed *= Math.max(0, 1 - dt * 0.5);
    }

    // Fuel draw when moving
    const fuelEfficiency = 1 - (this.state.upgrades.propulsion - 1) * 0.1;
    const burn = Math.abs(c.speed) * 0.018 * fuelEfficiency * this.weather.fuelBurnMult * dt;
    if (c.fuel > 0) {
      c.fuel = Math.max(0, c.fuel - burn);
      this.fuelSpent += burn;
    } else {
      c.speed *= 0.4; // limp speed on reserve
    }

    c.vx = Math.cos(c.angle) * c.speed;
    c.vy = Math.sin(c.angle) * c.speed;
    c.x = clamp(c.x + c.vx * dt, 70, this.worldW - 70);
    c.y = clamp(c.y + c.vy * dt, 70, this.worldH - 70);

    // Wake foam trail
    c.wakeTimer += dt;
    if (c.wakeTimer > 0.12 && Math.abs(c.speed) > 6) {
      c.wakeTimer = 0;
      this.wakes.push({
        x: c.x - Math.cos(c.angle) * 42,
        y: c.y - Math.sin(c.angle) * 42,
        angle: c.angle,
        width: 24,
        life: 3.4,
        maxLife: 3.4
      });
    }

    // Auto CIWS / Sea Sparrow Point Defense
    if (c.ciwsCooldown <= 0) {
      const ciwsRange = 230 + this.state.upgrades.defense * 22;
      // Prioritize incoming enemy missiles, then enemy jets
      let threat = this.projectiles.find(
        (p) => p.team === 'enemy' && p.kind === 'missile' && dist(c.x, c.y, p.x, p.y) < ciwsRange
      );
      let threatType = 'missile';
      if (!threat) {
        threat = this.enemyJets.find((ej) => dist(c.x, c.y, ej.x, ej.y) < ciwsRange + 40);
        threatType = 'jet';
      }
      if (threat) {
        c.ciwsCooldown = 0.24 / this.stats.ciwsRate;
        audio.playCIWS();
        // Draw tracer beam as fast short-lived particle
        const ang = angleTo(c.x, c.y, threat.x, threat.y);
        this.projectiles.push({
          id: `ciws-${this.nextEntityId++}`,
          team: 'friendly',
          kind: 'ciws',
          x: c.x + Math.cos(ang) * 14,
          y: c.y + Math.sin(ang) * 14,
          vx: Math.cos(ang) * 620,
          vy: Math.sin(ang) * 620,
          speed: 620,
          damage: threatType === 'missile' ? 50 : 12 + this.state.upgrades.defense * 2,
          targetId: threat.id,
          life: 0.45,
          color: '#fde047'
        });
      }
    }
  }

  updateDeckServicing(dt) {
    for (const slot of this.deckJets) {
      if (slot.state === 'SERVICING') {
        slot.serviceProgress += dt * 0.28 * this.stats.deckTurnaroundSpeed;
        if (slot.serviceProgress >= 1) {
          slot.serviceProgress = 0;
          const fuelNeed = Math.max(0, slot.spec.maxFuel - slot.fuel);
          const ammoNeed = Math.max(0, slot.spec.maxAmmo - slot.ammo);
          const fuelTake = Math.min(this.carrier.fuel, fuelNeed);
          const ammoTake = Math.min(this.carrier.ordnance, ammoNeed);
          this.carrier.fuel -= fuelTake;
          this.carrier.ordnance -= ammoTake;
          this.fuelSpent += fuelTake;
          this.ordnanceSpent += ammoTake;
          slot.fuel += fuelTake;
          slot.ammo += ammoTake;
          slot.state = slot.condition < 20 ? 'DAMAGED' : 'DECK';
          this.addFloatingText(this.carrier.x, this.carrier.y - 38, `${slot.callsign} READY`, '#22c55e');
        }
      }
    }
  }

  updateFriendlyJets(dt) {
    const tankers = this.friendlyJets.filter((j) => j.spec.tankerRadius > 0 && j.mode !== 'RTB');

    for (let i = this.friendlyJets.length - 1; i >= 0; i--) {
      const jet = this.friendlyJets[i];
      jet.fireCooldown = Math.max(0, jet.fireCooldown - dt);

      // Fuel burn
      const burn = jet.spec.fuelBurn * this.weather.fuelBurnMult * dt;
      jet.fuel = Math.max(0, jet.fuel - burn);

      // Mid-air refueling from Stingray UCAV
      if (!jet.spec.tankerRadius) {
        for (const tanker of tankers) {
          if (dist(jet.x, jet.y, tanker.x, tanker.y) < tanker.spec.tankerRadius) {
            jet.fuel = Math.min(jet.spec.maxFuel, jet.fuel + dt * 11);
          }
        }
      }

      // Auto-RTB if bingo fuel or out of ammo (except pure support drones if they still have fuel)
      const isSupport = jet.spec.ecmRadius > 0 || jet.spec.tankerRadius > 0;
      if (jet.fuel <= 20 || (!isSupport && jet.ammo <= 0) || jet.hp <= jet.maxHp * 0.22) {
        if (jet.mode !== 'RTB') {
          jet.mode = 'RTB';
          jet.slot.state = 'RTB';
        }
      }

      let targetX = this.carrier.x;
      let targetY = this.carrier.y;
      let combatTarget = null;
      let targetIsAir = false;

      if (jet.mode === 'RTB') {
        targetX = this.carrier.x;
        targetY = this.carrier.y;
        if (dist(jet.x, jet.y, this.carrier.x, this.carrier.y) < 34) {
          // Landed on carrier deck!
          jet.slot.fuel = jet.fuel;
          jet.slot.ammo = jet.ammo;
          jet.slot.condition = clamp(Math.round((jet.hp / jet.maxHp) * 100) - 3, 10, 100);
          jet.slot.state = 'SERVICING';
          jet.slot.serviceProgress = 0;
          jet.slot.entity = null;
          this.friendlyJets.splice(i, 1);
          this.addFloatingText(this.carrier.x, this.carrier.y - 30, `${jet.slot.callsign} LANDED`, '#94a3b8');
          continue;
        }
      } else {
        // Choose target based on role
        if (jet.spec.id === 'tomcat' && this.enemyJets.length > 0) {
          combatTarget = this.getNearestFromList(jet.x, jet.y, this.enemyJets);
          targetIsAir = true;
        } else if (this.enemyJets.length > 0 && jet.spec.antiAir >= 16) {
          const nearAir = this.getNearestFromList(jet.x, jet.y, this.enemyJets);
          if (nearAir && dist(jet.x, jet.y, nearAir.x, nearAir.y) < 360) {
            combatTarget = nearAir;
            targetIsAir = true;
          }
        }

        if (!combatTarget) {
          combatTarget = this.getPriorityEnemyShip() || this.getNearestEnemyShip(jet.x, jet.y);
          targetIsAir = false;
        }

        if (combatTarget) {
          const d = dist(jet.x, jet.y, combatTarget.x, combatTarget.y);
          // Support jets orbit near the strike zone; strike jets strafe/orbit at weapon range
          const orbitDist = isSupport ? 170 : jet.spec.range * 0.72;
          if (d > orbitDist) {
            targetX = combatTarget.x;
            targetY = combatTarget.y;
          } else {
            jet.orbitAngle += dt * 1.45;
            targetX = combatTarget.x + Math.cos(jet.orbitAngle) * orbitDist;
            targetY = combatTarget.y + Math.sin(jet.orbitAngle) * orbitDist;
          }

          // Fire weapons if in range
          if (d <= jet.spec.range && jet.fireCooldown <= 0 && jet.ammo > 0) {
            jet.fireCooldown = jet.spec.fireRate / this.stats.pilotSkillMult;
            jet.ammo -= 1;
            const dmgBase = targetIsAir ? jet.spec.antiAir : jet.spec.antiShip;
            const finalDmg = Math.round(dmgBase * this.stats.pilotSkillMult * this.weather.accuracyMult);
            const ang = angleTo(jet.x, jet.y, combatTarget.x, combatTarget.y);
            this.projectiles.push({
              id: `fproj-${this.nextEntityId++}`,
              team: 'friendly',
              kind: targetIsAir ? 'aam' : 'asm',
              x: jet.x,
              y: jet.y,
              vx: Math.cos(ang) * 380,
              vy: Math.sin(ang) * 380,
              speed: 380,
              damage: finalDmg,
              targetId: combatTarget.id,
              ownerSlot: jet.slot,
              life: 2.2,
              color: targetIsAir ? '#38bdf8' : '#fbbf24'
            });
          }
        } else {
          // CAP orbit around carrier
          jet.orbitAngle += dt * 1.1;
          targetX = this.carrier.x + Math.cos(jet.orbitAngle) * 160;
          targetY = this.carrier.y + Math.sin(jet.orbitAngle) * 160;
        }
      }

      const desiredAngle = angleTo(jet.x, jet.y, targetX, targetY);
      const diff = angleDiff(jet.angle, desiredAngle);
      jet.angle += clamp(diff, -3.4 * dt, 3.4 * dt);

      const spd = jet.fuel > 0 ? jet.spec.speed : jet.spec.speed * 0.45;
      jet.x = clamp(jet.x + Math.cos(jet.angle) * spd * dt, 30, this.worldW - 30);
      jet.y = clamp(jet.y + Math.sin(jet.angle) * spd * dt, 30, this.worldH - 30);

      // Update slot telemetry
      jet.slot.fuel = jet.fuel;
      jet.slot.ammo = jet.ammo;

      // Destroyed check
      if (jet.hp <= 0) {
        this.spawnExplosion(jet.x, jet.y, 20, '#f97316');
        audio.playExplosion(false);
        this.addFloatingText(jet.x, jet.y - 16, `${jet.slot.callsign} lost`, '#e5484d');
        jet.slot.state = 'DESTROYED';
        jet.slot.entity = null;
        this.jetsLost += 1;
        this.friendlyJets.splice(i, 1);
      }
    }
  }

  updateEnemyShips(dt) {
    const ecmPlanes = this.friendlyJets.filter((j) => j.spec.ecmRadius > 0);

    for (let i = this.enemyShips.length - 1; i >= 0; i--) {
      const ship = this.enemyShips[i];
      ship.fireCooldown = Math.max(0, ship.fireCooldown - dt);
      ship.aaCooldown = Math.max(0, ship.aaCooldown - dt);
      ship.launchTimer -= dt;

      const dToCarrier = dist(ship.x, ship.y, this.carrier.x, this.carrier.y);
      const angToCarrier = angleTo(ship.x, ship.y, this.carrier.x, this.carrier.y);

      // Move toward preferred firing range, then circle/broadside
      let desiredAngle = angToCarrier;
      let moveSpeed = ship.spec.speed;
      if (dToCarrier < ship.preferredDist) {
        desiredAngle = angToCarrier + Math.PI * 0.48;
        moveSpeed = ship.spec.speed * 0.65;
      }
      const diff = angleDiff(ship.angle, desiredAngle);
      ship.angle += clamp(diff, -0.85 * dt, 0.85 * dt);
      ship.x = clamp(ship.x + Math.cos(ship.angle) * moveSpeed * dt, 90, this.worldW - 90);
      ship.y = clamp(ship.y + Math.sin(ship.angle) * moveSpeed * dt, 90, this.worldH - 90);

      // Wake trail
      ship.wakeTimer += dt;
      if (ship.wakeTimer > 0.2) {
        ship.wakeTimer = 0;
        this.wakes.push({
          x: ship.x - Math.cos(ship.angle) * (ship.spec.size * 0.9),
          y: ship.y - Math.sin(ship.angle) * (ship.spec.size * 0.9),
          angle: ship.angle,
          width: ship.spec.size * 0.65,
          life: 2.5,
          maxLife: 2.5
        });
      }

      // Check if jammed by Growler or carrier ECM
      const jammedByGrowler = ecmPlanes.some((g) => dist(g.x, g.y, ship.x, ship.y) < g.spec.ecmRadius);
      const jamFactor = (jammedByGrowler ? 0.5 : 1.0) * (this.carrier.ecmActiveTimer > 0 ? 0.55 : 1.0);

      // Fire anti-ship missile / naval gun at player carrier
      if (dToCarrier <= ship.spec.range && ship.fireCooldown <= 0) {
        ship.fireCooldown = ship.spec.fireRate / jamFactor;
        const spread = (Math.random() - 0.5) * (jammedByGrowler ? 0.35 : 0.12);
        const fireAng = angToCarrier + spread;
        this.projectiles.push({
          id: `eproj-${this.nextEntityId++}`,
          team: 'enemy',
          kind: 'missile',
          x: ship.x,
          y: ship.y,
          vx: Math.cos(fireAng) * 215,
          vy: Math.sin(fireAng) * 215,
          speed: 215,
          damage: ship.spec.damage,
          targetId: 'carrier',
          life: 4.5,
          color: '#ef4444'
        });
      }

      // Enemy ship AA fire vs nearby friendly jets
      if (ship.aaCooldown <= 0 && this.friendlyJets.length > 0) {
        const nearJet = this.getNearestFromList(ship.x, ship.y, this.friendlyJets);
        if (nearJet && dist(ship.x, ship.y, nearJet.x, nearJet.y) < 230) {
          ship.aaCooldown = 0.85;
          const hitChance = clamp(0.65 * jamFactor * (1 - nearJet.spec.stealth) * this.weather.accuracyMult, 0.08, 0.85);
          // Visual flak burst
          this.particles.push({
            x: nearJet.x + (Math.random() - 0.5) * 24,
            y: nearJet.y + (Math.random() - 0.5) * 24,
            vx: 0,
            vy: 0,
            life: 0.25,
            maxLife: 0.25,
            size: 7,
            color: 'rgba(248, 113, 113, 0.65)'
          });
          if (Math.random() < hitChance) {
            nearJet.hp -= Math.max(4, Math.round(ship.spec.aaPower * 0.45));
          }
        }
      }

      // Rival carrier launches enemy jets
      if (ship.spec.launchesJets && ship.launchTimer <= 0) {
        ship.launchTimer = ship.spec.launchInterval;
        const activeFromThis = this.enemyJets.filter((ej) => ej.homeId === ship.id).length;
        if (activeFromThis < ship.spec.maxEnemyJets) {
          this.enemyJets.push({
            id: `ejet-${this.nextEntityId++}`,
            homeId: ship.id,
            x: ship.x,
            y: ship.y,
            angle: angToCarrier,
            hp: 65,
            maxHp: 65,
            speed: 158,
            fireCooldown: 0.8,
            orbitAngle: Math.random() * Math.PI * 2
          });
        }
      }

      // Sunk check
      if (ship.hp <= 0) {
        this.spawnExplosion(ship.x, ship.y, ship.spec.size * 1.4, '#f97316');
        audio.playExplosion(true);
        this.bountyEarned += ship.spec.bounty;
        this.shipsSunk += 1;
        this.addFloatingText(ship.x, ship.y - 24, `+$${ship.spec.bounty} SUNK ${ship.spec.code}`, '#22c55e');
        if (this.priorityTargetId === ship.id) this.priorityTargetId = null;
        this.enemyShips.splice(i, 1);
      }
    }
  }

  updateEnemyJets(dt) {
    for (let i = this.enemyJets.length - 1; i >= 0; i--) {
      const ej = this.enemyJets[i];
      ej.fireCooldown = Math.max(0, ej.fireCooldown - dt);

      // Target nearest friendly jet if close, otherwise strike player carrier
      let target = this.getNearestFromList(ej.x, ej.y, this.friendlyJets);
      let attackingCarrier = false;
      if (!target || dist(ej.x, ej.y, target.x, target.y) > 280) {
        target = this.carrier;
        attackingCarrier = true;
      }

      const d = dist(ej.x, ej.y, target.x, target.y);
      let tx = target.x;
      let ty = target.y;
      if (d < 130) {
        ej.orbitAngle += dt * 1.6;
        tx = target.x + Math.cos(ej.orbitAngle) * 145;
        ty = target.y + Math.sin(ej.orbitAngle) * 145;
      }

      const desired = angleTo(ej.x, ej.y, tx, ty);
      ej.angle += clamp(angleDiff(ej.angle, desired), -3.0 * dt, 3.0 * dt);
      ej.x = clamp(ej.x + Math.cos(ej.angle) * ej.speed * dt, 20, this.worldW - 20);
      ej.y = clamp(ej.y + Math.sin(ej.angle) * ej.speed * dt, 20, this.worldH - 20);

      if (d < 200 && ej.fireCooldown <= 0) {
        ej.fireCooldown = 1.5;
        const ang = angleTo(ej.x, ej.y, target.x, target.y);
        this.projectiles.push({
          id: `ejproj-${this.nextEntityId++}`,
          team: 'enemy',
          kind: attackingCarrier ? 'missile' : 'bullet',
          x: ej.x,
          y: ej.y,
          vx: Math.cos(ang) * 290,
          vy: Math.sin(ang) * 290,
          speed: 290,
          damage: attackingCarrier ? 16 : 11,
          targetId: attackingCarrier ? 'carrier' : target.id,
          life: 2.2,
          color: '#fb7185'
        });
      }

      if (ej.hp <= 0) {
        this.spawnExplosion(ej.x, ej.y, 16, '#fb923c');
        audio.playExplosion(false);
        this.bountyEarned += 75;
        this.addFloatingText(ej.x, ej.y - 16, '+$75 BANDIT', '#38bdf8');
        this.enemyJets.splice(i, 1);
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Homing guidance for missiles
      if (p.kind === 'missile' || p.kind === 'aam' || p.kind === 'asm') {
        const target = this.findTargetById(p.targetId, p.team);
        if (target) {
          const desired = angleTo(p.x, p.y, target.x, target.y);
          const cur = Math.atan2(p.vy, p.vx);
          const next = cur + clamp(angleDiff(cur, desired), -3.2 * dt, 3.2 * dt);
          p.vx = Math.cos(next) * p.speed;
          p.vy = Math.sin(next) * p.speed;
        }
        // Smoke trail
        if (Math.random() < 0.45) {
          this.particles.push({
            x: p.x,
            y: p.y,
            vx: (Math.random() - 0.5) * 10,
            vy: (Math.random() - 0.5) * 10,
            life: 0.35,
            maxLife: 0.35,
            size: 2.5,
            color: 'rgba(203, 213, 225, 0.45)'
          });
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      let hit = false;

      if (p.team === 'friendly') {
        // CIWS intercepting enemy missiles
        if (p.kind === 'ciws') {
          for (let j = this.projectiles.length - 1; j >= 0; j--) {
            const ep = this.projectiles[j];
            if (ep.team === 'enemy' && ep.kind === 'missile' && dist(p.x, p.y, ep.x, ep.y) < 18) {
              this.spawnExplosion(ep.x, ep.y, 10, '#fde047');
              this.projectiles.splice(j, 1);
              if (j < i) i--;
              hit = true;
              break;
            }
          }
        }
        // Hit enemy jets
        if (!hit) {
          for (const ej of this.enemyJets) {
            if (dist(p.x, p.y, ej.x, ej.y) < 16) {
              ej.hp -= p.damage;
              if (ej.hp <= 0 && p.ownerSlot) p.ownerSlot.kills += 1;
              this.spawnExplosion(p.x, p.y, 8, '#38bdf8');
              hit = true;
              break;
            }
          }
        }
        // Hit enemy ships
        if (!hit && p.kind !== 'ciws') {
          for (const ship of this.enemyShips) {
            if (dist(p.x, p.y, ship.x, ship.y) < ship.spec.size + 8) {
              ship.hp -= p.damage;
              if (ship.hp <= 0 && p.ownerSlot) p.ownerSlot.kills += 1;
              this.spawnExplosion(p.x, p.y, 12, '#f59e0b');
              audio.playExplosion(false);
              hit = true;
              break;
            }
          }
        }
      } else {
        // Enemy projectile vs friendly jets
        for (const fj of this.friendlyJets) {
          if (dist(p.x, p.y, fj.x, fj.y) < 14) {
            fj.hp -= p.damage;
            this.spawnExplosion(p.x, p.y, 7, '#ef4444');
            hit = true;
            break;
          }
        }
        // Enemy projectile vs player carrier
        if (!hit && dist(p.x, p.y, this.carrier.x, this.carrier.y) < 38) {
          const reduced = Math.max(2, Math.round(p.damage * (1 - this.stats.armorReduction)));
          this.carrier.hp -= reduced;
          this.spawnExplosion(p.x, p.y, 14, '#ef4444');
          audio.playExplosion(false);
          this.addFloatingText(this.carrier.x + (Math.random() - 0.5) * 30, this.carrier.y - 24, `-${reduced}`, '#ef4444');
          hit = true;
        }
      }

      if (hit) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
    for (let i = this.wakes.length - 1; i >= 0; i--) {
      const w = this.wakes[i];
      w.life -= dt;
      if (w.life <= 0) this.wakes.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      ft.y -= 24 * dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  updateRain(dt) {
    if (this.rainDrops.length === 0) return;
    for (const r of this.rainDrops) {
      r.x -= r.speed * 0.25 * dt;
      r.y += r.speed * dt;
      if (r.y > this.viewH) {
        r.y = -20;
        r.x = Math.random() * (this.viewW + 200);
      }
      if (r.x < -40) r.x = this.viewW + 40;
    }
  }

  updateCamera(dt) {
    const targetX = clamp(this.carrier.x, this.viewW / 2, Math.max(this.viewW / 2, this.worldW - this.viewW / 2));
    const targetY = clamp(this.carrier.y, this.viewH / 2, Math.max(this.viewH / 2, this.worldH - this.viewH / 2));
    this.camera.x += (targetX - this.camera.x) * Math.min(1, dt * 4.5);
    this.camera.y += (targetY - this.camera.y) * Math.min(1, dt * 4.5);
  }

  // --- HELPERS ---

  getPriorityEnemyShip() {
    if (!this.priorityTargetId) return null;
    return this.enemyShips.find((s) => s.id === this.priorityTargetId) || null;
  }

  getNearestEnemyShip(x, y) {
    return this.getNearestFromList(x, y, this.enemyShips);
  }

  getNearestFromList(x, y, list) {
    let best = null;
    let bestD = Infinity;
    for (const item of list) {
      const d = dist(x, y, item.x, item.y);
      if (d < bestD) {
        bestD = d;
        best = item;
      }
    }
    return best;
  }

  findTargetById(id, team) {
    if (!id) return null;
    if (id === 'carrier') return this.carrier;
    if (team === 'friendly') {
      return this.enemyShips.find((s) => s.id === id) || this.enemyJets.find((j) => j.id === id) || null;
    }
    return this.friendlyJets.find((j) => j.id === id) || null;
  }

  spawnExplosion(x, y, size, color) {
    const count = Math.min(20, Math.max(6, Math.round(size * 0.55)));
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * (size * 2.8);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.3 + Math.random() * 0.45,
        maxLife: 0.75,
        size: 2.5 + Math.random() * (size * 0.22),
        color
      });
    }
  }

  addFloatingText(x, y, text, color) {
    this.floatingTexts.push({ x, y, text, color, life: 1.35, maxLife: 1.35 });
  }

  getHudSnapshot() {
    return {
      hp: Math.round(this.carrier.hp),
      maxHp: this.carrier.maxHp,
      fuel: Math.round(this.carrier.fuel),
      maxFuel: this.stats.maxFuel,
      ordnance: Math.round(this.carrier.ordnance),
      maxOrdnance: this.stats.maxOrdnance,
      speed: Math.round(Math.abs(this.carrier.speed)),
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
        callsign: j.callsign,
        role: j.spec.role,
        color: j.spec.color,
        state: j.state,
        fuelPct: Math.round((j.fuel / j.spec.maxFuel) * 100),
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

    // Sync persistent state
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

    // Carrier hull, fuel, ordnance, wear & crew fatigue
    this.state.hull = outcome === 'defeat' ? Math.round(this.carrier.maxHp * 0.25) : Math.max(50, Math.round(this.carrier.hp));
    this.state.fuel = Math.max(0, Math.round(this.carrier.fuel));
    this.state.ordnance = Math.max(0, Math.round(this.carrier.ordnance));

    const wearMitigation = 1 - (this.state.upgrades.catapult - 1) * 0.12 - (this.state.crew.engineering - 1) * 0.06;
    const catWear = Math.round(this.carrier.launchesMade * 2.4 * this.weather.launchDelayMult * Math.max(0.3, wearMitigation));
    const radarWear = Math.round((4 + this.operation.difficulty * 1.6) * (2 - this.weather.radarMult));
    this.state.catapultHealth = clamp(this.state.catapultHealth - catWear, 15, 100);
    this.state.radarCalibration = clamp(this.state.radarCalibration - radarWear, 20, 100);
    this.state.fatigue = clamp(this.state.fatigue + 10 + this.operation.difficulty * 2, 0, 100);

    // Sync surviving jets back to state
    const survivingJets = [];
    for (const slot of this.deckJets) {
      if (slot.state === 'DESTROYED') continue;
      const orig = this.state.jets.find((j) => j.uid === slot.uid);
      if (!orig) continue;
      if (slot.entity) {
        orig.fuel = Math.round(slot.entity.fuel);
        orig.ammo = slot.entity.ammo;
        orig.condition = clamp(Math.round((slot.entity.hp / slot.entity.maxHp) * 100) - 4, 15, 100);
      } else {
        orig.fuel = Math.round(slot.fuel);
        orig.ammo = slot.ammo;
        orig.condition = clamp(slot.condition, 15, 100);
      }
      orig.kills = slot.kills;
      orig.sorties = slot.sorties;
      orig.status = orig.condition < 45 ? 'DAMAGED' : 'READY';
      survivingJets.push(orig);
    }
    this.state.jets = survivingJets;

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

  // --- RENDERING ---

  render() {
    const ctx = this.ctx;
    ctx.save();

    // 1. Deep tactical ocean fill
    ctx.fillStyle = '#071521';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // Camera transform
    const ox = this.viewW / 2 - this.camera.x;
    const oy = this.viewH / 2 - this.camera.y;
    ctx.translate(ox, oy);

    this.drawOcean(ctx);
    this.drawWakes(ctx);
    this.drawRadarRings(ctx);
    this.drawWaypoint(ctx);
    this.drawEnemyShips(ctx);
    this.drawCarrier(ctx);
    this.drawFriendlyJets(ctx);
    this.drawEnemyJets(ctx);
    this.drawProjectiles(ctx);
    this.drawParticles(ctx);
    this.drawFloatingTexts(ctx);

    ctx.restore();

    // Screen-space weather overlays
    this.drawWeatherOverlay(ctx);
    this.drawMinimap(ctx);
  }

  drawOcean(ctx) {
    // Subtle coordinate grid
    const grid = 140;
    const startX = Math.floor((this.camera.x - this.viewW / 2) / grid) * grid;
    const endX = this.camera.x + this.viewW / 2 + grid;
    const startY = Math.floor((this.camera.y - this.viewH / 2) / grid) * grid;
    const endY = this.camera.y + this.viewH / 2 + grid;

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += grid) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += grid) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // Animated ocean swell crests
    const waveStep = 95;
    const drift = this.time * (14 + this.weather.windSpeed * 0.4);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += waveStep) {
      for (let y = startY; y <= endY; y += waveStep) {
        const wx = x + Math.sin(y * 0.01 + this.time * 1.1) * 14 + (drift % waveStep);
        const wy = y + Math.cos(x * 0.008 + this.time * 0.8) * 6;
        ctx.moveTo(wx - 12, wy);
        ctx.quadraticCurveTo(wx, wy - 4, wx + 12, wy);
      }
    }
    ctx.stroke();

    // World theater boundary
    ctx.strokeStyle = 'rgba(232, 168, 56, 0.28)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(20, 20, this.worldW - 40, this.worldH - 40);
    ctx.setLineDash([]);
  }

  drawWakes(ctx) {
    for (const w of this.wakes) {
      const alpha = (w.life / w.maxLife) * 0.28;
      ctx.save();
      ctx.translate(w.x, w.y);
      ctx.rotate(w.angle);
      ctx.strokeStyle = `rgba(186, 230, 253, ${alpha})`;
      ctx.lineWidth = 2;
      const spread = (1 - w.life / w.maxLife) * 18 + w.width * 0.35;
      ctx.beginPath();
      ctx.moveTo(0, -spread);
      ctx.lineTo(-10, -spread * 1.15);
      ctx.moveTo(0, spread);
      ctx.lineTo(-10, spread * 1.15);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawRadarRings(ctx) {
    const c = this.carrier;
    const effRange = this.stats.radarRange * this.weather.radarMult;

    // Outer radar perimeter
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(c.x, c.y, effRange, 0, Math.PI * 2);
    ctx.stroke();

    // Radar sweep cone
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.radarAngle);
    const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, effRange);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, effRange, -0.22, 0.0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // ECM Pulse ring when active
    if (c.ecmActiveTimer > 0) {
      const pulse = 180 + Math.sin(this.time * 8) * 18;
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(c.x, c.y, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  drawWaypoint(ctx) {
    if (!this.waypoint) return;
    const w = this.waypoint;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(this.carrier.x, this.carrier.y);
    ctx.lineTo(w.x, w.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(w.x, w.y, 8, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawCarrier(ctx) {
    const c = this.carrier;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.angle);

    // Hull shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.roundRect(-48, -17, 96, 36, 6);
    ctx.fill();

    // Main flight deck
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-46, -15);
    ctx.lineTo(44, -13);
    ctx.lineTo(50, 0);
    ctx.lineTo(44, 15);
    ctx.lineTo(-46, 17);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Angled landing runway stripe
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(-40, 8);
    ctx.lineTo(36, -6);
    ctx.stroke();
    ctx.setLineDash([]);

    // Forward catapult tracks
    ctx.strokeStyle = c.catapultCooldown > 0 ? '#f59e0b' : '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(8, -7);
    ctx.lineTo(42, -7);
    ctx.moveTo(8, 3);
    ctx.lineTo(42, 3);
    ctx.stroke();

    // Island superstructure (starboard side)
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.fillRect(-10, 8, 22, 9);
    ctx.strokeRect(-10, 8, 22, 9);

    // Rotating radar bar on island
    ctx.save();
    ctx.translate(2, 12);
    ctx.rotate(c.radarAngle * 2);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-5, 0);
    ctx.lineTo(5, 0);
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Carrier Hull bar
    this.drawHealthBar(ctx, c.x, c.y + 30, 68, c.hp / c.maxHp, '#22c55e');
  }

  drawEnemyShips(ctx) {
    for (const ship of this.enemyShips) {
      const s = ship.spec.size;
      ctx.save();
      ctx.translate(ship.x, ship.y);
      ctx.rotate(ship.angle);

      // Ship hull silhouette
      ctx.fillStyle = '#291c22';
      ctx.strokeStyle = ship.spec.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(s * 1.15, 0);
      ctx.lineTo(s * 0.5, -s * 0.42);
      ctx.lineTo(-s * 1.0, -s * 0.36);
      ctx.lineTo(-s * 1.0, s * 0.36);
      ctx.lineTo(s * 0.5, s * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Superstructure
      ctx.fillStyle = ship.spec.color;
      ctx.fillRect(-s * 0.35, -s * 0.16, s * 0.55, s * 0.32);

      ctx.restore();

      // Priority target reticle
      if (this.priorityTargetId === ship.id) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(ship.x, ship.y, s + 12, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Label & HP bar
      ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(ship.spec.code, ship.x, ship.y - s - 8);
      this.drawHealthBar(ctx, ship.x, ship.y + s + 10, Math.max(32, s * 1.4), ship.hp / ship.maxHp, '#ef4444');
    }
  }

  drawFriendlyJets(ctx) {
    for (const jet of this.friendlyJets) {
      // Support bubbles (ECM / Tanker)
      if (jet.spec.ecmRadius > 0) {
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
        ctx.fillStyle = 'rgba(167, 139, 250, 0.05)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(jet.x, jet.y, jet.spec.ecmRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (jet.spec.tankerRadius > 0) {
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
        ctx.fillStyle = 'rgba(52, 211, 153, 0.05)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(jet.x, jet.y, jet.spec.tankerRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(jet.x, jet.y);
      ctx.rotate(jet.angle);

      // Swept-wing jet chevron
      ctx.fillStyle = jet.spec.color;
      ctx.strokeStyle = jet.spec.accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Afterburner glow
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(-5, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Callsign & RTB tag
      ctx.fillStyle = jet.mode === 'RTB' ? '#f59e0b' : '#cbd5e1';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(jet.mode === 'RTB' ? `${jet.slot.callsign} RTB` : jet.slot.callsign, jet.x, jet.y - 13);
    }
  }

  drawEnemyJets(ctx) {
    for (const ej of this.enemyJets) {
      ctx.save();
      ctx.translate(ej.x, ej.y);
      ctx.rotate(ej.angle);

      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, -7);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  }

  drawProjectiles(ctx) {
    for (const p of this.projectiles) {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.kind === 'ciws' ? 1.5 : 2.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      ctx.stroke();
    }
  }

  drawParticles(ctx) {
    for (const pt of this.particles) {
      const alpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawFloatingTexts(ctx) {
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (const ft of this.floatingTexts) {
      ctx.globalAlpha = clamp(ft.life / ft.maxLife, 0, 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  drawWeatherOverlay(ctx) {
    if (this.weather.fogAlpha > 0) {
      ctx.fillStyle = `rgba(148, 163, 184, ${this.weather.fogAlpha})`;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }
    if (this.rainDrops.length > 0) {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const r of this.rainDrops) {
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(r.x - r.len * 0.25, r.y + r.len);
      }
      ctx.stroke();
    }
  }

  drawMinimap(ctx) {
    const mw = 176;
    const mh = 110;
    const mx = 16;
    const my = 68;

    ctx.save();
    ctx.fillStyle = 'rgba(16, 18, 24, 0.88)';
    ctx.strokeStyle = 'rgba(238, 240, 245, 0.12)';
    ctx.lineWidth = 1;
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeRect(mx, my, mw, mh);

    const sx = mw / this.worldW;
    const sy = mh / this.worldH;

    // Carrier dot
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(mx + this.carrier.x * sx - 3, my + this.carrier.y * sy - 2, 6, 4);

    // Friendly jets
    ctx.fillStyle = '#7dd3fc';
    for (const fj of this.friendlyJets) {
      ctx.fillRect(mx + fj.x * sx - 1, my + fj.y * sy - 1, 2.5, 2.5);
    }

    // Enemy ships
    ctx.fillStyle = '#ef4444';
    for (const es of this.enemyShips) {
      ctx.fillRect(mx + es.x * sx - 2.5, my + es.y * sy - 2.5, 5, 5);
    }

    // Enemy jets
    ctx.fillStyle = '#fb923c';
    for (const ej of this.enemyJets) {
      ctx.fillRect(mx + ej.x * sx - 1, my + ej.y * sy - 1, 2, 2);
    }

    ctx.restore();
  }

  drawHealthBar(ctx, x, y, width, pct, color) {
    const clamped = clamp(pct, 0, 1);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x - width / 2, y, width, 4);
    ctx.fillStyle = clamped < 0.3 ? '#ef4444' : color;
    ctx.fillRect(x - width / 2, y, width * clamped, 4);
  }
}

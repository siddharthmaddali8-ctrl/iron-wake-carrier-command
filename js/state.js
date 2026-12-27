// IRON WAKE: Carrier Command — Persistent State & Deep Simulation Logic

import {
  CARRIER_UPGRADES,
  CREW_DEPARTMENTS,
  JET_CATALOG,
  OPERATIONS,
  WEATHER_TYPES
} from './data.js';

const SAVE_KEY = 'iron_wake_carrier_save_v1';

let jetUidCounter = 1;

export function createJetInstance(typeId, callsignNum) {
  const spec = JET_CATALOG[typeId];
  const uid = `jet-${Date.now().toString(36)}-${jetUidCounter++}`;
  const prefixMap = {
    hornet: 'VIPER',
    tomcat: 'GHOST',
    intruder: 'HAMMER',
    growler: 'STATIC',
    lightning: 'SPECTRE',
    stingray: 'TANKER'
  };
  return {
    uid,
    typeId,
    callsign: `${prefixMap[typeId] || 'WING'}-${String(callsignNum).padStart(2, '0')}`,
    condition: 100, // 0..100 airframe integrity
    fuel: spec.maxFuel,
    ammo: spec.maxAmmo,
    kills: 0,
    sorties: 0,
    status: 'READY', // READY | SERVICING | DAMAGED
    serviceTimer: 0
  };
}

export function createInitialState() {
  return {
    carrierName: 'CVN-41 RESOLUTE',
    day: 1,
    funds: 1200,
    hull: 800,
    fuel: 1000, // Carrier JP-5 reserve
    maxFuel: 1000,
    ordnance: 160, // Carrier magazine missiles/bombs
    maxOrdnance: 160,
    catapultHealth: 100, // 0..100 wear
    radarCalibration: 100, // 0..100
    morale: 85, // 0..100
    fatigue: 12, // 0..100
    upgrades: {
      hull: 1,
      catapult: 1,
      radar: 1,
      propulsion: 1,
      defense: 1,
      hangar: 1
    },
    crew: {
      deck: 1,
      engineering: 1,
      pilots: 1,
      cic: 1
    },
    jets: [
      createJetInstance('hornet', 1),
      createJetInstance('hornet', 2),
      createJetInstance('hornet', 3)
    ],
    completedOps: [],
    stats: {
      battlesWon: 0,
      battlesFought: 0,
      shipsSunk: 0,
      jetsLost: 0,
      totalEarned: 1200
    },
    lastDebrief: null
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    const base = createInitialState();
    return {
      ...base,
      ...parsed,
      upgrades: { ...base.upgrades, ...(parsed.upgrades || {}) },
      crew: { ...base.crew, ...(parsed.crew || {}) },
      stats: { ...base.stats, ...(parsed.stats || {}) }
    };
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function resetState() {
  localStorage.removeItem(SAVE_KEY);
  return createInitialState();
}

// Derived carrier stats from upgrades + crew + maintenance + morale
export function getCarrierStats(state) {
  const u = state.upgrades;
  const c = state.crew;
  const moraleFactor = 0.8 + (state.morale / 100) * 0.25 - (state.fatigue / 100) * 0.15;

  const maxHull = 800 + (u.hull - 1) * 260;
  const armorReduction = (u.hull - 1) * 0.06;
  const maxJets = 4 + (u.hangar - 1) * 2;
  const maxFuel = 1000 + (u.propulsion - 1) * 280;
  const maxOrdnance = 160 + (u.defense - 1) * 45 + (u.hangar - 1) * 20;

  // Catapult launch cooldown (seconds)
  const catPenalty = state.catapultHealth < 45 ? 1.35 : state.catapultHealth < 75 ? 1.12 : 1.0;
  const launchCycle = Math.max(
    1.1,
    (3.8 - (u.catapult - 1) * 0.45) * (1 - (c.deck - 1) * 0.08) * catPenalty / Math.max(0.75, moraleFactor)
  );

  // Radar range
  const radarCalFactor = 0.65 + (state.radarCalibration / 100) * 0.35;
  const radarRange = Math.round((440 + (u.radar - 1) * 75 + (c.cic - 1) * 28) * radarCalFactor);

  // Carrier speed & turn rate
  const speed = 46 + (u.propulsion - 1) * 8;
  const turnRate = 0.65 + (u.propulsion - 1) * 0.12;

  // CIWS / SAM defense
  const ciwsRate = (1.0 + (u.defense - 1) * 0.35) * (1 + (c.cic - 1) * 0.07) * Math.max(0.75, moraleFactor);
  const salvoCount = 2 + u.defense;
  const salvoCooldown = Math.max(8, 16 - (c.cic - 1) * 1.4 - (u.radar - 1) * 0.6);
  const ecmCooldown = Math.max(12, 22 - (c.cic - 1) * 1.6 - (u.radar - 1) * 0.8);
  const dcuHealAmount = Math.round(maxHull * (0.14 + (c.engineering - 1) * 0.035));
  const repairDiscount = 1 - (c.engineering - 1) * 0.08;
  const pilotSkillMult = (1 + (c.pilots - 1) * 0.1) * Math.max(0.8, moraleFactor);
  const deckTurnaroundSpeed = (1 + (u.hangar - 1) * 0.18 + (c.deck - 1) * 0.14) * Math.max(0.75, moraleFactor);

  return {
    maxHull,
    armorReduction,
    maxJets,
    maxFuel,
    maxOrdnance,
    launchCycle,
    radarRange,
    speed,
    turnRate,
    ciwsRate,
    salvoCount,
    salvoCooldown,
    ecmCooldown,
    dcuHealAmount,
    repairDiscount,
    pilotSkillMult,
    deckTurnaroundSpeed
  };
}

export function getUpgradeCost(upgradeId, currentLevel) {
  const def = CARRIER_UPGRADES[upgradeId];
  if (!def || currentLevel >= def.maxLevel) return null;
  return Math.round(def.baseCost * Math.pow(def.costMult, currentLevel - 1));
}

export function getCrewCost(deptId, currentLevel) {
  const def = CREW_DEPARTMENTS[deptId];
  if (!def || currentLevel >= def.maxLevel) return null;
  return Math.round(def.baseHireCost * Math.pow(1.65, currentLevel - 1));
}

export function buyUpgrade(state, upgradeId) {
  const lvl = state.upgrades[upgradeId];
  const cost = getUpgradeCost(upgradeId, lvl);
  if (cost === null || state.funds < cost) return { ok: false, reason: 'Insufficient funds or max level.' };
  state.funds -= cost;
  state.upgrades[upgradeId] = lvl + 1;
  const stats = getCarrierStats(state);
  if (upgradeId === 'hull') {
    state.hull = Math.min(stats.maxHull, state.hull + 260);
  }
  state.maxFuel = stats.maxFuel;
  state.maxOrdnance = stats.maxOrdnance;
  saveState(state);
  return { ok: true };
}

export function upgradeCrew(state, deptId) {
  const lvl = state.crew[deptId];
  const cost = getCrewCost(deptId, lvl);
  if (cost === null || state.funds < cost) return { ok: false, reason: 'Insufficient funds or max rank.' };
  state.funds -= cost;
  state.crew[deptId] = lvl + 1;
  state.morale = Math.min(100, state.morale + 5);
  saveState(state);
  return { ok: true };
}

export function buyJet(state, typeId) {
  const spec = JET_CATALOG[typeId];
  const stats = getCarrierStats(state);
  if (!spec) return { ok: false, reason: 'Unknown aircraft.' };
  if (state.jets.length >= stats.maxJets) return { ok: false, reason: 'Hangar bay full. Upgrade Hangar.' };
  if (state.funds < spec.cost) return { ok: false, reason: 'Insufficient funds.' };
  state.funds -= spec.cost;
  const nextNum = state.jets.filter((j) => j.typeId === typeId).length + 1;
  state.jets.push(createJetInstance(typeId, nextNum));
  saveState(state);
  return { ok: true };
}

export function scrapJet(state, uid) {
  const idx = state.jets.findIndex((j) => j.uid === uid);
  if (idx === -1) return { ok: false };
  const jet = state.jets[idx];
  const spec = JET_CATALOG[jet.typeId];
  const refund = Math.round(spec.cost * 0.45 * (0.4 + 0.6 * (jet.condition / 100)));
  state.jets.splice(idx, 1);
  state.funds += refund;
  saveState(state);
  return { ok: true, refund };
}

export function getJetRepairCost(state, jet) {
  const spec = JET_CATALOG[jet.typeId];
  const stats = getCarrierStats(state);
  const missingCond = Math.max(0, 100 - jet.condition);
  const condCost = missingCond * (spec.cost * 0.0028) * stats.repairDiscount;
  return Math.ceil(condCost);
}

export function serviceJet(state, uid) {
  const jet = state.jets.find((j) => j.uid === uid);
  if (!jet) return { ok: false };
  const spec = JET_CATALOG[jet.typeId];
  const cost = getJetRepairCost(state, jet);
  if (state.funds < cost) return { ok: false, reason: 'Insufficient funds.' };

  const fuelNeeded = Math.max(0, spec.maxFuel - jet.fuel);
  const ammoNeeded = Math.max(0, spec.maxAmmo - jet.ammo);
  const fuelTaken = Math.min(state.fuel, fuelNeeded);
  const ammoTaken = Math.min(state.ordnance, ammoNeeded);

  state.funds -= cost;
  state.fuel = Math.max(0, state.fuel - fuelTaken);
  state.ordnance = Math.max(0, state.ordnance - ammoTaken);
  jet.condition = 100;
  jet.fuel = Math.min(spec.maxFuel, jet.fuel + fuelTaken);
  jet.ammo = Math.min(spec.maxAmmo, jet.ammo + ammoTaken);
  jet.status = 'READY';
  saveState(state);
  return { ok: true, cost };
}

export function serviceAllJets(state) {
  let totalCost = 0;
  for (const jet of state.jets) {
    totalCost += getJetRepairCost(state, jet);
  }
  if (state.funds < totalCost) return { ok: false, reason: `Need $${totalCost} to service air wing.` };
  for (const jet of state.jets) {
    serviceJet(state, jet.uid);
  }
  return { ok: true, totalCost };
}

export function getCarrierMaintenanceCosts(state) {
  const stats = getCarrierStats(state);
  const missingHull = Math.max(0, stats.maxHull - state.hull);
  const hullCost = Math.ceil(missingHull * 0.45 * stats.repairDiscount);

  const missingFuel = Math.max(0, stats.maxFuel - state.fuel);
  const fuelCost = Math.ceil(missingFuel * 0.16);

  const missingOrd = Math.max(0, stats.maxOrdnance - state.ordnance);
  const ordCost = Math.ceil(missingOrd * 1.4);

  const catCost = Math.ceil(Math.max(0, 100 - state.catapultHealth) * 2.6 * stats.repairDiscount);
  const radarCost = Math.ceil(Math.max(0, 100 - state.radarCalibration) * 2.1 * stats.repairDiscount);

  return { hullCost, fuelCost, ordCost, catCost, radarCost };
}

export function performCarrierMaintenance(state, type) {
  const stats = getCarrierStats(state);
  const costs = getCarrierMaintenanceCosts(state);
  if (type === 'hull' && costs.hullCost > 0) {
    if (state.funds < costs.hullCost) return { ok: false, reason: 'Insufficient funds.' };
    state.funds -= costs.hullCost;
    state.hull = stats.maxHull;
  } else if (type === 'fuel' && costs.fuelCost > 0) {
    if (state.funds < costs.fuelCost) return { ok: false, reason: 'Insufficient funds.' };
    state.funds -= costs.fuelCost;
    state.fuel = stats.maxFuel;
  } else if (type === 'ordnance' && costs.ordCost > 0) {
    if (state.funds < costs.ordCost) return { ok: false, reason: 'Insufficient funds.' };
    state.funds -= costs.ordCost;
    state.ordnance = stats.maxOrdnance;
  } else if (type === 'catapult' && costs.catCost > 0) {
    if (state.funds < costs.catCost) return { ok: false, reason: 'Insufficient funds.' };
    state.funds -= costs.catCost;
    state.catapultHealth = 100;
  } else if (type === 'radar' && costs.radarCost > 0) {
    if (state.funds < costs.radarCost) return { ok: false, reason: 'Insufficient funds.' };
    state.funds -= costs.radarCost;
    state.radarCalibration = 100;
  } else if (type === 'rest') {
    const restCost = 120;
    if (state.funds < restCost) return { ok: false, reason: 'Need $120 for port liberty & R&R.' };
    state.funds -= restCost;
    state.day += 1;
    state.fatigue = Math.max(0, state.fatigue - 38);
    state.morale = Math.min(100, state.morale + 18);
  } else if (type === 'all') {
    const total = costs.hullCost + costs.fuelCost + costs.ordCost + costs.catCost + costs.radarCost;
    if (total === 0) return { ok: true };
    if (state.funds < total) return { ok: false, reason: `Need $${total} for full port turnaround.` };
    state.funds -= total;
    state.hull = stats.maxHull;
    state.fuel = stats.maxFuel;
    state.ordnance = stats.maxOrdnance;
    state.catapultHealth = 100;
    state.radarCalibration = 100;
  } else {
    return { ok: false, reason: 'Already at 100%.' };
  }
  saveState(state);
  return { ok: true };
}

export function getWeather(weatherId) {
  return WEATHER_TYPES[weatherId] || WEATHER_TYPES.calm;
}

export function getOperationById(opId) {
  return OPERATIONS.find((o) => o.id === opId) || OPERATIONS[0];
}

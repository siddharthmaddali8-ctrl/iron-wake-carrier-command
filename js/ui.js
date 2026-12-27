// IRON WAKE: Carrier Command — Tactical CIC & Port Command UI Renderer

import {
  CARRIER_UPGRADES,
  CREW_DEPARTMENTS,
  ENEMY_SHIP_TYPES,
  JET_CATALOG,
  OPERATIONS,
  WEATHER_TYPES
} from './data.js';
import {
  buyJet,
  buyUpgrade,
  getCarrierMaintenanceCosts,
  getCarrierStats,
  getCrewCost,
  getJetRepairCost,
  getUpgradeCost,
  performCarrierMaintenance,
  scrapJet,
  serviceAllJets,
  serviceJet,
  upgradeCrew
} from './state.js';
import { audio } from './audio.js';

export function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function pctClass(val) {
  if (val >= 70) return 'good';
  if (val >= 40) return 'warn';
  return 'crit';
}

function barColorClass(val) {
  if (val >= 70) return 'green';
  if (val >= 40) return 'amber';
  return 'red';
}

export function renderTelemetryBar(state, combatSnap = null) {
  const stats = getCarrierStats(state);
  const hull = combatSnap ? combatSnap.hp : state.hull;
  const maxHull = combatSnap ? combatSnap.maxHp : stats.maxHull;
  const fuel = combatSnap ? combatSnap.fuel : state.fuel;
  const maxFuel = combatSnap ? combatSnap.maxFuel : stats.maxFuel;
  const ord = combatSnap ? combatSnap.ordnance : state.ordnance;
  const maxOrd = combatSnap ? combatSnap.maxOrdnance : stats.maxOrdnance;

  const hullPct = Math.round((hull / maxHull) * 100);
  const fuelPct = Math.round((fuel / maxFuel) * 100);
  const ordPct = Math.round((ord / maxOrd) * 100);

  document.getElementById('carrier-name-label').textContent = state.carrierName;
  document.getElementById('day-badge').textContent = `DAY ${String(state.day).padStart(2, '0')}`;

  const strip = document.getElementById('telemetry-strip');
  strip.innerHTML = `
    <div class="tele-item">
      <span class="tele-label">FUNDS</span>
      <span class="tele-value funds">$${state.funds.toLocaleString()}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">HULL</span>
      <span class="tele-value ${pctClass(hullPct)}">${hull}/${maxHull}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">JP-5 FUEL</span>
      <span class="tele-value ${pctClass(fuelPct)}">${fuel}/${maxFuel}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">ORDNANCE</span>
      <span class="tele-value ${pctClass(ordPct)}">${ord}/${maxOrd}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">CATAPULTS</span>
      <span class="tele-value ${pctClass(state.catapultHealth)}">${state.catapultHealth}%</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">MORALE</span>
      <span class="tele-value ${pctClass(state.morale)}">${state.morale}%</span>
    </div>
  `;
}

export function renderPortView(state, activeTab, callbacks) {
  renderTelemetryBar(state);
  const container = document.getElementById('port-content');

  if (activeTab === 'operations') {
    renderOperationsTab(container, state, callbacks);
  } else if (activeTab === 'hangar') {
    renderHangarTab(container, state, callbacks);
  } else if (activeTab === 'carrier') {
    renderCarrierTab(container, state, callbacks);
  } else if (activeTab === 'crew') {
    renderCrewTab(container, state, callbacks);
  }
}

function renderOperationsTab(container, state, callbacks) {
  const stats = getCarrierStats(state);
  const costs = getCarrierMaintenanceCosts(state);
  const fullMaintCost = costs.hullCost + costs.fuelCost + costs.ordCost + costs.catCost + costs.radarCost;
  const readyJets = state.jets.filter((j) => j.condition >= 20).length;

  const opsHtml = OPERATIONS.map((op) => {
    const w = WEATHER_TYPES[op.weather];
    const cleared = state.completedOps.includes(op.id);
    const enemyCounts = {};
    for (const e of op.enemies) {
      enemyCounts[e] = (enemyCounts[e] || 0) + 1;
    }
    const fleetTags = Object.entries(enemyCounts)
      .map(([id, n]) => `<span class="meta-pill">${n}x ${ENEMY_SHIP_TYPES[id].code}</span>`)
      .join('');

    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker">${op.sector}</div>
            <div class="card-title">${op.name}</div>
          </div>
          <span class="badge ${cleared ? 'badge-green' : 'badge-amber'}">
            ${cleared ? 'CLEARED' : `THREAT ${op.difficulty}`}
          </span>
        </div>
        <p class="card-desc">${op.briefing}</p>
        <div class="meta-row">
          <span class="meta-pill">WEATHER: ${w.name} (${w.seaState})</span>
          <span class="meta-pill">RADAR: ${Math.round(w.radarMult * 100)}%</span>
          <span class="meta-pill">FUEL DRAW: ${Math.round(w.fuelBurnMult * 100)}%</span>
        </div>
        <div class="meta-row">${fleetTags}</div>
        <div class="card-footer">
          <span class="badge badge-amber">BOUNTY: $${op.reward.toLocaleString()} + SALVAGE</span>
          <button class="btn btn-primary" data-deploy="${op.id}" ${readyJets === 0 ? 'disabled' : ''}>
            DEPLOY TASK FORCE
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">THEATER OPERATIONS</h2>
        <p class="section-sub">Select a naval engagement. Destroy hostile fleets to earn funds for carrier upgrades and advanced aircraft.</p>
      </div>
    </div>

    <div class="readiness-banner">
      <div class="readiness-stats">
        <span>AIR WING: <strong>${readyJets}/${state.jets.length} READY</strong> (${stats.maxJets} MAX)</span>
        <span>RADAR: <strong>${stats.radarRange}m</strong></span>
        <span>CATAPULT CYCLE: <strong>${stats.launchCycle.toFixed(2)}s</strong></span>
        <span>BATTLES WON: <strong>${state.stats.battlesWon}</strong></span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${fullMaintCost > 0 ? `<button class="btn btn-amber btn-sm" id="btn-quick-turnaround">FULL TURNAROUND ($${fullMaintCost})</button>` : '<span class="badge badge-green">CARRIER 100% COMBAT READY</span>'}
      </div>
    </div>

    <div class="grid-2">${opsHtml}</div>
  `;

  container.querySelectorAll('[data-deploy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.playClick();
      callbacks.onDeploy(btn.dataset.deploy);
    });
  });

  const quickBtn = container.querySelector('#btn-quick-turnaround');
  if (quickBtn) {
    quickBtn.addEventListener('click', () => {
      const res = performCarrierMaintenance(state, 'all');
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('Carrier fully repaired, refueled, and calibrated.');
      callbacks.onRefresh();
    });
  }
}

function renderHangarTab(container, state, callbacks) {
  const stats = getCarrierStats(state);
  let totalServiceCost = 0;
  for (const j of state.jets) totalServiceCost += getJetRepairCost(state, j);

  const ownedHtml = state.jets.length === 0
    ? '<div class="card"><p class="card-desc">Hangar bay is empty! Purchase aircraft below before deploying.</p></div>'
    : state.jets.map((jet) => {
        const spec = JET_CATALOG[jet.typeId];
        const repairCost = getJetRepairCost(state, jet);
        const needsService = repairCost > 0 || jet.fuel < spec.maxFuel || jet.ammo < spec.maxAmmo;
        const fuelPct = Math.round((jet.fuel / spec.maxFuel) * 100);
        const ammoPct = Math.round((jet.ammo / spec.maxAmmo) * 100);

        return `
          <div class="card">
            <div class="card-top">
              <div>
                <div class="card-kicker" style="color:${spec.color}">${spec.code} · ${spec.role}</div>
                <div class="card-title">${jet.callsign}</div>
              </div>
              <span class="badge ${jet.condition >= 70 ? 'badge-green' : jet.condition >= 40 ? 'badge-amber' : 'badge-red'}">
                ${jet.condition >= 20 ? 'FLIGHT READY' : 'GROUNDED'}
              </span>
            </div>

            <div class="bar-group">
              <div class="bar-label-row"><span>AIRFRAME INTEGRITY</span><span>${jet.condition}%</span></div>
              <div class="bar-track"><div class="bar-fill ${barColorClass(jet.condition)}" style="width:${jet.condition}%"></div></div>
            </div>

            <div class="bar-group">
              <div class="bar-label-row"><span>FUEL / ORDNANCE</span><span>${fuelPct}% · ${jet.ammo}/${spec.maxAmmo}</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.min(fuelPct, ammoPct)}%"></div></div>
            </div>

            <div class="meta-row">
              <span class="meta-pill">SORTIES: ${jet.sorties}</span>
              <span class="meta-pill">KILLS: ${jet.kills}</span>
            </div>

            <div class="card-footer">
              <button class="btn btn-sm btn-ghost btn-danger-text" data-scrap="${jet.uid}">SCRAP</button>
              <button class="btn btn-sm ${needsService ? 'btn-amber' : 'btn-ghost'}" data-service="${jet.uid}" ${!needsService ? 'disabled' : ''}>
                ${needsService ? `SERVICE ($${repairCost})` : 'SERVICED'}
              </button>
            </div>
          </div>
        `;
      }).join('');

  const shopHtml = Object.values(JET_CATALOG).map((spec) => {
    const canBuy = state.jets.length < stats.maxJets && state.funds >= spec.cost;
    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker" style="color:${spec.color}">${spec.code} · ${spec.role}</div>
            <div class="card-title">${spec.name}</div>
          </div>
          <span class="badge badge-amber">$${spec.cost.toLocaleString()}</span>
        </div>
        <p class="card-desc">${spec.description}</p>
        <div class="meta-row">
          <span class="meta-pill">SPD ${spec.speed}</span>
          <span class="meta-pill">AA ${spec.antiAir}</span>
          <span class="meta-pill">AShM ${spec.antiShip}</span>
          <span class="meta-pill">HP ${spec.hp}</span>
          ${spec.stealth >= 0.3 ? `<span class="meta-pill">STEALTH ${Math.round(spec.stealth * 100)}%</span>` : ''}
          ${spec.ecmRadius > 0 ? '<span class="meta-pill">ECM JAMMER</span>' : ''}
          ${spec.tankerRadius > 0 ? '<span class="meta-pill">AIR REFUEL</span>' : ''}
        </div>
        <div class="card-footer">
          <span class="card-kicker">${state.jets.length}/${stats.maxJets} HANGAR SLOTS</span>
          <button class="btn btn-primary btn-sm" data-buy-jet="${spec.id}" ${!canBuy ? 'disabled' : ''}>
            ACQUIRE AIRCRAFT
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">HANGAR &amp; ACTIVE AIR WING (${state.jets.length} / ${stats.maxJets})</h2>
        <p class="section-sub">Maintain airframe integrity, rearm ordnance, or commission new carrier aircraft.</p>
      </div>
      <button class="btn btn-amber btn-sm" id="btn-service-all">SERVICE ENTIRE WING ($${totalServiceCost})</button>
    </div>

    <div class="grid-3">${ownedHtml}</div>

    <div class="divider-title">NAVAL AIRCRAFT PROCUREMENT</div>
    <div class="grid-3">${shopHtml}</div>
  `;

  const serviceAllBtn = container.querySelector('#btn-service-all');
  if (serviceAllBtn) {
    serviceAllBtn.addEventListener('click', () => {
      const res = serviceAllJets(state);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('All aircraft serviced and rearmed.');
      callbacks.onRefresh();
    });
  }

  container.querySelectorAll('[data-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = serviceJet(state, btn.dataset.service);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('Aircraft serviced and fueled.');
      callbacks.onRefresh();
    });
  });

  container.querySelectorAll('[data-scrap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = scrapJet(state, btn.dataset.scrap);
      if (res.ok) {
        audio.playClick();
        showToast(`Aircraft scrapped for $${res.refund}.`);
        callbacks.onRefresh();
      }
    });
  });

  container.querySelectorAll('[data-buy-jet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = buyJet(state, btn.dataset.buyJet);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`Commissioned new ${JET_CATALOG[btn.dataset.buyJet].name}.`);
      callbacks.onRefresh();
    });
  });
}

function renderCarrierTab(container, state, callbacks) {
  const stats = getCarrierStats(state);
  const costs = getCarrierMaintenanceCosts(state);

  const maintCards = [
    {
      id: 'hull',
      kicker: 'DRYDOCK REPAIR',
      title: 'Hull Integrity',
      val: Math.round((state.hull / stats.maxHull) * 100),
      label: `${state.hull} / ${stats.maxHull} HP`,
      cost: costs.hullCost
    },
    {
      id: 'fuel',
      kicker: 'BUNKER LOGISTICS',
      title: 'JP-5 Aviation & Ship Fuel',
      val: Math.round((state.fuel / stats.maxFuel) * 100),
      label: `${state.fuel} / ${stats.maxFuel} BBL`,
      cost: costs.fuelCost
    },
    {
      id: 'ordnance',
      kicker: 'MAGAZINE RESUPPLY',
      title: 'Missiles & Ordnance',
      val: Math.round((state.ordnance / stats.maxOrdnance) * 100),
      label: `${state.ordnance} / ${stats.maxOrdnance} UNITS`,
      cost: costs.ordCost
    },
    {
      id: 'catapult',
      kicker: 'FLIGHT DECK MAINTENANCE',
      title: 'Catapult & Arrestor Gear',
      val: state.catapultHealth,
      label: `${state.catapultHealth}% CONDITION`,
      cost: costs.catCost
    },
    {
      id: 'radar',
      kicker: 'CIC CALIBRATION',
      title: 'AEGIS Phased-Array Radar',
      val: state.radarCalibration,
      label: `${state.radarCalibration}% ALIGNMENT`,
      cost: costs.radarCost
    }
  ];

  const maintHtml = maintCards.map((m) => `
    <div class="card">
      <div class="card-top">
        <div>
          <div class="card-kicker">${m.kicker}</div>
          <div class="card-title">${m.title}</div>
        </div>
        <span class="badge ${m.val >= 70 ? 'badge-green' : m.val >= 40 ? 'badge-amber' : 'badge-red'}">${m.val}%</span>
      </div>
      <div class="bar-group">
        <div class="bar-label-row"><span>STATUS</span><span>${m.label}</span></div>
        <div class="bar-track"><div class="bar-fill ${barColorClass(m.val)}" style="width:${m.val}%"></div></div>
      </div>
      <div class="card-footer">
        <span class="card-kicker">${m.cost > 0 ? `COST $${m.cost}` : 'NOMINAL'}</span>
        <button class="btn btn-sm ${m.cost > 0 ? 'btn-amber' : 'btn-ghost'}" data-maint="${m.id}" ${m.cost === 0 || state.funds < m.cost ? 'disabled' : ''}>
          ${m.cost > 0 ? `RESTORE ($${m.cost})` : '100%'}
        </button>
      </div>
    </div>
  `).join('');

  const upgradesHtml = Object.values(CARRIER_UPGRADES).map((u) => {
    const lvl = state.upgrades[u.id];
    const cost = getUpgradeCost(u.id, lvl);
    const pips = Array.from({ length: u.maxLevel }, (_, idx) => `<span class="pip ${idx < lvl ? 'filled' : ''}"></span>`).join('');
    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker">${u.short} · MK ${lvl}</div>
            <div class="card-title">${u.name}</div>
          </div>
          <div class="level-pips">${pips}</div>
        </div>
        <p class="card-desc">${u.description}</p>
        <div class="meta-row">
          <span class="meta-pill">CURRENT: ${u.effectText(lvl)}</span>
          ${cost !== null ? `<span class="meta-pill" style="color:var(--accent-cyan)">NEXT: ${u.effectText(lvl + 1)}</span>` : ''}
        </div>
        <div class="card-footer">
          <span class="card-kicker">${cost !== null ? `UPGRADE COST` : 'MAX TECH LEVEL'}</span>
          <button class="btn btn-primary btn-sm" data-upgrade="${u.id}" ${cost === null || state.funds < cost ? 'disabled' : ''}>
            ${cost !== null ? `UPGRADE ($${cost.toLocaleString()})` : 'MAXED'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">CARRIER SYSTEMS &amp; SHIPYARD</h2>
        <p class="section-sub">Keep catapults, radar, fuel, and hull combat-ready. Invest battle earnings into permanent naval refits.</p>
      </div>
    </div>

    <div class="grid-3">${maintHtml}</div>

    <div class="divider-title">NAVAL SHIPYARD REFITS &amp; UPGRADES</div>
    <div class="grid-2">${upgradesHtml}</div>
  `;

  container.querySelectorAll('[data-maint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = performCarrierMaintenance(state, btn.dataset.maint);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('Carrier system restored to 100%.');
      callbacks.onRefresh();
    });
  });

  container.querySelectorAll('[data-upgrade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = buyUpgrade(state, btn.dataset.upgrade);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`Installed ${CARRIER_UPGRADES[btn.dataset.upgrade].name} Mk ${state.upgrades[btn.dataset.upgrade]}.`);
      callbacks.onRefresh();
    });
  });
}

function renderCrewTab(container, state, callbacks) {
  const deptsHtml = Object.values(CREW_DEPARTMENTS).map((d) => {
    const lvl = state.crew[d.id];
    const cost = getCrewCost(d.id, lvl);
    const pips = Array.from({ length: d.maxLevel }, (_, idx) => `<span class="pip ${idx < lvl ? 'filled' : ''}"></span>`).join('');
    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker">${d.role}</div>
            <div class="card-title">${d.name}</div>
          </div>
          <div class="level-pips">${pips}</div>
        </div>
        <p class="card-desc">${d.description}</p>
        <div class="card-footer">
          <span class="card-kicker">RANK ${lvl} / ${d.maxLevel}</span>
          <button class="btn btn-primary btn-sm" data-crew="${d.id}" ${cost === null || state.funds < cost ? 'disabled' : ''}>
            ${cost !== null ? `TRAIN / EXPAND ($${cost.toLocaleString()})` : 'ELITE RANK'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">CREW &amp; FLEET LOGISTICS</h2>
        <p class="section-sub">Well-rested, high-morale departments launch jets faster, repair cheaper, and shoot straighter.</p>
      </div>
    </div>

    <div class="readiness-banner">
      <div class="readiness-stats">
        <span>CREW MORALE: <strong>${state.morale}%</strong></span>
        <span>CREW FATIGUE: <strong>${state.fatigue}%</strong></span>
        <span>SHIPS SUNK: <strong>${state.stats.shipsSunk}</strong></span>
        <span>TOTAL EARNED: <strong>$${state.stats.totalEarned.toLocaleString()}</strong></span>
      </div>
      <button class="btn btn-amber btn-sm" id="btn-crew-rest" ${state.funds < 120 ? 'disabled' : ''}>
        PORT LIBERTY &amp; R&amp;R ($120 · +18 MORALE, -38 FATIGUE)
      </button>
    </div>

    <div class="grid-2">${deptsHtml}</div>
  `;

  container.querySelector('#btn-crew-rest').addEventListener('click', () => {
    const res = performCarrierMaintenance(state, 'rest');
    if (!res.ok) return showToast(res.reason, true);
    audio.playClick();
    showToast('Crew rested in port. Morale restored.');
    callbacks.onRefresh();
  });

  container.querySelectorAll('[data-crew]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = upgradeCrew(state, btn.dataset.crew);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`${CREW_DEPARTMENTS[btn.dataset.crew].name} promoted to Rank ${state.crew[btn.dataset.crew]}.`);
      callbacks.onRefresh();
    });
  });
}

// --- COMBAT HUD SYNC ---

export function renderCombatHud(state, snap, engine) {
  renderTelemetryBar(state, snap);

  document.getElementById('hud-op-info').innerHTML = `
    <strong>${engine.operation.name.toUpperCase()}</strong>
    <span style="color:var(--accent-cyan)">${snap.weather.name.toUpperCase()} (${snap.weather.seaState})</span>
    <span>HELM ${snap.speed} KT</span>
  `;

  document.getElementById('hud-hostiles').innerHTML = `
    <span style="color:var(--accent-red)">HOSTILE SHIPS: <strong>${snap.enemiesLeft}</strong></span>
    <span style="color:var(--accent-amber)">BANDITS: <strong>${snap.enemyJetsLeft}</strong></span>
    <span style="color:var(--accent-green)">+$${snap.bountyEarned}</span>
  `;

  const salvoBtn = document.getElementById('btn-salvo');
  const ecmBtn = document.getElementById('btn-ecm');
  const dcuBtn = document.getElementById('btn-dcu');
  const launchBtn = document.getElementById('btn-launch-next');

  salvoBtn.disabled = snap.salvoCooldown > 0 || snap.ordnance < engine.stats.salvoCount;
  document.getElementById('meta-salvo').textContent = snap.salvoCooldown > 0
    ? `RELOADING ${snap.salvoCooldown.toFixed(1)}s`
    : `[SPACE] READY (${engine.stats.salvoCount} ORD)`;

  ecmBtn.disabled = snap.ecmCooldown > 0;
  document.getElementById('meta-ecm').textContent = snap.ecmCooldown > 0
    ? `COOLDOWN ${snap.ecmCooldown.toFixed(1)}s`
    : '[E] READY';

  dcuBtn.disabled = snap.dcuCooldown > 0 || snap.hp >= snap.maxHp;
  document.getElementById('meta-dcu').textContent = snap.dcuCooldown > 0
    ? `COOLDOWN ${snap.dcuCooldown.toFixed(1)}s`
    : `[F] +${engine.stats.dcuHealAmount} HP`;

  const hasReadyJet = snap.deckJets.some((j) => j.state === 'DECK');
  launchBtn.disabled = snap.catapultCooldown > 0 || !hasReadyJet;
  document.getElementById('meta-catapult').textContent = snap.catapultCooldown > 0
    ? `CATAPULT ${snap.catapultCooldown.toFixed(1)}s`
    : hasReadyJet ? '[L] CATAPULT READY' : 'NO JETS ON DECK';

  document.getElementById('deck-catapult-status').textContent = snap.catapultCooldown > 0
    ? `CATAPULT CYCLING (${snap.catapultCooldown.toFixed(1)}s)`
    : 'CATAPULTS READY FOR LAUNCH';

  const slotsEl = document.getElementById('combat-deck-slots');
  slotsEl.innerHTML = snap.deckJets.map((j, idx) => {
    const statusLabel =
      j.state === 'DECK' ? 'CLICK TO LAUNCH' :
      j.state === 'AIRBORNE' ? 'AIRBORNE · CLICK RTB' :
      j.state === 'RTB' ? 'RETURNING TO DECK' :
      j.state === 'SERVICING' ? `REARMING ${Math.round(j.serviceProgress * 100)}%` :
      j.state === 'DAMAGED' ? 'GROUNDED' : 'LOST';

    const statusColor =
      j.state === 'DECK' ? 'var(--accent-green)' :
      j.state === 'AIRBORNE' ? 'var(--accent-cyan)' :
      j.state === 'RTB' || j.state === 'SERVICING' ? 'var(--accent-amber)' : 'var(--accent-red)';

    const disabled = j.state === 'DESTROYED' || j.state === 'DAMAGED' || j.state === 'SERVICING' || j.state === 'RTB';

    return `
      <button class="deck-slot ${j.state.toLowerCase()}" data-slot-uid="${j.uid}" ${disabled ? 'disabled' : ''}>
        <div class="slot-head">
          <span>[${idx + 1}] ${j.callsign}</span>
          <span style="color:${j.color}">${j.code}</span>
        </div>
        <div class="slot-sub">FUEL ${j.fuelPct}% · AMMO ${j.ammo}/${j.maxAmmo}</div>
        <div class="slot-status" style="color:${statusColor}">${statusLabel}</div>
      </button>
    `;
  }).join('');

  slotsEl.querySelectorAll('[data-slot-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.handleJetSlotAction(btn.dataset.slotUid);
    });
  });
}

export function showDebriefModal(debrief, onClose) {
  const modal = document.getElementById('debrief-modal');
  const card = document.getElementById('debrief-card');
  const titleMap = {
    victory: 'OPERATION VICTORY',
    defeat: 'CARRIER DISABLED — EMERGENCY TOW',
    retreat: 'TASK FORCE DISENGAGED'
  };
  const badgeClass = debrief.outcome === 'victory' ? 'badge-green' : debrief.outcome === 'retreat' ? 'badge-amber' : 'badge-red';

  card.innerHTML = `
    <div class="card-top">
      <div>
        <div class="card-kicker">${debrief.sector}</div>
        <div class="section-title">${debrief.operationName}</div>
      </div>
      <span class="badge ${badgeClass}">${titleMap[debrief.outcome]}</span>
    </div>

    <div class="debrief-grid">
      <div class="debrief-stat">
        <div class="lbl">TOTAL EARNED</div>
        <div class="val" style="color:var(--accent-amber)">+$${debrief.totalEarned.toLocaleString()}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">HOSTILE SHIPS SUNK</div>
        <div class="val">${debrief.shipsSunk}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">AIRCRAFT LOST</div>
        <div class="val" style="color:${debrief.jetsLost > 0 ? 'var(--accent-red)' : 'var(--accent-green)'}">${debrief.jetsLost}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">FUEL / ORDNANCE USED</div>
        <div class="val">${debrief.fuelSpent} / ${debrief.ordnanceSpent}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">CATAPULT WEAR</div>
        <div class="val">-${debrief.catWear}%</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">RADAR DRIFT</div>
        <div class="val">-${debrief.radarWear}%</div>
      </div>
    </div>

    <div class="card-footer">
      <span class="card-kicker">SERVICE YOUR AIR WING &amp; CARRIER BEFORE NEXT SORTIE</span>
      <button class="btn btn-primary" id="btn-debrief-close">RETURN TO PORT</button>
    </div>
  `;

  modal.classList.remove('hidden');
  card.querySelector('#btn-debrief-close').addEventListener('click', () => {
    modal.classList.add('hidden');
    audio.playClick();
    onClose();
  });
}

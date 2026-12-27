// Iron Wake — Carrier Command UI Renderer (Unslopped)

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

function semClass(val) {
  if (val >= 70) return 'positive';
  if (val >= 40) return 'warning';
  return 'negative';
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
  document.getElementById('day-badge').textContent = `Day ${state.day}`;

  const strip = document.getElementById('telemetry-strip');
  strip.innerHTML = `
    <div class="tele-item">
      <span class="tele-label">Funds</span>
      <span class="tele-value funds">$${state.funds.toLocaleString()}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">Hull</span>
      <span class="tele-value ${pctClass(hullPct)}">${hull}/${maxHull}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">JP-5 fuel</span>
      <span class="tele-value ${pctClass(fuelPct)}">${fuel}/${maxFuel}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">Ordnance</span>
      <span class="tele-value ${pctClass(ordPct)}">${ord}/${maxOrd}</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">Catapults</span>
      <span class="tele-value ${pctClass(state.catapultHealth)}">${state.catapultHealth}%</span>
    </div>
    <div class="tele-item">
      <span class="tele-label">Morale</span>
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

function buildCarrierBlueprintSvg(state, stats) {
  const hullPct = Math.round((state.hull / stats.maxHull) * 100);
  const catColor = state.catapultHealth >= 70 ? '#e0a136' : '#e5484d';
  const hullStroke = hullPct >= 70 ? 'rgba(238,240,245,0.28)' : '#e5484d';

  // Render parked jet silhouettes on deck (up to maxJets slots)
  const slotPositions = [
    [92, 34], [126, 34], [160, 34], [194, 34],
    [92, 70], [126, 70], [160, 70], [194, 70],
    [228, 34], [228, 70], [262, 34], [262, 70],
    [296, 34], [296, 70]
  ];

  const jetsSvg = Array.from({ length: stats.maxJets }, (_, idx) => {
    const pos = slotPositions[idx] || [90 + idx * 24, 52];
    const jet = state.jets[idx];
    if (!jet) {
      return `<circle cx="${pos[0]}" cy="${pos[1]}" r="2.5" fill="rgba(238,240,245,0.14)" />`;
    }
    const ready = jet.condition >= 20;
    const fill = ready ? '#eef0f5' : '#e5484d';
    return `
      <g transform="translate(${pos[0]},${pos[1]})">
        <path d="M9 0 L-5 -6 L-2.5 0 L-5 6 Z" fill="${fill}" opacity="${ready ? '0.9' : '0.55'}" />
      </g>
    `;
  }).join('');

  return `
    <svg viewBox="0 0 420 104" fill="none" aria-label="Carrier deck readiness diagram">
      <!-- Flight deck silhouette -->
      <path d="M24 26 L360 22 L396 52 L360 82 L24 86 Z" fill="#151820" stroke="${hullStroke}" stroke-width="1.5" />
      <!-- Angled landing strip -->
      <line x1="42" y1="68" x2="328" y2="38" stroke="rgba(238,240,245,0.22)" stroke-width="1.2" stroke-dasharray="6 5" />
      <!-- Bow catapult tracks -->
      <line x1="278" y1="42" x2="372" y2="42" stroke="${catColor}" stroke-width="1.6" />
      <line x1="278" y1="62" x2="372" y2="62" stroke="${catColor}" stroke-width="1.6" />
      <!-- Island superstructure -->
      <rect x="206" y="72" width="44" height="12" rx="2" fill="#1c202a" stroke="rgba(238,240,245,0.28)" stroke-width="1" />
      <!-- Radar calibration indicator -->
      <circle cx="228" cy="78" r="2.5" fill="${state.radarCalibration >= 70 ? '#4cc38a' : '#e0a136'}" />
      <!-- Parked air wing -->
      ${jetsSvg}
    </svg>
  `;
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
    const fleetSummary = Object.entries(enemyCounts)
      .map(([id, n]) => `${n}x ${ENEMY_SHIP_TYPES[id].code}`)
      .join(' · ');

    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker">${op.sector}</div>
            <div class="card-title">${op.name}</div>
          </div>
          <span class="status-label ${cleared ? 'positive' : ''}">
            <span class="status-dot ${cleared ? 'positive' : 'accent'}"></span>
            ${cleared ? 'Cleared' : `Threat ${op.difficulty}`}
          </span>
        </div>
        <p class="card-desc">${op.briefing}</p>
        <div class="meta-line">
          <span><strong>${w.name}</strong> (${w.seaState})</span>
          <span>Radar <strong>${Math.round(w.radarMult * 100)}%</strong></span>
          <span>Hostiles <strong>${fleetSummary}</strong></span>
        </div>
        <div class="card-footer">
          <span class="price-figure">$${op.reward.toLocaleString()} bounty</span>
          <button class="btn btn-primary" data-deploy="${op.id}" ${readyJets === 0 ? 'disabled' : ''}>
            Deploy task force
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="port-inner">
      <div class="section-header">
        <div>
          <h2 class="section-title">Theater operations</h2>
          <p class="section-sub">Deploy your carrier strike group into hostile waters to earn funds and salvage</p>
        </div>
      </div>

      <div class="deck-overview">
        <div class="deck-blueprint-box">
          <div class="deck-blueprint-header">
            <span>${state.carrierName} — Flight deck</span>
            <span class="tabular">${readyJets} of ${stats.maxJets} slots armed</span>
          </div>
          <div class="deck-svg-wrap">
            ${buildCarrierBlueprintSvg(state, stats)}
          </div>
        </div>

        <div class="deck-metrics-col">
          <div class="stat-row-4">
            <div class="stat-cell">
              <span class="stat-cell-label">Catapult cycle</span>
              <span class="stat-cell-value">${stats.launchCycle.toFixed(2)}s</span>
              <span class="stat-cell-note">Wear ${100 - state.catapultHealth}%</span>
            </div>
            <div class="stat-cell">
              <span class="stat-cell-label">Radar range</span>
              <span class="stat-cell-value">${stats.radarRange}m</span>
              <span class="stat-cell-note">Aligned ${state.radarCalibration}%</span>
            </div>
          </div>

          <div class="deck-actions-row">
            <span class="status-label ${fullMaintCost === 0 ? 'positive' : 'warning'}">
              <span class="status-dot ${fullMaintCost === 0 ? 'positive' : 'warning'}"></span>
              ${fullMaintCost === 0 ? 'Carrier combat ready' : `Turnaround needed ($${fullMaintCost.toLocaleString()})`}
            </span>
            ${fullMaintCost > 0
              ? `<button class="btn btn-secondary btn-sm" id="btn-quick-turnaround">Full turnaround ($${fullMaintCost.toLocaleString()})</button>`
              : `<span class="card-kicker tabular">${state.stats.battlesWon} wins · ${state.stats.shipsSunk} sunk</span>`}
          </div>
        </div>
      </div>

      <div class="grid-2">${opsHtml}</div>
    </div>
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
      showToast('Carrier repaired, refueled, and calibrated');
      callbacks.onRefresh();
    });
  }
}

function renderHangarTab(container, state, callbacks) {
  const stats = getCarrierStats(state);
  let totalServiceCost = 0;
  for (const j of state.jets) totalServiceCost += getJetRepairCost(state, j);

  const ownedHtml = state.jets.length === 0
    ? '<div class="card"><p class="card-desc">Hangar bay is empty. Commission aircraft below before deploying.</p></div>'
    : state.jets.map((jet) => {
        const spec = JET_CATALOG[jet.typeId];
        const repairCost = getJetRepairCost(state, jet);
        const needsService = repairCost > 0 || jet.fuel < spec.maxFuel || jet.ammo < spec.maxAmmo;
        const fuelPct = Math.round((jet.fuel / spec.maxFuel) * 100);
        const ammoPct = Math.round((jet.ammo / spec.maxAmmo) * 100);
        const condScale = (jet.condition / 100).toFixed(3);
        const supplyScale = (Math.min(fuelPct, ammoPct) / 100).toFixed(3);

        return `
          <div class="card">
            <div class="card-top">
              <div>
                <div class="card-kicker">${spec.code} · ${spec.role}</div>
                <div class="card-title">${jet.callsign}</div>
              </div>
              <span class="status-label ${semClass(jet.condition)}">
                <span class="status-dot ${semClass(jet.condition)}"></span>
                ${jet.condition >= 20 ? 'Flight ready' : 'Grounded'}
              </span>
            </div>

            <div class="bar-group">
              <div class="bar-label-row">
                <span>Airframe integrity</span>
                <span class="bar-num">${jet.condition}%</span>
              </div>
              <div class="bar-track"><div class="bar-fill ${semClass(jet.condition)}" style="transform:scaleX(${condScale})"></div></div>
            </div>

            <div class="bar-group">
              <div class="bar-label-row">
                <span>Fuel &amp; ordnance</span>
                <span class="bar-num">${fuelPct}% · ${jet.ammo}/${spec.maxAmmo}</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="transform:scaleX(${supplyScale})"></div></div>
            </div>

            <div class="meta-line">
              <span>Sorties <strong>${jet.sorties}</strong></span>
              <span>Kills <strong>${jet.kills}</strong></span>
            </div>

            <div class="card-footer">
              <button class="btn btn-sm btn-ghost btn-danger-ghost" data-scrap="${jet.uid}">Scrap</button>
              <button class="btn btn-sm ${needsService ? 'btn-secondary' : 'btn-ghost'}" data-service="${jet.uid}" ${!needsService ? 'disabled' : ''}>
                ${needsService ? `Service ($${repairCost.toLocaleString()})` : 'Serviced'}
              </button>
            </div>
          </div>
        `;
      }).join('');

  const shopHtml = Object.values(JET_CATALOG).map((spec) => {
    const canBuy = state.jets.length < stats.maxJets && state.funds >= spec.cost;
    const extras = [
      spec.stealth >= 0.3 ? `Stealth ${Math.round(spec.stealth * 100)}%` : null,
      spec.ecmRadius > 0 ? 'ECM jammer' : null,
      spec.tankerRadius > 0 ? 'Air refueler' : null
    ].filter(Boolean);

    return `
      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-kicker">${spec.code} · ${spec.role}</div>
            <div class="card-title">${spec.name}</div>
          </div>
          <span class="price-figure">$${spec.cost.toLocaleString()}</span>
        </div>
        <p class="card-desc">${spec.description}</p>
        <div class="meta-line">
          <span>Speed <strong>${spec.speed}</strong></span>
          <span>AA <strong>${spec.antiAir}</strong></span>
          <span>AShM <strong>${spec.antiShip}</strong></span>
          <span>HP <strong>${spec.hp}</strong></span>
          ${extras.map((t) => `<span><strong>${t}</strong></span>`).join('')}
        </div>
        <div class="card-footer">
          <span class="card-kicker tabular">${state.jets.length}/${stats.maxJets} slots used</span>
          <button class="btn btn-primary btn-sm" data-buy-jet="${spec.id}" ${!canBuy ? 'disabled' : ''}>
            Acquire
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="port-inner">
      <div class="section-header">
        <div>
          <h2 class="section-title">Hangar &amp; air wing (${state.jets.length} of ${stats.maxJets})</h2>
          <p class="section-sub">Inspect airframe wear, rearm squadrons, or commission new carrier aircraft</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-service-all" ${totalServiceCost === 0 ? 'disabled' : ''}>
          ${totalServiceCost > 0 ? `Service wing ($${totalServiceCost.toLocaleString()})` : 'All jets serviced'}
        </button>
      </div>

      <div class="grid-3">${ownedHtml}</div>

      <h3 class="subsection-title">Aircraft procurement</h3>
      <div class="grid-3">${shopHtml}</div>
    </div>
  `;

  const serviceAllBtn = container.querySelector('#btn-service-all');
  if (serviceAllBtn) {
    serviceAllBtn.addEventListener('click', () => {
      const res = serviceAllJets(state);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('Air wing serviced and rearmed');
      callbacks.onRefresh();
    });
  }

  container.querySelectorAll('[data-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = serviceJet(state, btn.dataset.service);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('Aircraft serviced and fueled');
      callbacks.onRefresh();
    });
  });

  container.querySelectorAll('[data-scrap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = scrapJet(state, btn.dataset.scrap);
      if (res.ok) {
        audio.playClick();
        showToast(`Aircraft scrapped for $${res.refund.toLocaleString()}`);
        callbacks.onRefresh();
      }
    });
  });

  container.querySelectorAll('[data-buy-jet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = buyJet(state, btn.dataset.buyJet);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`Commissioned ${JET_CATALOG[btn.dataset.buyJet].name}`);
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
      kicker: 'Drydock repair',
      title: 'Hull integrity',
      val: Math.round((state.hull / stats.maxHull) * 100),
      label: `${state.hull} / ${stats.maxHull} HP`,
      cost: costs.hullCost
    },
    {
      id: 'fuel',
      kicker: 'Bunker logistics',
      title: 'JP-5 fuel reserve',
      val: Math.round((state.fuel / stats.maxFuel) * 100),
      label: `${state.fuel} / ${stats.maxFuel} bbl`,
      cost: costs.fuelCost
    },
    {
      id: 'ordnance',
      kicker: 'Magazine resupply',
      title: 'Missiles & ordnance',
      val: Math.round((state.ordnance / stats.maxOrdnance) * 100),
      label: `${state.ordnance} / ${stats.maxOrdnance} units`,
      cost: costs.ordCost
    },
    {
      id: 'catapult',
      kicker: 'Flight deck gear',
      title: 'Catapult & arrestor wire',
      val: state.catapultHealth,
      label: `${state.catapultHealth}% condition`,
      cost: costs.catCost
    },
    {
      id: 'radar',
      kicker: 'CIC alignment',
      title: 'AEGIS phased-array radar',
      val: state.radarCalibration,
      label: `${state.radarCalibration}% calibrated`,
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
        <span class="status-label ${semClass(m.val)}">
          <span class="status-dot ${semClass(m.val)}"></span>
          ${m.val}%
        </span>
      </div>
      <div class="bar-group">
        <div class="bar-label-row">
          <span>Status</span>
          <span class="bar-num">${m.label}</span>
        </div>
        <div class="bar-track"><div class="bar-fill ${semClass(m.val)}" style="transform:scaleX(${(m.val / 100).toFixed(3)})"></div></div>
      </div>
      <div class="card-footer">
        <span class="card-kicker tabular">${m.cost > 0 ? `$${m.cost.toLocaleString()}` : 'Nominal'}</span>
        <button class="btn btn-sm ${m.cost > 0 ? 'btn-secondary' : 'btn-ghost'}" data-maint="${m.id}" ${m.cost === 0 || state.funds < m.cost ? 'disabled' : ''}>
          ${m.cost > 0 ? 'Restore' : '100%'}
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
            <div class="card-kicker">Mk ${lvl} of ${u.maxLevel}</div>
            <div class="card-title">${u.name}</div>
          </div>
          <div class="level-pips">${pips}</div>
        </div>
        <p class="card-desc">${u.description}</p>
        <div class="meta-line">
          <span>Current <strong>${u.effectText(lvl)}</strong></span>
          ${cost !== null ? `<span>Next <strong>${u.effectText(lvl + 1)}</strong></span>` : ''}
        </div>
        <div class="card-footer">
          <span class="price-figure">${cost !== null ? `$${cost.toLocaleString()}` : 'Max level'}</span>
          <button class="btn btn-primary btn-sm" data-upgrade="${u.id}" ${cost === null || state.funds < cost ? 'disabled' : ''}>
            ${cost !== null ? 'Upgrade' : 'Maxed'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="port-inner">
      <div class="section-header">
        <div>
          <h2 class="section-title">Carrier &amp; maintenance</h2>
          <p class="section-sub">Maintain catapults, radar, fuel, and hull integrity, or install permanent shipyard refits</p>
        </div>
      </div>

      <div class="grid-3">${maintHtml}</div>

      <h3 class="subsection-title">Shipyard refits</h3>
      <div class="grid-2">${upgradesHtml}</div>
    </div>
  `;

  container.querySelectorAll('[data-maint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = performCarrierMaintenance(state, btn.dataset.maint);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast('System restored to 100%');
      callbacks.onRefresh();
    });
  });

  container.querySelectorAll('[data-upgrade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = buyUpgrade(state, btn.dataset.upgrade);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`Installed ${CARRIER_UPGRADES[btn.dataset.upgrade].name} Mk ${state.upgrades[btn.dataset.upgrade]}`);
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
          <span class="price-figure">${cost !== null ? `$${cost.toLocaleString()}` : 'Elite rank'}</span>
          <button class="btn btn-primary btn-sm" data-crew="${d.id}" ${cost === null || state.funds < cost ? 'disabled' : ''}>
            ${cost !== null ? 'Train department' : 'Max rank'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="port-inner">
      <div class="section-header">
        <div>
          <h2 class="section-title">Crew &amp; logistics</h2>
          <p class="section-sub">High-morale, rested departments cycle catapults faster, repair cheaper, and improve gunnery</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-crew-rest" ${state.funds < 120 ? 'disabled' : ''}>
          Port liberty ($120 · +18 morale, -38 fatigue)
        </button>
      </div>

      <div class="stat-row-4" style="grid-template-columns:repeat(4,1fr);margin-bottom:24px;">
        <div class="stat-cell">
          <span class="stat-cell-label">Crew morale</span>
          <span class="stat-cell-value">${state.morale}%</span>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-label">Crew fatigue</span>
          <span class="stat-cell-value">${state.fatigue}%</span>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-label">Hostile ships sunk</span>
          <span class="stat-cell-value">${state.stats.shipsSunk}</span>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-label">Lifetime earnings</span>
          <span class="stat-cell-value">$${state.stats.totalEarned.toLocaleString()}</span>
        </div>
      </div>

      <div class="grid-2">${deptsHtml}</div>
    </div>
  `;

  container.querySelector('#btn-crew-rest').addEventListener('click', () => {
    const res = performCarrierMaintenance(state, 'rest');
    if (!res.ok) return showToast(res.reason, true);
    audio.playClick();
    showToast('Crew rested in port');
    callbacks.onRefresh();
  });

  container.querySelectorAll('[data-crew]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = upgradeCrew(state, btn.dataset.crew);
      if (!res.ok) return showToast(res.reason, true);
      audio.playClick();
      showToast(`${CREW_DEPARTMENTS[btn.dataset.crew].name} promoted to Rank ${state.crew[btn.dataset.crew]}`);
      callbacks.onRefresh();
    });
  });
}

// --- COMBAT HUD SYNC ---

export function renderCombatHud(state, snap, engine) {
  renderTelemetryBar(state, snap);

  document.getElementById('hud-op-info').innerHTML = `
    <span>${engine.operation.name}</span>
    <span class="hud-muted">${snap.speed} kt · ${snap.alt ?? 0} ft</span>
    ${snap.lockedName ? `<span class="hud-accent">Lock ${snap.lockedName} (${snap.lockedDist}m)</span>` : ''}
  `;

  document.getElementById('hud-hostiles').innerHTML = `
    <span><span class="status-dot negative" style="margin-right:6px;"></span>Ships ${snap.enemiesLeft}</span>
    <span class="hud-muted">Bandits ${snap.enemyJetsLeft}</span>
    <span class="hud-accent">+$${snap.bountyEarned.toLocaleString()}</span>
  `;

  const salvoBtn = document.getElementById('btn-salvo');
  const ecmBtn = document.getElementById('btn-ecm');
  const dcuBtn = document.getElementById('btn-dcu');
  const launchBtn = document.getElementById('btn-launch-next');

  salvoBtn.disabled = snap.salvoCooldown > 0 || snap.ordnance < engine.stats.salvoCount;
  document.getElementById('meta-salvo').textContent = snap.salvoCooldown > 0
    ? `Reloading ${snap.salvoCooldown.toFixed(1)}s`
    : `Ready · ${engine.stats.salvoCount} ord`;

  ecmBtn.disabled = snap.ecmCooldown > 0;
  document.getElementById('meta-ecm').textContent = snap.ecmCooldown > 0
    ? `Cooldown ${snap.ecmCooldown.toFixed(1)}s`
    : 'Ready';

  dcuBtn.disabled = snap.dcuCooldown > 0 || snap.hp >= snap.maxHp;
  document.getElementById('meta-dcu').textContent = snap.dcuCooldown > 0
    ? `Cooldown ${snap.dcuCooldown.toFixed(1)}s`
    : `+${engine.stats.dcuHealAmount} HP`;

  const hasReadyJet = snap.deckJets.some((j) => j.state === 'DECK');
  launchBtn.disabled = snap.catapultCooldown > 0 || !hasReadyJet;
  document.getElementById('meta-catapult').textContent = snap.catapultCooldown > 0
    ? `Cycling ${snap.catapultCooldown.toFixed(1)}s`
    : hasReadyJet ? 'Catapult ready' : 'No jets on deck';

  document.getElementById('deck-catapult-status').textContent = snap.catapultCooldown > 0
    ? `Catapult cycling (${snap.catapultCooldown.toFixed(1)}s)`
    : 'Catapults ready';

  const slotsEl = document.getElementById('combat-deck-slots');
  slotsEl.innerHTML = snap.deckJets.map((j, idx) => {
    const statusLabel =
      j.state === 'DECK' ? 'Ready to launch' :
      j.state === 'AIRBORNE' ? 'Airborne · click RTB' :
      j.state === 'RTB' ? 'Returning to deck' :
      j.state === 'SERVICING' ? `Rearming ${Math.round(j.serviceProgress * 100)}%` :
      j.state === 'DAMAGED' ? 'Grounded' : 'Lost';

    const dotClass =
      j.state === 'DECK' ? 'positive' :
      j.state === 'AIRBORNE' ? 'accent' :
      j.state === 'RTB' || j.state === 'SERVICING' ? 'warning' : 'negative';

    const disabled = j.state === 'DESTROYED' || j.state === 'DAMAGED' || j.state === 'SERVICING' || j.state === 'RTB';

    return `
      <button class="deck-slot ${j.state.toLowerCase()}" data-slot-uid="${j.uid}" ${disabled ? 'disabled' : ''}>
        <div class="slot-head">
          <span class="slot-head-left"><kbd>${idx + 1}</kbd> ${j.callsign}</span>
          <span class="slot-code">${j.code}</span>
        </div>
        <div class="slot-sub">Fuel ${j.fuelPct}% · Ammo ${j.ammo}/${j.maxAmmo}</div>
        <div class="slot-status">
          <span class="status-dot ${dotClass}"></span>
          ${statusLabel}
        </div>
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
    victory: 'Operation complete',
    defeat: 'Carrier disabled',
    retreat: 'Task force disengaged'
  };
  const dotClass = debrief.outcome === 'victory' ? 'positive' : debrief.outcome === 'retreat' ? 'warning' : 'negative';

  card.innerHTML = `
    <div class="card-top">
      <div>
        <div class="card-kicker">${debrief.sector}</div>
        <div class="section-title" style="font-size:20px;margin-top:2px;">${debrief.operationName}</div>
      </div>
      <span class="status-label ${dotClass}">
        <span class="status-dot ${dotClass}"></span>
        ${titleMap[debrief.outcome]}
      </span>
    </div>

    <div class="debrief-grid">
      <div class="debrief-stat">
        <div class="lbl">Total earned</div>
        <div class="val" style="color:var(--accent)">+$${debrief.totalEarned.toLocaleString()}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">Hostile ships sunk</div>
        <div class="val">${debrief.shipsSunk}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">Aircraft lost</div>
        <div class="val">${debrief.jetsLost}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">Fuel / ordnance used</div>
        <div class="val">${debrief.fuelSpent} / ${debrief.ordnanceSpent}</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">Catapult wear</div>
        <div class="val">-${debrief.catWear}%</div>
      </div>
      <div class="debrief-stat">
        <div class="lbl">Radar drift</div>
        <div class="val">-${debrief.radarWear}%</div>
      </div>
    </div>

    <div class="card-footer">
      <span class="card-kicker">Service air wing and carrier before next sortie</span>
      <button class="btn btn-primary" id="btn-debrief-close">Return to port</button>
    </div>
  `;

  modal.classList.remove('hidden');
  card.querySelector('#btn-debrief-close').addEventListener('click', () => {
    modal.classList.add('hidden');
    audio.playClick();
    onClose();
  });
}

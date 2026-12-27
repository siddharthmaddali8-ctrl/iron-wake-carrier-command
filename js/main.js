// IRON WAKE: Carrier Command — Main Application Controller

import { getOperationById, loadState, resetState, saveState } from './state.js';
import { NavalCombat3DEngine } from './combat3d/engine.js';
import { renderCombatHud, renderPortView, showDebriefModal, showToast } from './ui.js';
import { audio } from './audio.js';

let state = loadState();
let activeTab = 'operations';
let combatEngine = null;
let animFrameId = null;
let lastFrameTime = 0;

const portView = document.getElementById('port-view');
const combatView = document.getElementById('combat-view');
const combatCanvas = document.getElementById('combat-canvas');

function refreshPort() {
  saveState(state);
  renderPortView(state, activeTab, {
    onDeploy: startOperation,
    onRefresh: refreshPort
  });
}

function setActiveTab(tabId) {
  activeTab = tabId;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const isActive = btn.dataset.tab === tabId;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  refreshPort();
}

function startOperation(opId) {
  const op = getOperationById(opId);
  if (state.jets.filter((j) => j.condition >= 20).length === 0) {
    showToast('No flight-ready aircraft in hangar', true);
    return;
  }

  portView.classList.add('hidden');
  combatView.classList.remove('hidden');

  combatEngine = new NavalCombat3DEngine(
    combatCanvas,
    state,
    op,
    (debrief) => {
      stopCombatLoop();
      saveState(state);
      combatView.classList.add('hidden');
      portView.classList.remove('hidden');
      refreshPort();
      showDebriefModal(debrief, () => refreshPort());
    },
    (snap) => {
      if (combatEngine) renderCombatHud(state, snap, combatEngine);
    }
  );

  // Initial HUD sync
  renderCombatHud(state, combatEngine.getHudSnapshot(), combatEngine);

  lastFrameTime = performance.now();
  animFrameId = requestAnimationFrame(combatLoop);
}

function combatLoop(now) {
  if (!combatEngine) return;
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  combatEngine.update(dt);
  if (combatEngine) {
    combatEngine.render();
    animFrameId = requestAnimationFrame(combatLoop);
  }
}

function stopCombatLoop() {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  combatEngine = null;
}

// --- BIND STATIC CONTROLS ---

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.playClick();
    setActiveTab(btn.dataset.tab);
  });
});

document.getElementById('btn-mute').addEventListener('click', (e) => {
  const muted = audio.toggleMute();
  e.currentTarget.textContent = muted ? 'Audio off' : 'Audio on';
});

document.getElementById('btn-reset').addEventListener('click', () => {
  if (combatEngine) {
    combatEngine.destroy();
    stopCombatLoop();
    combatView.classList.add('hidden');
    portView.classList.remove('hidden');
  }
  state = resetState();
  showToast('Campaign reset to Day 1');
  setActiveTab('operations');
});

document.getElementById('btn-salvo').addEventListener('click', () => {
  if (combatEngine) combatEngine.triggerSalvo();
});

document.getElementById('btn-ecm').addEventListener('click', () => {
  if (combatEngine) combatEngine.triggerECM();
});

document.getElementById('btn-dcu').addEventListener('click', () => {
  if (combatEngine) combatEngine.triggerDamageControl();
});

document.getElementById('btn-launch-next').addEventListener('click', () => {
  if (combatEngine) combatEngine.launchNextReadyJet();
});

document.getElementById('btn-all-rtb').addEventListener('click', () => {
  if (combatEngine) combatEngine.orderAllRTB();
});

document.getElementById('btn-retreat').addEventListener('click', () => {
  if (combatEngine) combatEngine.retreat();
});

// Boot
refreshPort();

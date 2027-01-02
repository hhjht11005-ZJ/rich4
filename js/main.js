/**
 * 台灣地圖大富翁 — 應用程式進入點（Phase 1 v2）
 * 載入所有圖像資源後才隱藏載入提示，避免假進度與跳動；若有未結算 `pendingTurn` 自動續玩！
 */
import { GameState } from './engine/gameState.js';
import { OnlineSessionManager } from './cloud/onlineClient.js';
import { audioFx } from './engine/audioFx.js';
import { BoardRenderer } from './render/boardRenderer.js';
import { UIController } from './render/uiController.js';

const DEFAULT_ASSET_SRCS = {
  map: 'assets/map_taiwan_stone.webp',
  buildings: [
    'assets/buildings/b1.png',
    'assets/buildings/b2.png',
    'assets/buildings/b3.png',
    'assets/buildings/b4.png',
    'assets/buildings/b5.png'
  ],
  specialBuildings: {
    mall: 'assets/buildings/mall.png',
    museum: 'assets/buildings/museum.png',
    park: 'assets/buildings/park.png',
    stall: 'assets/buildings/stall.png',
    lottery: 'assets/buildings/lottery.png',
    mallAnnex: 'assets/buildings/mall-annex.png',
    museumAnnex: 'assets/buildings/museum-annex.png',
    parkAnnex: 'assets/buildings/park-annex.png'
  },
  characters: {
    tudigong: 'assets/characters/tudigong.png',
    caishen: 'assets/characters/caishen.png',
    qiongshen: 'assets/characters/qiongshen.png',
    villain: 'assets/characters/villain.png',
    dog: 'assets/characters/dog.png'
  },
  vehicles: {
    civic: 'assets/vehicles/civic.png',
    moto: 'assets/vehicles/moto.png'
  }
};

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

async function boot() {
  const srcs = window.__RICH4_ASSETS__ || DEFAULT_ASSET_SRCS;
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingText = document.getElementById('loading-text');

  if (window.__RICH4_ASSETS__) {
    const a0 = document.getElementById('avatar-0');
    const a1 = document.getElementById('avatar-1');
    if (a0) a0.src = srcs.vehicles.civic;
    if (a1) a1.src = srcs.vehicles.moto;
  }

  if (loadingText) loadingText.textContent = '正在載入台灣地圖與立體素材…';

  const localGame = new GameState({ persistLocal: true });
  const onlineSession = new OnlineSessionManager(localGame);

  const [mapImg, bImgs, sbEntries, cEntries, vEntries] = await Promise.all([
    loadImage(srcs.map),
    Promise.all(srcs.buildings.map(loadImage)),
    Promise.all(Object.entries(srcs.specialBuildings).map(async ([k, s]) => [k, await loadImage(s)])),
    Promise.all(Object.entries(srcs.characters).map(async ([k, s]) => [k, await loadImage(s)])),
    Promise.all(Object.entries(srcs.vehicles).map(async ([k, s]) => [k, await loadImage(s)]))
  ]);

  if (loadingText && location.protocol !== 'file:') {
    loadingText.textContent = '正在同步最新對局狀態…';
  }
  await onlineSession.init();

  const loadedAssets = {
    map: mapImg,
    buildings: bImgs,
    specialBuildings: Object.fromEntries(sbEntries),
    characters: Object.fromEntries(cEntries),
    vehicles: Object.fromEntries(vEntries)
  };

  const activeGame = onlineSession.getActiveGame();
  const canvas = document.getElementById('board-canvas');
  let ui = null;
  const renderer = new BoardRenderer(canvas, activeGame, loadedAssets, (tile) => {
    if (ui) ui.openTileInspector(tile);
  });
  ui = new UIController(activeGame, renderer, srcs, onlineSession);
  audioFx.bindAutoStart();
  renderer.start();

  // 隱藏載入遮罩（此時所有圖像與對局狀態已就緒，無假進度）
  if (loadingOverlay) {
    loadingOverlay.classList.add('is-hidden');
    setTimeout(() => loadingOverlay.remove(), 260);
  }

  const dbg = {
    game: activeGame,
    localGame,
    onlineSession,
    renderer,
    ui,
    assets: loadedAssets,
    audioFx
  };
  onlineSession.onModeChange(() => {
    dbg.game = onlineSession.getActiveGame();
  });
  window.__RICH4_DEBUG__ = dbg;

  // 捕捉 Android/Chrome 原生「加入主畫面」安裝提示
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__RICH4_PWA_PROMPT__ = e;
    window.dispatchEvent(new CustomEvent('rich4:pwa-available'));
  });
  window.addEventListener('appinstalled', () => {
    window.__RICH4_PWA_PROMPT__ = null;
    window.dispatchEvent(new CustomEvent('rich4:pwa-installed'));
  });

  // 僅於正式線上後端（HTTPS 或 localhost）註冊 Service Worker
  if (
    'serviceWorker' in navigator &&
    window.__RICH4_ONLINE_BACKEND__ &&
    (location.protocol === 'https:' || location.hostname === 'localhost')
  ) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('SW registration skipped:', err);
    });
  }

  // 若先前在待決事件／購地／答題期間重新整理，立即恢復原流程（P0 #2）；否則檢查是否有上線戰報
  if (activeGame.state.pendingTurn && (!onlineSession.isOnlineMode() || activeGame.canActiveRoleAct())) {
    ui.resumePendingTurn();
  } else if (onlineSession.isOnlineMode()) {
    ui.maybeShowOnlineCatchUpReport();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

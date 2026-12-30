/**
 * 台灣地圖大富翁 — 應用程式進入點（Phase 1 v2）
 * 載入所有圖像資源後才隱藏載入提示，避免假進度與跳動；若有未結算 `pendingTurn` 自動續玩！
 */
import { GameState } from './engine/gameState.js';
import { audioFx } from './engine/audioFx.js';
import { BoardRenderer } from './render/boardRenderer.js';
import { UIController } from './render/uiController.js';

const DEFAULT_ASSET_SRCS = {
  map: 'assets/map_taiwan.webp',
  buildings: [
    'assets/buildings/b1.png',
    'assets/buildings/b2.png',
    'assets/buildings/b3.png',
    'assets/buildings/b4.png',
    'assets/buildings/b5.png'
  ],
  specialBuildings: {
    factory: 'assets/buildings/factory.png',
    mall: 'assets/buildings/mall.png',
    museum: 'assets/buildings/museum.png',
    park: 'assets/buildings/park.png'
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

  const [mapImg, bImgs, sbEntries, cEntries, vEntries] = await Promise.all([
    loadImage(srcs.map),
    Promise.all(srcs.buildings.map(loadImage)),
    Promise.all(Object.entries(srcs.specialBuildings).map(async ([k, s]) => [k, await loadImage(s)])),
    Promise.all(Object.entries(srcs.characters).map(async ([k, s]) => [k, await loadImage(s)])),
    Promise.all(Object.entries(srcs.vehicles).map(async ([k, s]) => [k, await loadImage(s)]))
  ]);

  const loadedAssets = {
    map: mapImg,
    buildings: bImgs,
    specialBuildings: Object.fromEntries(sbEntries),
    characters: Object.fromEntries(cEntries),
    vehicles: Object.fromEntries(vEntries)
  };

  const game = new GameState();
  const canvas = document.getElementById('board-canvas');
  let ui = null;
  const renderer = new BoardRenderer(canvas, game, loadedAssets, (tile) => {
    if (ui) ui.openTileInspector(tile);
  });
  ui = new UIController(game, renderer, srcs);
  audioFx.bindAutoStart();
  renderer.start();

  // 隱藏載入遮罩（此時所有圖像與狀態已就緒，無假進度）
  if (loadingOverlay) {
    loadingOverlay.classList.add('is-hidden');
    setTimeout(() => loadingOverlay.remove(), 260);
  }

  window.__RICH4_DEBUG__ = {
    game,
    renderer,
    ui,
    assets: loadedAssets,
    audioFx
  };

  // 若先前在待決事件／購地／答題期間重新整理，立即恢復原流程（P0 #2）
  if (game.state.pendingTurn) {
    ui.resumePendingTurn();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

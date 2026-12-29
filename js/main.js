/**
 * 台灣地圖大富翁 — 應用程式進入點
 */
import { GameState } from './engine/gameState.js';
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

  // 若為內嵌單檔版，將玩家頭像也替換為 data URI
  if (window.__RICH4_ASSETS__) {
    const a0 = document.getElementById('avatar-0');
    const a1 = document.getElementById('avatar-1');
    if (a0) a0.src = srcs.vehicles.civic;
    if (a1) a1.src = srcs.vehicles.moto;
  }

  const [mapImg, bImgs, cEntries, vEntries] = await Promise.all([
    loadImage(srcs.map),
    Promise.all(srcs.buildings.map(loadImage)),
    Promise.all(Object.entries(srcs.characters).map(async ([k, s]) => [k, await loadImage(s)])),
    Promise.all(Object.entries(srcs.vehicles).map(async ([k, s]) => [k, await loadImage(s)]))
  ]);

  const loadedAssets = {
    map: mapImg,
    buildings: bImgs,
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
  renderer.start();

  // 供自動化測試與開發除錯檢驗（不影響正常遊玩介面）
  window.__RICH4_DEBUG__ = {
    game,
    renderer,
    ui,
    assets: loadedAssets
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

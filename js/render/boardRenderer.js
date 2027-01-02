/**
 * 台灣地圖大富翁 — 4 分層高解析 HTML5 Canvas 渲染器（防遮蔽與觀光入股版）
 *
 * 分層設計：
 * - Layer 1：底圖層（離屏 Alpha 四邊羽化無縫海面 + 柔和波光）
 * - Layer 2：路徑層（沿岸石板路、淡化空地基座、纖細大廣場、方形石板停靠格與右下緣金色 $ 觀光入股徽章）
 * - Layer 3：微縮建築與載具層（一般 Lv1–Lv5 微縮比例、連續地段大型地標與底部名牌、Civic 11 / 黑 150 載具）
 * - Layer 4：防碰撞外側標籤與特效層（2D AABB 排斥求解、引線、跳動黃箭頭、浮動金額、3D 骰子）
 *   - 全觀模式：優先呈現簡短名稱與入股星標（防擁擠）
 *   - 跟隨模式：呈現名稱、等級與過路費
 *   - 當前格／懸停格永遠最後繪製，受金色邊框保護
 */
import { WORLD_WIDTH, WORLD_HEIGHT, getBoardRoadLink } from '../data/boardData.js';
import { GRAND_BUILDINGS_CONFIG, NPC_CONFIG, ITEM_SHOP, LOTTERY } from '../data/playersConfig.js';
import { audioFx } from '../engine/audioFx.js';

// 直線地段預留共用用地。其他地段仍用原比例的主館與附屬設施。
const NORTH_GRAND_SITE = { x: 1230, y: 245, maxWidth: 46, maxHeight: 44 };
const SOUTH_GRAND_SITE = { x: 454, y: 575, maxWidth: 42, maxHeight: 38 };
const LANDMARK_SITES = new Map([
  ['1,2', NORTH_GRAND_SITE],
  ['2,3', NORTH_GRAND_SITE],
  ['1,2,3', NORTH_GRAND_SITE],
  ['2,3,4', NORTH_GRAND_SITE],
  ['23,24', SOUTH_GRAND_SITE],
  ['24,25', SOUTH_GRAND_SITE],
  ['23,24,25', SOUTH_GRAND_SITE]
]);

function makeStoneRoad(tiles) {
  const links = tiles.map((tile, i) => getBoardRoadLink(tile, tiles[(i + 1) % tiles.length])
    .filter((point, j, link) => !j || point.x !== link[j - 1].x || point.y !== link[j - 1].y));
  const points = links.flatMap(link => link.slice(0, -1));
  const path = new Path2D();
  const towards = (point, other) => {
    const distance = Math.hypot(other.x - point.x, other.y - point.y);
    const t = Math.min(7 / distance, 0.43);
    return { x: point.x + (other.x - point.x) * t, y: point.y + (other.y - point.y) * t };
  };
  points.forEach((point, i) => {
    const enter = towards(point, points.at(i - 1));
    const exit = towards(point, points[(i + 1) % points.length]);
    if (i) path.lineTo(enter.x, enter.y);
    else path.moveTo(enter.x, enter.y);
    path.quadraticCurveTo(point.x, point.y, exit.x, exit.y);
  });
  path.closePath();
  return { path, links };
}

export class BoardRenderer {
  constructor(canvas, gameState, assets, onTileClick) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = gameState;
    this.assets = assets;
    this.onTileClick = onTileClick;
    this.stoneRoad = makeStoneRoad(gameState.state.tiles);
    this.npcVisuals = new Map();
    this.npcAnimationState = null;
    this.npcVisualGame = gameState;

    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.viewW = 1280;
    this.viewH = 720;

    // 手機窄寬度預設「跟隨」，桌面預設「全觀」
    this.cameraMode = window.innerWidth < 720 ? 'follow' : 'full';
    this.camX = WORLD_WIDTH / 2;
    this.camY = WORLD_HEIGHT / 2;
    this.camZoom = 1;
    this.targetX = this.camX;
    this.targetY = this.camY;
    this.targetZoom = 1;

    // 安全內距（由 UIController 動態量測更新）
    this.safeTop = 92;
    this.safeBottom = 104;
    this.safeSide = 14;

    // 景點表快速定位狀態
    this.focusTileId = null;
    this.focusUntil = 0;

    // 載具視覺位置（支援逐格弧線跳躍動畫）
    this.playerVisual = [
      { x: 0, y: 0, hopZ: 0, facing: 1 },
      { x: 0, y: 0, hopZ: 0, facing: -1 }
    ];
    this.syncPlayerVisualsImmediate();

    // 建築彈跳動畫、粒子與地圖上立體骰子
    this.buildPopTimers = {};
    this.particles = [];
    this.steamTimer = 0;
    this.boardDice = null;

    // 拖曳與雙指縮放
    this.pointers = new Map();
    this.dragMoved = false;
    this.lastPinchDist = 0;
    this.userPanOffset = { x: 0, y: 0 };
    this.manualZoom = null;

    this.hoveredTileId = null;
    this.rafId = null;
    this.lastTs = 0;
    this.elapsed = 0;

    this.bindEvents();
    this.resize();
    this.snapCamera();
  }

  get reducedMotion() {
    return Boolean(this.game.state.settings?.reducedMotion);
  }

  syncPlayerVisualsImmediate() {
    for (let i = 0; i < 2; i++) {
      const p = this.game.state.players[i];
      const t = this.game.state.tiles[p.pos];
      this.playerVisual[i].x = t.x;
      this.playerVisual[i].y = t.y;
      this.playerVisual[i].hopZ = 0;
      this.playerVisual[i].facing = i === 0 ? 1 : -1;
    }
  }

  clearEffects() {
    this.particles = [];
    this.buildPopTimers = {};
    this.boardDice = null;
  }

  triggerBuildPop(tileId) {
    if (this.reducedMotion) return;
    this.buildPopTimers[tileId] = 0.001;
  }

  spawnFloatingText(worldX, worldY, text, color = '#FFD43B') {
    this.particles.push({
      kind: 'text',
      x: worldX,
      y: worldY - 26,
      vy: this.reducedMotion ? -14 : -42,
      life: 0,
      maxLife: this.reducedMotion ? 1.1 : 1.5,
      text,
      color
    });
  }

  spawnSparkles(worldX, worldY, color = '#FFD43B', count = 12) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 28 + Math.random() * 48;
      this.particles.push({
        kind: 'spark',
        x: worldX,
        y: worldY - 12,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.35,
        size: 3 + Math.random() * 3,
        color
      });
    }
  }

  spawnHearts(worldX, worldY, count = 10) {
    if (this.reducedMotion) return;
    const palette = ['#F26D9E', '#FF8FB1', '#FFD43B'];
    for (let i = 0; i < count; i++) {
      this.particles.push({
        kind: 'heart',
        x: worldX + (Math.random() - 0.5) * 34,
        y: worldY - 14 - Math.random() * 14,
        vx: (Math.random() - 0.5) * 24,
        vy: -34 - Math.random() * 28,
        swayPhase: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1.05 + Math.random() * 0.4,
        size: 6 + Math.random() * 4,
        color: palette[i % palette.length]
      });
    }
  }

  setSafeInsets(top, bottom, side = 12) {
    this.safeTop = top;
    this.safeBottom = bottom;
    this.safeSide = side;
    this.updateCameraTarget();
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.focusTileId = null;
    this.userPanOffset = { x: 0, y: 0 };
    this.manualZoom = null;
    this.updateCameraTarget();
  }

  toggleCameraMode() {
    this.setCameraMode(this.cameraMode === 'full' ? 'follow' : 'full');
    return this.cameraMode;
  }

  focusTile(tileId) {
    this.cameraMode = 'follow';
    this.focusTileId = tileId;
    this.focusUntil = this.elapsed + 5.0;
    this.userPanOffset = { x: 0, y: 0 };
    this.manualZoom = null;
    this.updateCameraTarget();
  }

  resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect() || {
      width: window.innerWidth,
      height: window.innerHeight
    };
    this.viewW = Math.max(300, Math.round(rect.width));
    this.viewH = Math.max(240, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.updateCameraTarget();
  }

  getFullBounds() {
    // 完整包覆 36 格環路＋外側標籤緩衝（避免手機直向全觀切到東西岸邊緣）
    return {
      minX: 300,
      maxX: 1410,
      minY: 56,
      maxY: 822,
      cx: 855,
      cy: 439,
      w: 1110,
      h: 766
    };
  }

  getIslandBoundsForFollow() {
    return {
      minX: 240,
      maxX: 1445,
      minY: 4,
      maxY: 865
    };
  }

  updateCameraTarget() {
    const availW = Math.max(200, this.viewW - this.safeSide * 2);
    const availH = Math.max(150, this.viewH - this.safeTop - this.safeBottom);
    const offsetCenterY = (this.safeTop - this.safeBottom) / 2;

    if (this.cameraMode === 'full') {
      const b = this.getFullBounds();
      const zoomW = availW / b.w;
      const zoomH = availH / b.h;
      const fitZoom = Math.min(zoomW, zoomH);
      this.targetZoom = this.manualZoom
        ? Math.max(fitZoom * 0.85, Math.min(2.6, this.manualZoom))
        : fitZoom;
      this.targetX = b.cx + this.userPanOffset.x;
      this.targetY = b.cy - offsetCenterY / this.targetZoom + this.userPanOffset.y;
    } else {
      let fx;
      let fy;
      if (this.focusTileId !== null && this.elapsed < this.focusUntil) {
        const ft = this.game.state.tiles[this.focusTileId];
        fx = ft ? ft.x : this.playerVisual[0].x;
        fy = ft ? ft.y : this.playerVisual[0].y;
      } else {
        this.focusTileId = null;
        const ap = this.game.state.currentPlayer;
        fx = this.playerVisual[ap].x;
        fy = this.playerVisual[ap].y;
      }

      const baseZoom = this.viewW < 640 ? 1.05 : 1.28;
      this.targetZoom = this.manualZoom
        ? Math.max(0.42, Math.min(2.6, this.manualZoom))
        : baseZoom;

      let tx = fx + this.userPanOffset.x;
      let ty = fy - offsetCenterY / this.targetZoom + this.userPanOffset.y;

      // 跟隨鏡頭邊界夾限：避免停在北端起點時上方露出 35–40% 空藍海
      if (!this.userPanOffset.x && !this.userPanOffset.y) {
        const ib = this.getIslandBoundsForFollow();
        const halfW = availW / (2 * this.targetZoom);
        const halfH = availH / (2 * this.targetZoom);
        const visMinX = ib.minX + Math.min(halfW, (ib.maxX - ib.minX) * 0.45);
        const visMaxX = ib.maxX - Math.min(halfW, (ib.maxX - ib.minX) * 0.45);
        const visMinY = ib.minY + Math.min(halfH, (ib.maxY - ib.minY) * 0.45);
        const visMaxY = ib.maxY - Math.min(halfH, (ib.maxY - ib.minY) * 0.45);
        tx = Math.max(visMinX, Math.min(visMaxX, fx));
        ty = Math.max(visMinY, Math.min(visMaxY, fy)) - offsetCenterY / this.targetZoom;
      }

      this.targetX = tx;
      this.targetY = ty;
    }
  }

  snapCamera() {
    this.updateCameraTarget();
    this.camX = this.targetX;
    this.camY = this.targetY;
    this.camZoom = this.targetZoom;
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.viewW / 2) / this.camZoom + this.camX,
      y: (sy - this.viewH / 2) / this.camZoom + this.camY
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camX) * this.camZoom + this.viewW / 2,
      y: (wy - this.camY) * this.camZoom + this.viewH / 2
    };
  }

  hitTestTile(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    let best = null;
    let bestDist = 36;
    for (const t of this.game.state.tiles) {
      const d = Math.hypot(w.x - t.x, w.y - t.y);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
      if (t.type === 'land' && !t.grandId && (t.owner !== null || t.level > 0 || t.isFactory)) {
        const dh = Math.hypot(w.x - t.hx, w.y - (t.hy - 18));
        if (dh < 26 && dh < bestDist) {
          bestDist = dh;
          best = t;
        }
      }
    }
    if (bestDist < 23) return best;
    const pieces = this.getGrandBuildingPieces();
    for (let i = pieces.length - 1; i >= 0; i--) {
      const { tile, x, y, width, height } = pieces[i];
      if (Math.abs(w.x - x) <= width / 2 && w.y >= y - height && w.y <= y) return tile;
    }
    return best;
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas.parentElement);
    }

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragMoved = false;
      if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) {
        const rect = this.canvas.getBoundingClientRect();
        const hit = this.hitTestTile(e.clientX - rect.left, e.clientY - rect.top);
        this.hoveredTileId = hit ? hit.id : null;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        return;
      }
      const prev = this.pointers.get(e.pointerId);
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 1) {
        if (Math.hypot(dx, dy) > 3) this.dragMoved = true;
        this.userPanOffset.x -= dx / this.camZoom;
        this.userPanOffset.y -= dy / this.camZoom;
        this.userPanOffset.x = Math.max(-520, Math.min(520, this.userPanOffset.x));
        this.userPanOffset.y = Math.max(-360, Math.min(360, this.userPanOffset.y));
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.lastPinchDist > 10) {
          const ratio = dist / this.lastPinchDist;
          this.manualZoom = Math.max(0.4, Math.min(2.6, (this.manualZoom || this.camZoom) * ratio));
        }
        this.lastPinchDist = dist;
        this.dragMoved = true;
      }
    });

    const onUp = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0 && !this.dragMoved) {
        const rect = this.canvas.getBoundingClientRect();
        const hit = this.hitTestTile(e.clientX - rect.left, e.clientY - rect.top);
        this.grandHighlight = hit?.grandId ? { id: hit.grandId, until: this.elapsed + 4 } : null;
        if (hit && this.onTileClick) this.onTileClick(hit);
      }
    };
    this.canvas.addEventListener('pointerup', onUp);
    this.canvas.addEventListener('pointercancel', onUp);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.manualZoom = Math.max(0.38, Math.min(2.6, (this.manualZoom || this.camZoom) * factor));
      },
      { passive: false }
    );
  }

  start() {
    if (this.rafId) return;
    const loop = (ts) => {
      const dt = Math.min(0.05, this.lastTs ? (ts - this.lastTs) / 1000 : 0.016);
      this.lastTs = ts;
      this.elapsed += dt;
      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  update(dt) {
    this.updateCameraTarget();
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-7.5 * dt);
    this.camX += (this.targetX - this.camX) * k;
    this.camY += (this.targetY - this.camY) * k;
    this.camZoom += (this.targetZoom - this.camZoom) * k;

    for (const id of Object.keys(this.buildPopTimers)) {
      this.buildPopTimers[id] += dt * 3.4;
      if (this.buildPopTimers[id] >= 1) delete this.buildPopTimers[id];
    }

    if (!this.reducedMotion) {
      this.steamTimer += dt;
      if (this.steamTimer > 0.65) {
        this.steamTimer = 0;
        for (const gb of Object.values(this.game.state.grandBuildings || {})) {
          if (gb.level >= 3) {
            const cx = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gb.tileIds.length;
            const cy = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gb.tileIds.length;
            this.particles.push({
              kind: 'spark',
              x: cx + (Math.random() - 0.5) * 34,
              y: cy - 30 - Math.random() * 24,
              vx: (Math.random() - 0.5) * 14,
              vy: -20 - Math.random() * 14,
              life: 0,
              maxLife: 0.75,
              size: 3 + Math.random() * 2,
              color: '#FFD43B'
            });
          }
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'text') {
        p.y += p.vy * dt;
        p.vy *= 0.96;
      } else if (p.kind === 'heart') {
        p.swayPhase = (p.swayPhase || 0) + dt * 4.6;
        p.x += (p.vx + Math.sin(p.swayPhase) * 18) * dt;
        p.y += p.vy * dt;
        p.vy *= 0.985;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }

    this.updateBoardDice(dt);
  }

  animateBoardDiceRoll(diceValues, anchorX, anchorY, opts = {}) {
    const count = diceValues.length;
    const sum = diceValues.reduce((a, b) => a + b, 0);
    const dieScale = 1 / Math.max(0.42, Math.min(1.25, this.camZoom));

    // 計算可見安全世界範圍（上方多留標籤高度，避免 3 顆骰子與「X 步！」金框被 #hud-top 遮住）
    const sideMarginPx = this.viewW < 640 ? 68 : 82;
    const topMarginPx = count === 3 ? 118 : 92;
    const botMarginPx = this.viewW < 640 ? 58 : 70;
    const topLeftW = this.screenToWorld(this.safeSide + sideMarginPx, this.safeTop + topMarginPx);
    const botRightW = this.screenToWorld(
      this.viewW - this.safeSide - sideMarginPx,
      this.viewH - this.safeBottom - botMarginPx
    );
    const minWX = Math.min(topLeftW.x, botRightW.x);
    const maxWX = Math.max(topLeftW.x, botRightW.x);
    const minWY = Math.min(topLeftW.y, botRightW.y);
    const maxWY = Math.max(topLeftW.y, botRightW.y);

    const cx = minWX <= maxWX
      ? Math.max(minWX, Math.min(maxWX, anchorX))
      : (minWX + maxWX) / 2;
    const cy = minWY <= maxWY
      ? Math.max(minWY, Math.min(maxWY, anchorY - 46 * dieScale))
      : (minWY + maxWY) / 2;

    const layoutOffsets =
      count === 1
        ? [[0, 0]]
        : count === 2
          ? [[-34, 4], [34, -4]]
          : [[-44, 12], [0, -24], [44, 12]];

    const isFast = Boolean(this.reducedMotion || opts.fast);

    const dice = diceValues.map((val, i) => {
      const [ox, oy] = layoutOffsets[i] || [0, 0];
      const tx = cx + ox * dieScale;
      const ty = cy + oy * dieScale;
      const throwSign = i % 2 === 0 ? -1 : 1;
      return {
        startX: tx + throwSign * 26 * dieScale,
        startY: ty - 34 * dieScale,
        targetX: tx,
        targetY: ty,
        x: isFast ? tx : tx + throwSign * 26 * dieScale,
        y: isFast ? ty : ty - 34 * dieScale,
        z: 0,
        rot: 0,
        scaleX: 1,
        scaleY: 1,
        delay: i * 0.055,
        finalFace: val,
        displayFace: isFast ? val : 1 + Math.floor(Math.random() * 6),
        faceTimer: 0,
        spinDir: i % 2 === 0 ? 1 : -1,
        bouncesFired: isFast ? 3 : 0
      };
    });

    if (isFast) {
      this.boardDice = {
        dice: diceValues.slice(),
        sum,
        cx,
        cy,
        dieScale,
        items: dice,
        phase: 'settled',
        elapsed: 0,
        rollDuration: 0,
        holdDuration: opts.fast ? 0.12 : 0.72,
        fadeDuration: 0.35,
        fadeElapsed: 0,
        resolveFn: null
      };
      return opts.fast ? Promise.resolve() : new Promise((r) => setTimeout(r, 40));
    }

    return new Promise((resolve) => {
      this.boardDice = {
        dice: diceValues.slice(),
        sum,
        cx,
        cy,
        dieScale,
        items: dice,
        phase: 'rolling',
        elapsed: 0,
        rollDuration: 0.88,
        holdDuration: 0.42,
        fadeDuration: 0.45,
        fadeElapsed: 0,
        resolveFn: resolve
      };
    });
  }

  updateBoardDice(dt) {
    const bd = this.boardDice;
    if (!bd) return;

    if (bd.phase === 'rolling') {
      bd.elapsed += dt;
      const ds = bd.dieScale;

      for (const d of bd.items) {
        const localT = bd.elapsed - d.delay;
        if (localT <= 0) {
          d.x = d.startX;
          d.y = d.startY;
          d.z = 56 * ds;
          d.rot = -0.6 * d.spinDir;
          d.scaleX = 1;
          d.scaleY = 1;
          continue;
        }
        const u = Math.min(1, localT / 0.74);
        const ease = 1 - Math.pow(1 - u, 3);
        d.x = d.startX + (d.targetX - d.startX) * ease;
        d.y = d.startY + (d.targetY - d.startY) * ease;

        // 三段阻尼拋物線彈跳
        let z = 0;
        let sq = 0;
        if (u < 0.50) {
          const t = u / 0.50;
          z = 4 * t * (1 - t) * 86 * ds;
        } else if (u < 0.80) {
          if (d.bouncesFired < 1) {
            d.bouncesFired = 1;
            audioFx.playDiceBounce(1.0);
            this.spawnSparkles(d.x, d.y + 8 * ds, '#FFF3B0', 4);
          }
          const t = (u - 0.50) / 0.30;
          z = 4 * t * (1 - t) * 38 * ds;
          if (t < 0.22) sq = (1 - t / 0.22) * 0.22;
        } else if (u < 1.0) {
          if (d.bouncesFired < 2) {
            d.bouncesFired = 2;
            audioFx.playDiceBounce(0.62);
          }
          const t = (u - 0.80) / 0.20;
          z = 4 * t * (1 - t) * 14 * ds;
          if (t < 0.25) sq = (1 - t / 0.25) * 0.14;
        } else {
          if (d.bouncesFired < 3) {
            d.bouncesFired = 3;
            audioFx.playDiceBounce(0.35);
          }
          z = 0;
          sq = 0;
        }

        d.z = z;
        d.scaleX = 1 + sq;
        d.scaleY = 1 - sq * 0.72;

        if (u < 0.86) {
          d.rot = (1 - ease) * Math.PI * 3.1 * d.spinDir;
          d.faceTimer += dt;
          if (d.faceTimer >= 0.068) {
            d.faceTimer = 0;
            d.displayFace = 1 + Math.floor(Math.random() * 6);
          }
        } else {
          d.rot = 0;
          d.displayFace = d.finalFace;
        }
      }

      if (bd.elapsed >= bd.rollDuration) {
        for (const d of bd.items) {
          d.x = d.targetX;
          d.y = d.targetY;
          d.z = 0;
          d.rot = 0;
          d.scaleX = 1;
          d.scaleY = 1;
          d.displayFace = d.finalFace;
        }
        bd.phase = 'settled';
        bd.elapsed = 0;
        audioFx.playDiceLand();
        this.spawnSparkles(bd.cx, bd.cy, '#FFD43B', 14);
      }
      return;
    }

    if (bd.phase === 'settled') {
      bd.elapsed += dt;
      if (bd.elapsed >= bd.holdDuration) {
        bd.phase = 'fading';
        bd.fadeElapsed = 0;
        if (bd.resolveFn) {
          const fn = bd.resolveFn;
          bd.resolveFn = null;
          fn();
        }
      }
      return;
    }

    if (bd.phase === 'fading') {
      bd.fadeElapsed += dt;
      if (bd.fadeElapsed >= bd.fadeDuration) {
        this.boardDice = null;
      }
    }
  }

  animateHop(playerIdx, fromId, toId, durationMs = 220) {
    const fromT = this.game.state.tiles[fromId];
    const toT = this.game.state.tiles[toId];
    const pv = this.playerVisual[playerIdx];
    if (toT.x !== fromT.x) pv.facing = toT.x > fromT.x ? 1 : -1;

    if (this.reducedMotion || durationMs <= 20) {
      pv.x = toT.x;
      pv.y = toT.y;
      pv.hopZ = 0;
      return Promise.resolve();
    }

    const link = toId === (fromId + 1) % this.stoneRoad.links.length
      ? this.stoneRoad.links[fromId]
      : this.stoneRoad.links[toId].slice().reverse();
    const lengths = link.slice(1).map((point, i) =>
      Math.abs(point.x - link[i].x) + Math.abs(point.y - link[i].y));
    const totalLength = lengths.reduce((total, length) => total + length, 0);

    return new Promise((resolve) => {
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        let remaining = totalLength * ease;
        let segment = 0;
        while (segment < lengths.length - 1 && remaining > lengths[segment]) {
          remaining -= lengths[segment++];
        }
        const from = link[segment];
        const to = link[segment + 1];
        const progress = remaining / lengths[segment];
        pv.x = from.x + (to.x - from.x) * progress;
        pv.y = from.y + (to.y - from.y) * progress;
        if (to.x !== from.x) pv.facing = to.x > from.x ? 1 : -1;
        pv.hopZ = Math.sin(t * Math.PI) * 24;
        if (t < 1) requestAnimationFrame(step);
        else {
          pv.x = toT.x;
          pv.y = toT.y;
          pv.hopZ = 0;
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  render() {
    // 自癒檢查：避免 iframe 初始載入或視窗縮放停留在低解析度緩衝區
    const cw = Math.round(this.canvas.clientWidth);
    const ch = Math.round(this.canvas.clientHeight);
    const curDpr = Math.min(window.devicePixelRatio || 1, 3);
    if (cw > 0 && ch > 0 && (cw !== this.viewW || ch !== this.viewH || curDpr !== this.dpr)) {
      this.resize();
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 無縫海洋背景（對齊羽化邊緣的實際色值，橫向 844×390 無矩形接縫）
    const hGrad = ctx.createLinearGradient(0, 0, this.viewW, 0);
    hGrad.addColorStop(0, '#2F90BF');
    hGrad.addColorStop(0.5, '#34A4CA');
    hGrad.addColorStop(1, '#2F91C1');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    ctx.translate(this.viewW / 2, this.viewH / 2);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    this.drawLayer1Map(ctx);
    this.drawLayer2PathAndTiles(ctx);
    const landmarks = this.getGrandBuildingPieces();
    for (const landmark of landmarks) this.drawGrandBuilding(ctx, landmark);
    this.drawStoneStops(ctx);
    this.drawLayer3BuildingsAndTokens(ctx);
    this.drawLayer4LabelsAndEffects(ctx, landmarks);
    this.drawNpcs(ctx);

    ctx.restore();
  }

  getFeatheredMap() {
    const mapImg = this.assets.map;
    if (!mapImg || !mapImg.complete || !mapImg.naturalWidth) return null;
    if (this._featheredMap) return this._featheredMap;

    const off = document.createElement('canvas');
    off.width = WORLD_WIDTH;
    off.height = WORLD_HEIGHT;
    const octx = off.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(mapImg, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // 柔順邊緣羽化，避免 844×390 橫向出現矩形框線，同時保護台北 101 尖頂
    octx.globalCompositeOperation = 'destination-in';
    const mx = 160;
    const myTop = 24;
    const myBot = 48;
    const gradX = octx.createLinearGradient(0, 0, WORLD_WIDTH, 0);
    gradX.addColorStop(0, 'rgba(0,0,0,0)');
    gradX.addColorStop(mx / WORLD_WIDTH, 'rgba(0,0,0,1)');
    gradX.addColorStop(1 - mx / WORLD_WIDTH, 'rgba(0,0,0,1)');
    gradX.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = gradX;
    octx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const gradY = octx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
    gradY.addColorStop(0, 'rgba(0,0,0,0)');
    gradY.addColorStop(myTop / WORLD_HEIGHT, 'rgba(0,0,0,1)');
    gradY.addColorStop(1 - myBot / WORLD_HEIGHT, 'rgba(0,0,0,1)');
    gradY.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = gradY;
    octx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    this._featheredMap = off;
    return off;
  }

  drawLayer1Map(ctx) {
    const feathered = this.getFeatheredMap();
    if (feathered) ctx.drawImage(feathered, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    if (this.reducedMotion) return;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    const sparkles = [
      [180, 220], [260, 620], [1420, 340], [1390, 640], [1160, 740], [220, 440], [1470, 150], [880, 790]
    ];
    for (let i = 0; i < sparkles.length; i++) {
      const [sx, sy] = sparkles[i];
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.2 + i * 1.3);
      ctx.globalAlpha = 0.14 + pulse * 0.22;
      ctx.beginPath();
      ctx.ellipse(sx + Math.sin(this.elapsed + i) * 5, sy, 14 + pulse * 6, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawLayer2PathAndTiles(ctx) {
    const tiles = this.game.state.tiles;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [width, color] of [[17, '#55452959'], [13, '#a68c5a'], [10, '#ebd9ae'], [2, '#fff1c6']]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(this.stoneRoad.path);
    }
    ctx.restore();

    // 相鄰未合併同主地段提示虛線（提醒玩家可蓋大型特殊建築）
    for (let id = 1; id < tiles.length - 1; id++) {
      const a = tiles[id];
      const b = tiles[id + 1];
      if (a.type === 'land' && b.type === 'land' && a.owner !== null && a.owner === b.owner && !a.grandId && !b.grandId) {
        ctx.save();
        ctx.strokeStyle = a.owner === 0 ? 'rgba(29,111,226,0.68)' : 'rgba(214,54,56,0.68)';
        ctx.lineWidth = 3.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(a.hx, a.hy);
        ctx.lineTo(b.hx, b.hy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2b. 內陸草坪房屋基座（未購地淡化防遮擋底圖，合併大型地標省略重複底座）
    for (const t of tiles) {
      if (t.type !== 'land') continue;
      if (t.owner === null) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 250, 224, 0.35)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([2.5, 3]);
        ctx.beginPath();
        ctx.moveTo(t.x, t.y);
        ctx.lineTo(t.hx, t.hy);
        ctx.stroke();

        ctx.globalAlpha = 0.45;
        ctx.fillStyle = '#A9D972';
        ctx.strokeStyle = 'rgba(83, 48, 21, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(t.hx, t.hy, 9.5, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (t.grandId) continue;

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 250, 224, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.hx, t.hy);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(24, 42, 18, 0.25)';
      ctx.beginPath();
      ctx.ellipse(t.hx + 1.5, t.hy + 3.5, 13.5, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();

      const ownerColor = t.owner === 0 ? '#1D6FE2' : '#D63638';
      ctx.fillStyle = ownerColor;
      ctx.strokeStyle = '#533015';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy + 1.2, 13, 6.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner === 0 ? '#4A92F5' : '#EE5D5F';
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy - 0.8, 10.2, 4.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

  }

  drawStoneStops(ctx) {
    const { tiles } = this.game.state;
    const activeTileId = this.game.activePlayer.pos;
    const selectedGrandId = tiles[this.hoveredTileId]?.grandId ||
      (this.elapsed < this.focusUntil ? tiles[this.focusTileId]?.grandId : null) ||
      (this.grandHighlight?.until > this.elapsed ? this.grandHighlight.id : null);
    // 當前格排到最後繪製，受金框保護。
    const sortedTiles = [...tiles].sort((a, b) => {
      if (a.id === activeTileId) return 1;
      if (b.id === activeTileId) return -1;
      return a.y - b.y;
    });

    for (const t of sortedTiles) {
      const isFocused = this.focusTileId === t.id && this.elapsed < this.focusUntil;
      const isActiveStanding = t.id === activeTileId;
      const isHovered = this.hoveredTileId === t.id;
      const isGrandHighlighted = Boolean(selectedGrandId && t.grandId === selectedGrandId);
      const size = t.type === 'start' ? 37 : 33;
      const half = size / 2;
      const selected = isActiveStanding || isGrandHighlighted || isFocused;
      const tint = t.type === 'start' ? '#f5ca74' : t.type === 'chance' ? '#b8d9ad'
        : t.type === 'news' ? '#b7d7e1' : '#eee0bb';
      const gradient = ctx.createLinearGradient(0, t.y - half, 0, t.y + half);
      gradient.addColorStop(0, '#fff9e8');
      gradient.addColorStop(1, tint);

      ctx.save();
      roundRect(ctx, t.x - half, t.y - half + 3, size, size, 6);
      ctx.fillStyle = '#55492f6e';
      ctx.fill();
      roundRect(ctx, t.x - half, t.y - half, size, size, 6);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.strokeStyle = selected ? '#d89a22' : isHovered ? '#fff9e7' : '#8a7a52';
      ctx.lineWidth = selected || isHovered ? 2.5 : 1.3;
      ctx.stroke();

      if (t.type === 'land' && t.owner !== null && !t.grandId) {
        ctx.strokeStyle = this.game.state.players[t.owner].color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(t.x - 7, t.y + 11);
        ctx.lineTo(t.x + 7, t.y + 11);
        ctx.stroke();
      }

      const label = { start: '起點', chance: '機會', news: '新聞' }[t.type] ?? String(t.id).padStart(2, '0');
      ctx.fillStyle = t.type === 'news' ? '#2b4c57' : t.type === 'chance' ? '#345135' : '#483627';
      ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, t.x, t.y + 0.5);

      // 觀光入股股利標記（低干擾金色「$」徽章，不佔建築空間！）
      if (t.type === 'land' && t.owner !== null && t.isFactory) {
        const cx = t.x + 15;
        const cy = t.y + 7;
        ctx.fillStyle = '#FFD43B';
        ctx.strokeStyle = '#533015';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 5.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#533015';
        ctx.font = '900 7.2px sans-serif';
        ctx.fillText('$', cx, cy + 0.5);
      }
      ctx.restore();
    }
  }

  drawLayer3BuildingsAndTokens(ctx) {
    const tiles = this.game.state.tiles;
    const renderItems = [];

    const shopTile = tiles[ITEM_SHOP.tileId];
    // 城隍廟棋格南側，避開車道與地產既有的建築座標。
    const stallX = shopTile.x - 11;
    const stallY = shopTile.y + 60;
    renderItems.push({ kind: 'shop', art: 'stall', label: '商店', x: stallX, y: stallY, sortY: stallY });

    const lotteryTile = tiles[LOTTERY.tileId];
    const lotteryX = lotteryTile.x - 7;
    const lotteryY = lotteryTile.y + 58;
    renderItems.push({ kind: 'shop', art: 'lottery', label: '彩券行', x: lotteryX, y: lotteryY, sortY: lotteryY });

    // 觀光入股不佔建築空間；一般地塊僅於 Lv1+ 繪製建築，合併地標置中繪製
    for (const t of tiles) {
      if (t.type !== 'land' || t.owner === null) continue;
      if (t.grandId) continue;
      if (t.level < 1) continue;
      renderItems.push({ kind: 'building', sortY: t.hy, tile: t });
    }

    const p0Pos = this.game.state.players[0].pos;
    const p1Pos = this.game.state.players[1].pos;
    const sameTile = p0Pos === p1Pos;

    for (let i = 0; i < 2; i++) {
      const pv = this.playerVisual[i];
      const offsetX = sameTile ? (i === 0 ? -20 : 20) : 0;
      renderItems.push({
        kind: 'player',
        sortY: pv.y + 4,
        idx: i,
        drawX: pv.x + offsetX,
        drawY: pv.y,
        hopZ: pv.hopZ,
        facing: pv.facing
      });
    }

    renderItems.sort((a, b) => a.sortY - b.sortY);

    for (const item of renderItems) {
      if (item.kind === 'building') this.drawBuilding(ctx, item.tile);
      else if (item.kind === 'shop') this.drawBoardShop(ctx, item);
      else this.drawPlayerToken(ctx, item);
    }
  }

  /**
   * Layer 4：防碰撞外側標籤（永遠畫在建築與載具上方）、黃箭頭、粒子與 3D 立體骰子
   */
  drawLayer4LabelsAndEffects(ctx, landmarks) {
    const tiles = this.game.state.tiles;
    const isFollow = this.cameraMode === 'follow';
    const tinyFull = !isFollow && this.camZoom < 0.52;
    const activeIdx = this.game.state.currentPlayer;
    const activeTileId = tiles[this.game.activePlayer.pos].id;
    const p0Pos = this.game.state.players[0].pos;
    const p1Pos = this.game.state.players[1].pos;
    const sameTile = p0Pos === p1Pos;
    const apv = this.playerVisual[activeIdx];
    const axOffset = sameTile ? (activeIdx === 0 ? -20 : 20) : 0;

    // 4a. 建立標籤候選清單與精簡防遮蔽文案
    const grandShort = { mall: '購', museum: '博', park: '樂' };
    const fontFull = 'bold 9.2px "Noto Sans TC", sans-serif';
    const fontActive = 'bold 9.8px "Noto Sans TC", sans-serif';
    const fontFollow = 'bold 10px "Noto Sans TC", sans-serif';
    const items = [];

    for (const t of tiles) {
      if (t.type !== 'land') continue;
      const isActiveStanding = t.id === activeTileId;
      const isHovered = this.hoveredTileId === t.id;

      // 手機超小全觀只保留當前格標籤＋待售紅點
      if (tinyFull && !isActiveStanding && !isHovered) {
        if (t.owner === null) {
          ctx.save();
          ctx.fillStyle = '#D92B2B';
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(t.x + 13, t.y - 9, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        continue;
      }

      const gb = t.grandId ? this.game.state.grandBuildings?.[t.grandId] : null;
      const divMark = t.isFactory ? '★' : '';
      let txt;
      if (isFollow || isActiveStanding || isHovered) {
        if (t.owner === null) {
          txt = `${t.shortName} $${t.price}`;
        } else if (gb) {
          txt = `${t.shortName} ${grandShort[gb.type] || '大'}L${gb.level}${divMark} $${this.game.getTollAmount(t)}`;
        } else {
          txt = `${t.shortName} ${divMark}L${t.level} $${this.game.getTollAmount(t)}`;
        }
      } else {
        txt = `${t.shortName}${divMark}`;
      }

      // 外側方向向量（優先採用地標避讓後的顯式 labelDir）
      let nx;
      let ny;
      if (Array.isArray(t.labelDir) && t.labelDir.length === 2) {
        const l = Math.hypot(t.labelDir[0], t.labelDir[1]) || 1;
        nx = t.labelDir[0] / l;
        ny = t.labelDir[1] / l;
      } else {
        const dx = t.x - t.hx;
        const dy = t.y - t.hy;
        const l = Math.hypot(dx, dy) || 1;
        nx = dx / l;
        ny = dy / l;
      }

      const font = isFollow ? fontFollow : isActiveStanding ? fontActive : fontFull;
      ctx.font = font;
      const w = Math.max(ctx.measureText(txt).width + 8.5, t.owner === null ? 35 : 0);
      const h = isFollow ? 16 : 14.5;
      const extraTop = t.owner === null ? 10 : 0;

      let dist = isFollow ? 31 : 27;
      if (t.id >= 1 && t.id <= 4 && t.id % 2 === 0) dist += 15;
      if (t.id === 20) dist = 34;

      items.push({
        tile: t,
        txt,
        font,
        isActiveStanding,
        isHovered,
        nx,
        ny,
        x: t.x + nx * dist,
        y: t.y + ny * (dist * 0.9),
        w,
        h,
        extraTop
      });
    }

    // 4b. 固定障礙物（當前載具、跳動黃箭頭與 36 個道路圓盤）
    const obstacles = [
      {
        x: apv.x + axOffset - 26,
        y: apv.y - 54 - apv.hopZ,
        w: 52,
        h: 54
      },
      {
        x: apv.x + axOffset - 15,
        y: apv.y - 90 - apv.hopZ,
        w: 30,
        h: 38,
        isArrow: true
      }
    ];
    for (const t of tiles) {
      obstacles.push({ x: t.x - 18, y: t.y - 18, w: 36, h: 37 });
    }

    for (const { x, y, width, height, main } of landmarks) {
      obstacles.push({ x: x - width / 2, y: y - height, w: width, h: height + (main ? 14 : 0) });
    }

    const pad = 3;
    const islandCX = 830;
    const islandCY = 440;
    const clampItem = (it) => {
      it.x = Math.max(40 + it.w / 2, Math.min(WORLD_WIDTH - 40 - it.w / 2, it.x));
      it.y = Math.max(22 + it.h / 2 + it.extraTop, Math.min(WORLD_HEIGHT - 22 - it.h / 2, it.y));
    };

    // 4c. 8 次迭代 2D AABB 排斥求解器（確保零標籤重疊、不壓住當前車輛、黃箭頭與圓盤）
    for (let iter = 0; iter < 8; iter++) {
      // 避開固定障礙物（箭頭碰撞水平讓開，避免往頂部工具列頂）
      for (const it of items) {
        const l = it.x - it.w / 2 - pad * 0.5;
        const r = it.x + it.w / 2 + pad * 0.5;
        const top = it.y - it.h / 2 - it.extraTop - pad * 0.5;
        const bot = it.y + it.h / 2 + pad * 0.5;

        for (const ob of obstacles) {
          const ox = Math.min(r, ob.x + ob.w) - Math.max(l, ob.x);
          const oy = Math.min(bot, ob.y + ob.h) - Math.max(top, ob.y);
          if (ox > 0 && oy > 0) {
            if (ob.isArrow) {
              const dirX = it.x >= ob.x + ob.w / 2 ? 1 : -1;
              it.x += dirX * (ox + 2.5);
            } else {
              const push = Math.min(ox, oy) + 1.5;
              it.x += it.nx * push * 0.72;
              it.y += it.ny * push * 0.72;
            }
          }
        }
        clampItem(it);
      }

      // 兩兩標籤互斥分離
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i];
          const b = items[j];
          const al = a.x - a.w / 2 - pad * 0.5;
          const ar = a.x + a.w / 2 + pad * 0.5;
          const at = a.y - a.h / 2 - a.extraTop - pad * 0.5;
          const ab = a.y + a.h / 2 + pad * 0.5;

          const bl = b.x - b.w / 2 - pad * 0.5;
          const br = b.x + b.w / 2 + pad * 0.5;
          const bt = b.y - b.h / 2 - b.extraTop - pad * 0.5;
          const bb = b.y + b.h / 2 + pad * 0.5;

          const ox = Math.min(ar, br) - Math.max(al, bl);
          const oy = Math.min(ab, bb) - Math.max(at, bt);
          if (ox > 0 && oy > 0) {
            if (oy < ox * 1.15) {
              const s = a.y <= b.y ? -1 : 1;
              const shift = oy * 0.52 + 0.6;
              a.y += s * shift;
              b.y -= s * shift;
            } else {
              const s = a.x <= b.x ? -1 : 1;
              const shift = ox * 0.52 + 0.6;
              a.x += s * shift;
              b.x -= s * shift;
            }
            // 微幅偏向島外，避免被擠回內陸地標
            const adx = a.x - islandCX;
            const ady = a.y - islandCY;
            const adl = Math.hypot(adx, ady) || 1;
            a.x += (adx / adl) * 0.25;
            a.y += (ady / adl) * 0.25;
            const bdx = b.x - islandCX;
            const bdy = b.y - islandCY;
            const bdl = Math.hypot(bdx, bdy) || 1;
            b.x += (bdx / bdl) * 0.25;
            b.y += (bdy / bdl) * 0.25;

            clampItem(a);
            clampItem(b);
          }
        }
      }
    }

    // 記錄最終像素矩形供自動化測試驗證零重疊
    this._lastLabelRects = items.map((it) => ({
      id: it.tile.id,
      txt: it.txt,
      x: Math.round((it.x - it.w / 2) * 10) / 10,
      y: Math.round((it.y - it.h / 2 - it.extraTop) * 10) / 10,
      w: Math.round(it.w * 10) / 10,
      h: Math.round((it.h + it.extraTop) * 10) / 10
    }));

    // 4d. 繪製標籤（當前格與 hover 壓在最上層）
    items.sort((a, b) => {
      const pa = a.isActiveStanding ? 2 : a.isHovered ? 1 : 0;
      const pb = b.isActiveStanding ? 2 : b.isHovered ? 1 : 0;
      return pa - pb;
    });

    for (const it of items) {
      const t = it.tile;
      ctx.save();
      const distFromDisc = Math.hypot(it.x - t.x, it.y - t.y);
      if (distFromDisc > 26) {
        ctx.strokeStyle = 'rgba(255,250,224,0.75)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(t.x + it.nx * 14, t.y + it.ny * 9);
        ctx.lineTo(it.x, it.y);
        ctx.stroke();
      }

      ctx.font = it.font;
      ctx.fillStyle =
        t.owner === 0 ? 'rgba(29,111,226,0.95)' :
        t.owner === 1 ? 'rgba(214,54,56,0.95)' :
        it.isActiveStanding ? '#FFF4C2' : 'rgba(251,243,220,0.96)';
      ctx.strokeStyle = it.isActiveStanding ? '#F2B705' : t.owner !== null ? '#FFFFFF' : '#533015';
      ctx.lineWidth = it.isActiveStanding ? 2.2 : 1.3;
      roundRect(ctx, it.x - it.w / 2, it.y - it.h / 2, it.w, it.h, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner !== null ? '#FFFFFF' : '#3B220E';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.txt, it.x, it.y + 0.5);

      if (t.owner === null) {
        const sy = it.y - it.h / 2 - 5;
        ctx.fillStyle = '#D92B2B';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.1;
        roundRect(ctx, it.x - 16.5, sy - 4.8, 33, 9.6, 2.4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 6px system-ui, sans-serif';
        ctx.fillText('ON SALE', it.x, sy + 0.35);
      }
      ctx.restore();
    }

    // 4e. 黃色箭頭指示當前行動玩家
    const bounce = this.reducedMotion ? 0 : Math.abs(Math.sin(this.elapsed * 5.2)) * 8;
    const ax = apv.x + axOffset;
    const ay = apv.y - 66 - apv.hopZ - bounce;

    ctx.save();
    ctx.fillStyle = '#FFD43B';
    ctx.strokeStyle = '#5B310A';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(ax, ay + 14);
    ctx.lineTo(ax - 11, ay - 2);
    ctx.lineTo(ax - 4, ay - 2);
    ctx.lineTo(ax - 4, ay - 14);
    ctx.lineTo(ax + 4, ay - 14);
    ctx.lineTo(ax + 4, ay - 2);
    ctx.lineTo(ax + 11, ay - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 4f. 粒子與浮動文字
    for (const p of this.particles) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.kind === 'text') {
        ctx.font = 'bold 16px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#3B200B';
        ctx.lineWidth = 4;
        ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
      } else if (p.kind === 'spark') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'heart') {
        ctx.fillStyle = p.color;
        ctx.strokeStyle = '#5B2038';
        ctx.lineWidth = 1.2;
        drawHeart(ctx, p.x, p.y, p.size * (0.78 + 0.28 * alpha));
      }
      ctx.restore();
    }

    // 4g. 地圖上立體 3D 跳動骰子
    this.drawBoardDice(ctx);
  }

  getGrandBuildingPieces() {
    return Object.values(this.game.state.grandBuildings || {})
      .flatMap(gb => this.getGrandBuildingLayout(gb))
      .sort((a, b) => a.y - b.y);
  }

  getGrandBuildingLayout(gb) {
    const plots = gb.tileIds.map(id => this.game.state.tiles[id]).filter(Boolean);
    if (plots.length < 2) return [];
    const site = LANDMARK_SITES.get(plots.map(tile => tile.id).sort((a, b) => a - b).join(','));
    const growth = Math.max(0, Math.min(2, gb.level - 1));
    if (site) {
      const img = this.assets.specialBuildings[gb.type];
      if (!img?.naturalWidth) return [];
      const ratio = img.naturalWidth / img.naturalHeight;
      const maxHeight = Math.min(site.maxHeight, site.maxWidth / ratio);
      const height = maxHeight * (0.82 + 0.09 * growth);
      return [{ gb, tile: plots[Math.floor((plots.length - 1) / 2)], main: true, img, site,
        x: site.x, y: site.y, width: height * ratio, height }];
    }

    let mainTile = plots[Math.floor((plots.length - 1) / 2)];
    // 彩券行已佔用基隆廟口靠車道的空地，主館改放同一組的下一格。
    if (mainTile.id === 3) mainTile = plots.find(plot => plot.id !== 3 && plot.id > 3) ?? plots[0];
    return plots.flatMap(tile => {
      const main = tile === mainTile;
      const img = this.assets.specialBuildings[main ? gb.type : `${gb.type}Annex`];
      if (!img?.naturalWidth) return [];
      const height = main ? (gb.type === 'park' ? 39 : 36) + growth * 4 : 22 + growth * 2;
      const x = tile.id === 3 ? tile.hx + 3 : tile.hx;
      // 基隆避開彩券行，赤崁樓旁的設施往南留出與下一格的間距。
      const y = tile.hy + (tile.id === 3 ? 39 : tile.id === 25 ? 19 : 1);
      return [{ gb, tile, main, img, x, y, width: height * img.naturalWidth / img.naturalHeight, height }];
    });
  }

  drawGrandBuilding(ctx, { gb, main, img, x, y, width, height, site }) {
    const time = this.buildPopTimers[gb.id];
    const pop = this.reducedMotion || time === undefined ? 1 : Math.min(1, 0.48 + time * 1.3);

    ctx.save();
    ctx.translate(x, y);
    if (site) {
      // 窄石板廣場順著既有底圖，保留建築原始比例與固定用地邊界。
      const edge = site.maxWidth / 2;
      ctx.beginPath();
      ctx.moveTo(-edge - 3, 1);
      ctx.lineTo(0, -14);
      ctx.lineTo(edge + 3, 1);
      ctx.lineTo(0, 14);
      ctx.closePath();
      ctx.fillStyle = '#e4cd9e';
      ctx.strokeStyle = '#7a6644';
      ctx.lineWidth = 1.4;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-edge + 7, 1);
      ctx.lineTo(0, 9);
      ctx.lineTo(edge - 7, 1);
      ctx.strokeStyle = '#bd9e6b';
      ctx.stroke();
    }
    ctx.scale(pop, pop);
    ctx.drawImage(img, -width / 2, -height, width, height);
    ctx.restore();

    if (!main) return;
    const name = { mall: '購物', museum: '博物', park: '樂園' }[gb.type];
    if (!name) return;
    ctx.save();
    ctx.translate(x, y + 8);
    ctx.font = '900 10px "Noto Sans TC", sans-serif';
    const label = `${name} L${gb.level}`;
    const labelWidth = ctx.measureText(label).width + 10;
    roundRect(ctx, -labelWidth / 2, -7, labelWidth, 14, 4);
    ctx.fillStyle = '#FFF8E4';
    ctx.strokeStyle = '#694019';
    ctx.lineWidth = 1.4;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3B200B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 0.35);
    ctx.restore();
  }

  drawBoardShop(ctx, { x, y, art, label }) {
    const img = this.assets.specialBuildings[art];
    if (!img?.naturalWidth) return;

    const height = art === 'lottery' ? 43 : 47;
    const width = img.naturalWidth * height / img.naturalHeight;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.beginPath();
    ctx.ellipse(1, 1, width * 0.44, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(img, -width / 2, -height + 2, width, height);

    ctx.beginPath();
    const labelWidth = art === 'lottery' ? 54 : 44;
    ctx.roundRect(-labelWidth / 2, 5, labelWidth, 20, 5);
    ctx.fillStyle = art === 'lottery' ? '#852d25' : '#694019';
    ctx.fill();
    ctx.strokeStyle = '#fff2c3';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff8e5';
    ctx.fillText(label, 0, 15);
    ctx.restore();
  }

  drawBuilding(ctx, tile) {
    if (tile.level < 1) return;
    let pop = 1;
    if (this.buildPopTimers[tile.id] !== undefined) {
      const t = this.buildPopTimers[tile.id];
      pop = t < 0.5 ? 0.25 + t * 1.9 : 1.2 - (t - 0.5) * 0.4;
    }

    ctx.save();
    ctx.translate(tile.hx, tile.hy + 1);
    ctx.scale(pop, pop);

    const img = this.assets.buildings[tile.level - 1];
    if (!img || !img.complete) {
      ctx.restore();
      return;
    }

    // 微縮玩具比例（Lv1=29.6..Lv5=44.0），保持底圖景點清晰呼吸空間
    const targetH = 26 + tile.level * 3.6;
    const scale = targetH / img.naturalHeight;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;

    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.beginPath();
    ctx.ellipse(2, 1, dw * 0.38, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.drawImage(img, -dw / 2, -dh + 4, dw, dh);

    if (tile.level === 5 && !this.reducedMotion) {
      const g = 0.5 + 0.5 * Math.sin(this.elapsed * 5 + tile.id);
      ctx.fillStyle = `rgba(255, 240, 140, ${0.4 + g * 0.6})`;
      drawStar(ctx, 0, -dh + 3, 4, 4.8 + g * 2.2, 1.8);
    }

    ctx.restore();
  }

  drawNpcs(ctx) {
    if (this.game !== this.npcVisualGame) {
      this.npcVisuals.clear();
      this.npcAnimationState = null;
      this.npcVisualGame = this.game;
    }
    const { tiles, players } = this.game.state;
    const sameTile = players[0].pos === players[1].pos;
    const now = performance.now();

    for (const npc of this.npcAnimationState ?? this.game.state.npcs) {
      const config = NPC_CONFIG[npc.id];
      const sprite = this.assets.characters[npc.id === 'bad' ? 'villain' : npc.id];
      if (!config || !sprite?.naturalWidth) continue;
      const attached = npc.playerIdx !== null;
      const tile = tiles[npc.tileId];
      const car = this.playerVisual[npc.playerIdx];
      const offset = sameTile ? (npc.playerIdx === 0 ? -20 : 20) : 0;
      const direction = npc.playerIdx === 1 ? 1 : -1;
      const x = attached ? car.x + offset + direction * 34 : tile.x;
      const y = attached ? car.y - car.hopZ - 50 : tile.y - 23;
      const anchor = attached ? `player:${npc.playerIdx}` : `tile:${npc.tileId}`;
      let visual = this.npcVisuals.get(npc.id);
      if (!visual) {
        visual = { anchor, x, y, fromX: x, fromY: y, since: now - 660 };
        this.npcVisuals.set(npc.id, visual);
      } else if (visual.anchor !== anchor) {
        Object.assign(visual, { anchor, fromX: visual.x, fromY: visual.y, since: now });
      }

      const progress = this.reducedMotion ? 1 : Math.min(1, (now - visual.since) / 650);
      const ease = progress * progress * (3 - 2 * progress);
      visual.x = visual.fromX + (x - visual.fromX) * ease;
      visual.y = visual.fromY + (y - visual.fromY) * ease - Math.sin(progress * Math.PI) * 32;
      const bob = this.reducedMotion ? 0 : Math.sin(now / 280 + npc.id.length) * 3;
      const height = attached ? 38 : 32;
      const width = height * sprite.naturalWidth / sprite.naturalHeight;

      ctx.save();
      ctx.translate(visual.x, visual.y + bob);
      ctx.shadowColor = '#171925';
      ctx.shadowBlur = 4;
      ctx.drawImage(sprite, -width / 2, -height, width, height);
      ctx.shadowBlur = 0;
      const label = attached ? `${config.badge} ${npc.turnsLeft}` : config.badge;
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const badgeWidth = ctx.measureText(label).width + 12;
      ctx.beginPath();
      ctx.roundRect(-badgeWidth / 2, -3, badgeWidth, 21, 6);
      ctx.fillStyle = config.negative ? '#612b54' : '#173f34';
      ctx.fill();
      ctx.strokeStyle = '#fff2c3';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fff8e5';
      ctx.fillText(label, 0, 8);
      ctx.restore();
    }
  }

  drawPlayerToken(ctx, item) {
    const p = this.game.state.players[item.idx];
    const img = this.assets.vehicles[p.vehicle];
    if (!img || !img.complete) return;

    const w = 58;
    const h = (img.naturalHeight / img.naturalWidth) * w;

    ctx.save();
    const shScale = Math.max(0.55, 1 - item.hopZ / 60);
    ctx.fillStyle = `rgba(18, 28, 36, ${0.42 * shScale})`;
    ctx.beginPath();
    ctx.ellipse(item.drawX + 2, item.drawY + 2, 19 * shScale, 8 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.ellipse(item.drawX, item.drawY + 1, 19.5, 8.6, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.translate(item.drawX, item.drawY - item.hopZ);
    // 新版 Q 版開車／騎車素材朝向左前方，向右移動時水平翻轉
    if (item.facing > 0) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -h + 6, w, h);
    ctx.restore();
  }

  drawBoardDice(ctx) {
    const bd = this.boardDice;
    if (!bd) return;

    const alpha =
      bd.phase === 'fading' ? Math.max(0, 1 - bd.fadeElapsed / bd.fadeDuration) : 1;
    if (alpha <= 0.01) return;

    const ds = bd.dieScale;
    const size = 21 * ds;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 依 y 排序讓前排骰子自然疊在後排上方
    const ordered = [...bd.items].sort((a, b) => a.y - b.y);
    for (const d of ordered) {
      // 接地橢圓陰影（隨高度 z 縮小並淡出）
      const shScale = Math.max(0.42, 1 - d.z / (125 * ds));
      ctx.save();
      ctx.fillStyle = `rgba(22, 26, 32, ${0.38 * shScale})`;
      ctx.beginPath();
      ctx.ellipse(
        d.x + d.z * 0.14,
        d.y + 11 * ds,
        size * 0.92 * shScale,
        size * 0.44 * shScale,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();

      drawIsometricDie(ctx, d.x, d.y - d.z, size, d.displayFace, d.rot, d.scaleX, d.scaleY);
    }

    // 落地後於骰子上方浮現金色木框總步數標籤
    if (bd.phase === 'settled' || bd.phase === 'fading') {
      const label =
        bd.dice.length === 1
          ? `🎲 ${bd.sum} 步！`
          : `${bd.dice.join(' + ')} = ${bd.sum} 步！`;
      const minTopY = Math.min(...bd.items.map((d) => d.y));
      const badgeY = minTopY - size * 2.05;
      const fontSize = Math.round(14 * ds);

      ctx.save();
      ctx.font = `900 ${fontSize}px "Noto Sans TC", sans-serif`;
      const tw = ctx.measureText(label).width + 20 * ds;
      const th = 26 * ds;

      ctx.fillStyle = 'rgba(61, 33, 12, 0.94)';
      roundRect(ctx, bd.cx - tw / 2, badgeY - th / 2 + 2 * ds, tw, th, 9 * ds);
      ctx.fill();

      const grad = ctx.createLinearGradient(0, badgeY - th / 2, 0, badgeY + th / 2);
      grad.addColorStop(0, '#FFF2A6');
      grad.addColorStop(1, '#F2B705');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#3D210C';
      ctx.lineWidth = 2.4 * ds;
      roundRect(ctx, bd.cx - tw / 2, badgeY - th / 2, tw, th, 9 * ds);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#3D210C';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bd.cx, badgeY + 0.5 * ds);
      ctx.restore();
    }

    ctx.restore();
  }
}

// 標準右手骰子鄰面點數配置（對面點數和為 7）
const ISO_ADJ_FACES = {
  1: [2, 3],
  2: [3, 1],
  3: [1, 2],
  4: [2, 6],
  5: [1, 3],
  6: [3, 5]
};

const PIP_LAYOUTS = {
  1: [[0, 0]],
  2: [[-0.5, -0.5], [0.5, 0.5]],
  3: [[-0.52, -0.52], [0, 0], [0.52, 0.52]],
  4: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
  5: [[-0.52, -0.52], [0.52, -0.52], [0, 0], [-0.52, 0.52], [0.52, 0.52]],
  6: [[-0.52, -0.56], [0.52, -0.56], [-0.52, 0], [0.52, 0], [-0.52, 0.56], [0.52, 0.56]]
};

function drawIsometricDie(ctx, cx, cy, size, topFace, rot = 0, scaleX = 1, scaleY = 1) {
  const face = Math.max(1, Math.min(6, Math.round(topFace || 1)));
  const [leftFace, rightFace] = ISO_ADJ_FACES[face];
  const r = size;
  const rx = r * 0.92;
  const ry = r * 0.48;
  const h = r * 0.98;

  // 立方體等距七頂點（中心在頂面與中層之間）
  const pTop = { x: 0, y: -h * 0.5 - ry };
  const pLeft = { x: -rx, y: -h * 0.5 };
  const pFront = { x: 0, y: -h * 0.5 + ry };
  const pRight = { x: rx, y: -h * 0.5 };
  const bLeft = { x: -rx, y: h * 0.5 };
  const bFront = { x: 0, y: h * 0.5 + ry };
  const bRight = { x: rx, y: h * 0.5 };

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(scaleX, scaleY);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const outlineW = Math.max(1.6, r * 0.115);

  // 頂面（亮象牙白）
  ctx.beginPath();
  ctx.moveTo(pTop.x, pTop.y);
  ctx.lineTo(pRight.x, pRight.y);
  ctx.lineTo(pFront.x, pFront.y);
  ctx.lineTo(pLeft.x, pLeft.y);
  ctx.closePath();
  ctx.fillStyle = '#FFFDF5';
  ctx.fill();
  ctx.strokeStyle = '#3D210C';
  ctx.lineWidth = outlineW;
  ctx.stroke();

  // 左側面（暖米陰影）
  ctx.beginPath();
  ctx.moveTo(pLeft.x, pLeft.y);
  ctx.lineTo(pFront.x, pFront.y);
  ctx.lineTo(bFront.x, bFront.y);
  ctx.lineTo(bLeft.x, bLeft.y);
  ctx.closePath();
  ctx.fillStyle = '#EAE0C6';
  ctx.fill();
  ctx.stroke();

  // 右側面（較深暖灰陰影）
  ctx.beginPath();
  ctx.moveTo(pFront.x, pFront.y);
  ctx.lineTo(pRight.x, pRight.y);
  ctx.lineTo(bRight.x, bRight.y);
  ctx.lineTo(bFront.x, bFront.y);
  ctx.closePath();
  ctx.fillStyle = '#CFC09E';
  ctx.fill();
  ctx.stroke();

  // 高光斜角邊
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = Math.max(1, r * 0.06);
  ctx.beginPath();
  ctx.moveTo(pLeft.x + rx * 0.14, pLeft.y);
  ctx.lineTo(pTop.x, pTop.y + ry * 0.16);
  ctx.lineTo(pRight.x - rx * 0.14, pRight.y);
  ctx.stroke();

  // 繪製三面等距點數（1 和 4 採傳統台灣骰子大紅點！）
  drawIsoFacePips(ctx, pTop, pRight, pFront, pLeft, face, r * 0.185, true);
  drawIsoFacePips(ctx, pLeft, pFront, bFront, bLeft, leftFace, r * 0.13, false);
  drawIsoFacePips(ctx, pFront, pRight, bRight, bFront, rightFace, r * 0.13, false);

  ctx.restore();
}

function drawIsoFacePips(ctx, p0, p1, p2, p3, face, pipR, isTop) {
  const layout = PIP_LAYOUTS[face] || PIP_LAYOUTS[1];
  const isRed = face === 1 || face === 4;
  const radius = face === 1 ? pipR * (isTop ? 1.48 : 1.2) : pipR;

  // 雙線性映射：(-1..1, -1..1) -> 面內座標
  const mapPt = (u, v) => {
    const s = 0.5 + u * 0.5;
    const t = 0.5 + v * 0.5;
    const x =
      (1 - s) * (1 - t) * p0.x +
      s * (1 - t) * p1.x +
      s * t * p2.x +
      (1 - s) * t * p3.x;
    const y =
      (1 - s) * (1 - t) * p0.y +
      s * (1 - t) * p1.y +
      s * t * p2.y +
      (1 - s) * t * p3.y;
    return { x, y };
  };

  for (const [u, v] of layout) {
    const pt = mapPt(u, v);
    ctx.save();
    ctx.translate(pt.x, pt.y);
    if (isTop) {
      ctx.scale(1, 0.58);
    } else {
      ctx.scale(0.86, 0.96);
    }
    ctx.fillStyle = isRed ? '#D92B2B' : '#2B180A';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    // 細小亮點增添立體塑膠光澤
    ctx.fillStyle = isRed ? 'rgba(255,215,215,0.55)' : 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(-radius * 0.28, -radius * 0.28, radius * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawStar(ctx, cx, cy, spikes, outerR, innerR) {
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  ctx.closePath();
  ctx.fill();
}

function drawHeart(ctx, cx, cy, size) {
  const s = size * 0.52;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 1.15);
  ctx.bezierCurveTo(cx - s * 1.85, cy + s * 0.05, cx - s * 1.55, cy - s * 1.35, cx, cy - s * 0.38);
  ctx.bezierCurveTo(cx + s * 1.55, cy - s * 1.35, cx + s * 1.85, cy + s * 0.05, cx, cy + s * 1.15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

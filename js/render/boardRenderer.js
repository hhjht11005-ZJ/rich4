/**
 * 台灣地圖大富翁 — 3 分層高解析 HTML5 Canvas 渲染器（Phase 1 v2）
 *
 * 分層設計：
 * - Layer 1：底圖層（離屏 Alpha 四邊羽化無縫海面 + 柔和波光）
 * - Layer 2：路徑與資訊層（環島光帶、內陸草坪房屋基座、2.5D 圓盤底座、外側標籤分層避免遮擋）
 *   - 全觀模式：優先呈現編號、簡稱、所有權與當前格（隱藏長價格字串防擁擠）
 *   - 跟隨模式：完整呈現景點名、價格／租金與 ON SALE 紅牌
 *   - 當前格永遠最後繪製，受金色邊框保護
 * - Layer 3：立體建築（支援 Lv0 觀光工廠外觀）、Civic 11 / 黑 150 載具（同格左右偏移）、
 *   跳動黃箭頭、定位脈衝光環、浮動金額與工廠蒸氣粒子（支援「減少動畫」設定）。
 */
import { WORLD_WIDTH, WORLD_HEIGHT } from '../data/boardData.js';
import { GRAND_BUILDINGS_CONFIG } from '../data/playersConfig.js';
import { audioFx } from '../engine/audioFx.js';

export class BoardRenderer {
  constructor(canvas, gameState, assets, onTileClick) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = gameState;
    this.assets = assets;
    this.onTileClick = onTileClick;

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
      minX: 325,
      maxX: 1385,
      minY: 75,
      maxY: 830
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

  hitTestTile(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    let best = null;
    let bestDist = 36;
    for (const gb of Object.values(this.game.state.grandBuildings || {})) {
      const cx = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gb.tileIds.length;
      const cy = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gb.tileIds.length;
      const dg = Math.hypot(w.x - cx, w.y - (cy - 22));
      if (dg < 36 && dg < bestDist) {
        bestDist = dg;
        best = this.game.state.tiles[gb.tileIds[0]];
      }
    }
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
        for (const t of this.game.state.tiles) {
          if (t.isFactory && !t.grandId) {
            this.particles.push({
              kind: 'steam',
              x: t.hx + 10 + (Math.random() - 0.5) * 6,
              y: t.hy - (t.level >= 1 ? 30 : 38),
              vx: (Math.random() - 0.5) * 8,
              vy: -16 - Math.random() * 7,
              life: 0,
              maxLife: 1.0,
              size: 3.4 + Math.random() * 2.5
            });
          }
        }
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
    pv.facing = toT.x >= fromT.x ? 1 : -1;

    if (this.reducedMotion || durationMs <= 20) {
      pv.x = toT.x;
      pv.y = toT.y;
      pv.hopZ = 0;
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        pv.x = fromT.x + (toT.x - fromT.x) * ease;
        pv.y = fromT.y + (toT.y - fromT.y) * ease;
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
    this.drawLayer3BuildingsAndTokens(ctx);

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
    const isFollow = this.cameraMode === 'follow';
    const tinyFull = !isFollow && this.camZoom < 0.52;
    const activeTileId = this.game.state.tiles[this.game.activePlayer.pos].id;

    // 2a. 環島連結虛線光帶
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    tiles.forEach((t, i) => (i === 0 ? ctx.moveTo(t.x, t.y) : ctx.lineTo(t.x, t.y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(84, 52, 20, 0.55)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 240, 178, 0.85)';
    ctx.lineWidth = 3.5;
    ctx.setLineDash([8, 8]);
    ctx.lineDashOffset = this.reducedMotion ? 0 : -this.elapsed * 14;
    ctx.stroke();
    ctx.restore();

    // 2b-0. 連續地段提示線與大型特殊建築合併廣場
    for (const gb of Object.values(this.game.state.grandBuildings || {})) {
      if (!gb.tileIds || gb.tileIds.length < 2) continue;
      const pts = gb.tileIds.map((id) => tiles[id]).filter(Boolean);
      if (pts.length < 2) continue;
      const ownerColor = gb.owner === 0 ? '#1D6FE2' : '#D63638';
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const trace = () => {
        ctx.beginPath();
        pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.hx, pt.hy) : ctx.lineTo(pt.hx, pt.hy)));
      };
      // 柔和陰影
      ctx.save();
      ctx.translate(2, 5);
      trace();
      ctx.strokeStyle = 'rgba(20, 32, 16, 0.34)';
      ctx.lineWidth = 34;
      ctx.stroke();
      ctx.restore();
      // 外框木褐線
      trace();
      ctx.strokeStyle = '#533015';
      ctx.lineWidth = 34;
      ctx.stroke();
      // 玩家勢力邊緣
      trace();
      ctx.strokeStyle = ownerColor;
      ctx.lineWidth = 29;
      ctx.stroke();
      // 暖金奶油廣場鋪面
      trace();
      ctx.strokeStyle = '#FFF3C4';
      ctx.lineWidth = 22;
      ctx.stroke();
      ctx.restore();
    }

    // 相鄰未合併同主地段提示虛線（提醒玩家可蓋大型特殊建築）
    for (let id = 1; id < tiles.length - 1; id++) {
      const a = tiles[id];
      const b = tiles[id + 1];
      if (a.type === 'land' && b.type === 'land' && a.owner !== null && a.owner === b.owner && !a.grandId && !b.grandId) {
        ctx.save();
        ctx.strokeStyle = a.owner === 0 ? 'rgba(29,111,226,0.72)' : 'rgba(214,54,56,0.72)';
        ctx.lineWidth = 4;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(a.hx, a.hy);
        ctx.lineTo(b.hx, b.hy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2b. 內陸草坪房屋基座（不再漂浮於外海！）
    for (const t of tiles) {
      if (t.type !== 'land') continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 250, 224, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.hx, t.hy);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(24, 42, 18, 0.28)';
      ctx.beginPath();
      ctx.ellipse(t.hx + 2, t.hy + 4, 15, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();

      const ownerColor = t.owner === 0 ? '#1D6FE2' : t.owner === 1 ? '#D63638' : '#7C9E4F';
      ctx.fillStyle = t.owner !== null ? ownerColor : '#E5CC8E';
      ctx.strokeStyle = '#533015';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy + 1.5, 14.5, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner !== null ? (t.owner === 0 ? '#4A92F5' : '#EE5D5F') : '#A9D972';
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy - 1, 11.5, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2c. 2.5D 圓盤格子（當前格排到最後繪製，受金框保護）
    const sortedTiles = [...tiles].sort((a, b) => {
      if (a.id === activeTileId) return 1;
      if (b.id === activeTileId) return -1;
      return a.y - b.y;
    });

    for (const t of sortedTiles) {
      const isFocused = this.focusTileId === t.id && this.elapsed < this.focusUntil;
      const isActiveStanding = t.id === activeTileId;
      const isHovered = this.hoveredTileId === t.id;
      const rx = t.type === 'start' ? 23 : isActiveStanding ? 21 : 19;
      const ry = t.type === 'start' ? 14 : isActiveStanding ? 12.5 : 11;

      ctx.save();
      if (isFocused) {
        const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 7);
        ctx.strokeStyle = `rgba(255, 212, 59, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.ellipse(t.x, t.y, rx + 8 + pulse * 4, ry + 5 + pulse * 3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 硬陰影偏移
      ctx.fillStyle = 'rgba(26, 36, 46, 0.42)';
      ctx.beginPath();
      ctx.ellipse(t.x + 2.5, t.y + 4.5, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 圓盤側壁
      const sideFill =
        t.type === 'start' ? '#B98204' :
        t.type === 'chance' ? '#25704A' :
        t.type === 'news' ? '#1E5490' :
        t.owner === 0 ? '#114A9B' :
        t.owner === 1 ? '#991E20' : '#B9A372';

      ctx.fillStyle = sideFill;
      ctx.beginPath();
      ctx.ellipse(t.x, t.y + 3.5, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 圓盤頂面
      const topFill =
        t.type === 'start' ? '#FFD43B' :
        t.type === 'chance' ? '#3CA86C' :
        t.type === 'news' ? '#3182CE' :
        t.owner === 0 ? '#DCEBFF' :
        t.owner === 1 ? '#FFE0E1' : '#FDF4DC';

      ctx.fillStyle = topFill;
      ctx.strokeStyle = isActiveStanding ? '#F2B705' : isHovered ? '#FFFFFF' : '#4E2B10';
      ctx.lineWidth = isActiveStanding ? 3.8 : isHovered ? 3 : 2.2;
      ctx.beginPath();
      ctx.ellipse(t.x, t.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (t.type === 'land' && t.owner !== null) {
        ctx.strokeStyle = t.owner === 0 ? '#1D6FE2' : '#D63638';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(t.x, t.y, rx - 4, ry - 2.6, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (t.type === 'start') {
        ctx.font = 'bold 11px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#4E2B10';
        ctx.fillText('起點', t.x, t.y + 0.5);
      } else if (t.type === 'chance') {
        ctx.font = 'bold 11.5px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('機會', t.x, t.y + 0.5);
      } else if (t.type === 'news') {
        ctx.font = 'bold 11.5px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('新聞', t.x, t.y + 0.5);
      } else {
        ctx.font = 'bold 10px monospace';
        ctx.fillStyle = '#4E2B10';
        ctx.fillText(String(t.id), t.x, t.y + 0.5);
      }
      ctx.restore();
    }

    // 2d. 標籤與 ON SALE（置於道路「外側」，與內陸建築基座徹底分離零互撞！）
    for (const t of sortedTiles) {
      if (t.type !== 'land') continue;
      const isActiveStanding = t.id === activeTileId;
      const isHovered = this.hoveredTileId === t.id;

      // 由內陸基座指向道路的外側法向量
      const dx = t.x - t.hx;
      const dy = t.y - t.hy;
      const dl = Math.hypot(dx, dy) || 1;
      const nx = dx / dl;
      const ny = dy / dl;

      // 手機超小全觀只保留當前格標籤＋待售紅點（可用「景點表」快速總覽定位）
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

      // 雙層級文字密度（P2 #9）：
      // 全觀：編號/簡稱/所有權（當前格或 hover 額外顯示價格）
      // 跟隨：完整景點名 + 價格 / Lv 與過路費
      let txt;
      const gb = t.grandId ? this.game.state.grandBuildings?.[t.grandId] : null;
      if (isFollow || isActiveStanding || isHovered) {
        const nm = t.shortName;
        const pVal = t.owner === null
          ? `$${t.price.toLocaleString()}`
          : gb
            ? `${GRAND_BUILDINGS_CONFIG[gb.type].shortName}L${gb.level} $${this.game.getTollAmount(t)}`
            : `${t.isFactory ? '廠' : ''}L${t.level} $${this.game.getTollAmount(t)}`;
        txt = `${nm} ${pVal}`;
      } else {
        txt = t.shortName;
      }

      // 外側標籤座標（北部 1..4 交錯錯開，避免全觀與手機跟隨模式相鄰貼紙碰撞）
      let dist = isFollow ? 32 : 28;
      if (t.id >= 1 && t.id <= 4 && t.id % 2 === 0) dist = isFollow ? 52 : 46;
      if (!isFollow && t.id === 20) dist = 26;
      const lx = t.x + nx * dist;
      const ly = t.y + ny * (dist * 0.88);

      ctx.save();
      ctx.font = isFollow
        ? 'bold 10.5px "Noto Sans TC", sans-serif'
        : isActiveStanding
          ? 'bold 10px "Noto Sans TC", sans-serif'
          : 'bold 9.2px "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(txt).width + 9;
      const th = isFollow ? 16.5 : 15;

      // 標籤連向圓盤的細導引線
      if (dist > 34) {
        ctx.strokeStyle = 'rgba(255,250,224,0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(t.x + nx * 16, t.y + ny * 10);
        ctx.lineTo(lx - nx * 6, ly - ny * 6);
        ctx.stroke();
      }

      ctx.fillStyle =
        t.owner === 0 ? 'rgba(29,111,226,0.95)' :
        t.owner === 1 ? 'rgba(214,54,56,0.95)' :
        isActiveStanding ? '#FFF4C2' : 'rgba(251,243,220,0.96)';
      ctx.strokeStyle = isActiveStanding ? '#F2B705' : t.owner !== null ? '#FFFFFF' : '#533015';
      ctx.lineWidth = isActiveStanding ? 2.2 : 1.3;
      roundRect(ctx, lx - tw / 2, ly - th / 2, tw, th, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner !== null ? '#FFFFFF' : '#3B220E';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, lx, ly + 0.5);

      // 紅色 ON SALE 徽章（放在未售標籤正上方邊緣，不浮在海上、不蓋鄰格）
      if (t.owner === null) {
        const sy = ly - th / 2 - 5.5;
        ctx.fillStyle = '#D92B2B';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.1;
        roundRect(ctx, lx - 17, sy - 5, 34, 10, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 6.2px system-ui, sans-serif';
        ctx.fillText('ON SALE', lx, sy + 0.4);
      }
      ctx.restore();
    }
  }

  drawLayer3BuildingsAndTokens(ctx) {
    const tiles = this.game.state.tiles;
    const renderItems = [];
    const drawnGrandIds = new Set();

    // 重要修正（P0 #1）：Lv0 只要蓋了觀光工廠也要畫出來！連續地段大型建築置中合併繪製。
    for (const t of tiles) {
      if (t.type !== 'land' || t.owner === null) continue;
      if (t.grandId && this.game.state.grandBuildings?.[t.grandId]) {
        if (drawnGrandIds.has(t.grandId)) continue;
        drawnGrandIds.add(t.grandId);
        const gb = this.game.state.grandBuildings[t.grandId];
        const cx = gb.tileIds.reduce((s, id) => s + tiles[id].hx, 0) / gb.tileIds.length;
        const cy = gb.tileIds.reduce((s, id) => s + tiles[id].hy, 0) / gb.tileIds.length;
        renderItems.push({ kind: 'grandBuilding', sortY: cy + 2, gb, cx, cy });
        continue;
      }
      if (t.level < 1 && !t.isFactory) continue;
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
      if (item.kind === 'grandBuilding') this.drawGrandBuilding(ctx, item);
      else if (item.kind === 'building') this.drawBuilding(ctx, item.tile);
      else this.drawPlayerToken(ctx, item);
    }

    // 黃色箭頭指示當前行動玩家
    const activeIdx = this.game.state.currentPlayer;
    const apv = this.playerVisual[activeIdx];
    const axOffset = sameTile ? (activeIdx === 0 ? -20 : 20) : 0;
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

    // 粒子與浮動文字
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
      } else if (p.kind === 'steam') {
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size + p.life * 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 地圖上立體 3D 跳動骰子
    this.drawBoardDice(ctx);
  }

  drawGrandBuilding(ctx, item) {
    const { gb, cx, cy } = item;
    const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
    const img = this.assets.specialBuildings?.[gb.type];
    if (!cfg || !img || !img.complete) return;

    let pop = 1;
    if (this.buildPopTimers[gb.id] !== undefined) {
      const t = this.buildPopTimers[gb.id];
      pop = t < 0.5 ? 0.28 + t * 1.85 : 1.2 - (t - 0.5) * 0.4;
    }

    const baseH = gb.tileIds.length >= 3 ? 74 : 62;
    const targetH = baseH + (gb.level - 1) * 7;
    const scale = targetH / img.naturalHeight;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    const ownerColor = gb.owner === 0 ? '#1D6FE2' : '#D63638';

    ctx.save();
    ctx.translate(cx, cy + 4);
    ctx.scale(pop, pop);

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 2, dw * 0.44, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.drawImage(img, -dw / 2, -dh + 6, dw, dh);

    if (gb.level >= 3 && !this.reducedMotion) {
      const g = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2 + gb.tileIds[0]);
      ctx.fillStyle = `rgba(255, 240, 140, ${0.45 + g * 0.55})`;
      drawStar(ctx, 0, -dh + 2, 4, 6 + g * 3, 2.2);
    }

    // 精緻木褐＋勢力色名牌（避免 Linux 無頭字型缺 emoji）
    const label = `${cfg.shortName} L${gb.level}`;
    ctx.font = '900 9.5px "Noto Sans TC", sans-serif';
    const tw = ctx.measureText(label).width + 12;
    const th = 14.5;
    const by = -dh - 2;
    ctx.fillStyle = gb.level >= 3 ? '#FFF2A6' : '#FFF8E4';
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 2;
    roundRect(ctx, -tw / 2, by - th / 2, tw, th, 4.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#3B200B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, by + 0.4);

    ctx.restore();
  }

  drawBuilding(ctx, tile) {
    let pop = 1;
    if (this.buildPopTimers[tile.id] !== undefined) {
      const t = this.buildPopTimers[tile.id];
      pop = t < 0.5 ? 0.25 + t * 1.9 : 1.2 - (t - 0.5) * 0.4;
    }

    ctx.save();
    ctx.translate(tile.hx, tile.hy + 1);
    ctx.scale(pop, pop);

    if (tile.level === 0 && tile.isFactory) {
      const facImg = this.assets.specialBuildings?.factory;
      if (facImg && facImg.complete && facImg.naturalHeight > 0) {
        const targetH = 44;
        const scale = targetH / facImg.naturalHeight;
        const dw = facImg.naturalWidth * scale;
        const dh = facImg.naturalHeight * scale;

        ctx.fillStyle = 'rgba(0,0,0,0.26)';
        ctx.beginPath();
        ctx.ellipse(2.5, 1, dw * 0.42, 6, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.drawImage(facImg, -dw / 2, -dh + 4, dw, dh);

        ctx.fillStyle = '#F5821F';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.3;
        roundRect(ctx, -16, -dh - 8, 32, 12, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 7.8px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('觀光廠', 0, -dh - 2);
      }
      ctx.restore();
      return;
    }

    const img = this.assets.buildings[tile.level - 1];
    if (!img || !img.complete) {
      ctx.restore();
      return;
    }

    const targetH = 34 + tile.level * 4.5;
    const scale = targetH / img.naturalHeight;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;

    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.beginPath();
    ctx.ellipse(2.5, 1, dw * 0.4, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.drawImage(img, -dw / 2, -dh + 4, dw, dh);

    if (tile.level === 5 && !this.reducedMotion) {
      const g = 0.5 + 0.5 * Math.sin(this.elapsed * 5 + tile.id);
      ctx.fillStyle = `rgba(255, 240, 140, ${0.4 + g * 0.6})`;
      drawStar(ctx, 0, -dh + 4, 4, 5.5 + g * 2.8, 2);
    }

    if (tile.isFactory) {
      const facImg = this.assets.specialBuildings?.factory;
      if (facImg && facImg.complete && facImg.naturalHeight > 0) {
        const fh = 26;
        const fw = (facImg.naturalWidth / facImg.naturalHeight) * fh;
        ctx.drawImage(facImg, dw * 0.2, -fh + 5, fw, fh);
      }
      ctx.fillStyle = '#F5821F';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.3;
      roundRect(ctx, dw / 2 - 6, -dh + 1, 18, 11.5, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 7.6px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('廠', dw / 2 + 3, -dh + 6.8);
    }
    ctx.restore();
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

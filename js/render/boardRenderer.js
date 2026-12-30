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

    // 建築彈跳動畫與粒子
    this.buildPopTimers = {};
    this.particles = [];
    this.steamTimer = 0;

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
    for (const t of this.game.state.tiles) {
      const d = Math.hypot(w.x - t.x, w.y - t.y);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
      if (t.type === 'land' && (t.owner !== null || t.level > 0 || t.isFactory)) {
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
          if (t.isFactory) {
            this.particles.push({
              kind: 'steam',
              x: t.hx + 10 + (Math.random() - 0.5) * 6,
              y: t.hy - (t.level >= 1 ? 34 : 28),
              vx: (Math.random() - 0.5) * 8,
              vy: -18 - Math.random() * 8,
              life: 0,
              maxLife: 1.1,
              size: 4 + Math.random() * 3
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
      if (isFollow || isActiveStanding || isHovered) {
        const nm = t.shortName;
        const pVal = t.owner === null
          ? `$${t.price.toLocaleString()}`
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

    // 重要修正（P0 #1）：Lv0 只要蓋了觀光工廠也要畫出來！
    for (const t of tiles) {
      if (t.type !== 'land' || t.owner === null) continue;
      if (t.level < 1 && !t.isFactory) continue;
      renderItems.push({ kind: 'building', sortY: t.hy, tile: t });
    }

    const p0Pos = this.game.state.players[0].pos;
    const p1Pos = this.game.state.players[1].pos;
    const sameTile = p0Pos === p1Pos;

    for (let i = 0; i < 2; i++) {
      const pv = this.playerVisual[i];
      const offsetX = sameTile ? (i === 0 ? -17 : 17) : 0;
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
      else this.drawPlayerToken(ctx, item);
    }

    // 黃色箭頭指示當前行動玩家
    const activeIdx = this.game.state.currentPlayer;
    const apv = this.playerVisual[activeIdx];
    const axOffset = sameTile ? (activeIdx === 0 ? -17 : 17) : 0;
    const bounce = this.reducedMotion ? 0 : Math.abs(Math.sin(this.elapsed * 5.2)) * 8;
    const ax = apv.x + axOffset;
    const ay = apv.y - 54 - apv.hopZ - bounce;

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
      // 專為 Lv0 觀光工廠繪製 2.5D 可愛廠房＋煙囪，確保購地直接蓋廠清晰可見！
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(2, 1, 16, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      // 主體廠房
      ctx.fillStyle = '#F6AD55';
      ctx.strokeStyle = '#4E2B10';
      ctx.lineWidth = 1.8;
      roundRect(ctx, -14, -18, 28, 18, 3);
      ctx.fill();
      ctx.stroke();

      // 鋸齒屋頂
      ctx.fillStyle = '#C05621';
      ctx.beginPath();
      ctx.moveTo(-15, -18);
      ctx.lineTo(-7, -26);
      ctx.lineTo(-7, -18);
      ctx.lineTo(1, -26);
      ctx.lineTo(1, -18);
      ctx.lineTo(14, -18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 煙囪
      ctx.fillStyle = '#A0AEC0';
      ctx.fillRect(6, -33, 6, 15);
      ctx.strokeRect(6, -33, 6, 15);

      // 門面小窗
      ctx.fillStyle = '#FFFBEB';
      ctx.fillRect(-10, -12, 6, 5);
      ctx.fillRect(-1, -12, 6, 5);

      // 橘色工廠牌
      ctx.fillStyle = '#F5821F';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.3;
      roundRect(ctx, -14, -44, 28, 12, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 7.8px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('觀光廠', 0, -38);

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
      ctx.fillStyle = '#F5821F';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.3;
      roundRect(ctx, dw / 2 - 12, -dh + 1, 20, 12, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 8px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('廠', dw / 2 - 2, -dh + 7);
    }
    ctx.restore();
  }

  drawPlayerToken(ctx, item) {
    const p = this.game.state.players[item.idx];
    const img = this.assets.vehicles[p.vehicle];
    if (!img || !img.complete) return;

    const w = 46;
    const h = (img.naturalHeight / img.naturalWidth) * w;

    ctx.save();
    const shScale = Math.max(0.55, 1 - item.hopZ / 60);
    ctx.fillStyle = `rgba(18, 28, 36, ${0.42 * shScale})`;
    ctx.beginPath();
    ctx.ellipse(item.drawX + 2, item.drawY + 2, 17 * shScale, 7 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(item.drawX, item.drawY + 1, 17.5, 7.8, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.translate(item.drawX, item.drawY - item.hopZ);
    if (item.facing < 0) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -h + 5, w, h);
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

/**
 * 台灣地圖大富翁 — 3 分層高解析 HTML5 Canvas 渲染器
 * Layer 1：底圖層（台灣微縮地圖 + 海洋浪花微閃）
 * Layer 2：路徑層（環島道路光帶、2.5D 圓盤底座含硬陰影、ON SALE 牌、地名與價格牌）
 * Layer 3：棋子與特效層（5 階段建築含島礁基座、工廠蒸氣、Civic/黑150 載具同格左右偏移、跳動黃箭頭、浮動金額粒子）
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

    // 手機窄寬度預設「跟隨棋子鏡頭」，桌面預設「全圖」
    this.cameraMode = window.innerWidth < 720 ? 'follow' : 'full';
    this.camX = WORLD_WIDTH / 2;
    this.camY = WORLD_HEIGHT / 2;
    this.camZoom = 1;
    this.targetX = this.camX;
    this.targetY = this.camY;
    this.targetZoom = 1;

    // 安全內距（由 uiController 更新，確保全圖模式 36 格不被 HUD 遮擋）
    this.safeTop = 92;
    this.safeBottom = 104;
    this.safeSide = 14;

    // 載具視覺位置（支援弧線跳格動畫）
    this.playerVisual = [
      { x: 0, y: 0, hopZ: 0, facing: 1 },
      { x: 0, y: 0, hopZ: 0, facing: 1 }
    ];
    this.syncPlayerVisualsImmediate();

    // 建築彈跳動畫與粒子特效
    this.buildPopTimers = {}; // tileId -> 0..1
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

  syncPlayerVisualsImmediate() {
    for (let i = 0; i < 2; i++) {
      const p = this.game.state.players[i];
      const t = this.game.state.tiles[p.pos];
      this.playerVisual[i].x = t.x;
      this.playerVisual[i].y = t.y;
      this.playerVisual[i].hopZ = 0;
    }
  }

  triggerBuildPop(tileId) {
    this.buildPopTimers[tileId] = 0.001;
  }

  spawnFloatingText(worldX, worldY, text, color = '#FFD43B') {
    this.particles.push({
      kind: 'text',
      x: worldX,
      y: worldY - 26,
      vy: -42,
      life: 0,
      maxLife: 1.45,
      text,
      color
    });
  }

  spawnSparkles(worldX, worldY, color = '#FFD43B', count = 12) {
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
    if (this.cameraMode === 'full') this.updateCameraTarget();
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.userPanOffset = { x: 0, y: 0 };
    this.manualZoom = null;
    this.updateCameraTarget();
  }

  toggleCameraMode() {
    this.setCameraMode(this.cameraMode === 'full' ? 'follow' : 'full');
    return this.cameraMode;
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
    // 涵蓋所有 36 格與外推房屋座標的邊界
    let minX = 290, maxX = 1410, minY = 20, maxY = 835;
    for (const t of this.game.state.tiles) {
      minX = Math.min(minX, t.x - 45, t.hx - 48);
      maxX = Math.max(maxX, t.x + 45, t.hx + 48);
      minY = Math.min(minY, t.y - 38, t.hy - 58);
      maxY = Math.max(maxY, t.y + 38, t.hy + 28);
    }
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      w: maxX - minX,
      h: maxY - minY
    };
  }

  updateCameraTarget() {
    const availW = Math.max(200, this.viewW - this.safeSide * 2);
    const availH = Math.max(160, this.viewH - this.safeTop - this.safeBottom);
    const offsetCenterY = (this.safeTop - this.safeBottom) / 2;

    if (this.cameraMode === 'full') {
      const b = this.getFullBounds();
      const zoomW = availW / b.w;
      const zoomH = availH / b.h;
      const fitZoom = Math.min(zoomW, zoomH);
      this.targetZoom = this.manualZoom ? Math.max(fitZoom * 0.85, Math.min(2.6, this.manualZoom)) : fitZoom;
      this.targetX = b.cx + this.userPanOffset.x;
      this.targetY = b.cy - offsetCenterY / this.targetZoom + this.userPanOffset.y;
    } else {
      const ap = this.game.state.currentPlayer;
      const pv = this.playerVisual[ap];
      const baseZoom = this.viewW < 640 ? 1.15 : 1.38;
      this.targetZoom = this.manualZoom ? Math.max(0.45, Math.min(2.6, this.manualZoom)) : baseZoom;
      this.targetX = pv.x + this.userPanOffset.x;
      this.targetY = pv.y - offsetCenterY / this.targetZoom + this.userPanOffset.y;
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
    let bestDist = 34;
    for (const t of this.game.state.tiles) {
      const d = Math.hypot(w.x - t.x, w.y - t.y);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
      if (t.type === 'land' && (t.owner !== null || t.level > 0)) {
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
        if (Math.hypot(dx, dy) > 2) this.dragMoved = true;
        this.userPanOffset.x -= dx / this.camZoom;
        this.userPanOffset.y -= dy / this.camZoom;
        // 限制拖曳範圍避免跑出畫面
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
    const k = 1 - Math.exp(-7.5 * dt);
    this.camX += (this.targetX - this.camX) * k;
    this.camY += (this.targetY - this.camY) * k;
    this.camZoom += (this.targetZoom - this.camZoom) * k;

    // 建築彈跳動畫
    for (const id of Object.keys(this.buildPopTimers)) {
      this.buildPopTimers[id] += dt * 3.4;
      if (this.buildPopTimers[id] >= 1) delete this.buildPopTimers[id];
    }

    // 工廠蒸氣小粒子
    this.steamTimer += dt;
    if (this.steamTimer > 0.65) {
      this.steamTimer = 0;
      for (const t of this.game.state.tiles) {
        if (t.isFactory) {
          this.particles.push({
            kind: 'steam',
            x: t.hx + 10 + (Math.random() - 0.5) * 6,
            y: t.hy - 32,
            vx: (Math.random() - 0.5) * 8,
            vy: -18 - Math.random() * 8,
            life: 0,
            maxLife: 1.1,
            size: 4 + Math.random() * 3
          });
        }
      }
    }

    // 更新粒子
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

  /**
   * 弧線跳躍移動一格動畫
   */
  animateHop(playerIdx, fromId, toId, durationMs = 240) {
    const fromT = this.game.state.tiles[fromId];
    const toT = this.game.state.tiles[toId];
    const pv = this.playerVisual[playerIdx];
    pv.facing = toT.x >= fromT.x ? 1 : -1;

    return new Promise((resolve) => {
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        // 平滑緩動
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        pv.x = fromT.x + (toT.x - fromT.x) * ease;
        pv.y = fromT.y + (toT.y - fromT.y) * ease;
        pv.hopZ = Math.sin(t * Math.PI) * 24;
        if (t < 1) {
          requestAnimationFrame(step);
        } else {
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
    // 自癒檢查：避免 iframe 初始載入或面板拖曳後停留在低解析度緩衝區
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

    // 海洋底色填滿邊角（與地圖四邊實際色值無縫融合）
    const hGrad = ctx.createLinearGradient(0, 0, this.viewW, 0);
    hGrad.addColorStop(0, '#2F90BF');
    hGrad.addColorStop(0.5, '#35A5CA');
    hGrad.addColorStop(1, '#2F91C1');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // 套用鏡頭轉換
    ctx.translate(this.viewW / 2, this.viewH / 2);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    // Layer 1：底圖層 + Alpha 羽化邊緣 + 柔和波光
    this.drawLayer1Map(ctx);

    // Layer 2：路徑連線 + 2.5D 圓盤底座 + ON SALE + 價格牌
    this.drawLayer2PathAndTiles(ctx);

    // Layer 3：建築、載具棋子、跳動黃箭頭、粒子
    this.drawLayer3BuildingsAndTokens(ctx);

    ctx.restore();
  }

  clearEffects() {
    this.particles = [];
    this.buildPopTimers = {};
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

    // 以 destination-in Alpha 遮罩羽化四邊（收窄頂部羽化避免台北 101 尖頂與北部建築發霧）
    octx.globalCompositeOperation = 'destination-in';
    const mx = 90;
    const myTop = 20;
    const myBot = 42;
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
    if (feathered) {
      ctx.drawImage(feathered, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    }

    // 微妙海面波光（animation_director 活潑感，不搶視覺）
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    const sparkles = [
      [180, 220], [260, 620], [1420, 340], [1390, 640], [1160, 740], [220, 440], [1470, 150], [880, 790]
    ];
    for (let i = 0; i < sparkles.length; i++) {
      const [sx, sy] = sparkles[i];
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.2 + i * 1.3);
      ctx.globalAlpha = 0.14 + pulse * 0.25;
      ctx.beginPath();
      ctx.ellipse(sx + Math.sin(this.elapsed + i) * 5, sy, 14 + pulse * 6, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawLayer2PathAndTiles(ctx) {
    const tiles = this.game.state.tiles;
    const compact = this.camZoom < 0.78;
    const ultraCompact = this.camZoom < 0.5;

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
    ctx.lineDashOffset = -this.elapsed * 14;
    ctx.stroke();
    ctx.restore();

    // 2b. 每個房屋基座與道路連接線
    for (const t of tiles) {
      if (t.type !== 'land') continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 250, 224, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.hx, t.hy);
      ctx.stroke();
      ctx.restore();

      // 可愛小沙洲 / 地皮底座（讓位於海面的建築穩穩站在小島基座上）
      ctx.save();
      ctx.fillStyle = 'rgba(18, 48, 72, 0.30)';
      ctx.beginPath();
      ctx.ellipse(t.hx + 3, t.hy + 6, 21, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      const ownerColor = t.owner === 0 ? '#1D6FE2' : t.owner === 1 ? '#D63638' : '#7C9E4F';
      ctx.fillStyle = t.owner !== null ? ownerColor : '#E5CC8E';
      ctx.strokeStyle = '#533015';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy + 2, 20, 9.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner !== null ? (t.owner === 0 ? '#4A92F5' : '#EE5D5F') : '#A4D46E';
      ctx.beginPath();
      ctx.ellipse(t.hx, t.hy - 1, 16, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2c. 2.5D 圓盤格子（依 y 由上而下繪製呈現正確遮擋順序）
    const sortedTiles = [...tiles].sort((a, b) => a.y - b.y);
    for (const t of sortedTiles) {
      const rx = t.type === 'start' ? 23 : 19.5;
      const ry = t.type === 'start' ? 14 : 11.5;
      const isHovered = this.hoveredTileId === t.id;
      const activeTileId = this.game.state.tiles[this.game.activePlayer.pos].id;
      const isActiveStanding = t.id === activeTileId;

      ctx.save();
      // 硬陰影偏移 (+3, +5)
      ctx.fillStyle = 'rgba(26, 36, 46, 0.42)';
      ctx.beginPath();
      ctx.ellipse(t.x + 3, t.y + 5, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 圓盤側壁（2.5D 厚度感）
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
      ctx.lineWidth = isActiveStanding ? 3.5 : isHovered ? 3 : 2.3;
      ctx.beginPath();
      ctx.ellipse(t.x, t.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 內圈擁有者色環
      if (t.type === 'land' && t.owner !== null) {
        ctx.strokeStyle = t.owner === 0 ? '#1D6FE2' : '#D63638';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(t.x, t.y, rx - 4, ry - 2.6, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 格內圖示或編號
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (t.type === 'start') {
        ctx.font = 'bold 11px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#4E2B10';
        ctx.fillText('起點', t.x, t.y + 0.5);
      } else if (t.type === 'chance') {
        ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('機會', t.x, t.y + 0.5);
      } else if (t.type === 'news') {
        ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('新聞', t.x, t.y + 0.5);
      } else {
        ctx.font = 'bold 10px monospace';
        ctx.fillStyle = '#4E2B10';
        ctx.fillText(String(t.id), t.x, t.y + 0.5);
      }
      ctx.restore();
    }

    // 2d. 紅色 ON SALE 牌（置中於未售土地小島基座上，與鄰格零重疊）+ 內側標籤
    for (const t of sortedTiles) {
      if (t.type !== 'land') continue;

      if (t.owner === null) {
        const sx = t.hx;
        const sy = t.hy - 3;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        roundRect(ctx, sx - 18 + 1.2, sy - 5.5 + 1.2, 36, 11, 3);
        ctx.fill();
        ctx.fillStyle = '#D92B2B';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2;
        roundRect(ctx, sx - 18, sy - 5.5, 36, 11, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 6.8px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('ON SALE', sx, sy + 0.4);
        ctx.restore();
      }

      if (ultraCompact && t.owner === null) continue;

      // 將地名與價格牌往島嶼內側微偏移（與外側房屋、ON SALE 完全分開！北側弧段交錯錯開避免相連）
      const dx = t.x - t.hx;
      const dy = t.y - t.hy;
      const dl = Math.hypot(dx, dy) || 1;
      const northStagger = t.id >= 1 && t.id <= 4 && t.id % 2 === 0 ? 17 : 0;
      const inX = (dx / dl) * (24 + northStagger);
      const inY = (dy / dl) * (20 + northStagger);
      const lx = t.x + (t.id === 20 ? 0 : inX);
      const ly = t.y + (t.id === 20 ? 22 : inY);

      const nameStr = compact ? t.shortName.slice(0, 2) : t.shortName;
      const priceStr = t.owner === null
        ? `$${(t.price / 1000).toFixed(t.price % 1000 === 0 ? 0 : 1)}k`
        : `Lv${t.level} $${this.game.getTollAmount(t)}`;
      const showPrice = !compact || this.hoveredTileId === t.id;
      const txt = showPrice ? `${nameStr} ${priceStr}` : nameStr;

      ctx.save();
      ctx.font = compact ? 'bold 8.5px "Noto Sans TC", sans-serif' : 'bold 9.5px "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(txt).width + 8;
      const th = compact ? 12.5 : 14.5;

      ctx.fillStyle = t.owner === 0 ? 'rgba(29,111,226,0.93)' : t.owner === 1 ? 'rgba(214,54,56,0.93)' : 'rgba(251,243,220,0.94)';
      ctx.strokeStyle = t.owner !== null ? '#FFFFFF' : '#533015';
      ctx.lineWidth = 1.25;
      roundRect(ctx, lx - tw / 2, ly - th / 2, tw, th, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = t.owner !== null ? '#FFFFFF' : '#3B220E';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, lx, ly + 0.5);
      ctx.restore();
    }
  }

  drawLayer3BuildingsAndTokens(ctx) {
    const tiles = this.game.state.tiles;
    const renderItems = [];

    // 收集所有建築（依 hy 排序）
    for (const t of tiles) {
      if (t.type !== 'land' || t.owner === null || t.level < 1) continue;
      renderItems.push({ kind: 'building', sortY: t.hy, tile: t });
    }

    // 收集兩位玩家載具（同格左右偏移 -16px / +16px）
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
      if (item.kind === 'building') {
        this.drawBuilding(ctx, item.tile);
      } else {
        this.drawPlayerToken(ctx, item);
      }
    }

    // 跳動黃色箭頭指示當前行動玩家
    const activeIdx = this.game.state.currentPlayer;
    const apv = this.playerVisual[activeIdx];
    const axOffset = sameTile ? (activeIdx === 0 ? -17 : 17) : 0;
    const bounce = Math.abs(Math.sin(this.elapsed * 5.2)) * 9;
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

    // 浮動文字、閃光、蒸氣粒子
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
    const img = this.assets.buildings[tile.level - 1];
    if (!img || !img.complete) return;

    const targetH = 38 + tile.level * 5;
    const scale = targetH / img.naturalHeight;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;

    // 彈跳縮放動畫
    let pop = 1;
    if (this.buildPopTimers[tile.id] !== undefined) {
      const t = this.buildPopTimers[tile.id];
      pop = t < 0.5 ? 0.25 + t * 1.9 : 1.2 - (t - 0.5) * 0.4;
    }

    ctx.save();
    ctx.translate(tile.hx, tile.hy + 2);
    ctx.scale(pop, pop);

    // 地面陰影
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 1, dw * 0.42, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.drawImage(img, -dw / 2, -dh + 4, dw, dh);

    // Lv5 黃金摩天大樓閃亮星芒
    if (tile.level === 5) {
      const g = 0.5 + 0.5 * Math.sin(this.elapsed * 5 + tile.id);
      ctx.fillStyle = `rgba(255, 240, 140, ${0.4 + g * 0.6})`;
      drawStar(ctx, 0, -dh + 4, 4, 6 + g * 3, 2.2);
    }

    // 觀光工廠徽章
    if (tile.isFactory) {
      ctx.fillStyle = '#F5821F';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      roundRect(ctx, dw / 2 - 14, -dh + 2, 22, 13, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 8px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('廠', dw / 2 - 3, -dh + 8.5);
    }
    ctx.restore();
  }

  drawPlayerToken(ctx, item) {
    const p = this.game.state.players[item.idx];
    const img = this.assets.vehicles[p.vehicle];
    if (!img || !img.complete) return;

    const w = 48;
    const h = (img.naturalHeight / img.naturalWidth) * w;

    ctx.save();
    // 地面接觸陰影（跳高時陰影變小變淡）
    const shScale = Math.max(0.55, 1 - item.hopZ / 60);
    ctx.fillStyle = `rgba(18, 28, 36, ${0.42 * shScale})`;
    ctx.beginPath();
    ctx.ellipse(item.drawX + 2, item.drawY + 2, 18 * shScale, 7.5 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // 玩家專屬底座光圈（藍/紅辨識）
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(item.drawX, item.drawY + 1, 18, 8, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 載具本體
    ctx.translate(item.drawX, item.drawY - item.hopZ);
    // 預設朝右下，向左移動時水平翻轉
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

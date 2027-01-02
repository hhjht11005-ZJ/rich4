/**
 * 台灣地圖大富翁 — UI 控制器與復古木框對話框系統（Phase 1 v2）
 *
 * 修正重點：
 * - P0 #1：買地後與自家地產皆完整支援 `factory` 蓋觀光工廠分支（扣款、即時顯示、紀錄、隔日股利）。
 * - P0 #2：由 `game.state.pendingTurn` 驅動流程並提供 `resumePendingTurn()`；
 *          重新整理頁面可無縫回到原待決視窗或問答題目，絕不吃骰次、絕不重複結算。
 * - P0 #3：訪客模式隱藏／停用所有資料修改、賽季重置、全部重來、跳到明天與私人回憶內容。
 * - P0 #4：「先答題賺錢」答完並看總結後明確返回購地彈窗（含最新現金餘額），由玩家決定是否購買。
 * - P2 #9–#13：新增「36 格景點表（可點選定位）」與「旅行回憶」入口、手機精簡大熱區「選單 ☰」、
 *              「減少動畫」切換、清楚顯示當前視角（「全觀中」／「跟隨中」）與「今日 3/3」、
 *              換回合清空舊骰面、固定分頁列不隨內文捲走。
 */
import { BUILDING_STAGES, FACTORY_CONFIG, GRAND_BUILDINGS_CONFIG, PLAYERS_CONFIG, SEASON_CONFIG, NPC_CONFIG, ITEM_SHOP, ITEM_LABELS, STOCK_LISTINGS, STOCK_LOT_SIZE, LOTTERY } from '../data/playersConfig.js';
import { CHARACTER_PROFILES } from '../data/cardsData.js';
import { audioFx } from '../engine/audioFx.js';
import { readLocalFilesAndZips, matchLocalExifToStagedPhotos } from '../utils/photoExifMatcher.js';

const AI_KEY_STORAGE = 'taiwan_rich4_ai_key_v1';

export class UIController {
  constructor(gameState, renderer, assetSrcs, onlineSession = null) {
    this.game = gameState;
    this.renderer = renderer;
    this.assetSrcs = assetSrcs;
    this.online = onlineSession;

    this.el = {
      hudTop: document.getElementById('hud-top'),
      hudBottom: document.getElementById('hud-bottom'),
      p0Card: document.getElementById('player-0-card'),
      p1Card: document.getElementById('player-1-card'),
      modeBadge: document.getElementById('hud-mode-badge'),
      dateText: document.getElementById('hud-date'),
      dayBadge: document.getElementById('hud-day'),
      priceBadge: document.getElementById('hud-price'),
      camBtn: document.getElementById('btn-camera'),
      camBtnM: document.getElementById('btn-camera-m'),
      motionBtn: document.getElementById('btn-motion'),
      bgmBtn: document.getElementById('btn-bgm'),
      muteBtn: document.getElementById('btn-mute'),
      goBtn: document.getElementById('btn-go'),
      stockWindowBar: document.getElementById('stock-window-bar'),
      stockWindowBtn: document.getElementById('btn-stock-window'),
      itemsBtn: document.getElementById('btn-items'),
      diceResult: document.getElementById('dice-result'),
      diceBtns: [...document.querySelectorAll('.dice-opt[data-dice]')],
      turnTag: document.getElementById('turn-tag'),
      catchupBar: document.getElementById('catchup-bar'),
      catchupBtn: document.getElementById('btn-catchup'),
      guestBanner: document.getElementById('guest-banner'),
      modalBackdrop: document.getElementById('modal-backdrop'),
      modalBox: document.getElementById('modal-box'),
      toast: document.getElementById('toast-msg')
    };

    this.isBusy = false;
    this.toastTimer = null;
    this.npcNoticeTimer = null;
    this.npcNotice = document.getElementById('npc-notice');
    this._unsubGame = null;
    this._importStagingDraft = null;
    this._lastTurnOwnerKey = `${this.game.state.mode}:${this.game.state.currentPlayer}:${Boolean(this.game.state.pendingTurn)}`;

    this.bindUI();
    this._bindGame(this.game);

    if (this.online) {
      this.online.onModeChange(() => {
        const nextGame = this.online.getActiveGame();
        this._bindGame(nextGame);
        this.renderer.game = nextGame;
        this.renderer.syncPlayerVisualsImmediate();
        this.isBusy = false;
        this.updateHUD();
        this.showToast(this.isOnline() ? '已切換至：線上正式局' : '已切換至：本機試玩');
        if (this.isOnline() && nextGame.state.pendingTurn && nextGame.canActiveRoleAct()) {
          this.resumePendingTurn();
        }
      });

      this.online.onAuthChange(() => {
        this.updateHUD();
      });

      this.online.onSync(({ source, changed }) => {
        if (!this.isOnline()) return;
        const turnKey = `${this.game.state.mode}:${this.game.state.currentPlayer}:${Boolean(this.game.state.pendingTurn)}`;
        const switchedToMyTurn =
          changed &&
          source === 'live' &&
          this.game.canActiveRoleAct() &&
          turnKey !== this._lastTurnOwnerKey &&
          !this.game.state.pendingTurn;
        this._lastTurnOwnerKey = turnKey;

        if (!this.isBusy) {
          this.renderer.syncPlayerVisualsImmediate();
          this.updateHUD();
          if (source === 'visibility' && !this.game.state.pendingTurn && !this.el.modalBackdrop.classList.contains('open')) {
            this.maybeShowOnlineCatchUpReport();
          } else if (switchedToMyTurn) {
            this.showToast('輪到你了！請擲骰前進～');
          } else if (
            source === 'live' &&
            this.game.state.pendingTurn &&
            this.game.canActiveRoleAct() &&
            !this.el.modalBackdrop.classList.contains('open')
          ) {
            this.resumePendingTurn();
          }
        }
      });
    }

    this.updateHUD();
    setTimeout(() => this.syncSafeInsets(), 60);
    window.addEventListener('resize', () => setTimeout(() => this.syncSafeInsets(), 60));
  }

  _bindGame(gameObj) {
    if (this._unsubGame) this._unsubGame();
    this.game = gameObj;
    this.lastNpcDeparture = gameObj.state.npcDeparture?.turnId;
    clearTimeout(this.npcNoticeTimer);
    this.npcNotice?.classList.remove('show');
    this._unsubGame = this.game.onChange(() => this.updateHUD());
  }

  showNpcDeparture() {
    const departure = this.game.state.npcDeparture;
    if (!this.npcNotice || !departure || departure.turnId === this.lastNpcDeparture) return;
    this.lastNpcDeparture = departure.turnId;
    this.npcNotice.textContent = `${NPC_CONFIG[departure.id].name}已離開，飄往棋盤的新位置。`;
    this.npcNotice.classList.add('show');
    clearTimeout(this.npcNoticeTimer);
    this.npcNoticeTimer = setTimeout(() => this.npcNotice.classList.remove('show'), 3600);
  }

  isOnline() {
    return Boolean(this.online && this.online.isOnlineMode());
  }

  syncSafeInsets() {
    const topRect = this.el.hudTop?.getBoundingClientRect();
    const botRect = this.el.hudBottom?.getBoundingClientRect();
    const topH = topRect ? Math.ceil(topRect.bottom) + 8 : 96;
    const botH = botRect ? Math.ceil(window.innerHeight - botRect.top) + 8 : 92;
    this.renderer.setSafeInsets(topH, botH, 10);
  }

  formatCompactMoney(amount) {
    const abs = Math.abs(amount);
    const sign = amount < 0 ? '-' : '';
    if (abs < 1000) return `${sign}$${Math.round(abs)}`;
    if (abs < 1000000) return `${sign}$${Math.round(abs / 1000)}k`;
    const m = (abs / 1000000).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    return `${sign}$${m}M`;
  }

  bindUI() {
    this.el.goBtn.addEventListener('click', () => this.handleRoll());
    document.getElementById('btn-lottery').addEventListener('click', () => this.openLotteryHistory());
    document.getElementById('btn-stocks').addEventListener('click', () => this.openStockMarketModal());
    this.el.stockWindowBtn.addEventListener('click', () => this.openStockMarketModal());
    this.el.itemsBtn.addEventListener('click', () => this.openMovementItems());

    const onToggleCam = () => {
      const mode = this.renderer.toggleCameraMode();
      this.updateHUD();
      this.showToast(mode === 'full' ? '已切換：全觀模式（編號／簡稱／所有權）' : '已切換：跟隨模式（完整價格／租金）');
    };
    this.el.camBtn?.addEventListener('click', onToggleCam);
    this.el.camBtnM?.addEventListener('click', onToggleCam);

    this.el.motionBtn?.addEventListener('click', () => {
      const next = !this.game.state.settings.reducedMotion;
      if (this.isOnline()) this.online.setLocalReducedMotion(next);
      else this.game.setReducedMotion(next);
      this.showToast(next ? '已開啟：減少動畫' : '已恢復：標準動畫');
    });

    this.el.bgmBtn?.addEventListener('click', () => {
      const on = audioFx.toggleBgm();
      this.updateHUD();
      this.showToast(on ? '已開啟背景音樂（大富翁風格）' : '已關閉背景音樂');
    });

    this.el.muteBtn?.addEventListener('click', () => {
      const m = audioFx.toggleMute();
      this.updateHUD();
      this.showToast(m ? '已靜音遊戲音效' : '已開啟遊戲音效');
    });

    this.el.diceBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (this.isBusy || this.game.state.pendingTurn) return;
        const cnt = Number(btn.dataset.dice);
        if (this.isOnline()) {
          if (!this.game.canActiveRoleAct()) {
            this.showToast(this.game.isGuestView() ? '訪客模式僅供觀戰喔！' : '現在不是你的回合～');
            return;
          }
          const res = await this.online.dispatchAction('selectDice', { count: cnt });
          if (!res.ok) {
            this.showToast(res.error || (cnt === 2 ? '雙骰卡不足！' : '三骰卡不足！'));
          } else {
            audioFx.playUiClick();
          }
          return;
        }
        if (!this.game.setSelectedDiceCount(cnt)) {
          this.showToast(cnt === 2 ? '雙骰卡不足！' : '三骰卡不足！');
        } else {
          audioFx.playUiClick();
        }
      });
    });

    document.getElementById('btn-attractions')?.addEventListener('click', () => this.openAttractionsModal());
    document.getElementById('btn-attractions-m')?.addEventListener('click', () => this.openAttractionsModal());
    document.getElementById('btn-menu-m')?.addEventListener('click', () => this.openMobileMenuModal());

    document.getElementById('btn-collection')?.addEventListener('click', () => this.openCollectionModal());
    document.getElementById('btn-memories')?.addEventListener('click', () => this.openMemoriesModal());
    document.getElementById('btn-account')?.addEventListener('click', () => this.openAccountModal());
    document.getElementById('btn-log')?.addEventListener('click', () => this.openLogModal());
    document.getElementById('btn-season')?.addEventListener('click', () => this.openSeasonModal());

    this.el.p0Card.addEventListener('click', () => this.openPlayerModal(0));
    this.el.p1Card.addEventListener('click', () => this.openPlayerModal(1));
    this.el.catchupBtn?.addEventListener('click', () => this.openCatchUpModal());

    this.el.modalBackdrop.addEventListener('click', (e) => {
      if (e.target === this.el.modalBackdrop && this.el.modalBackdrop.dataset.dismissable === 'true') {
        this.closeModal();
      }
    });
  }

  showToast(msg) {
    this.el.toast.textContent = msg;
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), 2400);
  }

  updateHUD() {
    this.showNpcDeparture();
    const s = this.game.state;
    const isGuest = this.game.isGuestView();
    const isOnline = this.isOnline();
    const canAct = this.game.canActiveRoleAct();
    const hasPending = Boolean(s.pendingTurn);

    if (this.el.modeBadge) {
      this.el.modeBadge.textContent = isOnline ? '線上' : '試玩';
      this.el.modeBadge.classList.toggle('is-online', isOnline);
      this.el.modeBadge.classList.toggle('is-local', !isOnline);
    }

    for (let i = 0; i < 2; i++) {
      const p = s.players[i];
      const maxRolls = PLAYERS_CONFIG[i].rollsPerDay;
      const card = i === 0 ? this.el.p0Card : this.el.p1Card;
      card.classList.toggle('active-turn', s.currentPlayer === i);
      card.querySelector('.p-money').textContent = `$${p.money.toLocaleString()}`;
      const lvEl = card.querySelector('.p-lv');
      const rollsTxtEl = card.querySelector('.p-rolls-txt');
      if (lvEl) lvEl.textContent = `Lv${p.level}`;
      if (rollsTxtEl) rollsTxtEl.textContent = ` · 今日 ${p.rollsLeft}/${maxRolls}`;
      if (!lvEl && !rollsTxtEl) {
        card.querySelector('.p-meta').textContent = `Lv${p.level} · 今日 ${p.rollsLeft}/${maxRolls}`;
      }
      const landCount = s.tiles.filter((t) => t.owner === i).length;
      card.querySelector('.p-sub').textContent = `${landCount}地 · ${this.formatCompactMoney(this.game.getNetWorth(i))}`;
      card.querySelector('.p-rolls').innerHTML = [0, 1, 2]
        .map((k) => `<span class="roll-dot ${k < p.rollsLeft ? 'on' : ''}"></span>`)
        .join('');
    }

    this.el.dateText.textContent = this.game.currentDateString;
    this.el.dayBadge.textContent = `第${s.day}天`;
    const pi = this.game.priceIndex;
    this.el.priceBadge.textContent = `物價×${pi.toFixed(1)}`;
    this.el.priceBadge.classList.toggle('is-high', pi >= 1.4);

    const camLabel = this.renderer.cameraMode === 'full' ? '全觀中' : '跟隨中';
    if (this.el.camBtn) this.el.camBtn.textContent = camLabel;
    if (this.el.camBtnM) this.el.camBtnM.textContent = camLabel;

    if (this.el.motionBtn) {
      const rm = Boolean(s.settings?.reducedMotion);
      this.el.motionBtn.textContent = rm ? '減動畫' : '動畫';
      this.el.motionBtn.classList.toggle('is-muted', rm);
    }

    if (this.el.bgmBtn) {
      const bgmOn = audioFx.bgmEnabled;
      this.el.bgmBtn.textContent = bgmOn ? '音樂' : '無樂';
      this.el.bgmBtn.classList.toggle('is-muted', !bgmOn);
    }

    if (this.el.muteBtn) {
      const m = audioFx.muted;
      this.el.muteBtn.textContent = m ? '靜音' : '音效';
      this.el.muteBtn.classList.toggle('is-muted', m);
    }

    const ap = this.game.activePlayer;
    this.el.turnTag.textContent = `${ap.shortName}回合`;
    this.el.turnTag.style.background = ap.color;

    this.el.diceBtns.forEach((btn) => {
      const cnt = Number(btn.dataset.dice);
      btn.classList.toggle('selected', s.selectedDiceCount === cnt);
      if (cnt === 2) {
        btn.innerHTML = `<span class="dice-ico">${this.renderDiceOptionIcon(2)}</span><span class="dice-lbl">2顆<small>${ap.items.dice2}</small></span>`;
        btn.setAttribute('aria-label', `使用 2 顆骰子，剩餘 ${ap.items.dice2} 張`);
        btn.disabled = this.isBusy || hasPending || !canAct || ap.items.dice2 <= 0;
      } else if (cnt === 3) {
        btn.innerHTML = `<span class="dice-ico">${this.renderDiceOptionIcon(3)}</span><span class="dice-lbl">3顆<small>${ap.items.dice3}</small></span>`;
        btn.setAttribute('aria-label', `使用 3 顆骰子，剩餘 ${ap.items.dice3} 張`);
        btn.disabled = this.isBusy || hasPending || !canAct || ap.items.dice3 <= 0;
      } else {
        btn.innerHTML = `<span class="dice-ico">${this.renderDiceOptionIcon(1)}</span><span class="dice-lbl">1顆<small>∞</small></span>`;
        btn.setAttribute('aria-label', '使用 1 顆骰子，無限次');
        btn.disabled = this.isBusy || hasPending || !canAct;
      }
    });

    const onlineUnclaimed = isOnline && (!s.account.liaoClaimed || s.account.bingbingStatus !== 'approved');
    const showBanner = isGuest || onlineUnclaimed;
    if (showBanner) {
      this.el.guestBanner.textContent = isGuest
        ? '訪客觀看模式 — 已鎖定擲骰、建造與重置權限，並隱藏私人旅遊照片與自訂題'
        : '線上正式局尚未開局 — 請至「帳號」完成廖老師認領並核准冰冰一次';
    }
    this.el.guestBanner.classList.toggle('show', showBanner);

    this.el.goBtn.disabled = this.isBusy || hasPending || !canAct || ap.rollsLeft <= 0;
    this.el.itemsBtn.disabled = this.el.goBtn.disabled;
    if (isGuest) this.el.goBtn.textContent = '觀戰';
    else if (s.stockWindow) this.el.goBtn.textContent = '待開盤';
    else if (onlineUnclaimed) this.el.goBtn.textContent = '待開局';
    else if (isOnline && !canAct && !hasPending && ap.rollsLeft > 0) this.el.goBtn.textContent = '等候';
    else if (isOnline && ap.rollsLeft <= 0 && !hasPending) this.el.goBtn.textContent = '明日';
    else if (hasPending) this.el.goBtn.textContent = '待決';
    else if (this.isBusy) this.el.goBtn.textContent = '...';
    else this.el.goBtn.textContent = 'GO';

    const showWindow = Boolean(s.stockWindow && !this.isBusy);
    const wasHidden = this.el.stockWindowBar.hidden;
    this.el.stockWindowBar.hidden = !showWindow;
    if (wasHidden !== this.el.stockWindowBar.hidden) setTimeout(() => this.syncSafeInsets(), 0);
    if (showWindow) {
      const player = s.players[this.game.stockWindowPlayer];
      this.el.stockWindowBtn.textContent = isOnline ? '開盤前新聞交易' : `開盤前交易 · ${player?.name ?? ''}`;
    }

    if (this.el.catchupBar) {
      const catchStatus = this.game.getCatchUpStatus(s.currentPlayer);
      const showCatchUp = canAct && !hasPending && !this.isBusy && catchStatus.eligible;
      const wasHidden = this.el.catchupBar.hidden;
      this.el.catchupBar.hidden = !showCatchUp;
      if (showCatchUp && this.el.catchupBtn) {
        this.el.catchupBtn.textContent = `🏮 土地公應援（落後 $${catchStatus.gap.toLocaleString()} · 可領）`;
      }
      if (wasHidden !== this.el.catchupBar.hidden) {
        setTimeout(() => this.syncSafeInsets(), 0);
      }
    }

    // 骰面顯示：只在當前待機且無待決回合時清空為「待擲骰」，避免殘留上一位點數造成誤導
    if (!this.isBusy) {
      if (hasPending && s.pendingTurn.movementCard === 'stay') {
        this.el.diceResult.textContent = '停留';
      } else if (hasPending && s.pendingTurn.dice?.length) {
        this.renderDiceFaces(s.pendingTurn.dice, s.pendingTurn.sum);
      } else if (s.lastDice.length > 0 && s.lastDiceActor === s.currentPlayer) {
        this.renderDiceFaces(s.lastDice, s.lastDiceSum);
      } else {
        this.el.diceResult.innerHTML = `<span class="die-placeholder">待擲骰</span>`;
      }
    }
  }

  renderMiniDieSvg(face, size = 16) {
    const f = Math.max(1, Math.min(6, Math.round(face || 1)));
    const pipsMap = {
      1: [[12, 12]],
      2: [[7, 7], [17, 17]],
      3: [[7, 7], [12, 12], [17, 17]],
      4: [[7.2, 7.2], [16.8, 7.2], [7.2, 16.8], [16.8, 16.8]],
      5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
      6: [[7.2, 6.2], [16.8, 6.2], [7.2, 12], [16.8, 12], [7.2, 17.8], [16.8, 17.8]]
    };
    const isRed = f === 1 || f === 4;
    const fill = isRed ? '#D92B2B' : '#2B180A';
    const r = f === 1 ? 3.2 : 2.15;
    const pips = pipsMap[f]
      .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`)
      .join('');
    return `<svg class="mini-die-svg" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="4.6" fill="#FFFDF5" stroke="#3D210C" stroke-width="2.2"/>
      <rect x="3.2" y="3.2" width="17.6" height="4" rx="2" fill="rgba(255,255,255,0.85)"/>
      ${pips}
    </svg>`;
  }

  renderDiceOptionIcon(count) {
    if (count === 1) {
      return this.renderMiniDieSvg(1, 15);
    }
    if (count === 2) {
      return `<span class="dice-stack dice-stack-2">${this.renderMiniDieSvg(1, 13)}${this.renderMiniDieSvg(2, 13)}</span>`;
    }
    return `<span class="dice-stack dice-stack-3">${this.renderMiniDieSvg(1, 12)}${this.renderMiniDieSvg(4, 12)}${this.renderMiniDieSvg(6, 12)}</span>`;
  }

  renderDiceFaces(dice, sum) {
    this.el.diceResult.innerHTML =
      dice.map((v) => `<span class="die-svg-wrap" data-face="${v}">${this.renderMiniDieSvg(v, 22)}</span>`).join('') +
      `<span class="die-sum">=${sum}</span>`;
  }

  /**
   * 啟動時若存在未結算的 `pendingTurn`（重載續玩，P0 #2），立即恢復原視窗不重擲！
   */
  async resumePendingTurn() {
    const pt = this.game.state.pendingTurn;
    if (!pt || this.isBusy) return;
    this.isBusy = true;
    this.renderer.syncPlayerVisualsImmediate();
    this.updateHUD();
    this.showToast('已恢復未完成的回合進度！');
    await this.processPendingQueue({ fast: false, skipModals: false });
  }

  /**
   * 擲骰入口（原子化防連點／防搶骰 + 地圖上 3D 立體跳動骰子）
   */
  async openMovementItems() {
    if (this.el.itemsBtn.disabled) return;
    const player = this.game.activePlayer;
    const game = this.game;
    const turnIsAvailable = () => this.game === game && this.game.activePlayer.id === player.id && !this.el.itemsBtn.disabled;
    const card = await this.showModal({
      html: `
        <div class="wood-header"><h3>道具</h3></div>
        <div class="wood-body">
          <p>點券 <strong>${player.shopPoints}</strong> · 免過路費卡 <strong>${player.items.tollFree}</strong> 張</p>
          <p>使用移動道具會消耗今天 1 次行動。</p>
        </div>
        <div class="wood-actions item-actions">
          <button class="btn-sub" data-val="stay" ${player.items.stay > 0 ? '' : 'disabled'}>停留卡 ×${player.items.stay}</button>
          <button class="btn-sub" data-val="chooseRoll" ${player.items.chooseRoll > 0 ? '' : 'disabled'}>選點數卡 ×${player.items.chooseRoll}</button>
          <button class="btn-no" data-val="cancel">返回</button>
        </div>`
    });
    if (card === 'cancel' || !turnIsAvailable()) return;
    if (card === 'stay') return this.handleRoll(null, { movementCard: card });

    const points = await this.showModal({
      html: `
        <div class="wood-header"><h3>選點數卡</h3></div>
        <div class="wood-body"><p>選擇這回合要走幾格。</p></div>
        <div class="wood-actions roll-point-actions">
          ${[1,2,3,4,5,6].map(n => `<button class="btn-sub" data-val="${n}">${n} 格</button>`).join('')}
          <button class="btn-no" data-val="cancel">取消</button>
        </div>`
    });
    if (points !== 'cancel' && turnIsAvailable()) {
      return this.handleRoll(null, { movementCard: card, points: Number(points) });
    }
  }

  async handleRoll(forcedDice = null, opts = {}) {
    if (this.isBusy || this.game.state.pendingTurn !== null) return null;
    if (!opts.bypassLock && !this.game.canActiveRoleAct()) {
      this.showToast(this.game.isGuestView() ? '訪客模式僅供觀戰喔！' : '現在不是你的角色回合～');
      return null;
    }

    this.isBusy = true;
    let pt = null;
    if (this.isOnline()) {
      this.el.diceResult.classList.add('is-shaking');
      this.el.diceResult.innerHTML = `<span class="die-placeholder">擲骰中…</span>`;
      const res = await this.online.dispatchAction('roll', opts.movementCard
        ? { movementCard: opts.movementCard, points: opts.points } : {});
      if (!res.ok) {
        this.el.diceResult.classList.remove('is-shaking');
        this.isBusy = false;
        this.updateHUD();
        this.showToast(res.error || '擲骰失敗，請重試。');
        return null;
      }
      pt = this.game.state.pendingTurn;
    } else {
      pt = this.game.beginTurnRoll(forcedDice, opts);
    }

    if (!pt) {
      this.el.diceResult.classList.remove('is-shaking');
      this.isBusy = false;
      this.updateHUD();
      return null;
    }
    this.updateHUD();

    // 1. 地圖上實體 3D 彈跳骰子動畫（減少動畫／fast 時直接俐落落定；保證骰面=總數=步數=紀錄一致）
    const rm = this.renderer.reducedMotion || opts.fast;
    this.renderer.npcAnimationState = pt.npcBefore?.map(npc => ({ ...npc })) ?? null;
    const startTile = this.game.state.tiles[pt.fromPos];
    if (pt.movementCard === 'stay') {
      this.el.diceResult.classList.remove('is-shaking');
      this.el.diceResult.textContent = '停留';
    } else if (pt.movementCard === 'chooseRoll') {
      this.el.diceResult.classList.remove('is-shaking');
    } else if (!rm) {
      this.el.diceResult.classList.add('is-shaking');
      this.el.diceResult.innerHTML = `<span class="die-placeholder">擲骰中…</span>`;
      await this.renderer.animateBoardDiceRoll(pt.dice, startTile.x, startTile.y, { fast: false });
      this.el.diceResult.classList.remove('is-shaking');
    } else {
      this.el.diceResult.classList.remove('is-shaking');
      await this.renderer.animateBoardDiceRoll(pt.dice, startTile.x, startTile.y, { fast: Boolean(opts.fast) });
    }
    if (pt.dice.length) this.renderDiceFaces(pt.dice, pt.sum);

    // 2. 沿玩家方向（廖順時針、冰逆時針）逐格移動動畫
    const hopMs = rm ? 22 : pt.path.length > 10 ? 140 : 205;
    await this.animateNpcPath(pt.actorIdx, pt.fromPos, pt.path, hopMs, pt);

    if (pt.startBonus > 0) {
      const st = this.game.state.tiles[0];
      audioFx.playCash();
      this.renderer.spawnFloatingText(st.x, st.y, `起點 +$${pt.startBonus}`, '#FFD43B');
    }

    if (!this.isOnline()) {
      this.game.markTurnAnimDone();
    } else if (this.game.state.pendingTurn) {
      this.game.state.pendingTurn.animDone = true;
    }

    if (opts.stopAfterRoll) {
      // 供自動化測試驗證「購地視窗打開當下重整」等場景
      this.renderCurrentPendingStepOnly();
      return pt;
    }

    const result = await this.processPendingQueue(opts);
    return { ...result, rollInfo: { dice: pt.dice, sum: pt.sum, playerIdx: pt.actorIdx } };
  }

  /**
   * 依序消化 `pendingTurn.stepQueue`，每完成一步即寫回（本機存檔 / 線上伺服器結算）。
   */
  async animateNpcPath(actorIdx, from, path, hopMs, movement) {
    const snapshot = movement.npcBefore?.map(npc => ({ ...npc })) ?? null;
    this.renderer.npcAnimationState = snapshot;
    try {
      for (const tileId of path) {
        audioFx.playHop();
        await this.renderer.animateHop(actorIdx, from, tileId, hopMs);
        from = tileId;
        for (const update of movement.npcMoves ?? []) {
          if (update.tileId !== tileId) continue;
          const npc = snapshot?.find(entry => entry.id === update.id);
          if (!npc) continue;
          if (npc.playerIdx !== null && npc.playerIdx !== update.playerIdx) {
            const name = this.game.state.players[update.playerIdx].name;
            this.showToast(`${NPC_CONFIG[npc.id].name}轉移到${name}。`);
          }
          Object.assign(npc, { tileId: null, playerIdx: update.playerIdx, turnsLeft: update.turnsLeft });
        }
      }
    } finally {
      this.renderer.npcAnimationState = null;
    }
  }

  async processPendingQueue(opts = {}) {
    const pt = this.game.state.pendingTurn;
    if (!pt) {
      this.isBusy = false;
      this.updateHUD();
      return null;
    }
    const actorIdx = pt.actorIdx;
    const passEvt = pt.stepQueue.find((s) => s.kind === 'passBy')?.event || null;
    const dateEvt = pt.stepQueue.find((s) => s.kind === 'date')?.event || null;
    const landedTile = this.game.state.tiles[pt.toPos];
    let onlineEndInfo = null;

    if (opts.skipModals && !this.isOnline()) {
      // 僅限快速單元測試略過彈窗
      while (this.game.state.pendingTurn?.stepQueue.length) {
        this.game.shiftPendingStep();
      }
    } else {
      while (this.game.state.pendingTurn && this.game.state.pendingTurn.stepQueue.length > 0) {
        const step = this.game.state.pendingTurn.stepQueue[0];
        const stepRes = await this.executePendingStep(step, actorIdx);
        if (stepRes?.dayInfo) onlineEndInfo = stepRes.dayInfo;
        if (stepRes?.abort) {
          this.isBusy = false;
          this.updateHUD();
          return { landedTile, passEvt, dateEvt, endInfo: null, aborted: true };
        }
      }
    }

    const endInfo = this.isOnline()
      ? (onlineEndInfo || { newDayTriggered: false, seasonSummary: null })
      : this.game.completePendingTurn();
    this.isBusy = false;
    this.updateHUD();

    if (!opts.skipModals && this.game.state.stockWindow) await this.openStockMarketModal();
    if (!opts.skipModals && endInfo.newDayTriggered) {
      await this.showNewDayModal(endInfo);
    }
    if (!opts.skipModals && endInfo.seasonSummary) {
      await this.showSeasonChampionModal(endInfo.seasonSummary);
    }

    return { landedTile, passEvt, dateEvt, endInfo };
  }

  async _ackOnlineStep() {
    const res = await this.online.dispatchAction('stepAck');
    if (!res.ok) {
      this.showToast(res.error || '同步失敗，請稍後再試。');
      return { abort: true };
    }
    return res;
  }

  async executeItemDecision(step, player) {
    const turnId = this.game.state.pendingTurn.turnId;
    const shop = step.kind === 'shopVisit';
    const tile = this.game.state.tiles[step.tileId];
    let decision;
    if (shop) {
      decision = await this.showModal({
        html: `
          <div class="wood-header"><h3>新竹城隍廟道具商店</h3></div>
          <div class="wood-body dialog-with-art">
            <img class="modal-building" src="${this.assetSrcs.specialBuildings.stall}" alt="城隍廟旁的紅白棚道具攤" />
            <div class="dialog-copy"><p>剩餘 <strong>${player.shopPoints}</strong> 點券。這次到店可買一張。</p></div>
          </div>
          <div class="wood-actions item-actions">
            ${Object.entries(ITEM_SHOP.prices).map(([key, price]) => `
              <button class="btn-sub" data-val="${key}" ${player.shopPoints >= price ? '' : 'disabled'}>${ITEM_LABELS[key]} · ${price} 點</button>`).join('')}
            <button class="btn-no" data-val="leave">離開</button>
          </div>`
      });
    } else {
      const price = this.game.getLandUpgradeCost(tile);
      const canUpgrade = tile.owner === player.id && !tile.grandId && price > 0 && player.money >= price;
      decision = await this.showModal({
        html: `
          <div class="wood-header"><h3>停留卡・${escapeHtml(tile.name)}</h3></div>
          <div class="wood-body"><p>${canUpgrade ? '可以在自家土地做一次一般升級。' : '這回合在原地休息。'}</p></div>
          <div class="wood-actions">
            ${canUpgrade ? `<button class="btn-yes" data-val="upgrade">升級 $ ${price.toLocaleString()}</button>` : ''}
            <button class="btn-no" data-val="rest">結束回合</button>
          </div>`
      });
    }

    const result = this.isOnline()
      ? await this.online.dispatchAction(shop ? 'shopDecision' : 'stayDecision', { decision, turnId })
      : { ok: shop ? this.game.resolveShopVisit(decision, turnId) : this.game.resolveStayDecision(decision, turnId) };
    if (!result.ok) {
      this.showToast(result.error || '目前無法完成選擇。');
      return this.game.state.pendingTurn?.turnId === turnId ? null : { abort: true };
    }
    if (shop && decision !== 'leave') this.showToast(`已購買${ITEM_LABELS[decision]}`);
    return result;
  }

  describeLotteryDraw(draw) {
    if (!draw) return '尚無開獎紀錄。';
    const tickets = draw.entries.flatMap((entry, playerIdx) => {
      if (!entry) return [];
      const name = escapeHtml(this.game.state.players[playerIdx].name);
      return [`${name} ${entry.number} ${entry.prize ? `中 $${entry.prize.toLocaleString()}` : '未中獎'}`];
    });
    return `${escapeHtml(draw.period)} 期 · 開出 <strong>${draw.number}</strong>${tickets.length ? ` · ${tickets.join('／')}` : ''}`;
  }

  openLotteryHistory() {
    if (this.isBusy) return;
    const { history, tickets, lastDraw } = this.game.state.lottery;
    const pending = tickets.flatMap((ticket, idx) => ticket
      ? [`${escapeHtml(this.game.state.players[idx].name)}：${ticket.number}`]
      : []);
    const rows = history.map(entry => entry.type === 'draw'
      ? `<li>${this.describeLotteryDraw(entry)}</li>`
      : `<li>${escapeHtml(entry.period)} · ${escapeHtml(this.game.state.players[entry.playerIdx].name)}刮刮樂
          ${entry.prize ? `中 $${entry.prize.toLocaleString()}` : '未中獎'}</li>`).join('');
    return this.showModal({
      html: `
        <div class="wood-header"><h3>基隆彩券紀錄</h3></div>
        <div class="wood-body">
          <p>${this.describeLotteryDraw(lastDraw)}</p>
          <p>${pending.length ? `待開獎：${pending.join(' ／ ')}` : '目前沒有待開獎彩券。'}</p>
          ${rows ? `<ul class="lottery-result-list">${rows}</ul>` : ''}
        </div>
        <div class="wood-actions"><button class="btn-yes" data-val="close">返回棋盤</button></div>`
    });
  }

  async executeLotteryVisit(step, player) {
    const turnId = this.game.state.pendingTurn.turnId;
    const ticket = this.game.state.lottery.tickets[player.id];
    const canBuy = !ticket && player.money >= LOTTERY.ticketPrice;
    const canScratch = step.scratchPrize === null && player.money >= LOTTERY.scratchPrice;
    const choice = this.showModal({
      html: `
        <div class="wood-header"><h3>基隆廟口彩券行</h3></div>
        <div class="wood-body">
          <div class="dialog-with-art">
            <img class="modal-building" src="${this.assetSrcs.specialBuildings.lottery}" alt="基隆彩券行" />
            <div class="dialog-copy">
              <p>遊戲現金 <strong>$${player.money.toLocaleString()}</strong></p>
              <p>${step.scratchPrize === null ? '刮刮樂每次到店限一張。'
                : step.scratchPrize > 0 ? `刮中 <strong>$${step.scratchPrize.toLocaleString()}</strong>，獎金已入帳。`
                : '這張刮刮樂未中獎。'}</p>
            </div>
          </div>
          <details>
            <summary>刮刮樂獎金與機率</summary>
            <p>${LOTTERY.scratchPrizes.map(({ prize, chance }) =>
              `${prize ? `$${prize.toLocaleString()}` : '未中獎'} ${chance}%`).join(' · ')}</p>
          </details>
          <p>${ticket ? `已買號碼 <strong>${ticket.number}</strong>，換日開獎。`
            : '二碼樂透全中 $6,000，只中末碼 $900。每期一張，換日開獎。'}</p>
          ${ticket ? '' : `<div class="lottery-ticket-entry">
            <label for="lottery-number">自選號碼</label>
            <input id="lottery-number" type="text" inputmode="numeric" maxlength="2" placeholder="00–99" ${canBuy ? '' : 'disabled'} />
            <button class="btn-sub" data-val="ticket" ${canBuy ? '' : 'disabled'}>自選 $${LOTTERY.ticketPrice}</button>
            <button class="btn-sub" data-val="quick" ${canBuy ? '' : 'disabled'}>電選 $${LOTTERY.ticketPrice}</button>
          </div>`}
        </div>
        <div class="wood-actions">
          <button class="btn-sub" data-val="scratch" ${canScratch ? '' : 'disabled'}>買並刮開 $${LOTTERY.scratchPrice}</button>
          <button class="btn-no" data-val="leave">離開彩券行</button>
        </div>`
    });
    const input = this.el.modalBox.querySelector('#lottery-number');
    const decision = await choice;
    const digits = input?.value.trim();
    if (decision === 'ticket' && !/^\d{2}$/.test(digits ?? '')) {
      this.showToast('請輸入 00 到 99 的兩位數字。');
      return null;
    }
    const number = decision === 'ticket' ? Number(digits) : null;
    const result = this.isOnline()
      ? await this.online.dispatchAction('lotteryDecision', { decision, turnId, number })
      : { ok: this.game.resolveLotteryVisit(decision, turnId, number) };
    if (!result.ok) {
      this.showToast(result.error || '目前無法完成購票。');
      return this.game.state.pendingTurn?.turnId === turnId ? null : { abort: true };
    }
    if (decision === 'ticket' || decision === 'quick') this.showToast('已購買二碼樂透，換日開獎。');
    return result;
  }

  async executePendingStep(step, actorIdx) {
    const actor = this.game.state.players[actorIdx];

    if (step.kind === 'lotteryVisit') return this.executeLotteryVisit(step, actor);

    if (step.kind === 'shopVisit' || step.kind === 'stayDecision') {
      return this.executeItemDecision(step, actor);
    }

    if (step.kind === 'passBy') {
      const evt = step.event;
      const isHappy = evt.signed >= 0;
      const spriteKey = isHappy ? (Math.random() < 0.5 ? 'caishen' : 'tudigong') : (evt.sprite || 'dog');
      const atTile = this.game.state.tiles[step.atPos] || this.game.state.tiles[actor.pos];
      if (isHappy) {
        audioFx.playCash();
        this.renderer.spawnFloatingText(atTile.x, atTile.y, `擦身 +$${evt.amount}`, '#FFD43B');
        this.renderer.spawnSparkles(atTile.x, atTile.y, '#FFD43B', 14);
      } else {
        audioFx.playQuarrel();
        this.renderer.spawnFloatingText(atTile.x, atTile.y, `吵架 -$${evt.amount}`, '#FF6B6B');
      }
      await this.showInfoDialog({
        title: evt.title,
        sprite: this.assetSrcs.characters[spriteKey],
        badge: isHappy ? `雙人 +$${evt.amount.toLocaleString()}` : `雙人 -$${evt.amount.toLocaleString()}`,
        badgeClass: isHappy ? 'badge-gold' : 'badge-red',
        body: `
          <p>${escapeHtml(evt.text)}</p>
          <div class="effect-pill">
            廖老師：$${this.game.state.players[0].money.toLocaleString()} ｜ 冰冰：$${this.game.state.players[1].money.toLocaleString()}
          </div>
          <p class="sub-hint">同次移動最多觸發 1 次擦身事件；扣錢最低到 $0，絕不破產。</p>
        `,
        yesText: '繼續前進'
      });
      if (this.isOnline()) return this._ackOnlineStep();
      this.game.shiftPendingStep();
      return null;
    }

    if (step.kind === 'date') {
      const tile = this.game.state.tiles[step.tileId ?? actor.pos] || this.game.state.tiles[actor.pos];
      let res = step.resolved && step.result ? step.result : null;

      if (!res) {
        const bond = this.game.getDateBondInfo();
        audioFx.playDate();
        this.renderer.spawnHearts(tile.x, tile.y, 12);
        this.renderer.spawnSparkles(tile.x, tile.y, '#FF8FB1', 12);
        const idxStr = await this.showModal({
          dismissable: false,
          html: `
            <div class="wood-header">
              <span class="modal-badge badge-pink">同格約會</span>
              <h3>${escapeHtml(step.event.title)}</h3>
            </div>
            <div class="wood-body">
              <div class="date-meta-strip">
                <span class="date-loc-pill">地點：${escapeHtml(tile.name)}</span>
                <span class="date-bond-pill">默契 Lv${bond.level}・${escapeHtml(bond.title)}</span>
              </div>
              <div class="date-avatars">
                <img src="${this.assetSrcs.vehicles.civic}" alt="廖老師開車" />
                <span class="date-heart">♥</span>
                <img src="${this.assetSrcs.vehicles.moto}" alt="冰冰騎車" />
              </div>
              <p>${escapeHtml(step.event.text)}</p>
              <div class="quiz-options">
                ${step.event.options
                  .map(
                    (o, i) => `
                      <button class="btn-quiz-opt date-opt-btn tone-${o.tone || 'sweet'}" data-val="${i}" type="button">
                        <div class="date-opt-head">
                          <span class="date-opt-tag tone-${o.tone || 'sweet'}">${escapeHtml(o.tag || '約會')}</span>
                          <strong>${escapeHtml(o.label)}</strong>
                        </div>
                        <small class="date-opt-sum">${escapeHtml(o.summary || o.desc || '')}</small>
                      </button>`
                  )
                  .join('')}
              </div>
            </div>
          `
        });
        const optIdx = Number(idxStr) || 0;
        if (this.isOnline()) {
          const out = await this.online.dispatchAction('dateChoose', { optionIdx: optIdx });
          if (!out.ok) {
            this.showToast(out.error || '約會選項同步失敗');
            return { abort: true };
          }
          res = out.dateResult || this.game.state.pendingTurn?.stepQueue[0]?.result;
        } else {
          const opt = step.event.options[optIdx] || step.event.options[0];
          res = this.game.resolveDateOption(opt, actorIdx, tile.id, step.event);
          if (!res) {
            this.game.shiftPendingStep();
            return null;
          }
          step.resolved = true;
          step.result = res;
          this.game.updateCurrentPendingStep({ resolved: true, result: res });
        }

        if (!res) return null;
        this.renderer.spawnHearts(tile.x, tile.y, 14);
        const floatMsg = res.actorDelta >= 0 ? `約會 +$${res.actorDelta}` : `默契 +${res.bondGain}!`;
        this.renderer.spawnFloatingText(tile.x, tile.y, floatMsg, res.leveledUpBond ? '#FFD43B' : '#FF8FB1');
      }

      // 階段二：雙人對話回饋與紀念卡（支援重載直接續顯，絕不重複結算）
      const fmtDelta = (v) => (v > 0 ? `+$${v.toLocaleString()}` : v < 0 ? `-$${Math.abs(v).toLocaleString()}` : '$0');
      const nextBondTxt = res.afterBond?.nextLevel
        ? `${res.afterBond.points}/${res.afterBond.nextLevel.minPoints}`
        : `${res.afterBond?.points || 0} MAX`;

      await this.showModal({
        dismissable: false,
        html: `
          <div class="wood-header">
            <span class="modal-badge badge-pink">約會紀念</span>
            <h3>${escapeHtml(res.outcomeTitle)}</h3>
          </div>
          <div class="wood-body">
            <div class="date-dialogue">
              <div class="date-line">
                <span class="date-speaker p0">廖老師</span>
                <span>「${escapeHtml(res.liaoLine)}」</span>
              </div>
              <div class="date-line">
                <span class="date-speaker p1">冰冰</span>
                <span>「${escapeHtml(res.bingLine)}」</span>
              </div>
            </div>
            <p>${escapeHtml(res.desc)}</p>
            <div class="effect-pill">
              ${escapeHtml(res.actorName)}：<strong>${fmtDelta(res.actorDelta)}</strong> ｜ ${escapeHtml(res.otherName)}：<strong>${fmtDelta(res.otherDelta)}</strong><br/>
              ${res.itemLabel ? `雙方道具：<strong>${escapeHtml(res.itemLabel)}</strong> ｜ ` : ''}經驗：<strong>+${res.xp} XP</strong> ｜ 默契：<strong>Lv${res.afterBond.level} ${escapeHtml(res.afterBond.title)}（${nextBondTxt}）</strong>
            </div>
            ${res.leveledUpBond ? `<div class="grand-banner">默契升級！晉升「Lv${res.afterBond.level} ${escapeHtml(res.afterBond.title)}」，解鎖：${escapeHtml(res.afterBond.perk)}</div>` : ''}
            <p class="sub-hint">已收錄至「收集冊 → 約會紀念」</p>
          </div>
          <div class="wood-actions">
            <button class="btn-yes" data-val="ok">甜蜜繼續</button>
          </div>
        `
      });
      this.showToast(`同格約會：${res.outcomeTitle}（默契 +${res.bondGain}）`);
      if (this.isOnline()) {
        const out = await this.online.dispatchAction('dateChoose', { ackOutcome: true });
        if (!out.ok) {
          this.showToast(out.error || '同步失敗');
          return { abort: true };
        }
        return out;
      }
      this.game.shiftPendingStep();
      return null;
    }

    if (step.kind === 'info') {
      audioFx.playCash();
      await this.showInfoDialog({
        title: step.title,
        sprite: this.assetSrcs.characters[step.character || 'caishen'],
        badge: step.badge,
        badgeClass: step.badgeClass,
        body: step.body,
        yesText: step.yesText || '確定'
      });
      if (this.isOnline()) return this._ackOnlineStep();
      this.game.shiftPendingStep();
      return null;
    }

    if (step.kind === 'card') {
      const isBad = step.effect?.type === 'money' && step.effect.amount < 0;
      if (isBad) audioFx.playQuarrel();
      else audioFx.playCash();
      await this.showInfoDialog({
        title: step.title,
        sprite: this.assetSrcs.characters[step.character],
        badge: step.badge,
        badgeClass: step.badgeClass,
        body: `<p>${escapeHtml(step.text)}</p><div class="effect-pill">${escapeHtml(step.resultText)}</div>`,
        yesText: step.yesText || '知道了'
      });
      if (this.isOnline()) {
        const out = await this._ackOnlineStep();
        if (out.dogAdvance) {
          const adv = out.dogAdvance;
          await this.animateNpcPath(actorIdx, adv.fromPos, adv.extraPath, this.renderer.reducedMotion ? 20 : 145, adv);
        }
        return out;
      }
      this.game.shiftPendingStep();
      // 若為台灣土狗追趕：插入額外移動與新停留格結算
      if (step.effect?.type === 'advance') {
        const adv = this.game.applyDogAdvance(step.effect.steps);
        if (adv) {
          await this.animateNpcPath(actorIdx, adv.fromPos, adv.extraPath, this.renderer.reducedMotion ? 20 : 145, adv);
        }
      }
      return null;
    }

    if (step.kind === 'buyLand') {
      const tile = this.game.state.tiles[step.tileId];
      // 若先前正在問答途中重新整理，直接續答！
      if (this.game.state.pendingTurn?.quizState) {
        const qRes = await this.runTileQuizFlow(tile, actorIdx, true);
        if (qRes?.abort) return { abort: true };
        if (!this.isOnline()) this.game.updateCurrentPendingStep({ quizDone: true });
        return null;
      }

      const choice = await this.showBuyLandDialog(tile, actor, step.quizDone);
      if (choice === 'buy') {
        if (this.isOnline()) {
          const out = await this.online.dispatchAction('buyDecision', { decision: 'buy' });
          if (!out.ok) {
            this.showToast(out.error || '現金不足，先試試答題賺旅費吧！');
            return null;
          }
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.x, tile.y, '買下！', actor.color);
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 12);
          return out;
        }
        if (this.game.buyLand(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.x, tile.y, '買下！', actor.color);
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 12);
          // 替換成「買地成功：可升級 Lv1 或直接觀光入股」（P0 #1 與 #2 皆可續玩）
          this.game.replaceCurrentPendingStep({ kind: 'ownLand', tileId: tile.id, justBought: true });
          return null;
        }
        this.showToast('現金不足，先試試答題賺旅費吧！');
        return null;
      }
      if (choice === 'quiz') {
        // P0 #4：答題完明確返回購地彈窗，不會直接結束回合！
        const qRes = await this.runTileQuizFlow(tile, actorIdx, true);
        if (qRes?.abort) return { abort: true };
        if (!this.isOnline()) this.game.updateCurrentPendingStep({ quizDone: true });
        return null;
      }
      if (this.isOnline()) {
        const out = await this.online.dispatchAction('buyDecision', { decision: 'pass' });
        if (!out.ok) {
          this.showToast(out.error || '同步失敗');
          return { abort: true };
        }
        return out;
      }
      this.game.shiftPendingStep();
      return null;
    }

    if (step.kind === 'ownLand') {
      const tile = this.game.state.tiles[step.tileId];
      if (this.game.state.pendingTurn?.quizState) {
        const qRes = await this.runTileQuizFlow(tile, actorIdx, false);
        if (qRes?.abort) return { abort: true };
        if (!this.isOnline()) this.game.shiftPendingStep();
        return qRes || null;
      }

      const grandCtx = this.game.getGrandBuildOptions(tile.id, actorIdx);
      // 停在自家夢幻遊樂園時自動領取開園慶典獎金（每次停留限領 1 次）
      if (!step.justBought && grandCtx.existingGrand?.type === 'park' && !step.parkBonusClaimed) {
        if (this.isOnline()) {
          const bOut = await this.online.dispatchAction('ownLandAction', { action: 'parkBonus' });
          if (bOut.ok && bOut.parkBonus > 0) {
            audioFx.playCash();
            this.renderer.spawnFloatingText(tile.hx, tile.hy, `慶典 +$${bOut.parkBonus}`, '#FFD43B');
            this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 16);
            this.showToast(`自家夢幻遊樂園慶典！領取獎金 +$${bOut.parkBonus.toLocaleString()} 與 +45 XP`);
          }
        } else {
          const bonus = this.game.claimParkFestivalBonus(grandCtx.existingGrand.id, actorIdx);
          if (bonus > 0) {
            step.parkBonusClaimed = true;
            this.game.updateCurrentPendingStep({ parkBonusClaimed: true });
            audioFx.playCash();
            this.renderer.spawnFloatingText(tile.hx, tile.hy, `慶典 +$${bonus}`, '#FFD43B');
            this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 16);
            this.showToast(`自家夢幻遊樂園慶典！領取獎金 +$${bonus.toLocaleString()} 與 +45 XP`);
          }
        }
      }

      const action = await this.showBuildUpgradeDialog(tile, actor, step.justBought);
      if (action === 'quiz') {
        const qRes = await this.runTileQuizFlow(tile, actorIdx, false);
        if (qRes?.abort) return { abort: true };
        if (this.isOnline()) return qRes || null;
        this.game.shiftPendingStep();
        return null;
      }

      if (action === 'grand') {
        const picked = await this.showGrandBuildPickerDialog(tile, actor, grandCtx);
        if (picked === 'back') return null; // 返回自家地產選單不結束回合
        if (this.isOnline()) {
          const out = await this.online.dispatchAction('ownLandAction', { action: 'grand', grandType: picked });
          if (!out.ok) {
            this.showToast(out.error || '條件或現金不足，無法興建大型建築！');
            return null;
          }
          const g = out.grandBuilt;
          const gbObj = g ? this.game.state.grandBuildings[g.id] : null;
          if (gbObj) {
            const cfg = GRAND_BUILDINGS_CONFIG[gbObj.type];
            const cx = gbObj.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gbObj.tileIds.length;
            const cy = gbObj.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gbObj.tileIds.length;
            audioFx.playDate();
            audioFx.playBuild();
            this.renderer.triggerBuildPop(gbObj.id);
            this.renderer.spawnFloatingText(cx, cy, `${cfg.shortName}落成！`, '#FFD43B');
            this.renderer.spawnSparkles(cx, cy, '#FFD43B', 22);
            this.showToast(`整合連續地段完成！【${cfg.name}】盛大開幕！`);
          }
          return out;
        }
        let gb = null;
        if (picked === 'mall' && grandCtx.pairTileIds) {
          gb = this.game.buildGrandBuilding('mall', grandCtx.pairTileIds, actorIdx);
        } else if (picked === 'museum' && grandCtx.pairTileIds) {
          gb = this.game.buildGrandBuilding('museum', grandCtx.pairTileIds, actorIdx);
        } else if (picked === 'park' && grandCtx.tripleTileIds) {
          gb = this.game.buildGrandBuilding('park', grandCtx.tripleTileIds, actorIdx);
        } else if (picked === 'expand_park' && grandCtx.expandTileIds) {
          gb = this.game.buildGrandBuilding('park', grandCtx.expandTileIds, actorIdx, {
            expandFromGrandId: grandCtx.expandFromGrandId
          });
        }
        if (gb) {
          const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
          const cx = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gb.tileIds.length;
          const cy = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gb.tileIds.length;
          audioFx.playDate();
          audioFx.playBuild();
          this.renderer.triggerBuildPop(gb.id);
          this.renderer.spawnFloatingText(cx, cy, `${cfg.shortName}落成！`, '#FFD43B');
          this.renderer.spawnSparkles(cx, cy, '#FFD43B', 22);
          this.showToast(`整合連續地段完成！【${cfg.name}】盛大開幕！`);
        } else {
          this.showToast('條件或現金不足，無法興建大型建築！');
          return null;
        }
        this.game.shiftPendingStep();
        return null;
      }

      if (this.isOnline()) {
        const out = await this.online.dispatchAction('ownLandAction', { action });
        if (!out.ok) {
          this.showToast(out.error || '操作失敗，請重試！');
          return action === 'skip' ? { abort: true } : null;
        }
        const updatedTile = this.game.state.tiles[tile.id];
        if (action === 'upgrade') {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.hx, tile.hy, `Lv${updatedTile.level}!`, '#FFD43B');
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 16);
          this.showToast(`「${tile.name}」已升級為 Lv${updatedTile.level} ${BUILDING_STAGES[updatedTile.level].name}！`);
        } else if (action === 'factory') {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.x, tile.y, '觀光入股！', '#FFD43B');
          this.renderer.spawnSparkles(tile.x, tile.y, '#FFD43B', 14);
          this.showToast(`「${tile.name}」觀光入股完成！每日結算固定發股利。`);
        } else if (action === 'upgradeGrand' && grandCtx.existingGrand) {
          const gbNow = this.game.state.grandBuildings[grandCtx.existingGrand.id];
          if (gbNow) {
            const cfg = GRAND_BUILDINGS_CONFIG[gbNow.type];
            const cx = gbNow.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gbNow.tileIds.length;
            const cy = gbNow.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gbNow.tileIds.length;
            audioFx.playBuild();
            this.renderer.triggerBuildPop(gbNow.id);
            this.renderer.spawnFloatingText(cx, cy, `Lv${gbNow.level}!`, '#FFD43B');
            this.renderer.spawnSparkles(cx, cy, '#FFD43B', 18);
            this.showToast(`【${cfg.name}】已升級為 Lv${gbNow.level}！`);
          }
        } else if (action === 'expandPark') {
          audioFx.playDate();
          audioFx.playBuild();
          this.showToast('已擴建為 3 連地段終極地標【夢幻遊樂園】！');
        }
        return out;
      }

      if (action === 'upgrade') {
        if (this.game.upgradeLand(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.hx, tile.hy, `Lv${tile.level}!`, '#FFD43B');
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 16);
          this.showToast(`「${tile.name}」已升級為 Lv${tile.level} ${BUILDING_STAGES[tile.level].name}！`);
        }
      } else if (action === 'factory') {
        // P0 #1 保留既有 factory 分支與數值，概念解耦為不佔地「觀光入股（每日股利）」
        if (this.game.buildFactory(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.x, tile.y, '觀光入股！', '#FFD43B');
          this.renderer.spawnSparkles(tile.x, tile.y, '#FFD43B', 14);
          this.showToast(`「${tile.name}」觀光入股完成！每日結算固定發股利。`);
        } else {
          this.showToast('現金不足或已完成觀光入股！');
        }
      } else if (action === 'upgradeGrand' && grandCtx.existingGrand) {
        const gb = this.game.upgradeGrandBuilding(grandCtx.existingGrand.id, actorIdx);
        if (gb) {
          const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
          const cx = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gb.tileIds.length;
          const cy = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gb.tileIds.length;
          audioFx.playBuild();
          this.renderer.triggerBuildPop(gb.id);
          this.renderer.spawnFloatingText(cx, cy, `Lv${gb.level}!`, '#FFD43B');
          this.renderer.spawnSparkles(cx, cy, '#FFD43B', 18);
          this.showToast(`【${cfg.name}】已升級為 Lv${gb.level}！`);
        }
      } else if (action === 'expandPark' && grandCtx.canExpandToPark) {
        const gb = this.game.buildGrandBuilding('park', grandCtx.expandTileIds, actorIdx, {
          expandFromGrandId: grandCtx.expandFromGrandId
        });
        if (gb) {
          const cx = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hx, 0) / gb.tileIds.length;
          const cy = gb.tileIds.reduce((s, id) => s + this.game.state.tiles[id].hy, 0) / gb.tileIds.length;
          audioFx.playDate();
          audioFx.playBuild();
          this.renderer.triggerBuildPop(gb.id);
          this.renderer.spawnFloatingText(cx, cy, '遊樂園開幕！', '#FFD43B');
          this.renderer.spawnSparkles(cx, cy, '#FFD43B', 24);
          this.showToast('已擴建為 3 連地段終極地標【夢幻遊樂園】！');
        } else {
          this.showToast('現金不足，無法擴建夢幻遊樂園！');
        }
      }
      this.game.shiftPendingStep();
      return null;
    }

    if (step.kind === 'tollPaid') {
      const tile = this.game.state.tiles[step.tileId];
      if (this.game.state.pendingTurn?.quizState) {
        const qRes = await this.runTileQuizFlow(tile, actorIdx, false);
        if (qRes?.abort) return { abort: true };
        if (this.isOnline()) return qRes || null;
        this.game.shiftPendingStep();
        return null;
      }
      if (step.pay.usedPass) {
        audioFx.playCash();
        this.renderer.spawnFloatingText(tile.x, tile.y, '免過路費！', '#38A169');
        await this.showInfoDialog({
          title: `抵達 ${tile.name}`,
          sprite: this.assetSrcs.characters.tudigong,
          badge: step.pay.npcProtection ? '土地公保護' : '道具發動',
          badgeClass: 'badge-green',
          body: `這裡是 <strong>${escapeHtml(step.ownerName)}</strong> 的地產，${step.pay.npcProtection ? '土地公保護，' : '自動使用「免過路費卡」，'}省下 <strong>$${step.pay.originalToll.toLocaleString()}</strong>！`,
          yesText: '繼續玩'
        });
      } else {
        audioFx.playQuarrel();
        this.renderer.spawnFloatingText(tile.x, tile.y, `-$${step.pay.paid}`, '#FF6B6B');
        const venue = step.grandName ? `大型地標「${escapeHtml(step.grandName)}」` : `「${escapeHtml(step.stageName)}${step.hasFactory ? ' + 觀光入股' : ''}」`;
        const dateDiscHtml = step.pay?.dateDiscount
          ? `<div class="date-discount-pill">同格約會情侶優惠：${escapeHtml(step.ownerName)} 也在現場陪逛，過路費直接 5 折（省下 $${(step.pay.savedByDate || 0).toLocaleString()}）！</div>`
          : '';
        const goQuiz = await this.showConfirmDialog({
          title: `過路費・${tile.name}`,
          sprite: this.assetSrcs.characters.villain,
          badge: `${step.ownerName}的地`,
          badgeClass: 'badge-red',
          body: `
            <p>停在 <strong>${escapeHtml(step.ownerName)}</strong> 的${venue}，已支付過路費 <strong>$${step.pay.paid.toLocaleString()}</strong>（物價 ×${this.game.priceIndex.toFixed(1)}）。</p>
            ${dateDiscHtml}
            ${step.pay.withheld ? '<p>窮神扣留地產主的過路費收入。</p>' : ''}
            <p class="sub-hint">要不要順便挑戰景點問答賺回旅費？</p>
          `,
          yesText: '挑戰答題',
          noText: '認賠離開'
        });
        if (goQuiz) {
          const qRes = await this.runTileQuizFlow(tile, actorIdx, false);
          if (qRes?.abort) return { abort: true };
          if (this.isOnline()) return qRes || null;
        }
      }
      if (this.isOnline()) return this._ackOnlineStep();
      this.game.shiftPendingStep();
      return null;
    }
    return null;
  }

  /**
   * 景點 1-3 題答題流程（支援重載續答；線上模式由伺服器判分，前端絕不接觸正解）
   */
  async runTileQuizFlow(tile, playerIdx, returnToBuy = false) {
    let qs = this.game.state.pendingTurn?.quizState || null;
    const isOnline = this.isOnline();

    if (!qs) {
      const demoCount = isOnline
        ? (typeof tile.demoQuizCount === 'number' ? tile.demoQuizCount : 0)
        : (tile.quizzes?.length || 0);
      const customCount = this.game.isGuestView()
        ? 0
        : (this.game.state.customQuizzes[tile.id] || []).length;
      const availableTotal = demoCount + customCount;
      if (availableTotal === 0) return null;

      const countPick = await this.showModal({
        dismissable: false,
        html: `
          <div class="wood-header">
            <span class="modal-badge badge-gold">景點問答</span>
            <h3>${escapeHtml(tile.name)}・答題賺旅費</h3>
          </div>
          <div class="wood-body">
            <p>目前題庫共有 <strong>${availableTotal} 題</strong>${this.game.isGuestView() ? '' : '（自訂回憶題會優先出現）'}，想挑戰幾題？</p>
            <div class="quiz-count-row">
              ${[1, 2, 3]
                .filter((n) => n <= Math.max(1, availableTotal))
                .map((n) => `<button class="btn-wood-opt" data-val="${n}">${n} 題</button>`)
                .join('')}
            </div>
            <p class="sub-hint">${returnToBuy ? '答完後會自動回到購地視窗，讓你用賺到的旅費決定買不買！' : '每答對一題可獲得獎金與景點印章喔！'}</p>
          </div>
          <div class="wood-actions">
            <button class="btn-no" data-val="0">${returnToBuy ? '返回購地' : '先跳過'}</button>
          </div>
        `
      });
      const total = Number(countPick);
      if (!total) return null;

      if (isOnline) {
        const startOut = await this.online.dispatchAction('quizStart', { count: total });
        if (!startOut.ok) {
          this.showToast(startOut.error || '無法開始問答');
          return { abort: true };
        }
        qs = this.game.state.pendingTurn?.quizState;
        if (!qs) return null;
      } else {
        const allQ = this.game.getTileQuizzes(tile.id);
        qs = {
          tileId: tile.id,
          questions: allQ.slice(0, total).map(shuffleQuizOptionsLocal),
          index: 0,
          earnedTotal: 0,
          correctCount: 0,
          returnToBuy
        };
        this.game.setPendingQuizState(qs);
      }
    }

    while (qs.index < qs.questions.length) {
      const item = qs.questions[qs.index];
      const safePhoto = typeof item.photoUrl === 'string' && /^https:\/\/.+/i.test(item.photoUrl)
        ? escapeHtml(item.photoUrl)
        : '';
      const chosen = await this.showModal({
        dismissable: false,
        html: `
          <div class="wood-header">
            <span class="modal-badge badge-gold">第 ${qs.index + 1}/${qs.questions.length} 題</span>
            <h3>${escapeHtml(tile.name)}${item.isCustom ? '（回憶自訂）' : ''}</h3>
          </div>
          <div class="wood-body">
            ${safePhoto ? `<img class="quiz-photo" src="${safePhoto}" alt="景點回憶照片" referrerpolicy="no-referrer" />` : ''}
            <p class="quiz-q">${escapeHtml(item.q)}</p>
            <div class="quiz-options">
              ${item.options
                .map((opt, idx) => `<button class="btn-quiz-opt" data-val="${idx}">${['A', 'B', 'C', 'D'][idx] || idx + 1}. ${escapeHtml(opt)}</button>`)
                .join('')}
            </div>
          </div>
        `
      });

      let ok = false;
      let reward = 0;
      let fact = '';
      let correctOption = '';
      if (isOnline) {
        const ansOut = await this.online.dispatchAction('quizAnswer', { choiceIdx: Number(chosen) });
        if (!ansOut.ok) {
          this.showToast(ansOut.error || '答案提交失敗');
          return { abort: true };
        }
        const fb = ansOut.quizFeedback || this.game.state.pendingTurn?.quizState?.lastFeedback || {};
        ok = Boolean(fb.ok);
        reward = Number(fb.reward || 0);
        fact = fb.fact || '';
        correctOption = fb.correctOption || '';
        qs = this.game.state.pendingTurn?.quizState || qs;
      } else {
        ok = Number(chosen) === item.answer;
        reward = this.game.recordQuizReward(playerIdx, tile.id, item.reward || 450, ok);
        fact = item.fact || '';
        correctOption = item.options[item.answer];
        if (ok) {
          qs.correctCount += 1;
          qs.earnedTotal += reward;
        }
        qs.index += 1;
        this.game.setPendingQuizState(qs);
      }

      if (ok) audioFx.playQuizCorrect();
      else audioFx.playQuizWrong();

      const isLast = qs.index >= qs.questions.length;
      await this.showInfoDialog({
        title: ok ? '答對啦！賺進旅費' : '差一點點～',
        sprite: ok ? this.assetSrcs.characters.caishen : this.assetSrcs.characters.qiongshen,
        badge: ok ? `+$${reward}` : '小知識',
        badgeClass: ok ? 'badge-gold' : 'badge-blue',
        body: `<p>${escapeHtml(fact)}</p>${ok ? `<div class="effect-pill">獎金 +$${reward.toLocaleString()}・已蓋印章！</div>` : `<div class="effect-pill">正解：${escapeHtml(correctOption)}</div>`}`,
        yesText: isLast ? '看總結' : '下一題'
      });
    }

    // 明確顯示問答總結，並標示即將返回購地視窗
    await this.showInfoDialog({
      title: `${tile.name}・答題總結`,
      sprite: qs.correctCount > 0 ? this.assetSrcs.characters.caishen : this.assetSrcs.characters.tudigong,
      badge: `答對 ${qs.correctCount}/${qs.questions.length}`,
      badgeClass: 'badge-gold',
      body: `
        <div class="effect-pill">本次答題共賺得 +$${qs.earnedTotal.toLocaleString()}！</div>
        <p class="sub-hint">${qs.returnToBuy ? '接下來回到購地視窗，你可以決定要不要買下這塊地。' : '答題獎勵已入帳，繼續下一回合！'}</p>
      `,
      yesText: qs.returnToBuy ? '返回購地決定' : '完成'
    });

    if (isOnline) {
      const finOut = await this.online.dispatchAction('quizFinish');
      if (!finOut.ok) {
        this.showToast(finOut.error || '結束問答失敗');
        return { abort: true };
      }
      return finOut;
    }

    this.game.setPendingQuizState(null);
    return null;
  }

  // ── 專用彈窗 ──
  showBuyLandDialog(tile, actor, quizDone = false) {
    const purchaseCost = this.game.getLandPurchaseCost(tile, actor.id);
    const canBuy = actor.money >= purchaseCost;
    const region = this.game.getRegionMeta(tile.region);
    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-red">ON SALE</span>
          <h3>${tile.name}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          ${this.renderEmptyPlotArt()}
          <div class="dialog-copy">
            <div class="meta-line">${region.name} · 地價 <strong class="gold-num">$${purchaseCost.toLocaleString()}</strong></div>
            <p>${tile.desc}</p>
            <p class="sub-hint">${actor.name} 目前現金：<strong>$${actor.money.toLocaleString()}</strong>${quizDone ? '（已完成答題賺錢，請決定是否購買）' : ''}</p>
          </div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="buy" ${canBuy ? '' : 'disabled'}>買下土地</button>
          ${!quizDone ? `<button class="btn-sub" data-val="quiz">先答題賺錢</button>` : ''}
          <button class="btn-no" data-val="pass">暫不購買</button>
        </div>
      `
    });
  }

  showBuildUpgradeDialog(tile, actor, justBought) {
    const blocked = this.game.isNpcUpgradeBlocked(actor.id);
    const npcHint = blocked ? '<p class="sub-hint">瘟神附身：本回合暫停升級。</p>' : '';
    const grandCtx = this.game.getGrandBuildOptions(tile.id, actor.id);
    if (grandCtx.existingGrand) {
      const gb = grandCtx.existingGrand;
      const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
      const names = gb.tileIds.map((id) => this.game.state.tiles[id].shortName).join('＋');
      const upCost = this.game.getGrandUpgradeCost(gb.id);
      const facCost = this.game.getFactoryCost(tile);
      const canUp = !blocked && gb.level < cfg.maxLevel && actor.money >= upCost;
      const canFac = !tile.isFactory && actor.money >= facCost;
      const canExpand = !blocked && grandCtx.canExpandToPark && actor.money >= grandCtx.costs.expandPark;
      const expandNames = grandCtx.expandTileIds
        ? grandCtx.expandTileIds.map((id) => this.game.state.tiles[id].shortName).join('＋')
        : '';

      return this.showModal({
        dismissable: false,
        html: `
          <div class="wood-header">
            <span class="modal-badge badge-gold">大型地標</span>
            <h3>${cfg.name}（Lv${gb.level}/${cfg.maxLevel}）</h3>
            ${npcHint}
          </div>
          <div class="wood-body dialog-with-art">
            <img class="modal-building" src="${this.assetSrcs.specialBuildings[gb.type]}" alt="${cfg.name}" />
            <div class="dialog-copy">
              <div class="meta-line">整合景點：<strong>${names}</strong></div>
              <div class="meta-line">目前過路費：<strong class="gold-num">$${this.game.getTollAmount(tile).toLocaleString()}</strong>${tile.isFactory ? '（已觀光入股 ★）' : ''}</div>
              <p class="sub-hint">${cfg.desc}</p>
              ${!tile.isFactory ? `<p class="sub-hint">也可對此地段「觀光入股」（$${facCost.toLocaleString()}，不佔建築空間），每日領股利 $${FACTORY_CONFIG.dailyDividendBase} × 物價並享過路費 +${Math.round((FACTORY_CONFIG.tollBonusMult - 1) * 100)}%！</p>` : ''}
              ${gb.level < cfg.maxLevel
                ? `<div class="meta-line">升級至 Lv${gb.level + 1}：<strong>$${upCost.toLocaleString()}</strong></div>`
                : `<div class="meta-line">已達最高 <strong>Lv${cfg.maxLevel}</strong>！</div>`}
              ${grandCtx.canExpandToPark
                ? `<div class="grand-banner">✨ 相鄰地段可擴建為 3 連【夢幻遊樂園】（${expandNames}，需 $${grandCtx.costs.expandPark.toLocaleString()}）！</div>`
                : ''}
            </div>
          </div>
          <div class="wood-actions">
            ${gb.level < cfg.maxLevel ? `<button class="btn-yes" data-val="upgradeGrand" ${canUp ? '' : 'disabled'}>升級 Lv${gb.level + 1}</button>` : ''}
            ${!tile.isFactory ? `<button class="btn-sub" data-val="factory" ${canFac ? '' : 'disabled'}>觀光入股</button>` : ''}
            ${grandCtx.canExpandToPark ? `<button class="btn-sub" data-val="expandPark" ${canExpand ? '' : 'disabled'}>擴建遊樂園</button>` : ''}
            ${!justBought ? `<button class="btn-sub" data-val="quiz">景點答題</button>` : ''}
            <button class="btn-no" data-val="skip">先不用</button>
          </div>
        `
      });
    }

    const nextLv = tile.level + 1;
    const nextStage = BUILDING_STAGES[nextLv];
    const upCost = this.game.getLandUpgradeCost(tile);
    const facCost = this.game.getFactoryCost(tile);
    const previewIdx = Math.min(4, Math.max(0, nextLv - 1));
    const canUp = !blocked && tile.level < 5 && actor.money >= upCost;
    const canFac = !tile.isFactory && actor.money >= facCost;
    const canGrand = Boolean(grandCtx.pairTileIds || grandCtx.tripleTileIds || (!blocked && grandCtx.canExpandToPark));
    const previewSrc = this.assetSrcs.buildings[previewIdx];

    let grandHintHtml = '';
    if (grandCtx.tripleTileIds) {
      const names = grandCtx.tripleTileIds.map((id) => this.game.state.tiles[id].shortName).join('＋');
      grandHintHtml = `<div class="grand-banner">✨ 已持有連續 ${grandCtx.unmergedRun.length} 格地段！可整合「${names}」興建<strong>購物中心／博物館／夢幻遊樂園</strong>！</div>`;
    } else if (grandCtx.canExpandToPark) {
      const names = grandCtx.expandTileIds.map((id) => this.game.state.tiles[id].shortName).join('＋');
      grandHintHtml = `<div class="grand-banner">✨ 可與相鄰大型建築合併為 3 連<strong>夢幻遊樂園</strong>（${names}）！</div>`;
    } else if (grandCtx.pairTileIds) {
      const names = grandCtx.pairTileIds.map((id) => this.game.state.tiles[id].shortName).join('＋');
      grandHintHtml = `<div class="grand-banner">✨ 已持有連續 2 格地段！可整合「${names}」興建<strong>購物中心／歷史博物館</strong>！</div>`;
    }

    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">${justBought ? '買地成功' : '自家地產'}</span>
          <h3>${tile.name}（Lv${tile.level} ${BUILDING_STAGES[tile.level].name}）</h3>
        </div>
        <div class="wood-body dialog-with-art">
          <img class="modal-building" src="${previewSrc}" alt="建築預覽" />
          <div class="dialog-copy">
            ${tile.level < 5
              ? `<div class="meta-line">升級目標：<strong>Lv${nextLv} ${nextStage.name}</strong>（$${upCost.toLocaleString()}）</div>`
              : `<div class="meta-line">已達最高 <strong>Lv5 黃金摩天大樓</strong>！</div>`}
            ${npcHint}
            <div class="meta-line">目前過路費：$${this.game.getTollAmount(tile).toLocaleString()}${tile.isFactory ? '（已觀光入股 ★）' : ''}</div>
            ${!tile.isFactory ? `<p class="sub-hint">也可選擇「觀光入股」（$${facCost.toLocaleString()}，不佔建築空地），每日領股利 $${FACTORY_CONFIG.dailyDividendBase} × 物價並享過路費 +${Math.round((FACTORY_CONFIG.tollBonusMult - 1) * 100)}%！</p>` : ''}
            ${grandHintHtml}
          </div>
        </div>
        <div class="wood-actions">
          ${tile.level < 5 ? `<button class="btn-yes" data-val="upgrade" ${canUp ? '' : 'disabled'}>升級 Lv${nextLv}</button>` : ''}
          ${!tile.isFactory ? `<button class="btn-sub" data-val="factory" ${canFac ? '' : 'disabled'}>觀光入股</button>` : ''}
          ${canGrand ? `<button class="btn-grand" data-val="grand">蓋大型建築</button>` : ''}
          ${!justBought ? `<button class="btn-sub" data-val="quiz">景點答題</button>` : ''}
          <button class="btn-no" data-val="skip">先不用</button>
        </div>
      `
    });
  }

  showGrandBuildPickerDialog(tile, actor, grandCtx) {
    const pairNames = grandCtx.pairTileIds
      ? grandCtx.pairTileIds.map((id) => this.game.state.tiles[id].shortName).join('＋')
      : '';
    const canExpand = grandCtx.canExpandToPark && !this.game.isNpcUpgradeBlocked(actor.id);
    const tripleIds = grandCtx.tripleTileIds || (canExpand ? grandCtx.expandTileIds : null);
    const tripleNames = tripleIds
      ? tripleIds.map((id) => this.game.state.tiles[id].shortName).join('＋')
      : '';
    const isExpand = !grandCtx.tripleTileIds && canExpand;
    const parkCost = isExpand ? grandCtx.costs.expandPark : grandCtx.costs.park;

    const cards = [
      {
        val: 'mall',
        type: 'mall',
        reqLabel: '連續 2 格',
        enabled: Boolean(grandCtx.pairTileIds) && actor.money >= grandCtx.costs.mall,
        reason: !grandCtx.pairTileIds
          ? '需連續 2 格未合併地段'
          : actor.money < grandCtx.costs.mall
            ? '現金不足'
            : `整合：${pairNames}`,
        cost: grandCtx.costs.mall
      },
      {
        val: 'museum',
        type: 'museum',
        reqLabel: '連續 2 格',
        enabled: Boolean(grandCtx.pairTileIds) && actor.money >= grandCtx.costs.museum,
        reason: !grandCtx.pairTileIds
          ? '需連續 2 格未合併地段'
          : actor.money < grandCtx.costs.museum
            ? '現金不足'
            : `整合：${pairNames}`,
        cost: grandCtx.costs.museum
      },
      {
        val: isExpand ? 'expand_park' : 'park',
        type: 'park',
        reqLabel: isExpand ? '擴建 3 格' : '連續 3 格',
        enabled: Boolean(tripleIds) && actor.money >= parkCost,
        reason: !tripleIds
          ? '需連續 3 格地段'
          : actor.money < parkCost
            ? '現金不足'
            : `${isExpand ? '擴建' : '整合'}：${tripleNames}`,
        cost: parkCost
      }
    ];

    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">大型地標</span>
          <h3>興建特殊大型建築（現金 $${actor.money.toLocaleString()}）</h3>
        </div>
        <div class="wood-body">
          <div class="grand-picker-list">
            ${cards.map((c) => {
              const cfg = GRAND_BUILDINGS_CONFIG[c.type];
              return `
                <button class="grand-card" data-val="${c.val}" type="button" ${c.enabled ? '' : 'disabled'}>
                  <img src="${this.assetSrcs.specialBuildings[c.type]}" alt="${cfg.name}" />
                  <div class="grand-card-info">
                    <div class="grand-card-head">
                      <strong>${cfg.name}</strong>
                      <span class="grand-req-tag">${c.reqLabel}</span>
                    </div>
                    <p>${cfg.desc}</p>
                    <div class="grand-card-meta">
                      <span>${c.reason}</span>
                      ${c.cost > 0 ? `<strong class="gold-num">$${c.cost.toLocaleString()}</strong>` : ''}
                    </div>
                  </div>
                </button>`;
            }).join('')}
          </div>
        </div>
        <div class="wood-actions">
          <button class="btn-no" data-val="back">返回</button>
        </div>
      `
    });
  }

  showNewDayModal(info) {
    const hasGrand = info.grandCounts && (info.grandCounts[0] > 0 || info.grandCounts[1] > 0);
    const m0 = info.museumItems?.[0]?.length ? `（博物館研發：${info.museumItems[0].join('、')}）` : '';
    const m1 = info.museumItems?.[1]?.length ? `（博物館研發：${info.museumItems[1].join('、')}）` : '';
    return this.showInfoDialog({
      title: `換日！第 ${info.day} 天（${info.dateString}）`,
      sprite: this.assetSrcs.characters.tudigong,
      badge: '每日結算',
      badgeClass: 'badge-gold',
      body: `
        <p>雙人今日擲骰次數已恢復為 <strong>3/3 次</strong>！（物價指數 ×${info.prevPriceIndex.toFixed(1)} → ×${info.newPriceIndex.toFixed(1)}）</p>
        <div class="effect-pill">
          廖老師：${info.factoryCounts[0]} 筆觀光入股，股利 +$${info.dividends[0].toLocaleString()}<br/>
          冰冰：${info.factoryCounts[1]} 筆觀光入股，股利 +$${info.dividends[1].toLocaleString()}
        </div>
        ${hasGrand ? `
          <div class="effect-pill" style="margin-top:6px">
            大型地標收益：<br/>
            廖老師 ${info.grandCounts[0]} 座 +$${(info.grandRevenue?.[0] || 0).toLocaleString()} ${m0}<br/>
            冰冰 ${info.grandCounts[1]} 座 +$${(info.grandRevenue?.[1] || 0).toLocaleString()} ${m1}
          </div>
        ` : ''}
        ${info.lotteryDraw?.entries.some(Boolean) ? `<div class="effect-pill">基隆樂透 ${this.describeLotteryDraw(info.lotteryDraw)}</div>` : ''}
        <p class="sub-hint">${SEASON_CONFIG.localDayPolicy}｜${SEASON_CONFIG.onlineDayPolicy}</p>
      `,
      yesText: '開始新一天'
    });
  }

  showSeasonChampionModal(summary) {
    return this.showInfoDialog({
      title: `${summary.seasonName}・冠軍結算`,
      sprite: this.assetSrcs.characters.caishen,
      badge: '名人堂封存',
      badgeClass: 'badge-gold',
      body: `
        <p>恭喜 <strong>${summary.champion}</strong> 奪冠！（結算總資產 <strong>$${summary.netWorth.toLocaleString()}</strong>）</p>
        <div class="effect-pill">
          廖老師 $${summary.p0Worth.toLocaleString()} ｜ 冰冰 $${summary.p1Worth.toLocaleString()}
        </div>
        ${summary.stockValues ? `<p>其中股票市值：廖老師 $${summary.stockValues[0].toLocaleString()} ｜ 冰冰 $${summary.stockValues[1].toLocaleString()}</p>` : ''}
        <p class="sub-hint">已封存至名人堂並開啟「${summary.nextSeasonName}」！人物等級、經驗、印章、圖鑑與私人回憶皆永久保留。</p>
      `,
      yesText: '迎接新賽季'
    });
  }

  renderEmptyPlotArt() {
    return `
      <div class="empty-plot-art" aria-label="待售空地">
        <span class="empty-plot-sign">ON SALE</span>
        <small>待開發空地</small>
      </div>
    `;
  }

  openTileInspector(tile) {
    const owner = tile.owner !== null ? this.game.state.players[tile.owner] : null;
    const region = this.game.getRegionMeta(tile.region);
    const isGuest = this.game.isGuestView();
    const gb = this.game.getGrandBuildingForTile(tile.id);
    const gbCfg = gb ? GRAND_BUILDINGS_CONFIG[gb.type] : null;

    let artHtml;
    if (gb) {
      artHtml = `<img class="modal-building" src="${this.assetSrcs.specialBuildings[gb.type]}" alt="${gbCfg.name}" />`;
    } else if (tile.type === 'land' && tile.level === 0) {
      artHtml = this.renderEmptyPlotArt();
    } else if (tile.type === 'land') {
      const idx = Math.max(0, Math.min(4, (tile.level || 1) - 1));
      artHtml = `<img class="modal-building" src="${this.assetSrcs.buildings[idx]}" alt="${tile.name}" />`;
    } else {
      const cKey = tile.type === 'chance' ? 'tudigong' : tile.type === 'news' ? 'dog' : 'caishen';
      artHtml = `<img class="modal-char" src="${this.assetSrcs.characters[cKey]}" alt="${tile.name}" />`;
    }

    const badgeText = tile.type === 'land'
      ? (owner ? (gbCfg ? `${owner.name}・${gbCfg.shortName}` : owner.name) : 'ON SALE')
      : region.name;

    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge ${tile.type === 'land' && !owner ? 'badge-red' : 'badge-gold'}">
            ${badgeText}
          </span>
          <h3>#${tile.id} ${tile.name}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          ${artHtml}
          <div class="dialog-copy">
            <p>${tile.desc}</p>
            ${gb && gbCfg ? `
              <div class="grand-banner">
                <strong>${gbCfg.name}（Lv${gb.level}/${gbCfg.maxLevel}）</strong><br/>
                整合：${gb.tileIds.map((id) => this.game.state.tiles[id].shortName).join('＋')}<br/>
                <small>${gbCfg.desc}</small>
              </div>
            ` : ''}
            ${tile.type === 'land' ? `
              <div class="meta-line">地價：$${tile.price.toLocaleString()} · 目前：${gbCfg ? `${gbCfg.shortName} Lv${gb.level}` : `Lv${tile.level} ${BUILDING_STAGES[tile.level].name}`}${tile.isFactory ? '（已觀光入股 ★）' : ''}</div>
              <div class="meta-line">過路費：$${this.game.getTollAmount(tile).toLocaleString()}（${gbCfg ? '大型地標加乘' : region.bonusText}）</div>
              ${tile.isFactory ? `<div class="meta-line">觀光入股：每日股利 +$${FACTORY_CONFIG.dailyDividendBase} × 物價，過路費 +${Math.round((FACTORY_CONFIG.tollBonusMult - 1) * 100)}%</div>` : ''}
            ` : ''}
            ${(tile.photoQuizSlot || this.isOnline()) && tile.type === 'land' && !isGuest ? `
              <div class="private-slot">
                <strong>私人旅遊照片題位：</strong>${escapeHtml(tile.photoQuizSlot?.note || '支援新增雙人專屬照片回憶題（https:// 圖片連結）')}
                <div class="sub-hint">示範題：${typeof tile.demoQuizCount === 'number' ? tile.demoQuizCount : (tile.quizzes?.length || 0)} 題 · 自訂回憶題：${(this.game.state.customQuizzes[tile.id] || []).length} 題</div>
              </div>
            ` : ''}
          </div>
        </div>
        <div class="wood-actions">
          ${tile.type === 'land' && !isGuest ? `<button class="btn-sub" data-val="addquiz">新增自訂題</button>` : ''}
          <button class="btn-yes" data-val="close">關閉</button>
        </div>
      `
    }).then((val) => {
      if (val === 'addquiz' && !isGuest) this.openAddCustomQuizModal(tile);
    });
  }

  /**
   * 36 格景點表（P2 #9）：固定分頁篩選，點選任一景點立即定位鏡頭並開啟地塊檢視
   */
  openAttractionsModal() {
    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">36格總覽</span>
        <h3>台灣環島景點表（點選定位）</h3>
      </div>
      <div class="sticky-tabs">
        <div class="tab-bar">
          <button class="tab-btn active" data-filter="all">全部(36)</button>
          <button class="tab-btn" data-filter="sale">待售</button>
          <button class="tab-btn" data-filter="p0">廖老師</button>
          <button class="tab-btn" data-filter="p1">冰冰</button>
        </div>
      </div>
      <div class="wood-body">
        <div id="attr-list" class="attr-list"></div>
      </div>
      <div class="wood-actions">
        <button class="btn-yes" id="attr-close">關閉</button>
      </div>
    `;
    const listEl = document.getElementById('attr-list');
    const render = (filter) => {
      const tiles = this.game.state.tiles.filter((t) => {
        if (filter === 'sale') return t.type === 'land' && t.owner === null;
        if (filter === 'p0') return t.owner === 0;
        if (filter === 'p1') return t.owner === 1;
        return true;
      });
      listEl.innerHTML = tiles.length
        ? tiles.map((t) => {
            const owner = t.owner !== null ? this.game.state.players[t.owner] : null;
            const gb = this.game.getGrandBuildingForTile(t.id);
            const gbCfg = gb ? GRAND_BUILDINGS_CONFIG[gb.type] : null;
            const tagCls = t.type !== 'land' ? 'sp' : owner ? (t.owner === 0 ? 'p0' : 'p1') : 'sale';
            const tagTxt = t.type !== 'land'
              ? (t.type === 'start' ? '起點' : t.type === 'chance' ? '機會' : '新聞')
              : owner
                ? (gbCfg ? `${owner.shortName} ${gbCfg.shortName}L${gb.level}${t.isFactory ? '★' : ''}` : `${owner.shortName} Lv${t.level}${t.isFactory ? '★' : ''}`)
                : 'ON SALE';
            const meta = t.type === 'land'
              ? (owner ? `過路費 $${this.game.getTollAmount(t)}` : `地價 $${t.price.toLocaleString()}`)
              : (t.type === 'start'
                  ? '廖順時針 ↻、冰逆時針 ↺ · 經過 +$2,000'
                  : (t.desc.length > 22 ? `${t.desc.slice(0, 22)}…` : t.desc));
            return `
              <button class="attr-row" data-tid="${t.id}" type="button">
                <div class="attr-left">
                  <span class="attr-num">${t.id}</span>
                  <div>
                    <div class="attr-name">${t.name}</div>
                    <div class="attr-meta">${meta}</div>
                  </div>
                </div>
                <span class="attr-tag ${tagCls}">${tagTxt}</span>
              </button>`;
          }).join('')
        : `<p class="sub-hint">目前沒有符合篩選條件的景點。</p>`;

      listEl.querySelectorAll('.attr-row').forEach((row) => {
        row.onclick = () => {
          const id = Number(row.dataset.tid);
          const tile = this.game.state.tiles[id];
          this.closeModal();
          this.renderer.focusTile(id);
          this.updateHUD();
          this.showToast(`已定位至 #${tile.id} ${tile.name}`);
          setTimeout(() => this.openTileInspector(tile), 220);
        };
      });
    };
    render('all');
    this.el.modalBox.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        this.el.modalBox.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        render(btn.dataset.filter);
      };
    });
    document.getElementById('attr-close').onclick = () => this.closeModal();
  }

  /**
   * 旅行回憶入口（P3 #17）：分流示範題與自訂回憶題，提供已建立題目管理／刪除與新增介面（訪客不可見私人內容）
   */
  openMemoriesModal(defaultTab = null) {
    const isGuest = this.game.isGuestView();
    if (isGuest) this._importStagingDraft = null;
    const lands = this.game.state.tiles.filter((t) => t.type === 'land');
    const allCustomEntries = [];
    for (const t of lands) {
      const list = Array.isArray(this.game.state.customQuizzes[t.id]) ? this.game.state.customQuizzes[t.id] : [];
      list.forEach((item, idx) => {
        allCustomEntries.push({
          tile: t,
          item,
          quizId: item.id || `idx_${idx}`
        });
      });
    }
    const totalCustom = allCustomEntries.length;
    const activeTab = defaultTab || (totalCustom > 0 ? 'manage' : 'add');

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-pink">旅行回憶</span>
        <h3>相簿照片題與自訂問答管理</h3>
      </div>
      ${!isGuest ? `
        <div class="sticky-tabs">
          <div class="tab-bar">
            <button class="tab-btn ${activeTab === 'manage' ? 'active' : ''}" data-mem-tab="manage" type="button">已建立(${totalCustom})</button>
            <button class="tab-btn ${activeTab === 'add' ? 'active' : ''}" data-mem-tab="add" type="button">新增題目(${lands.length})</button>
            <button class="tab-btn ${activeTab === 'import' ? 'active' : ''}" data-mem-tab="import" type="button">相簿匯入</button>
          </div>
        </div>
      ` : ''}
      <div class="wood-body" id="mem-body"></div>
      <div class="wood-actions">
        <button class="btn-yes" id="mem-close" type="button">關閉</button>
      </div>
    `;

    const bodyEl = document.getElementById('mem-body');
    const renderTab = (tab) => {
      if (isGuest) {
        bodyEl.innerHTML = `<div class="private-slot">訪客模式已隱藏私人旅遊照片題與自訂題庫，僅認領後的雙人玩家可見。</div>`;
        return;
      }

      if (tab === 'manage') {
        if (allCustomEntries.length === 0) {
          bodyEl.innerHTML = `
            <div class="private-slot">目前還沒有自訂回憶題！切到「新增題目」單筆建立，或切到「相簿匯入」批次匯入 Google 相簿旅遊照片。</div>
            <div class="inline-btns">
              <button class="btn-sub" id="mem-jump-add" type="button">前往新增題目</button>
              <button class="btn-wood-opt" id="mem-jump-imp" type="button">相簿批次匯入</button>
            </div>
          `;
          document.getElementById('mem-jump-add')?.addEventListener('click', () => this.openMemoriesModal('add'));
          document.getElementById('mem-jump-imp')?.addEventListener('click', () => this.openMemoriesModal('import'));
          return;
        }
        bodyEl.innerHTML = `
          <div class="mem-quiz-list">
            ${allCustomEntries.map(({ tile, item, quizId }) => {
              const rawPhoto = typeof item.photoUrl === 'string' && /^https:\/\/.+/i.test(item.photoUrl) ? item.photoUrl : '';
              const safePhoto = rawPhoto ? escapeHtml(rawPhoto) : '';
              const optLen = Array.isArray(item.options) ? item.options.length : 0;
              return `
                <div class="mem-quiz-card">
                  <div class="mem-quiz-head">
                    <div class="mem-quiz-meta">
                      <span class="mem-tile-chip">#${tile.id} ${escapeHtml(tile.shortName)}</span>
                      ${safePhoto ? `<span class="mem-photo-tag">含照片</span>` : ''}
                      <span class="mem-opt-count">${optLen} 選項</span>
                    </div>
                    <div class="mem-quiz-actions">
                      <button class="mem-edit-btn" data-edit-tid="${tile.id}" data-edit-qid="${escapeHtml(quizId)}" type="button">編輯</button>
                      <button class="mem-del-btn" data-del-tid="${tile.id}" data-del-qid="${escapeHtml(quizId)}" type="button">刪除</button>
                    </div>
                  </div>
                  <div class="mem-quiz-body">
                    ${safePhoto ? `<img class="mem-quiz-thumb" src="${safePhoto}" data-lb-url="${safePhoto}" data-lb-cap="${escapeHtml(tile.shortName)}" alt="照片縮圖" referrerpolicy="no-referrer" loading="lazy" />` : ''}
                    <p class="mem-quiz-q">${escapeHtml(item.q)}</p>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <p class="sub-hint" style="margin-top:8px">點縮圖可放大預覽；答題時系統會自動隨機打亂選項順序，正解僅保存於後端不洩漏給訪客。</p>
        `;

        bodyEl.querySelectorAll('.mem-quiz-thumb').forEach((img) => {
          img.onclick = () => {
            this.openPhotoLightboxModal(img.dataset.lbUrl, img.dataset.lbCap, () => this.openMemoriesModal('manage'));
          };
          img.onerror = () => {
            img.style.opacity = '0.35';
            img.title = '圖片暫時無法載入';
          };
        });

        bodyEl.querySelectorAll('.mem-edit-btn').forEach((btn) => {
          btn.onclick = async () => {
            const tileId = Number(btn.dataset.editTid);
            const quizId = btn.dataset.editQid;
            const tile = this.game.state.tiles[tileId];
            if (!tile) return;

            let existing = null;
            if (this.isOnline()) {
              btn.disabled = true;
              const prevTxt = btn.textContent;
              btn.textContent = '載入…';
              const res = await this.online.fetchCustomQuizDetail(tileId, quizId);
              btn.disabled = false;
              btn.textContent = prevTxt;
              if (!res.ok || !res.quiz) {
                this.showToast(res.error || '無法載入題目內容');
                return;
              }
              existing = res.quiz;
            } else {
              const list = this.game.state.customQuizzes[tileId] || [];
              existing = list.find((it, i) => (it.id || `idx_${i}`) === quizId) || null;
              if (!existing) {
                this.showToast('找不到要編輯的題目');
                return;
              }
            }
            this.openCustomQuizEditorModal({ tile, mode: 'edit', existing, returnToManage: true });
          };
        });

        bodyEl.querySelectorAll('.mem-del-btn').forEach((btn) => {
          btn.onclick = async () => {
            const tileId = Number(btn.dataset.delTid);
            const quizId = btn.dataset.delQid;
            const tile = this.game.state.tiles[tileId];
            const confirmed = await this.showConfirmDialog({
              title: '刪除回憶題',
              badge: '題庫管理',
              badgeClass: 'badge-red',
              body: `<p>確定要刪除「<strong>${escapeHtml(tile?.name || '')}</strong>」的這道自訂回憶題嗎？刪除後無法復原。</p>`,
              yesText: '確認刪除',
              noText: '取消'
            });
            if (!confirmed) {
              this.openMemoriesModal('manage');
              return;
            }
            if (this.isOnline()) {
              const out = await this.online.dispatchAction('deleteCustomQuiz', { tileId, quizId });
              this.showToast(out.ok ? '已刪除該道回憶題' : (out.error || '刪除失敗'));
            } else {
              const ok = this.game.deleteCustomQuiz(tileId, quizId);
              this.showToast(ok ? '已刪除該道回憶題' : '找不到要刪除的題目');
            }
            this.openMemoriesModal('manage');
          };
        });
        return;
      }

      if (tab === 'import') {
        this._renderAlbumImportTab(bodyEl, lands);
        return;
      }

      bodyEl.innerHTML = `
        <p>已預留 <strong>${lands.length} 個景點</strong> 的旅遊照片題位，目前共有 <strong>${totalCustom} 題</strong> 雙人自訂回憶題。</p>
        <div class="attr-list">
          ${lands.map((t) => {
            const cCount = (this.game.state.customQuizzes[t.id] || []).length;
            const dCount = typeof t.demoQuizCount === 'number' ? t.demoQuizCount : (t.quizzes?.length || 0);
            return `
              <button class="attr-row" data-mem-tid="${t.id}" type="button">
                <div class="attr-left">
                  <span class="attr-num">${t.id}</span>
                  <div>
                    <div class="attr-name">${escapeHtml(t.name)}</div>
                    <div class="attr-meta">示範題 ${dCount} 題 · 自訂回憶 ${cCount} 題</div>
                  </div>
                </div>
                <span class="attr-tag p0">新增題</span>
              </button>`;
          }).join('')}
        </div>
        <p class="sub-hint">線上模式支援填入 https:// 照片網址並即時預覽，正解僅保存於後端不洩漏給訪客。</p>
      `;
      bodyEl.querySelectorAll('[data-mem-tid]').forEach((b) => {
        b.onclick = () => {
          const tile = this.game.state.tiles[Number(b.dataset.memTid)];
          this.openCustomQuizEditorModal({ tile, mode: 'add', returnToManage: true });
        };
      });
    };

    renderTab(activeTab);
    this.el.modalBox.querySelectorAll('[data-mem-tab]').forEach((btn) => {
      btn.onclick = () => {
        this.el.modalBox.querySelectorAll('[data-mem-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderTab(btn.dataset.memTab);
      };
    });
    document.getElementById('mem-close').onclick = () => this.closeModal();
  }

  _matchLandTileByName(rawName, lands) {
    if (!rawName || typeof rawName !== 'string') return null;
    const key = rawName.trim().toLowerCase();
    if (!key) return null;
    const exactId = Number(key.replace(/^#/, ''));
    if (Number.isInteger(exactId) && lands.some((t) => t.id === exactId)) return exactId;
    const found = lands.find(
      (t) =>
        t.name.toLowerCase() === key ||
        t.shortName.toLowerCase() === key ||
        t.name.toLowerCase().includes(key) ||
        t.shortName.toLowerCase().includes(key)
    );
    return found ? found.id : null;
  }

  _renderAlbumImportTab(bodyEl, lands) {
    const isOnline = this.isOnline();
    const canFetchAlbum = Boolean(this.online?.canParseGooglePhotosAlbum?.());
    const serverAiReady = Boolean(this.online?.aiServerKeyConfigured);
    const pwPhotoUrlRe = /^https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{30,}(=[A-Za-z0-9_-]{1,40})?$/;
    const lockedLocationSources = new Set([
      'exif_gps',
      'album_gps',
      'photo_page_gps',
      'local_exif_gps',
      'local_exif_day',
      'day_bulk',
      'manual'
    ]);

    const readAiKey = () => {
      try { return (localStorage.getItem(AI_KEY_STORAGE) || '').trim(); } catch (_) { return ''; }
    };
    const saveAiKey = (val) => {
      try {
        const clean = (val || '').trim();
        if (clean) localStorage.setItem(AI_KEY_STORAGE, clean);
        else localStorage.removeItem(AI_KEY_STORAGE);
        return true;
      } catch (_) {
        return false;
      }
    };

    const tileOptionsHtml = (selectedId, allowEmpty = true, emptyLabel = '— 請選擇景點 —') => {
      const head = allowEmpty
        ? `<option value="" ${!Number.isInteger(selectedId) ? 'selected' : ''}>${escapeHtml(emptyLabel)}</option>`
        : '';
      return (
        head +
        lands
          .map(
            (t) =>
              `<option value="${t.id}" ${t.id === selectedId ? 'selected' : ''}>#${t.id} ${escapeHtml(t.shortName)}</option>`
          )
          .join('')
      );
    };

    const buildDefaultQ = (tileId, takenDate) => {
      const tObj = Number.isInteger(tileId) ? this.game.state.tiles[tileId] : null;
      if (tObj && takenDate) return `這張「${tObj.shortName}」（${takenDate}）回憶照中，我們當時在做什麼？`;
      if (tObj) return `這張「${tObj.shortName}」回憶照中，我們當時在做什麼？`;
      if (takenDate) return `這張 ${takenDate} 拍的回憶照中，我們當時在做什麼？`;
      return '這張回憶照中，我們當時在做什麼？';
    };

    const isAutoDefaultQ = (q) =>
      !q ||
      /^這張(「[^」]+」)?(（\d{4}\/\d{2}\/\d{2}）|\s*\d{4}\/\d{2}\/\d{2}\s*拍的)?回憶照中，我們當時在做什麼？$/.test(q);

    const buildMonthDistractors = (takenDate) => {
      const m = typeof takenDate === 'string' && takenDate.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
      if (!m) return null;
      const baseYear = Number(m[1]);
      const baseMonth = Number(m[2]); // 1..12
      const fmt = (y, mo) => `${y}年${mo}月`;
      const shift = (delta) => {
        const idx = baseYear * 12 + (baseMonth - 1) + delta;
        return { y: Math.floor(idx / 12), mo: (idx % 12) + 1 };
      };
      const correct = fmt(baseYear, baseMonth);
      const d1 = shift(-2);
      const d2 = shift(3);
      return {
        correct,
        wrong1: fmt(d1.y, d1.mo),
        wrong2: fmt(d2.y, d2.mo)
      };
    };

    const applyQuestionObjToItem = (item, qObj) => {
      if (!qObj) return;
      const opts = Array.isArray(qObj.options) ? qObj.options : [];
      item.q = qObj.q || item.q;
      item.a = opts[0] || '';
      item.b = opts[1] || '';
      item.c = opts[2] || '';
      item.d = opts[3] || '';
      if (typeof qObj.fact === 'string' && qObj.fact.trim()) {
        item.fact = qObj.fact.trim();
      }
    };

    const draft = this._importStagingDraft;
    let staged = Array.isArray(draft?.staged) ? draft.staged : [];
    let albumLabel = draft?.albumLabel || '';
    let suggestedTileId = Number.isInteger(draft?.suggestedTileId) ? draft.suggestedTileId : null;
    let fromAlbumFetch = Boolean(draft?.fromAlbumFetch);
    let groupByDate = typeof draft?.groupByDate === 'boolean'
      ? draft.groupByDate
      : staged.some((s) => Boolean(s.takenDate));
    let aiRunning = false;
    const savedAlbumUrl = draft?.albumUrl || '';
    const savedPasteText = draft?.pasteText || '';

    const syncDraft = () => {
      this._importStagingDraft = {
        staged,
        albumLabel,
        suggestedTileId,
        fromAlbumFetch,
        groupByDate,
        albumUrl: document.getElementById('imp-album-url')?.value ?? savedAlbumUrl,
        pasteText: document.getElementById('imp-paste-area')?.value ?? savedPasteText
      };
    };

    let fetchHint = '';
    if (canFetchAlbum && isOnline) {
      fetchHint = '請確認相簿已開啟「連結分享」（唯讀解析公開照片）。想自動偵測每張地點，可開啟「分享相片位置資訊」、用原圖/ZIP 本機補 GPS，或啟用上方 AI 看圖。';
    } else if (canFetchAlbum && !isOnline) {
      fetchHint = '試玩模式已開放讀取 Google 相簿公開分享連結！解析後的題目會儲存在本機試玩進度中，不會影響線上正式局。';
    } else {
      fetchHint = '離線單檔無法連線讀取分享連結；請用線上版網址（同機試玩也支援）或改用下方方法 B 手動貼上網址。';
    }

    const storedAiKey = readAiKey();

    bodyEl.innerHTML = `
      <div class="imp-section">
        <div class="imp-section-title">方法 A：貼上 Google 相簿分享連結（唯讀讀取）</div>
        <div class="imp-url-row">
          <input id="imp-album-url" class="form-inp" type="url" value="${escapeHtml(savedAlbumUrl)}" placeholder="https://photos.app.goo.gl/..." ${canFetchAlbum ? '' : 'disabled'} />
          <button id="imp-fetch-btn" class="btn-sub" type="button" ${canFetchAlbum ? '' : 'disabled'}>讀取相簿照片</button>
        </div>
        <p class="sub-hint" style="margin-top:5px">${fetchHint}</p>
      </div>

      <div class="imp-ai-box">
        <div class="imp-ai-head">
          <span>🤖 AI 看圖辨地點＋出題</span>
          ${serverAiReady
            ? `<span class="imp-pill imp-loc-gps">已由伺服器啟用（免填金鑰）</span>`
            : `<a class="imp-ai-link" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">免費申請金鑰 ↗</a>`
          }
        </div>
        ${serverAiReady ? '' : `
          <div class="imp-ai-row">
            <input id="imp-ai-key" class="form-inp" type="password" value="${escapeHtml(storedAiKey)}" placeholder="貼上 Gemini API 金鑰（僅存本機瀏覽器）" autocomplete="off" spellcheck="false" />
            <button id="imp-ai-key-save" class="btn-wood-opt" type="button">儲存</button>
            <button id="imp-ai-key-clear" class="btn-wood-opt" type="button">清除</button>
          </div>
          <p id="imp-ai-key-status" class="sub-hint" style="margin-top:4px">${storedAiKey ? '✅ 本機已儲存金鑰（僅於按 AI 分析時傳送，絕不寫入遊戲紀錄）。' : '未填金鑰也能手動整理、日期分群與本機原圖/ZIP 補 GPS。'}</p>
        `}
      </div>

      <div class="imp-section">
        <div class="imp-section-title">方法 B：手動貼上照片網址／文字清單（線上與本機皆可用）</div>
        <textarea id="imp-paste-area" class="imp-textarea" placeholder="每行貼一筆 https:// 照片網址&#10;或使用 | 分隔批次格式：&#10;九份老街|https://...|我們吃了什麼？|芋圓|豆花|愛玉|海景超美">${escapeHtml(savedPasteText)}</textarea>
        <div class="inline-btns">
          <button id="imp-parse-btn" class="btn-wood-opt" type="button">解析清單</button>
        </div>
      </div>

      <div id="imp-staging-wrap"></div>
    `;

    document.getElementById('imp-album-url')?.addEventListener('input', syncDraft);
    document.getElementById('imp-paste-area')?.addEventListener('input', syncDraft);

    const keyStatusEl = document.getElementById('imp-ai-key-status');
    document.getElementById('imp-ai-key-save')?.addEventListener('click', () => {
      const val = (document.getElementById('imp-ai-key')?.value || '').trim();
      if (!val) {
        this.showToast('請先輸入 Gemini API 金鑰再儲存');
        return;
      }
      if (val.length < 15 || !/^[\x21-\x7e]+$/.test(val)) {
        this.showToast('金鑰格式看起來不正確，請確認沒有空白或換行');
        return;
      }
      if (saveAiKey(val)) {
        if (keyStatusEl) keyStatusEl.textContent = '✅ 本機已儲存金鑰（僅於按 AI 分析時傳送，絕不寫入遊戲紀錄）。';
        this.showToast('已儲存 AI 金鑰於本機瀏覽器');
      } else {
        this.showToast('瀏覽器無法寫入本機儲存空間');
      }
    });
    document.getElementById('imp-ai-key-clear')?.addEventListener('click', () => {
      saveAiKey('');
      const inp = document.getElementById('imp-ai-key');
      if (inp) inp.value = '';
      if (keyStatusEl) keyStatusEl.textContent = '已清除本機金鑰。未填金鑰仍可使用日期分群與本機原圖/ZIP 補 GPS。';
      this.showToast('已清除本機 AI 金鑰');
    });

    const stagingWrap = document.getElementById('imp-staging-wrap');

    const renderLocationBadge = (item) => {
      const src = item.locationSource || (Number.isInteger(item.tileId) ? 'manual' : 'none');
      if (src === 'exif_gps' || src === 'album_gps' || src === 'photo_page_gps') {
        const dist = typeof item.distanceKm === 'number' ? ` 約 ${item.distanceKm} km` : '';
        return `<span class="imp-pill imp-loc-gps">📍 GPS${dist}</span>`;
      }
      if (src === 'local_exif_gps') {
        const dist = typeof item.distanceKm === 'number' ? ` 約 ${item.distanceKm} km` : '';
        return `<span class="imp-pill imp-loc-gps">📍 原圖 GPS${dist}</span>`;
      }
      if (src === 'local_exif_day') {
        const label = item.locationLabel ? `（${escapeHtml(item.locationLabel)}）` : '';
        return `<span class="imp-pill imp-loc-gps">📍 原圖同日 GPS${label}</span>`;
      }
      if (src === 'ai_vision') {
        const confTxt = item.aiConfidence === 'high' ? '高信心' : '中信心';
        const tip = item.aiReason ? ` title="${escapeHtml(item.aiReason)}"` : '';
        return `<span class="imp-pill imp-loc-ai"${tip}>🤖 AI 辨識（${confTxt}）</span>`;
      }
      if (src === 'day_bulk') {
        const label = item.locationLabel ? `（${escapeHtml(item.locationLabel)}）` : '';
        return `<span class="imp-pill imp-loc-text">📅 整天套用${label}</span>`;
      }
      if (src === 'text_match' || src === 'album_title') {
        const label = item.locationLabel ? `（${escapeHtml(item.locationLabel)}）` : '';
        return `<span class="imp-pill imp-loc-text">📍 地名比對${label}</span>`;
      }
      if (src === 'overseas_gps') {
        const label = item.locationLabel ? `（${escapeHtml(item.locationLabel)}）` : '';
        return `<span class="imp-pill imp-loc-overseas">✈️ 海外拍攝${label}</span>`;
      }
      if (!Number.isInteger(item.tileId)) {
        return `<span class="imp-pill imp-loc-miss">⚠️ 未偵測到地點，請選景點</span>`;
      }
      return '';
    };

    const getEffectiveAiKey = () => {
      if (serverAiReady) return '';
      const typed = (document.getElementById('imp-ai-key')?.value || '').trim();
      return typed || readAiKey();
    };

    const applyAiResultToItem = (item, r) => {
      if (!r || !r.ok) return;
      item.aiReason = r.locationReason || '';
      item.aiSummary = r.sceneSummary || '';
      const isLocLocked = lockedLocationSources.has(item.locationSource) && Number.isInteger(item.tileId);
      if (!isLocLocked && Number.isInteger(r.suggestedTileId)) {
        item.tileId = r.suggestedTileId;
        item.locationSource = 'ai_vision';
        item.aiConfidence = r.locationConfidence === 'high' ? 'high' : 'medium';
        item.locationLabel = this.game.state.tiles[r.suggestedTileId]?.shortName || '';
      } else if (!isLocLocked && !Number.isInteger(item.tileId)) {
        item.aiConfidence = 'none';
      }
      if (Array.isArray(r.questions) && r.questions.length > 0) {
        const prev = Array.isArray(item.aiQuestions) ? item.aiQuestions : [];
        const seenQ = new Set(prev.map((q) => q.q));
        const merged = [...prev];
        let firstNewIdx = -1;
        for (const qObj of r.questions) {
          if (!qObj || !qObj.q || seenQ.has(qObj.q)) continue;
          seenQ.add(qObj.q);
          if (firstNewIdx < 0) firstNewIdx = merged.length;
          merged.push(qObj);
        }
        item.aiQuestions = merged.slice(-6);
        if (firstNewIdx >= 0 && firstNewIdx < item.aiQuestions.length) {
          item.aiQIndex = Math.min(firstNewIdx, item.aiQuestions.length - 1);
        } else {
          item.aiQIndex = 0;
        }
        applyQuestionObjToItem(item, item.aiQuestions[item.aiQIndex]);
      }
    };

    const renderCardHtml = (item, idx) => {
      const aiQs = Array.isArray(item.aiQuestions) ? item.aiQuestions : [];
      const aiIdx = Number.isInteger(item.aiQIndex) && aiQs.length ? (item.aiQIndex % aiQs.length) : 0;
      const canAiFetch = canFetchAlbum && Boolean(item.photoUrl) && pwPhotoUrlRe.test(item.photoUrl);
      const aiBtnLabel = aiQs.length > 1
        ? `🔄 換一題 (${aiIdx + 1}/${aiQs.length})`
        : aiQs.length === 1
          ? '🔄 AI 再出一題'
          : '✨ AI 出題';
      const aiNote = item.aiReason && (!Number.isInteger(item.tileId) || item.locationSource === 'ai_vision')
        ? `<div class="imp-ai-note">AI：${escapeHtml(item.aiReason)}</div>`
        : '';

      return `
        <div class="imp-item-card" data-imp-idx="${idx}">
          <div class="imp-item-head">
            <input class="imp-item-check" type="checkbox" data-f="checked" ${item.checked ? 'checked' : ''} />
            ${item.thumbUrl ? `<img class="imp-item-thumb" src="${escapeHtml(item.thumbUrl)}" data-lb-url="${escapeHtml(item.photoUrl)}" alt="照片 ${idx + 1}" referrerpolicy="no-referrer" loading="lazy" />` : ''}
            <div class="imp-item-head-meta">
              <select class="form-inp ${Number.isInteger(item.tileId) ? '' : 'is-unset'}" data-f="tileId">${tileOptionsHtml(item.tileId, true)}</select>
              <input class="form-inp" data-f="q" maxlength="240" value="${escapeHtml(item.q)}" placeholder="題目內容（必填）" />
            </div>
          </div>
          <div class="imp-meta-row">
            ${item.takenDate ? `<span class="imp-pill">📅 ${escapeHtml(item.takenDate)}</span>` : ''}
            ${renderLocationBadge(item)}
          </div>
          ${aiNote}
          <div class="imp-tpl-row">
            ${canAiFetch || aiQs.length > 0 ? `<button class="imp-tpl-btn is-ai" data-ai-card="${idx}" type="button">${aiBtnLabel}</button>` : ''}
            ${canAiFetch && aiQs.length > 1 ? `<button class="imp-tpl-btn" data-ai-regen="${idx}" type="button">✨ AI 重產</button>` : ''}
            <button class="imp-tpl-btn" data-tpl="clothes" type="button">👕 衣服顏色</button>
            ${item.takenDate ? `<button class="imp-tpl-btn" data-tpl="date" type="button">📅 什麼時候</button>` : ''}
            <button class="imp-tpl-btn" data-tpl="activity" type="button">📍 當時在做什麼</button>
          </div>
          <div class="imp-item-grid">
            <input class="form-inp" data-f="a" maxlength="120" value="${escapeHtml(item.a || '')}" placeholder="選項 A 正解（必填）" />
            <input class="form-inp" data-f="b" maxlength="120" value="${escapeHtml(item.b || '')}" placeholder="選項 B 干擾（必填）" />
            <input class="form-inp" data-f="c" maxlength="120" value="${escapeHtml(item.c || '')}" placeholder="選項 C（選填）" />
            <input class="form-inp" data-f="d" maxlength="120" value="${escapeHtml(item.d || '')}" placeholder="選項 D（選填）" />
            <input class="form-inp imp-span-2" data-f="fact" maxlength="260" value="${escapeHtml(item.fact || '')}" placeholder="小知識／回憶說明（選填）" />
          </div>
        </div>
      `;
    };

    const runAiForIndices = async (targetIndices, { forceRegen = false, statusPrefix = 'AI 分析中' } = {}) => {
      if (aiRunning) return;
      if (!this.online?.analyzePhotosWithAi || !canFetchAlbum) {
        this.showToast('目前環境不支援 AI 看圖分析');
        return;
      }
      const apiKey = getEffectiveAiKey();
      if (!serverAiReady && !apiKey) {
        document.getElementById('imp-ai-key')?.focus();
        this.showToast('請先在上方填入 Gemini API 金鑰');
        return;
      }
      const valid = targetIndices.filter((idx) => {
        const it = staged[idx];
        return it && it.photoUrl && pwPhotoUrlRe.test(it.photoUrl);
      });
      if (valid.length === 0) {
        this.showToast('目前沒有可交給 AI 的 Google 相簿照片連結');
        return;
      }
      aiRunning = true;
      const runBtn = document.getElementById('imp-ai-run-btn');
      const progressEl = document.getElementById('imp-ai-progress');
      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = 'AI 分析中…';
      }
      let okCount = 0;
      let failCount = 0;
      let abortedMsg = '';
      try {
        for (let start = 0; start < valid.length; start += 4) {
          const batchIndices = valid.slice(start, start + 4);
          if (progressEl) {
            progressEl.hidden = false;
            progressEl.textContent = `${statusPrefix} ${Math.min(start + batchIndices.length, valid.length)} / ${valid.length} 張…`;
          }
          const items = batchIndices.map((idx) => {
            const it = staged[idx];
            const isLocLocked = lockedLocationSources.has(it.locationSource) && Number.isInteger(it.tileId);
            const avoidQuestions = forceRegen && Array.isArray(it.aiQuestions)
              ? it.aiQuestions.map((q) => q.q).slice(-4)
              : [];
            return {
              id: String(idx),
              photoUrl: it.photoUrl,
              takenDate: it.takenDate || '',
              knownTileId: isLocLocked ? it.tileId : null,
              knownLocationHint: it.locationLabel && it.locationSource === 'text_match' ? it.locationLabel : '',
              avoidQuestions
            };
          });
          const res = await this.online.analyzePhotosWithAi({ items, apiKey });
          if (!res.ok) {
            abortedMsg = res.error || 'AI 分析失敗，請稍後再試';
            if (['ai_key_required', 'ai_key_invalid', 'ai_rate_limited'].includes(res.code)) {
              break;
            }
            failCount += batchIndices.length;
            continue;
          }
          for (const r of res.results || []) {
            const idx = Number(r.id);
            if (!Number.isInteger(idx) || !staged[idx]) continue;
            if (r.ok) {
              applyAiResultToItem(staged[idx], r);
              okCount += 1;
            } else {
              failCount += 1;
            }
          }
          syncDraft();
        }
      } finally {
        aiRunning = false;
        renderStaging();
        const progAfter = document.getElementById('imp-ai-progress');
        if (abortedMsg) {
          if (progAfter) { progAfter.hidden = false; progAfter.textContent = `⚠️ ${abortedMsg}`; }
          this.showToast(abortedMsg);
        } else {
          const msg = failCount > 0
            ? `AI 完成 ${okCount} 張（${failCount} 張略過或失敗）`
            : `✨ AI 已完成 ${okCount} 張看圖辨地點與出題！`;
          if (progAfter) { progAfter.hidden = false; progAfter.textContent = msg; }
          this.showToast(msg);
        }
      }
    };

    const renderStaging = () => {
      if (!staged.length) {
        stagingWrap.innerHTML = '';
        return;
      }
      const checkedCount = staged.filter((s) => s.checked).length;
      const locatedCount = staged.filter((s) => Number.isInteger(s.tileId)).length;
      const datedCount = staged.filter((s) => Boolean(s.takenDate)).length;
      const bulkDefaultId = Number.isInteger(suggestedTileId) ? suggestedTileId : (lands[0]?.id ?? 1);
      const showGpsTip = fromAlbumFetch && staged.length > 0 && locatedCount === 0;

      // 依日期分群
      let listHtml = '';
      if (groupByDate) {
        const groupMap = new Map();
        staged.forEach((item, idx) => {
          const key = item.takenDate || '未標註日期';
          if (!groupMap.has(key)) groupMap.set(key, []);
          groupMap.get(key).push(idx);
        });
        const sortedKeys = [...groupMap.keys()].sort((a, b) => {
          if (a === '未標註日期') return 1;
          if (b === '未標註日期') return -1;
          return a.localeCompare(b);
        });
        listHtml = sortedKeys.map((gKey) => {
          const indices = groupMap.get(gKey);
          const gLoc = indices.filter((i) => Number.isInteger(staged[i].tileId)).length;
          return `
            <div class="imp-date-group" data-day-group="${escapeHtml(gKey)}">
              <div class="imp-date-group-head">
                <span class="imp-date-label">📅 ${escapeHtml(gKey)}（${indices.length} 張 · 已定位 ${gLoc}）</span>
                <div class="imp-date-controls">
                  <select class="form-inp" data-day-select="${escapeHtml(gKey)}">${tileOptionsHtml(null, true, '— 整天選景點 —')}</select>
                  <button class="btn-wood-opt" data-day-apply="${escapeHtml(gKey)}" type="button">整天套用</button>
                </div>
              </div>
              <div class="imp-date-cards">
                ${indices.map((idx) => renderCardHtml(staged[idx], idx)).join('')}
              </div>
            </div>
          `;
        }).join('');
      } else {
        listHtml = staged.map((item, idx) => renderCardHtml(item, idx)).join('');
      }

      const aiEligibleCount = staged.filter((s) => s.checked && s.photoUrl && pwPhotoUrlRe.test(s.photoUrl)).length;
      const prevScroll = stagingWrap.querySelector('.imp-item-list')?.scrollTop || 0;

      stagingWrap.innerHTML = `
        <div class="imp-staging-bar">
          <span>${albumLabel ? `相簿：${escapeHtml(albumLabel)} · ` : ''}共 ${staged.length} 張 · 已定位 ${locatedCount} 張 · 含日期 ${datedCount} 張（已勾選 ${checkedCount} 題）</span>
          <div class="imp-bulk-controls">
            <button id="imp-check-all" class="btn-wood-opt" type="button">全選</button>
            <button id="imp-check-none" class="btn-wood-opt" type="button">取消全選</button>
            <select id="imp-bulk-tile" class="form-inp" style="margin-top:0;padding:4px 6px;font-size:11.5px">
              ${tileOptionsHtml(bulkDefaultId, false)}
            </select>
            <button id="imp-apply-tile" class="btn-wood-opt" type="button">一鍵套用景點</button>
            <button id="imp-clear-draft" class="btn-wood-opt" type="button">清空暫存</button>
          </div>
          <div class="imp-pillar-controls">
            <button id="imp-ai-run-btn" class="btn-sub" type="button" ${canFetchAlbum && aiEligibleCount > 0 ? '' : 'disabled'}>✨ AI 看圖辨地點＋出題</button>
            <button id="imp-local-exif-btn" class="btn-wood-opt" type="button">📂 選原圖／ZIP 補 GPS</button>
            <input id="imp-local-exif-input" type="file" accept="image/*,.zip,application/zip,application/x-zip-compressed" multiple hidden />
            <button id="imp-group-toggle" class="btn-wood-opt ${groupByDate ? 'is-active' : ''}" type="button">📅 依日期分群：${groupByDate ? '開' : '關'}</button>
          </div>
          <div id="imp-ai-progress" class="imp-ai-progress" hidden></div>
        </div>
        ${showGpsTip ? `
          <div class="imp-gps-tip">
            💡 分享連結未附 GPS 時，有三招可快速完成：1. 點「✨ AI 看圖辨地點＋出題」自動看畫面；2. 點「📂 選原圖／ZIP 補 GPS」（純瀏覽器本機解析、不上傳原圖）；3. 用下方「依日期分群」一次整天套用景點。
          </div>
        ` : ''}
        <div class="imp-item-list">
          ${listHtml}
        </div>
        <div class="inline-btns" style="margin-top:8px">
          <button id="imp-submit-btn" class="btn-yes" type="button" style="width:100%">一次匯入已勾選（${checkedCount} 題）</button>
        </div>
        <p class="sub-hint">單次最多批次匯入 20 題；出題時選項會自動隨機洗牌。單批 AI 最多處理前 12 張已勾選照片。</p>
      `;

      const nextList = stagingWrap.querySelector('.imp-item-list');
      if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;

      const updateCountLabel = () => {
        const cnt = staged.filter((s) => s.checked).length;
        const submitBtn = document.getElementById('imp-submit-btn');
        if (submitBtn) submitBtn.textContent = `一次匯入已勾選（${cnt} 題）`;
      };

      stagingWrap.querySelectorAll('[data-day-apply]').forEach((btn) => {
        btn.onclick = () => {
          const gKey = btn.dataset.dayApply;
          const groupEl = btn.closest('.imp-date-group');
          const sel = groupEl?.querySelector('select[data-day-select]');
          const rawVal = sel?.value || '';
          if (rawVal === '') {
            this.showToast('請先選擇這一天的景點');
            return;
          }
          const nextTid = Number(rawVal);
          const nextTile = this.game.state.tiles[nextTid];
          if (!nextTile) return;
          let count = 0;
          staged.forEach((s) => {
            const key = s.takenDate || '未標註日期';
            if (key !== gKey) return;
            s.tileId = nextTid;
            s.locationSource = 'day_bulk';
            s.locationLabel = nextTile.shortName;
            s.distanceKm = null;
            if (isAutoDefaultQ(s.q)) {
              s.q = buildDefaultQ(nextTid, s.takenDate);
            }
            count += 1;
          });
          syncDraft();
          renderStaging();
          this.showToast(`已將 ${gKey}（${count} 張）套用為「${nextTile.shortName}」`);
        };
      });

      stagingWrap.querySelectorAll('.imp-item-card').forEach((card) => {
        const idx = Number(card.dataset.impIdx);
        card.querySelectorAll('[data-f]').forEach((el) => {
          const field = el.dataset.f;
          const onChange = () => {
            if (field === 'checked') {
              staged[idx].checked = Boolean(el.checked);
              updateCountLabel();
            } else if (field === 'tileId') {
              const rawVal = el.value;
              const nextTid = rawVal === '' ? null : Number(rawVal);
              staged[idx].tileId = Number.isInteger(nextTid) ? nextTid : null;
              staged[idx].locationSource = Number.isInteger(staged[idx].tileId) ? 'manual' : 'none';
              staged[idx].locationLabel = Number.isInteger(staged[idx].tileId)
                ? (this.game.state.tiles[staged[idx].tileId]?.shortName || '')
                : '';
              staged[idx].distanceKm = null;
              el.classList.toggle('is-unset', !Number.isInteger(staged[idx].tileId));
              if (isAutoDefaultQ(staged[idx].q)) {
                staged[idx].q = buildDefaultQ(staged[idx].tileId, staged[idx].takenDate);
                const qInp = card.querySelector('[data-f="q"]');
                if (qInp) qInp.value = staged[idx].q;
              }
            } else {
              staged[idx][field] = el.value;
            }
            syncDraft();
          };
          el.addEventListener(field === 'checked' || field === 'tileId' ? 'change' : 'input', onChange);
        });

        card.querySelector('[data-ai-card]')?.addEventListener('click', () => {
          const item = staged[idx];
          const aiQs = Array.isArray(item.aiQuestions) ? item.aiQuestions : [];
          if (aiQs.length > 1) {
            item.aiQIndex = ((Number.isInteger(item.aiQIndex) ? item.aiQIndex : 0) + 1) % aiQs.length;
            applyQuestionObjToItem(item, aiQs[item.aiQIndex]);
            syncDraft();
            renderStaging();
            this.showToast(`已切換至 AI 題目 ${item.aiQIndex + 1}/${aiQs.length}`);
          } else {
            runAiForIndices([idx], { forceRegen: aiQs.length === 1, statusPrefix: 'AI 出題中' });
          }
        });

        card.querySelector('[data-ai-regen]')?.addEventListener('click', () => {
          runAiForIndices([idx], { forceRegen: true, statusPrefix: 'AI 重新出題' });
        });

        card.querySelectorAll('.imp-tpl-btn[data-tpl]').forEach((btn) => {
          btn.onclick = () => {
            const tpl = btn.dataset.tpl;
            const item = staged[idx];
            const tObj = Number.isInteger(item.tileId) ? this.game.state.tiles[item.tileId] : null;
            const spot = tObj ? `「${tObj.shortName}」` : '';
            if (tpl === 'clothes') {
              item.q = `這張${spot}照片中，主角穿的衣服是什麼顏色？`;
              const qInp = card.querySelector('[data-f="q"]');
              if (qInp) qInp.value = item.q;
            } else if (tpl === 'date') {
              const dObj = buildMonthDistractors(item.takenDate);
              item.q = `這張${spot}照片是我們什麼時候去玩的？`;
              if (dObj) {
                item.a = dObj.correct;
                item.b = dObj.wrong1;
                item.c = dObj.wrong2;
                item.d = '';
                item.fact = `拍攝於 ${item.takenDate}！`;
              }
              ['q', 'a', 'b', 'c', 'd', 'fact'].forEach((k) => {
                const inp = card.querySelector(`[data-f="${k}"]`);
                if (inp) inp.value = item[k] || '';
              });
            } else if (tpl === 'activity') {
              item.q = buildDefaultQ(item.tileId, item.takenDate);
              const qInp = card.querySelector('[data-f="q"]');
              if (qInp) qInp.value = item.q;
            }
            syncDraft();
          };
        });
        const thumb = card.querySelector('.imp-item-thumb');
        if (thumb) {
          thumb.onclick = () => {
            syncDraft();
            const tile = Number.isInteger(staged[idx].tileId) ? this.game.state.tiles[staged[idx].tileId] : null;
            this.openPhotoLightboxModal(thumb.dataset.lbUrl, tile?.shortName || staged[idx].takenDate || '回憶照片', () => {
              this.openMemoriesModal('import');
            });
          };
        }
      });

      document.getElementById('imp-ai-run-btn')?.addEventListener('click', () => {
        const checkedEligible = [];
        staged.forEach((s, idx) => {
          if (s.checked && s.photoUrl && pwPhotoUrlRe.test(s.photoUrl)) checkedEligible.push(idx);
        });
        const pendingFirst = checkedEligible.filter((i) => !Array.isArray(staged[i].aiQuestions) || staged[i].aiQuestions.length === 0);
        const batch = (pendingFirst.length > 0 ? pendingFirst : checkedEligible).slice(0, 12);
        runAiForIndices(batch, { forceRegen: pendingFirst.length === 0, statusPrefix: 'AI 分析中' });
      });

      const localInput = document.getElementById('imp-local-exif-input');
      document.getElementById('imp-local-exif-btn')?.addEventListener('click', () => {
        localInput?.click();
      });
      localInput?.addEventListener('change', async () => {
        if (!localInput.files || localInput.files.length === 0) return;
        const progressEl = document.getElementById('imp-ai-progress');
        if (progressEl) {
          progressEl.hidden = false;
          progressEl.textContent = '📂 正在本機讀取原圖／ZIP GPS 資訊（不會上傳原圖）…';
        }
        try {
          const parsedLocal = await readLocalFilesAndZips(localInput.files);
          const { matchedCount, updates } = matchLocalExifToStagedPhotos(
            parsedLocal.records,
            staged,
            this.game.state.tiles
          );
          updates.forEach((upd, sIdx) => {
            const item = staged[sIdx];
            if (!item) return;
            item.tileId = upd.tileId;
            item.distanceKm = upd.distanceKm;
            item.locationSource = upd.locationSource;
            item.locationLabel = upd.locationLabel;
            if (upd.takenDate && !item.takenDate) item.takenDate = upd.takenDate;
            if (isAutoDefaultQ(item.q)) {
              item.q = buildDefaultQ(item.tileId, item.takenDate);
            }
          });
          syncDraft();
          renderStaging();
          const summary = `掃描 ${parsedLocal.totalImages} 張本機照片（${parsedLocal.withGps} 張含 GPS），配對 ${matchedCount} 張！`;
          const progAfter = document.getElementById('imp-ai-progress');
          if (progAfter) { progAfter.hidden = false; progAfter.textContent = `📍 ${summary}`; }
          this.showToast(summary);
        } catch (_) {
          this.showToast('讀取本機照片或 ZIP 失敗，請確認檔案格式');
        } finally {
          localInput.value = '';
        }
      });

      document.getElementById('imp-group-toggle')?.addEventListener('click', () => {
        groupByDate = !groupByDate;
        syncDraft();
        renderStaging();
      });

      document.getElementById('imp-check-all')?.addEventListener('click', () => {
        staged.forEach((s) => { s.checked = true; });
        syncDraft();
        renderStaging();
      });
      document.getElementById('imp-check-none')?.addEventListener('click', () => {
        staged.forEach((s) => { s.checked = false; });
        syncDraft();
        renderStaging();
      });
      document.getElementById('imp-apply-tile')?.addEventListener('click', () => {
        const nextTid = Number(document.getElementById('imp-bulk-tile')?.value);
        const nextTile = this.game.state.tiles[nextTid];
        if (!nextTile) return;
        suggestedTileId = nextTid;
        staged.forEach((s) => {
          s.tileId = nextTid;
          s.locationSource = 'day_bulk';
          s.locationLabel = nextTile.shortName;
          s.distanceKm = null;
          if (isAutoDefaultQ(s.q)) {
            s.q = buildDefaultQ(nextTid, s.takenDate);
          }
        });
        syncDraft();
        renderStaging();
        this.showToast(`已全部套用景點：${nextTile.shortName}`);
      });
      document.getElementById('imp-clear-draft')?.addEventListener('click', () => {
        staged = [];
        albumLabel = '';
        suggestedTileId = null;
        fromAlbumFetch = false;
        this._importStagingDraft = null;
        renderStaging();
        this.showToast('已清空暫存清單');
      });

      document.getElementById('imp-submit-btn')?.addEventListener('click', async () => {
        const picked = staged.filter((s) => s.checked);
        if (picked.length === 0) {
          this.showToast('請至少勾選 1 題再匯入');
          return;
        }
        if (picked.length > 20) {
          this.showToast('單次最多批次匯入 20 題，請先減少勾選數量');
          return;
        }
        const items = [];
        for (let i = 0; i < picked.length; i++) {
          const s = picked[i];
          const tid = s.tileId;
          if (!Number.isInteger(tid) || this.game.state.tiles[tid]?.type !== 'land') {
            this.showToast(`第 ${i + 1} 題尚未選擇景點，請先指定景點或取消勾選`);
            return;
          }
          const q = (s.q || '').trim();
          const a = (s.a || '').trim();
          const b = (s.b || '').trim();
          const c = (s.c || '').trim();
          const d = (s.d || '').trim();
          const fact = (s.fact || '').trim();
          const photoUrl = (s.photoUrl || '').trim();
          if (!q || !a || !b) {
            this.showToast(`第 ${i + 1} 題請填寫題目與選項 A/B`);
            return;
          }
          if (photoUrl && !/^https:\/\/.+/i.test(photoUrl)) {
            this.showToast(`第 ${i + 1} 題的照片連結僅支援 https://`);
            return;
          }
          const options = [a, b, c, d].filter(Boolean);
          items.push({
            tileId: tid,
            q,
            options,
            answer: 0,
            ...(fact ? { fact } : {}),
            photoUrl
          });
        }

        const submitBtn = document.getElementById('imp-submit-btn');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = '匯入中…';
        }

        if (this.isOnline()) {
          const res = await this.online.dispatchAction('batchAddCustomQuizzes', { items });
          if (!res.ok) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = `一次匯入已勾選（${picked.length} 題）`;
            }
            this.showToast(res.error || '批次匯入失敗');
            return;
          }
          this._importStagingDraft = null;
          this.showToast(`成功匯入 ${res.importedCount || items.length} 題線上專屬回憶題！`);
          this.openMemoriesModal('manage');
          return;
        }

        const added = this.game.batchAddCustomQuizzes(items);
        if (added > 0) {
          this._importStagingDraft = null;
          this.showToast(`成功匯入 ${added} 題專屬回憶題！`);
          this.openMemoriesModal('manage');
        } else {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = `一次匯入已勾選（${picked.length} 題）`;
          }
          this.showToast('批次匯入失敗，請檢查欄位內容');
        }
      });
    };

    if (staged.length > 0) renderStaging();

    document.getElementById('imp-fetch-btn')?.addEventListener('click', async () => {
      const urlInp = document.getElementById('imp-album-url');
      const fetchBtn = document.getElementById('imp-fetch-btn');
      const url = (urlInp?.value || '').trim();
      if (!url) {
        this.showToast('請先貼上 Google 相簿分享連結');
        return;
      }
      if (!this.online?.parseGooglePhotosAlbum) {
        this.showToast('目前無法讀取相簿連結，請改用下方方法 B 手動貼上');
        return;
      }
      if (fetchBtn) {
        fetchBtn.disabled = true;
        fetchBtn.textContent = '讀取中…';
      }
      const res = await this.online.parseGooglePhotosAlbum(url);
      if (fetchBtn) {
        fetchBtn.disabled = false;
        fetchBtn.textContent = '讀取相簿照片';
      }
      if (!res.ok) {
        this.showToast(res.error || '相簿讀取失敗，可改用下方手動貼上');
        return;
      }
      albumLabel = res.albumTitle || '已讀取分享相簿';
      suggestedTileId = Number.isInteger(res.suggestedTileId) ? res.suggestedTileId : null;
      fromAlbumFetch = true;
      staged = (res.photos || []).map((p, i) => {
        const tileId = Number.isInteger(p.suggestedTileId) ? p.suggestedTileId : null;
        const takenDate = typeof p.takenDate === 'string' ? p.takenDate : '';
        return {
          checked: i < 20,
          tileId,
          takenDate,
          takenAtMs: typeof p.takenAtMs === 'number' ? p.takenAtMs : null,
          locationSource: p.locationSource || (Number.isInteger(tileId) ? 'album_title' : 'none'),
          locationLabel: p.locationLabel || '',
          distanceKm: typeof p.distanceKm === 'number' ? p.distanceKm : null,
          thumbUrl: p.thumbUrl || p.photoUrl,
          photoUrl: p.photoUrl,
          q: buildDefaultQ(tileId, takenDate),
          a: '',
          b: '',
          c: '',
          d: '',
          fact: '',
          aiQuestions: [],
          aiQIndex: 0,
          aiReason: '',
          aiConfidence: '',
          aiSummary: ''
        };
      });
      groupByDate = staged.some((s) => Boolean(s.takenDate));
      syncDraft();
      renderStaging();
      const locCnt = staged.filter((s) => Number.isInteger(s.tileId)).length;
      if (locCnt > 0) {
        this.showToast(`已讀出 ${staged.length} 張照片（自動定位 ${locCnt} 張）！`);
      } else {
        this.showToast(`已讀出 ${staged.length} 張照片，可用 AI 看圖、原圖/ZIP 補 GPS 或按日期整天套用`);
      }
    });

    document.getElementById('imp-parse-btn')?.addEventListener('click', () => {
      const rawText = (document.getElementById('imp-paste-area')?.value || '').trim();
      if (!rawText) {
        this.showToast('請先貼上照片網址或 | 分隔清單');
        return;
      }
      const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const parsed = [];
      let skipped = 0;
      for (const line of lines) {
        if (line.includes('|')) {
          const cols = line.split('|').map((s) => s.trim());
          const matchedTid = this._matchLandTileByName(cols[0], lands);
          const photoUrl = cols[1] || '';
          if (photoUrl && !/^https:\/\/.+/i.test(photoUrl)) {
            skipped += 1;
            continue;
          }
          parsed.push({
            checked: parsed.length < 20,
            tileId: Number.isInteger(matchedTid) ? matchedTid : null,
            takenDate: '',
            takenAtMs: null,
            locationSource: Number.isInteger(matchedTid) ? 'text_match' : 'none',
            locationLabel: Number.isInteger(matchedTid) ? (this.game.state.tiles[matchedTid]?.shortName || '') : '',
            distanceKm: null,
            thumbUrl: photoUrl,
            photoUrl,
            q: cols[2] || buildDefaultQ(Number.isInteger(matchedTid) ? matchedTid : null, ''),
            a: cols[3] || '',
            b: cols[4] || '',
            c: cols[5] || '',
            d: '',
            fact: cols[6] || '',
            aiQuestions: [],
            aiQIndex: 0,
            aiReason: '',
            aiConfidence: '',
            aiSummary: ''
          });
        } else if (/^https:\/\/.+/i.test(line)) {
          parsed.push({
            checked: parsed.length < 20,
            tileId: null,
            takenDate: '',
            takenAtMs: null,
            locationSource: 'none',
            locationLabel: '',
            distanceKm: null,
            thumbUrl: line,
            photoUrl: line,
            q: buildDefaultQ(null, ''),
            a: '',
            b: '',
            c: '',
            d: '',
            fact: '',
            aiQuestions: [],
            aiQIndex: 0,
            aiReason: '',
            aiConfidence: '',
            aiSummary: ''
          });
        } else {
          skipped += 1;
        }
      }
      if (parsed.length === 0) {
        this.showToast('沒有解析出合法的 https:// 照片網址或題目');
        return;
      }
      albumLabel = skipped ? `手動清單（略過 ${skipped} 行）` : '手動清單';
      suggestedTileId = parsed.find((p) => Number.isInteger(p.tileId))?.tileId ?? null;
      fromAlbumFetch = false;
      staged = parsed;
      groupByDate = false;
      syncDraft();
      renderStaging();
      this.showToast(`已解析 ${parsed.length} 筆待匯入題目`);
    });
  }

  openPhotoLightboxModal(photoUrl, caption = '旅遊回憶照片', onBack = null) {
    if (typeof photoUrl !== 'string' || !/^https:\/\/.+/i.test(photoUrl)) return;
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-pink">照片預覽</span>
          <h3>${escapeHtml(caption || '旅遊回憶照片')}</h3>
        </div>
        <div class="wood-body">
          <img class="photo-lightbox-img" src="${escapeHtml(photoUrl)}" alt="${escapeHtml(caption)}" referrerpolicy="no-referrer" />
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="close">${onBack ? '返回管理' : '關閉'}</button>
        </div>
      `
    }).then(() => {
      if (typeof onBack === 'function') onBack();
    });
  }

  openAddCustomQuizModal(tile, opts = {}) {
    return this.openCustomQuizEditorModal({ tile, mode: 'add', existing: null, returnToManage: Boolean(opts.returnToManage) });
  }

  openCustomQuizEditorModal({ tile, mode = 'add', existing = null, returnToManage = false } = {}) {
    if (this.game.isGuestView()) {
      this.showToast('訪客模式無法新增或編輯自訂題！');
      return;
    }
    const isEdit = mode === 'edit' && existing;
    const lands = this.game.state.tiles.filter((t) => t.type === 'land');
    const curOpts = isEdit && Array.isArray(existing.options) ? existing.options : ['', '', '', ''];
    const curAns = isEdit && Number.isInteger(existing.answer) ? existing.answer : 0;
    const curFact = isEdit ? (existing.fact || '') : '';
    const curPhoto = isEdit ? (existing.photoUrl || '') : '';
    const curQ = isEdit ? (existing.q || '') : '';

    const tileSelectOpts = lands
      .map((t) => `<option value="${t.id}" ${t.id === tile.id ? 'selected' : ''}>#${t.id} ${escapeHtml(t.name)}</option>`)
      .join('');

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">${isEdit ? '編輯回憶題' : '雙人專屬'}</span>
        <h3>${isEdit ? '編輯' : '新增'}「${escapeHtml(tile.name)}」回憶題</h3>
      </div>
      <div class="wood-body">
        <label class="form-lbl">所屬景點
          <select id="cq-tile" class="form-inp">${tileSelectOpts}</select>
        </label>
        <label class="form-lbl">題目內容<input id="cq-q" class="form-inp" maxlength="240" value="${escapeHtml(curQ)}" placeholder="例如：我們那天在這裡點了什麼？" /></label>
        <label class="form-lbl">選項 A<input id="cq-a" class="form-inp" maxlength="120" value="${escapeHtml(curOpts[0] || '')}" placeholder="選項 1" /></label>
        <label class="form-lbl">選項 B<input id="cq-b" class="form-inp" maxlength="120" value="${escapeHtml(curOpts[1] || '')}" placeholder="選項 2" /></label>
        <label class="form-lbl">選項 C（選填）<input id="cq-c" class="form-inp" maxlength="120" value="${escapeHtml(curOpts[2] || '')}" placeholder="選項 3" /></label>
        <label class="form-lbl">選項 D（選填）<input id="cq-d" class="form-inp" maxlength="120" value="${escapeHtml(curOpts[3] || '')}" placeholder="選項 4" /></label>
        <label class="form-lbl">正確答案（出題時會自動隨機洗牌）
          <select id="cq-answer" class="form-inp">
            <option value="0" ${curAns === 0 ? 'selected' : ''}>選項 A</option>
            <option value="1" ${curAns === 1 ? 'selected' : ''}>選項 B</option>
            <option value="2" ${curAns === 2 ? 'selected' : ''}>選項 C</option>
            <option value="3" ${curAns === 3 ? 'selected' : ''}>選項 D</option>
          </select>
        </label>
        <label class="form-lbl">小知識／回憶說明（選填）<input id="cq-fact" class="form-inp" maxlength="260" value="${escapeHtml(curFact)}" placeholder="例如：那天海風超涼，排隊排了 20 分鐘！" /></label>
        <label class="form-lbl">照片連結（選填，僅限 https://）<input id="cq-photo" class="form-inp" type="url" value="${escapeHtml(curPhoto)}" placeholder="https://..." /></label>
        <div id="cq-photo-preview-wrap" class="cq-preview-box" hidden>
          <img id="cq-preview-img" class="cq-preview-img" alt="回憶照片即時預覽" referrerpolicy="no-referrer" hidden />
          <div id="cq-preview-status" class="cq-preview-status"></div>
        </div>
        <p class="sub-hint">訪客模式無法查看或編輯自訂題與私人照片；線上模式正解僅於後端比對，出題時選項會自動隨機打亂。</p>
      </div>
      <div class="wood-actions">
        <button id="cq-save" class="btn-yes" type="button">${isEdit ? '儲存變更' : '儲存題目'}</button>
        <button id="cq-cancel" class="btn-no" type="button">取消</button>
      </div>
    `;

    const cInp = document.getElementById('cq-c');
    const dInp = document.getElementById('cq-d');
    const ansSel = document.getElementById('cq-answer');
    const syncAnswerOptions = () => {
      const hasC = Boolean(cInp.value.trim());
      const hasD = hasC && Boolean(dInp.value.trim());
      ansSel.options[2].disabled = !hasC;
      ansSel.options[3].disabled = !hasD;
      if (!hasC && Number(ansSel.value) >= 2) ansSel.value = '0';
      if (!hasD && Number(ansSel.value) === 3) ansSel.value = '0';
    };
    cInp.addEventListener('input', syncAnswerOptions);
    dInp.addEventListener('input', syncAnswerOptions);
    syncAnswerOptions();

    const photoInp = document.getElementById('cq-photo');
    const prevWrap = document.getElementById('cq-photo-preview-wrap');
    const prevImg = document.getElementById('cq-preview-img');
    const prevStatus = document.getElementById('cq-preview-status');
    let previewToken = 0;
    let lastPreviewUrl = '';

    const updatePreview = (force = false) => {
      const url = photoInp.value.trim();
      if (!force && url === lastPreviewUrl) return;
      lastPreviewUrl = url;
      const myToken = ++previewToken;
      if (!url) {
        prevWrap.hidden = true;
        prevImg.hidden = true;
        prevImg.removeAttribute('src');
        prevStatus.textContent = '';
        prevStatus.className = 'cq-preview-status';
        return;
      }
      prevWrap.hidden = false;
      if (!/^https:\/\/.+/i.test(url)) {
        prevImg.hidden = true;
        prevImg.removeAttribute('src');
        prevStatus.textContent = '圖片無法載入 ⚠️（僅支援 https:// 網址）';
        prevStatus.className = 'cq-preview-status is-err';
        return;
      }
      prevStatus.textContent = '載入中…';
      prevStatus.className = 'cq-preview-status';
      prevImg.hidden = true;
      prevImg.onload = () => {
        if (myToken !== previewToken) return;
        prevImg.hidden = false;
        prevStatus.textContent = '預覽正常 ✅（點圖片可放大）';
        prevStatus.className = 'cq-preview-status is-ok';
      };
      prevImg.onerror = () => {
        if (myToken !== previewToken) return;
        prevImg.hidden = true;
        prevStatus.textContent = '圖片無法載入 ⚠️（請確認網址可公開讀取）';
        prevStatus.className = 'cq-preview-status is-err';
      };
      prevImg.src = url;
    };

    photoInp.addEventListener('input', () => updatePreview(false));
    photoInp.addEventListener('blur', () => updatePreview(false));
    photoInp.addEventListener('paste', () => setTimeout(() => updatePreview(false), 20));
    prevImg.onclick = () => {
      const u = photoInp.value.trim();
      if (/^https:\/\/.+/i.test(u)) {
        this.openPhotoLightboxModal(u, document.getElementById('cq-q')?.value.trim() || tile.name, () => {
          this.openCustomQuizEditorModal({
            tile: this.game.state.tiles[Number(document.getElementById('cq-tile')?.value) || tile.id] || tile,
            mode,
            existing: {
              ...(existing || {}),
              q: document.getElementById('cq-q')?.value || curQ,
              options: [
                document.getElementById('cq-a')?.value || '',
                document.getElementById('cq-b')?.value || '',
                document.getElementById('cq-c')?.value || '',
                document.getElementById('cq-d')?.value || ''
              ].filter(Boolean),
              answer: Number(ansSel.value || 0),
              fact: document.getElementById('cq-fact')?.value || '',
              photoUrl: u
            },
            returnToManage
          });
        });
      }
    };
    if (curPhoto) updatePreview();

    document.getElementById('cq-cancel').onclick = () => {
      if (returnToManage) this.openMemoriesModal(isEdit ? 'manage' : 'add');
      else this.closeModal();
    };
    document.getElementById('cq-save').onclick = async () => {
      const targetTileId = Number(document.getElementById('cq-tile').value);
      const targetTile = this.game.state.tiles[targetTileId] || tile;
      const q = document.getElementById('cq-q').value.trim();
      const a = document.getElementById('cq-a').value.trim();
      const b = document.getElementById('cq-b').value.trim();
      const c = cInp.value.trim();
      const d = dInp.value.trim();
      const fact = document.getElementById('cq-fact').value.trim();
      const photoUrl = photoInp.value.trim();
      if (!q || !a || !b) {
        this.showToast('請至少填寫題目與選項 A/B');
        return;
      }
      if (d && !c) {
        this.showToast('填寫選項 D 前請先填寫選項 C');
        return;
      }
      if (photoUrl && !/^https:\/\/.+/i.test(photoUrl)) {
        this.showToast('照片連結僅支援 https:// 網址');
        return;
      }
      const options = d ? [a, b, c, d] : c ? [a, b, c] : [a, b];
      const answer = Math.min(options.length - 1, Math.max(0, Number(ansSel.value || 0)));

      if (this.isOnline()) {
        const res = isEdit
          ? await this.online.dispatchAction('editCustomQuiz', {
              tileId: tile.id,
              targetTileId,
              quizId: existing.id,
              q,
              options,
              answer,
              ...(fact ? { fact } : {}),
              photoUrl
            })
          : await this.online.dispatchAction('addCustomQuiz', {
              tileId: targetTileId,
              q,
              options,
              answer,
              ...(fact ? { fact } : {}),
              photoUrl
            });
        if (!res.ok) {
          this.showToast(res.error || (isEdit ? '編輯回憶題失敗' : '新增回憶題失敗'));
          return;
        }
        this.showToast(isEdit ? `已更新「${targetTile.name}」回憶題！` : `已新增「${targetTile.name}」線上專屬回憶題！`);
        if (returnToManage) this.openMemoriesModal('manage');
        else this.closeModal();
        return;
      }

      const ok = isEdit
        ? this.game.updateCustomQuiz(tile.id, existing.id, { targetTileId, q, options, answer, fact, photoUrl })
        : this.game.addCustomQuiz(targetTileId, { q, options, answer, fact, photoUrl });
      if (ok) {
        this.showToast(isEdit ? `已更新「${targetTile.name}」回憶題！` : `已新增「${targetTile.name}」專屬回憶題！`);
        if (returnToManage) this.openMemoriesModal('manage');
        else this.closeModal();
      } else {
        this.showToast(isEdit ? '更新失敗，請重試' : '新增失敗，請重試');
      }
    };
  }

  async openStockMarketModal() {
    if (this.isBusy) return;
    const game = this.game;
    let scrollTop = 0;
    while (this.game === game) {
      const online = this.isOnline();
      const { account, stockMarket, stockWindow } = game.state;
      const playerIdx = !online && account.localHotseat
        ? (stockWindow ? game.stockWindowPlayer : game.state.currentPlayer)
        : game.state.players.findIndex(player => player.roleKey === account.activeRole);
      const player = game.state.players[playerIdx];
      const canTrade = game.canTradeStocks(playerIdx);
      const date = game.currentDateString;
      const money = amount => `$${amount.toLocaleString()}`;
      const listingRows = Object.entries(STOCK_LISTINGS).map(([symbol, info]) => {
        const quote = stockMarket[symbol];
        const lots = player?.stockLots[symbol] || 0;
        const lotPrice = quote.price * STOCK_LOT_SIZE;
        const difference = quote.price - quote.previousPrice;
        const pct = difference / quote.previousPrice * 100;
        const direction = pct > 0 ? 'stock-up' : pct < 0 ? 'stock-down' : '';
        const news = quote.news > 0 ? '下次偏多' : quote.news < 0 ? '下次偏空' : '';
        return `
          <div class="stock-market-row">
            <div><strong>${symbol}</strong> · ${info.name}<small>${info.sector}${news ? ` · ${news}` : ''}</small></div>
            <div><strong>${money(quote.price)}/股</strong> <small class="${direction}">${pct > 0 ? '+' : ''}${pct.toFixed(1)}%</small>
              ${player ? `<small>持有 ${lots} 張</small>` : ''}</div>
            <div class="stock-market-actions">
              ${player ? `
                <button class="btn-sub" aria-label="買進 ${symbol} 一張，${money(lotPrice)}" data-val="buy:${symbol}" ${canTrade && player.money >= lotPrice ? '' : 'disabled'}>買進</button>
                <button class="btn-no" aria-label="賣出 ${symbol} 一張，${money(lotPrice)}" data-val="sell:${symbol}" ${canTrade && lots > 0 ? '' : 'disabled'}>賣出</button>
              ` : ''}
            </div>
          </div>`;
      }).join('');

      const choice = this.showModal({
        html: `
          <div class="wood-header"><h3>台股交易所</h3></div>
          <div class="wood-body stock-market-body">
            <div class="stock-market-summary">
              <strong>${date}</strong><span>遊戲模擬行情 · 每張 100 股</span>
              ${player ? `<span>${escapeHtml(player.name)}現金 ${money(player.money)}</span><span>持股市值 ${money(game.getStockValue(playerIdx))}</span>` : ''}
            </div>
            ${stockWindow ? `<p class="effect-pill">${canTrade
              ? '開盤前可按現價買賣一張，或略過。雙方完成後才會反映新聞。'
              : '目前等候另一位玩家完成開盤前的交易。'}</p>`
              : !canTrade ? '<p class="sub-hint">目前僅可查看報價。</p>' : ''}
            ${listingRows}
          </div>
          <div class="wood-actions">
            ${stockWindow && canTrade ? '<button class="btn-sub" data-val="pass">略過這次交易</button>' : ''}
            <button class="btn-yes" data-val="close">返回棋盤</button>
          </div>`
      });
      const body = this.el.modalBox.querySelector('.stock-market-body');
      body.scrollTop = scrollTop;
      const picked = await choice;
      if (picked === 'close' || this.game !== game || this.isBusy) return;
      scrollTop = body.scrollTop;
      const [side, symbol] = picked.split(':');
      const price = stockMarket[symbol]?.price;
      const instruction = { symbol, side, price, date };
      let dayInfo;
      if (online) {
        const outcome = await this.online.dispatchAction(stockWindow ? 'stockWindowDecision' : 'stockTrade',
          stockWindow ? { ...instruction, windowId: stockWindow.id } : instruction);
        dayInfo = outcome.dayInfo;
        if (!outcome.ok) {
          this.showToast(outcome.error || '交易未完成。');
          await this.online.refreshState();
        }
      } else if (stockWindow) {
        dayInfo = game.resolveStockWindow(playerIdx, stockWindow.id, instruction);
        if (!dayInfo) this.showToast('交易未完成，請確認現金、報價或持股。');
      } else if (!game.tradeStock(playerIdx, symbol, side, price, date)) {
        this.showToast('交易未完成，請查看最新報價。');
      }
      if (this.isBusy || this.el.modalBackdrop.classList.contains('open')) return;
      if (dayInfo?.newDayTriggered) await this.showNewDayModal(dayInfo);
      if (dayInfo?.seasonSummary) await this.showSeasonChampionModal(dayInfo.seasonSummary);
      if (stockWindow && !game.state.stockWindow) return;
    }
  }

  openMobileMenuModal() {
    const rm = Boolean(this.game.state.settings?.reducedMotion);
    const muted = audioFx.muted;
    const bgmOn = audioFx.bgmEnabled;
    const showPwaBtn = !this.isStandaloneDisplayMode() && location.protocol !== 'file:';
    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">功能選單</span>
        <h3>台灣地圖大富翁（${this.isOnline() ? '線上正式局' : '本機試玩'}）</h3>
      </div>
      <div class="wood-body">
        <div class="menu-grid">
          <button class="btn-wood-opt" id="mm-col">收集冊／圖鑑</button>
          <button class="btn-wood-opt" id="mm-mem">旅行回憶題</button>
          <button class="btn-wood-opt" id="mm-acc">帳號與連線</button>
          <button class="btn-wood-opt" id="mm-log">冒險紀錄</button>
          <button class="btn-wood-opt" id="mm-lottery">彩券紀錄</button>
          <button class="btn-wood-opt" id="mm-stock">台股交易所</button>
          <button class="btn-wood-opt" id="mm-sea">賽季與換日</button>
          <button class="btn-wood-opt" id="mm-motion">${rm ? '動畫：已減量' : '動畫：標準'}</button>
          <button class="btn-wood-opt" id="mm-bgm">${bgmOn ? '音樂：開啟' : '音樂：關閉'}</button>
          <button class="btn-wood-opt" id="mm-mute">${muted ? '音效：靜音中' : '音效：開啟'}</button>
          <button class="btn-wood-opt" id="mm-attr" style="grid-column: 1 / -1">36 格環島景點表</button>
          ${showPwaBtn ? `<button class="btn-wood-opt" id="mm-pwa" style="grid-column: 1 / -1">📲 加入手機主畫面（全螢幕）</button>` : ''}
        </div>
      </div>
      <div class="wood-actions">
        <button class="btn-yes" id="mm-close">返回棋盤</button>
      </div>
    `;
    document.getElementById('mm-col').onclick = () => this.openCollectionModal();
    document.getElementById('mm-mem').onclick = () => this.openMemoriesModal();
    document.getElementById('mm-acc').onclick = () => this.openAccountModal();
    document.getElementById('mm-log').onclick = () => this.openLogModal();
    document.getElementById('mm-lottery').onclick = () => this.openLotteryHistory();
    document.getElementById('mm-stock').onclick = () => this.openStockMarketModal();
    document.getElementById('mm-sea').onclick = () => this.openSeasonModal();
    document.getElementById('mm-attr').onclick = () => this.openAttractionsModal();
    document.getElementById('mm-pwa')?.addEventListener('click', () => this.triggerPwaInstall());
    document.getElementById('mm-motion').onclick = () => {
      if (this.isOnline()) this.online.setLocalReducedMotion(!rm);
      else this.game.setReducedMotion(!rm);
      this.openMobileMenuModal();
    };
    document.getElementById('mm-bgm').onclick = () => {
      audioFx.toggleBgm();
      this.updateHUD();
      this.openMobileMenuModal();
    };
    document.getElementById('mm-mute').onclick = () => {
      audioFx.toggleMute();
      this.updateHUD();
      this.openMobileMenuModal();
    };
    document.getElementById('mm-close').onclick = () => this.closeModal();
  }

  openPlayerModal(idx) {
    const p = this.game.state.players[idx];
    const lvInfo = this.game.getLevelInfo(idx);
    const nextLv = this.game.getNextLevelThreshold(idx);
    const landList = this.game.state.tiles.filter((t) => t.owner === idx);
    const bond = this.game.getDateBondInfo();
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge" style="background:${p.color}">${p.directionLabel}</span>
          <h3>${escapeHtml(p.name)} · Lv${p.level} ${escapeHtml(lvInfo.title)}</h3>
        </div>
        <div class="wood-body">
          <div class="quote-box">「${p.quote}」</div>
          <div class="stat-grid">
            <div><small>現金</small><strong class="gold-num">$${p.money.toLocaleString()}</strong></div>
            <div><small>總資產</small><strong>$${this.game.getNetWorth(idx).toLocaleString()}</strong></div>
            <div><small>等級／經驗（跨季保留）</small><strong>Lv${p.level} · ${p.xp}${nextLv ? `/${nextLv.xp}` : ' MAX'}</strong></div>
            <div><small>印章數／繞島圈數</small><strong>${p.stamps.length} / 29 · ${p.laps || 0}圈</strong></div>
          </div>
          <div class="meta-line">載具：${p.vehicleLabel}</div>
          <div class="meta-line">道具：雙骰卡 ×${p.items.dice2} · 三骰卡 ×${p.items.dice3} · 免過路費 ×${p.items.tollFree}</div>
          <div class="meta-line">目前技能加成：${lvInfo.perk}</div>
          <div class="meta-line">同格約會：${p.datesCount} 次 · 雙人默契 Lv${bond.level}（${bond.title}）</div>
          <div class="meta-line">擁有景點（${landList.length}）：${landList.map((t) => `${t.shortName}${t.isFactory ? '(★)' : ''}`).join('、') || '尚無'}</div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="close">關閉</button>
        </div>
      `
    });
  }

  async openCatchUpModal() {
    if (this.isBusy || this.game.state.pendingTurn) return;
    const actorIdx = this.game.state.currentPlayer;
    const actor = this.game.state.players[actorIdx];
    const st = this.game.getCatchUpStatus(actorIdx);
    if (!st.eligible) {
      this.showToast(st.usedToday ? '今日已領取過土地公應援囉！' : '目前尚未達土地公應援門檻。');
      return;
    }

    const choice = await this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">自願應援</span>
          <h3>土地公追趕應援（每日限 1 次）</h3>
        </div>
        <div class="wood-body dialog-with-art">
          <img class="modal-sprite" src="${this.assetSrcs.characters.tudigong}" alt="土地公" />
          <div class="dialog-copy">
            <p>${escapeHtml(actor.name)}目前暫時落後對手 <strong>$${st.gap.toLocaleString()}</strong>！慈祥土地公幫你準備了一點小補貼，完全自願領取，不影響對手資產。</p>
            <div class="catchup-choice-grid">
              <button class="catchup-choice-btn" data-val="cash" type="button">
                <strong>+$${st.cashAmount.toLocaleString()}</strong>
                <small>旅費 +${st.xpBonus}XP</small>
              </button>
              <button class="catchup-choice-btn" data-val="tollFree" type="button">
                <strong>免過路費卡</strong>
                <small>×1 +${st.xpBonus}XP</small>
              </button>
              <button class="catchup-choice-btn" data-val="dice2" type="button">
                <strong>雙骰加速卡</strong>
                <small>×1 +${st.xpBonus}XP</small>
              </button>
            </div>
            <p class="sub-hint">擦身扣錢仍維持最低 $0、不觸發破產；明日台灣時間換日重置領取資格。</p>
          </div>
        </div>
        <div class="wood-actions">
          <button class="btn-no" data-val="cancel">不用了，靠實力逆轉</button>
        </div>
      `
    });

    if (!choice || choice === 'cancel' || !['cash', 'tollFree', 'dice2'].includes(choice)) return;
    let res = null;
    if (this.isOnline()) {
      const apiRes = await this.online.dispatchAction('claimCatchUp', { choice });
      if (!apiRes.ok) {
        this.showToast(apiRes.error || '領取失敗，請稍後再試。');
        return;
      }
      res = apiRes.catchUp;
    } else {
      res = this.game.claimCatchUp(actorIdx, choice);
    }
    if (!res) {
      this.showToast('目前無法領取土地公應援。');
      return;
    }
    const tile = this.game.state.tiles[actor.pos];
    audioFx.playCash();
    if (tile) {
      const label = res.cashAdded > 0 ? `應援 +$${res.cashAdded}` : `應援 ${res.itemLabel}`;
      this.renderer.spawnFloatingText(tile.x, tile.y, label, '#FFD43B');
      this.renderer.spawnSparkles(tile.x, tile.y, '#FFD43B', 14);
    }
    this.updateHUD();
    this.showToast(`土地公保佑！已領取「${res.cashAdded > 0 ? `+$${res.cashAdded.toLocaleString()} 旅費` : res.itemLabel}」`);
  }

  openCollectionModal() {
    const s = this.game.state;
    const isGuest = this.game.isGuestView();
    const landTiles = s.tiles.filter((t) => t.type === 'land');
    const stampsAll = new Set([...s.players[0].stamps, ...s.players[1].stamps]);
    const dateMemories = Array.isArray(s.collection.dateMemories) ? s.collection.dateMemories : [];
    const dateTabLabel = isGuest ? '約會' : `約會(${dateMemories.length})`;

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">收集冊</span>
        <h3>圖鑑・印章・約會紀念・名人堂</h3>
      </div>
      <div class="sticky-tabs">
        <div class="tab-bar">
          <button class="tab-btn active" data-tab="chars">角色</button>
          <button class="tab-btn" data-tab="stamps">景點(${stampsAll.size}/${landTiles.length})</button>
          <button class="tab-btn" data-tab="builds">建築</button>
          <button class="tab-btn" data-tab="dates">${dateTabLabel}</button>
          <button class="tab-btn" data-tab="fame">名人堂</button>
        </div>
      </div>
      <div class="wood-body">
        <div id="col-panel" class="col-panel"></div>
      </div>
      <div class="wood-actions">
        <button class="btn-yes" id="col-close">關閉</button>
      </div>
    `;
    const panel = document.getElementById('col-panel');
    const renderTab = (tab) => {
      if (tab === 'chars') {
        panel.innerHTML = CHARACTER_PROFILES.map((c) => {
          const met = s.collection.charactersMet.includes(c.key);
          return `
            <div class="char-row ${met ? 'met' : ''}">
              <img src="${this.assetSrcs.characters[c.key]}" alt="${c.name}" />
              <div>
                <strong>${c.name} <small>· ${c.title}</small></strong>
                <p>${c.summary}</p>
              </div>
            </div>`;
        }).join('');
      } else if (tab === 'stamps') {
        panel.innerHTML = `
          <div class="stamp-grid">
            ${landTiles
              .map((t) => `<span class="stamp-chip ${stampsAll.has(t.id) ? 'got' : ''}">${stampsAll.has(t.id) ? '★' : '○'} ${t.shortName}</span>`)
              .join('')}
          </div>
          ${isGuest
            ? `<p class="sub-hint">訪客模式隱藏私人旅遊照片題與自訂內容。</p>`
            : `<p class="sub-hint">印章與等級／經驗值皆跨季永久保留！照片題槽位待接 Google 相簿。</p>`}
        `;
      } else if (tab === 'builds') {
        panel.innerHTML = `
          <div class="build-section-title">一般景點升級（Lv1–Lv5）</div>
          <div class="build-strip">${BUILDING_STAGES.slice(1)
            .map((st, idx) => `
              <div class="build-card">
                <img src="${this.assetSrcs.buildings[idx]}" alt="${st.name}" />
                <strong>Lv${st.level} ${st.name}</strong>
                <small>租金 ×${st.tollMult}</small>
              </div>`)
            .join('')}</div>
          <div class="build-section-title" style="margin-top:10px">連續地段大型特殊建築（2連／3連整合）</div>
          <div class="build-strip build-strip-special">
            ${Object.values(GRAND_BUILDINGS_CONFIG)
              .map((cfg) => `
                <div class="build-card build-card-special">
                  <img src="${this.assetSrcs.specialBuildings[cfg.type]}" alt="${cfg.name}" />
                  <strong>${cfg.shortName}</strong>
                  <small>連續 ${cfg.requiredTiles} 格・最高 Lv${cfg.maxLevel}</small>
                </div>`)
              .join('')}
          </div>
          <div class="effect-pill" style="margin-top:8px">
            <strong>觀光入股（每日股利）</strong>：不佔建築空地！買地後可隨時投資入股，每日換日領 <strong>$${FACTORY_CONFIG.dailyDividendBase} × 物價指數</strong> 固定股利並享過路費 <strong>+${Math.round((FACTORY_CONFIG.tollBonusMult - 1) * 100)}%</strong>（可與一般建築或大型地標並存，於道路圓盤右下角以金色 <strong>$</strong> 標記）。
          </div>
        `;
      } else if (tab === 'dates') {
        const bond = this.game.getDateBondInfo();
        const totalDates = s.players[0].datesCount || 0;
        const pct = bond.nextLevel
          ? Math.min(100, Math.round((bond.points / bond.nextLevel.minPoints) * 100))
          : 100;
        const nextTxt = bond.nextLevel
          ? `${bond.points} / ${bond.nextLevel.minPoints}（下一階：${bond.nextLevel.title}）`
          : `${bond.points} MAX（已達最高階）`;
        const bondCardHtml = `
          <div class="bond-card">
            <div class="bond-card-head">
              <strong>雙人默契 Lv${bond.level}・${bond.title}</strong>
              <small>累計約會 ${totalDates} 次</small>
            </div>
            <div class="bond-card-perk">目前加成：${bond.perk}（跨季永久保留）</div>
            <div class="bond-bar-track"><div class="bond-bar-fill" style="width:${pct}%"></div></div>
            <div class="sub-hint" style="margin-top:4px;margin-bottom:0">默契進度：${nextTxt}</div>
          </div>
        `;
        if (isGuest) {
          panel.innerHTML = `${bondCardHtml}<div class="private-slot">訪客模式已隱藏雙人專屬約會紀念明信片，僅認領後的雙人玩家可見。</div>`;
        } else if (dateMemories.length === 0) {
          panel.innerHTML = `${bondCardHtml}<p class="sub-hint">還沒有同格約會紀念明信片！當廖老師與冰冰停在同一格時，會觸發該景點專屬的約會劇情並收錄到這裡。</p>`;
        } else {
          panel.innerHTML = `
            ${bondCardHtml}
            <div class="date-memory-list">
              ${dateMemories.map((m) => `
                <div class="date-memory-card">
                  <div class="date-memory-meta">
                    <span>${escapeHtml(m.dateString)} · ${escapeHtml(m.tileName)}</span>
                    <span>${escapeHtml(m.optionTag)}</span>
                  </div>
                  <strong>${escapeHtml(m.outcomeTitle)}</strong>
                  <p>${escapeHtml(m.desc)}</p>
                </div>`).join('')}
            </div>
          `;
        }
      } else {
        panel.innerHTML = s.collection.hallOfFame.length
          ? s.collection.hallOfFame
              .map((r) => `<div class="log-item">🏆 ${r.seasonName} 冠軍：<strong>${r.champion}</strong>（資產 $${r.netWorth.toLocaleString()}）</div>`)
              .join('')
          : `<p class="sub-hint">目前尚未有賽季結算紀錄。可在「賽季」中進行每月賽季結算！</p>`;
      }
    };
    renderTab('chars');
    this.el.modalBox.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.modalBox.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderTab(btn.dataset.tab);
      });
    });
    document.getElementById('col-close').onclick = () => this.closeModal();
  }

  openAccountModal() {
    const hasOnline = Boolean(this.online && this.online.backendAvailable);
    const isOnline = this.isOnline();
    const acc = this.game.state.account;
    const isGuest = this.game.isGuestView();
    const modeSwitchHtml = hasOnline
      ? `
        <div class="mode-switch-row">
          <button class="btn-wood-opt ${isOnline ? 'selected' : ''}" id="mode-online" type="button">線上正式局</button>
          <button class="btn-wood-opt ${!isOnline ? 'selected' : ''}" id="mode-local" type="button">本機試玩</button>
        </div>`
      : '';

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';

    if (isOnline) {
      const user = this.online.getUserSummary();
      const role = this.online.viewerRole;
      const roleText = role === 'liao' ? '廖老師（主帳號）' : role === 'bingbing' ? '冰冰（已核准）' : '訪客（唯讀觀戰）';
      const syncLabel = this.online.syncStatus === 'live' ? '即時連線' : this.online.syncStatus === 'polling' ? '觀戰輪詢' : '同步中';
      const bbStatusLabel = {
        unclaimed: '尚未認領',
        pending: this.online.pendingApplicant
          ? '你已送出申請，等待廖老師核准一次'
          : role === 'liao'
            ? `申請中（${escapeHtml(this.online.pendingClaimName || acc.bingbingPendingDisplayName || '冰冰申請者')}${this.online.pendingClaimEmail ? `｜${escapeHtml(this.online.pendingClaimEmail)}` : ''}）`
            : '有申請等待核准中',
        approved: `已核准認領（${escapeHtml(acc.bingbingDisplayName || '冰冰')}）`
      }[acc.bingbingStatus] || '尚未認領';
      const authHint = this.online.lastAuthHint;
      const showExtLink = this.online.isEmbedded() || Boolean(authHint?.needsExternalBrowser);
      const extUrl = escapeHtml(this.online.getStandaloneSignInUrl());

      this.el.modalBox.innerHTML = `
        <div class="wood-header">
          <span class="modal-badge badge-green">線上正式局</span>
          <h3>雙手機連線與帳號認領</h3>
        </div>
        <div class="wood-body">
          ${modeSwitchHtml}
          <div class="auth-panel">
            <div class="auth-user-row">
              <span class="auth-user-name">${user ? `已登入：${escapeHtml(user.displayName)}` : '尚未登入 Google 帳號'}</span>
              <span class="sync-pill ${this.online.syncStatus === 'live' ? 'is-live' : ''}">${syncLabel}</span>
            </div>
            <div class="meta-line" style="margin-bottom:0">目前角色：<strong>${roleText}</strong></div>
            <div class="inline-btns">
              ${user
                ? `<button class="btn-wood-opt" id="acc-signout" type="button">登出帳號</button>`
                : `<button class="google-signin-btn" id="acc-signin" type="button">使用 Google 帳號登入</button>`}
            </div>
            ${authHint && !authHint.ok ? `<div class="sub-hint" style="color:#b3385b">登入視窗未完成（${escapeHtml(authHint.code || 'blocked')}），若在內嵌視窗請點下方在新分頁開啟。</div>` : ''}
            ${showExtLink && !user ? `<a class="ext-signin-link" href="${extUrl}" target="_blank" rel="noopener noreferrer">在新分頁開啟以登入 Google</a>` : ''}
          </div>

          <div class="private-slot">
            <div><strong>廖老師主帳號：</strong>${acc.liaoClaimed ? `已認領 ✅（${escapeHtml(acc.liaoDisplayName || '廖老師')}）` : '尚未認領'}</div>
            <div><strong>冰冰角色：</strong>${bbStatusLabel}</div>
            <div class="inline-btns">
              ${user && !acc.liaoClaimed
                ? `<button class="btn-yes" id="acc-claim-liao" type="button">認領廖老師主帳號</button>`
                : ''}
              ${user && acc.liaoClaimed && role !== 'liao' && acc.bingbingStatus === 'unclaimed'
                ? `<button class="btn-sub" id="acc-req-bb" type="button">申請認領冰冰角色</button>`
                : ''}
              ${user && role === 'liao' && acc.bingbingStatus === 'pending'
                ? `<button class="btn-yes" id="acc-approve-bb" type="button">核准冰冰認領（一次）</button>
                   <button class="btn-no" id="acc-reject-bb" type="button">退回申請</button>`
                : ''}
              ${user && role === 'liao' && acc.bingbingStatus === 'approved'
                ? `<button class="btn-no" id="acc-revoke-bb" type="button">解除冰冰綁定</button>`
                : ''}
            </div>
          </div>

          <p class="sub-hint">線上正式局與本機試玩完全隔離；訪客僅可觀看棋盤公開進度，無法擲骰、重置或查看私人約會明信片與自訂回憶題。</p>
          ${!this.isStandaloneDisplayMode() && location.protocol !== 'file:' ? `<div class="inline-btns"><button class="btn-wood-opt" id="acc-pwa" type="button">📲 加入手機主畫面（全螢幕遊玩）</button></div>` : ''}
        </div>
        <div class="wood-actions">
          <button class="btn-yes" id="acc-close" type="button">完成</button>
        </div>
      `;

      document.getElementById('mode-online')?.addEventListener('click', () => { this._importStagingDraft = null; this.online.switchMode('online'); this.openAccountModal(); });
      document.getElementById('mode-local')?.addEventListener('click', () => { this._importStagingDraft = null; this.online.switchMode('local'); this.openAccountModal(); });
      document.getElementById('acc-pwa')?.addEventListener('click', () => this.triggerPwaInstall());
      document.getElementById('acc-signin')?.addEventListener('click', async () => {
        const res = await this.online.signIn();
        if (res.redirected) return;
        if (!res.ok) this.showToast('請改用新分頁開啟以完成 Google 登入');
        else this.showToast('Google 登入成功！');
        this.openAccountModal();
      });
      document.getElementById('acc-signout')?.addEventListener('click', async () => {
        await this.online.signOut();
        this.showToast('已登出帳號，切換為訪客觀戰');
        this.openAccountModal();
      });
      document.getElementById('acc-claim-liao')?.addEventListener('click', async () => {
        const res = await this.online.dispatchAction('claimLiao');
        this.showToast(res.ok ? '已認領「廖老師」主帳號！' : (res.error || '認領失敗'));
        this.openAccountModal();
      });
      document.getElementById('acc-req-bb')?.addEventListener('click', async () => {
        const res = await this.online.dispatchAction('requestBingbing');
        this.showToast(res.ok ? '已送出「冰冰」認領申請，等待廖老師核准' : (res.error || '申請失敗'));
        this.openAccountModal();
      });
      document.getElementById('acc-approve-bb')?.addEventListener('click', async () => {
        const res = await this.online.dispatchAction('approveBingbing');
        this.showToast(res.ok ? '已核准冰冰認領，正式開啟雙手機對局！' : (res.error || '核准失敗'));
        this.openAccountModal();
      });
      document.getElementById('acc-reject-bb')?.addEventListener('click', async () => {
        const res = await this.online.dispatchAction('rejectBingbing');
        this.showToast(res.ok ? '已退回申請' : (res.error || '操作失敗'));
        this.openAccountModal();
      });
      document.getElementById('acc-revoke-bb')?.addEventListener('click', async () => {
        const ok = await this.showConfirmDialog({
          title: '解除冰冰角色綁定',
          badge: '權限管理',
          badgeClass: 'badge-red',
          body: '<p>確定要解除目前綁定的冰冰 Google 帳號嗎？解除後該帳號將立即失去私人回憶與操作權限，並可重新核准新帳號。</p>',
          yesText: '確認解除',
          noText: '取消'
        });
        if (!ok) {
          this.openAccountModal();
          return;
        }
        const res = await this.online.dispatchAction('revokeBingbing');
        this.showToast(res.ok ? '已解除冰冰角色綁定' : (res.error || '操作失敗'));
        this.openAccountModal();
      });
      document.getElementById('acc-close').onclick = () => this.closeModal();
      return;
    }

    const statusLabel = {
      unclaimed: '尚未認領',
      pending: '申請中（待廖老師核准一次）',
      approved: '已核准認領'
    }[acc.bingbingStatus];

    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-blue">本機試玩</span>
        <h3>角色認領與訪客權限</h3>
      </div>
      <div class="wood-body">
        ${modeSwitchHtml}
        <p>目前檢視身份：<strong>${acc.activeRole === 'liao' ? '廖老師（已認領）' : acc.activeRole === 'bingbing' ? '冰冰' : '訪客（唯讀觀戰）'}</strong></p>
        <div class="role-switch">
          <button class="btn-wood-opt ${acc.activeRole === 'liao' ? 'selected' : ''}" data-role="liao">廖老師</button>
          <button class="btn-wood-opt ${acc.activeRole === 'bingbing' ? 'selected' : ''}" data-role="bingbing">冰冰</button>
          <button class="btn-wood-opt ${acc.activeRole === 'guest' ? 'selected' : ''}" data-role="guest">訪客觀看</button>
        </div>
        <div class="private-slot">
          <div><strong>廖老師認領狀態：</strong>主帳號已認領 ✅</div>
          <div><strong>冰冰認領狀態：</strong>${statusLabel}</div>
          <div class="inline-btns">
            ${acc.bingbingStatus === 'unclaimed' && acc.activeRole === 'bingbing'
              ? `<button class="btn-sub" id="acc-apply">送出冰冰認領申請</button>`
              : ''}
            ${acc.bingbingStatus === 'pending' && acc.activeRole === 'liao'
              ? `<button class="btn-yes" id="acc-approve">核准冰冰認領（一次）</button>`
              : ''}
          </div>
        </div>
        <label class="toggle-row">
          <input type="checkbox" id="acc-hotseat" ${acc.localHotseat ? 'checked' : ''} ${isGuest ? 'disabled' : ''} />
          本機雙人試玩模式（允許同一裝置交替操作兩位玩家）
        </label>
        <p class="sub-hint">本機試玩進度只保存於此瀏覽器，與線上正式局完全隔離；訪客模式已嚴格封鎖所有修改權限。</p>
      </div>
      <div class="wood-actions">
        <button class="btn-yes" id="acc-close">完成</button>
      </div>
    `;
    document.getElementById('mode-online')?.addEventListener('click', () => { this._importStagingDraft = null; this.online.switchMode('online'); this.openAccountModal(); });
    document.getElementById('mode-local')?.addEventListener('click', () => { this._importStagingDraft = null; this.online.switchMode('local'); this.openAccountModal(); });
    this.el.modalBox.querySelectorAll('[data-role]').forEach((b) => {
      b.onclick = () => {
        this.game.setAccountRole(b.dataset.role);
        this.openAccountModal();
      };
    });
    const applyBtn = document.getElementById('acc-apply');
    if (applyBtn) applyBtn.onclick = () => { this.game.applyBingbingClaim(); this.openAccountModal(); };
    const approveBtn = document.getElementById('acc-approve');
    if (approveBtn) approveBtn.onclick = () => { this.game.approveBingbingClaim(); this.openAccountModal(); };
    document.getElementById('acc-hotseat').onchange = (e) => this.game.setLocalHotseat(e.target.checked);
    document.getElementById('acc-close').onclick = () => this.closeModal();
  }

  openSeasonModal() {
    const isGuest = this.game.isGuestView();
    const isOnline = this.isOnline();
    const isLiaoOnline = isOnline && this.online.viewerRole === 'liao';
    const hasPending = Boolean(this.game.state.pendingTurn);
    const pendingRolloverNote = isOnline && this.game.state.pendingDayRollover
      ? `<div class="private-slot">台灣時間已跨日！將於當前回合待決事件完成後自動換日並發放股利。</div>`
      : '';

    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">${escapeHtml(this.game.state.seasonName)}</span>
          <h3>${isOnline ? '線上賽季與台灣時間換日' : '賽季、換日與重置'}</h3>
        </div>
        <div class="wood-body">
          <p>目前第 <strong>${this.game.state.day}</strong> 天（${this.game.currentDateString}），物價指數 <strong>×${this.game.priceIndex.toFixed(1)}</strong>。</p>
          <div class="effect-pill">
            ${isOnline ? SEASON_CONFIG.onlineDayPolicy : `${SEASON_CONFIG.localDayPolicy}<br/>${SEASON_CONFIG.onlineDayPolicy}`}
          </div>
          ${pendingRolloverNote}
          <p class="sub-hint">「每月賽季重置」會結算冠軍寫入名人堂，重置現金／地產／建築／道具，並<strong>永久保留人物等級、經驗、景點印章、角色圖鑑、約會默契與自訂回憶題</strong>。</p>
          ${isGuest ? `<div class="private-slot">訪客模式唯讀：已鎖定所有重置、換日與資料修改操作。</div>` : ''}
          ${isOnline && !isGuest && !isLiaoOnline ? `<div class="private-slot">線上正式局的賽季結算與重置僅限廖老師主帳號執行。</div>` : ''}
          ${hasPending ? `<div class="private-slot">尚有未結算事件，請先完成當前回合後再換日或重置。</div>` : ''}
        </div>
        <div class="wood-actions">
          ${isOnline
            ? (isLiaoOnline ? `<button class="btn-yes" data-val="season" ${hasPending ? 'disabled' : ''}>每月賽季重置</button>` : '')
            : (!isGuest ? `
                <button class="btn-sub" data-val="nextday" ${hasPending ? 'disabled' : ''}>試玩：跳到明天</button>
                <button class="btn-yes" data-val="season">每月賽季重置</button>
                <button class="btn-no" data-val="full">全部重來</button>
              ` : '')}
          <button class="btn-wood-opt" data-val="close" style="flex:0 0 auto">關閉</button>
        </div>
      `
    }).then(async (val) => {
      if (isGuest) return;
      if (isOnline) {
        if (val === 'season' && isLiaoOnline) {
          const out = await this.online.dispatchAction('seasonReset');
          if (!out.ok) {
            this.showToast(out.error || '賽季重置失敗');
            return;
          }
          this.renderer.clearEffects();
          this.renderer.syncPlayerVisualsImmediate();
          if (out.seasonSummary) await this.showSeasonChampionModal(out.seasonSummary);
        }
        return;
      }
      if (val === 'nextday') {
        const info = this.game.advanceToNextDay();
        if (info.blocked) {
          this.showToast(info.blocked === 'pendingTurn' ? '尚有未結算事件，無法換日！' : '訪客模式無法操作！');
          return;
        }
        await this.showNewDayModal(info);
        if (info.seasonSummary) await this.showSeasonChampionModal(info.seasonSummary);
      } else if (val === 'season') {
        const rec = this.game.monthlySeasonReset({ advanceToNextMonth: true });
        if (!rec) return;
        this.renderer.clearEffects();
        this.renderer.syncPlayerVisualsImmediate();
        await this.showSeasonChampionModal(rec);
      } else if (val === 'full') {
        if (!this.game.resetFullGame()) return;
        this.renderer.clearEffects();
        this.renderer.syncPlayerVisualsImmediate();
        this.showToast('已重新開始全新一局！');
      }
    });
  }

  openLogModal() {
    const canReplayReport = Boolean(this.isOnline() && this.online?.lastCatchUpReport);
    const items = this.game.state.logs
      .map((l) => `<div class="log-item log-${escapeHtml(l.type || 'info')}"><span class="log-day">D${l.day}</span> ${escapeHtml(l.text)}</div>`)
      .join('');
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-blue">冒險紀錄</span>
          <h3>近期環島動態</h3>
        </div>
        <div class="wood-body log-list">${items}</div>
        <div class="wood-actions">
          ${canReplayReport ? `<button class="btn-sub" data-val="report">查看上次上線戰報</button>` : ''}
          <button class="btn-yes" data-val="close">關閉</button>
        </div>
      `
    }).then((val) => {
      if (val === 'report' && this.online?.lastCatchUpReport) {
        this.openOnlineCatchUpModal(this.online.lastCatchUpReport);
      }
    });
  }

  isStandaloneDisplayMode() {
    return Boolean(
      (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator?.standalone
    );
  }

  async triggerPwaInstall() {
    const promptEvt = window.__RICH4_PWA_PROMPT__;
    if (promptEvt && typeof promptEvt.prompt === 'function') {
      try {
        promptEvt.prompt();
        const choice = await promptEvt.userChoice;
        window.__RICH4_PWA_PROMPT__ = null;
        if (choice?.outcome === 'accepted') {
          this.showToast('已加入主畫面，下次可直接全螢幕啟動！');
          this.closeModal();
          return;
        }
      } catch (_) {
        window.__RICH4_PWA_PROMPT__ = null;
      }
    }
    this.openPwaInstallGuideModal();
  }

  openPwaInstallGuideModal() {
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">全螢幕遊玩</span>
          <h3>加入手機主畫面</h3>
        </div>
        <div class="wood-body">
          <p>將「台灣地圖大富翁」加到桌面，每次點開直接全螢幕環島、不會被網址列遮住：</p>
          <div class="private-slot" style="margin-top:8px">
            <strong>iPhone / iPad（Safari）</strong>
            <ol class="pwa-steps">
              <li>點擊下方「分享」按鈕（方框箭頭圖示）。</li>
              <li>滑動選擇「加入主畫面」→ 右上角點「新增」。</li>
            </ol>
          </div>
          <div class="private-slot" style="margin-top:8px">
            <strong>Android（Chrome）</strong>
            <ol class="pwa-steps">
              <li>點擊右上角「⋮」選單按鈕。</li>
              <li>選擇「安裝應用程式」或「加到主畫面」。</li>
            </ol>
          </div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="ok">我知道了</button>
        </div>
      `
    });
  }

  maybeShowOnlineCatchUpReport() {
    if (!this.isOnline() || this.isBusy || this.game.state.pendingTurn) return false;
    if (this.el.modalBackdrop.classList.contains('open')) return false;
    const report = this.online.getCatchUpReport();
    if (!report) return false;
    this.openOnlineCatchUpModal(report);
    return true;
  }

  async openOnlineCatchUpModal(report) {
    if (!report) return;
    const fmtDelta = (val) => {
      const n = Math.round(Number(val || 0));
      if (n === 0) return '<span class="report-delta-sub">持平</span>';
      const cls = n > 0 ? 'report-delta-pos' : 'report-delta-neg';
      const sign = n > 0 ? '+' : '-';
      return `<span class="${cls}">${sign}$${Math.abs(n).toLocaleString()}</span>`;
    };

    const deltaCards = [0, 1]
      .map((i) => {
        const p = this.game.state.players[i];
        return `
          <div class="report-delta-card">
            <div class="report-delta-head">
              <span class="report-delta-dot" style="background:${p.color}"></span>
              <span>${escapeHtml(p.name)}</span>
            </div>
            <div class="report-delta-cash">$${Number(report.currentMoney?.[i] ?? p.money).toLocaleString()}</div>
            <div class="report-delta-sub">現金 ${fmtDelta(report.deltas?.money?.[i])}</div>
            <div class="report-delta-sub">總資產 $${Number(report.currentNetWorth?.[i] ?? this.game.getNetWorth(i)).toLocaleString()}（${fmtDelta(report.deltas?.netWorth?.[i])}）</div>
          </div>`;
      })
      .join('');

    let rolloverHtml = '';
    if (report.rollover) {
      const r = report.rollover;
      const div0 = Number(r.dividends?.[0] || 0);
      const div1 = Number(r.dividends?.[1] || 0);
      const gr0 = Number(r.grandRevenue?.[0] || 0);
      const gr1 = Number(r.grandRevenue?.[1] || 0);
      const m0 = Array.isArray(r.museumItems?.[0]) ? r.museumItems[0] : [];
      const m1 = Array.isArray(r.museumItems?.[1]) ? r.museumItems[1] : [];
      const itemParts = [];
      if (m0.length) itemParts.push(`廖獲贈 ${escapeHtml(m0.join('、'))}`);
      if (m1.length) itemParts.push(`冰獲贈 ${escapeHtml(m1.join('、'))}`);
      rolloverHtml = `
        <div class="report-highlight">
          <strong>📅 第 ${Number(r.day || report.day)} 天換日結算（${escapeHtml(r.dateString || report.dateString)}）</strong><br/>
          觀光股利：廖 +$${div0.toLocaleString()} ／ 冰 +$${div1.toLocaleString()}
          ${gr0 || gr1 ? `<br/>地標營運：廖 +$${gr0.toLocaleString()} ／ 冰 +$${gr1.toLocaleString()}` : ''}
          ${itemParts.length ? `<br/>博物館研發：${itemParts.join('、')}` : ''}
          ${r.lotteryDraw?.entries.some(Boolean) ? `<br/>基隆樂透：${this.describeLotteryDraw(r.lotteryDraw)}` : ''}
          <br/>物價指數：×${Number(r.prevPriceIndex || 1).toFixed(1)} → ×${Number(r.newPriceIndex || 1).toFixed(1)}
        </div>`;
    }

    let dateHtml = '';
    if (Array.isArray(report.newDateMemories) && report.newDateMemories.length > 0) {
      const dm = report.newDateMemories[0];
      dateHtml = `
        <div class="report-highlight is-date">
          <strong>💕 最新同格約會明信片・${escapeHtml(dm.tileName || '環島景點')}</strong><br/>
          ${escapeHtml(dm.outcomeTitle || '甜蜜約會完成')}：${escapeHtml(dm.desc || '')}
        </div>`;
    }

    const logRows = (Array.isArray(report.missedLogs) ? report.missedLogs : [])
      .map(
        (l) => `
          <div class="report-log-row">
            <span class="report-log-time">${escapeHtml(l.at || `D${l.day || report.day}`)}</span>
            <span>${escapeHtml(l.text || '')}</span>
          </div>`
      )
      .join('');

    const turnBanner = report.isMyTurn
      ? `<div class="report-turn-banner is-mine">輪到你了！今日剩 ${report.rollsLeft} 次擲骰</div>`
      : `<div class="report-turn-banner is-wait">目前輪到對手，可先巡視棋盤與動態</div>`;

    await this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">離開期間戰報</span>
          <h3>上線戰報・第 ${report.day} 天（${escapeHtml(report.dateString || '')}）</h3>
        </div>
        <div class="wood-body">
          <div class="report-delta-grid">${deltaCards}</div>
          ${rolloverHtml}
          ${dateHtml}
          ${logRows ? `<div class="report-timeline">${logRows}</div>` : '<p class="sub-hint">目前沒有其他動態紀錄。</p>'}
          ${turnBanner}
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="ok">${report.isMyTurn ? '輪到我了！開始回合' : '先看棋盤'}</button>
        </div>
      `
    });
    this.online?.markCatchUpSeen();
  }

  renderCurrentPendingStepOnly() {
    const pt = this.game.state.pendingTurn;
    if (!pt || !pt.stepQueue.length) return;
    const step = pt.stepQueue[0];
    if (step.kind === 'buyLand') {
      this.showBuyLandDialog(this.game.state.tiles[step.tileId], this.game.state.players[pt.actorIdx], step.quizDone);
    }
  }

  showInfoDialog({ title, sprite, badge, badgeClass, body, yesText = '確定' }) {
    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge ${badgeClass || 'badge-gold'}">${badge || '事件'}</span>
          <h3>${title}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          ${sprite ? `<img class="modal-char" src="${sprite}" alt="${title}" />` : ''}
          <div class="dialog-copy">${body}</div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="ok">${yesText}</button>
        </div>
      `
    });
  }

  showConfirmDialog({ title, sprite, badge, badgeClass, body, yesText = 'YES', noText = 'NO' }) {
    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge ${badgeClass || 'badge-red'}">${badge || '確認'}</span>
          <h3>${title}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          ${sprite ? `<img class="modal-char" src="${sprite}" alt="${title}" />` : ''}
          <div class="dialog-copy">${body}</div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="yes">${yesText}</button>
          <button class="btn-no" data-val="no">${noText}</button>
        </div>
      `
    }).then((val) => val === 'yes');
  }

  showModal({ html, dismissable = false }) {
    return new Promise((resolve) => {
      this.el.modalBackdrop.classList.add('open');
      this.el.modalBackdrop.dataset.dismissable = String(dismissable);
      this.el.modalBox.innerHTML = html;

      this.el.modalBox.querySelectorAll('[data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.val;
          this.closeModal();
          resolve(val);
        });
      });
    });
  }

  closeModal() {
    this.el.modalBackdrop.classList.remove('open');
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffleQuizOptionsLocal(item) {
  if (!item || !Array.isArray(item.options) || item.options.length < 2) return item;
  const order = item.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const newOptions = order.map((idx) => item.options[idx]);
  const newAnswer = order.indexOf(item.answer);
  return {
    ...item,
    options: newOptions,
    answer: newAnswer >= 0 ? newAnswer : 0
  };
}

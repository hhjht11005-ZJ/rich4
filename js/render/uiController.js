/**
 * 台灣地圖大富翁 — UI 控制器與復古木框對話框系統
 * 嚴格遵守 color_logic 與版面紀律：
 * - 紅：ON SALE / 回合提示 / 冰冰玩家識別
 * - 金：金錢 / 回合高亮邊框 / 黃色位置箭頭
 * - 藍：廖老師玩家識別
 * - 羊皮紙面板、棕木框對話框、粉 YES (#E86487)、青 NO (#2FA4A9)、橘 GO (#F5821F)
 */
import { BUILDING_STAGES, FACTORY_CONFIG, SEASON_CONFIG } from '../data/playersConfig.js';
import { CHARACTER_PROFILES } from '../data/cardsData.js';
import { audioFx } from '../engine/audioFx.js';

export class UIController {
  constructor(gameState, renderer, assetSrcs) {
    this.game = gameState;
    this.renderer = renderer;
    this.assetSrcs = assetSrcs; // { buildings: [...], characters: {...}, vehicles: {...} }

    this.el = {
      hudTop: document.getElementById('hud-top'),
      hudBottom: document.getElementById('hud-bottom'),
      p0Card: document.getElementById('player-0-card'),
      p1Card: document.getElementById('player-1-card'),
      dateText: document.getElementById('hud-date'),
      dayBadge: document.getElementById('hud-day'),
      priceBadge: document.getElementById('hud-price'),
      camBtn: document.getElementById('btn-camera'),
      muteBtn: document.getElementById('btn-mute'),
      goBtn: document.getElementById('btn-go'),
      diceResult: document.getElementById('dice-result'),
      diceBtns: [...document.querySelectorAll('.dice-opt')],
      turnTag: document.getElementById('turn-tag'),
      guestBanner: document.getElementById('guest-banner'),
      modalBackdrop: document.getElementById('modal-backdrop'),
      modalBox: document.getElementById('modal-box'),
      toast: document.getElementById('toast-msg')
    };

    this.isAnimating = false;
    this.toastTimer = null;
    this.bindUI();
    this.game.onChange(() => this.updateHUD());
    this.updateHUD();
    setTimeout(() => this.syncSafeInsets(), 60);
    window.addEventListener('resize', () => setTimeout(() => this.syncSafeInsets(), 60));
  }

  syncSafeInsets() {
    const topH = this.el.hudTop ? this.el.hudTop.getBoundingClientRect().height + 10 : 96;
    const botH = this.el.hudBottom ? this.el.hudBottom.getBoundingClientRect().height + 10 : 104;
    this.renderer.setSafeInsets(topH, botH, 10);
  }

  bindUI() {
    this.el.goBtn.addEventListener('click', () => this.handleRoll());
    this.el.camBtn.addEventListener('click', () => {
      const mode = this.renderer.toggleCameraMode();
      this.el.camBtn.textContent = mode === 'full' ? '跟隨' : '全圖';
      this.showToast(mode === 'full' ? '已切換：全圖總覽' : '已切換：跟隨棋子鏡頭');
    });
    this.el.muteBtn.addEventListener('click', () => {
      const m = audioFx.toggleMute();
      this.el.muteBtn.textContent = m ? '靜音' : '音效';
      this.el.muteBtn.classList.toggle('is-muted', m);
    });
    this.el.diceBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.isAnimating) return;
        const cnt = Number(btn.dataset.dice);
        if (!this.game.setSelectedDiceCount(cnt)) {
          this.showToast(cnt === 2 ? '雙骰卡不足！' : '三骰卡不足！');
        }
      });
    });

    document.getElementById('btn-collection').addEventListener('click', () => this.openCollectionModal());
    document.getElementById('btn-account').addEventListener('click', () => this.openAccountModal());
    document.getElementById('btn-log').addEventListener('click', () => this.openLogModal());
    document.getElementById('btn-season').addEventListener('click', () => this.openSeasonModal());

    // 點擊玩家卡片查看台詞與資產摘要
    this.el.p0Card.addEventListener('click', () => this.openPlayerModal(0));
    this.el.p1Card.addEventListener('click', () => this.openPlayerModal(1));

    // 點擊遮罩不隨意關閉必須抉擇的回合彈窗；一般檢視彈窗才可點外關閉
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
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), 2200);
  }

  updateHUD() {
    const s = this.game.state;
    const isGuest = this.game.isGuestView();
    const canAct = this.game.canActiveRoleAct();

    for (let i = 0; i < 2; i++) {
      const p = s.players[i];
      const card = i === 0 ? this.el.p0Card : this.el.p1Card;
      const isTurn = s.currentPlayer === i;
      card.classList.toggle('active-turn', isTurn);
      card.querySelector('.p-money').textContent = `$${p.money.toLocaleString()}`;
      card.querySelector('.p-meta').textContent = `Lv${p.level} · 剩${p.rollsLeft}骰`;
      const landCount = s.tiles.filter((t) => t.owner === i).length;
      card.querySelector('.p-sub').textContent = `${landCount}地 · 資產$${Math.round(this.game.getNetWorth(i) / 1000)}k`;
      const dots = card.querySelector('.p-rolls');
      dots.innerHTML = [0, 1, 2]
        .map((k) => `<span class="roll-dot ${k < p.rollsLeft ? 'on' : ''}"></span>`)
        .join('');
    }

    this.el.dateText.textContent = this.game.currentDateString;
    this.el.dayBadge.textContent = `第${s.day}天`;
    const pi = this.game.priceIndex;
    this.el.priceBadge.textContent = `物價×${pi.toFixed(1)}`;
    this.el.priceBadge.classList.toggle('is-high', pi >= 1.5);
    this.el.camBtn.textContent = this.renderer.cameraMode === 'full' ? '跟隨' : '全圖';

    const ap = this.game.activePlayer;
    this.el.turnTag.textContent = `${ap.name}回合`;
    this.el.turnTag.style.background = ap.color;

    // 骰子選項
    this.el.diceBtns.forEach((btn) => {
      const cnt = Number(btn.dataset.dice);
      const selected = s.selectedDiceCount === cnt;
      btn.classList.toggle('selected', selected);
      if (cnt === 2) {
        btn.innerHTML = `2骰<small>${ap.items.dice2}</small>`;
        btn.disabled = this.isAnimating || !canAct || ap.items.dice2 <= 0;
      } else if (cnt === 3) {
        btn.innerHTML = `3骰<small>${ap.items.dice3}</small>`;
        btn.disabled = this.isAnimating || !canAct || ap.items.dice3 <= 0;
      } else {
        btn.innerHTML = `1骰<small>∞</small>`;
        btn.disabled = this.isAnimating || !canAct;
      }
    });

    // 訪客模式鎖定操作
    this.el.guestBanner.classList.toggle('show', isGuest);
    this.el.goBtn.disabled = this.isAnimating || !canAct || ap.rollsLeft <= 0;
    this.el.goBtn.textContent = isGuest ? '觀看中' : this.isAnimating ? '...' : 'GO';

    if (s.lastDice.length > 0 && !this.isAnimating) {
      this.el.diceResult.innerHTML =
        s.lastDice.map((v) => `<span class="die-face">${v}</span>`).join('') +
        `<span class="die-sum">=${s.lastDiceSum}</span>`;
    } else if (!this.isAnimating) {
      this.el.diceResult.innerHTML = `<span class="die-placeholder">待擲骰</span>`;
    }
  }

  /**
   * 完整擲骰 -> 搖晃節拍 -> 弧線跳格 -> 擦身檢查（最多 1 次）-> 同格約會 / 景點結算 -> 嚴格交替換人
   */
  async handleRoll(forcedDice = null, opts = {}) {
    if (this.isAnimating) return null;
    if (!this.game.canActiveRoleAct() && !opts.bypassLock) {
      this.showToast(this.game.isGuestView() ? '訪客模式僅供觀看喔！' : '現在不是你的回合～');
      return null;
    }
    const actorIdx = this.game.state.currentPlayer;
    if (this.game.state.players[actorIdx].rollsLeft <= 0) return null;

    this.isAnimating = true;
    this.game.state.phase = 'rolling';
    this.updateHUD();

    const rollInfo = this.game.rollDice(forcedDice);
    if (!rollInfo) {
      this.isAnimating = false;
      this.updateHUD();
      return null;
    }

    // 擲骰搖晃動畫（animation_director 節拍）
    const rollCount = opts.fast ? 1 : 9;
    this.el.diceResult.classList.add('is-shaking');
    for (let r = 0; r < rollCount; r++) {
      const fake = rollInfo.dice.map(() => 1 + Math.floor(Math.random() * 6));
      this.el.diceResult.innerHTML = fake.map((v) => `<span class="die-face">${v}</span>`).join('');
      audioFx.playDiceTick();
      await sleep(opts.fast ? 20 : 75);
    }
    this.el.diceResult.classList.remove('is-shaking');
    this.el.diceResult.innerHTML =
      rollInfo.dice.map((v) => `<span class="die-face">${v}</span>`).join('') +
      `<span class="die-sum">=${rollInfo.sum}</span>`;

    // 逐格弧線跳動移動
    this.game.state.phase = 'moving';
    const actor = this.game.state.players[actorIdx];
    const other = this.game.state.players[1 - actorIdx];
    const totalSteps = rollInfo.sum;
    const hopMs = opts.fast ? 35 : totalSteps > 10 ? 155 : 225;

    let passTriggeredThisMove = false;
    let passedStart = false;
    let passEvtPending = null;

    for (let step = 1; step <= totalSteps; step++) {
      const prevPos = actor.pos;
      const nextPos = (prevPos + 1) % 36;
      actor.pos = nextPos;
      audioFx.playHop();
      await this.renderer.animateHop(actorIdx, prevPos, nextPos, hopMs);

      if (nextPos === 0 && step < totalSteps) {
        passedStart = true;
      }

      // 擦身事件：移動過程中經過對方（不含最後停留格；同次移動最多觸發 1 次）
      if (step < totalSteps && !passTriggeredThisMove && nextPos === other.pos) {
        passTriggeredThisMove = true;
        passEvtPending = this.game.triggerPassByEvent(opts.forcePassMood || null, opts.forcePassAmount || null);
        const t = this.game.state.tiles[nextPos];
        if (passEvtPending.signed >= 0) {
          audioFx.playCash();
          this.renderer.spawnFloatingText(t.x, t.y, `擦身 +$${passEvtPending.amount}`, '#FFD43B');
          this.renderer.spawnSparkles(t.x, t.y, '#FFD43B', 14);
        } else {
          audioFx.playQuarrel();
          this.renderer.spawnFloatingText(t.x, t.y, `吵架 -$${passEvtPending.amount}`, '#FF6B6B');
        }
      }
    }

    const landedTile = this.game.state.tiles[actor.pos];

    // 先領經過起點獎金
    if (passedStart) {
      const bonus = this.game.passStartBonus(actorIdx);
      this.renderer.spawnFloatingText(this.game.state.tiles[0].x, this.game.state.tiles[0].y, `+$${bonus}`, '#FFD43B');
      audioFx.playCash();
    }

    // 若觸發擦身事件，先顯示雙人擦身彈窗
    if (passEvtPending && !opts.skipModals) {
      await this.showPassByModal(passEvtPending);
    }

    // 若停在同一格（約會事件），優先或接著觸發
    if (actor.pos === other.pos && !opts.skipModals) {
      const dateEvt = this.game.pickDateEvent();
      audioFx.playDate();
      this.renderer.spawnSparkles(landedTile.x, landedTile.y, '#FF8FB1', 16);
      await this.showDateModal(dateEvt, actorIdx);
    }

    // 依停留格子結算
    if (!opts.skipModals) {
      await this.resolveLandedTile(landedTile, actorIdx, opts);
    }

    // 嚴格交替換另一位玩家（若雙方當日 3 次用完，進入隔天）
    const endInfo = this.game.endTurn();
    if (endInfo.newDayTriggered) {
      this.showToast(`進入第 ${this.game.state.day} 天（${this.game.currentDateString}）雙人恢復 3 骰！`);
    }

    this.game.state.phase = 'idle';
    this.isAnimating = false;
    this.updateHUD();
    return { rollInfo, landedTile, passEvt: passEvtPending, endInfo };
  }

  async resolveLandedTile(tile, actorIdx, opts = {}) {
    if (tile.type === 'start') {
      const bonus = this.game.passStartBonus(actorIdx);
      audioFx.playCash();
      this.renderer.spawnFloatingText(tile.x, tile.y, `起點 +$${bonus}`, '#FFD43B');
      await this.showInfoDialog({
        title: '抵達台北車站起點！',
        sprite: this.assetSrcs.characters.caishen,
        badge: '環島獎勵',
        badgeClass: 'badge-gold',
        body: `恭喜停在起點，立刻領取環島補助旅費 <strong>+$${bonus.toLocaleString()}</strong> 並獲得 +25 XP！`,
        yesText: '收下出發'
      });
      return;
    }

    if (tile.type === 'chance') {
      const res = this.game.drawChanceCard(actorIdx);
      audioFx.playCash();
      this.renderer.spawnSparkles(tile.x, tile.y, '#FFD43B', 14);
      await this.showInfoDialog({
        title: `機會・${res.card.title}`,
        sprite: this.assetSrcs.characters[res.card.character],
        badge: '機會卡',
        badgeClass: 'badge-green',
        body: `<p>${res.card.text}</p><div class="effect-pill">${res.resultText}</div>`,
        yesText: '太棒了'
      });
      return;
    }

    if (tile.type === 'news') {
      const res = this.game.drawNewsCard(actorIdx);
      if (res.card.effect.type === 'money' && res.card.effect.amount < 0) audioFx.playQuarrel();
      else audioFx.playCash();
      await this.showInfoDialog({
        title: `新聞・${res.card.title}`,
        sprite: this.assetSrcs.characters[res.card.character],
        badge: '突發新聞',
        badgeClass: 'badge-blue',
        body: `<p>${res.card.text}</p><div class="effect-pill">${res.resultText}</div>`,
        yesText: '知道了'
      });
      // 土狗追趕：額外往前衝 N 格（不再觸發二次新聞以避免無窮迴圈）
      if (res.card.effect.type === 'advance') {
        const actor = this.game.state.players[actorIdx];
        for (let s = 0; s < res.card.effect.steps; s++) {
          const prev = actor.pos;
          actor.pos = (prev + 1) % 36;
          audioFx.playHop();
          await this.renderer.animateHop(actorIdx, prev, actor.pos, 150);
        }
        const nextT = this.game.state.tiles[actor.pos];
        if (nextT.type === 'land') await this.resolveLandedTile(nextT, actorIdx, opts);
      }
      return;
    }

    // 一般景點地塊
    const actor = this.game.state.players[actorIdx];
    const owner = tile.owner !== null ? this.game.state.players[tile.owner] : null;

    if (tile.owner === null) {
      // 未購買：買地 + 順便答題賺旅費選項
      const choice = await this.showBuyLandDialog(tile, actor);
      if (choice === 'buy') {
        if (this.game.buyLand(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.x, tile.y, `買下！`, actor.color);
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 12);
          // 買完立即問要不要順便蓋 Lv1 紅磚小平房
          const upCost = this.game.getLandUpgradeCost(tile);
          if (actor.money >= upCost) {
            const buildFirst = await this.showBuildUpgradeDialog(tile, actor, true);
            if (buildFirst === 'upgrade') {
              this.game.upgradeLand(tile.id, actorIdx);
              audioFx.playBuild();
              this.renderer.triggerBuildPop(tile.id);
              this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 14);
            }
          }
        }
      } else if (choice === 'quiz') {
        await this.runTileQuizFlow(tile, actorIdx);
      }
      return;
    }

    if (tile.owner === actorIdx) {
      // 自己的地：升級 Lv1-5 或加蓋觀光工廠 或答題
      const action = await this.showBuildUpgradeDialog(tile, actor, false);
      if (action === 'upgrade') {
        if (this.game.upgradeLand(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.hx, tile.hy, `Lv${tile.level}!`, '#FFD43B');
          this.renderer.spawnSparkles(tile.hx, tile.hy, '#FFD43B', 16);
        }
      } else if (action === 'factory') {
        if (this.game.buildFactory(tile.id, actorIdx)) {
          audioFx.playBuild();
          this.renderer.triggerBuildPop(tile.id);
          this.renderer.spawnFloatingText(tile.hx, tile.hy, `觀光工廠!`, '#F5821F');
        }
      } else if (action === 'quiz') {
        await this.runTileQuizFlow(tile, actorIdx);
      }
      return;
    }

    // 對方的地：支付過路費 + 可選擇答題補血
    const pay = this.game.payToll(tile.id, actorIdx);
    if (pay.usedPass) {
      audioFx.playCash();
      this.renderer.spawnFloatingText(tile.x, tile.y, '免過路費！', '#38A169');
      await this.showInfoDialog({
        title: `抵達 ${tile.name}`,
        sprite: this.assetSrcs.characters.tudigong,
        badge: '道具發動',
        badgeClass: 'badge-green',
        body: `這裡是 <strong>${owner.name}</strong> 的地產，你使用「免過路費卡」省下 <strong>$${pay.originalToll.toLocaleString()}</strong>！`,
        yesText: '繼續玩'
      });
    } else {
      audioFx.playQuarrel();
      this.renderer.spawnFloatingText(tile.x, tile.y, `-$${pay.paid}`, '#FF6B6B');
      const goQuiz = await this.showConfirmDialog({
        title: `過路費・${tile.name}`,
        sprite: this.assetSrcs.characters.villain,
        badge: `${owner.name}的地`,
        badgeClass: 'badge-red',
        body: `
          <p>停在 <strong>${owner.name}</strong> 的「${BUILDING_STAGES[tile.level].name}${tile.isFactory ? ' + 工廠' : ''}」，需支付過路費 <strong>$${pay.paid.toLocaleString()}</strong>（物價 ×${this.game.priceIndex.toFixed(1)}）。</p>
          <p class="sub-hint">要不要順便挑戰景點問答賺回旅費？</p>
        `,
        yesText: '挑戰答題',
        noText: '認賠離開'
      });
      if (goQuiz) await this.runTileQuizFlow(tile, actorIdx);
    }
  }

  /**
   * 景點 1-3 題答題流程
   */
  async runTileQuizFlow(tile, playerIdx) {
    const allQ = this.game.getTileQuizzes(tile.id);
    if (allQ.length === 0) return;

    const countPick = await this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">景點問答</span>
          <h3>${tile.name}・答題賺旅費</h3>
        </div>
        <div class="wood-body">
          <p>目前題庫共有 <strong>${allQ.length} 題示範題</strong>${this.game.isGuestView() ? '' : '（未來將串接真實旅遊照片題）'}，想連續挑戰幾題？</p>
          <div class="quiz-count-row">
            ${[1, 2, 3]
              .filter((n) => n <= Math.max(1, allQ.length))
              .map((n) => `<button class="btn-wood-opt" data-val="${n}">${n} 題</button>`)
              .join('')}
          </div>
          <p class="sub-hint">每答對一題可獲得現金獎金與景點印章喔！</p>
        </div>
        <div class="wood-actions">
          <button class="btn-no" data-val="0">先跳過</button>
        </div>
      `
    });
    const total = Number(countPick);
    if (!total) return;

    const picked = allQ.slice(0, total);
    let earnedTotal = 0;
    let correctCount = 0;

    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      const chosen = await this.showModal({
        dismissable: false,
        html: `
          <div class="wood-header">
            <span class="modal-badge badge-gold">第 ${i + 1}/${picked.length} 題</span>
            <h3>${tile.name}</h3>
          </div>
          <div class="wood-body">
            <p class="quiz-q">${item.q}</p>
            <div class="quiz-options">
              ${item.options
                .map((opt, idx) => `<button class="btn-quiz-opt" data-val="${idx}">${['A', 'B', 'C'][idx]}. ${opt}</button>`)
                .join('')}
            </div>
          </div>
        `
      });
      const ok = Number(chosen) === item.answer;
      const reward = this.game.recordQuizReward(playerIdx, tile.id, item.reward || 450, ok);
      if (ok) {
        correctCount++;
        earnedTotal += reward;
        audioFx.playQuizCorrect();
      } else {
        audioFx.playQuizWrong();
      }
      await this.showInfoDialog({
        title: ok ? '答對啦！太強了吧' : '差一點點～',
        sprite: ok ? this.assetSrcs.characters.caishen : this.assetSrcs.characters.qiongshen,
        badge: ok ? `+$${reward}` : '小知識',
        badgeClass: ok ? 'badge-gold' : 'badge-blue',
        body: `<p>${item.fact}</p>${ok ? `<div class="effect-pill">獎金 +$${reward.toLocaleString()}・收集印章已蓋！</div>` : `<div class="effect-pill">正解：${item.options[item.answer]}</div>`}`,
        yesText: i + 1 < picked.length ? '下一題' : '看總結'
      });
    }
    this.showToast(`${tile.name} 答對 ${correctCount}/${picked.length} 題，賺進 $${earnedTotal.toLocaleString()}`);
  }

  // ── 專用彈窗 ──
  showPassByModal(evt) {
    const isHappy = evt.signed >= 0;
    const sprite = isHappy ? this.assetSrcs.characters.caishen : this.assetSrcs.characters.dog;
    return this.showInfoDialog({
      title: evt.title,
      sprite,
      badge: isHappy ? `雙人 +$${evt.amount.toLocaleString()}` : `雙人 -$${evt.amount.toLocaleString()}`,
      badgeClass: isHappy ? 'badge-gold' : 'badge-red',
      body: `
        <p>${evt.text}</p>
        <div class="effect-pill">
          廖老師：$${this.game.state.players[0].money.toLocaleString()} ｜ 冰冰：$${this.game.state.players[1].money.toLocaleString()}
        </div>
        <p class="sub-hint">擦身事件同次移動最多觸發 1 次，扣錢最低到 $0 不破產。</p>
      `,
      yesText: '繼續前進'
    });
  }

  async showDateModal(evt, actorIdx) {
    const idxStr = await this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-pink">同格約會</span>
          <h3>${evt.title}</h3>
        </div>
        <div class="wood-body">
          <div class="date-avatars">
            <img src="${this.assetSrcs.vehicles.civic}" alt="Civic" />
            <span class="date-heart">♥</span>
            <img src="${this.assetSrcs.vehicles.moto}" alt="Moto" />
          </div>
          <p>${evt.text}</p>
          <div class="quiz-options">
            ${evt.options
              .map((o, i) => `<button class="btn-quiz-opt" data-val="${i}">${o.label}</button>`)
              .join('')}
          </div>
        </div>
      `
    });
    const opt = evt.options[Number(idxStr)] || evt.options[0];
    this.game.resolveDateOption(opt, actorIdx);
    this.showToast(`同格約會完成！${opt.desc}`);
  }

  showBuyLandDialog(tile, actor) {
    const canBuy = actor.money >= tile.price;
    const region = this.game.getRegionMeta(tile.region);
    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-red">ON SALE</span>
          <h3>${tile.name}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          <img class="modal-building" src="${this.assetSrcs.buildings[0]}" alt="紅磚平房" />
          <div class="dialog-copy">
            <div class="meta-line">${region.name} · 地價 <strong class="gold-num">$${tile.price.toLocaleString()}</strong></div>
            <p>${tile.desc}</p>
            <p class="sub-hint">${actor.name} 目前現金：$${actor.money.toLocaleString()}</p>
          </div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="buy" ${canBuy ? '' : 'disabled'}>買下土地</button>
          <button class="btn-sub" data-val="quiz">先答題賺錢</button>
          <button class="btn-no" data-val="pass">暫不購買</button>
        </div>
      `
    });
  }

  showBuildUpgradeDialog(tile, actor, justBought) {
    const nextLv = tile.level + 1;
    const nextStage = BUILDING_STAGES[nextLv];
    const upCost = this.game.getLandUpgradeCost(tile);
    const facCost = this.game.getFactoryCost(tile);
    const previewIdx = Math.min(4, Math.max(0, nextLv - 1));
    const canUp = tile.level < 5 && actor.money >= upCost;
    const canFac = !tile.isFactory && actor.money >= facCost;

    return this.showModal({
      dismissable: false,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">${justBought ? '買地成功' : '自家地產'}</span>
          <h3>${tile.name}（Lv${tile.level} ${BUILDING_STAGES[tile.level].name}）</h3>
        </div>
        <div class="wood-body dialog-with-art">
          <img class="modal-building" src="${this.assetSrcs.buildings[previewIdx]}" alt="建築升級預覽" />
          <div class="dialog-copy">
            ${tile.level < 5
              ? `<div class="meta-line">升級目標：<strong>Lv${nextLv} ${nextStage.name}</strong>（$${upCost.toLocaleString()}）</div>`
              : `<div class="meta-line">已達最高 <strong>Lv5 黃金摩天大樓</strong>！</div>`}
            <div class="meta-line">目前過路費：$${this.game.getTollAmount(tile).toLocaleString()}${tile.isFactory ? '（含觀光工廠）' : ''}</div>
            ${!tile.isFactory ? `<p class="sub-hint">也可加蓋「觀光工廠」($${facCost.toLocaleString()})，每日領股利！</p>` : ''}
          </div>
        </div>
        <div class="wood-actions">
          ${tile.level < 5 ? `<button class="btn-yes" data-val="upgrade" ${canUp ? '' : 'disabled'}>升級 Lv${nextLv}</button>` : ''}
          ${!tile.isFactory ? `<button class="btn-sub" data-val="factory" ${canFac ? '' : 'disabled'}>蓋工廠</button>` : ''}
          ${!justBought ? `<button class="btn-sub" data-val="quiz">景點答題</button>` : ''}
          <button class="btn-no" data-val="skip">先不用</button>
        </div>
      `
    });
  }

  openTileInspector(tile) {
    const owner = tile.owner !== null ? this.game.state.players[tile.owner] : null;
    const region = this.game.getRegionMeta(tile.region);
    const isGuest = this.game.isGuestView();
    const bImg = tile.type === 'land'
      ? this.assetSrcs.buildings[Math.max(0, Math.min(4, (tile.level || 1) - 1))]
      : this.assetSrcs.characters[tile.type === 'chance' ? 'tudigong' : tile.type === 'news' ? 'dog' : 'caishen'];

    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge ${tile.type === 'land' && !owner ? 'badge-red' : 'badge-gold'}">
            ${tile.type === 'land' ? (owner ? owner.name : 'ON SALE') : region.name}
          </span>
          <h3>#${tile.id} ${tile.name}</h3>
        </div>
        <div class="wood-body dialog-with-art">
          <img class="modal-building" src="${bImg}" alt="${tile.name}" />
          <div class="dialog-copy">
            <p>${tile.desc}</p>
            ${tile.type === 'land' ? `
              <div class="meta-line">地價：$${tile.price.toLocaleString()} · 目前：Lv${tile.level} ${BUILDING_STAGES[tile.level].name}${tile.isFactory ? ' + 工廠' : ''}</div>
              <div class="meta-line">過路費：$${this.game.getTollAmount(tile).toLocaleString()}（${region.bonusText}）</div>
            ` : ''}
            ${tile.photoQuizSlot && !isGuest ? `
              <div class="private-slot">
                <strong>私人旅遊照片題位：</strong>${tile.photoQuizSlot.note}
                <div class="sub-hint">自訂題數：${(this.game.state.customQuizzes[tile.id] || []).length} 題</div>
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

  openAddCustomQuizModal(tile) {
    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">雙人專屬</span>
        <h3>新增「${tile.name}」自訂題</h3>
      </div>
      <div class="wood-body">
        <label class="form-lbl">題目內容<input id="cq-q" class="form-inp" placeholder="例如：我們那天在這裡點了什麼？" /></label>
        <label class="form-lbl">選項 A（正解）<input id="cq-a" class="form-inp" placeholder="正解選項" /></label>
        <label class="form-lbl">選項 B<input id="cq-b" class="form-inp" placeholder="干擾選項 1" /></label>
        <label class="form-lbl">選項 C<input id="cq-c" class="form-inp" placeholder="干擾選項 2" /></label>
        <p class="sub-hint">訪客模式無法查看或編輯自訂題與私人照片。</p>
      </div>
      <div class="wood-actions">
        <button id="cq-save" class="btn-yes">儲存題目</button>
        <button id="cq-cancel" class="btn-no">取消</button>
      </div>
    `;
    document.getElementById('cq-cancel').onclick = () => this.closeModal();
    document.getElementById('cq-save').onclick = () => {
      const q = document.getElementById('cq-q').value.trim();
      const a = document.getElementById('cq-a').value.trim();
      const b = document.getElementById('cq-b').value.trim();
      const c = document.getElementById('cq-c').value.trim();
      if (!q || !a || !b) {
        this.showToast('請至少填寫題目與選項 A/B');
        return;
      }
      this.game.addCustomQuiz(tile.id, { q, options: [a, b, c || '以上皆非'], answer: 0 });
      this.closeModal();
      this.showToast(`已新增「${tile.name}」專屬題目！`);
    };
  }

  openPlayerModal(idx) {
    const p = this.game.state.players[idx];
    const lvInfo = this.game.getLevelInfo(idx);
    const nextLv = this.game.getNextLevelThreshold(idx);
    const landList = this.game.state.tiles.filter((t) => t.owner === idx);
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge" style="background:${p.color}">${p.vehicleLabel}</span>
          <h3>${p.name} · Lv${p.level} ${lvInfo.title}</h3>
        </div>
        <div class="wood-body">
          <div class="quote-box">「${p.quote}」</div>
          <div class="stat-grid">
            <div><small>現金</small><strong class="gold-num">$${p.money.toLocaleString()}</strong></div>
            <div><small>總資產</small><strong>$${this.game.getNetWorth(idx).toLocaleString()}</strong></div>
            <div><small>經驗值</small><strong>${p.xp}${nextLv ? ` / ${nextLv.xp}` : ' MAX'}</strong></div>
            <div><small>印章數</small><strong>${p.stamps.length} / 28</strong></div>
          </div>
          <div class="meta-line">道具：雙骰卡 ×${p.items.dice2} · 三骰卡 ×${p.items.dice3} · 免過路費 ×${p.items.tollFree}</div>
          <div class="meta-line">目前技能加成：${lvInfo.perk}</div>
          <div class="meta-line">擁有景點（${landList.length}）：${landList.map((t) => t.shortName).join('、') || '尚無'}</div>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="close">關閉</button>
        </div>
      `
    });
  }

  openCollectionModal() {
    const s = this.game.state;
    const isGuest = this.game.isGuestView();
    const landTiles = s.tiles.filter((t) => t.type === 'land');
    const stampsAll = new Set([...s.players[0].stamps, ...s.players[1].stamps]);

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-gold">收集冊</span>
        <h3>圖鑑・景點印章・名人堂</h3>
      </div>
      <div class="wood-body">
        <div class="tab-bar">
          <button class="tab-btn active" data-tab="chars">五角色圖鑑</button>
          <button class="tab-btn" data-tab="stamps">景點(${stampsAll.size}/${landTiles.length})</button>
          <button class="tab-btn" data-tab="builds">五階建築</button>
          <button class="tab-btn" data-tab="fame">賽季名人堂</button>
        </div>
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
          ${isGuest ? `<p class="sub-hint">訪客模式隱藏私人旅遊照片題與自訂內容。</p>` : `<p class="sub-hint">照片題槽位已預留：待接 Google 相簿連結（唯讀分類）。</p>`}
        `;
      } else if (tab === 'builds') {
        panel.innerHTML = `<div class="build-strip">${BUILDING_STAGES.slice(1)
          .map((st, idx) => `
            <div class="build-card">
              <img src="${this.assetSrcs.buildings[idx]}" alt="${st.name}" />
              <strong>Lv${st.level} ${st.name}</strong>
              <small>租金 ×${st.tollMult}</small>
            </div>`)
          .join('')}</div>`;
      } else {
        panel.innerHTML = s.collection.hallOfFame.length
          ? s.collection.hallOfFame
              .map((r) => `<div class="log-item">🏆 ${r.seasonName} 冠軍：<strong>${r.champion}</strong>（資產 $${r.netWorth.toLocaleString()}）</div>`)
              .join('')
          : `<p class="sub-hint">目前尚未有賽季結算紀錄。可在「賽季」中測試每月賽季重置！</p>`;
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
    const acc = this.game.state.account;
    const statusLabel = {
      unclaimed: '尚未認領',
      pending: '申請中（待廖老師核准一次）',
      approved: '已核准認領'
    }[acc.bingbingStatus];

    this.el.modalBackdrop.classList.add('open');
    this.el.modalBackdrop.dataset.dismissable = 'true';
    this.el.modalBox.innerHTML = `
      <div class="wood-header">
        <span class="modal-badge badge-blue">帳號原型</span>
        <h3>角色認領與訪客權限</h3>
      </div>
      <div class="wood-body">
        <p>目前檢視身份：<strong>${acc.activeRole === 'liao' ? '廖老師（已認領）' : acc.activeRole === 'bingbing' ? '冰冰' : '訪客（唯讀）'}</strong></p>
        <div class="role-switch">
          <button class="btn-wood-opt ${acc.activeRole === 'liao' ? 'selected' : ''}" data-role="liao">廖老師</button>
          <button class="btn-wood-opt ${acc.activeRole === 'bingbing' ? 'selected' : ''}" data-role="bingbing">冰冰</button>
          <button class="btn-wood-opt ${acc.activeRole === 'guest' ? 'selected' : ''}" data-role="guest">訪客觀看</button>
        </div>
        <div class="private-slot">
          <div><strong>廖老師認領狀態：</strong>已用主帳號認領 ✅</div>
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
          <input type="checkbox" id="acc-hotseat" ${acc.localHotseat ? 'checked' : ''} />
          本機雙人試玩模式（允許同一裝置交替操作兩位玩家）
        </label>
        <p class="sub-hint">訪客模式無法擲骰、看不到私人旅遊照片與自訂題。真正雙手機連線將於下一階段串接雲端帳號。</p>
      </div>
      <div class="wood-actions">
        <button class="btn-yes" id="acc-close">完成</button>
      </div>
    `;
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
    this.showModal({
      dismissable: true,
      html: `
        <div class="wood-header">
          <span class="modal-badge badge-gold">${SEASON_CONFIG.seasonName}</span>
          <h3>賽季與重置設定</h3>
        </div>
        <div class="wood-body">
          <p>目前第 <strong>${this.game.state.day}</strong> 天（${this.game.currentDateString}），物價指數 <strong>×${this.game.priceIndex.toFixed(1)}</strong>。</p>
          <p class="sub-hint">「每月賽季重置」會結算目前總資產冠軍並寫入名人堂，重置棋盤土地與現金，但保留收集冊印章、角色圖鑑與自訂題目！</p>
        </div>
        <div class="wood-actions">
          <button class="btn-yes" data-val="season">每月賽季重置</button>
          <button class="btn-sub" data-val="full">全部重來</button>
          <button class="btn-no" data-val="close">取消</button>
        </div>
      `
    }).then((val) => {
      if (val === 'season') {
        const rec = this.game.monthlySeasonReset();
        this.renderer.clearEffects();
        this.renderer.syncPlayerVisualsImmediate();
        this.showToast(`賽季重置完成！上季冠軍：${rec.champion}`);
      } else if (val === 'full') {
        this.game.resetFullGame();
        this.renderer.clearEffects();
        this.renderer.syncPlayerVisualsImmediate();
        this.showToast('已重新開始全新一局！');
      }
    });
  }

  openLogModal() {
    const items = this.game.state.logs
      .map((l) => `<div class="log-item log-${l.type}"><span class="log-day">D${l.day}</span> ${l.text}</div>`)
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
          <button class="btn-yes" data-val="close">關閉</button>
        </div>
      `
    });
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

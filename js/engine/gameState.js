/**
 * 台灣地圖大富翁 — 核心遊戲狀態與規則引擎
 * 支援：嚴格交替（每人每日 3 骰）、道具多骰、擦身事件（同次最多 1 次、最低扣到 $0 不破產）、
 * 同格約會、買地蓋房 Lv1-5 / 觀光工廠、景點答題、角色升級、收集冊、每月賽季重置、帳號認領權限。
 */
import { INITIAL_BOARD_TILES, REGION_INFO } from '../data/boardData.js';
import {
  PLAYERS_CONFIG,
  BUILDING_STAGES,
  FACTORY_CONFIG,
  LEVEL_THRESHOLDS,
  SEASON_CONFIG
} from '../data/playersConfig.js';
import {
  CHANCE_CARDS,
  NEWS_CARDS,
  PASS_BY_EVENTS,
  DATE_EVENTS
} from '../data/cardsData.js';

const STORAGE_KEY = 'taiwan_rich4_draft_v1';

function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

function formatDateOffset(baseStr, offsetDays) {
  const [y, m, d] = baseStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}/${mm}/${dd}`;
}

export class GameState {
  constructor() {
    this.listeners = new Set();
    this.state = this.createInitialState();
    this.load();
  }

  createInitialState(preserveLifetime = null) {
    const tiles = deepClone(INITIAL_BOARD_TILES);
    const players = PLAYERS_CONFIG.map((cfg, idx) => ({
      id: idx,
      roleKey: cfg.roleKey,
      name: cfg.name,
      vehicle: cfg.vehicle,
      vehicleLabel: cfg.vehicleLabel,
      color: cfg.color,
      money: cfg.startMoney,
      pos: 0,
      rollsLeft: cfg.rollsPerDay,
      xp: 0,
      level: 1,
      items: { ...cfg.initialItems },
      quote: cfg.quotes[0],
      stamps: preserveLifetime?.players?.[idx]?.stamps
        ? [...preserveLifetime.players[idx].stamps]
        : [],
      quizAnswered: 0,
      datesCount: preserveLifetime?.players?.[idx]?.datesCount || 0,
      passByCount: preserveLifetime?.players?.[idx]?.passByCount || 0,
      bankrupt: false
    }));

    return {
      version: 1,
      seasonId: SEASON_CONFIG.seasonId,
      seasonName: SEASON_CONFIG.seasonName,
      day: 1,
      priceIndexPos: 0,
      currentPlayer: 0,
      selectedDiceCount: 1,
      lastDice: [],
      lastDiceSum: 0,
      phase: 'idle', // idle | rolling | moving | modal
      tiles,
      players,
      logs: [
        { day: 1, text: '歡迎來到台灣地圖大富翁（1998 大富翁4 草版）！每人每日可骰 3 次，嚴格交替出發。', type: 'info' }
      ],
      account: preserveLifetime?.account
        ? deepClone(preserveLifetime.account)
        : {
            activeRole: 'liao', // liao | bingbing | guest
            liaoClaimed: true,
            bingbingStatus: 'unclaimed', // unclaimed | pending | approved
            localHotseat: true // 預設開啟雙人本機體驗，方便評測與試玩
          },
      collection: {
        charactersMet: preserveLifetime?.collection?.charactersMet
          ? [...preserveLifetime.collection.charactersMet]
          : [],
        hallOfFame: preserveLifetime?.collection?.hallOfFame
          ? [...preserveLifetime.collection.hallOfFame]
          : []
      },
      customQuizzes: preserveLifetime?.customQuizzes
        ? deepClone(preserveLifetime.customQuizzes)
        : {},
      stats: {
        totalMoves: 0,
        lastPassByEvent: null,
        lastDateEvent: null
      }
    };
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    this.save();
    for (const fn of this.listeners) fn(this.state);
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (_) {
      // ignore quota / sandboxed storage errors
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.tiles) && parsed.tiles.length === 36) {
        // Restore state while refreshing static tile coords/metadata from code
        const freshTiles = deepClone(INITIAL_BOARD_TILES);
        for (let i = 0; i < 36; i++) {
          const oldT = parsed.tiles[i];
          if (oldT && oldT.id === freshTiles[i].id) {
            freshTiles[i].owner = oldT.owner;
            freshTiles[i].level = oldT.level || 0;
            freshTiles[i].isFactory = !!oldT.isFactory;
          }
        }
        this.state = { ...this.state, ...parsed, tiles: freshTiles };
        this.state.phase = 'idle';
      }
    } catch (_) {
      // ignore malformed storage
    }
  }

  resetFullGame() {
    this.state = this.createInitialState(null);
    this.emit();
  }

  monthlySeasonReset() {
    const curWinner = this.getNetWorth(0) >= this.getNetWorth(1) ? this.state.players[0] : this.state.players[1];
    const record = {
      seasonName: this.state.seasonName,
      endedDay: this.state.day,
      champion: curWinner.name,
      netWorth: this.getNetWorth(curWinner.id)
    };
    const keep = {
      players: this.state.players.map((p) => ({
        stamps: p.stamps,
        datesCount: p.datesCount,
        passByCount: p.passByCount
      })),
      account: this.state.account,
      collection: {
        charactersMet: this.state.collection.charactersMet,
        hallOfFame: [record, ...this.state.collection.hallOfFame].slice(0, 6)
      },
      customQuizzes: this.state.customQuizzes
    };
    this.state = this.createInitialState(keep);
    this.addLog(`賽季已重置！上季冠軍：${record.champion}（總資產 $${record.netWorth.toLocaleString()}），收集冊與名人堂已保留。`, 'gold');
    this.emit();
    return record;
  }

  get priceIndex() {
    return SEASON_CONFIG.priceIndices[this.state.priceIndexPos] || 1.0;
  }

  get currentDateString() {
    return formatDateOffset(SEASON_CONFIG.startDate, this.state.day - 1);
  }

  get activePlayer() {
    return this.state.players[this.state.currentPlayer];
  }

  get otherPlayer() {
    return this.state.players[1 - this.state.currentPlayer];
  }

  isGuestView() {
    return this.state.account.activeRole === 'guest';
  }

  canActiveRoleAct() {
    const acc = this.state.account;
    if (acc.activeRole === 'guest') return false;
    if (acc.localHotseat) return true;
    const expectedRole = this.activePlayer.roleKey;
    if (expectedRole === 'bingbing' && acc.bingbingStatus !== 'approved') return false;
    return acc.activeRole === expectedRole;
  }

  addLog(text, type = 'info') {
    this.state.logs.unshift({ day: this.state.day, text, type });
    if (this.state.logs.length > 40) this.state.logs.length = 40;
  }

  rotateQuote(playerIdx) {
    const cfg = PLAYERS_CONFIG[playerIdx];
    const p = this.state.players[playerIdx];
    const next = cfg.quotes[Math.floor(Math.random() * cfg.quotes.length)];
    p.quote = next;
  }

  awardXp(playerIdx, xpAmount) {
    const p = this.state.players[playerIdx];
    p.xp += xpAmount;
    let newLevel = p.level;
    for (const th of LEVEL_THRESHOLDS) {
      if (p.xp >= th.xp) newLevel = th.level;
    }
    const leveledUp = newLevel > p.level;
    p.level = newLevel;
    if (leveledUp) {
      const info = LEVEL_THRESHOLDS.find((t) => t.level === newLevel);
      this.addLog(`升級啦！${p.name} 升到 Lv${newLevel}「${info.title}」（${info.perk}）！`, 'gold');
    }
    return leveledUp;
  }

  getLevelInfo(playerIdx) {
    const p = this.state.players[playerIdx];
    return LEVEL_THRESHOLDS.find((t) => t.level === p.level) || LEVEL_THRESHOLDS[0];
  }

  getNextLevelThreshold(playerIdx) {
    const p = this.state.players[playerIdx];
    return LEVEL_THRESHOLDS.find((t) => t.level === p.level + 1) || null;
  }

  addStamp(playerIdx, tileId) {
    const p = this.state.players[playerIdx];
    if (!p.stamps.includes(tileId)) {
      p.stamps.push(tileId);
      return true;
    }
    return false;
  }

  markCharacterMet(key) {
    if (!this.state.collection.charactersMet.includes(key)) {
      this.state.collection.charactersMet.push(key);
    }
  }

  setSelectedDiceCount(count) {
    if (count < 1 || count > 3) return false;
    const p = this.activePlayer;
    if (count === 2 && p.items.dice2 <= 0) return false;
    if (count === 3 && p.items.dice3 <= 0) return false;
    this.state.selectedDiceCount = count;
    this.emit();
    return true;
  }

  /**
   * 開始擲骰：消耗多骰卡（若選 2 或 3 顆）、扣除該玩家今日剩餘次數 1 次。
   */
  rollDice(forcedDice = null) {
    const p = this.activePlayer;
    if (p.rollsLeft <= 0) return null;
    let count = this.state.selectedDiceCount;
    if (forcedDice && Array.isArray(forcedDice)) {
      count = forcedDice.length;
    }
    if (count === 2 && !forcedDice) {
      if (p.items.dice2 > 0) p.items.dice2 -= 1;
      else count = 1;
    } else if (count === 3 && !forcedDice) {
      if (p.items.dice3 > 0) p.items.dice3 -= 1;
      else count = 1;
    }
    const dice = forcedDice
      ? forcedDice.slice()
      : Array.from({ length: count }, () => 1 + Math.floor(Math.random() * 6));
    const sum = dice.reduce((a, b) => a + b, 0);

    p.rollsLeft -= 1;
    this.state.selectedDiceCount = 1;
    this.state.lastDice = dice;
    this.state.lastDiceSum = sum;
    this.state.stats.totalMoves += 1;
    this.rotateQuote(p.id);
    this.addLog(`${p.name} 擲出 ${dice.join(' + ')} = ${sum} 步（今日剩 ${p.rollsLeft} 次）`, 'move');
    this.emit();
    return { dice, sum, playerIdx: p.id };
  }

  /**
   * 擦身事件結算：同次移動最多觸發 1 次；雙方同時結算；扣錢最低到 $0，不觸發破產。
   */
  triggerPassByEvent(forcedMood = null, forcedAmount = null) {
    const amounts = [1000, 1500, 2000, 2500, 3000];
    const amt = forcedAmount || amounts[Math.floor(Math.random() * amounts.length)];
    const mood = forcedMood || (Math.random() < 0.5 ? 'happy' : 'quarrel');
    const pool = PASS_BY_EVENTS.filter((e) => e.mood === mood);
    const tpl = pool[Math.floor(Math.random() * pool.length)];
    const signed = mood === 'happy' ? amt : -amt;

    for (const pl of this.state.players) {
      if (signed >= 0) {
        pl.money += signed;
      } else {
        pl.money = Math.max(0, pl.money + signed); // 最低扣到 $0，絕不破產
      }
      pl.bankrupt = false;
      pl.passByCount += 1;
    }

    const evt = { ...tpl, amount: amt, signed };
    this.state.stats.lastPassByEvent = evt;
    const signStr = signed >= 0 ? `+$${amt.toLocaleString()}` : `-$${amt.toLocaleString()}（最低 $0）`;
    this.addLog(`【${tpl.title}】雙人同時 ${signStr}`, mood === 'happy' ? 'good' : 'bad');
    this.emit();
    return evt;
  }

  pickDateEvent() {
    const tpl = DATE_EVENTS[Math.floor(Math.random() * DATE_EVENTS.length)];
    this.state.players[0].datesCount += 1;
    this.state.players[1].datesCount += 1;
    this.state.stats.lastDateEvent = tpl;
    this.emit();
    return tpl;
  }

  resolveDateOption(option, actorIdx) {
    const actor = this.state.players[actorIdx];
    const other = this.state.players[1 - actorIdx];
    if (option.selfCost) {
      actor.money = Math.max(0, actor.money - option.selfCost);
    }
    if (option.bothMoney) {
      actor.money += option.bothMoney;
      other.money += option.bothMoney;
    }
    if (option.bothItem) {
      actor.items[option.bothItem] = (actor.items[option.bothItem] || 0) + 1;
      other.items[option.bothItem] = (other.items[option.bothItem] || 0) + 1;
    }
    if (option.xp) {
      this.awardXp(actorIdx, option.xp);
      this.awardXp(1 - actorIdx, option.xp);
    }
    this.addLog(`【同格約會】${option.desc}`, 'date');
    this.emit();
  }

  passStartBonus(playerIdx) {
    const p = this.state.players[playerIdx];
    const bonus = p.level >= 3 ? 2300 : 2000;
    p.money += bonus;
    this.awardXp(playerIdx, 25);
    this.addLog(`${p.name} 經過起點台北車站，領取環島補助 +$${bonus.toLocaleString()}！`, 'gold');
    this.emit();
    return bonus;
  }

  getLandUpgradeCost(tile) {
    if (tile.type !== 'land' || tile.level >= 5) return 0;
    const nextStage = BUILDING_STAGES[tile.level + 1];
    return Math.round((tile.price * nextStage.costRatio) / 50) * 50;
  }

  getFactoryCost(tile) {
    return Math.round((tile.price * FACTORY_CONFIG.costRatio) / 50) * 50;
  }

  getRegionOwnedCount(ownerIdx, region) {
    return this.state.tiles.filter(
      (t) => t.type === 'land' && t.region === region && t.owner === ownerIdx
    ).length;
  }

  getTollAmount(tile) {
    if (tile.type !== 'land' || tile.owner === null) return 0;
    const stage = BUILDING_STAGES[tile.level] || BUILDING_STAGES[0];
    let toll = tile.price * stage.tollMult * this.priceIndex;
    if (this.getRegionOwnedCount(tile.owner, tile.region) >= 2) {
      toll *= 1.2;
    }
    if (tile.isFactory) {
      toll *= FACTORY_CONFIG.tollBonusMult;
    }
    return Math.round(toll / 10) * 10;
  }

  buyLand(tileId, buyerIdx) {
    const tile = this.state.tiles[tileId];
    const p = this.state.players[buyerIdx];
    if (!tile || tile.type !== 'land' || tile.owner !== null) return false;
    if (p.money < tile.price) return false;
    p.money -= tile.price;
    tile.owner = buyerIdx;
    tile.level = 0;
    this.addStamp(buyerIdx, tile.id);
    this.awardXp(buyerIdx, 40);
    this.addLog(`${p.name} 買下「${tile.name}」（-$${tile.price.toLocaleString()}）！`, 'build');
    this.emit();
    return true;
  }

  upgradeLand(tileId, ownerIdx) {
    const tile = this.state.tiles[tileId];
    const p = this.state.players[ownerIdx];
    if (!tile || tile.owner !== ownerIdx || tile.level >= 5) return false;
    const cost = this.getLandUpgradeCost(tile);
    if (p.money < cost) return false;
    p.money -= cost;
    tile.level += 1;
    const stName = BUILDING_STAGES[tile.level].name;
    this.awardXp(ownerIdx, 30 + tile.level * 10);
    this.addLog(`${p.name} 將「${tile.name}」升級為 Lv${tile.level} ${stName}（-$${cost.toLocaleString()}）！`, 'build');
    this.emit();
    return true;
  }

  buildFactory(tileId, ownerIdx) {
    const tile = this.state.tiles[tileId];
    const p = this.state.players[ownerIdx];
    if (!tile || tile.owner !== ownerIdx || tile.isFactory) return false;
    const cost = this.getFactoryCost(tile);
    if (p.money < cost) return false;
    p.money -= cost;
    tile.isFactory = true;
    this.awardXp(ownerIdx, 50);
    this.addLog(`${p.name} 在「${tile.name}」加蓋觀光工廠，每日領股利！`, 'build');
    this.emit();
    return true;
  }

  payToll(tileId, payerIdx) {
    const tile = this.state.tiles[tileId];
    const payer = this.state.players[payerIdx];
    if (!tile || tile.owner === null || tile.owner === payerIdx) return { paid: 0, usedPass: false };
    const owner = this.state.players[tile.owner];
    const toll = this.getTollAmount(tile);
    if (payer.items.tollFree > 0) {
      payer.items.tollFree -= 1;
      this.addLog(`${payer.name} 使用「免過路費卡」，省下給 ${owner.name} 的 $${toll.toLocaleString()}！`, 'good');
      this.emit();
      return { paid: 0, usedPass: true, originalToll: toll };
    }
    const actual = Math.min(payer.money, toll);
    payer.money = Math.max(0, payer.money - actual); // 不觸發破產
    owner.money += actual;
    this.addLog(`${payer.name} 支付「${tile.name}」過路費 $${actual.toLocaleString()} 給 ${owner.name}。`, 'bad');
    this.emit();
    return { paid: actual, usedPass: false, originalToll: toll };
  }

  drawChanceCard(playerIdx) {
    const card = CHANCE_CARDS[Math.floor(Math.random() * CHANCE_CARDS.length)];
    this.markCharacterMet(card.character);
    const resultText = this.applyCardEffect(card, playerIdx);
    this.emit();
    return { card, resultText };
  }

  drawNewsCard(playerIdx) {
    const card = NEWS_CARDS[Math.floor(Math.random() * NEWS_CARDS.length)];
    this.markCharacterMet(card.character);
    const resultText = this.applyCardEffect(card, playerIdx);
    this.emit();
    return { card, resultText };
  }

  applyCardEffect(card, playerIdx) {
    const p = this.state.players[playerIdx];
    const other = this.state.players[1 - playerIdx];
    const ef = card.effect;
    let summary = '';
    if (ef.type === 'money') {
      if (ef.amount >= 0) {
        p.money += ef.amount;
        summary = `${p.name} 獲得 +$${ef.amount.toLocaleString()}`;
      } else {
        p.money = Math.max(0, p.money + ef.amount);
        summary = `${p.name} 支出 -$${Math.abs(ef.amount).toLocaleString()}（最低 $0）`;
      }
    } else if (ef.type === 'item') {
      p.items[ef.item] = (p.items[ef.item] || 0) + ef.count;
      const itemLabel = ef.item === 'dice2' ? '雙骰卡' : ef.item === 'dice3' ? '三骰卡' : '免過路費卡';
      summary = `${p.name} 獲得「${itemLabel} ×${ef.count}」`;
    } else if (ef.type === 'itemAndMoney') {
      p.items[ef.item] = (p.items[ef.item] || 0) + ef.count;
      p.money += ef.amount;
      const itemLabel = ef.item === 'dice2' ? '雙骰卡' : ef.item === 'dice3' ? '三骰卡' : '免過路費卡';
      summary = `${p.name} 獲得 +$${ef.amount.toLocaleString()} 與「${itemLabel} ×${ef.count}」`;
    } else if (ef.type === 'freeUpgrade') {
      const owned = this.state.tiles.filter((t) => t.owner === playerIdx && t.level < 5);
      if (owned.length > 0) {
        const pick = owned[Math.floor(Math.random() * owned.length)];
        pick.level += 1;
        summary = `「${pick.name}」免費升級為 Lv${pick.level} ${BUILDING_STAGES[pick.level].name}！`;
      } else {
        p.money += ef.fallbackMoney;
        summary = `尚無可升級土地，改領獎金 +$${ef.fallbackMoney.toLocaleString()}`;
      }
    } else if (ef.type === 'perLandBonus') {
      const count = this.state.tiles.filter((t) => t.owner === playerIdx).length;
      const bonus = Math.max(ef.min, count * ef.amount);
      p.money += bonus;
      summary = `${p.name} 擁有 ${count} 筆土地，獲頒 +$${bonus.toLocaleString()}！`;
    } else if (ef.type === 'moneyAndXp') {
      p.money += ef.amount;
      this.awardXp(playerIdx, ef.xp);
      summary = `${p.name} 獲得 +$${ef.amount.toLocaleString()} 與 +${ef.xp} XP`;
    } else if (ef.type === 'bothMoney') {
      p.money += ef.amount;
      other.money += ef.amount;
      summary = `雙人各得 +$${ef.amount.toLocaleString()}！`;
    } else if (ef.type === 'priceIndex') {
      const prev = this.priceIndex;
      this.state.priceIndexPos = Math.max(0, Math.min(SEASON_CONFIG.priceIndices.length - 1, this.state.priceIndexPos + ef.delta));
      summary = `物價指數 ×${prev.toFixed(1)} → ×${this.priceIndex.toFixed(1)}`;
    } else if (ef.type === 'priceIndexAndMoney') {
      const prev = this.priceIndex;
      this.state.priceIndexPos = Math.max(0, Math.min(SEASON_CONFIG.priceIndices.length - 1, this.state.priceIndexPos + ef.delta));
      p.money += ef.amount;
      summary = `物價 ×${prev.toFixed(1)} → ×${this.priceIndex.toFixed(1)}，並得 +$${ef.amount.toLocaleString()}`;
    } else if (ef.type === 'advance') {
      summary = `準備被土狗追著往前衝 ${ef.steps} 格！`;
    }
    this.addLog(`【${card.title}】${summary}`, ef.amount < 0 ? 'bad' : 'info');
    return summary;
  }

  getTileQuizzes(tileId) {
    const tile = this.state.tiles[tileId];
    const base = tile?.quizzes ? deepClone(tile.quizzes) : [];
    const customs = this.isGuestView() ? [] : (this.state.customQuizzes[tileId] || []);
    return [...base, ...customs];
  }

  addCustomQuiz(tileId, qObj) {
    if (this.isGuestView()) return false;
    if (!this.state.customQuizzes[tileId]) this.state.customQuizzes[tileId] = [];
    this.state.customQuizzes[tileId].push({
      q: qObj.q,
      options: qObj.options,
      answer: qObj.answer,
      reward: 650,
      fact: qObj.fact || '雙人專屬旅遊回憶題！',
      isCustom: true
    });
    this.emit();
    return true;
  }

  recordQuizReward(playerIdx, tileId, reward, correct) {
    const p = this.state.players[playerIdx];
    if (correct) {
      let mult = 1.0;
      if (p.level >= 4) mult = 1.2;
      else if (p.level >= 2) mult = 1.1;
      const finalAmt = Math.round(reward * mult);
      p.money += finalAmt;
      p.quizAnswered += 1;
      this.addStamp(playerIdx, tileId);
      this.awardXp(playerIdx, 30);
      this.addLog(`${p.name} 答對景點問答，賺得 +$${finalAmt.toLocaleString()} 與印章！`, 'good');
      this.emit();
      return finalAmt;
    }
    this.awardXp(playerIdx, 10);
    this.emit();
    return 0;
  }

  /**
   * 嚴格交替結算回合：
   * 換另一位玩家骰；若雙方今日剩餘次數都歸 0，則進入隔天並發放觀光工廠股利。
   */
  endTurn() {
    const nextIdx = 1 - this.state.currentPlayer;
    let newDayTriggered = false;
    let dividends = [0, 0];

    if (this.state.players[0].rollsLeft <= 0 && this.state.players[1].rollsLeft <= 0) {
      newDayTriggered = true;
      this.state.day += 1;
      this.state.players[0].rollsLeft = PLAYERS_CONFIG[0].rollsPerDay;
      this.state.players[1].rollsLeft = PLAYERS_CONFIG[1].rollsPerDay;

      // 每日觀光工廠股利
      for (let i = 0; i < 2; i++) {
        const facCount = this.state.tiles.filter((t) => t.owner === i && t.isFactory).length;
        if (facCount > 0) {
          let div = Math.round(facCount * FACTORY_CONFIG.dailyDividendBase * this.priceIndex);
          if (this.state.players[i].level >= 5) div = Math.round(div * 1.2);
          this.state.players[i].money += div;
          dividends[i] = div;
        }
      }
      // 每 5 天物價略微波動
      if (this.state.day % 5 === 0) {
        const delta = Math.random() < 0.65 ? 1 : -1;
        this.state.priceIndexPos = Math.max(
          0,
          Math.min(SEASON_CONFIG.priceIndices.length - 1, this.state.priceIndexPos + delta)
        );
      }
      const divNote = (dividends[0] || dividends[1])
        ? `（工廠股利 廖+$${dividends[0]} / 冰+$${dividends[1]}）`
        : '';
      this.addLog(`進入第 ${this.state.day} 天（${this.currentDateString}），雙人恢復 3 次擲骰！${divNote}`, 'gold');
      this.state.currentPlayer = 0; // 新的一天由廖老師先手
    } else {
      this.state.currentPlayer = nextIdx;
    }
    this.state.selectedDiceCount = 1;
    this.emit();
    return { newDayTriggered, dividends };
  }

  getNetWorth(playerIdx) {
    const p = this.state.players[playerIdx];
    let total = p.money;
    for (const t of this.state.tiles) {
      if (t.owner === playerIdx) {
        total += t.price;
        for (let lv = 1; lv <= t.level; lv++) {
          total += Math.round(t.price * BUILDING_STAGES[lv].costRatio);
        }
        if (t.isFactory) total += this.getFactoryCost(t);
      }
    }
    return total;
  }

  // ── 帳號認領與訪客權限原型 ──
  setAccountRole(role) {
    if (!['liao', 'bingbing', 'guest'].includes(role)) return;
    this.state.account.activeRole = role;
    this.emit();
  }

  setLocalHotseat(flag) {
    this.state.account.localHotseat = !!flag;
    this.emit();
  }

  applyBingbingClaim() {
    if (this.state.account.bingbingStatus === 'unclaimed') {
      this.state.account.bingbingStatus = 'pending';
      this.addLog('冰冰送出帳號認領申請，等待廖老師核准一次。', 'info');
      this.emit();
    }
  }

  approveBingbingClaim() {
    if (this.state.account.bingbingStatus === 'pending') {
      this.state.account.bingbingStatus = 'approved';
      this.addLog('廖老師已核准冰冰認領申請！雙人專屬相簿與自訂題權限開啟。', 'good');
      this.emit();
    }
  }

  getRegionMeta(region) {
    return REGION_INFO[region] || REGION_INFO.special;
  }
}

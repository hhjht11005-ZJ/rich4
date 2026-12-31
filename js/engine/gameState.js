/**
 * 台灣地圖大富翁 — 核心遊戲狀態與規則引擎（Phase 1 v2）
 *
 * 修正重點：
 * - 完整可序列化 `pendingTurn` 狀態機：擲骰、位置、待決事件、問答進度全數持久化；
 *   重載頁面後恢復原本待決流程，絕不吃骰次、絕不瞬移回原地、絕不重複結算。
 * - 雙向行進：廖老師順時針 (+1) vs 冰冰逆時針 (-1)，擦身事件同次最多 1 次、最低扣到 $0 不破產。
 * - 全面訪客權限防護：所有資料修改、購買、建造、賽季重置、全部重來、跳到明天、自訂題皆檢查權限。
 * - 賽季重置保留永久資產：人物等級 / XP、景點印章、角色圖鑑、賽季名人堂、自訂題目皆跨季保留。
 * - 跨月自動觸發賽季結算並宣告冠軍。
 */
import { INITIAL_BOARD_TILES, REGION_INFO } from '../data/boardData.js';
import {
  PLAYERS_CONFIG,
  BUILDING_STAGES,
  FACTORY_CONFIG,
  GRAND_BUILDINGS_CONFIG,
  LEVEL_THRESHOLDS,
  SEASON_CONFIG,
  CATCH_UP_CONFIG,
  DATE_BOND_LEVELS
} from '../data/playersConfig.js';
import {
  CHANCE_CARDS,
  NEWS_CARDS,
  PASS_BY_EVENTS,
  DATE_EVENTS,
  pickDateScenario
} from '../data/cardsData.js';

const STORAGE_KEY = 'taiwan_rich4_draft_v2';
const LEGACY_STORAGE_KEY = 'taiwan_rich4_draft_v1';

function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

function getDatePartsOffset(baseStr, offsetDays) {
  const [y, m, d] = baseStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate()
  };
}

function formatDateOffset(baseStr, offsetDays) {
  const { year, month, day } = getDatePartsOffset(baseStr, offsetDays);
  return `${year}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
}

function makeSeasonId(baseStr, offsetDays) {
  const { year, month } = getDatePartsOffset(baseStr, offsetDays);
  return `${year}-${String(month).padStart(2, '0')}`;
}

function makeSeasonName(baseStr, offsetDays) {
  const { year, month } = getDatePartsOffset(baseStr, offsetDays);
  return `${year} 年 ${month} 月賽季`;
}

export class GameState {
  constructor(options = {}) {
    this.listeners = new Set();
    this.persistLocal = options.persistLocal !== false;
    this.state = this.createInitialState();
    if (this.persistLocal) this.load();
  }

  createInitialState(preserveLifetime = null, nextStartDate = null) {
    const tiles = deepClone(INITIAL_BOARD_TILES);
    tiles.forEach((t) => { t.grandId = null; });
    const startDate = nextStartDate || SEASON_CONFIG.startDate;
    const seasonId = makeSeasonId(startDate, 0);
    const seasonName = makeSeasonName(startDate, 0);

    const players = PLAYERS_CONFIG.map((cfg, idx) => {
      const keep = preserveLifetime?.players?.[idx];
      return {
        id: idx,
        roleKey: cfg.roleKey,
        name: cfg.name,
        shortName: cfg.shortName,
        vehicle: cfg.vehicle,
        vehicleLabel: cfg.vehicleLabel,
        direction: cfg.direction,
        directionLabel: cfg.directionLabel,
        color: cfg.color,
        money: cfg.startMoney,
        pos: 0,
        rollsLeft: cfg.rollsPerDay,
        // 等級與經驗值跨季永久保留（使用者拍板規則 #2）
        xp: keep?.xp || 0,
        level: keep?.level || 1,
        items: { ...cfg.initialItems },
        quote: cfg.quotes[0],
        stamps: keep?.stamps ? [...keep.stamps] : [],
        quizAnswered: keep?.quizAnswered || 0,
        datesCount: keep?.datesCount || 0,
        passByCount: keep?.passByCount || 0,
        laps: 0,
        bankrupt: false,
        catchUpUsedToday: false
      };
    });

    return {
      version: 2,
      mode: 'local', // local | online
      seasonStartDate: startDate,
      seasonId,
      seasonName,
      day: 1,
      priceIndexPos: 0,
      currentPlayer: 0,
      selectedDiceCount: 1,
      lastDice: [],
      lastDiceSum: 0,
      lastDiceActor: null,
      phase: 'idle', // idle | moving | modal
      pendingTurn: null,
      settings: preserveLifetime?.settings
        ? deepClone(preserveLifetime.settings)
        : { reducedMotion: false },
      tiles,
      grandBuildings: {},
      players,
      logs: [
        {
          day: 1,
          text: `${seasonName}開始！廖老師順時針 ↻、冰冰逆時針 ↺，每人每日 3 次嚴格交替。`,
          type: 'info'
        }
      ],
      account: preserveLifetime?.account
        ? deepClone(preserveLifetime.account)
        : {
            activeRole: 'liao', // liao | bingbing | guest
            liaoClaimed: true,
            bingbingStatus: 'unclaimed', // unclaimed | pending | approved
            localHotseat: true
          },
      collection: {
        charactersMet: preserveLifetime?.collection?.charactersMet
          ? [...preserveLifetime.collection.charactersMet]
          : [],
        hallOfFame: preserveLifetime?.collection?.hallOfFame
          ? [...preserveLifetime.collection.hallOfFame]
          : [],
        dateMemories: preserveLifetime?.collection?.dateMemories
          ? deepClone(preserveLifetime.collection.dateMemories)
          : [],
        bondPoints: preserveLifetime?.collection?.bondPoints || 0
      },
      customQuizzes: preserveLifetime?.customQuizzes
        ? deepClone(preserveLifetime.customQuizzes)
        : {},
      stats: {
        totalMoves: preserveLifetime?.stats?.totalMoves || 0,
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
    if (!this.persistLocal || this.state?.mode === 'online') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (_) {
      // ignore quota / sandboxed storage errors
    }
  }

  hydrate(nextState, { silent = false } = {}) {
    if (!nextState || typeof nextState !== 'object') return;
    const base = this.createInitialState();
    const cloned = deepClone(nextState);
    const freshTiles = deepClone(INITIAL_BOARD_TILES);
    if (Array.isArray(cloned.tiles) && cloned.tiles.length === 36) {
      for (let i = 0; i < 36; i++) {
        const oldT = cloned.tiles[i];
        if (oldT && oldT.id === freshTiles[i].id) {
          freshTiles[i].owner = oldT.owner ?? null;
          freshTiles[i].level = oldT.level || 0;
          freshTiles[i].isFactory = !!oldT.isFactory;
          freshTiles[i].grandId = oldT.grandId || null;
          if (typeof oldT.demoQuizCount === 'number') freshTiles[i].demoQuizCount = oldT.demoQuizCount;
          if (cloned.mode === 'online') {
            delete freshTiles[i].quizzes;
            delete freshTiles[i].photoQuizSlot;
          }
        }
      }
    }
    this.state = {
      ...base,
      ...cloned,
      tiles: freshTiles,
      grandBuildings: cloned.grandBuildings && typeof cloned.grandBuildings === 'object' ? cloned.grandBuildings : {},
      settings: { reducedMotion: false, ...(cloned.settings || {}) },
      account: { ...base.account, ...(cloned.account || {}) },
      collection: {
        charactersMet: [],
        hallOfFame: [],
        ...(cloned.collection || {}),
        dateMemories: Array.isArray(cloned.collection?.dateMemories) ? cloned.collection.dateMemories : [],
        bondPoints: Number.isFinite(cloned.collection?.bondPoints) ? cloned.collection.bondPoints : 0
      },
      customQuizzes: cloned.customQuizzes && typeof cloned.customQuizzes === 'object' ? cloned.customQuizzes : {}
    };
    this.state.players.forEach((p, idx) => {
      const cfg = PLAYERS_CONFIG[idx];
      if (!cfg) return;
      p.direction = cfg.direction;
      p.directionLabel = cfg.directionLabel;
      p.shortName = cfg.shortName;
      p.name = p.name || cfg.name;
      p.vehicle = cfg.vehicle;
      p.vehicleLabel = cfg.vehicleLabel;
      p.color = cfg.color;
      p.laps = p.laps || 0;
      p.stamps = Array.isArray(p.stamps) ? p.stamps : [];
      p.items = { dice2: 0, dice3: 0, tollFree: 0, ...(p.items || {}) };
      p.catchUpUsedToday = Boolean(p.catchUpUsedToday);
    });
    if (!silent) {
      for (const fn of this.listeners) fn(this.state);
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        // 清理舊版不支援 pendingTurn 的存檔，避免舊座標錯位
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        return;
      }
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 2 && Array.isArray(parsed.tiles) && parsed.tiles.length === 36) {
        const freshTiles = deepClone(INITIAL_BOARD_TILES);
        for (let i = 0; i < 36; i++) {
          const oldT = parsed.tiles[i];
          if (oldT && oldT.id === freshTiles[i].id) {
            freshTiles[i].owner = oldT.owner;
            freshTiles[i].level = oldT.level || 0;
            freshTiles[i].isFactory = !!oldT.isFactory;
            freshTiles[i].grandId = oldT.grandId || null;
          }
        }
        // 補齊新增欄位而不覆蓋 phase 或 pendingTurn（P0 #2 重載續玩）
        this.state = {
          ...this.state,
          ...parsed,
          tiles: freshTiles,
          grandBuildings: parsed.grandBuildings && typeof parsed.grandBuildings === 'object' ? parsed.grandBuildings : {},
          settings: { reducedMotion: false, ...(parsed.settings || {}) },
          collection: {
            charactersMet: [],
            hallOfFame: [],
            ...(parsed.collection || {}),
            dateMemories: Array.isArray(parsed.collection?.dateMemories) ? parsed.collection.dateMemories : [],
            bondPoints: Number.isFinite(parsed.collection?.bondPoints) ? parsed.collection.bondPoints : 0
          }
        };
        // 確保方向與最新規則一致
        this.state.players.forEach((p, idx) => {
          p.direction = PLAYERS_CONFIG[idx].direction;
          p.directionLabel = PLAYERS_CONFIG[idx].directionLabel;
          p.shortName = PLAYERS_CONFIG[idx].shortName;
          p.laps = p.laps || 0;
          p.catchUpUsedToday = Boolean(p.catchUpUsedToday);
        });
      }
    } catch (_) {
      // ignore malformed storage
    }
  }

  // ── 權限檢查（P0 #3：所有資料異動皆須通過檢查） ──
  isGuestView() {
    return this.state.account.activeRole === 'guest';
  }

  canMutateData() {
    return !this.isGuestView();
  }

  canActiveRoleAct() {
    const acc = this.state.account;
    if (acc.activeRole === 'guest') return false;
    if (this.state.mode === 'online') {
      if (!acc.liaoClaimed || acc.bingbingStatus !== 'approved') return false;
      if (this.activePlayer.rollsLeft <= 0 && !this.state.pendingTurn) return false;
      return acc.activeRole === this.activePlayer.roleKey;
    }
    if (acc.localHotseat) return true;
    const expectedRole = this.activePlayer.roleKey;
    if (expectedRole === 'bingbing' && acc.bingbingStatus !== 'approved') return false;
    return acc.activeRole === expectedRole;
  }

  setReducedMotion(flag) {
    this.state.settings.reducedMotion = !!flag;
    this.emit();
  }

  resetFullGame({ bypassAuth = false } = {}) {
    if (!bypassAuth && !this.canMutateData()) return false;
    this.state = this.createInitialState(null, SEASON_CONFIG.startDate);
    this.emit();
    return true;
  }

  monthlySeasonReset({ bypassAuth = false, advanceToNextMonth = false } = {}) {
    if (!bypassAuth && !this.canMutateData()) return null;

    const p0Worth = this.getNetWorth(0);
    const p1Worth = this.getNetWorth(1);
    const curWinner = p0Worth >= p1Worth ? this.state.players[0] : this.state.players[1];
    const isTie = p0Worth === p1Worth;
    const record = {
      seasonId: this.state.seasonId,
      seasonName: this.state.seasonName,
      endedDay: this.state.day,
      champion: isTie ? '雙人平手' : curWinner.name,
      netWorth: isTie ? p0Worth : Math.max(p0Worth, p1Worth),
      p0Worth,
      p1Worth
    };

    let nextStartDate = this.state.seasonStartDate || SEASON_CONFIG.startDate;
    if (advanceToNextMonth) {
      const { year, month } = getDatePartsOffset(nextStartDate, 0);
      const nextY = month === 12 ? year + 1 : year;
      const nextM = month === 12 ? 1 : month + 1;
      nextStartDate = `${nextY}-${String(nextM).padStart(2, '0')}-01`;
    }

    // 保留：人物等級 / XP、景點印章、角色圖鑑、名人堂、自訂題、設定與帳號狀態
    const keep = {
      players: this.state.players.map((p) => ({
        xp: p.xp,
        level: p.level,
        stamps: p.stamps,
        quizAnswered: p.quizAnswered,
        datesCount: p.datesCount,
        passByCount: p.passByCount
      })),
      account: this.state.account,
      settings: this.state.settings,
      collection: {
        charactersMet: this.state.collection.charactersMet,
        hallOfFame: [record, ...this.state.collection.hallOfFame].slice(0, 12),
        dateMemories: this.state.collection.dateMemories || [],
        bondPoints: this.state.collection.bondPoints || 0
      },
      customQuizzes: this.state.customQuizzes,
      stats: { totalMoves: this.state.stats.totalMoves }
    };

    this.state = this.createInitialState(keep, nextStartDate);
    this.addLog(
      `賽季結算！「${record.seasonName}」冠軍：${record.champion}（總資產 $${record.netWorth.toLocaleString()}）。等級／經驗／印章／圖鑑／回憶已保留，開啟「${this.state.seasonName}」！`,
      'gold'
    );
    this.emit();
    return { ...record, nextSeasonName: this.state.seasonName };
  }

  get priceIndex() {
    return SEASON_CONFIG.priceIndices[this.state.priceIndexPos] || 1.0;
  }

  get currentDateString() {
    if (this.state.mode === 'online' && this.state.taipeiDateKey) {
      return this.state.taipeiDateKey.replace(/-/g, '/');
    }
    return formatDateOffset(this.state.seasonStartDate || SEASON_CONFIG.startDate, this.state.day - 1);
  }

  get activePlayer() {
    return this.state.players[this.state.currentPlayer];
  }

  get otherPlayer() {
    return this.state.players[1 - this.state.currentPlayer];
  }

  addLog(text, type = 'info') {
    this.state.logs.unshift({ day: this.state.day, text, type });
    if (this.state.logs.length > 60) this.state.logs.length = 60;
  }

  rotateQuote(playerIdx) {
    const cfg = PLAYERS_CONFIG[playerIdx];
    const p = this.state.players[playerIdx];
    p.quote = cfg.quotes[Math.floor(Math.random() * cfg.quotes.length)];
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
    if (this.isGuestView() || this.state.pendingTurn !== null) return false;
    if (count < 1 || count > 3) return false;
    const p = this.activePlayer;
    if (count === 2 && p.items.dice2 <= 0) return false;
    if (count === 3 && p.items.dice3 <= 0) return false;
    this.state.selectedDiceCount = count;
    this.emit();
    return true;
  }

  /**
   * 原子化開始一回合（P0 #2 核心）：
   * 一次決定骰子、移動路徑、更新最終位置、結算「經過起點 / 擦身事件 / 機會 / 新聞 / 過路費」，
   * 並將待決彈窗佇列寫入 `pendingTurn` 持久化，任何時刻重新整理都能無縫續玩且不重複扣款！
   */
  beginTurnRoll(forcedDice = null, opts = {}) {
    if (this.state.pendingTurn !== null) return null; // 防止重複提交或搶骰
    if (!opts.bypassLock && !this.canActiveRoleAct()) return null;

    const actorIdx = this.state.currentPlayer;
    const actor = this.state.players[actorIdx];
    const other = this.state.players[1 - actorIdx];
    if (actor.rollsLeft <= 0) return null;

    let count = this.state.selectedDiceCount;
    if (forcedDice && Array.isArray(forcedDice)) {
      count = forcedDice.length;
    }
    if (count === 2 && !forcedDice) {
      if (actor.items.dice2 > 0) actor.items.dice2 -= 1;
      else count = 1;
    } else if (count === 3 && !forcedDice) {
      if (actor.items.dice3 > 0) actor.items.dice3 -= 1;
      else count = 1;
    }

    const dice = forcedDice
      ? forcedDice.slice()
      : Array.from({ length: count }, () => 1 + Math.floor(Math.random() * 6));
    const sum = dice.reduce((a, b) => a + b, 0);

    const dir = actor.direction; // +1 順時針（廖老師），-1 逆時針（冰冰）
    const fromPos = actor.pos;
    const path = [];
    for (let s = 1; s <= sum; s++) {
      path.push((fromPos + dir * s + 36 * 4) % 36);
    }
    const toPos = path[path.length - 1];

    // 立即寫入擲骰結果與最終位置（重載不會瞬移回原地或吃掉進度）
    actor.rollsLeft -= 1;
    actor.pos = toPos;
    this.state.selectedDiceCount = 1;
    this.state.lastDice = dice;
    this.state.lastDiceSum = sum;
    this.state.lastDiceActor = actorIdx;
    this.state.stats.totalMoves += 1;
    this.rotateQuote(actorIdx);
    this.addLog(
      `${actor.name}（${actor.directionLabel}）擲出 ${dice.join(' + ')} = ${sum} 步（今日剩 ${actor.rollsLeft}/${PLAYERS_CONFIG[actorIdx].rollsPerDay} 次）`,
      'move'
    );

    const stepQueue = [];

    // 1. 經過起點（不含終點格；終點格在停留結算處理）
    let passedStart = false;
    for (let i = 0; i < path.length - 1; i++) {
      if (path[i] === 0) {
        passedStart = true;
        break;
      }
    }
    let startBonus = 0;
    if (passedStart) {
      startBonus = this.passStartBonus(actorIdx, false);
      actor.laps = (actor.laps || 0) + 1;
    }

    // 2. 擦身事件：移動過程中經過對方（不含最後停留格；同次移動最多 1 次）
    let passEvt = null;
    for (let i = 0; i < path.length - 1; i++) {
      if (path[i] === other.pos) {
        passEvt = this.triggerPassByEvent(opts.forcePassMood || null, opts.forcePassAmount || null, false);
        stepQueue.push({ kind: 'passBy', event: passEvt, atPos: path[i] });
        break;
      }
    }

    // 3. 同格約會事件（停在對方同一格：依地點匹配情境＋情侶過路費 5 折）
    const landedTile = this.state.tiles[toPos];
    const isSameTileDate = toPos === other.pos;
    if (isSameTileDate) {
      const dateEvt = this.pickDateEvent(landedTile, false);
      stepQueue.push({ kind: 'date', tileId: toPos, event: dateEvt, resolved: false, result: null });
    }

    // 4. 依停留格子加入待決結算（一次性經濟效果此刻結算，彈窗只做展示與確認）
    if (landedTile.type === 'start') {
      const bonus = this.passStartBonus(actorIdx, false);
      actor.laps = (actor.laps || 0) + 1;
      stepQueue.push({
        kind: 'info',
        title: '抵達台北車站起點！',
        character: 'caishen',
        badge: '環島獎勵',
        badgeClass: 'badge-gold',
        body: `恭喜回到台北車站起點！領取環島補助 <strong>+$${bonus.toLocaleString()}</strong> 與 +25 XP。`,
        floatText: `起點 +$${bonus}`,
        floatColor: '#FFD43B',
        yesText: '收下繼續'
      });
    } else if (landedTile.type === 'chance') {
      const res = this.drawChanceCard(actorIdx, false);
      stepQueue.push({
        kind: 'card',
        title: `機會・${res.card.title}`,
        character: res.card.character,
        badge: '機會卡',
        badgeClass: 'badge-green',
        text: res.card.text,
        resultText: res.resultText,
        effect: res.card.effect,
        yesText: '太棒了'
      });
    } else if (landedTile.type === 'news') {
      const res = this.drawNewsCard(actorIdx, false);
      stepQueue.push({
        kind: 'card',
        title: `新聞・${res.card.title}`,
        character: res.card.character,
        badge: '突發新聞',
        badgeClass: 'badge-blue',
        text: res.card.text,
        resultText: res.resultText,
        effect: res.card.effect,
        yesText: '知道了'
      });
    } else if (landedTile.owner === null) {
      stepQueue.push({ kind: 'buyLand', tileId: toPos, quizDone: false });
    } else if (landedTile.owner === actorIdx) {
      stepQueue.push({ kind: 'ownLand', tileId: toPos, justBought: false });
    } else {
      const pay = this.payToll(toPos, actorIdx, false, { discountRate: isSameTileDate ? 0.5 : 1 });
      const ownerName = this.state.players[landedTile.owner].name;
      const gb = this.getGrandBuildingForTile(toPos);
      stepQueue.push({
        kind: 'tollPaid',
        tileId: toPos,
        pay,
        ownerName,
        stageName: BUILDING_STAGES[landedTile.level].name,
        grandName: gb ? `${GRAND_BUILDINGS_CONFIG[gb.type].shortName} Lv${gb.level}` : null,
        hasFactory: landedTile.isFactory
      });
    }

    const pendingTurn = {
      turnId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      actorIdx,
      direction: dir,
      dice,
      sum,
      fromPos,
      toPos,
      path,
      startBonus,
      animDone: false,
      stepQueue,
      quizState: null
    };

    this.state.pendingTurn = pendingTurn;
    this.state.phase = 'moving';
    this.emit();
    return pendingTurn;
  }

  markTurnAnimDone() {
    if (!this.state.pendingTurn) return;
    this.state.pendingTurn.animDone = true;
    this.state.phase = 'modal';
    this.emit();
  }

  updateCurrentPendingStep(patch) {
    if (!this.state.pendingTurn || this.state.pendingTurn.stepQueue.length === 0) return;
    Object.assign(this.state.pendingTurn.stepQueue[0], patch);
    this.emit();
  }

  replaceCurrentPendingStep(newStep) {
    if (!this.state.pendingTurn) return;
    if (this.state.pendingTurn.stepQueue.length === 0) this.state.pendingTurn.stepQueue.push(newStep);
    else this.state.pendingTurn.stepQueue[0] = newStep;
    this.emit();
  }

  shiftPendingStep() {
    if (!this.state.pendingTurn) return null;
    const done = this.state.pendingTurn.stepQueue.shift();
    this.state.pendingTurn.quizState = null;
    this.emit();
    return done;
  }

  setPendingQuizState(quizState) {
    if (!this.state.pendingTurn) return;
    this.state.pendingTurn.quizState = quizState;
    this.emit();
  }

  /**
   * 台灣土狗追趕額外往前推進 N 格（沿該角色方向移動，若停在景點再插入買地／自有／過路費步驟）
   */
  applyDogAdvance(steps) {
    const pt = this.state.pendingTurn;
    if (!pt) return null;
    const actorIdx = pt.actorIdx;
    const actor = this.state.players[actorIdx];
    const extraPath = [];
    const fromPos = actor.pos;
    for (let s = 1; s <= steps; s++) {
      extraPath.push((fromPos + actor.direction * s + 36 * 4) % 36);
    }
    const newPos = extraPath[extraPath.length - 1];
    actor.pos = newPos;
    pt.toPos = newPos;

    const tile = this.state.tiles[newPos];
    if (tile.type === 'land') {
      if (tile.owner === null) pt.stepQueue.unshift({ kind: 'buyLand', tileId: newPos, quizDone: false });
      else if (tile.owner === actorIdx) pt.stepQueue.unshift({ kind: 'ownLand', tileId: newPos, justBought: false });
      else {
        const pay = this.payToll(newPos, actorIdx, false);
        const gb = this.getGrandBuildingForTile(newPos);
        pt.stepQueue.unshift({
          kind: 'tollPaid',
          tileId: newPos,
          pay,
          ownerName: this.state.players[tile.owner].name,
          stageName: BUILDING_STAGES[tile.level].name,
          grandName: gb ? `${GRAND_BUILDINGS_CONFIG[gb.type].shortName} Lv${gb.level}` : null,
          hasFactory: tile.isFactory
        });
      }
    }
    this.emit();
    return { fromPos, extraPath, newPos };
  }

  completePendingTurn() {
    this.state.pendingTurn = null;
    this.state.phase = 'idle';
    return this.endTurn();
  }

  /**
   * 擦身事件結算：同次移動最多觸發 1 次；雙方同時結算；扣錢最低到 $0，不觸發破產。
   */
  triggerPassByEvent(forcedMood = null, forcedAmount = null, shouldEmit = true) {
    const amounts = [1000, 1500, 2000, 2500, 3000];
    const amt = forcedAmount || amounts[Math.floor(Math.random() * amounts.length)];
    const mood = forcedMood || (Math.random() < 0.5 ? 'happy' : 'quarrel');
    const pool = PASS_BY_EVENTS.filter((e) => e.mood === mood);
    const tpl = pool[Math.floor(Math.random() * pool.length)];
    const signed = mood === 'happy' ? amt : -amt;

    for (const pl of this.state.players) {
      if (signed >= 0) pl.money += signed;
      else pl.money = Math.max(0, pl.money + signed); // 最低扣到 $0，絕不破產
      pl.bankrupt = false;
      pl.passByCount += 1;
    }

    const evt = { ...tpl, amount: amt, signed };
    this.state.stats.lastPassByEvent = evt;
    const signStr = signed >= 0 ? `+$${amt.toLocaleString()}` : `-$${amt.toLocaleString()}（最低 $0）`;
    this.addLog(`【${tpl.title}】雙人同時 ${signStr}`, mood === 'happy' ? 'good' : 'bad');
    if (shouldEmit) this.emit();
    return evt;
  }

  getDateBondInfo() {
    const points = this.state.collection?.bondPoints || 0;
    let cur = DATE_BOND_LEVELS[0];
    for (const lv of DATE_BOND_LEVELS) {
      if (points >= lv.minPoints) cur = lv;
    }
    const nextLevel = DATE_BOND_LEVELS.find((lv) => lv.level === cur.level + 1) || null;
    return {
      points,
      level: cur.level,
      title: cur.title,
      moneyMult: cur.moneyMult,
      perk: cur.perk,
      nextLevel
    };
  }

  pickDateEvent(tile = null, shouldEmit = true) {
    // 相容舊呼叫 pickDateEvent(false)
    let resolvedTile = tile;
    let emitFlag = shouldEmit;
    if (typeof tile === 'boolean') {
      emitFlag = tile;
      resolvedTile = null;
    }
    const tpl = pickDateScenario(resolvedTile);
    this.state.stats.lastDateEvent = tpl;
    if (emitFlag) this.emit();
    return tpl;
  }

  resolveDateOption(option, actorIdx, tileId = null, eventMeta = null, { forceSurpriseIdx = null } = {}) {
    if (!this.canMutateData() || !option) return null;
    const actor = this.state.players[actorIdx];
    const other = this.state.players[1 - actorIdx];
    const tile = this.state.tiles[tileId ?? actor.pos] || this.state.tiles[actor.pos];

    let outcome = option;
    if (Array.isArray(option.surprisePool) && option.surprisePool.length > 0) {
      const idx =
        forceSurpriseIdx !== null && option.surprisePool[forceSurpriseIdx]
          ? forceSurpriseIdx
          : Math.floor(Math.random() * option.surprisePool.length);
      outcome = option.surprisePool[idx];
    }

    const beforeBond = this.getDateBondInfo();
    const mult = beforeBond.moneyMult || 1;
    const scaleCash = (v) => (v > 0 ? Math.round((v * mult) / 10) * 10 : 0);

    const selfCost = outcome.selfCost || 0;
    const selfPaid = Math.min(actor.money, selfCost);
    const bothCash = scaleCash(outcome.bothMoney || 0);
    const otherBonus = scaleCash(outcome.otherMoney || 0);

    actor.money = Math.max(0, actor.money - selfPaid); // 不觸發破產
    if (bothCash > 0) {
      actor.money += bothCash;
      other.money += bothCash;
    }
    if (otherBonus > 0) {
      other.money += otherBonus;
    }
    const bothItem = outcome.bothItem || null;
    if (bothItem) {
      actor.items[bothItem] = (actor.items[bothItem] || 0) + 1;
      other.items[bothItem] = (other.items[bothItem] || 0) + 1;
    }
    const xp = outcome.xp || 0;
    if (xp > 0) {
      this.awardXp(actorIdx, xp);
      this.awardXp(1 - actorIdx, xp);
    }

    actor.datesCount += 1;
    other.datesCount += 1;
    const bondGain = outcome.bondGain || 1;
    if (!Array.isArray(this.state.collection.dateMemories)) {
      this.state.collection.dateMemories = [];
    }
    this.state.collection.bondPoints = (this.state.collection.bondPoints || 0) + bondGain;
    const afterBond = this.getDateBondInfo();
    const leveledUpBond = afterBond.level > beforeBond.level;

    const itemLabel = bothItem === 'dice2' ? '雙骰卡 ×1' : bothItem === 'tollFree' ? '免過路費卡 ×1' : '';
    const outcomeTitle = outcome.outcomeTitle || option.label;
    const desc = outcome.desc || '';

    const memory = {
      id: `dm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      day: this.state.day,
      dateString: this.currentDateString,
      seasonName: this.state.seasonName,
      tileId: tile?.id ?? 0,
      tileName: tile?.name || '台灣環島路',
      region: tile?.region || 'special',
      eventTitle: eventMeta?.title || '同格約會',
      optionTag: option.tag || '約會',
      choiceLabel: option.label,
      outcomeTitle,
      desc,
      actorName: actor.name
    };
    this.state.collection.dateMemories = [memory, ...this.state.collection.dateMemories].slice(0, 40);

    const actorDelta = bothCash - selfPaid;
    const otherDelta = bothCash + otherBonus;
    const result = {
      optionTag: option.tag || '約會',
      choiceLabel: option.label,
      outcomeTitle,
      desc,
      liaoLine: outcome.liaoLine || '這趟跟妳一起真的超開心！',
      bingLine: outcome.bingLine || '下一站也別開太快喔～',
      selfPaid,
      actorDelta,
      otherDelta,
      actorName: actor.name,
      otherName: other.name,
      bothItem,
      itemLabel,
      xp,
      bondGain,
      beforeBond,
      afterBond,
      leveledUpBond,
      tileName: tile?.name || '台灣環島路'
    };

    const logBond = leveledUpBond ? `（默契升級 Lv${afterBond.level} ${afterBond.title}！）` : `（默契 +${bondGain}）`;
    this.addLog(`【同格約會・${memory.tileName}】${outcomeTitle}：${desc}${logBond}`, 'date');
    this.emit();
    return result;
  }

  passStartBonus(playerIdx, shouldEmit = true) {
    const p = this.state.players[playerIdx];
    const bonus = p.level >= 3 ? 2300 : 2000;
    p.money += bonus;
    this.awardXp(playerIdx, 25);
    this.addLog(`${p.name} 經過起點台北車站，領取環島補助 +$${bonus.toLocaleString()}！`, 'gold');
    if (shouldEmit) this.emit();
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

  // ── 連續地段與大型特殊建築（購物中心／台灣歷史博物館／夢幻遊樂園） ──
  getGrandBuildingForTile(tileId) {
    const tile = this.state.tiles[tileId];
    if (!tile || !tile.grandId) return null;
    return this.state.grandBuildings?.[tile.grandId] || null;
  }

  getContiguousUnmergedRun(tileId, ownerIdx) {
    const tiles = this.state.tiles;
    const t0 = tiles[tileId];
    if (!t0 || t0.type !== 'land' || t0.owner !== ownerIdx || t0.grandId) return [];
    let lo = tileId;
    while (lo > 1) {
      const prev = tiles[lo - 1];
      if (!prev || prev.type !== 'land' || prev.owner !== ownerIdx || prev.grandId) break;
      lo -= 1;
    }
    let hi = tileId;
    while (hi < tiles.length - 1) {
      const next = tiles[hi + 1];
      if (!next || next.type !== 'land' || next.owner !== ownerIdx || next.grandId) break;
      hi += 1;
    }
    const run = [];
    for (let i = lo; i <= hi; i++) run.push(i);
    return run;
  }

  getGrandBuildCost(type, tileIds) {
    const cfg = GRAND_BUILDINGS_CONFIG[type];
    if (!cfg || !Array.isArray(tileIds) || tileIds.length === 0) return 0;
    const sumPrices = tileIds.reduce((s, id) => s + (this.state.tiles[id]?.price || 0), 0);
    return Math.round((sumPrices * cfg.costRatio) / 50) * 50;
  }

  getGrandUpgradeCost(grandId) {
    const gb = this.state.grandBuildings?.[grandId];
    if (!gb) return 0;
    const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
    if (!cfg || gb.level >= cfg.maxLevel) return 0;
    const sumPrices = gb.tileIds.reduce((s, id) => s + (this.state.tiles[id]?.price || 0), 0);
    return Math.round((sumPrices * cfg.upgradeRatio * (0.65 + gb.level * 0.35)) / 50) * 50;
  }

  getGrandExpandParkCost(prevGrand, newTripleTileIds) {
    const fullParkCost = this.getGrandBuildCost('park', newTripleTileIds);
    const prevCost = this.getGrandBuildCost(prevGrand.type, prevGrand.tileIds);
    return Math.max(800, Math.round((fullParkCost - prevCost * 0.6) / 50) * 50);
  }

  getGrandBuildOptions(tileId, ownerIdx) {
    const existingGrand = this.getGrandBuildingForTile(tileId);
    const tiles = this.state.tiles;
    const res = {
      existingGrand,
      canExpandToPark: false,
      expandTileIds: null,
      expandFromGrandId: null,
      unmergedRun: [],
      pairTileIds: null,
      tripleTileIds: null,
      costs: { mall: 0, museum: 0, park: 0, expandPark: 0 }
    };

    if (existingGrand) {
      if (existingGrand.tileIds.length === 2) {
        const minId = existingGrand.tileIds[0];
        const maxId = existingGrand.tileIds[existingGrand.tileIds.length - 1];
        const left = minId > 1 ? tiles[minId - 1] : null;
        const right = maxId < tiles.length - 1 ? tiles[maxId + 1] : null;
        if (left && left.type === 'land' && left.owner === ownerIdx && !left.grandId) {
          res.canExpandToPark = true;
          res.expandTileIds = [left.id, ...existingGrand.tileIds];
          res.expandFromGrandId = existingGrand.id;
        } else if (right && right.type === 'land' && right.owner === ownerIdx && !right.grandId) {
          res.canExpandToPark = true;
          res.expandTileIds = [...existingGrand.tileIds, right.id];
          res.expandFromGrandId = existingGrand.id;
        }
        if (res.canExpandToPark) {
          res.costs.expandPark = this.getGrandExpandParkCost(existingGrand, res.expandTileIds);
        }
      }
      return res;
    }

    const run = this.getContiguousUnmergedRun(tileId, ownerIdx);
    res.unmergedRun = run;
    const idx = run.indexOf(tileId);
    if (run.length >= 2) {
      res.pairTileIds = idx + 1 < run.length ? [run[idx], run[idx + 1]] : [run[idx - 1], run[idx]];
      res.costs.mall = this.getGrandBuildCost('mall', res.pairTileIds);
      res.costs.museum = this.getGrandBuildCost('museum', res.pairTileIds);
    }
    if (run.length >= 3) {
      if (idx > 0 && idx + 1 < run.length) res.tripleTileIds = [run[idx - 1], run[idx], run[idx + 1]];
      else if (idx + 2 < run.length) res.tripleTileIds = [run[idx], run[idx + 1], run[idx + 2]];
      else res.tripleTileIds = [run[idx - 2], run[idx - 1], run[idx]];
      res.costs.park = this.getGrandBuildCost('park', res.tripleTileIds);
    }

    // 檢查相鄰是否已有 2 格大型建築可擴建為 3 格遊樂園
    const adjLeft = tileId > 1 ? this.getGrandBuildingForTile(tileId - 1) : null;
    const adjRight = tileId < tiles.length - 1 ? this.getGrandBuildingForTile(tileId + 1) : null;
    const adjGb = [adjLeft, adjRight].find((g) => g && g.owner === ownerIdx && g.tileIds.length === 2);
    if (adjGb) {
      res.canExpandToPark = true;
      res.expandTileIds = [...adjGb.tileIds, tileId].sort((a, b) => a - b);
      res.expandFromGrandId = adjGb.id;
      res.costs.expandPark = this.getGrandExpandParkCost(adjGb, res.expandTileIds);
    }
    return res;
  }

  buildGrandBuilding(type, tileIds, ownerIdx, { expandFromGrandId = null } = {}) {
    if (!this.canMutateData()) return null;
    const cfg = GRAND_BUILDINGS_CONFIG[type];
    const p = this.state.players[ownerIdx];
    if (!cfg || !p || !Array.isArray(tileIds)) return null;
    const sorted = [...tileIds].sort((a, b) => a - b);
    if (sorted.length !== cfg.requiredTiles) return null;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i] !== sorted[i - 1] + 1) return null;
      const t = this.state.tiles[sorted[i]];
      if (!t || t.type !== 'land' || t.owner !== ownerIdx) return null;
      if (t.grandId && t.grandId !== expandFromGrandId) return null;
    }

    let cost = this.getGrandBuildCost(type, sorted);
    const oldGb = expandFromGrandId ? this.state.grandBuildings[expandFromGrandId] : null;
    if (oldGb && type === 'park' && sorted.length === 3 && oldGb.owner === ownerIdx && oldGb.tileIds.length === 2) {
      cost = this.getGrandExpandParkCost(oldGb, sorted);
    }
    if (p.money < cost) return null;

    p.money -= cost;
    if (oldGb) delete this.state.grandBuildings[expandFromGrandId];

    const grandId = `gb_${sorted.join('_')}_${Date.now().toString(36)}`;
    for (const id of sorted) {
      this.state.tiles[id].grandId = grandId;
    }
    const gb = {
      id: grandId,
      type,
      owner: ownerIdx,
      level: 1,
      tileIds: sorted
    };
    this.state.grandBuildings[grandId] = gb;

    const xp = sorted.length >= 3 ? 120 : 80;
    this.awardXp(ownerIdx, xp);
    const names = sorted.map((id) => this.state.tiles[id].shortName).join('＋');
    this.addLog(
      `${p.name} 整合連續地段「${names}」，落成【${cfg.name}】（-$${cost.toLocaleString()}）！`,
      'gold'
    );
    this.emit();
    return gb;
  }

  upgradeGrandBuilding(grandId, ownerIdx) {
    if (!this.canMutateData()) return null;
    const gb = this.state.grandBuildings?.[grandId];
    const p = this.state.players[ownerIdx];
    if (!gb || !p || gb.owner !== ownerIdx) return null;
    const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
    if (!cfg || gb.level >= cfg.maxLevel) return null;
    const cost = this.getGrandUpgradeCost(grandId);
    if (p.money < cost) return null;
    p.money -= cost;
    gb.level += 1;
    this.awardXp(ownerIdx, 60);
    const names = gb.tileIds.map((id) => this.state.tiles[id].shortName).join('＋');
    this.addLog(
      `${p.name} 將「${names}」的【${cfg.name}】升級為 Lv${gb.level}（-$${cost.toLocaleString()}）！`,
      'build'
    );
    this.emit();
    return gb;
  }

  claimParkFestivalBonus(grandId, playerIdx) {
    if (!this.canMutateData()) return 0;
    const gb = this.state.grandBuildings?.[grandId];
    const p = this.state.players[playerIdx];
    if (!gb || !p || gb.type !== 'park' || gb.owner !== playerIdx) return 0;
    const bonus = GRAND_BUILDINGS_CONFIG.park.ownLandBonusBase * gb.level;
    p.money += bonus;
    this.awardXp(playerIdx, 45);
    this.addLog(`${p.name} 回到自家【夢幻遊樂園 Lv${gb.level}】，領取開園慶典獎金 +$${bonus.toLocaleString()}！`, 'gold');
    this.emit();
    return bonus;
  }

  getTollAmount(tile) {
    if (tile.type !== 'land' || tile.owner === null) return 0;
    if (tile.grandId && this.state.grandBuildings?.[tile.grandId]) {
      const gb = this.state.grandBuildings[tile.grandId];
      const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
      const avgPrice = gb.tileIds.reduce((s, id) => s + (this.state.tiles[id]?.price || 0), 0) / gb.tileIds.length;
      let toll = avgPrice * cfg.tollMults[gb.level - 1] * this.priceIndex;
      if (tile.isFactory) toll *= FACTORY_CONFIG.tollBonusMult;
      return Math.round(toll / 10) * 10;
    }
    const stage = BUILDING_STAGES[tile.level] || BUILDING_STAGES[0];
    let toll = tile.price * stage.tollMult * this.priceIndex;
    if (this.getRegionOwnedCount(tile.owner, tile.region) >= 2) toll *= 1.2;
    if (tile.isFactory) toll *= FACTORY_CONFIG.tollBonusMult;
    return Math.round(toll / 10) * 10;
  }

  buyLand(tileId, buyerIdx) {
    if (!this.canMutateData()) return false;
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
    if (!this.canMutateData()) return false;
    const tile = this.state.tiles[tileId];
    const p = this.state.players[ownerIdx];
    if (!tile || tile.owner !== ownerIdx || tile.grandId || tile.level >= 5) return false;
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
    if (!this.canMutateData()) return false;
    const tile = this.state.tiles[tileId];
    const p = this.state.players[ownerIdx];
    if (!tile || tile.owner !== ownerIdx || tile.isFactory) return false;
    const cost = this.getFactoryCost(tile);
    if (p.money < cost) return false;
    p.money -= cost;
    tile.isFactory = true;
    this.awardXp(ownerIdx, 50);
    this.addLog(`${p.name} 在「${tile.name}」完成觀光入股（-$${cost.toLocaleString()}），每日領取股利！`, 'build');
    this.emit();
    return true;
  }

  payToll(tileId, payerIdx, shouldEmit = true, { discountRate = 1 } = {}) {
    const tile = this.state.tiles[tileId];
    const payer = this.state.players[payerIdx];
    if (!tile || tile.owner === null || tile.owner === payerIdx) {
      return { paid: 0, usedPass: false, originalToll: 0, savedByDate: 0, dateDiscount: false };
    }
    const owner = this.state.players[tile.owner];
    const rawToll = this.getTollAmount(tile);
    const isDiscounted = discountRate < 1;
    const toll = isDiscounted ? Math.round((rawToll * discountRate) / 10) * 10 : rawToll;
    const savedByDate = Math.max(0, rawToll - toll);
    if (payer.items.tollFree > 0) {
      payer.items.tollFree -= 1;
      this.addLog(`${payer.name} 使用「免過路費卡」，省下給 ${owner.name} 的 $${rawToll.toLocaleString()}！`, 'good');
      if (shouldEmit) this.emit();
      return { paid: 0, usedPass: true, originalToll: rawToll, savedByDate: 0, dateDiscount: false };
    }
    const actual = Math.min(payer.money, toll);
    payer.money = Math.max(0, payer.money - actual); // 不觸發破產
    owner.money += actual;
    const discNote = isDiscounted ? `（同格約會情侶價 5 折，省 $${savedByDate.toLocaleString()}！）` : '';
    this.addLog(`${payer.name} 支付「${tile.name}」過路費 $${actual.toLocaleString()} 給 ${owner.name}${discNote}。`, 'bad');
    if (shouldEmit) this.emit();
    return { paid: actual, usedPass: false, originalToll: rawToll, savedByDate, dateDiscount: isDiscounted };
  }

  drawChanceCard(playerIdx, shouldEmit = true) {
    const card = CHANCE_CARDS[Math.floor(Math.random() * CHANCE_CARDS.length)];
    this.markCharacterMet(card.character);
    const resultText = this.applyCardEffect(card, playerIdx);
    if (shouldEmit) this.emit();
    return { card, resultText };
  }

  drawNewsCard(playerIdx, shouldEmit = true) {
    const card = NEWS_CARDS[Math.floor(Math.random() * NEWS_CARDS.length)];
    this.markCharacterMet(card.character);
    const resultText = this.applyCardEffect(card, playerIdx);
    if (shouldEmit) this.emit();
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
      const owned = this.state.tiles.filter((t) => t.owner === playerIdx && !t.grandId && t.level < 5);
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

  getTileQuizzes(tileId, filter = 'all') {
    const tile = this.state.tiles[tileId];
    const base = tile?.quizzes ? deepClone(tile.quizzes) : [];
    const customs = this.isGuestView() ? [] : deepClone(this.state.customQuizzes[tileId] || []);
    if (filter === 'demo') return base;
    if (filter === 'custom') return customs;
    return [...customs, ...base];
  }

  addCustomQuiz(tileId, qObj) {
    if (!this.canMutateData()) return false;
    if (!this.state.customQuizzes[tileId]) this.state.customQuizzes[tileId] = [];
    const qId = qObj.id || `cq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.state.customQuizzes[tileId].push({
      id: qId,
      q: qObj.q,
      options: qObj.options,
      answer: qObj.answer,
      reward: 650,
      fact: qObj.fact || '雙人專屬旅遊回憶題！',
      photoUrl: typeof qObj.photoUrl === 'string' && /^https:\/\/.+/i.test(qObj.photoUrl.trim()) ? qObj.photoUrl.trim() : '',
      isCustom: true
    });
    this.emit();
    return true;
  }

  deleteCustomQuiz(tileId, quizId) {
    if (!this.canMutateData()) return false;
    const list = this.state.customQuizzes[tileId];
    if (!Array.isArray(list) || list.length === 0) return false;
    const next = list.filter((item, idx) => {
      const key = item.id || `idx_${idx}`;
      return key !== String(quizId);
    });
    if (next.length === list.length) return false;
    if (next.length > 0) this.state.customQuizzes[tileId] = next;
    else delete this.state.customQuizzes[tileId];
    this.emit();
    return true;
  }

  updateCustomQuiz(tileId, quizId, nextObj) {
    if (!this.canMutateData() || !nextObj || typeof nextObj !== 'object') return false;
    const list = this.state.customQuizzes[tileId];
    if (!Array.isArray(list) || list.length === 0) return false;
    const idx = list.findIndex((item, i) => (item.id || `idx_${i}`) === String(quizId));
    if (idx < 0) return false;

    const targetTileId = Number.isInteger(nextObj.targetTileId) ? nextObj.targetTileId : tileId;
    const targetTile = this.state.tiles[targetTileId];
    if (!targetTile || targetTile.type !== 'land') return false;

    const prev = list[idx];
    const cleanPhoto =
      typeof nextObj.photoUrl === 'string' && /^https:\/\/.+/i.test(nextObj.photoUrl.trim())
        ? nextObj.photoUrl.trim()
        : '';
    const updated = {
      id: prev.id || `cq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      q: nextObj.q,
      options: nextObj.options,
      answer: nextObj.answer,
      reward: 650,
      fact: nextObj.fact || '雙人專屬旅遊回憶題！',
      photoUrl: cleanPhoto,
      isCustom: true
    };

    if (targetTileId === tileId) {
      list[idx] = updated;
    } else {
      list.splice(idx, 1);
      if (list.length === 0) delete this.state.customQuizzes[tileId];
      if (!Array.isArray(this.state.customQuizzes[targetTileId])) {
        this.state.customQuizzes[targetTileId] = [];
      }
      this.state.customQuizzes[targetTileId].push(updated);
    }
    this.emit();
    return true;
  }

  batchAddCustomQuizzes(items) {
    if (!this.canMutateData() || !Array.isArray(items) || items.length === 0) return 0;
    let added = 0;
    const stamp = Date.now().toString(36);
    for (let i = 0; i < items.length; i++) {
      const entry = items[i];
      if (!entry || typeof entry !== 'object') continue;
      const tile = this.state.tiles[entry.tileId];
      if (!tile || tile.type !== 'land') continue;
      const q = typeof entry.q === 'string' ? entry.q.trim() : '';
      const options = Array.isArray(entry.options)
        ? entry.options.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
        : [];
      const answer = Number.isInteger(entry.answer) ? entry.answer : 0;
      if (!q || options.length < 2 || options.length > 4 || answer < 0 || answer >= options.length) continue;
      const cleanPhoto =
        typeof entry.photoUrl === 'string' && /^https:\/\/.+/i.test(entry.photoUrl.trim())
          ? entry.photoUrl.trim()
          : '';
      if (!Array.isArray(this.state.customQuizzes[entry.tileId])) {
        this.state.customQuizzes[entry.tileId] = [];
      }
      this.state.customQuizzes[entry.tileId].push({
        id: `cq_${stamp}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        q,
        options,
        answer,
        reward: 650,
        fact: (typeof entry.fact === 'string' && entry.fact.trim()) || '雙人專屬旅遊回憶題！',
        photoUrl: cleanPhoto,
        isCustom: true
      });
      added += 1;
    }
    if (added > 0) this.emit();
    return added;
  }

  getCatchUpStatus(playerIdx) {
    const p = this.state.players[playerIdx];
    const oppIdx = 1 - playerIdx;
    const myNW = this.getNetWorth(playerIdx);
    const oppNW = this.getNetWorth(oppIdx);
    const gap = Math.max(0, oppNW - myNW);
    const ratio = oppNW > 0 ? myNW / oppNW : 1;
    const usedToday = Boolean(p?.catchUpUsedToday);
    const eligible =
      Boolean(p) &&
      !this.isGuestView() &&
      !this.state.pendingTurn &&
      !usedToday &&
      gap >= CATCH_UP_CONFIG.minGapMoney &&
      myNW <= oppNW * CATCH_UP_CONFIG.maxNetWorthRatio;
    return {
      eligible,
      gap,
      ratio,
      usedToday,
      cashAmount: CATCH_UP_CONFIG.cashAmount,
      xpBonus: CATCH_UP_CONFIG.xpBonus
    };
  }

  claimCatchUp(playerIdx, choice = 'cash') {
    if (!this.canMutateData() || this.state.pendingTurn) return null;
    if (!['cash', 'tollFree', 'dice2'].includes(choice)) return null;
    const st = this.getCatchUpStatus(playerIdx);
    if (!st.eligible) return null;
    const p = this.state.players[playerIdx];
    p.catchUpUsedToday = true;
    this.markCharacterMet('tudigong');
    let cashAdded = 0;
    let itemAdded = '';
    let itemLabel = '';
    if (choice === 'cash') {
      cashAdded = CATCH_UP_CONFIG.cashAmount;
      p.money += cashAdded;
    } else if (choice === 'tollFree') {
      p.items.tollFree = (p.items.tollFree || 0) + 1;
      itemAdded = 'tollFree';
      itemLabel = '免過路費卡 ×1';
    } else if (choice === 'dice2') {
      p.items.dice2 = (p.items.dice2 || 0) + 1;
      itemAdded = 'dice2';
      itemLabel = '雙骰卡 ×1';
    }
    const leveledUp = this.awardXp(playerIdx, CATCH_UP_CONFIG.xpBonus);
    const summary = cashAdded > 0 ? `+$${cashAdded.toLocaleString()} 旅費` : itemLabel;
    this.addLog(`【土地公追趕應援】${p.name} 自願領取「${summary}」（+${CATCH_UP_CONFIG.xpBonus} XP）！`, 'good');
    this.emit();
    return { choice, cashAdded, itemAdded, itemLabel, xpBonus: CATCH_UP_CONFIG.xpBonus, leveledUp };
  }

  recordQuizReward(playerIdx, tileId, reward, correct) {
    if (!this.canMutateData()) return 0;
    const p = this.state.players[playerIdx];
    if (correct) {
      let mult = this.priceIndex || 1.0;
      if (p.level >= 4) mult *= 1.2;
      else if (p.level >= 2) mult *= 1.1;
      const gb = this.getGrandBuildingForTile(tileId);
      if (gb) {
        const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
        if (cfg?.quizBonusMult > 1) mult *= cfg.quizBonusMult;
      }
      const finalAmt = Math.round((reward * mult) / 10) * 10;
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

  _rolloverDay() {
    const prevDate = getDatePartsOffset(this.state.seasonStartDate || SEASON_CONFIG.startDate, this.state.day - 1);
    this.state.day += 1;
    const nextDate = getDatePartsOffset(this.state.seasonStartDate || SEASON_CONFIG.startDate, this.state.day - 1);

    this.state.players[0].rollsLeft = PLAYERS_CONFIG[0].rollsPerDay;
    this.state.players[1].rollsLeft = PLAYERS_CONFIG[1].rollsPerDay;
    this.state.players[0].catchUpUsedToday = false;
    this.state.players[1].catchUpUsedToday = false;

    // 計算觀光工廠股利明細（與既有 P0#1 結算完全相容）
    const prevPriceIndex = this.priceIndex;
    const dividends = [0, 0];
    const factoryCounts = [0, 0];
    for (let i = 0; i < 2; i++) {
      const facCount = this.state.tiles.filter((t) => t.owner === i && t.isFactory).length;
      factoryCounts[i] = facCount;
      if (facCount > 0) {
        let div = Math.round(facCount * FACTORY_CONFIG.dailyDividendBase * this.priceIndex);
        if (this.state.players[i].level >= 5) div = Math.round(div * 1.2);
        this.state.players[i].money += div;
        dividends[i] = div;
      }
    }

    // 計算大型特殊建築每日營運收益與博物館研發道具
    const grandRevenue = [0, 0];
    const grandCounts = [0, 0];
    const museumItems = [[], []];
    const itemLabels = { dice2: '雙骰卡', dice3: '三骰卡', tollFree: '免過路費卡' };
    const itemPool = ['dice2', 'dice3', 'tollFree'];
    for (const gb of Object.values(this.state.grandBuildings || {})) {
      const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
      if (!cfg) continue;
      const o = gb.owner;
      grandCounts[o] += 1;
      const rev = Math.round(cfg.dailyRevenueBase * gb.level * this.priceIndex);
      if (rev > 0) {
        this.state.players[o].money += rev;
        grandRevenue[o] += rev;
      }
      if (gb.type === 'museum') {
        const chance = cfg.museumItemChances[gb.level - 1] || 0;
        if (Math.random() < chance) {
          const picked = itemPool[Math.floor(Math.random() * itemPool.length)];
          this.state.players[o].items[picked] = (this.state.players[o].items[picked] || 0) + 1;
          museumItems[o].push(itemLabels[picked]);
        }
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

    const divNote =
      dividends[0] || dividends[1]
        ? `（觀光股利 廖+$${dividends[0]} / 冰+$${dividends[1]}）`
        : '';
    const grandNote =
      grandRevenue[0] || grandRevenue[1]
        ? `（地標收益 廖+$${grandRevenue[0]} / 冰+$${grandRevenue[1]}）`
        : '';
    this.addLog(
      `換日！第 ${this.state.day} 天（${this.currentDateString}），雙人恢復 3/3 次擲骰！${divNote}${grandNote}`,
      'gold'
    );
    this.state.currentPlayer = (this.state.day - 1) % 2;

    // 跨月自動賽季結算
    let seasonSummary = null;
    if (nextDate.month !== prevDate.month || nextDate.year !== prevDate.year) {
      seasonSummary = this.monthlySeasonReset({ bypassAuth: true, advanceToNextMonth: true });
    }

    return {
      newDayTriggered: true,
      day: this.state.day,
      dateString: this.currentDateString,
      factoryCounts,
      dividends,
      grandCounts,
      grandRevenue,
      museumItems,
      prevPriceIndex,
      newPriceIndex: this.priceIndex,
      seasonSummary
    };
  }

  /**
   * 試玩專用「跳到明天」：訪客或尚有未結算事件時嚴禁執行，避免略過待決流程！
   */
  advanceToNextDay() {
    if (!this.canMutateData()) return { blocked: 'guest' };
    if (this.state.pendingTurn !== null) return { blocked: 'pendingTurn' };
    const info = this._rolloverDay();
    this.emit();
    return info;
  }

  /**
   * 線上正式局專用：依台灣時間 (UTC+8) 換日結算股利與地標收益；跨月自動賽季重置並保留跨季永久資產。
   */
  rolloverTaiwanDay(newTaipeiDateKey) {
    const prevKey = this.state.taipeiDateKey || newTaipeiDateKey;
    const prevYM = prevKey.slice(0, 7);
    const nextYM = newTaipeiDateKey.slice(0, 7);

    this.state.day = (this.state.day || 1) + 1;
    this.state.taipeiDateKey = newTaipeiDateKey;
    this.state.pendingDayRollover = false;
    this.state.pendingTaiwanDateKey = null;

    this.state.players[0].rollsLeft = PLAYERS_CONFIG[0].rollsPerDay;
    this.state.players[1].rollsLeft = PLAYERS_CONFIG[1].rollsPerDay;
    this.state.players[0].catchUpUsedToday = false;
    this.state.players[1].catchUpUsedToday = false;

    const prevPriceIndex = this.priceIndex;
    const dividends = [0, 0];
    const factoryCounts = [0, 0];
    for (let i = 0; i < 2; i++) {
      const facCount = this.state.tiles.filter((t) => t.owner === i && t.isFactory).length;
      factoryCounts[i] = facCount;
      if (facCount > 0) {
        let div = Math.round(facCount * FACTORY_CONFIG.dailyDividendBase * this.priceIndex);
        if (this.state.players[i].level >= 5) div = Math.round(div * 1.2);
        this.state.players[i].money += div;
        dividends[i] = div;
      }
    }

    const grandRevenue = [0, 0];
    const grandCounts = [0, 0];
    const museumItems = [[], []];
    const itemLabels = { dice2: '雙骰卡', dice3: '三骰卡', tollFree: '免過路費卡' };
    const itemPool = ['dice2', 'dice3', 'tollFree'];
    for (const gb of Object.values(this.state.grandBuildings || {})) {
      const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
      if (!cfg) continue;
      const o = gb.owner;
      grandCounts[o] += 1;
      const rev = Math.round(cfg.dailyRevenueBase * gb.level * this.priceIndex);
      if (rev > 0) {
        this.state.players[o].money += rev;
        grandRevenue[o] += rev;
      }
      if (gb.type === 'museum') {
        const chance = cfg.museumItemChances[gb.level - 1] || 0;
        if (Math.random() < chance) {
          const picked = itemPool[Math.floor(Math.random() * itemPool.length)];
          this.state.players[o].items[picked] = (this.state.players[o].items[picked] || 0) + 1;
          museumItems[o].push(itemLabels[picked]);
        }
      }
    }

    if (this.state.day % 5 === 0) {
      const delta = Math.random() < 0.65 ? 1 : -1;
      this.state.priceIndexPos = Math.max(
        0,
        Math.min(SEASON_CONFIG.priceIndices.length - 1, this.state.priceIndexPos + delta)
      );
    }

    const divNote =
      dividends[0] || dividends[1]
        ? `（觀光股利 廖+$${dividends[0]} / 冰+$${dividends[1]}）`
        : '';
    const grandNote =
      grandRevenue[0] || grandRevenue[1]
        ? `（地標收益 廖+$${grandRevenue[0]} / 冰+$${grandRevenue[1]}）`
        : '';
    this.addLog(
      `台灣時間換日！${newTaipeiDateKey.replace(/-/g, '/')}（第 ${this.state.day} 天），雙人恢復 3/3 次擲骰！${divNote}${grandNote}`,
      'gold'
    );
    this.state.currentPlayer = (this.state.day - 1) % 2;
    this.state.selectedDiceCount = 1;

    let seasonSummary = null;
    if (nextYM !== prevYM) {
      seasonSummary = this.monthlySeasonReset({ bypassAuth: true, advanceToNextMonth: false });
      const [ny, nm] = nextYM.split('-').map(Number);
      this.state.mode = 'online';
      this.state.taipeiDateKey = newTaipeiDateKey;
      this.state.seasonStartDate = `${nextYM}-01`;
      this.state.seasonId = nextYM;
      this.state.seasonName = `${ny} 年 ${nm} 月賽季`;
      this.state.pendingDayRollover = false;
      this.state.pendingTaiwanDateKey = null;
      if (seasonSummary) seasonSummary.nextSeasonName = this.state.seasonName;
    }

    return {
      newDayTriggered: true,
      day: this.state.day,
      dateString: newTaipeiDateKey.replace(/-/g, '/'),
      factoryCounts,
      dividends,
      grandCounts,
      grandRevenue,
      museumItems,
      prevPriceIndex,
      newPriceIndex: this.priceIndex,
      seasonSummary
    };
  }

  /**
   * 嚴格交替結算回合：
   * - 同機試玩：雙方今日 3 次皆歸 0 時自動換日並發放股利。
   * - 線上正式局：不因 6 回合自動換日，改依台灣時間 00:00 換日（若跨日時尚有待決事件則在此補執行）。
   */
  endTurn() {
    const nextIdx = 1 - this.state.currentPlayer;
    if (this.state.mode === 'online') {
      if (this.state.pendingDayRollover && this.state.pendingTaiwanDateKey) {
        const dayInfo = this.rolloverTaiwanDay(this.state.pendingTaiwanDateKey);
        this.emit();
        return dayInfo;
      }
      if (this.state.players[nextIdx].rollsLeft > 0) {
        this.state.currentPlayer = nextIdx;
      } else if (this.state.players[this.state.currentPlayer].rollsLeft <= 0) {
        this.state.currentPlayer = nextIdx;
      }
      this.state.selectedDiceCount = 1;
      this.emit();
      return {
        newDayTriggered: false,
        dividends: [0, 0],
        factoryCounts: [0, 0],
        grandCounts: [0, 0],
        grandRevenue: [0, 0],
        museumItems: [[], []],
        seasonSummary: null
      };
    }

    if (this.state.players[0].rollsLeft <= 0 && this.state.players[1].rollsLeft <= 0) {
      const dayInfo = this._rolloverDay();
      this.state.selectedDiceCount = 1;
      this.emit();
      return dayInfo;
    }
    this.state.currentPlayer = nextIdx;
    this.state.selectedDiceCount = 1;
    this.emit();
    return {
      newDayTriggered: false,
      dividends: [0, 0],
      factoryCounts: [0, 0],
      grandCounts: [0, 0],
      grandRevenue: [0, 0],
      museumItems: [[], []],
      seasonSummary: null
    };
  }

  getNetWorth(playerIdx) {
    const p = this.state.players[playerIdx];
    let total = p.money;
    for (const t of this.state.tiles) {
      if (t.owner === playerIdx) {
        total += t.price;
        if (!t.grandId) {
          for (let lv = 1; lv <= t.level; lv++) {
            total += Math.round(t.price * BUILDING_STAGES[lv].costRatio);
          }
        }
        if (t.isFactory) total += this.getFactoryCost(t);
      }
    }
    for (const gb of Object.values(this.state.grandBuildings || {})) {
      if (gb.owner !== playerIdx) continue;
      const cfg = GRAND_BUILDINGS_CONFIG[gb.type];
      if (!cfg) continue;
      const sumPrices = gb.tileIds.reduce((s, id) => s + (this.state.tiles[id]?.price || 0), 0);
      total += Math.round((sumPrices * cfg.costRatio) / 50) * 50;
      for (let lv = 2; lv <= gb.level; lv++) {
        total += Math.round((sumPrices * cfg.upgradeRatio * (0.65 + (lv - 1) * 0.35)) / 50) * 50;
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
    if (!this.canMutateData()) return false;
    this.state.account.localHotseat = !!flag;
    this.emit();
    return true;
  }

  applyBingbingClaim() {
    if (this.state.account.activeRole !== 'bingbing') return false;
    if (this.state.account.bingbingStatus === 'unclaimed') {
      this.state.account.bingbingStatus = 'pending';
      this.addLog('冰冰送出帳號認領申請，等待廖老師核准一次。', 'info');
      this.emit();
      return true;
    }
    return false;
  }

  approveBingbingClaim() {
    if (this.state.account.activeRole !== 'liao') return false;
    if (this.state.account.bingbingStatus === 'pending') {
      this.state.account.bingbingStatus = 'approved';
      this.addLog('廖老師已核准冰冰認領申請！雙人專屬相簿與自訂題權限開啟。', 'good');
      this.emit();
      return true;
    }
    return false;
  }

  getRegionMeta(region) {
    return REGION_INFO[region] || REGION_INFO.special;
  }
}

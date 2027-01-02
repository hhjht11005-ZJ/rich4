/**
 * 台灣地圖大富翁 — P1 雙手機正式線上局權威後端（Node.js 22+ / Express 5 / Firebase Admin）
 *
 * 安全設計：
 * - 以 Firebase Admin SDK 驗證 Google Sign-In ID Token（檢查 sign_in_provider === 'google.com'、
 *   email_verified === true，GET /api/online/state 與 POST /api/online/action 皆啟用 checkRevoked: true）。
 * - `claimLiao` 綁定環境變數 `LIAO_OWNER_EMAIL`（未設定時 fail-closed 拒絕認領）。
 * - 廖老師可於核准畫面檢視驗證後申請信箱，並隨時以 `revokeBingbing` 解除綁定。
 * - 統一掌控台灣時間 (UTC+8) 每日各 3 次骰次、伺服器隨機骰面、嚴格交替與每帳號獨立 actionId 冪等。
 * - 嚴格隔離三份文件：
 *   1. `onlineMatches/taiwan-main`：公開觀戰安全狀態（無 Email、無 Auth UID、無待審申請人資訊、
 *      無私人照片、無約會明信片／對話、無自訂題內容與無題目正解或解析）。
 *   2. `onlinePrivate/taiwan-main`：僅限廖老師與已核准冰冰讀取（約會明信片、不含正解的自訂題資訊、
 *      進行中的 `activeQuizState` 與 `activeDateState`，以及給廖老師核准用的待審申請顯示名稱）。
 *   3. `onlineSecrets/taiwan-main`：僅伺服器存取（自訂題與進行中問答正解、每 UID 冪等紀錄與帳號稽核資料）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { GameState } from './js/engine/gameState.js';
import { INITIAL_BOARD_TILES } from './js/data/boardData.js';
import { LANDMARK_COORDS, findNearestLandmarkByGps } from './js/data/landmarkCoords.js';
import { GRAND_BUILDINGS_CONFIG } from './js/data/playersConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MATCH_ID = 'taiwan-main';
const COL_MATCHES = 'onlineMatches';
const COL_PRIVATE = 'onlinePrivate';
const COL_SECRETS = 'onlineSecrets';

const GLOBAL_CUSTOM_QUIZ_LIMIT = 120;
const TILE_CUSTOM_QUIZ_LIMIT = 20;
const MAX_DOC_BYTES = 850000;
const CLAIM_REJECT_COOLDOWN_MS = 10 * 60 * 1000;
const ACTION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const PER_UID_ACTION_RING = 40;

const deepClone = (v) => JSON.parse(JSON.stringify(v));

export function getTaipeiDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function getTaipeiYearMonthLabel(dateKey) {
  const [y, m] = dateKey.split('-').map(Number);
  return { seasonId: `${y}-${String(m).padStart(2, '0')}`, seasonName: `${y} 年 ${m} 月賽季` };
}

function formatTaipeiShortTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.month}/${map.day} ${map.hour}:${map.minute}`;
}

function stampNewLogs(gs, rev, at, actorRole) {
  if (!Array.isArray(gs?.state?.logs)) return;
  for (const entry of gs.state.logs) {
    if (entry && typeof entry === 'object' && typeof entry.rev !== 'number') {
      entry.rev = rev;
      entry.at = at;
      if (entry.text && (entry.text.startsWith('台灣時間換日！') || entry.text.startsWith('換日！') || entry.text.startsWith('賽季結算！'))) {
        entry.actorRole = 'system';
      } else {
        entry.actorRole = actorRole;
      }
    }
  }
}

function sanitizeUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 1024 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    const normalized = parsed.toString();
    return normalized.length <= 1024 ? normalized : null;
  } catch (_) {
    return null;
  }
}

function cleanText(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function sanitizeText(raw, maxLen) {
  return cleanText(raw).slice(0, maxLen);
}

function isVerifiedGoogleToken(decoded) {
  return Boolean(
    decoded &&
      decoded.uid &&
      decoded.email_verified === true &&
      decoded.firebase?.sign_in_provider === 'google.com'
  );
}

function getViewerRole(uid, accountMeta) {
  if (!uid) return 'guest';
  if (accountMeta.liaoUid && uid === accountMeta.liaoUid) return 'liao';
  if (accountMeta.bingbingStatus === 'approved' && accountMeta.bingbingUid && uid === accountMeta.bingbingUid) {
    return 'bingbing';
  }
  return 'guest';
}

function createInitialAccountMeta() {
  return {
    liaoClaimed: false,
    liaoUid: '',
    liaoDisplayName: '',
    liaoEmail: '',
    bingbingStatus: 'unclaimed', // unclaimed | pending | approved
    bingbingUid: '',
    bingbingDisplayName: '',
    bingbingEmail: '',
    bingbingPendingUid: '',
    bingbingPendingDisplayName: '',
    bingbingPendingEmail: '',
    rejectedUids: {},
    updatedAt: ''
  };
}

function pruneExpiredRejections(accountMeta, nowMs) {
  if (!accountMeta.rejectedUids || typeof accountMeta.rejectedUids !== 'object') {
    accountMeta.rejectedUids = {};
    return;
  }
  for (const [k, exp] of Object.entries(accountMeta.rejectedUids)) {
    if (Number(exp) <= nowMs) delete accountMeta.rejectedUids[k];
  }
}

function normalizeProcessedMap(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return deepClone(raw);
  }
  return {};
}

function buildPublicAccountView(accountMeta) {
  return {
    liaoClaimed: Boolean(accountMeta.liaoClaimed),
    liaoDisplayName: accountMeta.liaoClaimed ? (accountMeta.liaoDisplayName || '廖老師') : '',
    bingbingStatus: accountMeta.bingbingStatus || 'unclaimed',
    bingbingDisplayName: accountMeta.bingbingStatus === 'approved' ? (accountMeta.bingbingDisplayName || '冰冰') : ''
  };
}

function sanitizePublicStep(step) {
  if (!step || typeof step !== 'object') return null;
  if (step.kind === 'passBy') {
    return {
      kind: 'passBy',
      atPos: step.atPos,
      event: step.event
        ? {
            title: step.event.title || '',
            text: step.event.text || '',
            signed: Number(step.event.signed || 0),
            amount: Number(step.event.amount || 0),
            sprite: step.event.sprite || ''
          }
        : null
    };
  }
  if (step.kind === 'date') {
    return {
      kind: 'date',
      tileId: step.tileId,
      resolved: Boolean(step.resolved)
    };
  }
  if (step.kind === 'info') {
    return {
      kind: 'info',
      title: step.title || '',
      character: step.character || 'caishen',
      badge: step.badge || '',
      badgeClass: step.badgeClass || 'badge-gold',
      body: step.body || '',
      floatText: step.floatText || '',
      floatColor: step.floatColor || '',
      yesText: step.yesText || '確定'
    };
  }
  if (step.kind === 'card') {
    return {
      kind: 'card',
      title: step.title || '',
      character: step.character || 'tudigong',
      badge: step.badge || '',
      badgeClass: step.badgeClass || 'badge-blue',
      text: step.text || '',
      resultText: step.resultText || '',
      effect: step.effect ? deepClone(step.effect) : null,
      yesText: step.yesText || '知道了'
    };
  }
  if (step.kind === 'lotteryVisit') {
    return { kind: 'lotteryVisit', tileId: step.tileId, scratchPrize: step.scratchPrize ?? null };
  }
  if (step.kind === 'shopVisit' || step.kind === 'stayDecision') {
    return { kind: step.kind, tileId: step.tileId };
  }
  if (step.kind === 'buyLand') {
    return {
      kind: 'buyLand',
      tileId: step.tileId,
      quizDone: Boolean(step.quizDone)
    };
  }
  if (step.kind === 'ownLand') {
    return {
      kind: 'ownLand',
      tileId: step.tileId,
      justBought: Boolean(step.justBought),
      parkBonusClaimed: Boolean(step.parkBonusClaimed),
      quizDone: Boolean(step.quizDone)
    };
  }
  if (step.kind === 'tollPaid') {
    return {
      kind: 'tollPaid',
      tileId: step.tileId,
      pay: step.pay ? deepClone(step.pay) : null,
      ownerName: step.ownerName || '',
      stageName: step.stageName || '',
      grandName: step.grandName || null,
      hasFactory: Boolean(step.hasFactory),
      quizDone: Boolean(step.quizDone)
    };
  }
  return null;
}

function sanitizePendingTurn(pt) {
  if (!pt || typeof pt !== 'object') return null;
  const cleanQueue = Array.isArray(pt.stepQueue)
    ? pt.stepQueue.map(sanitizePublicStep).filter(Boolean)
    : [];
  const rawQuiz = pt.quizState;
  const cleanQuiz = rawQuiz
    ? {
        inQuiz: true,
        tileId: rawQuiz.tileId,
        index: Number(rawQuiz.index || 0),
        total: Array.isArray(rawQuiz.questions) ? rawQuiz.questions.length : Number(rawQuiz.total || 0),
        returnToBuy: Boolean(rawQuiz.returnToBuy),
        earnedTotal: Number(rawQuiz.earnedTotal || 0),
        correctCount: Number(rawQuiz.correctCount || 0)
      }
    : null;

  return {
    turnId: pt.turnId,
    actorIdx: pt.actorIdx,
    direction: pt.direction,
    dice: Array.isArray(pt.dice) ? [...pt.dice] : [],
    sum: Number(pt.sum || 0),
    fromPos: pt.fromPos,
    toPos: pt.toPos,
    path: Array.isArray(pt.path) ? [...pt.path] : [],
    startBonus: Number(pt.startBonus || 0),
    movementCard: pt.movementCard ?? null,
    stockNews: Boolean(pt.stockNews),
    npcBefore: deepClone(pt.npcBefore || []),
    npcMoves: deepClone(pt.npcMoves || []),
    npcUpgradeBlocked: Boolean(pt.npcUpgradeBlocked),
    animDone: Boolean(pt.animDone),
    stepQueue: cleanQueue,
    quizState: cleanQuiz
  };
}

function extractActivePrivateStates(gs) {
  const pt = gs.state.pendingTurn;
  if (!pt) {
    return { activeQuizState: null, activeDateState: null };
  }
  const activeQuizState =
    pt.quizState && Array.isArray(pt.quizState.questions)
      ? {
          turnId: pt.turnId,
          tileId: pt.quizState.tileId,
          questions: deepClone(pt.quizState.questions),
          index: Number(pt.quizState.index || 0),
          earnedTotal: Number(pt.quizState.earnedTotal || 0),
          correctCount: Number(pt.quizState.correctCount || 0),
          returnToBuy: Boolean(pt.quizState.returnToBuy),
          lastFeedback: pt.quizState.lastFeedback ? deepClone(pt.quizState.lastFeedback) : null
        }
      : null;

  const dateStep = Array.isArray(pt.stepQueue) ? pt.stepQueue.find((s) => s.kind === 'date') : null;
  const activeDateState =
    dateStep && dateStep.event
      ? {
          turnId: pt.turnId,
          tileId: dateStep.tileId,
          event: deepClone(dateStep.event),
          resolved: Boolean(dateStep.resolved),
          result: dateStep.result ? deepClone(dateStep.result) : null
        }
      : null;

  return { activeQuizState, activeDateState };
}

function overlayPrivateActiveStates(gs, privateDoc) {
  const pt = gs.state.pendingTurn;
  if (!pt || !privateDoc) return;
  if (privateDoc.activeQuizState && privateDoc.activeQuizState.turnId === pt.turnId) {
    pt.quizState = deepClone(privateDoc.activeQuizState);
  }
  if (privateDoc.activeDateState && privateDoc.activeDateState.turnId === pt.turnId) {
    const dateStep = Array.isArray(pt.stepQueue) ? pt.stepQueue.find((s) => s.kind === 'date') : null;
    if (dateStep) {
      dateStep.event = deepClone(privateDoc.activeDateState.event);
      dateStep.resolved = Boolean(privateDoc.activeDateState.resolved);
      dateStep.result = privateDoc.activeDateState.result ? deepClone(privateDoc.activeDateState.result) : null;
    }
  }
}

function redactPublicLogs(logs) {
  if (!Array.isArray(logs)) return [];
  return logs.slice(0, 60).map((entry) => {
    const safe = {
      day: Number(entry?.day || 1),
      type: typeof entry?.type === 'string' ? entry.type : 'info',
      text: typeof entry?.text === 'string' ? entry.text : ''
    };
    if (typeof entry?.rev === 'number' && Number.isFinite(entry.rev)) safe.rev = entry.rev;
    if (typeof entry?.at === 'string' && entry.at) safe.at = entry.at.slice(0, 20);
    if (['liao', 'bingbing', 'system'].includes(entry?.actorRole)) safe.actorRole = entry.actorRole;
    if (safe.type === 'date') {
      const okFormat = safe.text.startsWith('【同格約會') && safe.text.includes('完成同格約會互動');
      if (!okFormat) {
        safe.text = '【同格約會】廖老師與冰冰完成同格約會互動！';
      }
    }
    return safe;
  });
}

function sanitizeRolloverSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    rev: Number(raw.rev || 0),
    day: Number(raw.day || 1),
    dateString: typeof raw.dateString === 'string' ? raw.dateString.slice(0, 20) : '',
    dividends: Array.isArray(raw.dividends) ? [Number(raw.dividends[0] || 0), Number(raw.dividends[1] || 0)] : [0, 0],
    grandRevenue: Array.isArray(raw.grandRevenue) ? [Number(raw.grandRevenue[0] || 0), Number(raw.grandRevenue[1] || 0)] : [0, 0],
    museumItems: Array.isArray(raw.museumItems)
      ? [Array.isArray(raw.museumItems[0]) ? raw.museumItems[0].slice(0, 8) : [], Array.isArray(raw.museumItems[1]) ? raw.museumItems[1].slice(0, 8) : []]
      : [[], []],
    prevPriceIndex: Number(raw.prevPriceIndex || 1),
    newPriceIndex: Number(raw.newPriceIndex || 1),
    lotteryDraw: raw.lotteryDraw ? deepClone(raw.lotteryDraw) : null,
    seasonSummary: raw.seasonSummary && typeof raw.seasonSummary === 'object' ? deepClone(raw.seasonSummary) : null
  };
}

function buildPublicMatchDoc(gs, accountMeta, meta) {
  const s = gs.state;
  const cleanTiles = s.tiles.map((t) => {
    const src = INITIAL_BOARD_TILES[t.id];
    return {
      id: t.id,
      name: t.name,
      shortName: t.shortName,
      region: t.region,
      type: t.type,
      owner: t.owner ?? null,
      level: t.level || 0,
      isFactory: Boolean(t.isFactory),
      grandId: t.grandId || null,
      demoQuizCount: Array.isArray(src?.quizzes) ? src.quizzes.length : 0
    };
  });

  return {
    matchId: MATCH_ID,
    version: 2,
    mode: 'online',
    revision: meta.revision,
    taipeiDateKey: s.taipeiDateKey || meta.taipeiDateKey,
    pendingDayRollover: Boolean(s.pendingDayRollover),
    pendingTaiwanDateKey: s.pendingTaiwanDateKey || '',
    seasonStartDate: s.seasonStartDate,
    seasonId: s.seasonId,
    seasonName: s.seasonName,
    day: s.day,
    priceIndexPos: s.priceIndexPos,
    stockMarket: deepClone(s.stockMarket),
    stockWindow: s.stockWindow ? deepClone(s.stockWindow) : null,
    lottery: deepClone(s.lottery),
    npcs: deepClone(s.npcs),
    npcDeparture: s.npcDeparture ? { ...s.npcDeparture } : null,
    currentPlayer: s.currentPlayer,
    selectedDiceCount: s.selectedDiceCount,
    lastDice: Array.isArray(s.lastDice) ? s.lastDice : [],
    lastDiceSum: s.lastDiceSum || 0,
    lastDiceActor: s.lastDiceActor ?? null,
    phase: s.phase || 'idle',
    pendingTurn: sanitizePendingTurn(s.pendingTurn),
    settings: { reducedMotion: Boolean(s.settings?.reducedMotion) },
    tiles: cleanTiles,
    grandBuildings: deepClone(s.grandBuildings || {}),
    players: deepClone(s.players),
    logs: redactPublicLogs(s.logs),
    lastRolloverSummary: sanitizeRolloverSummary(s.lastRolloverSummary),
    account: buildPublicAccountView(accountMeta),
    collection: {
      charactersMet: Array.isArray(s.collection?.charactersMet) ? [...s.collection.charactersMet] : [],
      hallOfFame: Array.isArray(s.collection?.hallOfFame) ? deepClone(s.collection.hallOfFame.slice(0, 12)) : [],
      bondPoints: Number.isFinite(s.collection?.bondPoints) ? s.collection.bondPoints : 0,
      dateMemoriesCount: meta.dateMemoriesCount || 0
    },
    stats: {
      totalMoves: s.stats?.totalMoves || 0,
      lastPassByEvent: s.stats?.lastPassByEvent ? deepClone(s.stats.lastPassByEvent) : null
    },
    updatedAt: meta.updatedAt
  };
}

function buildPrivateDoc(accountMeta, privState, updatedAt) {
  const {
    dateMemories = [],
    customQuizMeta = {},
    activeQuizState = null,
    activeDateState = null
  } = privState || {};
  return {
    matchId: MATCH_ID,
    liaoUid: accountMeta.liaoUid || '',
    bingbingUid: accountMeta.bingbingStatus === 'approved' ? accountMeta.bingbingUid || '' : '',
    bingbingPendingDisplayName:
      accountMeta.bingbingStatus === 'pending' ? (accountMeta.bingbingPendingDisplayName || '冰冰申請者') : '',
    dateMemories: Array.isArray(dateMemories) ? deepClone(dateMemories.slice(0, 40)) : [],
    customQuizMeta: customQuizMeta && typeof customQuizMeta === 'object' ? deepClone(customQuizMeta) : {},
    activeQuizState: activeQuizState ? deepClone(activeQuizState) : null,
    activeDateState: activeDateState ? deepClone(activeDateState) : null,
    updatedAt
  };
}

function buildInitialBundle(nowIso, taipeiDateKey) {
  const gs = new GameState({ persistLocal: false });
  const { seasonId, seasonName } = getTaipeiYearMonthLabel(taipeiDateKey);
  gs.state.mode = 'online';
  gs.state.taipeiDateKey = taipeiDateKey;
  gs.state.pendingDayRollover = false;
  gs.state.pendingTaiwanDateKey = null;
  gs.state.seasonStartDate = `${taipeiDateKey.slice(0, 7)}-01`;
  gs.state.seasonId = seasonId;
  gs.state.seasonName = seasonName;
  gs.state.account = {
    activeRole: 'guest',
    liaoClaimed: false,
    bingbingStatus: 'unclaimed',
    localHotseat: false
  };
  gs.state.logs = [
    {
      day: 1,
      text: `${seasonName}線上正式局已建立！請由廖老師率先使用 Google 帳號認領角色，核准冰冰後開局（台灣時間 UTC+8 每日各 3 次）。`,
      type: 'info'
    }
  ];

  const accountMeta = { ...createInitialAccountMeta(), updatedAt: nowIso };
  const match = buildPublicMatchDoc(gs, accountMeta, {
    revision: 1,
    taipeiDateKey,
    dateMemoriesCount: 0,
    updatedAt: nowIso
  });
  const privateDoc = buildPrivateDoc(
    accountMeta,
    { dateMemories: [], customQuizMeta: {}, activeQuizState: null, activeDateState: null },
    nowIso
  );
  const secretsDoc = {
    matchId: MATCH_ID,
    customQuizAnswers: {},
    activeQuizAnswers: {},
    processedActionIds: {},
    accountMeta,
    updatedAt: nowIso
  };
  return { match, privateDoc, secretsDoc };
}

function applyTaiwanRolloverIfNeeded(gs, todayKey) {
  if (!gs.state.taipeiDateKey) {
    gs.state.taipeiDateKey = todayKey;
    return { changed: true, dayInfo: null };
  }
  if (todayKey <= gs.state.taipeiDateKey) return { changed: false, dayInfo: null };

  if (gs.state.stockWindow && gs.state.pendingTaiwanDateKey && todayKey > gs.state.pendingTaiwanDateKey) {
    gs.state.stockWindow = null;
  }
  if (gs.state.pendingTurn || gs.state.stockWindow) {
    const already = gs.state.pendingDayRollover && gs.state.pendingTaiwanDateKey === todayKey;
    gs.state.pendingDayRollover = true;
    gs.state.pendingTaiwanDateKey = todayKey;
    return { changed: !already, dayInfo: null, deferred: true };
  }

  const dayInfo = gs.rolloverTaiwanDay(todayKey);
  return { changed: true, dayInfo, deferred: false };
}

function finishQueueIfEmpty(gs) {
  if (gs.state.pendingTurn && gs.state.pendingTurn.stepQueue.length === 0 && !gs.state.pendingTurn.quizState) {
    return gs.completePendingTurn();
  }
  return null;
}

function makeHttpError(status, message, code = 'error') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function createBoundedLimiter({ max, windowMs, maxKeys = 500 }) {
  const hits = new Map();
  const check = (key) => {
    const now = Date.now();
    const existing = hits.get(key);
    const arr = existing ? existing.filter((ts) => now - ts < windowMs) : [];
    if (arr.length >= max) {
      return false;
    }
    arr.push(now);
    if (hits.has(key)) hits.delete(key);
    hits.set(key, arr);
    if (hits.size > maxKeys) {
      for (const [k, v] of hits.entries()) {
        if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(k);
      }
      while (hits.size > maxKeys) {
        const oldestKey = hits.keys().next().value;
        hits.delete(oldestKey);
      }
    }
    return true;
  };
  return {
    check,
    middleware: (req, res, next) => {
      const key = req.ip || req.socket?.remoteAddress || 'unknown';
      if (!check(key)) {
        res.status(429).json({ ok: false, error: '操作過於頻繁，請稍後再試。', code: 'rate_limited' });
        return;
      }
      next();
    }
  };
}

function countTotalCustomQuizzes(customQuizMeta) {
  if (!customQuizMeta || typeof customQuizMeta !== 'object') return 0;
  return Object.values(customQuizMeta).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
}

function shuffleQuizOptions(item, randomIntFn = (max) => crypto.randomInt(0, max)) {
  const len = Array.isArray(item.options) ? item.options.length : 0;
  const indices = Array.from({ length: len }, (_, idx) => idx);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = randomIntFn(i + 1);
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  const newOptions = indices.map((origIdx) => item.options[origIdx]);
  const newAnswer = indices.indexOf(item.answer);
  return {
    ...item,
    options: newOptions,
    answer: newAnswer >= 0 ? newAnswer : item.answer
  };
}

const ALBUM_MAX_BYTES = 3 * 1024 * 1024;
const ALBUM_MAX_PHOTOS = 60;
const ALBUM_MAX_REDIRECTS = 3;
const ALBUM_FETCH_TIMEOUT_MS = 8000;
const BATCH_QUIZ_LIMIT = 20;

const ALBUM_EXIF_MAX_BYTES = 131072;
const ALBUM_EXIF_PROBE_LIMIT = 24;
const ALBUM_EXIF_CONCURRENCY = 6;
const ALBUM_EXIF_BUDGET_MS = 5000;
const ALBUM_EXIF_TIMEOUT_MS = 2500;
const ALBUM_PHOTO_PAGE_MAX_BYTES = 512 * 1024;
const ALBUM_PHOTO_PAGE_LIMIT = 12;
const ALBUM_PHOTO_PAGE_CONCURRENCY = 4;
const ALBUM_PHOTO_PAGE_BUDGET_MS = 3500;

const TILE_KEYWORD_MATCHERS = [
  [2, ['台北101', '臺北101', '101大樓', 'taipei 101', '信義區', '信義', '象山', '松菸', '松山文創']],
  [1, ['中正紀念堂', '中正堂', '兩廳院', '自由廣場', '西門町', '大稻埕', '華山', '公館', '永康街', '中正區']],
  [3, ['基隆廟口', '廟口夜市', '正濱漁港', '和平島', '八斗子', '基隆']],
  [4, ['九份老街', '九份', '金瓜石', '十分', '平溪', '猴硐', '瑞芳', '野柳', '金山']],
  [6, ['礁溪溫泉', '礁溪', '頭城', '烏石港', '外澳']],
  [7, ['羅東夜市', '羅東', '傳藝中心', '傳藝', '冬山', '三星', '宜蘭市']],
  [8, ['蘇澳冷泉', '蘇澳', '南方澳', '粉鳥林', '東澳']],
  [9, ['清水斷崖', '崇德']],
  [10, ['太魯閣峽谷', '太魯閣', '砂卡礑', '燕子口', '天祥', '秀林']],
  [11, ['七星潭', '東大門夜市', '東大門', '鯉魚潭', '壽豐', '瑞穗', '玉里', '新城']],
  [13, ['伯朗大道', '金城武樹', '池上', '伯朗', '關山']],
  [14, ['鹿野高台', '鹿野', '熱氣球', '初鹿', '知本', '台東市', '臺東市', '鐵花村']],
  [15, ['三仙台', '成功鎮', '都蘭', '東河', '長濱', '小野柳']],
  [17, ['多良車站', '多良', '太麻里', '大武', '金崙']],
  [18, ['恆春古城', '恆春', '阿嘉的家', '海生館', '車城', '四重溪', '後壁湖']],
  [19, ['墾丁大街', '墾丁', '南灣', '白沙灣', '船帆石', '小琉球', '東港']],
  [20, ['鵝鑾鼻燈塔', '鵝鑾鼻', '龍磐', '最南點', '佳樂水']],
  [22, ['駁二藝術特區', '駁二', '大港橋', '棧貳庫', '旗津', '西子灣', '愛河', '鹽埕', '鼓山', '六合', '瑞豐']],
  [23, ['高雄龍虎塔', '龍虎塔', '蓮池潭', '左營', '澄清湖', '義大', '旗山', '美濃']],
  [24, ['安平古堡', '安平老街', '安平樹屋', '安平', '漁光島', '四草', '七股']],
  [25, ['台南赤崁樓', '赤崁樓', '赤崁', '神農街', '國華街', '孔廟', '奇美博物館', '林百貨', '中西區']],
  [26, ['花園夜市', '大東夜市', '武聖夜市']],
  [27, ['阿里山神木', '阿里山', '奮起湖', '祝山', '太平雲梯', '梅山', '嘉義']],
  [29, ['日月潭', '伊達邵', '向山', '九族', '清境', '合歡山', '埔里', '集集', '溪頭', '南投']],
  [30, ['台中公園湖心亭', '湖心亭', '台中公園', '一中街', '宮原眼科', '審計新村', '勤美', '草悟道', '鹿港', '彰化']],
  [31, ['逢甲夜市', '逢甲', '歌劇院', '秋紅谷', '高美濕地', '彩虹眷村', '東海', '新社', '后里', '西屯']],
  [33, ['新竹城隍廟', '城隍廟', '南寮', '巨城', '內灣', '北埔', '竹北', '司馬庫斯', '苗栗', '南庄', '大湖', '新竹']],
  [34, ['大溪老街', '大溪', '石門水庫', '慈湖', '拉拉山', '龍潭', '中壢', '青埔', 'xpark', '桃園']],
  [35, ['淡水老街', '淡水', '漁人碼頭', '紅毛城', '八里', '北投', '陽明山', '士林', '三芝', '烏來', '碧潭', '板橋', '鶯歌', '三峽']]
];

const TILE_CITY_FALLBACK_MATCHERS = [
  [2, ['台北', '臺北', 'taipei']],
  [35, ['新北', 'new taipei']],
  [7, ['宜蘭', 'yilan']],
  [11, ['花蓮', 'hualien']],
  [14, ['台東', '臺東', 'taitung']],
  [19, ['屏東', 'pingtung']],
  [22, ['高雄', 'kaohsiung']],
  [25, ['台南', '臺南', 'tainan']],
  [30, ['台中', '臺中', 'taichung']]
];

function validateCustomQuizInput(raw) {
  const rawTileId = raw?.tileId;
  if (typeof rawTileId !== 'number' || !Number.isInteger(rawTileId)) {
    throw makeHttpError(400, '無效的景點 ID（必須為整數）。', 'bad_tile');
  }
  const tile = INITIAL_BOARD_TILES[rawTileId];
  if (!tile || tile.type !== 'land') {
    throw makeHttpError(400, '無效的景點 ID。', 'bad_tile');
  }

  const q = cleanText(raw?.q);
  if (!q || q.length > 240) {
    throw makeHttpError(400, '題目不可為空白且不可超過 240 字。', 'bad_quiz');
  }
  const rawOpts = raw?.options;
  if (!Array.isArray(rawOpts) || rawOpts.length < 2 || rawOpts.length > 4) {
    throw makeHttpError(400, '選項必須為 2 到 4 個陣列項目。', 'bad_quiz');
  }
  const options = [];
  for (const entry of rawOpts) {
    if (typeof entry !== 'string') {
      throw makeHttpError(400, '所有選項必須為文字。', 'bad_quiz');
    }
    const cleaned = cleanText(entry);
    if (!cleaned || cleaned.length > 120) {
      throw makeHttpError(400, '選項不可為空白且不可超過 120 字。', 'bad_quiz');
    }
    options.push(cleaned);
  }
  const answer = raw?.answer;
  if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer >= options.length) {
    throw makeHttpError(400, '正解索引超出選項範圍。', 'bad_answer');
  }
  const rawFact = raw?.fact === undefined ? '雙人專屬旅遊回憶題！' : raw.fact;
  if (typeof rawFact !== 'string') {
    throw makeHttpError(400, '小知識解析必須為文字。', 'bad_fact');
  }
  const fact = cleanText(rawFact) || '雙人專屬旅遊回憶題！';
  if (fact.length > 260) {
    throw makeHttpError(400, '小知識解析不可超過 260 字。', 'bad_fact');
  }
  if (raw?.photoUrl !== undefined && typeof raw.photoUrl !== 'string') {
    throw makeHttpError(400, '照片連結必須為文字網址。', 'bad_photo_url');
  }
  const photoUrl = sanitizeUrl(raw?.photoUrl || '');
  if (photoUrl === null) {
    throw makeHttpError(400, '照片連結僅支援合法的 https:// 網址。', 'bad_photo_url');
  }
  return { tileId: rawTileId, tile, q, options, answer, fact, photoUrl };
}

function decodeHtmlEntities(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));
}

function validateGooglePhotosAlbumUrl(raw) {
  if (typeof raw !== 'string') {
    throw makeHttpError(400, '請輸入有效的 Google 相簿分享連結。', 'bad_album_url');
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw makeHttpError(400, '請輸入有效的 Google 相簿分享連結。', 'bad_album_url');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    throw makeHttpError(400, 'Google 相簿分享連結格式錯誤。', 'bad_album_url');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw makeHttpError(400, '僅支援標準 https:// 的 Google 相簿分享連結。', 'bad_album_url');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'photos.app.goo.gl') {
    if (!parsed.pathname || parsed.pathname === '/') {
      throw makeHttpError(400, 'Google 相簿短連結缺少相簿代碼。', 'bad_album_url');
    }
    return parsed.toString();
  }
  if (host === 'photos.google.com') {
    if (!parsed.pathname.startsWith('/share/') && !/^\/u\/\d+\/share\//.test(parsed.pathname)) {
      throw makeHttpError(400, '僅支援 Google 相簿公開分享網址（/share/ 或 photos.app.goo.gl）。', 'bad_album_url');
    }
    return parsed.toString();
  }
  throw makeHttpError(400, '僅支援 photos.app.goo.gl 或 photos.google.com 分享連結。', 'bad_album_url');
}

function suggestTileIdFromText(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^(Asia|America|Europe|Pacific|Africa|Atlantic|Indian|Australia|UTC|GMT)\//i.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  for (const [tileId, keywords] of TILE_KEYWORD_MATCHERS) {
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) {
        return { tileId, matchedKeyword: kw, isCityFallback: false };
      }
    }
  }
  for (const [tileId, keywords] of TILE_CITY_FALLBACK_MATCHERS) {
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) {
        return { tileId, matchedKeyword: kw, isCityFallback: true };
      }
    }
  }
  return null;
}

function formatTaipeiDateSlash(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  if (ms < 946684800000 || ms > 2208988800000) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}/${m}/${d}`;
  } catch (_) {
    // ignore
  }
  return '';
}

function parseExifDateStr(str) {
  if (typeof str !== 'string') return '';
  const m = str.trim().match(/^(\d{4}):(\d{2}):(\d{2})(?:\s+\d{2}:\d{2}:\d{2})?/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (y < 1995 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) return '';
  return `${m[1]}/${m[2]}/${m[3]}`;
}

function parseExifFromBuffer(inputBuf) {
  const result = { lat: null, lng: null, takenDate: '' };
  if (!inputBuf || inputBuf.length < 16) return result;
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf);

  let tiffStart = -1;
  // Standard JPEG APP1 Exif segment scan
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      if (
        marker === 0xe1 &&
        segLen >= 16 &&
        buf.toString('ascii', offset + 2, offset + 8) === 'Exif\0\0'
      ) {
        tiffStart = offset + 8;
        break;
      }
      offset += segLen;
    }
  }

  // Fallback signature scan (WebP / PNG / HEIC EXIF chunks within first 128KB)
  if (tiffStart < 0) {
    const sig = Buffer.from('Exif\0\0', 'ascii');
    const maxScan = Math.min(buf.length - 14, ALBUM_EXIF_MAX_BYTES);
    let idx = buf.indexOf(sig);
    while (idx >= 0 && idx <= maxScan) {
      const cand = idx + 6;
      const magic = buf.toString('ascii', cand, cand + 2);
      if (
        (magic === 'II' && buf.readUInt16LE(cand + 2) === 0x002a) ||
        (magic === 'MM' && buf.readUInt16BE(cand + 2) === 0x002a)
      ) {
        tiffStart = cand;
        break;
      }
      idx = buf.indexOf(sig, idx + 1);
    }
  }

  if (tiffStart < 0 || tiffStart + 8 > buf.length) return result;
  const order = buf.toString('ascii', tiffStart, tiffStart + 2);
  let le = false;
  if (order === 'II') le = true;
  else if (order === 'MM') le = false;
  else return result;

  const u16 = (pos) => (pos >= 0 && pos + 2 <= buf.length ? (le ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos)) : null);
  const u32 = (pos) => (pos >= 0 && pos + 4 <= buf.length ? (le ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos)) : null);

  if (u16(tiffStart + 2) !== 0x002a) return result;
  const ifd0Off = u32(tiffStart + 4);
  if (ifd0Off === null || ifd0Off < 8 || tiffStart + ifd0Off + 2 > buf.length) return result;

  const readIfdEntries = (ifdPos) => {
    const count = u16(ifdPos);
    if (count === null || count > 200) return [];
    const entries = [];
    for (let i = 0; i < count; i++) {
      const ep = ifdPos + 2 + i * 12;
      if (ep + 12 > buf.length) break;
      entries.push({
        tag: u16(ep),
        type: u16(ep + 2),
        cnt: u32(ep + 4),
        valPos: ep + 8,
        valOff: u32(ep + 8)
      });
    }
    return entries;
  };

  const readAscii = (entry) => {
    if (!entry || entry.type !== 2 || !entry.cnt || entry.cnt > 64) return '';
    const start = entry.cnt <= 4 ? entry.valPos : tiffStart + entry.valOff;
    if (start < 0 || start + entry.cnt > buf.length) return '';
    return buf.toString('ascii', start, start + entry.cnt).replace(/\0+$/, '').trim();
  };

  const readRationalTriplet = (entry) => {
    if (!entry || (entry.type !== 5 && entry.type !== 10) || entry.cnt < 3) return null;
    const start = tiffStart + entry.valOff;
    if (start < 0 || start + 24 > buf.length) return null;
    const vals = [];
    for (let i = 0; i < 3; i++) {
      const p = start + i * 8;
      const num = entry.type === 10 ? (le ? buf.readInt32LE(p) : buf.readInt32BE(p)) : u32(p);
      const den = entry.type === 10 ? (le ? buf.readInt32LE(p + 4) : buf.readInt32BE(p + 4)) : u32(p + 4);
      if (num === null || den === null || den === 0) return null;
      vals.push(num / den);
    }
    return vals[0] + vals[1] / 60 + vals[2] / 3600;
  };

  const ifd0Entries = readIfdEntries(tiffStart + ifd0Off);
  const exifPtrEntry = ifd0Entries.find((e) => e.tag === 0x8769);
  const gpsPtrEntry = ifd0Entries.find((e) => e.tag === 0x8825);
  const ifd0DateEntry = ifd0Entries.find((e) => e.tag === 0x0132);
  if (ifd0DateEntry) {
    result.takenDate = parseExifDateStr(readAscii(ifd0DateEntry));
  }

  if (exifPtrEntry && exifPtrEntry.valOff !== null && tiffStart + exifPtrEntry.valOff + 2 <= buf.length) {
    const exifEntries = readIfdEntries(tiffStart + exifPtrEntry.valOff);
    const dto = exifEntries.find((e) => e.tag === 0x9003);
    const cd = exifEntries.find((e) => e.tag === 0x9004);
    const parsedDto = parseExifDateStr(readAscii(dto)) || parseExifDateStr(readAscii(cd));
    if (parsedDto) result.takenDate = parsedDto;
  }

  if (gpsPtrEntry && gpsPtrEntry.valOff !== null && tiffStart + gpsPtrEntry.valOff + 2 <= buf.length) {
    const gpsEntries = readIfdEntries(tiffStart + gpsPtrEntry.valOff);
    const latRef = readAscii(gpsEntries.find((e) => e.tag === 0x0001)).toUpperCase();
    const latAbs = readRationalTriplet(gpsEntries.find((e) => e.tag === 0x0002));
    const lngRef = readAscii(gpsEntries.find((e) => e.tag === 0x0003)).toUpperCase();
    const lngAbs = readRationalTriplet(gpsEntries.find((e) => e.tag === 0x0004));
    if (latAbs !== null && lngAbs !== null) {
      let lat = latRef === 'S' ? -latAbs : latAbs;
      let lng = lngRef === 'W' ? -lngAbs : lngAbs;
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180 &&
        !(Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001)
      ) {
        result.lat = lat;
        result.lng = lng;
      }
    }
  }

  return result;
}

function extractAfDataBlocks(html) {
  const blocks = [];
  if (typeof html !== 'string' || !html.includes('AF_initDataCallback')) return blocks;
  const marker = /AF_initDataCallback\(\{/g;
  let m;
  while ((m = marker.exec(html)) !== null && blocks.length < 20) {
    const slice = html.slice(m.index, Math.min(html.length, m.index + 2500));
    const keyMatch = slice.match(/key\s*:\s*['"]([^'"]+)['"]/);
    const key = keyMatch ? keyMatch[1] : '';
    const dataIdxRel = slice.search(/data\s*:/);
    if (dataIdxRel < 0) continue;

    let pos = m.index + dataIdxRel;
    const colonIdx = html.indexOf(':', pos);
    if (colonIdx < 0) continue;
    pos = colonIdx + 1;
    while (pos < html.length && /\s/.test(html[pos])) pos++;
    if (html.slice(pos, pos + 8) === 'function') {
      const retIdx = html.indexOf('return', pos);
      if (retIdx < 0 || retIdx - pos > 60) continue;
      pos = retIdx + 6;
      while (pos < html.length && /\s/.test(html[pos])) pos++;
    }
    if (html[pos] !== '[') continue;

    let depth = 0;
    let inStr = false;
    let escaped = false;
    let endIdx = -1;
    for (let i = pos; i < html.length; i++) {
      const ch = html[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === '[') {
        depth += 1;
      } else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    if (endIdx <= pos) continue;
    try {
      const parsed = JSON.parse(html.slice(pos, endIdx));
      if (Array.isArray(parsed)) blocks.push({ key, data: parsed });
    } catch (_) {
      // skip non-strict JSON block
    }
  }
  return blocks;
}

function isFloatLike(n) {
  return typeof n === 'number' && Number.isFinite(n) && !Number.isInteger(n);
}

function isPlausibleLatLng(lat, lng) {
  return (
    isFloatLike(lat) &&
    isFloatLike(lng) &&
    Math.abs(lat) >= 1 &&
    Math.abs(lat) <= 85 &&
    Math.abs(lng) >= 1 &&
    Math.abs(lng) <= 180
  );
}

function extractLocationFromNode(root) {
  let gpsTw = null;
  let gpsAny = null;
  let textMatch = null;
  let cityMatch = null;
  let nodes = 0;
  const MAX_NODES = 1200;

  const walk = (node, depth) => {
    if (node === null || node === undefined || depth > 9 || nodes > MAX_NODES) return;
    nodes += 1;
    if (typeof node === 'string') {
      const s = node.trim();
      if (s.length >= 2 && s.length <= 40 && !/^https?:\/\//i.test(s) && !/^[A-Za-z0-9+/_-]{18,}$/.test(s)) {
        const hit = suggestTileIdFromText(s);
        if (hit) {
          if (!hit.isCityFallback && !textMatch) {
            textMatch = { tileId: hit.tileId, label: hit.matchedKeyword };
          } else if (hit.isCityFallback && !cityMatch) {
            cityMatch = { tileId: hit.tileId, label: hit.matchedKeyword };
          }
        }
      }
      return;
    }
    if (!Array.isArray(node)) return;

    if (node.length === 2 && isPlausibleLatLng(node[0], node[1])) {
      const inTw = node[0] >= 21.5 && node[0] <= 26.5 && node[1] >= 118.0 && node[1] <= 122.5;
      if (inTw && !gpsTw) gpsTw = [node[0], node[1]];
      else if (!gpsAny) gpsAny = [node[0], node[1]];
    } else if (
      node.length === 4 &&
      isPlausibleLatLng(node[0], node[1]) &&
      isPlausibleLatLng(node[2], node[3]) &&
      Math.abs(node[2] - node[0]) <= 2 &&
      Math.abs(node[3] - node[1]) <= 2
    ) {
      const midLat = (node[0] + node[2]) / 2;
      const midLng = (node[1] + node[3]) / 2;
      const inTw = midLat >= 21.5 && midLat <= 26.5 && midLng >= 118.0 && midLng <= 122.5;
      if (inTw && !gpsTw) gpsTw = [midLat, midLng];
      else if (!gpsAny) gpsAny = [midLat, midLng];
    }

    for (let i = 0; i < node.length && nodes <= MAX_NODES; i++) {
      walk(node[i], depth + 1);
    }
  };

  walk(root, 0);
  const chosenGps = gpsTw || gpsAny;
  const chosenText = textMatch || cityMatch;
  return {
    gps: chosenGps,
    textTileId: chosenText?.tileId ?? null,
    textLabel: chosenText?.label || ''
  };
}

function normalizeLh3Base(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const cleaned = rawUrl.replace(/\\\//g, '/').replace(/\\u003d/gi, '=').split('=')[0].replace(/\\+$/, '');
  if (!/^https:\/\/lh3\.googleusercontent\.com\//i.test(cleaned)) return '';
  if (/^https:\/\/lh3\.googleusercontent\.com\/(a|a-)\//i.test(cleaned)) return '';
  return cleaned;
}

function extractAlbumItemsFromHtml(html) {
  const blocks = extractAfDataBlocks(html);
  const seen = new Set();
  const items = [];
  let structuredFound = false;
  let fallbackTitle = '';

  const albumBlock = blocks.find((b) => Array.isArray(b.data?.[1]) && b.data[1].some((el) => Array.isArray(el) && Array.isArray(el[1]) && typeof el[1][0] === 'string' && el[1][0].includes('lh3.googleusercontent.com/')));
  if (albumBlock) {
    structuredFound = true;
    const rawMetaTitle = albumBlock.data?.[3]?.[1];
    if (typeof rawMetaTitle === 'string' && rawMetaTitle.trim()) {
      fallbackTitle = rawMetaTitle.trim().slice(0, 120);
    }
    for (const entry of albumBlock.data[1]) {
      if (!Array.isArray(entry) || !Array.isArray(entry[1])) continue;
      const base = normalizeLh3Base(entry[1][0]);
      if (!base || seen.has(base)) continue;
      seen.add(base);
      const photoId = typeof entry[0] === 'string' && /^[A-Za-z0-9_-]{12,120}$/.test(entry[0]) ? entry[0] : '';
      const rawTs = typeof entry[2] === 'number' && entry[2] > 946684800000 ? entry[2] : null;
      const loc = extractLocationFromNode(entry);
      items.push({
        photoId,
        baseUrl: base,
        takenDate: rawTs ? formatTaipeiDateSlash(rawTs) : '',
        takenAtMs: rawTs || null,
        gps: loc.gps,
        textTileId: loc.textTileId,
        textLabel: loc.textLabel
      });
      if (items.length >= ALBUM_MAX_PHOTOS) break;
    }
  }

  return { structuredFound, fallbackTitle, items };
}

async function readBodyCapped(resp, maxBytes) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const text = await resp.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw makeHttpError(413, '相簿頁面內容過大，請改用單一景點子相簿或手動貼上網址。', 'album_too_large');
    }
    return text;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw makeHttpError(413, '相簿頁面內容過大，請改用單一景點子相簿或手動貼上網址。', 'album_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function readBytesCapped(resp, maxBytes) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    if (typeof resp.arrayBuffer === 'function') {
      const ab = await resp.arrayBuffer();
      const b = Buffer.from(ab);
      return b.length > maxBytes ? b.subarray(0, maxBytes) : b;
    }
    return Buffer.alloc(0);
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      const remain = maxBytes - total;
      if (chunk.length >= remain) {
        chunks.push(chunk.subarray(0, remain));
        total += remain;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function isAllowedGoogleImageHost(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    return /\.(googleusercontent|ggpht)\.com$/i.test(u.hostname);
  } catch (_) {
    return false;
  }
}

async function probePhotoExifFromUrl(baseUrl, fetchFn, deadlineMs) {
  if (!/^https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{30,}$/.test(baseUrl)) {
    return { ok: false, lat: null, lng: null, takenDate: '' };
  }
  let currentUrl = `${baseUrl}=d`;
  let resp = null;
  for (let hop = 0; hop <= 2; hop++) {
    const remain = deadlineMs - Date.now();
    if (remain <= 150) return { ok: false, lat: null, lng: null, takenDate: '' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(ALBUM_EXIF_TIMEOUT_MS, remain));
    try {
      resp = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: {
          Range: `bytes=0-${ALBUM_EXIF_MAX_BYTES - 1}`,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        },
        signal: ctrl.signal
      });
    } catch (_) {
      return { ok: false, lat: null, lng: null, takenDate: '' };
    } finally {
      clearTimeout(timer);
    }

    if (resp && resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers?.get?.('location');
      if (!loc || hop >= 2) return { ok: false, lat: null, lng: null, takenDate: '' };
      let resolved;
      try {
        resolved = new URL(loc, currentUrl).toString();
      } catch (_) {
        return { ok: false, lat: null, lng: null, takenDate: '' };
      }
      if (!isAllowedGoogleImageHost(resolved)) return { ok: false, lat: null, lng: null, takenDate: '' };
      currentUrl = resolved;
      continue;
    }
    break;
  }

  if (!resp || !resp.ok) return { ok: false, lat: null, lng: null, takenDate: '' };
  try {
    const buf = await readBytesCapped(resp, ALBUM_EXIF_MAX_BYTES);
    const parsed = parseExifFromBuffer(buf);
    return { ok: buf.length >= 16, ...parsed };
  } catch (_) {
    return { ok: false, lat: null, lng: null, takenDate: '' };
  }
}

async function probePhotoPageLocation(shareOrigin, baseSharePath, searchQuery, photoId, fetchFn, deadlineMs) {
  if (!photoId || !/^[A-Za-z0-9_-]{12,120}$/.test(photoId)) return null;
  const remain = deadlineMs - Date.now();
  if (remain <= 200) return null;
  let targetUrl;
  try {
    targetUrl = validateGooglePhotosAlbumUrl(`${shareOrigin}${baseSharePath}/photo/${photoId}${searchQuery || ''}`);
  } catch (_) {
    return null;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(2000, remain));
  try {
    const resp = await fetchFn(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8'
      },
      signal: ctrl.signal
    });
    if (!resp || !resp.ok) return null;
    const html = await readBodyCapped(resp, ALBUM_PHOTO_PAGE_MAX_BYTES);
    const blocks = extractAfDataBlocks(html);
    let found = { gps: null, textTileId: null, textLabel: '' };
    for (const blk of blocks) {
      const loc = extractLocationFromNode(blk.data);
      if (loc.gps) {
        found = loc;
        break;
      }
      if (!found.textTileId && loc.textTileId) {
        found = loc;
      }
    }
    return found.gps || found.textTileId ? found : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

async function fetchAndParseGooglePhotosAlbum(rawUrl, fetchFn = globalThis.fetch) {
  let currentUrl = validateGooglePhotosAlbumUrl(rawUrl);
  let resp = null;

  for (let hop = 0; hop <= ALBUM_MAX_REDIRECTS; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ALBUM_FETCH_TIMEOUT_MS);
    try {
      resp = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8'
        },
        signal: ctrl.signal
      });
    } catch (err) {
      const msg = err?.name === 'AbortError'
        ? '讀取 Google 相簿逾時，請稍後再試。'
        : '無法連線至 Google 相簿分享頁面，請稍後再試或改用手動貼上網址。';
      throw makeHttpError(502, msg, 'album_fetch_failed');
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers?.get?.('location');
      if (!loc || hop >= ALBUM_MAX_REDIRECTS) {
        throw makeHttpError(400, '相簿連結轉址次數過多或無效。', 'bad_album_url');
      }
      let resolved;
      try {
        resolved = new URL(loc, currentUrl).toString();
      } catch (_) {
        throw makeHttpError(400, '相簿連結轉址網址無效。', 'bad_album_url');
      }
      if (new URL(resolved).hostname.toLowerCase() === 'accounts.google.com') {
        throw makeHttpError(
          422,
          '此相簿需要登入才能查看，請先在 Google 相簿開啟「連結分享」後再試，或改用下方方法 B 手動貼上網址。',
          'album_private'
        );
      }
      currentUrl = validateGooglePhotosAlbumUrl(resolved);
      continue;
    }
    break;
  }

  if (!resp || !resp.ok) {
    throw makeHttpError(
      422,
      '無法從此連結讀取到公開分享照片，請確認 Google 相簿已開啟「連結分享」，或改用下方手動貼上照片網址清單。',
      'no_album_photos'
    );
  }

  const html = await readBodyCapped(resp, ALBUM_MAX_BYTES);
  const ogMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)
    || html.match(/<title>([^<]+)<\/title>/i);
  const rawTitle = ogMatch ? decodeHtmlEntities(ogMatch[1]) : '';
  let albumTitle = rawTitle.replace(/\s*[-–—]\s*(Google Photos|Google 相簿)\s*$/i, '').trim().slice(0, 120);

  // Tier 1: structured AF_initDataCallback ds:1 parsing
  const structured = extractAlbumItemsFromHtml(html);
  if ((!albumTitle || /^(Google Photos|Google 相簿)$/i.test(albumTitle)) && structured.fallbackTitle) {
    albumTitle = structured.fallbackTitle;
  }

  let items = structured.items;
  if (items.length === 0) {
    // Fallback regex URL collector for minimal/non-standard HTML
    const normalizedHtml = html.replace(/\\\//g, '/');
    const seen = new Set();
    const collect = (re) => {
      let m;
      while ((m = re.exec(normalizedHtml)) !== null) {
        const candidate = m[0].split('=')[0].replace(/\\u003d/gi, '').replace(/\\+$/, '');
        if (/^https:\/\/lh3\.googleusercontent\.com\/(a|a-)\//i.test(candidate)) continue;
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        items.push({
          photoId: '',
          baseUrl: candidate,
          takenDate: '',
          takenAtMs: null,
          gps: null,
          textTileId: null,
          textLabel: ''
        });
        if (items.length >= ALBUM_MAX_PHOTOS) break;
      }
    };
    collect(/https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{30,}/g);
    if (items.length === 0) {
      collect(/https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_-]{48,}/g);
    }
  }

  if (items.length === 0) {
    throw makeHttpError(
      422,
      '無法從此連結讀取到公開分享照片，請確認 Google 相簿已開啟「連結分享」，或改用下方手動貼上照片網址清單。',
      'no_album_photos'
    );
  }

  const albumTitleMatch = suggestTileIdFromText(albumTitle);

  // Tier 2: bounded EXIF Range probe on original image (=d) with adaptive short-circuit
  const exifTargets = items
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) => !it.gps && /^https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{30,}$/.test(it.baseUrl))
    .slice(0, ALBUM_EXIF_PROBE_LIMIT);

  let anyGpsFound = items.some((it) => Boolean(it.gps));
  if (exifTargets.length > 0) {
    const exifDeadline = Date.now() + ALBUM_EXIF_BUDGET_MS;
    const probeOne = async ({ it }) => {
      const exif = await probePhotoExifFromUrl(it.baseUrl, fetchFn, exifDeadline);
      if (exif.takenDate && !it.takenDate) it.takenDate = exif.takenDate;
      if (exif.lat !== null && exif.lng !== null) {
        it.exifGps = [exif.lat, exif.lng];
        anyGpsFound = true;
      }
      return exif;
    };

    const head = exifTargets.slice(0, 4);
    const headResults = await Promise.all(head.map(probeOne));
    const allHeadValidWithoutGps =
      headResults.length > 0 &&
      headResults.every((r) => r.ok && r.lat === null && r.lng === null);

    if (!allHeadValidWithoutGps && exifTargets.length > head.length && Date.now() < exifDeadline) {
      await runPool(exifTargets.slice(head.length), ALBUM_EXIF_CONCURRENCY, probeOne);
    }
  }

  // Tier 3: single-photo page fallback ONLY when Tier 1+2 got zero GPS & valid share path exists
  if (!anyGpsFound) {
    try {
      const finalParsed = new URL(currentUrl);
      const shareMatch = finalParsed.pathname.match(/^(\/(?:u\/\d+\/)?share\/[^/]+)/);
      const photoCandidates = items
        .filter((it) => it.photoId && !it.gps && !it.exifGps)
        .slice(0, ALBUM_PHOTO_PAGE_LIMIT);
      if (finalParsed.hostname.toLowerCase() === 'photos.google.com' && shareMatch && photoCandidates.length > 0) {
        const pageDeadline = Date.now() + ALBUM_PHOTO_PAGE_BUDGET_MS;
        const first = photoCandidates[0];
        const firstLoc = await probePhotoPageLocation(
          finalParsed.origin,
          shareMatch[1],
          finalParsed.search,
          first.photoId,
          fetchFn,
          pageDeadline
        );
        if (firstLoc) {
          if (firstLoc.gps) first.pageGps = firstLoc.gps;
          if (!first.textTileId && firstLoc.textTileId) {
            first.textTileId = firstLoc.textTileId;
            first.textLabel = firstLoc.textLabel;
          }
          if (photoCandidates.length > 1 && Date.now() < pageDeadline) {
            await runPool(photoCandidates.slice(1), ALBUM_PHOTO_PAGE_CONCURRENCY, async (it) => {
              const loc = await probePhotoPageLocation(
                finalParsed.origin,
                shareMatch[1],
                finalParsed.search,
                it.photoId,
                fetchFn,
                pageDeadline
              );
              if (!loc) return;
              if (loc.gps) it.pageGps = loc.gps;
              if (!it.textTileId && loc.textTileId) {
                it.textTileId = loc.textTileId;
                it.textLabel = loc.textLabel;
              }
            });
          }
        }
      }
    } catch (_) {
      // ignore invalid URL edge cases
    }
  }

  let located = 0;
  let gpsCount = 0;
  let datedCount = 0;

  const photos = items.map((it, idx) => {
    let suggestedTileId = null;
    let locationSource = 'none';
    let locationLabel = '';
    let distanceKm = null;

    const rawGps = it.exifGps || it.gps || it.pageGps || null;
    const gpsKind = it.exifGps ? 'exif_gps' : it.gps ? 'album_gps' : 'photo_page_gps';
    if (rawGps) {
      const nearest = findNearestLandmarkByGps(rawGps[0], rawGps[1]);
      if (nearest && nearest.inTaiwan && Number.isInteger(nearest.tileId)) {
        suggestedTileId = nearest.tileId;
        locationSource = gpsKind;
        distanceKm = nearest.distanceKm;
        locationLabel = INITIAL_BOARD_TILES[nearest.tileId]?.shortName || '';
        located += 1;
        gpsCount += 1;
      } else if (nearest && !nearest.inTaiwan) {
        locationSource = 'overseas_gps';
        locationLabel = `${nearest.lat}, ${nearest.lng}`;
      }
    }

    if (locationSource === 'none') {
      if (Number.isInteger(it.textTileId)) {
        suggestedTileId = it.textTileId;
        locationSource = 'text_match';
        locationLabel = it.textLabel || INITIAL_BOARD_TILES[it.textTileId]?.shortName || '';
        located += 1;
      } else if (albumTitleMatch && Number.isInteger(albumTitleMatch.tileId)) {
        suggestedTileId = albumTitleMatch.tileId;
        locationSource = 'album_title';
        locationLabel = albumTitleMatch.matchedKeyword || INITIAL_BOARD_TILES[albumTitleMatch.tileId]?.shortName || '';
        located += 1;
      }
    }

    if (it.takenDate) datedCount += 1;

    return {
      id: `gp_${idx + 1}`,
      thumbUrl: `${it.baseUrl}=w400-no`,
      photoUrl: `${it.baseUrl}=w1200-no`,
      takenDate: it.takenDate || '',
      takenAtMs: it.takenAtMs || null,
      suggestedTileId,
      locationSource,
      locationLabel,
      distanceKm
    };
  });

  return {
    albumTitle,
    suggestedTileId: albumTitleMatch?.tileId ?? null,
    locationStats: {
      total: photos.length,
      located,
      gpsCount,
      datedCount
    },
    photos
  };
}

const AI_PHOTO_URL_RE = /^https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{30,}(=[A-Za-z0-9_-]{1,40})?$/;
const AI_IMAGE_MAX_BYTES = 1_200_000;
const AI_IMAGE_TIMEOUT_MS = 6000;
const AI_BASE64_MAX_CHARS = 460_000;
const AI_ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const AI_ALLOWED_ANGLES = new Set(['clothes', 'food', 'scene', 'date', 'other']);
const AI_ALLOWED_CONF = new Set(['high', 'medium', 'low', 'none']);

const AI_PHOTO_QUIZ_SCHEMA = {
  type: 'object',
  properties: {
    suggestedTileId: { type: ['integer', 'null'] },
    locationConfidence: { type: 'string', enum: ['high', 'medium', 'low', 'none'] },
    locationReason: { type: 'string' },
    sceneSummary: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          angle: { type: 'string', enum: ['clothes', 'food', 'scene', 'date', 'other'] },
          q: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' }
          },
          fact: { type: 'string' }
        },
        required: ['angle', 'q', 'options', 'fact']
      }
    }
  },
  required: ['suggestedTileId', 'locationConfidence', 'locationReason', 'sceneSummary', 'questions']
};

function buildAiSystemInstruction() {
  const landmarkLines = INITIAL_BOARD_TILES
    .filter((t) => t.type === 'land')
    .map((t) => `#${t.id} ${t.name}（${t.region}）`)
    .join('\n');

  return [
    '你是「台灣地圖大富翁」雙人旅遊回憶題庫助理，請只根據照片裡真正看得到的畫面內容作答，並輸出繁體中文 JSON。',
    '',
    '可對應的 29 個台灣棋盤景點清單（格式：#id 名稱（區域））：',
    landmarkLines,
    '',
    '嚴格規則：',
    '1. 地點判斷：只有在畫面出現明確地標、招牌、建築特徵或與提示一致的證據時，才填入 suggestedTileId（必須是上述 29 個景點之一的整數 id）。',
    '2. 若是室內、自拍特寫、單純餐點、夜景糊掉、無法辨認或疑似海外，請務必填 suggestedTileId: null、locationConfidence: "none"（或確實不確定填 "low"），絕對不可以隨便猜測或預設填 #1 中正紀念堂！',
    '3. 若已知景點（來自 GPS 或使用者已指定）（knownTileId）有提供，請以該景點為準並將其作為背景資訊，不要推翻它。',
    '4. 題目設計：產生 2 題不同面向（angle 例如 clothes / food / scene / date / other）的可愛回憶選擇題，問題必須是畫面裡「肉眼明確看得到」的事實（例如衣服顏色、飲料/食物、建築特色、天氣、擺設，或有提供拍攝日期時出月份/季節），絕不可臆測看不見的細節。',
    '5. 每題提供 3 到 4 個簡短且不重複的選項，options[0] 一定是唯一正確答案，其他選項要合理但明顯不同。',
    '6. fact 請寫 15 到 50 字的溫馨簡短回憶小記，只能描述看得到的畫面與提供的日期，不可亂編故事。',
    '7. 若有提供 avoidQuestions，請避開重複的提問角度或句型。',
    '8. locationReason 請在 30 字內說明判斷地點的視覺依據（或說明為何無法判斷）。sceneSummary 請在 30 字內摘要照片畫面。'
  ].join('\n');
}

async function fetchGooglePhotoBytesForAi(photoUrl, fetchFn) {
  if (typeof photoUrl !== 'string' || !AI_PHOTO_URL_RE.test(photoUrl)) {
    throw makeHttpError(400, '不支援的照片網址格式，僅接受 Google 相簿 lh3.googleusercontent.com/pw/ 網址。', 'bad_photo_url');
  }
  const base = photoUrl.split('=')[0];
  let currentUrl = `${base}=w768-no`;
  let resp = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_IMAGE_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= 2; hop++) {
      if (!isAllowedGoogleImageHost(currentUrl)) {
        throw makeHttpError(400, '照片轉址網域不合法。', 'bad_photo_url');
      }
      resp = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TaiwanRich4Bot/1.0)',
          Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8'
        }
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers?.get?.('location') || '';
        if (!loc || hop === 2) {
          throw makeHttpError(422, '無法下載照片進行 AI 分析。', 'photo_fetch_failed');
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }
    if (!resp || !resp.ok) {
      throw makeHttpError(422, '無法讀取該照片（可能已失效或權限改變）。', 'photo_fetch_failed');
    }
    const rawMime = (resp.headers?.get?.('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const mimeType = AI_ALLOWED_MIMES.has(rawMime) ? rawMime : 'image/jpeg';
    const bytes = await readBytesCapped(resp, AI_IMAGE_MAX_BYTES + 1);
    if (bytes.length === 0) {
      throw makeHttpError(422, '照片內容為空，無法分析。', 'photo_empty');
    }
    if (bytes.length > AI_IMAGE_MAX_BYTES) {
      throw makeHttpError(413, '照片檔案過大，請改用較小尺寸。', 'image_too_large');
    }
    return { imageBase64: bytes.toString('base64'), mimeType };
  } catch (err) {
    if (err?.status) throw err;
    throw makeHttpError(502, '下載照片逾時或網路失敗。', 'photo_fetch_failed');
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeAiQuestion(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const q = sanitizeText(raw.q || '', 120);
  if (!q) return null;
  const rawOpts = Array.isArray(raw.options) ? raw.options : [];
  const options = [];
  const seen = new Set();
  for (const o of rawOpts) {
    const clean = sanitizeText(String(o || ''), 60);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    options.push(clean);
    if (options.length >= 4) break;
  }
  if (options.length < 3) return null;
  const angle = AI_ALLOWED_ANGLES.has(raw.angle) ? raw.angle : 'other';
  const fact = sanitizeText(raw.fact || '', 120);
  return { angle, q, options, answer: 0, fact };
}

function extractGeminiJsonText(interaction) {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const texts = [];
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i];
      if (!step) continue;
      if (step.type !== 'model_output') {
        if (texts.length > 0) break;
        continue;
      }
      const contents = Array.isArray(step.content) ? step.content : [];
      for (let j = contents.length - 1; j >= 0; j--) {
        const part = contents[j];
        if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          texts.push(part.text.trim());
        }
      }
      if (texts.length > 0) break;
    }
    if (texts.length > 0) {
      return texts.reverse().join('');
    }
  }
  return '';
}

async function analyzePhotoWithGemini({
  apiKey,
  imageBase64,
  mimeType,
  takenDate = '',
  knownTileId = null,
  knownLocationHint = '',
  avoidQuestions = []
}) {
  const ai = new GoogleGenAI({ apiKey });
  const hints = [];
  if (takenDate) hints.push(`拍攝日期：${takenDate}`);
  if (Number.isInteger(knownTileId) && INITIAL_BOARD_TILES[knownTileId]?.type === 'land') {
    const t = INITIAL_BOARD_TILES[knownTileId];
    hints.push(`已知景點（來自 GPS 或使用者已指定）：#${t.id} ${t.name}（${t.region}）`);
  }
  if (knownLocationHint) hints.push(`補充線索：${sanitizeText(knownLocationHint, 80)}`);
  if (Array.isArray(avoidQuestions) && avoidQuestions.length > 0) {
    const cleaned = avoidQuestions.map((s) => sanitizeText(String(s || ''), 80)).filter(Boolean).slice(0, 6);
    if (cleaned.length > 0) hints.push(`請避開重複題目：${cleaned.join('；')}`);
  }
  const promptText = [
    '請觀察這張旅遊照片，辨識是否為台灣棋盤景點，並產生 2 題不同面向的繁體中文回憶選擇題。',
    hints.length > 0 ? hints.join('\n') : '（無額外日期或 GPS 提示，請純粹依據畫面內容判斷）'
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: buildAiSystemInstruction(),
    input: [
      { type: 'image', mime_type: mimeType, data: imageBase64 },
      { type: 'text', text: promptText }
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: AI_PHOTO_QUIZ_SCHEMA
    }
  });

  const text = extractGeminiJsonText(interaction);
  if (!text) {
    throw makeHttpError(502, 'AI 未回傳有效結果，請稍後再試。', 'ai_empty_response');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw makeHttpError(502, 'AI 回傳格式無法解析，請重試一次。', 'ai_bad_json');
  }
  return parsed;
}

function normalizeAiPhotoResult(id, raw, knownTileId = null) {
  const validKnown = Number.isInteger(knownTileId) && INITIAL_BOARD_TILES[knownTileId]?.type === 'land'
    ? knownTileId
    : null;
  let rawConf = typeof raw?.locationConfidence === 'string' ? raw.locationConfidence.toLowerCase() : 'none';
  if (!AI_ALLOWED_CONF.has(rawConf)) rawConf = 'none';

  const rawTile = raw?.suggestedTileId;
  const candidateTile = Number.isInteger(rawTile)
    ? rawTile
    : (typeof rawTile === 'string' && /^\d+$/.test(rawTile.trim()) ? Number(rawTile.trim()) : null);
  const validAiTile =
    candidateTile !== null &&
    rawConf !== 'low' &&
    rawConf !== 'none' &&
    INITIAL_BOARD_TILES[candidateTile]?.type === 'land'
      ? candidateTile
      : null;

  const suggestedTileId = validKnown !== null ? validKnown : validAiTile;
  const locationConfidence = validKnown !== null ? 'high' : (validAiTile !== null ? rawConf : 'none');
  const locationReason = sanitizeText(raw?.locationReason || '', 80);
  const sceneSummary = sanitizeText(raw?.sceneSummary || '', 80);
  const questions = (Array.isArray(raw?.questions) ? raw.questions : [])
    .map(sanitizeAiQuestion)
    .filter(Boolean)
    .slice(0, 3);

  return {
    id,
    ok: true,
    suggestedTileId,
    locationConfidence,
    locationReason,
    sceneSummary,
    questions
  };
}

export function createApp({
  db,
  adminAuth,
  ownerEmail = process.env.LIAO_OWNER_EMAIL || '',
  geminiApiKey = process.env.GEMINI_API_KEY || '',
  aiAnalyzePhotoFn = null,
  nowFn = () => new Date(),
  randomDieFn = () => crypto.randomInt(1, 7),
  randomIntFn = (max) => crypto.randomInt(0, max),
  fetchFn = globalThis.fetch
}) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.K_SERVICE) {
    app.set('trust proxy', 1);
  }
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'"
    );
    next();
  });
  const defaultJsonParser = express.json({ limit: '64kb' });
  const aiJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/online/photos/ai-analyze') {
      return aiJsonParser(req, res, next);
    }
    return defaultJsonParser(req, res, next);
  });
  app.use((err, _req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ ok: false, error: '上傳內容過大，請縮小圖片或減少單批張數。', code: 'payload_too_large' });
      return;
    }
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      res.status(400).json({ ok: false, error: '無效的 JSON 請求內容。', code: 'bad_json' });
      return;
    }
    next(err);
  });

  const configuredOwnerEmail = typeof ownerEmail === 'string' ? ownerEmail.trim().toLowerCase() : '';
  const configuredGeminiKey = typeof geminiApiKey === 'string' ? geminiApiKey.trim() : '';
  const matchRef = db.collection(COL_MATCHES).doc(MATCH_ID);
  const privateRef = db.collection(COL_PRIVATE).doc(MATCH_ID);
  const secretsRef = db.collection(COL_SECRETS).doc(MATCH_ID);

  const stateLimiter = createBoundedLimiter({ max: 60, windowMs: 60 * 1000, maxKeys: 500 });
  const actionIpLimiter = createBoundedLimiter({ max: 120, windowMs: 60 * 1000, maxKeys: 500 });
  const actionUidLimiter = createBoundedLimiter({ max: 90, windowMs: 60 * 1000, maxKeys: 200 });
  const albumParseLimiter = createBoundedLimiter({ max: 12, windowMs: 5 * 60 * 1000, maxKeys: 100 });
  const albumParseIpLimiter = createBoundedLimiter({ max: 20, windowMs: 5 * 60 * 1000, maxKeys: 300 });
  const albumParseGlobalLimiter = createBoundedLimiter({ max: 60, windowMs: 5 * 60 * 1000, maxKeys: 1 });
  const aiAnalyzeIpLimiter = createBoundedLimiter({ max: 30, windowMs: 5 * 60 * 1000, maxKeys: 300 });
  const aiAnalyzeGlobalLimiter = createBoundedLimiter({ max: 120, windowMs: 5 * 60 * 1000, maxKeys: 1 });

  function applyPublicAlbumCors(req, res) {
    const origin = req.headers.origin;
    if (origin === 'https://hhjht11005-zj.github.io') {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Gemini-Api-Key');
      res.setHeader('Access-Control-Max-Age', '600');
    }
  }

  async function verifyOptionalAuth(req, { checkRevoked = true } = {}) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    if (!token) return null;
    try {
      return await adminAuth.verifyIdToken(token, checkRevoked);
    } catch (_) {
      throw makeHttpError(401, '登入狀態已過期或已撤銷，請重新登入 Google 帳號。', 'invalid_token');
    }
  }

  async function loadOrInitTx(tx, nowIso, todayKey) {
    const [mSnap, pSnap, sSnap] = await Promise.all([
      tx.get(matchRef),
      tx.get(privateRef),
      tx.get(secretsRef)
    ]);
    if (!mSnap.exists || !pSnap.exists || !sSnap.exists) {
      const init = buildInitialBundle(nowIso, todayKey);
      tx.set(matchRef, init.match);
      tx.set(privateRef, init.privateDoc);
      tx.set(secretsRef, init.secretsDoc);
      return {
        match: init.match,
        privateDoc: init.privateDoc,
        secretsDoc: init.secretsDoc,
        created: true
      };
    }
    return {
      match: mSnap.data(),
      privateDoc: pSnap.data(),
      secretsDoc: sSnap.data(),
      created: false
    };
  }

  function formatResponse(match, privateDoc, accountMeta, viewerRole, viewerUid, extra = {}) {
    const isPendingApplicant = Boolean(
      viewerUid && accountMeta?.bingbingStatus === 'pending' && viewerUid === accountMeta.bingbingPendingUid
    );
    const isLiaoPending = viewerRole === 'liao' && accountMeta?.bingbingStatus === 'pending';
    const pendingClaimName = isLiaoPending ? (accountMeta.bingbingPendingDisplayName || '冰冰申請者') : '';
    const pendingClaimEmail = isLiaoPending ? (accountMeta.bingbingPendingEmail || '') : '';

    return {
      ok: true,
      viewerRole,
      pendingApplicant: isPendingApplicant,
      pendingClaimName,
      pendingClaimEmail,
      match,
      privateData: viewerRole === 'guest' ? null : privateDoc,
      ...extra
    };
  }

  function handleError(res, err) {
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) {
      console.error('[online-api]', err);
      res.status(status).json({ ok: false, error: '伺服器暫時發生錯誤，請稍後再試。', code: err?.code || 'server_error' });
      return;
    }
    res.status(status).json({ ok: false, error: err.message || '請求無法完成。', code: err.code || 'bad_request' });
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      taipeiDate: getTaipeiDateKey(nowFn()),
      aiConfigured: Boolean(configuredGeminiKey)
    });
  });

  app.get('/api/online/state', stateLimiter.middleware, async (req, res) => {
    try {
      const decoded = await verifyOptionalAuth(req, { checkRevoked: true });
      const verified = isVerifiedGoogleToken(decoded);
      const viewerUid = verified ? decoded.uid : '';
      const now = nowFn();
      const nowIso = now.toISOString();
      const todayKey = getTaipeiDateKey(now);

      const [mSnap, pSnap, sSnap] = await Promise.all([
        matchRef.get(),
        privateRef.get(),
        secretsRef.get()
      ]);

      if (mSnap.exists && pSnap.exists && sSnap.exists) {
        const match = mSnap.data();
        const isCurrentDay = match.taipeiDateKey && todayKey <= match.taipeiDateKey;
        const isAlreadyDeferredToday =
          match.pendingDayRollover === true &&
          match.pendingTaiwanDateKey === todayKey &&
          (match.pendingTurn !== null || Boolean(match.stockWindow));
        if (isCurrentDay || isAlreadyDeferredToday) {
          const privateDoc = pSnap.data();
          const accountMeta = sSnap.data().accountMeta || createInitialAccountMeta();
          const viewerRole = getViewerRole(viewerUid, accountMeta);
          res.json(formatResponse(match, privateDoc, accountMeta, viewerRole, viewerUid));
          return;
        }
      }

      const out = await db.runTransaction(async (tx) => {
        const { match, privateDoc, secretsDoc, created } = await loadOrInitTx(tx, nowIso, todayKey);
        const accountMeta = secretsDoc.accountMeta || createInitialAccountMeta();
        const viewerRole = getViewerRole(viewerUid, accountMeta);

        if (created) {
          return { match, privateDoc, accountMeta, viewerRole, viewerUid, dayInfo: null };
        }

        const gs = new GameState({ persistLocal: false, lotteryRandomInt: randomIntFn });
        gs.hydrate(match, { silent: true });
        overlayPrivateActiveStates(gs, privateDoc);
        gs.state.collection.dateMemories = deepClone(privateDoc.dateMemories || []);

        const rollCheck = applyTaiwanRolloverIfNeeded(gs, todayKey);
        if (!rollCheck.changed) {
          return { match, privateDoc, accountMeta, viewerRole, viewerUid, dayInfo: null };
        }

        const { activeQuizState, activeDateState } = extractActivePrivateStates(gs);
        const nextRev = (match.revision || 0) + 1;
        if (rollCheck.dayInfo?.newDayTriggered) {
          gs.state.lastRolloverSummary = {
            rev: nextRev,
            day: rollCheck.dayInfo.day,
            dateString: rollCheck.dayInfo.dateString,
            dividends: rollCheck.dayInfo.dividends,
            grandRevenue: rollCheck.dayInfo.grandRevenue,
            museumItems: rollCheck.dayInfo.museumItems,
            prevPriceIndex: rollCheck.dayInfo.prevPriceIndex,
            newPriceIndex: rollCheck.dayInfo.newPriceIndex,
            lotteryDraw: rollCheck.dayInfo.lotteryDraw || null,
            seasonSummary: rollCheck.dayInfo.seasonSummary || null
          };
        }
        stampNewLogs(gs, nextRev, formatTaipeiShortTime(now), 'system');
        const nextMatch = buildPublicMatchDoc(gs, accountMeta, {
          revision: nextRev,
          taipeiDateKey: gs.state.taipeiDateKey,
          dateMemoriesCount: (privateDoc.dateMemories || []).length,
          updatedAt: nowIso
        });
        const nextPrivate = buildPrivateDoc(
          accountMeta,
          {
            dateMemories: privateDoc.dateMemories || [],
            customQuizMeta: privateDoc.customQuizMeta || {},
            activeQuizState,
            activeDateState
          },
          nowIso
        );
        tx.set(matchRef, nextMatch);
        tx.set(privateRef, nextPrivate);
        return { match: nextMatch, privateDoc: nextPrivate, accountMeta, viewerRole, viewerUid, dayInfo: rollCheck.dayInfo };
      });

      res.json(
        formatResponse(
          out.match,
          out.privateDoc,
          out.accountMeta,
          out.viewerRole,
          out.viewerUid,
          out.dayInfo ? { dayInfo: out.dayInfo } : {}
        )
      );
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/online/custom-quiz/:tileId/:quizId', stateLimiter.middleware, async (req, res) => {
    try {
      const decoded = await verifyOptionalAuth(req, { checkRevoked: true });
      if (!decoded || !decoded.uid) {
        throw makeHttpError(401, '請先使用 Google 帳號登入後再讀取回憶題。', 'auth_required');
      }
      if (!isVerifiedGoogleToken(decoded)) {
        throw makeHttpError(403, '必須使用已驗證信箱的 Google 帳號登入。', 'google_verified_required');
      }
      const rawTileId = Number(req.params.tileId);
      const quizId = req.params.quizId;
      if (!Number.isInteger(rawTileId) || INITIAL_BOARD_TILES[rawTileId]?.type !== 'land') {
        throw makeHttpError(400, '無效的景點 ID。', 'bad_tile');
      }
      if (typeof quizId !== 'string' || !quizId || quizId.length > 80) {
        throw makeHttpError(400, '無效的題目 ID。', 'bad_quiz_id');
      }

      const [pSnap, sSnap] = await Promise.all([privateRef.get(), secretsRef.get()]);
      const secretsDoc = sSnap.exists ? sSnap.data() : {};
      const privateDoc = pSnap.exists ? pSnap.data() : {};
      const accountMeta = secretsDoc.accountMeta || createInitialAccountMeta();
      const viewerRole = getViewerRole(decoded.uid, accountMeta);
      if (viewerRole !== 'liao' && viewerRole !== 'bingbing') {
        throw makeHttpError(403, '僅限廖老師與已核准的冰冰帳號編輯私人回憶題。', 'couple_only');
      }

      const metaList = Array.isArray(privateDoc.customQuizMeta?.[rawTileId]) ? privateDoc.customQuizMeta[rawTileId] : [];
      const ansList = Array.isArray(secretsDoc.customQuizAnswers?.[rawTileId]) ? secretsDoc.customQuizAnswers[rawTileId] : [];
      const meta = metaList.find((m) => m && m.id === quizId);
      const ans = ansList.find((a) => a && a.id === quizId);
      if (!meta || !ans) {
        throw makeHttpError(404, '找不到指定的自訂回憶題。', 'quiz_not_found');
      }

      res.json({
        ok: true,
        quiz: {
          id: meta.id,
          tileId: rawTileId,
          q: meta.q,
          options: meta.options,
          answer: ans.answer,
          fact: ans.fact || '',
          photoUrl: meta.photoUrl || '',
          createdByRole: meta.createdByRole || '',
          createdAt: meta.createdAt || ''
        }
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.options('/api/online/photos/parse-album', (req, res) => {
    applyPublicAlbumCors(req, res);
    res.status(204).end();
  });

  app.post('/api/online/photos/parse-album', actionIpLimiter.middleware, async (req, res) => {
    applyPublicAlbumCors(req, res);
    try {
      const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
      if (!albumParseGlobalLimiter.check('global') || !albumParseIpLimiter.check(clientIp)) {
        throw makeHttpError(429, '相簿讀取過於頻繁，請稍後再試。', 'rate_limited');
      }
      const decoded = await verifyOptionalAuth(req, { checkRevoked: true });
      if (decoded?.uid && !albumParseLimiter.check(decoded.uid)) {
        throw makeHttpError(429, '相簿讀取過於頻繁，請稍後再試。', 'rate_limited');
      }

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw makeHttpError(400, '無效的請求格式。', 'bad_body');
      }
      const parsed = await fetchAndParseGooglePhotosAlbum(req.body.albumUrl, fetchFn);
      res.json({ ok: true, ...parsed });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.options('/api/online/photos/ai-analyze', (req, res) => {
    applyPublicAlbumCors(req, res);
    res.status(204).end();
  });

  app.post('/api/online/photos/ai-analyze', actionIpLimiter.middleware, async (req, res) => {
    applyPublicAlbumCors(req, res);
    try {
      const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
      if (!aiAnalyzeGlobalLimiter.check('global') || !aiAnalyzeIpLimiter.check(clientIp)) {
        throw makeHttpError(429, 'AI 分析請求過於頻繁，請稍後再試。', 'rate_limited');
      }
      await verifyOptionalAuth(req, { checkRevoked: true });

      const headerKeyRaw = typeof req.headers['x-gemini-api-key'] === 'string'
        ? req.headers['x-gemini-api-key'].trim()
        : '';
      if (headerKeyRaw && (headerKeyRaw.length < 15 || headerKeyRaw.length > 200 || !/^[\x21-\x7e]+$/.test(headerKeyRaw))) {
        throw makeHttpError(400, 'Gemini API 金鑰格式不正確，請確認是否多貼了空白或換行。', 'ai_key_invalid');
      }
      const effectiveApiKey = configuredGeminiKey || headerKeyRaw;
      if (!effectiveApiKey) {
        throw makeHttpError(400, '請先填入 Gemini API 金鑰再使用 AI 看圖分析。', 'ai_key_required');
      }

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw makeHttpError(400, '無效的請求格式。', 'bad_body');
      }
      const items = req.body.items;
      if (!Array.isArray(items) || items.length < 1 || items.length > 4) {
        throw makeHttpError(400, '單批 AI 分析需包含 1 到 4 張照片。', 'bad_items');
      }

      const prepared = [];
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw makeHttpError(400, '照片項目格式錯誤。', 'bad_item');
        }
        const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : '';
        if (!id) {
          throw makeHttpError(400, '照片項目缺少 id。', 'bad_item_id');
        }
        const hasBase64 = typeof item.imageBase64 === 'string' && item.imageBase64.length > 0;
        const hasUrl = typeof item.photoUrl === 'string' && item.photoUrl.trim().length > 0;
        if (!hasBase64 && !hasUrl) {
          throw makeHttpError(400, '每張照片需提供 photoUrl 或 imageBase64。', 'bad_photo_input');
        }
        if (hasUrl && !hasBase64 && !AI_PHOTO_URL_RE.test(item.photoUrl.trim())) {
          throw makeHttpError(400, '不支援的照片網址格式，僅接受 Google 相簿 lh3.googleusercontent.com/pw/ 網址。', 'bad_photo_url');
        }
        if (hasBase64) {
          const cleanB64 = item.imageBase64.replace(/\s+/g, '');
          if (cleanB64.length > AI_BASE64_MAX_CHARS || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
            throw makeHttpError(400, '上傳圖片資料格式不正確或超過大小上限。', 'bad_image_base64');
          }
          const mimeType = typeof item.mimeType === 'string' ? item.mimeType.trim().toLowerCase() : '';
          if (!AI_ALLOWED_MIMES.has(mimeType)) {
            throw makeHttpError(400, '僅支援 JPEG / PNG / WebP 圖片格式。', 'bad_mime_type');
          }
        }
        const knownTileId =
          Number.isInteger(item.knownTileId) && INITIAL_BOARD_TILES[item.knownTileId]?.type === 'land'
            ? item.knownTileId
            : null;
        prepared.push({
          id,
          photoUrl: hasUrl ? item.photoUrl.trim() : '',
          imageBase64: hasBase64 ? item.imageBase64.replace(/\s+/g, '') : '',
          mimeType: hasBase64 ? item.mimeType.trim().toLowerCase() : 'image/jpeg',
          takenDate: typeof item.takenDate === 'string' ? sanitizeText(item.takenDate, 20) : '',
          knownTileId,
          knownLocationHint: typeof item.knownLocationHint === 'string' ? sanitizeText(item.knownLocationHint, 80) : '',
          avoidQuestions: Array.isArray(item.avoidQuestions) ? item.avoidQuestions.slice(0, 6) : []
        });
      }

      const analyzer = aiAnalyzePhotoFn || analyzePhotoWithGemini;
      const results = new Array(prepared.length);
      let fatalErr = null;

      await runPool(
        prepared.map((entry, idx) => ({ entry, idx })),
        2,
        async ({ entry, idx }) => {
          if (fatalErr) return;
          try {
            let imageBase64 = entry.imageBase64;
            let mimeType = entry.mimeType;
            if (!imageBase64) {
              const fetched = await fetchGooglePhotoBytesForAi(entry.photoUrl, fetchFn);
              imageBase64 = fetched.imageBase64;
              mimeType = fetched.mimeType;
            }
            const raw = await analyzer({
              apiKey: effectiveApiKey,
              imageBase64,
              mimeType,
              takenDate: entry.takenDate,
              knownTileId: entry.knownTileId,
              knownLocationHint: entry.knownLocationHint,
              avoidQuestions: entry.avoidQuestions
            });
            results[idx] = normalizeAiPhotoResult(entry.id, raw, entry.knownTileId);
          } catch (err) {
            const st = Number(err?.status || err?.statusCode || 0);
            const msg = String(err?.message || '');
            if (st === 401 || st === 403 || /api[_\s]?key.*invalid|permission[_\s]?denied|unauthenticated/i.test(msg)) {
              fatalErr = makeHttpError(401, 'Gemini API 金鑰無效或未啟用權限，請重新確認金鑰。', 'ai_key_invalid');
              return;
            }
            if (st === 429 || /resource[_\s]?exhausted|quota|rate[_\s]?limit/i.test(msg)) {
              fatalErr = makeHttpError(429, 'Gemini API 額度暫時用盡或請求過快，請稍後再試。', 'ai_rate_limited');
              return;
            }
            results[idx] = {
              id: entry.id,
              ok: false,
              error: err?.status ? err.message : '單張照片 AI 分析失敗，請重試。',
              code: err?.code || 'ai_item_failed'
            };
          }
        }
      );

      if (fatalErr) {
        throw fatalErr;
      }
      res.json({ ok: true, results });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/online/action', actionIpLimiter.middleware, async (req, res) => {
    try {
      const decoded = await verifyOptionalAuth(req, { checkRevoked: true });
      if (!decoded || !decoded.uid) {
        throw makeHttpError(401, '請先使用 Google 帳號登入後再操作。', 'auth_required');
      }
      if (!isVerifiedGoogleToken(decoded)) {
        throw makeHttpError(403, '必須使用已驗證信箱的 Google 帳號登入。', 'google_verified_required');
      }
      if (!actionUidLimiter.check(decoded.uid)) {
        throw makeHttpError(429, '操作過於頻繁，請稍後再試。', 'rate_limited');
      }

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw makeHttpError(400, '無效的請求格式。', 'bad_body');
      }
      const { actionId, type } = req.body;
      const rawPayload = req.body.payload;
      if (rawPayload !== undefined && (rawPayload === null || typeof rawPayload !== 'object' || Array.isArray(rawPayload))) {
        throw makeHttpError(400, '無效的參數格式 payload。', 'bad_payload');
      }
      const payload = rawPayload || {};

      if (typeof actionId !== 'string' || !ACTION_ID_RE.test(actionId)) {
        throw makeHttpError(400, '無效的 actionId', 'bad_action_id');
      }
      if (typeof type !== 'string' || !type) {
        throw makeHttpError(400, '缺少操作類型 type', 'bad_type');
      }

      const now = nowFn();
      const nowMs = now.getTime();
      const nowIso = now.toISOString();
      const todayKey = getTaipeiDateKey(now);
      const viewerUid = decoded.uid;
      // 絕不使用 Email 或含 '@' 的名稱作為公開顯示名稱
      const rawName = sanitizeText(decoded.name || '', 40);
      const viewerName = rawName.includes('@') ? '' : rawName;
      const viewerEmail = sanitizeText(decoded.email || '', 254);

      const out = await db.runTransaction(async (tx) => {
        const { match, privateDoc, secretsDoc } = await loadOrInitTx(tx, nowIso, todayKey);
        const accountMeta = deepClone(secretsDoc.accountMeta || createInitialAccountMeta());
        pruneExpiredRejections(accountMeta, nowMs);
        const processedMap = normalizeProcessedMap(secretsDoc.processedActionIds);
        const uidProcessed = Array.isArray(processedMap[viewerUid]) ? [...processedMap[viewerUid]] : [];
        let viewerRole = getViewerRole(viewerUid, accountMeta);

        if (uidProcessed.includes(actionId)) {
          return {
            match,
            privateDoc,
            accountMeta,
            viewerRole,
            viewerUid,
            idempotent: true,
            extra: {}
          };
        }

        const gs = new GameState({ persistLocal: false, lotteryRandomInt: randomIntFn });
        gs.hydrate(match, { silent: true });
        overlayPrivateActiveStates(gs, privateDoc);
        gs.state.mode = 'online';
        gs.state.account = { ...buildPublicAccountView(accountMeta), activeRole: viewerRole, localHotseat: false };
        gs.state.collection.dateMemories = deepClone(privateDoc.dateMemories || []);

        const dateMemories = deepClone(privateDoc.dateMemories || []);
        const customQuizMeta = deepClone(privateDoc.customQuizMeta || {});
        const customQuizAnswers = deepClone(secretsDoc.customQuizAnswers || {});
        const activeQuizAnswers = deepClone(secretsDoc.activeQuizAnswers || {});

        const preRoll = applyTaiwanRolloverIfNeeded(gs, todayKey);
        let extra = preRoll.dayInfo ? { dayInfo: preRoll.dayInfo } : {};

        const requireActiveTurnPlayer = () => {
          if (gs.state.stockWindow) throw makeHttpError(409, '請先完成開盤前的新聞交易。', 'stock_window_open');
          if (viewerRole === 'guest') {
            throw makeHttpError(403, '訪客模式僅供觀戰，無法進行遊戲操作。', 'guest_forbidden');
          }
          if (!accountMeta.liaoClaimed || accountMeta.bingbingStatus !== 'approved') {
            throw makeHttpError(403, '請先完成廖老師認領並核准冰冰後再開局。', 'claim_incomplete');
          }
          const expected = gs.activePlayer.roleKey;
          if (viewerRole !== expected) {
            throw makeHttpError(403, `現在輪到「${gs.activePlayer.name}」，請等候對方操作。`, 'not_your_turn');
          }
          return gs.state.currentPlayer;
        };

        const requireCoupleMember = () => {
          if (viewerRole === 'guest') {
            throw makeHttpError(403, '僅限已認領的雙人玩家操作。', 'guest_forbidden');
          }
        };

        if (type === 'claimLiao') {
          if (!configuredOwnerEmail) {
            throw makeHttpError(503, '伺服器尚未設定主帳號認領白名單（LIAO_OWNER_EMAIL）。', 'owner_email_unconfigured');
          }
          if (accountMeta.liaoClaimed) {
            throw makeHttpError(409, '廖老師主帳號已被認領。', 'already_claimed');
          }
          if (viewerEmail.toLowerCase() !== configuredOwnerEmail) {
            throw makeHttpError(403, '此 Google 帳號不符合主帳號認領資格。', 'owner_email_mismatch');
          }
          accountMeta.liaoClaimed = true;
          accountMeta.liaoUid = viewerUid;
          accountMeta.liaoDisplayName = viewerName || '廖老師';
          accountMeta.liaoEmail = viewerEmail;
          accountMeta.updatedAt = nowIso;
          viewerRole = 'liao';
          gs.addLog(`廖老師（${accountMeta.liaoDisplayName}）已認領主帳號！`, 'good');
        } else if (type === 'requestBingbing') {
          if (!accountMeta.liaoClaimed) {
            throw makeHttpError(409, '請先由廖老師認領主帳號後再申請冰冰。', 'liao_unclaimed');
          }
          if (viewerUid === accountMeta.liaoUid) {
            throw makeHttpError(409, '廖老師主帳號無法重複申請冰冰角色。', 'same_account');
          }
          if (accountMeta.bingbingStatus === 'approved') {
            throw makeHttpError(409, '冰冰角色已核准認領。', 'already_approved');
          }
          const cooldownUntil = Number(accountMeta.rejectedUids[viewerUid] || 0);
          if (cooldownUntil > nowMs) {
            throw makeHttpError(429, '申請剛被退回或解除，請稍後 10 分鐘再試。', 'claim_cooldown');
          }
          if (accountMeta.bingbingStatus === 'pending' && accountMeta.bingbingPendingUid === viewerUid) {
            // 同一申請者重複提交直接冪等返回，不洗版紀錄也不遞增 revision
            return { match, privateDoc, accountMeta, viewerRole, viewerUid, idempotent: true, extra: {} };
          }
          if (accountMeta.bingbingStatus === 'pending' && accountMeta.bingbingPendingUid !== viewerUid) {
            throw makeHttpError(409, '目前已有另一筆冰冰認領申請待核准。', 'already_pending');
          }
          accountMeta.bingbingStatus = 'pending';
          accountMeta.bingbingPendingUid = viewerUid;
          accountMeta.bingbingPendingDisplayName = viewerName || '冰冰申請者';
          accountMeta.bingbingPendingEmail = viewerEmail;
          accountMeta.updatedAt = nowIso;
          gs.addLog('收到「冰冰」角色認領申請，等待廖老師核准一次。', 'info');
        } else if (type === 'approveBingbing') {
          if (viewerRole !== 'liao') {
            throw makeHttpError(403, '只有廖老師可以核准冰冰認領申請。', 'liao_only');
          }
          if (accountMeta.bingbingStatus !== 'pending' || !accountMeta.bingbingPendingUid) {
            throw makeHttpError(409, '目前沒有待核准的冰冰申請。', 'no_pending_claim');
          }
          accountMeta.bingbingStatus = 'approved';
          accountMeta.bingbingUid = accountMeta.bingbingPendingUid;
          accountMeta.bingbingDisplayName = accountMeta.bingbingPendingDisplayName || '冰冰';
          accountMeta.bingbingEmail = accountMeta.bingbingPendingEmail || '';
          accountMeta.bingbingPendingUid = '';
          accountMeta.bingbingPendingDisplayName = '';
          accountMeta.bingbingPendingEmail = '';
          accountMeta.updatedAt = nowIso;
          gs.addLog(`廖老師已核准「冰冰」（${accountMeta.bingbingDisplayName}）認領！正式開啟雙手機連線對局。`, 'good');
        } else if (type === 'rejectBingbing') {
          if (viewerRole !== 'liao') {
            throw makeHttpError(403, '只有廖老師可以退回申請。', 'liao_only');
          }
          if (accountMeta.bingbingStatus !== 'pending') {
            throw makeHttpError(409, '目前沒有待處理的申請。', 'no_pending_claim');
          }
          if (accountMeta.bingbingPendingUid) {
            accountMeta.rejectedUids[accountMeta.bingbingPendingUid] = nowMs + CLAIM_REJECT_COOLDOWN_MS;
          }
          accountMeta.bingbingStatus = 'unclaimed';
          accountMeta.bingbingPendingUid = '';
          accountMeta.bingbingPendingDisplayName = '';
          accountMeta.bingbingPendingEmail = '';
          accountMeta.updatedAt = nowIso;
          gs.addLog('廖老師已退回冰冰認領申請，可稍後重新送出。', 'info');
        } else if (type === 'revokeBingbing') {
          if (viewerRole !== 'liao') {
            throw makeHttpError(403, '只有廖老師可以解除冰冰綁定。', 'liao_only');
          }
          if (accountMeta.bingbingStatus !== 'approved') {
            throw makeHttpError(409, '目前沒有已綁定的冰冰帳號。', 'no_approved_bingbing');
          }
          if (accountMeta.bingbingUid) {
            accountMeta.rejectedUids[accountMeta.bingbingUid] = nowMs + CLAIM_REJECT_COOLDOWN_MS;
          }
          accountMeta.bingbingStatus = 'unclaimed';
          accountMeta.bingbingUid = '';
          accountMeta.bingbingDisplayName = '';
          accountMeta.bingbingEmail = '';
          accountMeta.updatedAt = nowIso;
          // 防止被解除帳號卡住冰冰未完成的回合
          if (gs.state.pendingTurn && gs.state.pendingTurn.actorIdx === 1) {
            gs.state.pendingTurn = null;
            gs.state.phase = 'idle';
            gs.state.currentPlayer = 0;
          }
          gs.addLog('廖老師已解除冰冰角色綁定，等待重新認領與核准。', 'info');
        } else if (type === 'stockWindowDecision') {
          requireCoupleMember();
          const playerIdx = gs.state.players.findIndex(player => player.roleKey === viewerRole);
          const dayInfo = gs.resolveStockWindow(playerIdx, payload.windowId, payload);
          if (!dayInfo) throw makeHttpError(409, '交易未完成，請確認報價、持股和剩餘交易機會。', 'stock_window_rejected');
          if (dayInfo.newDayTriggered) extra.dayInfo = dayInfo;
        } else if (type === 'stockTrade') {
          requireCoupleMember();
          const playerIdx = gs.state.players.findIndex(player => player.roleKey === viewerRole);
          if (!gs.tradeStock(playerIdx, payload.symbol, payload.side, payload.price, payload.date)) {
            throw makeHttpError(409, '交易未完成，請確認報價、現金和持股，並等候目前回合結算。', 'stock_trade_rejected');
          }
        } else if (type === 'selectDice') {
          requireActiveTurnPlayer();
          const cnt = payload.count;
          if (typeof cnt !== 'number' || !Number.isInteger(cnt) || !gs.setSelectedDiceCount(cnt)) {
            throw makeHttpError(400, '無法切換該骰子數量（道具不足或回合未結束）。', 'invalid_dice_count');
          }
        } else if (type === 'roll') {
          requireActiveTurnPlayer();
          if (gs.state.pendingTurn) {
            throw makeHttpError(409, '尚有未結算事件，請先完成後再擲骰。', 'pending_turn');
          }
          const actor = gs.activePlayer;
          if (actor.rollsLeft <= 0) {
            throw makeHttpError(409, `今日 ${actor.name} 的 3 次擲骰已用完，請等台灣時間 00:00 恢復！`, 'no_rolls_left');
          }
          const movementCard = payload.movementCard ?? null;
          let serverDice = null;
          if (movementCard === null) {
            let count = Number(gs.state.selectedDiceCount) || 1;
            if (count === 2 && actor.items.dice2 > 0) actor.items.dice2 -= 1;
            else if (count === 3 && actor.items.dice3 > 0) actor.items.dice3 -= 1;
            else count = 1;
            serverDice = Array.from({ length: count }, () => randomDieFn());
          } else if (!gs.canUseMovementCard(movementCard, payload.points, gs.state.currentPlayer)) {
            throw makeHttpError(400, '道具不足或選擇的點數無效。', 'invalid_movement_card');
          }
          const pt = gs.beginTurnRoll(serverDice, { bypassLock: true, movementCard, points: payload.points });
          if (!pt) {
            throw makeHttpError(409, '無法開始擲骰，請重新同步狀態。', 'roll_failed');
          }
          extra.rolled = { dice: pt.dice, sum: pt.sum, actorIdx: pt.actorIdx, turnId: pt.turnId };
        } else if (type === 'lotteryDecision') {
          requireActiveTurnPlayer();
          if (!gs.resolveLotteryVisit(payload.decision, payload.turnId, payload.number)) {
            throw makeHttpError(409, '無法完成購票，請確認現金、購買次數及回合狀態。', 'lottery_rejected');
          }
          const dayInfo = finishQueueIfEmpty(gs);
          if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
        } else if (type === 'shopDecision' || type === 'stayDecision') {
          requireActiveTurnPlayer();
          const resolved = type === 'shopDecision'
            ? gs.resolveShopVisit(payload.decision, payload.turnId)
            : gs.resolveStayDecision(payload.decision, payload.turnId);
          if (!resolved) {
            throw makeHttpError(400, '目前無法完成這項選擇，請確認點券或回合狀態。', 'invalid_visit_decision');
          }
          const dayInfo = finishQueueIfEmpty(gs);
          if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
        } else if (type === 'stepAck') {
          requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.stepQueue.length) {
            throw makeHttpError(409, '目前沒有待確認事件。', 'no_pending_step');
          }
          if (pt.quizState) {
            throw makeHttpError(409, '請先完成景點問答後再繼續。', 'quiz_open');
          }
          const head = pt.stepQueue[0];
          if (!['passBy', 'info', 'card', 'tollPaid'].includes(head.kind)) {
            throw makeHttpError(400, '此事件需使用專用操作回應。', 'wrong_step_kind');
          }
          gs.shiftPendingStep();
          if (head.kind === 'card' && head.effect?.type === 'advance') {
            const adv = gs.applyDogAdvance(head.effect.steps);
            if (adv) extra.dogAdvance = adv;
          }
          const dayInfo = finishQueueIfEmpty(gs);
          if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
        } else if (type === 'dateChoose') {
          const actorIdx = requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.stepQueue.length || pt.stepQueue[0].kind !== 'date') {
            throw makeHttpError(409, '目前沒有同格約會事件。', 'no_date_step');
          }
          const step = pt.stepQueue[0];
          if (payload.ackOutcome) {
            if (!step.resolved) throw makeHttpError(409, '請先選擇約會互動選項。', 'date_not_chosen');
            gs.shiftPendingStep();
            const dayInfo = finishQueueIfEmpty(gs);
            if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
          } else {
            if (step.resolved) {
              throw makeHttpError(409, '本場約會互動已結算，請先關閉紀念視窗。', 'date_already_resolved');
            }
            const opts = step.event?.options || [];
            if (
              typeof payload.optionIdx !== 'number' ||
              !Number.isInteger(payload.optionIdx) ||
              payload.optionIdx < 0 ||
              payload.optionIdx >= opts.length
            ) {
              throw makeHttpError(400, '無效的約會選項索引。', 'bad_option');
            }
            const opt = opts[payload.optionIdx];
            gs.state.collection.dateMemories = deepClone(dateMemories);
            const result = gs.resolveDateOption(opt, actorIdx, step.tileId, step.event);
            if (gs.state.logs[0] && gs.state.logs[0].type === 'date') {
              const tileName = gs.state.tiles[step.tileId]?.name || '台灣環島路';
              gs.state.logs[0].text = `【同格約會・${tileName}】廖老師與冰冰完成同格約會互動（默契 +${result.bondGain}）！`;
            }
            step.resolved = true;
            step.result = result;
            dateMemories.length = 0;
            dateMemories.push(...(gs.state.collection.dateMemories || []).slice(0, 40));
            extra.dateResult = result;
          }
        } else if (type === 'buyDecision') {
          const actorIdx = requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.stepQueue.length || pt.stepQueue[0].kind !== 'buyLand') {
            throw makeHttpError(409, '目前不是購地階段。', 'no_buy_step');
          }
          if (pt.quizState) {
            throw makeHttpError(409, '請先完成景點問答後再決定購地。', 'quiz_open');
          }
          const step = pt.stepQueue[0];
          if (payload.decision === 'buy') {
            if (!gs.buyLand(step.tileId, actorIdx)) {
              throw makeHttpError(400, '現金不足或該地已被購買。', 'cannot_buy');
            }
            gs.replaceCurrentPendingStep({ kind: 'ownLand', tileId: step.tileId, justBought: true, quizDone: Boolean(step.quizDone) });
          } else if (payload.decision === 'pass') {
            gs.shiftPendingStep();
            const dayInfo = finishQueueIfEmpty(gs);
            if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
          } else {
            throw makeHttpError(400, '無效的購地決定（僅接受 buy 或 pass）。', 'bad_decision');
          }
        } else if (type === 'ownLandAction') {
          const actorIdx = requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.stepQueue.length || pt.stepQueue[0].kind !== 'ownLand') {
            throw makeHttpError(409, '目前不是自家地產操作階段。', 'no_own_land_step');
          }
          if (pt.quizState) {
            throw makeHttpError(409, '請先完成景點問答後再操作地產。', 'quiz_open');
          }
          const step = pt.stepQueue[0];
          const tile = gs.state.tiles[step.tileId];
          const action = payload.action;
          const grandCtx = gs.getGrandBuildOptions(tile.id, actorIdx);

          if (action === 'upgrade') {
            if (!gs.upgradeLand(tile.id, actorIdx)) throw makeHttpError(400, '無法升級建築。', 'cannot_upgrade');
          } else if (action === 'factory') {
            if (!gs.buildFactory(tile.id, actorIdx)) throw makeHttpError(400, '現金不足或已完成觀光入股。', 'cannot_sharehold');
          } else if (action === 'grand') {
            const picked = payload.grandType;
            let gb = null;
            if (picked === 'mall' && grandCtx.pairTileIds) {
              gb = gs.buildGrandBuilding('mall', grandCtx.pairTileIds, actorIdx);
            } else if (picked === 'museum' && grandCtx.pairTileIds) {
              gb = gs.buildGrandBuilding('museum', grandCtx.pairTileIds, actorIdx);
            } else if (picked === 'park' && grandCtx.tripleTileIds) {
              gb = gs.buildGrandBuilding('park', grandCtx.tripleTileIds, actorIdx);
            } else if (picked === 'expand_park' && grandCtx.expandTileIds) {
              gb = gs.buildGrandBuilding('park', grandCtx.expandTileIds, actorIdx, {
                expandFromGrandId: grandCtx.expandFromGrandId
              });
            }
            if (!gb) throw makeHttpError(400, '條件或現金不足，無法興建大型建築。', 'cannot_build_grand');
            extra.grandBuilt = { id: gb.id, type: gb.type, name: GRAND_BUILDINGS_CONFIG[gb.type]?.name || gb.type };
          } else if (action === 'upgradeGrand' && grandCtx.existingGrand) {
            const gb = gs.upgradeGrandBuilding(grandCtx.existingGrand.id, actorIdx);
            if (!gb) throw makeHttpError(400, '無法升級大型建築。', 'cannot_upgrade_grand');
          } else if (action === 'expandPark' && grandCtx.canExpandToPark) {
            const gb = gs.buildGrandBuilding('park', grandCtx.expandTileIds, actorIdx, {
              expandFromGrandId: grandCtx.expandFromGrandId
            });
            if (!gb) throw makeHttpError(400, '現金不足，無法擴建夢幻遊樂園。', 'cannot_expand_park');
          } else if (action === 'parkBonus' && grandCtx.existingGrand?.type === 'park' && !step.parkBonusClaimed) {
            const bonus = gs.claimParkFestivalBonus(grandCtx.existingGrand.id, actorIdx);
            step.parkBonusClaimed = true;
            extra.parkBonus = bonus;
          } else if (action !== 'skip') {
            throw makeHttpError(400, '不支援的自家地產操作。', 'bad_own_action');
          }

          if (action !== 'parkBonus') {
            gs.shiftPendingStep();
            const dayInfo = finishQueueIfEmpty(gs);
            if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
          }
        } else if (type === 'quizStart') {
          requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.stepQueue.length) throw makeHttpError(409, '目前沒有可答題的景點事件。', 'no_quiz_step');
          const head = pt.stepQueue[0];
          if (!['buyLand', 'ownLand', 'tollPaid'].includes(head.kind)) {
            throw makeHttpError(409, '目前事件不支援答題。', 'quiz_not_allowed');
          }
          if ((head.kind === 'ownLand' && head.justBought) || (head.kind === 'tollPaid' && head.pay?.usedPass)) {
            throw makeHttpError(409, '此結算階段不支援額外問答。', 'quiz_not_allowed');
          }
          if (head.quizDone) {
            throw makeHttpError(409, '本回合此景點已完成問答，無法重複答題。', 'quiz_already_done');
          }
          if (pt.quizState) throw makeHttpError(409, '問答已在進行中。', 'quiz_in_progress');
          const reqCount = payload.count;
          if (typeof reqCount !== 'number' || !Number.isInteger(reqCount) || reqCount < 1 || reqCount > 3) {
            throw makeHttpError(400, '問答題數必須為 1 到 3 的整數。', 'bad_quiz_count');
          }
          const tileId = head.tileId;
          const tileSrc = INITIAL_BOARD_TILES[tileId];
          const customsMeta = Array.isArray(customQuizMeta[tileId]) ? customQuizMeta[tileId] : [];
          const customsAns = Array.isArray(customQuizAnswers[tileId]) ? customQuizAnswers[tileId] : [];

          const combined = [];
          for (let i = 0; i < customsMeta.length; i++) {
            const m = customsMeta[i];
            const a = customsAns.find((x) => x.id === m.id);
            if (!m || !a) continue;
            combined.push({
              id: m.id,
              q: m.q,
              options: m.options,
              reward: m.reward || 650,
              isCustom: true,
              photoUrl: m.photoUrl || '',
              answer: a.answer,
              fact: a.fact || '雙人專屬旅遊回憶題！'
            });
          }
          const demoList = Array.isArray(tileSrc?.quizzes) ? tileSrc.quizzes : [];
          for (let i = 0; i < demoList.length; i++) {
            const d = demoList[i];
            combined.push({
              id: `demo_${tileId}_${i}`,
              q: d.q,
              options: d.options,
              reward: d.reward || 450,
              isCustom: false,
              photoUrl: '',
              answer: d.answer,
              fact: d.fact || ''
            });
          }
          if (combined.length === 0) {
            throw makeHttpError(400, '此景點目前沒有題目。', 'no_questions');
          }

          const picked = combined.slice(0, Math.min(reqCount, combined.length)).map((x) => shuffleQuizOptions(x, randomIntFn));
          activeQuizAnswers[pt.turnId] = picked.map((x) => ({
            id: x.id,
            answer: x.answer,
            fact: x.fact,
            options: x.options,
            reward: x.reward,
            isCustom: x.isCustom
          }));
          pt.quizState = {
            tileId,
            questions: picked.map((x) => ({
              id: x.id,
              q: x.q,
              options: x.options,
              reward: x.reward,
              isCustom: x.isCustom,
              photoUrl: x.photoUrl || ''
            })),
            index: 0,
            earnedTotal: 0,
            correctCount: 0,
            returnToBuy: head.kind === 'buyLand',
            lastFeedback: null
          };
        } else if (type === 'quizAnswer') {
          const actorIdx = requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.quizState || !Array.isArray(pt.quizState.questions)) {
            throw makeHttpError(409, '目前沒有進行中的問答。', 'no_quiz_open');
          }
          const qs = pt.quizState;
          const ansList = activeQuizAnswers[pt.turnId];
          if (!Array.isArray(ansList) || qs.index >= ansList.length) {
            throw makeHttpError(409, '問答已完成，請先關閉總結。', 'quiz_done');
          }
          const secretQ = ansList[qs.index];
          const chosenIdx = payload.choiceIdx;
          if (typeof chosenIdx !== 'number' || !Number.isInteger(chosenIdx) || chosenIdx < 0 || chosenIdx >= secretQ.options.length) {
            throw makeHttpError(400, '無效的選項索引。', 'bad_choice');
          }
          const ok = chosenIdx === secretQ.answer;
          const reward = gs.recordQuizReward(actorIdx, qs.tileId, secretQ.reward || 450, ok);
          if (ok) {
            qs.correctCount += 1;
            qs.earnedTotal += reward;
          }
          qs.lastFeedback = {
            ok,
            reward,
            fact: secretQ.fact,
            correctOption: secretQ.options[secretQ.answer],
            index: qs.index
          };
          qs.index += 1;
          extra.quizFeedback = qs.lastFeedback;
        } else if (type === 'quizFinish') {
          requireActiveTurnPlayer();
          const pt = gs.state.pendingTurn;
          if (!pt || !pt.quizState) throw makeHttpError(409, '目前沒有進行中的問答。', 'no_quiz_open');
          const wasReturnToBuy = Boolean(pt.quizState.returnToBuy);
          delete activeQuizAnswers[pt.turnId];
          pt.quizState = null;
          if (pt.stepQueue[0]) pt.stepQueue[0].quizDone = true;
          if (!wasReturnToBuy || pt.stepQueue[0]?.kind !== 'buyLand') {
            gs.shiftPendingStep();
            const dayInfo = finishQueueIfEmpty(gs);
            if (dayInfo?.newDayTriggered) extra.dayInfo = dayInfo;
          }
        } else if (type === 'addCustomQuiz') {
          requireCoupleMember();
          const { tileId: rawTileId, tile, q, options, answer, fact, photoUrl } = validateCustomQuizInput(payload);
          if (!Array.isArray(customQuizMeta[rawTileId])) customQuizMeta[rawTileId] = [];
          if (!Array.isArray(customQuizAnswers[rawTileId])) customQuizAnswers[rawTileId] = [];
          if (customQuizMeta[rawTileId].length >= TILE_CUSTOM_QUIZ_LIMIT) {
            throw makeHttpError(400, `單一景點自訂題已達上限（${TILE_CUSTOM_QUIZ_LIMIT} 題）。`, 'quiz_limit');
          }
          if (countTotalCustomQuizzes(customQuizMeta) >= GLOBAL_CUSTOM_QUIZ_LIMIT) {
            throw makeHttpError(400, `總自訂回憶題已達上限（${GLOBAL_CUSTOM_QUIZ_LIMIT} 題）。`, 'global_quiz_limit');
          }
          const qId = `cq_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
          customQuizMeta[rawTileId].push({
            id: qId,
            q,
            options,
            reward: 650,
            isCustom: true,
            photoUrl,
            createdByRole: viewerRole,
            createdAt: nowIso
          });
          customQuizAnswers[rawTileId].push({ id: qId, answer, fact });
          gs.addLog(`${viewerRole === 'liao' ? '廖老師' : '冰冰'}新增了一題「${tile.shortName}」私人回憶題！`, 'info');
        } else if (type === 'editCustomQuiz') {
          requireCoupleMember();
          const rawTileId = payload.tileId;
          const quizId = payload.quizId;
          if (typeof rawTileId !== 'number' || !Number.isInteger(rawTileId)) {
            throw makeHttpError(400, '無效的景點 ID（必須為整數）。', 'bad_tile');
          }
          if (typeof quizId !== 'string' || !quizId || quizId.length > 80) {
            throw makeHttpError(400, '無效的題目 ID。', 'bad_quiz_id');
          }
          const targetTileId = payload.targetTileId === undefined ? rawTileId : payload.targetTileId;
          const validated = validateCustomQuizInput({ ...payload, tileId: targetTileId });

          const metaList = Array.isArray(customQuizMeta[rawTileId]) ? customQuizMeta[rawTileId] : [];
          const ansList = Array.isArray(customQuizAnswers[rawTileId]) ? customQuizAnswers[rawTileId] : [];
          const mIdx = metaList.findIndex((m) => m && m.id === quizId);
          const aIdx = ansList.findIndex((a) => a && a.id === quizId);
          if (mIdx < 0 || aIdx < 0) {
            throw makeHttpError(404, '找不到要編輯的自訂題目。', 'quiz_not_found');
          }

          const oldMeta = metaList[mIdx];
          const updatedMeta = {
            id: oldMeta.id,
            q: validated.q,
            options: validated.options,
            reward: 650,
            isCustom: true,
            photoUrl: validated.photoUrl,
            createdByRole: oldMeta.createdByRole || viewerRole,
            createdAt: oldMeta.createdAt || nowIso,
            updatedAt: nowIso
          };
          const updatedAns = { id: oldMeta.id, answer: validated.answer, fact: validated.fact };

          if (targetTileId === rawTileId) {
            metaList[mIdx] = updatedMeta;
            ansList[aIdx] = updatedAns;
          } else {
            if (!Array.isArray(customQuizMeta[targetTileId])) customQuizMeta[targetTileId] = [];
            if (!Array.isArray(customQuizAnswers[targetTileId])) customQuizAnswers[targetTileId] = [];
            if (customQuizMeta[targetTileId].length >= TILE_CUSTOM_QUIZ_LIMIT) {
              throw makeHttpError(400, `目標景點自訂題已達上限（${TILE_CUSTOM_QUIZ_LIMIT} 題）。`, 'quiz_limit');
            }
            metaList.splice(mIdx, 1);
            ansList.splice(aIdx, 1);
            if (!metaList.length) delete customQuizMeta[rawTileId];
            if (!ansList.length) delete customQuizAnswers[rawTileId];
            customQuizMeta[targetTileId].push(updatedMeta);
            customQuizAnswers[targetTileId].push(updatedAns);
          }
          gs.addLog(`${viewerRole === 'liao' ? '廖老師' : '冰冰'}編輯了一題「${validated.tile.shortName}」私人回憶題。`, 'info');
        } else if (type === 'batchAddCustomQuizzes') {
          requireCoupleMember();
          const rawItems = payload.items;
          if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > BATCH_QUIZ_LIMIT) {
            throw makeHttpError(400, `單次批次匯入需為 1 到 ${BATCH_QUIZ_LIMIT} 題。`, 'bad_batch');
          }
          const validatedItems = rawItems.map((entry) => validateCustomQuizInput(entry));
          const currentGlobal = countTotalCustomQuizzes(customQuizMeta);
          if (currentGlobal + validatedItems.length > GLOBAL_CUSTOM_QUIZ_LIMIT) {
            throw makeHttpError(400, `匯入後將超過總自訂回憶題上限（${GLOBAL_CUSTOM_QUIZ_LIMIT} 題）。`, 'global_quiz_limit');
          }
          const pendingPerTile = new Map();
          for (const item of validatedItems) {
            const existingCount = Array.isArray(customQuizMeta[item.tileId]) ? customQuizMeta[item.tileId].length : 0;
            const nextCount = (pendingPerTile.get(item.tileId) || existingCount) + 1;
            if (nextCount > TILE_CUSTOM_QUIZ_LIMIT) {
              throw makeHttpError(400, `景點「${item.tile.shortName}」匯入後將超過上限（${TILE_CUSTOM_QUIZ_LIMIT} 題）。`, 'quiz_limit');
            }
            pendingPerTile.set(item.tileId, nextCount);
          }
          const stamp = Date.now().toString(36);
          for (let i = 0; i < validatedItems.length; i++) {
            const item = validatedItems[i];
            if (!Array.isArray(customQuizMeta[item.tileId])) customQuizMeta[item.tileId] = [];
            if (!Array.isArray(customQuizAnswers[item.tileId])) customQuizAnswers[item.tileId] = [];
            const qId = `cq_${stamp}_${i}_${crypto.randomBytes(2).toString('hex')}`;
            customQuizMeta[item.tileId].push({
              id: qId,
              q: item.q,
              options: item.options,
              reward: 650,
              isCustom: true,
              photoUrl: item.photoUrl,
              createdByRole: viewerRole,
              createdAt: nowIso
            });
            customQuizAnswers[item.tileId].push({ id: qId, answer: item.answer, fact: item.fact });
          }
          extra.importedCount = validatedItems.length;
          gs.addLog(`${viewerRole === 'liao' ? '廖老師' : '冰冰'}批次匯入了 ${validatedItems.length} 題私人旅遊照片回憶題！`, 'info');
        } else if (type === 'deleteCustomQuiz') {
          requireCoupleMember();
          const rawTileId = payload.tileId;
          const quizId = payload.quizId;
          if (typeof rawTileId !== 'number' || !Number.isInteger(rawTileId)) {
            throw makeHttpError(400, '無效的景點 ID（必須為整數）。', 'bad_tile');
          }
          if (typeof quizId !== 'string' || !quizId || quizId.length > 80) {
            throw makeHttpError(400, '無效的題目 ID。', 'bad_quiz_id');
          }
          const metaList = Array.isArray(customQuizMeta[rawTileId]) ? customQuizMeta[rawTileId] : [];
          const nextMetaList = metaList.filter((m) => m.id !== quizId);
          if (nextMetaList.length === metaList.length) {
            throw makeHttpError(404, '找不到要刪除的自訂題目。', 'quiz_not_found');
          }
          customQuizMeta[rawTileId] = nextMetaList;
          const ansList = Array.isArray(customQuizAnswers[rawTileId]) ? customQuizAnswers[rawTileId] : [];
          customQuizAnswers[rawTileId] = ansList.filter((a) => a.id !== quizId);
          if (!customQuizMeta[rawTileId].length) delete customQuizMeta[rawTileId];
          if (!customQuizAnswers[rawTileId].length) delete customQuizAnswers[rawTileId];
          const tileName = INITIAL_BOARD_TILES[rawTileId]?.shortName || '景點';
          gs.addLog(`${viewerRole === 'liao' ? '廖老師' : '冰冰'}移除了一題「${tileName}」私人回憶題。`, 'info');
        } else if (type === 'seasonReset') {
          if (viewerRole !== 'liao') {
            throw makeHttpError(403, '只有廖老師可以執行線上賽季結算與重置。', 'liao_only');
          }
          if (gs.state.pendingTurn) {
            throw makeHttpError(409, '尚有未結算事件，請先完成後再執行賽季重置。', 'pending_turn');
          }
          const prevKey = gs.state.taipeiDateKey || todayKey;
          gs.state.collection.dateMemories = deepClone(dateMemories);
          const rec = gs.monthlySeasonReset({ bypassAuth: true, advanceToNextMonth: false });
          const { seasonId, seasonName } = getTaipeiYearMonthLabel(prevKey);
          gs.state.mode = 'online';
          gs.state.taipeiDateKey = prevKey;
          gs.state.seasonStartDate = `${prevKey.slice(0, 7)}-01`;
          gs.state.seasonId = seasonId;
          gs.state.seasonName = seasonName;
          gs.state.pendingDayRollover = false;
          gs.state.pendingTaiwanDateKey = null;
          extra.seasonSummary = rec ? { ...rec, nextSeasonName: seasonName } : null;
        } else if (type === 'claimCatchUp') {
          const actorIdx = requireActiveTurnPlayer();
          if (gs.state.pendingTurn) {
            throw makeHttpError(409, '請先完成當前事件後再領取應援。', 'pending_turn');
          }
          if (!['cash', 'tollFree', 'dice2'].includes(payload.choice)) {
            throw makeHttpError(400, '無效的應援選擇。', 'bad_catchup_choice');
          }
          const st = gs.getCatchUpStatus(actorIdx);
          if (st.usedToday) {
            throw makeHttpError(409, '今日已領取過土地公追趕應援。', 'catchup_used');
          }
          if (!st.eligible) {
            throw makeHttpError(409, '目前資產差距尚未達追趕應援門檻。', 'catchup_not_eligible');
          }
          extra.catchUp = gs.claimCatchUp(actorIdx, payload.choice);
        } else {
          throw makeHttpError(400, `未知操作類型：${type}`, 'unknown_action');
        }

        // 清理任何非當前進行中問答的孤立解答紀錄，防止 onlineSecrets 累積膨脹
        const activeTurnId = gs.state.pendingTurn?.quizState ? gs.state.pendingTurn.turnId : null;
        for (const key of Object.keys(activeQuizAnswers)) {
          if (key !== activeTurnId) delete activeQuizAnswers[key];
        }

        const { activeQuizState, activeDateState } = extractActivePrivateStates(gs);
        processedMap[viewerUid] = [actionId, ...uidProcessed].slice(0, PER_UID_ACTION_RING);
        // 避免長期累積大量無關帳號 key
        const procKeys = Object.keys(processedMap);
        if (procKeys.length > 20) {
          for (const k of procKeys) {
            if (k !== accountMeta.liaoUid && k !== accountMeta.bingbingUid && k !== viewerUid) {
              delete processedMap[k];
            }
          }
        }

        const nextRev = (match.revision || 0) + 1;
        if (extra.dayInfo?.newDayTriggered) {
          gs.state.lastRolloverSummary = {
            rev: nextRev,
            day: extra.dayInfo.day,
            dateString: extra.dayInfo.dateString,
            dividends: extra.dayInfo.dividends,
            grandRevenue: extra.dayInfo.grandRevenue,
            museumItems: extra.dayInfo.museumItems,
            prevPriceIndex: extra.dayInfo.prevPriceIndex,
            newPriceIndex: extra.dayInfo.newPriceIndex,
            lotteryDraw: extra.dayInfo.lotteryDraw || null,
            seasonSummary: extra.dayInfo.seasonSummary || null
          };
        }
        if (type === 'dateChoose' && extra.dateResult && dateMemories[0] && typeof dateMemories[0].rev !== 'number') {
          dateMemories[0].rev = nextRev;
        }
        const systemTypes = new Set([
          'claimLiao',
          'requestBingbing',
          'approveBingbing',
          'rejectBingbing',
          'revokeBingbing',
          'seasonReset'
        ]);
        stampNewLogs(gs, nextRev, formatTaipeiShortTime(now), systemTypes.has(type) ? 'system' : viewerRole);

        const nextMatch = buildPublicMatchDoc(gs, accountMeta, {
          revision: nextRev,
          taipeiDateKey: gs.state.taipeiDateKey || todayKey,
          dateMemoriesCount: dateMemories.length,
          updatedAt: nowIso
        });
        const nextPrivate = buildPrivateDoc(
          accountMeta,
          { dateMemories, customQuizMeta, activeQuizState, activeDateState },
          nowIso
        );
        const nextSecrets = {
          matchId: MATCH_ID,
          customQuizAnswers,
          activeQuizAnswers,
          processedActionIds: processedMap,
          accountMeta,
          updatedAt: nowIso
        };

        // 僅在新增或修改內容時攔截容量上限，確保遊戲操作與刪除清理永遠不被卡死
        if (['addCustomQuiz', 'editCustomQuiz', 'batchAddCustomQuizzes'].includes(type)) {
          if (
            Buffer.byteLength(JSON.stringify(nextPrivate), 'utf8') > MAX_DOC_BYTES ||
            Buffer.byteLength(JSON.stringify(nextSecrets), 'utf8') > MAX_DOC_BYTES
          ) {
            throw makeHttpError(400, '私人回憶與自訂題庫容量已接近上限，請先刪除舊題後再試。', 'storage_limit');
          }
        }

        tx.set(matchRef, nextMatch);
        tx.set(privateRef, nextPrivate);
        tx.set(secretsRef, nextSecrets);

        return { match: nextMatch, privateDoc: nextPrivate, accountMeta, viewerRole, viewerUid, idempotent: false, extra };
      });

      res.json(
        formatResponse(out.match, out.privateDoc, out.accountMeta, out.viewerRole, out.viewerUid, {
          idempotent: Boolean(out.idempotent),
          ...(out.extra || {})
        })
      );
    } catch (err) {
      handleError(res, err);
    }
  });

  // 僅開放前端靜態檔案，絕不暴露 server.js / package.json / firestore.rules / .firebaserc
  const rawIndexHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const onlineIndexHtml = rawIndexHtml.replace(
    '</head>',
    '  <script>window.__RICH4_ONLINE_BACKEND__ = true;</script>\n</head>'
  );
  app.use('/css', express.static(path.join(__dirname, 'css')));
  app.use('/js', express.static(path.join(__dirname, 'js')));
  app.use('/assets', express.static(path.join(__dirname, 'assets')));
  app.get('/manifest.webmanifest', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('application/manifest+json').sendFile(path.join(__dirname, 'manifest.webmanifest'));
  });
  app.get('/sw.js', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.set('Service-Worker-Allowed', '/');
    res.type('application/javascript; charset=utf-8').sendFile(path.join(__dirname, 'sw.js'));
  });
  app.get(['/', '/index.html'], (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(onlineIndexHtml);
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');

  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  const fbCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const adminApp = getApps()[0] || initializeApp({ projectId: fbCfg.projectId });
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp, fbCfg.firestoreDatabaseId);
  db.settings({ ignoreUndefinedProperties: true });

  const app = createApp({ db, adminAuth });
  const port = Number(process.env.PORT || 8080);
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`Taiwan Rich4 listening on http://localhost:${port}`);
  });
}

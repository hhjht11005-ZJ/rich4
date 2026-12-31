/**
 * 台灣地圖大富翁 — 雙模式連線同步管理器（線上正式局 / 本機試玩完全隔離）
 *
 * - 靜態檔案（file://）或無後端站台自動維持本機試玩，不發失敗請求。
 * - 線上模式使用獨立的 `onlineGame = new GameState({ persistLocal: false })`，絕不讀寫 localStorage。
 * - 以 `_authEpoch` 防止登出或切換帳號時的非同步競態將舊私人資料回填畫面。
 * - 已登入玩家透過即時快照監聽公開棋盤與（僅雙人）私人狀態；未登入訪客採 15 秒可見度感知輪詢。
 */
import { GameState } from '../engine/gameState.js';

const MODE_PREF_KEY = 'taiwan_rich4_mode_pref_v1';
const REDUCED_MOTION_KEY = 'taiwan_rich4_reduced_motion_v1';
const ONLINE_SEEN_KEY = 'taiwan_rich4_online_seen_v1';
const GITHUB_PAGES_ORIGIN = 'https://hhjht11005-zj.github.io';
const PUBLIC_ALBUM_PARSE_ENDPOINT = 'https://taiwan-rich4-game.cloud.run/api/online/photos/parse-album';
const PUBLIC_AI_ANALYZE_ENDPOINT = 'https://taiwan-rich4-game.cloud.run/api/online/photos/ai-analyze';

function readSeenMap() {
  try {
    const raw = localStorage.getItem(ONLINE_SEEN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeSeenMap(map) {
  try {
    localStorage.setItem(ONLINE_SEEN_KEY, JSON.stringify(map));
  } catch (_) {
    // ignore
  }
}

function makeActionId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function readReducedMotionPref() {
  try {
    return localStorage.getItem(REDUCED_MOTION_KEY) === '1';
  } catch (_) {
    return false;
  }
}

export class OnlineSessionManager {
  constructor(localGame) {
    this.localGame = localGame;
    this.onlineGame = new GameState({ persistLocal: false });
    this.onlineGame.state.mode = 'online';
    this.onlineGame.state.account = {
      activeRole: 'guest',
      liaoClaimed: false,
      bingbingStatus: 'unclaimed',
      localHotseat: false
    };
    this.onlineGame.state.settings.reducedMotion = readReducedMotionPref();

    this.backendAvailable = false;
    this.aiServerKeyConfigured = false;
    this.mode = 'local'; // 'online' | 'local'
    this.fb = null;
    this.fbUser = null;
    this.viewerRole = 'guest';
    this.pendingApplicant = false;
    this.pendingClaimName = '';
    this.pendingClaimEmail = '';
    this.lastPrivateData = null;
    this.lastAuthHint = null;
    this.syncStatus = 'offline'; // 'offline' | 'connecting' | 'live' | 'polling' | 'error'
    this.lastRevision = 0;
    this.lastCatchUpReport = null;
    this._wasHidden = false;

    this._authEpoch = 0;
    this._lastAuthUid = '';
    this._unsubAuth = null;
    this._unsubDocs = null;
    this._pollTimer = null;
    this._syncListeners = new Set();
    this._authListeners = new Set();
    this._modeListeners = new Set();
    this._boundVis = () => this._handleVisibility();
    this._subCoupleFlag = null;
    this._subUserUid = '';
    this._refreshInFlight = false;
    this._refreshInFlightEpoch = -1;
    this._lastAccountSig = '';
  }

  onSync(fn) {
    this._syncListeners.add(fn);
    return () => this._syncListeners.delete(fn);
  }

  onAuthChange(fn) {
    this._authListeners.add(fn);
    return () => this._authListeners.delete(fn);
  }

  onModeChange(fn) {
    this._modeListeners.add(fn);
    return () => this._modeListeners.delete(fn);
  }

  _emitSync(info = {}) {
    for (const fn of this._syncListeners) fn(info);
  }

  _emitAuth() {
    for (const fn of this._authListeners) fn({ user: this.fbUser, viewerRole: this.viewerRole });
  }

  _emitMode() {
    for (const fn of this._modeListeners) fn(this.mode);
  }

  isOnlineMode() {
    return this.mode === 'online' && this.backendAvailable;
  }

  getActiveGame() {
    return this.isOnlineMode() ? this.onlineGame : this.localGame;
  }

  getUserSummary() {
    if (!this.fbUser) return null;
    return {
      uid: this.fbUser.uid,
      displayName: this.fbUser.displayName || 'Google 玩家'
    };
  }

  isEmbedded() {
    try {
      return this.fb?.isEmbeddedIframe ? this.fb.isEmbeddedIframe() : window.self !== window.top;
    } catch (_) {
      return true;
    }
  }

  getStandaloneSignInUrl() {
    if (this.fb?.getStandaloneSignInUrl) return this.fb.getStandaloneSignInUrl();
    const u = new URL(window.location.href);
    if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
    return u.toString();
  }

  setLocalReducedMotion(flag) {
    try {
      localStorage.setItem(REDUCED_MOTION_KEY, flag ? '1' : '0');
    } catch (_) {
      // ignore
    }
    this.onlineGame.state.settings.reducedMotion = Boolean(flag);
    this.onlineGame.emit();
  }

  _resetAuthCache(nextUid = '') {
    this._authEpoch += 1;
    this.lastPrivateData = null;
    this.viewerRole = 'guest';
    this.pendingApplicant = false;
    this.pendingClaimName = '';
    this.pendingClaimEmail = '';
    this.lastRevision = 0;
    this.lastCatchUpReport = null;
    this._lastAuthUid = nextUid;
    this._clearDocSubscription();

    // 立即清除記憶體中所有私人狀態，避免登出或切換帳號離線期間殘留
    const st = this.onlineGame.state;
    st.collection.dateMemories = [];
    st.customQuizzes = {};
    st.account.activeRole = 'guest';
    st.account.bingbingPendingDisplayName = '';
    if (st.pendingTurn) {
      if (st.pendingTurn.quizState && Array.isArray(st.pendingTurn.quizState.questions)) {
        st.pendingTurn.quizState = {
          inQuiz: true,
          tileId: st.pendingTurn.quizState.tileId,
          index: Number(st.pendingTurn.quizState.index || 0),
          total: st.pendingTurn.quizState.questions.length,
          returnToBuy: Boolean(st.pendingTurn.quizState.returnToBuy),
          earnedTotal: Number(st.pendingTurn.quizState.earnedTotal || 0),
          correctCount: Number(st.pendingTurn.quizState.correctCount || 0)
        };
      }
      if (Array.isArray(st.pendingTurn.stepQueue)) {
        st.pendingTurn.stepQueue = st.pendingTurn.stepQueue.map((step) =>
          step && step.kind === 'date'
            ? { kind: 'date', tileId: step.tileId, resolved: Boolean(step.resolved) }
            : step
        );
      }
    }
    this.onlineGame.emit();
  }

  async init() {
    if (location.protocol === 'file:' || !window.__RICH4_ONLINE_BACKEND__) {
      this.backendAvailable = false;
      this.mode = 'local';
      this.syncStatus = 'offline';
      return { backendAvailable: false, mode: 'local' };
    }

    try {
      const resp = await fetch('/api/health', { cache: 'no-store' });
      if (!resp.ok) throw new Error('health not ok');
      const data = await resp.json();
      if (!data || !data.ok) throw new Error('invalid health');
      this.backendAvailable = true;
      this.aiServerKeyConfigured = Boolean(data.aiConfigured);
    } catch (_) {
      this.backendAvailable = false;
      this.mode = 'local';
      this.syncStatus = 'offline';
      return { backendAvailable: false, mode: 'local' };
    }

    try {
      this.fb = await import('./firebaseClient.bundle.js');
    } catch (err) {
      console.warn('Online SDK bundle unavailable:', err);
      this.backendAvailable = false;
      this.mode = 'local';
      this.syncStatus = 'offline';
      return { backendAvailable: false, mode: 'local' };
    }

    let savedMode = 'online';
    try {
      const pref = localStorage.getItem(MODE_PREF_KEY);
      if (pref === 'local' || pref === 'online') savedMode = pref;
    } catch (_) {
      savedMode = 'online';
    }
    this.mode = savedMode;
    this.syncStatus = 'connecting';

    document.addEventListener('visibilitychange', this._boundVis);

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const guard = setTimeout(done, 3500);
      this._unsubAuth = this.fb.watchAuth(async (user) => {
        const nextUid = user?.uid || '';
        if (nextUid !== this._lastAuthUid) {
          this._resetAuthCache(nextUid);
        }
        this.fbUser = user;
        this.lastAuthHint = null;
        await this.refreshState();
        this._reconcileSyncTransport();
        this._emitAuth();
        clearTimeout(guard);
        done();
      });
    });

    this._reconcileSyncTransport();
    return { backendAvailable: true, mode: this.mode };
  }

  switchMode(nextMode) {
    if (nextMode === 'online' && !this.backendAvailable) return false;
    const normalized = nextMode === 'online' ? 'online' : 'local';
    if (this.mode === normalized) return true;
    this.mode = normalized;
    try {
      localStorage.setItem(MODE_PREF_KEY, normalized);
    } catch (_) {
      // ignore
    }
    this._reconcileSyncTransport();
    this._emitMode();
    if (normalized === 'online') {
      this.refreshState();
    }
    return true;
  }

  async signIn() {
    if (!this.fb) return { ok: false, message: '目前為離線模式，無法登入 Google 帳號。' };
    const res = await this.fb.signInWithGooglePopup();
    if (res.redirected) return res;
    if (!res.ok) {
      this.lastAuthHint = res;
      this._emitAuth();
      return res;
    }
    this.lastAuthHint = null;
    const nextUid = res.user?.uid || '';
    if (nextUid !== this._lastAuthUid) {
      this._resetAuthCache(nextUid);
    }
    this.fbUser = res.user;
    await this.refreshState();
    this._reconcileSyncTransport();
    this._emitAuth();
    return { ok: true, user: res.user };
  }

  async signOut() {
    if (!this.fb) return;
    this._resetAuthCache('');
    await this.fb.signOutGoogle();
    this.fbUser = null;
    await this.refreshState();
    this._reconcileSyncTransport();
    this._emitAuth();
  }

  _clearDocSubscription() {
    if (this._unsubDocs) {
      this._unsubDocs();
      this._unsubDocs = null;
    }
    this._subCoupleFlag = null;
    this._subUserUid = '';
  }

  _stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  _handleVisibility() {
    this._reconcileSyncTransport();
    if (document.hidden) {
      this._wasHidden = true;
      return;
    }
    const returned = this._wasHidden;
    this._wasHidden = false;
    if (this.mode === 'online' && this.backendAvailable) {
      this.refreshState().then(() => {
        if (returned) this._emitSync({ source: 'visibility', changed: true });
      });
    }
  }

  _reconcileSyncTransport() {
    if (!this.backendAvailable || this.mode !== 'online') {
      this._clearDocSubscription();
      this._stopPolling();
      this.syncStatus = 'offline';
      return;
    }

    if (this.fbUser && this.fb) {
      this._stopPolling();
      const isCouple = this.viewerRole === 'liao' || this.viewerRole === 'bingbing';
      if (!this._unsubDocs || this._subCoupleFlag !== isCouple || this._subUserUid !== this.fbUser.uid) {
        this._clearDocSubscription();
        this._subCoupleFlag = isCouple;
        this._subUserUid = this.fbUser.uid;
        this._unsubDocs = this.fb.subscribeOnlineDocs({
          isCouple,
          onMatch: (matchDoc) => {
            this._applySnapshot(matchDoc, null, { source: 'live' });
            this.syncStatus = 'live';
          },
          onPrivate: (privDoc) => {
            this._applyPrivateDoc(privDoc, { source: 'live' });
          },
          onError: (errInfo, path) => {
            const isPrivDenied =
              Boolean(path && path.startsWith('onlinePrivate/')) &&
              /permission-denied|insufficient permissions/i.test(errInfo?.error || '');
            if (isPrivDenied) {
              this._resetAuthCache(this.fbUser?.uid || '');
              this.refreshState();
              return;
            }
            this._clearDocSubscription();
            this.syncStatus = 'polling';
            this._startGuestPolling();
          }
        });
        this.syncStatus = 'live';
      }
    } else {
      this._clearDocSubscription();
      if (!document.hidden) {
        this._startGuestPolling();
        this.syncStatus = 'polling';
      } else {
        this._stopPolling();
      }
    }
  }

  _startGuestPolling() {
    if (this._pollTimer || document.hidden || !this.backendAvailable || this.mode !== 'online') return;
    this._pollTimer = setInterval(() => {
      if (!document.hidden && this.mode === 'online') {
        this.refreshState();
      }
    }, 15000);
  }

  _mergePrivateIntoState(stateObj, privDoc) {
    if (!stateObj || !privDoc || this.viewerRole === 'guest') return;
    stateObj.collection.dateMemories = Array.isArray(privDoc.dateMemories)
      ? JSON.parse(JSON.stringify(privDoc.dateMemories))
      : [];
    stateObj.customQuizzes = privDoc.customQuizMeta && typeof privDoc.customQuizMeta === 'object'
      ? JSON.parse(JSON.stringify(privDoc.customQuizMeta))
      : {};
    if (this.viewerRole === 'liao') {
      this.pendingClaimName = privDoc.bingbingPendingDisplayName || '';
      stateObj.account.bingbingPendingDisplayName = this.pendingClaimName;
    } else {
      this.pendingClaimName = '';
      this.pendingClaimEmail = '';
      stateObj.account.bingbingPendingDisplayName = '';
    }
    const pt = stateObj.pendingTurn;
    if (pt) {
      if (privDoc.activeQuizState && privDoc.activeQuizState.turnId === pt.turnId) {
        pt.quizState = JSON.parse(JSON.stringify(privDoc.activeQuizState));
      }
      if (privDoc.activeDateState && privDoc.activeDateState.turnId === pt.turnId) {
        const ds = Array.isArray(pt.stepQueue) ? pt.stepQueue.find((s) => s.kind === 'date') : null;
        if (ds) {
          ds.event = JSON.parse(JSON.stringify(privDoc.activeDateState.event));
          ds.resolved = Boolean(privDoc.activeDateState.resolved);
          ds.result = privDoc.activeDateState.result
            ? JSON.parse(JSON.stringify(privDoc.activeDateState.result))
            : null;
        }
      }
    }
  }

  _applyPrivateDoc(privDoc, { source = 'api' } = {}) {
    if (!privDoc || this.viewerRole === 'guest') return;
    this.lastPrivateData = privDoc;
    this._mergePrivateIntoState(this.onlineGame.state, privDoc);
    this.onlineGame.emit();
    this._emitSync({ source, type: 'private' });
  }

  _applySnapshot(
    matchDoc,
    privateData = null,
    {
      source = 'api',
      viewerRole = null,
      pendingApplicant = null,
      pendingClaimName = null,
      pendingClaimEmail = null,
      silent = false
    } = {}
  ) {
    if (!matchDoc) return;
    const prevRev = this.lastRevision;
    const nextRev = matchDoc.revision || 0;
    if (source === 'live' && nextRev > 0 && nextRev < prevRev) return;
    this.lastRevision = Math.max(prevRev, nextRev);

    const prevRole = this.viewerRole;
    if (viewerRole !== null) {
      this.viewerRole = viewerRole;
    }
    if (pendingApplicant !== null) {
      this.pendingApplicant = Boolean(pendingApplicant);
    }
    if (pendingClaimName !== null) {
      this.pendingClaimName = pendingClaimName || '';
    }
    if (pendingClaimEmail !== null) {
      this.pendingClaimEmail = this.viewerRole === 'liao' ? (pendingClaimEmail || '') : '';
    }

    const accSig = `${Boolean(matchDoc.account?.liaoClaimed)}:${matchDoc.account?.bingbingStatus || 'unclaimed'}`;
    const accountChangedWhileGuest =
      source === 'live' && this.fbUser && this.viewerRole === 'guest' && this._lastAccountSig && accSig !== this._lastAccountSig;
    const revokedWhileBingbing =
      source === 'live' && this.fbUser && this.viewerRole === 'bingbing' && matchDoc.account?.bingbingStatus !== 'approved';
    this._lastAccountSig = accSig;

    if (revokedWhileBingbing) {
      this.viewerRole = 'guest';
      this.lastPrivateData = null;
    }

    const mergedPriv = this.viewerRole === 'guest' ? null : (privateData || this.lastPrivateData);
    if (this.viewerRole !== 'guest' && privateData) {
      this.lastPrivateData = privateData;
    } else if (this.viewerRole === 'guest') {
      this.lastPrivateData = null;
    }

    const hydratePayload = {
      ...matchDoc,
      mode: 'online',
      settings: { reducedMotion: readReducedMotionPref() },
      account: {
        ...(matchDoc.account || {}),
        bingbingPendingDisplayName: this.viewerRole === 'liao' ? (this.pendingClaimName || '') : '',
        activeRole: this.viewerRole,
        localHotseat: false
      },
      collection: {
        ...(matchDoc.collection || {}),
        dateMemories: []
      },
      customQuizzes: {}
    };

    if (mergedPriv) {
      this._mergePrivateIntoState(hydratePayload, mergedPriv);
    }

    this.onlineGame.hydrate(hydratePayload, { silent });
    if (revokedWhileBingbing) {
      this._resetAuthCache(this.fbUser?.uid || '');
      this._emitAuth();
      this.refreshState();
      return;
    }
    if (prevRole !== this.viewerRole) {
      this._reconcileSyncTransport();
      this._emitAuth();
    }
    if (accountChangedWhileGuest) {
      this.refreshState();
    }
    if (!silent) {
      this._emitSync({ source, revision: nextRev, changed: nextRev !== prevRev });
    }
  }

  async refreshState() {
    if (!this.backendAvailable) return null;
    const myEpoch = this._authEpoch;
    if (this._refreshInFlight && this._refreshInFlightEpoch === myEpoch) return null;
    this._refreshInFlight = true;
    this._refreshInFlightEpoch = myEpoch;
    try {
      const headers = {};
      if (this.fbUser && this.fb) {
        const token = await this.fb.getCurrentIdToken();
        if (myEpoch !== this._authEpoch) return null;
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch('/api/online/state', { headers, cache: 'no-store' });
      const data = await resp.json();
      if (myEpoch !== this._authEpoch) return null;
      if (!resp.ok || !data.ok) {
        if (resp.status === 401 && this.fbUser) {
          this.syncStatus = 'error';
        }
        return null;
      }
      this._applySnapshot(data.match, data.privateData, {
        source: 'api',
        viewerRole: data.viewerRole,
        pendingApplicant: Boolean(data.pendingApplicant),
        pendingClaimName: data.pendingClaimName || '',
        pendingClaimEmail: data.pendingClaimEmail || ''
      });
      if (this.fbUser) this.syncStatus = this._unsubDocs ? 'live' : 'connecting';
      else this.syncStatus = 'polling';
      return data;
    } catch (_) {
      if (myEpoch === this._authEpoch) this.syncStatus = 'error';
      return null;
    } finally {
      if (this._refreshInFlightEpoch === myEpoch) {
        this._refreshInFlight = false;
        this._refreshInFlightEpoch = -1;
      }
    }
  }

  async dispatchAction(type, payload = {}) {
    if (!this.backendAvailable || !this.fb) {
      return { ok: false, error: '目前為本機離線模式。' };
    }
    if (!this.fbUser) {
      return { ok: false, code: 'auth_required', error: '請先使用 Google 帳號登入後再操作。' };
    }
    const myEpoch = this._authEpoch;
    const token = await this.fb.getCurrentIdToken();
    if (myEpoch !== this._authEpoch) {
      return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
    }
    if (!token) {
      return { ok: false, code: 'auth_required', error: '登入憑證遺失，請重新登入 Google 帳號。' };
    }

    const actionId = makeActionId();
    try {
      const resp = await fetch('/api/online/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ actionId, type, payload })
      });
      const data = await resp.json();
      if (myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (!resp.ok || !data.ok) {
        return { ok: false, status: resp.status, code: data.code || 'action_failed', error: data.error || '操作失敗，請稍後再試。' };
      }
      this._applySnapshot(data.match, data.privateData, {
        source: 'action',
        viewerRole: data.viewerRole,
        pendingApplicant: Boolean(data.pendingApplicant),
        pendingClaimName: data.pendingClaimName || '',
        pendingClaimEmail: data.pendingClaimEmail || ''
      });
      this.markCatchUpSeen();
      return data;
    } catch (_) {
      return { ok: false, code: 'network_error', error: '連線暫時不穩，請重新同步後再試。' };
    }
  }

  markCatchUpSeen() {
    if (!this.isOnlineMode()) return;
    if (this.viewerRole !== 'liao' && this.viewerRole !== 'bingbing') return;
    const st = this.onlineGame.state;
    const rev = Number(st.revision || this.lastRevision || 0);
    if (!rev) return;
    const map = readSeenMap();
    map[this.viewerRole] = {
      rev,
      day: Number(st.day || 1),
      money: [Number(st.players?.[0]?.money || 0), Number(st.players?.[1]?.money || 0)],
      netWorth: [this.onlineGame.getNetWorth(0), this.onlineGame.getNetWorth(1)],
      updatedAt: Date.now()
    };
    writeSeenMap(map);
  }

  getCatchUpReport() {
    if (!this.isOnlineMode()) return null;
    if (this.viewerRole !== 'liao' && this.viewerRole !== 'bingbing') return null;
    const st = this.onlineGame.state;
    const curRev = Number(st.revision || this.lastRevision || 0);
    if (!curRev) return null;

    const map = readSeenMap();
    const seen = map[this.viewerRole];
    if (!seen || typeof seen.rev !== 'number') {
      // 首次進入正式局：靜默建立基準點，不彈空白戰報
      this.markCatchUpSeen();
      return null;
    }
    if (curRev <= seen.rev) return null;

    const missedLogs = (Array.isArray(st.logs) ? st.logs : [])
      .filter((entry) => entry && typeof entry.rev === 'number' && entry.rev > seen.rev && entry.actorRole !== this.viewerRole)
      .slice(0, 12)
      .reverse();

    const rollover =
      st.lastRolloverSummary && Number(st.lastRolloverSummary.rev || 0) > seen.rev
        ? st.lastRolloverSummary
        : null;

    const newDateMemories = (Array.isArray(st.collection?.dateMemories) ? st.collection.dateMemories : [])
      .filter((dm) => dm && typeof dm.rev === 'number' && dm.rev > seen.rev)
      .slice(0, 3);

    if (missedLogs.length === 0 && !rollover && newDateMemories.length === 0) {
      this.markCatchUpSeen();
      return null;
    }

    const curMoney = [Number(st.players?.[0]?.money || 0), Number(st.players?.[1]?.money || 0)];
    const curNW = [this.onlineGame.getNetWorth(0), this.onlineGame.getNetWorth(1)];
    const prevMoney = Array.isArray(seen.money) ? seen.money : curMoney;
    const prevNW = Array.isArray(seen.netWorth) ? seen.netWorth : curNW;

    const report = {
      fromRev: seen.rev,
      toRev: curRev,
      day: Number(st.day || 1),
      dateString: this.onlineGame.currentDateString,
      missedLogs,
      rollover,
      newDateMemories,
      currentMoney: curMoney,
      currentNetWorth: curNW,
      deltas: {
        money: [curMoney[0] - Number(prevMoney[0] || 0), curMoney[1] - Number(prevMoney[1] || 0)],
        netWorth: [curNW[0] - Number(prevNW[0] || 0), curNW[1] - Number(prevNW[1] || 0)]
      },
      isMyTurn: this.onlineGame.canActiveRoleAct(),
      rollsLeft: Number(this.onlineGame.activePlayer?.rollsLeft || 0)
    };
    this.lastCatchUpReport = report;
    return report;
  }

  async fetchCustomQuizDetail(tileId, quizId) {
    if (!this.backendAvailable || !this.fb) {
      return { ok: false, error: '目前為本機離線模式。' };
    }
    if (!this.fbUser) {
      return { ok: false, code: 'auth_required', error: '請先使用 Google 帳號登入後再編輯回憶題。' };
    }
    const myEpoch = this._authEpoch;
    const token = await this.fb.getCurrentIdToken();
    if (myEpoch !== this._authEpoch) {
      return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
    }
    if (!token) {
      return { ok: false, code: 'auth_required', error: '登入憑證遺失，請重新登入 Google 帳號。' };
    }
    try {
      const resp = await fetch(
        `/api/online/custom-quiz/${encodeURIComponent(tileId)}/${encodeURIComponent(quizId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store'
        }
      );
      const data = await resp.json();
      if (myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (!resp.ok || !data.ok) {
        return { ok: false, status: resp.status, code: data.code || 'fetch_failed', error: data.error || '讀取題目失敗。' };
      }
      return data;
    } catch (_) {
      return { ok: false, code: 'network_error', error: '連線暫時不穩，請稍後再試。' };
    }
  }

  canParseGooglePhotosAlbum() {
    if (this.backendAvailable) return true;
    try {
      return typeof location !== 'undefined' && location.origin === GITHUB_PAGES_ORIGIN;
    } catch (_) {
      return false;
    }
  }

  async parseGooglePhotosAlbum(albumUrl) {
    if (!this.canParseGooglePhotosAlbum()) {
      return { ok: false, error: '離線單檔無法連線讀取分享連結，請用線上版網址或改用下方方法 B 手動貼上照片清單。' };
    }
    const endpoint = this.backendAvailable ? '/api/online/photos/parse-album' : PUBLIC_ALBUM_PARSE_ENDPOINT;
    const headers = { 'Content-Type': 'application/json' };
    const myEpoch = this._authEpoch;
    const useAuth = Boolean(this.backendAvailable && this.isOnlineMode() && this.fb && this.fbUser);
    if (useAuth) {
      const token = await this.fb.getCurrentIdToken();
      if (myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ albumUrl })
      });
      const data = await resp.json();
      if (useAuth && myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (!resp.ok || !data.ok) {
        return { ok: false, status: resp.status, code: data.code || 'parse_failed', error: data.error || '相簿解析失敗。' };
      }
      return data;
    } catch (_) {
      return { ok: false, code: 'network_error', error: '連線暫時不穩，請稍後再試。' };
    }
  }

  async analyzePhotosWithAi({ items, apiKey = '' } = {}) {
    if (!this.canParseGooglePhotosAlbum()) {
      return { ok: false, code: 'offline_unsupported', error: '離線單檔無法呼叫 AI 看圖服務，請使用線上版網址。' };
    }
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, code: 'empty_items', error: '沒有可分析的照片。' };
    }
    const endpoint = this.backendAvailable ? '/api/online/photos/ai-analyze' : PUBLIC_AI_ANALYZE_ENDPOINT;
    const headers = { 'Content-Type': 'application/json' };
    const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (cleanKey) {
      headers['X-Gemini-Api-Key'] = cleanKey;
    }
    const myEpoch = this._authEpoch;
    const useAuth = Boolean(this.backendAvailable && this.isOnlineMode() && this.fb && this.fbUser);
    if (useAuth) {
      const token = await this.fb.getCurrentIdToken();
      if (myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ items })
      });
      const data = await resp.json().catch(() => ({}));
      if (useAuth && myEpoch !== this._authEpoch) {
        return { ok: false, code: 'auth_changed', error: '帳號狀態已變更，請重新操作。' };
      }
      if (!resp.ok || !data.ok) {
        return {
          ok: false,
          status: resp.status,
          code: data.code || 'ai_failed',
          error: data.error || 'AI 看圖分析失敗。'
        };
      }
      return data;
    } catch (_) {
      return { ok: false, code: 'network_error', error: '連線暫時不穩，請稍後再試。' };
    }
  }
}

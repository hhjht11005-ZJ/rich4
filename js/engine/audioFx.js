/**
 * 1998《大富翁4》風格復古音效與背景音樂引擎（Web Audio API 零外部音檔）
 *
 * 特色：
 * - 內建 16 小節（A-B 循環）輕快 C 大調五聲音階大富翁 BGM 編曲（~132 BPM）：
 *   1. 復古玩具長笛／鈴琴主旋律（triangle + sine 八度泛音 + 柔和低通濾波）
 *   2. 大富翁招牌「蹦恰」反拍木琴伴奏和弦
 *   3. 輕快彈跳 Walking Bass 低音
 *   4. 細緻沙鈴／小木魚節拍打擊
 * - 音樂（BGM）與音效（SFX）獨立開關並寫入 localStorage 記憶。
 * - 符合瀏覽器自動播放政策：首次點擊／按鍵自動解鎖並播放 BGM；切換分頁自動暫停。
 * - 所有 Web Audio 呼叫皆做 try/catch 與空值防護，避免無頭瀏覽器或嚴格環境報錯。
 */

const AUDIO_PREFS_KEY = 'taiwan_rich4_audio_v1';

// 頻率表（C 大調兩個八度）
const NOTE = {
  C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.00, A3: 220.00, B3: 246.94,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.00, A4: 440.00, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.00, B5: 987.77,
  C6: 1046.50
};

// 16 小節 × 每小節 8 個八分音符 = 128 步（A 段 8 小節 + B 段 8 小節）
// 主旋律：活潑俏皮、帶台灣童趣與 90 年代 PC《大富翁4》輕快逛地圖韻味
const MELODY_STEPS = [
  // Bar 1: C
  NOTE.G4, 0, NOTE.A4, 0, NOTE.G4, NOTE.E4, NOTE.C5, 0,
  // Bar 2: Am
  NOTE.A4, 0, NOTE.C5, 0, NOTE.A4, NOTE.G4, NOTE.E4, 0,
  // Bar 3: F
  NOTE.F4, 0, NOTE.A4, 0, NOTE.C5, NOTE.A4, NOTE.G4, 0,
  // Bar 4: G7
  NOTE.G4, NOTE.A4, NOTE.G4, NOTE.E4, NOTE.D4, 0, NOTE.G4, 0,
  // Bar 5: C
  NOTE.E5, 0, NOTE.D5, NOTE.C5, NOTE.A4, 0, NOTE.C5, 0,
  // Bar 6: Am
  NOTE.E5, 0, NOTE.C5, NOTE.A4, NOTE.G4, 0, NOTE.E4, 0,
  // Bar 7: Dm
  NOTE.F4, NOTE.G4, NOTE.A4, 0, NOTE.D5, 0, NOTE.C5, NOTE.A4,
  // Bar 8: G7 (A 段收束)
  NOTE.G4, 0, NOTE.D5, 0, NOTE.C5, NOTE.B4, NOTE.G4, 0,

  // Bar 9: F (B 段抬升明亮)
  NOTE.A4, 0, NOTE.C5, 0, NOTE.F5, 0, NOTE.E5, NOTE.C5,
  // Bar 10: G
  NOTE.B4, 0, NOTE.D5, 0, NOTE.G5, 0, NOTE.D5, 0,
  // Bar 11: Em
  NOTE.E5, 0, NOTE.B4, NOTE.G4, NOTE.E5, 0, NOTE.D5, NOTE.B4,
  // Bar 12: Am
  NOTE.C5, 0, NOTE.A4, NOTE.E4, NOTE.A4, NOTE.C5, NOTE.E5, 0,
  // Bar 13: Dm
  NOTE.F5, 0, NOTE.E5, NOTE.D5, NOTE.A4, 0, NOTE.D5, 0,
  // Bar 14: G7
  NOTE.G5, 0, NOTE.F5, NOTE.E5, NOTE.D5, 0, NOTE.B4, 0,
  // Bar 15: C
  NOTE.C5, NOTE.D5, NOTE.E5, 0, NOTE.G5, 0, NOTE.E5, NOTE.C5,
  // Bar 16: G7 -> C Turnaround
  NOTE.D5, 0, NOTE.G4, 0, NOTE.C5, 0, 0, 0
];

// 和弦進行（每小節對應 bass root/fifth 與反拍 marimba 三音）
const BAR_CHORDS = [
  { root: NOTE.C3, fifth: NOTE.G3, chord: [NOTE.C4, NOTE.E4, NOTE.G4] }, // 1 C
  { root: NOTE.A3, fifth: NOTE.E3, chord: [NOTE.A3, NOTE.C4, NOTE.E4] }, // 2 Am
  { root: NOTE.F3, fifth: NOTE.C3, chord: [NOTE.F3, NOTE.A3, NOTE.C4] }, // 3 F
  { root: NOTE.G3, fifth: NOTE.D3, chord: [NOTE.G3, NOTE.B3, NOTE.F4] }, // 4 G7
  { root: NOTE.C3, fifth: NOTE.G3, chord: [NOTE.C4, NOTE.E4, NOTE.G4] }, // 5 C
  { root: NOTE.A3, fifth: NOTE.E3, chord: [NOTE.A3, NOTE.C4, NOTE.E4] }, // 6 Am
  { root: NOTE.D3, fifth: NOTE.A3, chord: [NOTE.F3, NOTE.A3, NOTE.D4] }, // 7 Dm
  { root: NOTE.G3, fifth: NOTE.D3, chord: [NOTE.G3, NOTE.B3, NOTE.F4] }, // 8 G7
  { root: NOTE.F3, fifth: NOTE.C3, chord: [NOTE.F3, NOTE.A3, NOTE.C4] }, // 9 F
  { root: NOTE.G3, fifth: NOTE.D3, chord: [NOTE.G3, NOTE.B3, NOTE.D4] }, // 10 G
  { root: NOTE.E3, fifth: NOTE.B3, chord: [NOTE.G3, NOTE.B3, NOTE.E4] }, // 11 Em
  { root: NOTE.A3, fifth: NOTE.E3, chord: [NOTE.A3, NOTE.C4, NOTE.E4] }, // 12 Am
  { root: NOTE.D3, fifth: NOTE.A3, chord: [NOTE.F3, NOTE.A3, NOTE.D4] }, // 13 Dm
  { root: NOTE.G3, fifth: NOTE.D3, chord: [NOTE.G3, NOTE.B3, NOTE.F4] }, // 14 G7
  { root: NOTE.C3, fifth: NOTE.G3, chord: [NOTE.C4, NOTE.E4, NOTE.G4] }, // 15 C
  { root: NOTE.G3, fifth: NOTE.C3, chord: [NOTE.G3, NOTE.B3, NOTE.D4] }  // 16 G -> C
];

class AudioFx {
  constructor() {
    this.ctx = null;
    this.bgmGain = null;
    this.bgmFilter = null;
    this.sfxGain = null;
    this.noiseBuffer = null;

    this.bgmEnabled = true;
    this.sfxEnabled = true;
    this._bgmTimer = null;
    this._bgmRunning = false;
    this._nextStepTime = 0;
    this._stepIdx = 0;
    this._stepDur = 60 / 132 / 2; // 132 BPM 八分音符 (~0.227s)
    this._autoBound = false;
    this._pausedByVisibility = false;

    this._loadPrefs();
    this._bindVisibility();
  }

  // 向後相容舊版 muted 屬性（對應音效開關）
  get muted() {
    return !this.sfxEnabled;
  }

  set muted(flag) {
    this.sfxEnabled = !flag;
    this._syncGains();
    this._savePrefs();
  }

  _loadPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_PREFS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (typeof p.bgmEnabled === 'boolean') this.bgmEnabled = p.bgmEnabled;
      if (typeof p.sfxEnabled === 'boolean') this.sfxEnabled = p.sfxEnabled;
    } catch (_) {
      // ignore storage errors
    }
  }

  _savePrefs() {
    try {
      localStorage.setItem(
        AUDIO_PREFS_KEY,
        JSON.stringify({ bgmEnabled: this.bgmEnabled, sfxEnabled: this.sfxEnabled })
      );
    } catch (_) {
      // ignore storage errors
    }
  }

  _bindVisibility() {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this._bgmRunning) {
          this._pausedByVisibility = true;
          this._stopSchedulerOnly();
          if (this.bgmGain && this.ctx) {
            try {
              this.bgmGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.04);
            } catch (_) {}
          }
        }
      } else if (this._pausedByVisibility) {
        this._pausedByVisibility = false;
        if (this.bgmEnabled) this.startBgm();
      }
    });
  }

  bindAutoStart() {
    if (this._autoBound || typeof window === 'undefined') return;
    this._autoBound = true;
    const onFirstGesture = () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      try {
        this.unlock();
        if (this.bgmEnabled && !document.hidden) {
          this.startBgm();
        }
      } catch (_) {}
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
  }

  unlock() {
    try {
      if (!this.ctx && typeof window !== 'undefined') {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
          // 建立獨立主增益與柔和濾波匯流排
          this.bgmGain = this.ctx.createGain();
          this.bgmGain.gain.value = this.bgmEnabled ? 0.14 : 0.0001;
          this.bgmFilter = this.ctx.createBiquadFilter();
          this.bgmFilter.type = 'lowpass';
          this.bgmFilter.frequency.value = 3600;
          this.bgmFilter.Q.value = 0.7;
          this.bgmFilter.connect(this.bgmGain);
          this.bgmGain.connect(this.ctx.destination);

          this.sfxGain = this.ctx.createGain();
          this.sfxGain.gain.value = this.sfxEnabled ? 0.9 : 0.0001;
          this.sfxGain.connect(this.ctx.destination);

          // 預建短白噪音緩衝（給沙鈴與骰子撞擊聲共用）
          const sampleRate = this.ctx.sampleRate || 44100;
          const len = Math.floor(sampleRate * 0.18);
          this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
          const data = this.noiseBuffer.getChannelData(0);
          for (let i = 0; i < len; i++) {
            data[i] = Math.random() * 2 - 1;
          }
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._syncGains();
    } catch (_) {
      // ignore audio init failures in restricted environments
    }
  }

  _syncGains() {
    if (!this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      if (this.bgmGain) {
        const target = this.bgmEnabled && this._bgmRunning && !document.hidden ? 0.14 : 0.0001;
        this.bgmGain.gain.setTargetAtTime(target, now, 0.04);
      }
      if (this.sfxGain) {
        this.sfxGain.gain.setTargetAtTime(this.sfxEnabled ? 0.9 : 0.0001, now, 0.02);
      }
    } catch (_) {}
  }

  isBgmPlaying() {
    return this._bgmRunning && this.bgmEnabled;
  }

  startBgm() {
    if (!this.bgmEnabled) return false;
    this.unlock();
    if (!this.ctx || !this.bgmFilter) return false;
    if (this._bgmRunning) return true;

    this._bgmRunning = true;
    this._pausedByVisibility = false;
    this._nextStepTime = this.ctx.currentTime + 0.06;
    this._syncGains();

    const scheduleAhead = 0.14;
    this._bgmTimer = setInterval(() => {
      if (!this.ctx || !this._bgmRunning || !this.bgmEnabled) return;
      try {
        while (this._nextStepTime < this.ctx.currentTime + scheduleAhead) {
          this._scheduleBgmStep(this._stepIdx, this._nextStepTime);
          this._nextStepTime += this._stepDur;
          this._stepIdx = (this._stepIdx + 1) % MELODY_STEPS.length;
        }
      } catch (_) {}
    }, 40);
    return true;
  }

  _stopSchedulerOnly() {
    if (this._bgmTimer) {
      clearInterval(this._bgmTimer);
      this._bgmTimer = null;
    }
    this._bgmRunning = false;
  }

  stopBgm() {
    this._stopSchedulerOnly();
    this._pausedByVisibility = false;
    this._syncGains();
  }

  setBgmEnabled(flag) {
    this.bgmEnabled = Boolean(flag);
    this._savePrefs();
    if (this.bgmEnabled) {
      this.startBgm();
    } else {
      this.stopBgm();
    }
    this._syncGains();
    return this.bgmEnabled;
  }

  toggleBgm() {
    return this.setBgmEnabled(!this.bgmEnabled);
  }

  setMuted(flag) {
    this.sfxEnabled = !flag;
    this._savePrefs();
    this._syncGains();
  }

  toggleMute() {
    this.sfxEnabled = !this.sfxEnabled;
    this._savePrefs();
    this._syncGains();
    return !this.sfxEnabled;
  }

  toggleSfx() {
    this.sfxEnabled = !this.sfxEnabled;
    this._savePrefs();
    this._syncGains();
    return this.sfxEnabled;
  }

  // ── BGM 四聲部排程 ──
  _scheduleBgmStep(stepIdx, t) {
    if (!this.ctx || !this.bgmFilter) return;
    const barIdx = Math.floor(stepIdx / 8);
    const beatInBar = stepIdx % 8; // 0..7 八分音符
    const ch = BAR_CHORDS[barIdx];

    // Voice 1：明亮玩具長笛／鈴琴主旋律
    const melFreq = MELODY_STEPS[stepIdx];
    if (melFreq > 0) {
      const dur = beatInBar === 6 ? this._stepDur * 1.45 : this._stepDur * 0.92;
      this._bgmTone(melFreq, t, dur, 'triangle', 0.42);
      this._bgmTone(melFreq * 2, t, dur * 0.65, 'sine', 0.085); // 八度鈴聲泛音
    }

    // Voice 2：大富翁招牌「蹦恰」反拍木琴伴奏和弦（beat 2, 6）
    if (beatInBar === 2 || beatInBar === 6) {
      ch.chord.forEach((f, i) => {
        this._bgmTone(f, t + i * 0.008, this._stepDur * 0.56, 'triangle', 0.11);
      });
    }

    // Voice 3：輕快 Walking Bass 低音（beat 0 根音、beat 4 五音）
    if (beatInBar === 0) {
      this._bgmTone(ch.root, t, this._stepDur * 1.45, 'triangle', 0.36);
      this._bgmKick(t, 0.13);
    } else if (beatInBar === 4) {
      this._bgmTone(ch.fifth, t, this._stepDur * 1.25, 'triangle', 0.3);
      this._bgmKick(t, 0.08);
    }

    // Voice 4：輕盈八分音符沙鈴／hi-hat 律動
    const isAccent = beatInBar % 2 === 0;
    this._bgmShaker(t, isAccent ? 0.042 : 0.024);
  }

  _bgmTone(freq, startTime, dur, type, vol) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(vol, startTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
    osc.connect(g);
    g.connect(this.bgmFilter);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  _bgmKick(startTime, vol) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, startTime);
    osc.frequency.exponentialRampToValueAtTime(52, startTime + 0.09);
    g.gain.setValueAtTime(vol, startTime);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.1);
    osc.connect(g);
    g.connect(this.bgmFilter);
    osc.start(startTime);
    osc.stop(startTime + 0.12);
  }

  _bgmShaker(startTime, vol) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5400;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, startTime);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.036);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.bgmFilter);
    src.start(startTime);
    src.stop(startTime + 0.045);
  }

  // ── 遊戲音效（SFX） ──
  tone(freq, dur = 0.08, type = 'triangle', gainVal = 0.08, delay = 0) {
    if (!this.sfxEnabled) return;
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    try {
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch (_) {}
  }

  playUiClick() {
    this.tone(680, 0.04, 'triangle', 0.055, 0);
  }

  playDiceTick() {
    const f = 320 + Math.random() * 190;
    this.tone(f, 0.045, 'square', 0.04);
  }

  playDiceBounce(intensity = 1.0) {
    if (!this.sfxEnabled) return;
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    try {
      const clamped = Math.max(0.25, Math.min(1.2, intensity));
      const now = this.ctx.currentTime;
      // 實體木質骰面彈跳低鳴
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(250 + 180 * clamped + Math.random() * 55, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.06);
      og.gain.setValueAtTime(0.095 * clamped, now);
      og.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      osc.connect(og);
      og.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.075);

      // 短促清脆撞擊聲
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800 + Math.random() * 500;
        bp.Q.value = 2.2;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.08 * clamped, now);
        ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(this.sfxGain);
        src.start(now);
        src.stop(now + 0.04);
      }
    } catch (_) {}
  }

  playDiceLand() {
    this.tone(NOTE.C5, 0.08, 'triangle', 0.075, 0);
    this.tone(NOTE.E5, 0.09, 'triangle', 0.075, 0.055);
    this.tone(NOTE.G5, 0.14, 'sine', 0.08, 0.11);
  }

  playHop() {
    this.tone(420, 0.06, 'sine', 0.06, 0);
    this.tone(580, 0.06, 'sine', 0.05, 0.035);
  }

  playCash() {
    this.tone(587, 0.09, 'triangle', 0.08, 0);
    this.tone(880, 0.14, 'triangle', 0.09, 0.08);
    this.tone(1175, 0.18, 'sine', 0.07, 0.16);
  }

  playQuarrel() {
    this.tone(240, 0.14, 'sawtooth', 0.06, 0);
    this.tone(190, 0.18, 'sawtooth', 0.06, 0.12);
  }

  playDate() {
    this.tone(523, 0.1, 'sine', 0.07, 0);
    this.tone(659, 0.1, 'sine', 0.07, 0.08);
    this.tone(784, 0.1, 'sine', 0.07, 0.16);
    this.tone(1046, 0.22, 'triangle', 0.08, 0.24);
  }

  playBuild() {
    this.tone(330, 0.07, 'square', 0.05, 0);
    this.tone(440, 0.07, 'square', 0.05, 0.07);
    this.tone(660, 0.14, 'triangle', 0.08, 0.14);
  }

  playQuizCorrect() {
    this.tone(523, 0.09, 'triangle', 0.07, 0);
    this.tone(784, 0.14, 'triangle', 0.08, 0.09);
  }

  playQuizWrong() {
    this.tone(280, 0.12, 'sawtooth', 0.05, 0);
    this.tone(220, 0.18, 'sawtooth', 0.05, 0.11);
  }
}

export const audioFx = new AudioFx();

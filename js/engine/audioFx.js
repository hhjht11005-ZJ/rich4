/**
 * 輕量級復古 90 年代音效引擎（Web Audio API 零外部音檔）
 */
class AudioFx {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(flag) {
    this.muted = !!flag;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  tone(freq, dur = 0.08, type = 'triangle', gainVal = 0.08, delay = 0) {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playDiceTick() {
    const f = 320 + Math.random() * 190;
    this.tone(f, 0.045, 'square', 0.04);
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

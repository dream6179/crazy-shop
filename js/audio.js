class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  setMuted(flag) {
    this.muted = !!flag;
  }

  playTone(freq, duration = 0.09, type = 'sine', volume = 0.12, delay = 0) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playClick() {
    this.playTone(520, 0.05, 'triangle', 0.08);
  }

  // 刷條碼連擊音：step 越高音調越高，還原小丑牌爽感
  playScan(step = 0) {
    const baseFreq = 440 * Math.pow(1.09, Math.min(step, 14));
    this.playTone(baseFreq, 0.11, 'triangle', 0.13);
  }

  playCashRegister() {
    this.playTone(880, 0.08, 'sine', 0.14, 0);
    this.playTone(1318.5, 0.22, 'sine', 0.16, 0.07);
  }

  playError() {
    this.playTone(190, 0.14, 'sawtooth', 0.08);
  }

  playClear() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.playTone(n, 0.16, 'triangle', 0.13, i * 0.08));
  }
}

export const audio = new SoundEngine();

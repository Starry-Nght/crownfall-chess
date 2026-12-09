/**
 * Procedural Web Audio API sound synthesizer.
 * Pre-allocates reusable filtered noise buffers once on initialization so zero
 * audio buffers are allocated during gameplay (preventing GC pauses).
 */
export class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private woodNoiseBuffer: AudioBuffer | null = null;
  private shatterNoiseBuffer: AudioBuffer | null = null;

  private masterVolume = 0.75;
  private sfxVolume = 0.85;
  private muted = false;

  setVolumes(masterPercent: number, sfxPercent: number, muted: boolean): void {
    this.masterVolume = Math.max(0, Math.min(1, masterPercent / 100));
    this.sfxVolume = Math.max(0, Math.min(1, sfxPercent / 100));
    this.muted = muted;
    this.applyGains();
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtor();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.preallocateBuffers(this.ctx);
      this.applyGains();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private preallocateBuffers(ctx: AudioContext): void {
    const sampleRate = ctx.sampleRate;
    const shortLen = Math.floor(sampleRate * 0.16);
    this.woodNoiseBuffer = ctx.createBuffer(1, shortLen, sampleRate);
    const shortData = this.woodNoiseBuffer.getChannelData(0);
    for (let i = 0; i < shortLen; i++) {
      const env = Math.exp((-i / shortLen) * 8);
      shortData[i] = (Math.random() * 2 - 1) * env;
    }

    const longLen = Math.floor(sampleRate * 0.42);
    this.shatterNoiseBuffer = ctx.createBuffer(1, longLen, sampleRate);
    const longData = this.shatterNoiseBuffer.getChannelData(0);
    for (let i = 0; i < longLen; i++) {
      const env = Math.exp((-i / longLen) * 5.2);
      longData[i] = (Math.random() * 2 - 1) * env;
    }
  }

  private applyGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, now, 0.015);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.015);
  }

  playSelect(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playSlideWhoosh(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.woodNoiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.woodNoiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1150, now + 0.11);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.15);
  }

  playMove(delaySec = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime + delaySec;

    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(165, t);
    body.frequency.exponentialRampToValueAtTime(62, t + 0.09);
    bodyGain.gain.setValueAtTime(0.45, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    body.connect(bodyGain);
    bodyGain.connect(this.sfxGain);
    body.start(t);
    body.stop(t + 0.12);

    if (this.woodNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.woodNoiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, t);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.28, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.08);
    }
  }

  playCapture(delaySec = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime + delaySec;

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(140, t);
    sub.frequency.exponentialRampToValueAtTime(36, t + 0.18);
    subGain.gain.setValueAtTime(0.62, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.23);

    if (this.shatterNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.shatterNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, t);
      bp.frequency.exponentialRampToValueAtTime(680, t + 0.28);
      bp.Q.value = 0.9;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.45, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.34);
    }

    [980, 1480, 2120].forEach((freq, i) => {
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(freq, t + i * 0.015);
      ping.frequency.exponentialRampToValueAtTime(freq * 0.82, t + 0.14 + i * 0.02);
      pingGain.gain.setValueAtTime(0.08, t + i * 0.015);
      pingGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16 + i * 0.02);
      ping.connect(pingGain);
      pingGain.connect(this.sfxGain!);
      ping.start(t + i * 0.015);
      ping.stop(t + 0.18 + i * 0.02);
    });
  }

  playCastle(): void {
    this.playSlideWhoosh();
    this.playMove(0.11);
    this.playMove(0.22);

    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime + 0.05;
    [392, 587.33].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + idx * 0.08);
      gain.gain.setValueAtTime(0.11, t + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42 + idx * 0.08);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t + idx * 0.08);
      osc.stop(t + 0.45 + idx * 0.08);
    });
  }

  playPromotion(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const start = t + idx * 0.065;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.16, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.48);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.5);
    });
  }

  playEnPassant(): void {
    this.playMove(0.08);
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.shatterNoiseBuffer) return;
    const t = ctx.currentTime + 0.16;

    const src = ctx.createBufferSource();
    src.buffer = this.shatterNoiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3400, t);
    hp.frequency.exponentialRampToValueAtTime(750, t + 0.2);
    hp.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.sfxGain);
    src.start(t);
    src.stop(t + 0.26);
  }

  playCheck(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime + 0.06;
    [311.13, 440, 622.25].forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(420, t + 0.45);

      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  playCheckmate(): void {
    this.playCapture(0);
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime + 0.14;
    const fanfare = [
      { freq: 293.66, start: 0, dur: 0.7 },
      { freq: 440.0, start: 0.14, dur: 0.65 },
      { freq: 587.33, start: 0.28, dur: 0.8 },
      { freq: 739.99, start: 0.42, dur: 0.95 },
      { freq: 880.0, start: 0.42, dur: 0.95 },
    ];
    for (const note of fanfare) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(note.freq, t + note.start);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2100, t + note.start);
      filter.frequency.exponentialRampToValueAtTime(700, t + note.start + note.dur);
      gain.gain.setValueAtTime(0.001, t + note.start);
      gain.gain.linearRampToValueAtTime(0.11, t + note.start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, t + note.start + note.dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t + note.start);
      osc.stop(t + note.start + note.dur + 0.04);
    }
  }

  playDraw(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [392, 349.23].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + idx * 0.16);
      gain.gain.setValueAtTime(0.14, t + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t + idx * 0.16);
      osc.stop(t + idx * 0.16 + 0.38);
    });
  }

  playSpellBarrier(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [523.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.045);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, t + 0.42);
      gain.gain.setValueAtTime(0.001, t + i * 0.045);
      gain.gain.linearRampToValueAtTime(0.13, t + i * 0.045 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.48 + i * 0.04);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t + i * 0.045);
      osc.stop(t + 0.54 + i * 0.04);
    });
  }

  playSpellShieldBreak(): void {
    this.playCapture(0);
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [1320, 880, 440].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.025);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.24);
      gain.gain.setValueAtTime(0.14, t + i * 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t + i * 0.025);
      osc.stop(t + 0.28);
    });
  }

  playSpellLightning(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;

    if (this.shatterNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.shatterNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(4200, t);
      hp.frequency.exponentialRampToValueAtTime(900, t + 0.25);
      hp.Q.value = 2.4;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.38, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.3);
    }

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(220, t);
    sub.frequency.exponentialRampToValueAtTime(48, t + 0.22);
    sGain.gain.setValueAtTime(0.24, t);
    sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    sub.connect(sGain);
    sGain.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.26);
  }

  playSpellBeam(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(1180, t + 0.28);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.exponentialRampToValueAtTime(2600, t + 0.28);
    filter.Q.value = 3.0;
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.18, t + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.38);
  }

  playSpellSwap(): void {
    this.playMove(0);
    this.playMove(0.14);
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const sub = ctx.createOscillator();
    const gain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, t);
    sub.frequency.exponentialRampToValueAtTime(38, t + 0.28);
    gain.gain.setValueAtTime(0.55, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    sub.connect(gain);
    gain.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.34);
  }

  playSpellNova(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [261.63, 392.0, 523.25, 659.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.15, t + 0.38);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.12 - idx * 0.015, t + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.woodNoiseBuffer = null;
      this.shatterNoiseBuffer = null;
    }
  }
}

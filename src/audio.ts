const AUDIO_STORAGE_KEY = 'rainline.audio';

interface StoredAudioPrefs {
  volume: number;
  muted: boolean;
}

function readInitialAudioPrefs(): StoredAudioPrefs {
  let volume = 0.8;
  let muted = false;

  try {
    const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAudioPrefs>;
      if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
        volume = Math.max(0, Math.min(1, parsed.volume));
      }
      if (typeof parsed.muted === 'boolean') {
        muted = parsed.muted;
      }
    }
  } catch {
    // Ignore storage read restrictions
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mute') === '1' || params.get('muted') === '1') {
      muted = true;
    }
  } catch {
    // Ignore URL parsing errors
  }

  return { volume, muted };
}

export class ZenAudio {
  private ctx: AudioContext | null = null;
  private volume: number;
  private muted: boolean;
  private disposed = false;

  constructor() {
    const prefs = readInitialAudioPrefs();
    this.volume = prefs.volume;
    this.muted = prefs.muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.persist();
    if (!this.muted) {
      this.unlock();
      this.playTone(523.25, 0.08, 'sine', 0.12);
    }
    return this.muted;
  }

  public unlock(): void {
    if (this.disposed || this.muted) return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  private persist(): void {
    try {
      window.localStorage.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({ volume: this.volume, muted: this.muted })
      );
    } catch {
      // Ignore storage write errors
    }
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    gainPeak: number,
    delaySec = 0,
    freqEnd?: number
  ): void {
    if (this.disposed || this.muted) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    }

    const peak = Math.max(0.001, gainPeak * this.volume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.015, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public playStep(): void {
    this.playTone(230, 0.065, 'triangle', 0.14, 0, 175);
  }

  public playPush(): void {
    this.playTone(170, 0.13, 'triangle', 0.2, 0, 118);
    this.playTone(340, 0.1, 'sine', 0.08, 0.02, 290);
  }

  public playIceSlide(): void {
    this.playTone(760, 0.16, 'sine', 0.09, 0, 1080);
    this.playTone(1140, 0.12, 'triangle', 0.05, 0.03, 1420);
  }

  public playBlocked(): void {
    this.playTone(115, 0.075, 'sawtooth', 0.07, 0, 82);
  }

  public playUndo(): void {
    this.playTone(440, 0.09, 'sine', 0.1, 0, 330);
  }

  public playBridge(active: boolean): void {
    if (active) {
      this.playTone(293.66, 0.22, 'sine', 0.14, 0, 440);
      this.playTone(587.33, 0.26, 'triangle', 0.08, 0.05);
    } else {
      this.playTone(440, 0.18, 'sine', 0.1, 0, 260);
    }
  }

  public playPrismLock(): void {
    // Luminous zen pentatonic chime
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.38, 'sine', 0.12, idx * 0.045);
    });
  }

  public playLevelClear(): void {
    const chord = [523.25, 659.25, 783.99, 987.77, 1318.5];
    chord.forEach((n, idx) => {
      this.playTone(n, 0.65, 'sine', 0.13, idx * 0.075);
      this.playTone(n * 2, 0.35, 'triangle', 0.04, idx * 0.075 + 0.02);
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close().catch(() => {});
      } catch {
        // Ignore audio teardown errors
      }
    }
  }
}

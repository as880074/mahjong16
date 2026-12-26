/**
 * 音效:全部用 Web Audio 即時合成(振盪器 + 雜訊),沒有任何音檔。
 * 瀏覽器規定要有使用者互動才能出聲,所以第一次點擊/按鍵時才建立並解鎖 AudioContext。
 */
export type SoundName = 'discard' | 'draw' | 'deal' | 'flower' | 'chi' | 'pong' | 'kong' | 'win' | 'drawGame' | 'tick' | 'select' | 'yourTurn';

const KEY = 'mj16.muted';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = false;
  private readonly listeners = new Set<() => void>();

  constructor() {
    try {
      this.muted = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  isMuted = (): boolean => this.muted;

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem(KEY, muted ? '1' : '0');
    } catch {
      /* 無痕模式等情況存不了就算了 */
    }
    if (muted) this.stopVoice();
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
    for (const fn of [...this.listeners]) fn();
  }

  /** 在使用者互動的事件處理中呼叫。 */
  unlock(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.5);
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      // iOS 來電或切到背景後會變成 'interrupted',不只 'suspended'
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  private readonly clips = new Map<string, Promise<AudioBuffer | null>>();
  private voice: AudioBufferSourceNode | null = null;

  private loadClip(url: string): Promise<AudioBuffer | null> {
    let p = this.clips.get(url);
    if (!p) {
      const ctx = this.ctx!;
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((data) => ctx.decodeAudioData(data))
        .catch(() => null);
      this.clips.set(url, p);
    }
    return p;
  }

  /** 人聲是否正在播。 */
  voiceBusy(): boolean {
    return this.voice !== null;
  }

  stopVoice(): void {
    try {
      this.voice?.stop();
    } catch {
      /* 已經停了 */
    }
    this.voice = null;
  }

  /**
   * 播一段人聲音檔(電腦對手講話)。一次只播一句:interrupt 會打斷正在講的,否則有人在講就放棄。
   * rate 可以微調音高與語速,讓同一種聲線的兩個對手聽起來不一樣。
   */
  playVoice(url: string, opts: { interrupt?: boolean; rate?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    if (this.voice && !opts.interrupt) return;
    const asked = ctx.currentTime;
    void this.loadClip(url).then((buf) => {
      // 載太久就不播了:話要跟得上牌局
      if (!buf || this.muted || !this.master || ctx.currentTime - asked > 1.2) return;
      if (this.voice) {
        if (!opts.interrupt) return;
        this.stopVoice();
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = opts.rate ?? 1;
      const gain = ctx.createGain();
      gain.gain.value = 1.15;
      src.connect(gain).connect(this.master);
      src.onended = () => {
        if (this.voice === src) this.voice = null;
      };
      this.voice = src;
      src.start();
    });
  }

  play(name: SoundName): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.005;
    switch (name) {
      case 'discard':
        // 牌拍在桌上:短促的雜訊「喀」加一點木質低頻。
        this.burst(t, 0.045, 2600, 1.2, 0.55);
        this.tone(t, 190, 0.07, 'sine', 0.5, 110);
        break;
      case 'draw':
        this.burst(t, 0.03, 4200, 2.5, 0.16);
        break;
      case 'select':
        this.burst(t, 0.018, 5200, 3, 0.1);
        break;
      case 'flower':
        this.tone(t, 1320, 0.12, 'sine', 0.12);
        this.tone(t + 0.07, 1760, 0.16, 'sine', 0.1);
        break;
      case 'deal':
        for (let i = 0; i < 8; i++) this.burst(t + i * 0.07, 0.03, 3000 + (i % 3) * 500, 1.5, 0.22);
        break;
      case 'chi':
        // 上行兩音。
        this.pluck(t, 523.25, 0.16, 0.3);
        this.pluck(t + 0.09, 659.25, 0.22, 0.3);
        break;
      case 'pong':
        // 同音重擊兩下。
        this.pluck(t, 392, 0.12, 0.36);
        this.pluck(t + 0.11, 392, 0.24, 0.38);
        this.burst(t, 0.04, 1800, 1, 0.3);
        break;
      case 'kong':
        // 低沉下行三音。
        this.pluck(t, 329.63, 0.14, 0.36);
        this.pluck(t + 0.1, 261.63, 0.14, 0.36);
        this.pluck(t + 0.2, 196, 0.34, 0.42);
        this.burst(t + 0.2, 0.06, 900, 0.8, 0.3);
        break;
      case 'win': {
        // 五聲音階上行琶音收在和弦。
        const notes = [392, 440, 523.25, 587.33, 783.99];
        notes.forEach((f, i) => this.pluck(t + i * 0.085, f, 0.3, 0.3));
        for (const f of [392, 587.33, 783.99]) this.tone(t + 0.46, f, 0.9, 'triangle', 0.16);
        break;
      }
      case 'drawGame':
        this.tone(t, 330, 0.25, 'triangle', 0.2);
        this.tone(t + 0.22, 247, 0.45, 'triangle', 0.2);
        break;
      case 'tick':
        this.tone(t, 1040, 0.05, 'square', 0.09);
        break;
      case 'yourTurn':
        this.tone(t, 880, 0.09, 'sine', 0.14);
        break;
    }
  }

  private env(t: number, dur: number, peak: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.master!);
    return g;
  }

  private tone(t: number, freq: number, dur: number, type: OscillatorType, peak: number, endFreq?: number): void {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    o.connect(this.env(t, dur, peak));
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** 撥弦感:三角波加高八度泛音。 */
  private pluck(t: number, freq: number, dur: number, peak: number): void {
    this.tone(t, freq, dur, 'triangle', peak);
    this.tone(t, freq * 2, dur * 0.5, 'sine', peak * 0.3);
  }

  private burst(t: number, dur: number, freq: number, q: number, peak: number): void {
    if (!this.noise) return;
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx!.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    src.connect(f);
    f.connect(this.env(t, dur, peak));
    src.start(t, Math.random() * 0.3);
    src.stop(t + dur + 0.02);
  }
}

export const sound = new SoundEngine();

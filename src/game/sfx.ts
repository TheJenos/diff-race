import { audioContext, noiseBuffer, sfxBus, thud, tone } from './audio';
import { newRevs, stepRevs } from './car/revs';
import type { CarBody } from './car/carBody';

/*
 * The player's car, heard, all synthesised. The engine is a V8's firing order written out as a
 * waveform (an uneven burble low down, a howl high up), pitched by revs.ts, through a drive stage
 * that growls harder under load, with gear changes, exhaust pops and the intake's hiss. The tyres
 * chirp as they let go, squeal in two notes that rise with the slide and the speed, and rumble
 * over loose ground. Then the wind, the nitro's hiss, and thuds for hard landings.
 */

/** Cylinder strengths over one engine cycle (two turns): uneven, as a cross-plane V8 sounds */
const FIRING = [1, 0.72, 0.9, 0.6, 0.97, 0.66, 0.84, 0.76];
/** Engine cycles a second at idle, and how many more at the limiter */
const CYCLE = { idle: 7, range: 45 };

/** One engine cycle as a wave: eight pulses, each a sharp rise and a ringing fall */
function firingWave(c: AudioContext): PeriodicWave {
  const n = 512;
  const wave = new Float32Array(n);
  FIRING.forEach((power, k) => {
    for (let i = 0; i < n; i++) {
      const t = ((i / n - k / FIRING.length + 1) % 1) * FIRING.length;
      wave[i] = wave[i]! + power * Math.exp(-t * 2.6) * Math.sin(t * Math.PI * 1.9);
    }
  });
  const harmonics = 96;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);
  for (let h = 1; h < harmonics; h++) {
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * h * i) / n;
      real[h] = real[h]! + (wave[i]! * Math.cos(a) * 2) / n;
      imag[h] = imag[h]! + (wave[i]! * Math.sin(a) * 2) / n;
    }
  }
  return c.createPeriodicWave(real, imag);
}

/** Soft clipping: harder driven, more growl */
function growl(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(257);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.4);
  return curve;
}

export class CarSounds {
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly engine: OscillatorNode[] = [];
  private readonly drive: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly out: GainNode;
  private readonly noises: Record<'squeal' | 'squeal2' | 'gravel' | 'intake' | 'wind' | 'hiss', { filter: BiquadFilterNode; gain: GainNode } | null>;
  private readonly revs = newRevs();
  private sliding = false;
  private lastGrounded = 4;
  private airTime = 0;

  static create(): CarSounds | null {
    const c = audioContext();
    const bus = sfxBus();
    return c && bus ? new CarSounds(c, bus) : null;
  }

  private constructor(private readonly c: AudioContext, private readonly bus: GainNode) {
    const own = <T extends AudioNode>(n: T): T => {
      this.nodes.push(n);
      return n;
    };
    this.drive = own(c.createGain());
    const shaper = own(c.createWaveShaper());
    shaper.curve = growl();
    this.tone = own(c.createBiquadFilter());
    this.tone.type = 'lowpass';
    this.tone.Q.value = 1.2;
    this.out = own(c.createGain());
    this.out.gain.value = 0;
    this.drive.connect(shaper).connect(this.tone).connect(this.out).connect(bus);
    // Two banks a hair apart, and a sine an octave down for the weight.
    const wave = firingWave(c);
    for (const [detune, volume, plain] of [[0, 0.6, false], [9, 0.45, false], [0, 0.35, true]] as const) {
      const o = c.createOscillator();
      if (!plain) o.setPeriodicWave(wave);
      o.detune.value = detune;
      const g = own(c.createGain());
      g.gain.value = volume;
      o.connect(g).connect(this.drive);
      o.start();
      this.engine.push(o);
      this.sources.push(o);
    }
    const noise = (type: BiquadFilterType, hz: number, q: number) => {
      const buffer = noiseBuffer();
      if (!buffer) return null;
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = own(c.createBiquadFilter());
      filter.type = type;
      filter.frequency.value = hz;
      filter.Q.value = q;
      const gain = own(c.createGain());
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(bus);
      src.start(0, Math.random());
      this.sources.push(src);
      return { filter, gain };
    };
    this.noises = {
      squeal: noise('bandpass', 1500, 14), squeal2: noise('bandpass', 2350, 18), gravel: noise('lowpass', 420, 0.8),
      intake: noise('bandpass', 900, 1.2), wind: noise('lowpass', 700, 0.4), hiss: noise('highpass', 3500, 0.7),
    };
  }

  update(car: CarBody, throttle: number, dt: number): void {
    const t = this.c.currentTime;
    const air = car.grounded === 0;
    const speed = Math.abs(car.speed);
    let slide = 0;
    let driven = 0;
    let loose = 0;
    car.wheels.forEach((w, k) => {
      if (!w.grounded) return;
      if (w.surface === 'verge') loose += 0.25;
      else slide = Math.max(slide, w.slide);
      if (!car.params.wheels[k]!.front) driven = Math.max(driven, w.slide);
    });
    const { shift, pop } = stepRevs(this.revs, { speed: car.speed, throttle, air, slide: driven, nitro: car.nitroActive }, dt);
    const { rpm, load } = this.revs;

    const cycle = CYCLE.idle + rpm * CYCLE.range;
    this.engine.forEach((o, i) => o.frequency.setTargetAtTime(i === 2 ? cycle * 4 : cycle, t, 0.02));
    this.drive.gain.setTargetAtTime(0.45 + load * 1.1 + rpm * 0.3, t, 0.03);
    this.tone.frequency.setTargetAtTime(320 + rpm * 1500 + load * (700 + rpm * 1700), t, 0.04);
    this.out.gain.setTargetAtTime(0.09 + load * 0.1 + rpm * 0.05, t, 0.04);
    if (shift) this.clunk(shift > 0 ? 0.16 : 0.1);
    if (pop) this.crackle(0.35 + rpm * 0.4);

    // Letting go, a tyre chirps; then it squeals, higher the faster it's dragged.
    const skid = speed > 4 ? Math.max(0, slide - 0.12) / 0.88 : 0;
    if (skid > 0.35 && !this.sliding) this.chirp(Math.min(1, skid * (0.5 + speed / 40)));
    this.sliding = skid > (this.sliding ? 0.15 : 0.35);
    const pitch = 1 + skid * 0.22 + Math.min(speed, 45) * 0.006 + Math.sin(t * 31) * 0.02;
    const set = (name: keyof typeof this.noises, gain: number, hz = 0, slow = 0.05) => {
      const n = this.noises[name];
      if (!n) return;
      n.gain.gain.setTargetAtTime(gain, t, slow);
      if (hz) n.filter.frequency.setTargetAtTime(hz, t, slow);
    };
    set('squeal', skid * 0.75, 1080 * pitch);
    set('squeal2', skid * skid * 0.5, 1730 * pitch);
    set('gravel', loose * Math.min(1, speed / 18) * (0.4 + slide * 0.25), 260 + speed * 11);
    set('intake', load * rpm * 0.09, 500 + rpm * 1500);
    set('wind', Math.min(1, speed / 60) ** 2 * 0.2, 300 + speed * 16, 0.2);
    set('hiss', car.nitroActive ? 0.12 : 0);
    // Landing after a jump.
    if (air) this.airTime += dt;
    else {
      if (this.lastGrounded === 0 && this.airTime > 0.35) thud(Math.min(1, this.airTime * 0.8));
      this.airTime = 0;
    }
    this.lastGrounded = car.grounded;
  }

  /** A short burst of filtered noise after `delay` seconds */
  private burst(type: BiquadFilterType, from: number, to: number, q: number, volume: number, length: number, delay = 0): void {
    const buffer = noiseBuffer();
    if (!buffer) return;
    const t = this.c.currentTime + delay;
    const src = this.c.createBufferSource();
    src.buffer = buffer;
    const f = this.c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + length);
    const g = this.c.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t, Math.random() * 0.6, length + 0.02);
  }

  /** The gearbox */
  private clunk(volume: number): void {
    this.burst('lowpass', 900, 160, 1, volume, 0.09);
  }

  /** Rubber letting go */
  private chirp(volume: number): void {
    this.burst('bandpass', 2300, 1300, 9, volume * 0.9, 0.16);
  }

  /** Two to four pops of the exhaust, dying away */
  private crackle(volume: number): void {
    const n = 2 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) this.burst('lowpass', 1500, 240, 1.5, volume * 0.72 ** k, 0.06, 0.03 + k * (0.05 + Math.random() * 0.04));
  }

  dispose(): void {
    for (const s of this.sources) {
      try { s.stop(); } catch { /* already stopped */ }
      s.disconnect();
    }
    for (const n of this.nodes) n.disconnect();
  }
}

/** Countdown beeps: 3, 2, 1 low, GO high */
export function countdownBeep(count: number): void {
  if (count > 0) tone(440, 0.18, 0.25);
  else tone(880, 0.45, 0.3);
}

export function lapChime(best: boolean): void {
  tone(best ? 1046 : 784, 0.12, 0.2, 'triangle');
  setTimeout(() => tone(best ? 1318 : 988, 0.2, 0.2, 'triangle'), 110);
}

export { thud };

/** A machine-gun burst's worth of rounds this frame (volume 0..1 by distance) */
let lastGun = 0;
export function gunBurst(volume: number): void {
  const c = audioContext();
  const bus = sfxBus();
  const noise = noiseBuffer();
  if (!c || !bus || !noise || volume <= 0.02) return;
  const now = c.currentTime;
  if (now - lastGun < 0.07) return;
  lastGun = now;
  const src = c.createBufferSource();
  src.buffer = noise;
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 1400 + Math.random() * 500;
  band.Q.value = 0.9;
  const g = c.createGain();
  g.gain.setValueAtTime(0.35 * volume, now);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
  src.connect(band).connect(g).connect(bus);
  src.start(now, Math.random() * 0.8, 0.08);
}

export function missileLaunch(volume: number): void {
  const c = audioContext();
  const bus = sfxBus();
  const noise = noiseBuffer();
  if (!c || !bus || !noise || volume <= 0.02) return;
  const now = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(600, now);
  f.frequency.exponentialRampToValueAtTime(3500, now + 0.4);
  const g = c.createGain();
  g.gain.setValueAtTime(0.5 * volume, now);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
  src.connect(f).connect(g).connect(bus);
  src.start(now, 0, 0.65);
}

export function explosion(volume: number): void {
  if (volume <= 0.02) return;
  thud(Math.min(1, volume * 1.2));
  setTimeout(() => thud(volume * 0.6), 60);
}

export function pickup(kind: 'gun' | 'sword' | 'shield'): void {
  const base = kind === 'gun' ? 659 : kind === 'sword' ? 523 : 392;
  tone(base, 0.12, 0.18, 'sawtooth');
  setTimeout(() => tone(base * 1.5, 0.18, 0.18, 'sawtooth'), 90);
}

let lastTick = 0;
/** The hitmarker's tick */
export function hitTick(): void {
  const c = audioContext();
  if (!c || c.currentTime - lastTick < 0.05) return;
  lastTick = c.currentTime;
  tone(2600, 0.03, 0.08, 'square');
}

export function killSting(): void {
  tone(659, 0.1, 0.22, 'square');
  setTimeout(() => tone(988, 0.25, 0.22, 'square'), 100);
}

export function diffedSting(): void {
  tone(330, 0.18, 0.25, 'sawtooth');
  setTimeout(() => tone(220, 0.4, 0.25, 'sawtooth'), 160);
}

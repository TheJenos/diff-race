import { gearAt } from './drivetrain';

/*
 * What the engine is heard doing: the revs behind the sound, which the pretend gears' own (a
 * straight function of speed) are too tidy for. The flywheel has weight, a gear change cuts the
 * drive for a moment and drops the revs, spinning wheels or a car in the air let them run up,
 * and lifting off at high revs pops the exhaust. Pure.
 */

export interface Revs {
  /** 0 (idle) .. 1 (the limiter) */
  rpm: number;
  gear: number;
  /** How hard the engine is pulling (0..1): nothing while it changes gear */
  load: number;
  /** Seconds left of a gear change */
  shifting: number;
  /** Since the last pop of the exhaust (s) */
  quiet: number;
}

export interface RevsInput {
  /** Along the car (m/s) */
  speed: number;
  throttle: number;
  /** No wheel on the ground */
  air: boolean;
  /** How much the driven wheels slide (0..1) */
  slide: number;
  nitro: boolean;
}

export const IDLE = 0.12;
/** A gear change takes this long (s) */
export const SHIFT = 0.14;
/** Changing down waits until the car is this much slower than where it changed up (m/s), or it would hunt */
const HYSTERESIS = 1.5;

export const newRevs = (): Revs => ({ rpm: IDLE, gear: 1, load: 0, shifting: 0, quiet: 10 });

/** One frame. Returns what happened, for the sounds that come with it. */
export function stepRevs(r: Revs, i: RevsInput, dt: number): { shift: -1 | 0 | 1; pop: boolean } {
  const v = Math.abs(i.speed);
  let shift: -1 | 0 | 1 = 0;
  r.quiet += dt;
  r.shifting = Math.max(0, r.shifting - dt);
  const now = gearAt(v).gear;
  if (!i.air && now !== r.gear && (now > r.gear || gearAt(v + HYSTERESIS).gear < r.gear)) {
    shift = now > r.gear ? 1 : -1;
    r.gear = now;
    r.shifting = SHIFT;
  }
  // In gear the wheels turn the engine; sliding or in the air, the throttle runs it up.
  const loose = i.air ? 1 : Math.min(1, i.slide) * 0.6;
  const wheels = now < r.gear ? 0.25 : gearAt(v).rpm;
  const free = IDLE + (1 - IDLE) * i.throttle;
  let target = wheels + Math.max(0, free - wheels) * loose;
  // Standing still, blipping the throttle revs it against the clutch.
  if (v < 3) target = Math.max(target * (v / 3), IDLE + i.throttle * 0.5);
  if (i.nitro) target = Math.min(1, target + 0.08);
  const drive = r.shifting > 0 ? 0 : i.throttle;
  const was = r.load;
  r.load += (drive - r.load) * (1 - Math.exp(-dt * (drive > r.load ? 14 : 22)));
  const quick = target > r.rpm ? 9 : r.shifting > 0 ? 16 : 6;
  r.rpm = Math.max(IDLE, Math.min(1, r.rpm + (target - r.rpm) * (1 - Math.exp(-dt * quick))));
  // Unburnt fuel goes off in the exhaust: changing up under power, or lifting off with the revs high.
  const pop = r.quiet > 0.35 && ((shift === 1 && was > 0.5) || (i.throttle < 0.1 && was > 0.35 && r.rpm > 0.55));
  if (pop) r.quiet = 0;
  return { shift, pop };
}

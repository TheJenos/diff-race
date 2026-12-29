import { describe, expect, it } from 'vitest';
import { IDLE, newRevs, SHIFT, stepRevs, type RevsInput } from '../revs';

const DT = 1 / 60;
const drive: RevsInput = { speed: 0, throttle: 0, air: false, slide: 0, nitro: false };

/** Run `seconds` with inputs that may change with time, collecting the gear changes and pops */
function run(seconds: number, input: (t: number) => Partial<RevsInput>, r = newRevs()) {
  const shifts: number[] = [];
  let pops = 0;
  for (let t = 0; t < seconds; t += DT) {
    const e = stepRevs(r, { ...drive, ...input(t) }, DT);
    if (e.shift) shifts.push(e.shift);
    if (e.pop) pops++;
    expect(r.rpm).toBeGreaterThanOrEqual(IDLE);
    expect(r.rpm).toBeLessThanOrEqual(1);
  }
  return { r, shifts, pops };
}

describe('engine revs', () => {
  it('idle at rest and rise when the throttle is blipped', () => {
    expect(run(1, () => ({})).r.rpm).toBeCloseTo(IDLE, 2);
    expect(run(1, () => ({ throttle: 1 })).r.rpm).toBeGreaterThan(0.45);
  });

  it('change up through every gear, once each, and pop on the way', () => {
    const { shifts, pops } = run(10, (t) => ({ speed: t * 5, throttle: 1 }));
    expect(shifts).toEqual([1, 1, 1, 1, 1]);
    expect(pops).toBeGreaterThan(0);
  });

  it('drop the load and the revs for a gear change', () => {
    const { r } = run(2, () => ({ speed: 16.5, throttle: 1 }));
    const before = { ...r };
    expect(stepRevs(r, { ...drive, speed: 17.5, throttle: 1 }, DT).shift).toBe(1);
    run(SHIFT * 0.8, () => ({ speed: 17.5, throttle: 1 }), r);
    expect(r.load).toBeLessThan(before.load * 0.5);
    expect(r.rpm).toBeLessThan(before.rpm - 0.3);
  });

  it("don't hunt between gears at the speed they change", () => {
    const { shifts } = run(3, (t) => ({ speed: 17 + Math.sin(t * 20) * 0.6, throttle: 0.6 }), run(1, () => ({ speed: 16, throttle: 0.6 })).r);
    expect(shifts).toEqual([1]);
  });

  it('run up in the air and when the driven wheels slide', () => {
    const at = (x: Partial<RevsInput>) => run(1.5, () => ({ speed: 10, throttle: 1, ...x })).r.rpm;
    expect(at({ air: true })).toBeGreaterThan(at({}) + 0.3);
    expect(at({ slide: 1 })).toBeGreaterThan(at({}) + 0.2);
  });

  it('pop once on lifting off at high revs, not when coasting', () => {
    expect(run(1, () => ({ speed: 32, throttle: 0 }), run(2, () => ({ speed: 32, throttle: 1 })).r).pops).toBe(1);
    expect(run(2, () => ({ speed: 32, throttle: 0 })).pops).toBe(0);
  });
});

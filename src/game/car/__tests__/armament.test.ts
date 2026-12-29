import { describe, expect, it } from 'vitest';
import { armament, plate, racingNumber } from '../armament';
import { TURRET } from '../turret';
import { GUN_TIP } from '../armament';

const tris = (g: { index: { count: number } | null; getAttribute(n: string): { count: number } }) => (g.index?.count ?? g.getAttribute('position').count) / 3;

describe('plate', () => {
  it('is a closed box of its size, every face looking out', () => {
    const g = plate(2, 1, 0.5, 0x808080, 0.05);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.toArray().map((v) => +v.toFixed(5))).toEqual([1, 0.5, 0.25]);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    // Volume by the divergence theorem: only right if it's closed and wound outward.
    let volume = 0;
    for (let i = 0; i < p.count; i += 3) {
      const v = [0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)] as const);
      const [a, b, c] = [v[0]!, v[1]!, v[2]!];
      volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
      expect(n.getX(i) * a[0]! + n.getY(i) * a[1]! + n.getZ(i) * a[2]!).toBeGreaterThan(0);
    }
    expect(volume).toBeGreaterThan(0.98);
    expect(volume).toBeLessThan(1);
  });
});

describe('a car\'s hardware', () => {
  const frame = { front: -2.25, rear: 2.25, halfWidth: 1, roof: 0.97 };

  it('stays affordable and close to the body', () => {
    const a = armament(frame);
    expect(tris(a.hardware) + tris(a.cradle) + 2 * tris(a.rotor) + tris(a.pod)).toBeLessThan(8000);
    a.hardware.computeBoundingBox();
    const b = a.hardware.boundingBox!;
    expect(b.max.x).toBeLessThan(1.2);
    expect(b.min.x).toBeCloseTo(-b.max.x, 1);
    expect(b.max.z).toBeLessThan(2.25 + 0.25);
    // Clear of the road under a car at rest.
    expect(b.min.y).toBeGreaterThan(-0.6);
  });

  it('has its muzzles where shots start, and is built once per body', () => {
    expect(GUN_TIP).toBe(TURRET.muzzle);
    expect(armament({ ...frame }).hardware).toBe(armament(frame).hardware);
  });

  it('numbers cars from 10 to 99, the same every time', () => {
    for (let c = 0; c < 0xffffff; c += 70_001) {
      expect(racingNumber(c)).toBe(racingNumber(c));
      expect(racingNumber(c)).toBeGreaterThanOrEqual(10);
      expect(racingNumber(c)).toBeLessThan(100);
    }
  });
});

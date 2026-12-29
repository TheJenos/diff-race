import { describe, expect, it } from 'vitest';
import { stadiumTrack } from '../../track/fallback';
import { generate } from '../../track/generate';
import { GENERATOR_VERSION } from '../../track/spec';
import { beginFx } from '../fx/shade';
import { THEMES } from '../../track/themes';
import { buildCanyon, rim } from '../canyon';
import { bendsOf, isClear } from '../trackside';

const track = generate({ seed: 'MIRROR7', length: 's', theme: 'quarry', gen: GENERATOR_VERSION } as Parameters<typeof generate>[0]);

describe('bends', () => {
  it('are found all round a real track, in order, each signed on its outside', () => {
    const bends = bendsOf(track);
    expect(bends.length).toBeGreaterThan(2);
    for (const [i, b] of bends.entries()) {
      expect(b.to).toBeGreaterThan(b.from);
      if (i) expect(b.from).toBeGreaterThan(bends[i - 1]!.to);
      const mid = Math.round((b.from + b.to) / 2 / track.ds) % track.n;
      expect(Math.sign(track.curvature[mid]!)).toBe(-b.outside);
    }
  });

  it("aren't cut in two by the start line", () => {
    const t = stadiumTrack({ seed: 'x', length: 's', gen: GENERATOR_VERSION } as Parameters<typeof stadiumTrack>[0]);
    // The same track started halfway round a bend has the same bends.
    const n = t.n;
    const half = Math.floor(bendsOf(t)[0]!.from / t.ds + 8);
    const turned = { ...t, curvature: Float32Array.from({ length: n }, (_, i) => t.curvature[(i + half) % n]!) };
    expect(bendsOf(turned).length).toBe(bendsOf(t).length);
  });
});

describe('isClear', () => {
  it('refuses the road, the barriers and other props, and takes open ground', () => {
    expect(isClear(track, track.pos[0]!, track.pos[2]!, 1)).toBe(false);
    const p = track.scenery[0]!;
    expect(isClear(track, p.x, p.z, 1)).toBe(false);
    expect(isClear(track, track.bounds.maxX + 300, track.bounds.maxZ + 300, 5)).toBe(true);
  });
});

describe('the canyon', () => {
  it('stands clear of the track and everything round it, all of it finite', () => {
    beginFx(THEMES.quarry, 'low', 0);
    const c = buildCanyon(track);
    const far = Math.max(...track.scenery.map((s) => Math.max(s.x - track.bounds.maxX, track.bounds.minX - s.x, s.z - track.bounds.maxZ, track.bounds.minZ - s.z)));
    let nearest = Infinity;
    c.group.traverse((o) => {
      const p = (o as { geometry?: { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } } }).geometry?.getAttribute('position');
      if (!p) return;
      for (let i = 0; i < p.count; i++) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        if (!Number.isFinite(x + y + z)) throw new Error('not a number');
        const b = track.bounds;
        nearest = Math.min(nearest, Math.max(x - b.maxX, b.minX - x, z - b.maxZ, b.minZ - z));
      }
    });
    expect(nearest).toBeGreaterThan(far + 4);
    c.dispose();
  });

  it('has a rim that joins up and never drops away', () => {
    expect(rim(0, 1.3)).toBeCloseTo(rim(Math.PI * 2, 1.3), 6);
    for (let a = 0; a < 7; a += 0.01) {
      expect(rim(a, 4.1)).toBeGreaterThanOrEqual(0.25);
      expect(rim(a, 4.1)).toBeLessThanOrEqual(1);
    }
  });
});

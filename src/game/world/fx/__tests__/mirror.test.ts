import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { mirrored } from '../mirror';

describe('mirrored', () => {
  const n = new THREE.Vector3(0.1, 1, 0.2).normalize();
  const p = new THREE.Vector3(3, 2, 1);

  it('swaps sides of the plane and comes back', () => {
    const v = new THREE.Vector3(5, 9, -4);
    const m = mirrored(v.clone(), n, p);
    const side = (a: THREE.Vector3) => a.clone().sub(p).dot(n);
    expect(side(m)).toBeCloseTo(-side(v), 6);
    expect(mirrored(m, n, p).distanceTo(v)).toBeLessThan(1e-9);
  });

  it('keeps a direction\'s length, wherever the plane is', () => {
    expect(mirrored(new THREE.Vector3(0, -3, 0), new THREE.Vector3(0, 1, 0)).toArray()).toEqual([0, 3, 0]);
  });
});

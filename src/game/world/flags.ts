import * as THREE from 'three';
import { frameAt, newFrame } from '../track/sample';
import { BARRIER_HEIGHT, BARRIER_THICK } from '../track/constants';
import { THEMES } from '../track/themes';
import type { TrackData } from '../track/types';
import { shade } from './fx/shade';

/*
 * Thin flags along the tops of the barriers, in the theme's stripe colour, blowing in the wind.
 * The low sun shines through them (shade.ts's cloth). Two draws for the lot; nothing to hit.
 */

/** Metres of track between flags (each side takes every other one), pole height, and the cloth's size */
const SPACING = 34;
const POLE = 2.7;
const CLOTH = { w: 1.5, h: 0.8 };

export interface Flags {
  group: THREE.Group;
  dispose(): void;
}

export function buildFlags(t: TrackData, shadows: boolean): Flags {
  const group = new THREE.Group();
  group.name = 'flags';
  const cloth = clothGeometry();
  const pole = new THREE.CylinderGeometry(0.035, 0.045, POLE, 6).translate(0, POLE / 2, 0);
  const clothMat = shade(new THREE.MeshStandardMaterial({ color: THEMES[t.theme].stripe, roughness: 0.9, side: THREE.DoubleSide }), 'cloth');
  const poleMat = shade(new THREE.MeshStandardMaterial({ color: 0x8d9196, roughness: 0.4, metalness: 0.7 }), 'model');
  const n = Math.max(2, Math.floor(t.lapLength / SPACING));
  const cloths = new THREE.InstancedMesh(cloth, clothMat, n);
  const poles = new THREE.InstancedMesh(pole, poleMat, n);
  const f = newFrame();
  const m = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < n; i++) {
    const s = (i * t.lapLength) / n;
    frameAt(t, s, f);
    const side = i % 2 ? 1 : -1;
    const u = side * ((t.halfWidth[Math.floor(s / t.ds) % t.n] as number) + t.verge + BARRIER_THICK / 2);
    const foot = new THREE.Vector3(f.pos.x + f.right.x * u, f.pos.y + f.right.y * u, f.pos.z + f.right.z * u);
    foot.x += f.up.x * BARRIER_HEIGHT;
    foot.y += f.up.y * BARRIER_HEIGHT;
    foot.z += f.up.z * BARRIER_HEIGHT;
    poles.setMatrixAt(i, m.compose(foot, q.identity(), one));
    // One wind for the whole track, a little different at each pole.
    q.setFromAxisAngle(up, 0.7 + Math.sin(i * 2.4) * 0.35);
    foot.y += POLE - CLOTH.h - 0.05;
    cloths.setMatrixAt(i, m.compose(foot, q, one));
  }
  for (const mesh of [cloths, poles]) {
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      cloths.dispose();
      poles.dispose();
      for (const d of [cloth, pole, clothMat, poleMat]) d.dispose();
    },
  };
}

/** A pennant from the pole (x = 0), narrowing to its free end */
function clothGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(CLOTH.w, CLOTH.h, 10, 2).translate(CLOTH.w / 2, CLOTH.h / 2, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const k = 1 - 0.75 * (p.getX(i) / CLOTH.w);
    p.setY(i, CLOTH.h / 2 + (p.getY(i) - CLOTH.h / 2) * k);
  }
  g.computeVertexNormals();
  return g;
}

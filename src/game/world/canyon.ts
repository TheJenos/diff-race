import * as THREE from 'three';
import type { TrackData } from '../track/types';
import { groundLevel } from '../track/ground';
import { THEMES } from '../track/themes';
import { shade } from './fx/shade';

/*
 * The canyon a track lies in: two rings of layered rock wall round it, well outside anything the
 * generator placed, the far one higher. Mesas and gaps come from a few waves round the ring, so
 * they join up. Nothing to hit; the fog turns them into silhouettes with distance.
 */

/** Each ring: metres outside the track's bounds, height (m), columns round it, and a phase of its own */
const RINGS = [
  { out: 120, height: 46, columns: 216, phase: 1.3 },
  { out: 290, height: 125, columns: 180, phase: 4.1 },
] as const;
/** A wall's profile: metres back from its foot, share of its height. Scree, then cliffs and ledges. */
const PROFILE = [[0, -0.02], [13, 0.2], [15, 0.46], [23, 0.5], [25, 0.78], [31, 0.81], [33, 1], [64, 1.02], [90, 0.4]] as const;
/** Pieces per ring, culled one by one (a whole number of columns each) */
const PIECES = 6;

export interface Canyon {
  group: THREE.Group;
  dispose(): void;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How high the wall stands at angle `a` (0.25..1): flat-topped mesas with gaps between */
export function rim(a: number, phase: number): number {
  const w = Math.sin(a * 3 + phase) * 0.5 + Math.sin(a * 7 + phase * 2.3) * 0.33 + Math.sin(a * 13 + phase * 5.1) * 0.17;
  return 0.25 + 0.45 * smooth(-0.45, -0.2, w) + 0.3 * smooth(0.2, 0.36, w);
}

/** The walls' buttresses and bays: metres in or out at angle `a` */
const jag = (a: number, phase: number) => Math.sin(a * 31 + phase) * 6 + Math.sin(a * 67 + phase * 3) * 3.5 + Math.sin(a * 17) * 9;

export function buildCanyon(t: TrackData): Canyon {
  const group = new THREE.Group();
  group.name = 'canyon';
  const mat = shade(new THREE.MeshStandardMaterial({ color: THEMES[t.theme].ground, roughness: 1 }), 'cliff');
  const b = t.bounds;
  const ground = groundLevel(b);
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const geometries: THREE.BufferGeometry[] = [];
  for (const ring of RINGS) {
    const hx = (b.maxX - b.minX) / 2 + ring.out;
    const hz = (b.maxZ - b.minZ) / 2 + ring.out;
    const rows = PROFILE.length;
    const point = (c: number, r: number): [number, number, number] => {
      const a = ((c % ring.columns) / ring.columns) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // A squared-off oval round the bounds' box, so the corners clear it as the sides do.
      const k = 1 / (Math.abs(cos / hx) ** 6 + Math.abs(sin / hz) ** 6) ** (1 / 6);
      const [back, up] = PROFILE[r]!;
      const wobble = r > 0 && r < rows - 1 ? Math.sin(c * 2.7 + r * 1.9) * 1.6 : 0;
      const d = k + back * (ring.height / 50) + jag(a, ring.phase) * (r ? 1 : 0.6) + wobble;
      return [cx + cos * d, ground + up * ring.height * rim(a, ring.phase) * (1 + 0.04 * Math.sin(c * 1.7) * (r > 5 ? 1 : 0)), cz + sin * d];
    };
    const per = ring.columns / PIECES;
    for (let piece = 0; piece < PIECES; piece++) {
      const pos: number[] = [];
      const index: number[] = [];
      for (let c = 0; c <= per; c++) for (let r = 0; r < rows; r++) pos.push(...point(piece * per + c, r));
      for (let c = 0; c < per; c++) {
        for (let r = 0; r < rows - 1; r++) {
          const p = c * rows + r;
          index.push(p, p + 1, p + rows, p + 1, p + rows + 1, p + rows);
        }
      }
      const shared = new THREE.BufferGeometry();
      shared.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      shared.setIndex(index);
      // Every facet its own corners, for hard edges.
      const g = shared.toNonIndexed();
      g.computeVertexNormals();
      geometries.push(g);
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  return {
    group,
    dispose() {
      for (const g of geometries) g.dispose();
      mat.dispose();
    },
  };
}

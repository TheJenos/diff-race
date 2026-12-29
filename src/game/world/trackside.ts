import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvas2d } from '../canvas';
import { BARRIER_HEIGHT, BARRIER_THICK } from '../track/constants';
import { groundLevel } from '../track/ground';
import { frameAt, newFrame } from '../track/sample';
import { PROP_RADIUS } from '../track/scenery';
import type { TrackData } from '../track/types';
import { THEMES } from '../track/themes';
import { shade } from './fx/shade';
import { reducedMotion } from '../settings';

/*
 * What stands along a track beyond the generator's own scenery: chevron boards round the outside
 * of its bends, hazard barricades with blinking lamps where they begin, and in the canyon a line
 * of telegraph poles with their wires and a few derricks. Worked out here from the track's data,
 * so the generator (and the hash every client must agree on) knows nothing of it. All of it
 * stands on or behind the barriers: nothing to hit.
 */

/** Curvature (1/m) that makes a bend worth a sign, and metres between boards round it */
const BEND = 1 / 75;
const BOARD_GAP = 9;
/** Metres of track between telegraph poles, how far outside the barrier they stand, and their height over the road */
const POLE_GAP = 44;
const POLE_OUT = 6;
const POLE_TOP = 9.5;
/** Metres of track between derricks, and how tall one is */
const DERRICK_GAP = 210;
const DERRICK_HEIGHT = 27;

export interface Bend {
  /** Where along the track it starts and ends (m; the end may run past the lap) */
  from: number;
  to: number;
  /** The side its outside is on (-1 left, 1 right) */
  outside: -1 | 1;
}

/** The track's bends sharp enough to sign, in order */
export function bendsOf(t: TrackData): Bend[] {
  const turn = (i: number) => {
    const k = t.curvature[((i % t.n) + t.n) % t.n] as number;
    return Math.abs(k) > BEND ? Math.sign(k) : 0;
  };
  const out: Bend[] = [];
  // From a straight, so a bend over the start line isn't cut in two.
  let start = 0;
  while (start < t.n && turn(start)) start++;
  for (let k = 0; k < t.n; k++) {
    const way = turn(start + k);
    if (!way) continue;
    let end = k;
    while (end + 1 < t.n && turn(start + end + 1) === way) end++;
    if ((end - k) * t.ds > 14) out.push({ from: (start + k) * t.ds, to: (start + end) * t.ds, outside: way > 0 ? -1 : 1 });
    k = end;
  }
  return out;
}

/** Whether a circle at (x, z) keeps clear of every stretch of track and of the generator's props */
export function isClear(t: TrackData, x: number, z: number, r: number): boolean {
  for (let i = 0; i < t.n; i++) {
    const reach = (t.halfWidth[i] as number) + t.verge + BARRIER_THICK + r;
    if (((t.pos[i * 3] as number) - x) ** 2 + ((t.pos[i * 3 + 2] as number) - z) ** 2 < reach * reach) return false;
  }
  return t.scenery.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > ((PROP_RADIUS[s.kind] ?? 2) * s.scale + r) ** 2);
}

export interface Trackside {
  group: THREE.Group;
  /** Blink the lamps */
  update(now: number): void;
  dispose(): void;
}

/** Vertex colours over a whole geometry, its UVs kept only where `uv` asks */
function tint(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** A strut between two points */
function strut(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number): THREE.BufferGeometry {
  const dir = b.clone().sub(a);
  const g = new THREE.BoxGeometry(r, dir.length(), r);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  return tint(g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), color);
}

/** Chevrons pointing along +u, worn: `on` over `off` */
function chevrons(on: string, off: string, count: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const { canvas, g } = canvas2d(w, h);
  g.fillStyle = off;
  g.fillRect(0, 0, w, h);
  g.fillStyle = on;
  const step = w / count;
  for (let k = -1; k <= count; k++) {
    const x = k * step;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + step / 2, 0);
    g.lineTo(x + step, h / 2);
    g.lineTo(x + step / 2, h);
    g.lineTo(x, h);
    g.lineTo(x + step / 2, h / 2);
    g.fill();
  }
  // Grime along the bottom and scuffs across, the same every time.
  const dirt = g.createLinearGradient(0, 0, 0, h);
  dirt.addColorStop(0.45, 'rgba(60,40,25,0)');
  dirt.addColorStop(1, 'rgba(60,40,25,0.5)');
  g.fillStyle = dirt;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(40,34,30,0.45)';
  for (let i = 0; i < 60; i++) g.fillRect((i * 73) % w, (i * 41) % h, 2 + ((i * 7) % 13), 1 + (i % 2));
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A tapering lattice tower on four legs, a cabin and a crown block at its top */
function derrick(): THREE.BufferGeometry {
  const g: THREE.BufferGeometry[] = [];
  const rust = 0x4a3428;
  const H = DERRICK_HEIGHT;
  const at = (k: number, y: number) => {
    const half = 3.4 - 2.4 * (y / H);
    return new THREE.Vector3((k === 0 || k === 3 ? -1 : 1) * half, y, (k < 2 ? -1 : 1) * half);
  };
  const levels = [0, 5.5, 10.5, 15, 19, 22.5, 25.2, H];
  for (let k = 0; k < 4; k++) {
    g.push(strut(at(k, 0), at(k, H), 0.26, rust));
    for (let l = 1; l < levels.length; l++) {
      const [lo, hi] = [levels[l - 1]!, levels[l]!];
      g.push(strut(at(k, hi), at((k + 1) % 4, hi), 0.14, rust), strut(at(k, lo), at((k + 1) % 4, hi), 0.1, rust), strut(at((k + 1) % 4, lo), at(k, hi), 0.1, rust));
    }
  }
  g.push(box(2.6, 0.3, 2.6, 0, H, 0, 0x2a2421), box(1.4, 1.3, 1.4, 0, H + 0.8, 0, 0x3a2f28), box(3.4, 2.4, 2.6, 0, 1.4, 0, 0x55402f));
  g.push(tint(new THREE.CylinderGeometry(0.16, 0.16, H, 6).translate(0, H / 2, 0), 0x2a2421));
  return mergeGeometries(g);
}

export function buildTrackside(t: TrackData, shadows: boolean): Trackside {
  const palette = THEMES[t.theme];
  const group = new THREE.Group();
  group.name = 'trackside';
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(o: T): T => {
    trash.push(o);
    return o;
  };
  const f = newFrame();
  const ground = groundLevel(t.bounds);
  const edgeAt = (s: number) => {
    frameAt(t, s, f);
    return f.halfWidth + t.verge;
  };
  /** The point `u` across and `h` up at the frame last asked for */
  const point = (u: number, h: number) => new THREE.Vector3(f.pos.x + f.right.x * u + f.up.x * h, f.pos.y + f.right.y * u + f.up.y * h, f.pos.z + f.right.z * u + f.up.z * h);
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  /** Turned so its -z looks along (x, z) */
  const facing = (x: number, z: number) => new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(-x, -z));
  const instances = (geo: THREE.BufferGeometry, mat: THREE.Material, at: THREE.Matrix4[], cast = shadows) => {
    if (!at.length) return;
    const mesh = keep(new THREE.InstancedMesh(geo, mat, at.length));
    at.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  const plain = shade(keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.3 })), 'model');
  const board = (map: THREE.Texture) => shade(keep(new THREE.MeshStandardMaterial({ map: keep(map), roughness: 0.6, metalness: 0.1 })), 'model');

  // Round the outside of each bend, boards on the barrier facing whoever's coming; at its start, a barricade.
  const bends = bendsOf(t);
  const signs: Record<'left' | 'right', THREE.Matrix4[]> = { left: [], right: [] };
  const posts: THREE.Matrix4[] = [];
  const barricades: Record<'left' | 'right', THREE.Matrix4[]> = { left: [], right: [] };
  for (const b of bends) {
    const way = b.outside < 0 ? 'right' : 'left';
    for (let s = b.from; s <= b.to; s += BOARD_GAP) {
      const e = edgeAt(s);
      const at = point(b.outside * (e + BARRIER_THICK * 0.6), BARRIER_HEIGHT);
      // Half back down the road, half across it.
      const q = facing(-f.fwd.x - f.right.x * b.outside * 0.9, -f.fwd.z - f.right.z * b.outside * 0.9);
      const m = new THREE.Matrix4().compose(at, q, one);
      signs[way].push(m);
      posts.push(m);
    }
    const e = edgeAt(b.from - 16);
    const at = point(b.outside * (e + BARRIER_THICK + 1.5), BARRIER_HEIGHT - 0.1);
    barricades[way].push(new THREE.Matrix4().compose(at, facing(-f.fwd.x - f.right.x * b.outside * 0.25, -f.fwd.z - f.right.z * b.outside * 0.25), one));
  }
  /** A board's face, seen from in front (its -z side): the chevrons run to the viewer's right, or left */
  const face = (w: number, h: number, y: number, z: number, right: boolean) => {
    const g = new THREE.PlaneGeometry(w, h).rotateY(Math.PI).translate(0, y, z);
    if (!right) {
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    }
    return keep(g);
  };
  const signMat = board(chevrons('#b3231a', '#d9d4c8', 3));
  const hazardMat = board(chevrons('#d99a14', '#17171a', 4));
  const lampMat = keep(new THREE.MeshStandardMaterial({ color: 0x3a1c04, emissive: 0xffa030, emissiveIntensity: 3 }));
  const signBack = keep(mergeGeometries([box(1.5, 0.8, 0.05, 0, 0.75, 0.03, 0x4b4a48), box(0.07, 0.8, 0.07, -0.5, 0.3, 0.08, 0x3b3a39), box(0.07, 0.8, 0.07, 0.5, 0.3, 0.08, 0x3b3a39)]));
  const barricadeBack = keep(mergeGeometries([
    box(3.4, 0.85, 0.1, 0, 0.75, 0.06, 0x232326), box(3.5, 0.08, 0.16, 0, 1.2, 0.06, 0x55585c), box(3.5, 0.08, 0.16, 0, 0.3, 0.06, 0x55585c),
    ...[-1.45, 1.45].flatMap((x) => [box(0.12, 4.2, 0.12, x, -0.8, 0.16, 0x3b3a39), box(0.24, 0.12, 0.2, x * 0.8, 1.29, 0.06, 0x232326)]),
  ]));
  const lamps = keep(mergeGeometries([-1.16, 1.16].map((x) => new THREE.CylinderGeometry(0.09, 0.11, 0.2, 8).translate(x, 1.44, 0.06))));
  for (const way of ['left', 'right'] as const) {
    instances(face(1.5, 0.8, 0.75, 0, way === 'right'), signMat, signs[way], false);
    instances(face(3.4, 0.85, 0.75, 0, way === 'right'), hazardMat, barricades[way], false);
  }
  const all = [...barricades.left, ...barricades.right];
  instances(signBack, plain, posts);
  instances(barricadeBack, plain, all);
  instances(lamps, lampMat, all, false);

  if (palette.canyon) {
    // Poles down one side of the road, their wires sagging from each to the next.
    const poles: THREE.Matrix4[] = [];
    const wire: number[] = [];
    const n = Math.floor(t.lapLength / POLE_GAP);
    const height = POLE_TOP + 6;
    const tops: (THREE.Vector3[] | null)[] = Array.from({ length: n }, (_, i) => {
      const e = edgeAt((i * t.lapLength) / n);
      const foot = point(-(e + BARRIER_THICK + POLE_OUT), 0);
      if (!isClear(t, foot.x, foot.z, 0.8)) return null;
      const q = facing(f.fwd.x, f.fwd.z).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.sin(i * 5.3) * 0.035));
      const m = new THREE.Matrix4().compose(foot.setY(foot.y + POLE_TOP - height), q, one);
      poles.push(m);
      return [-1.1, 0, 1.1].map((x) => new THREE.Vector3(x, height - 0.42, 0).applyMatrix4(m));
    });
    tops.forEach((a, i) => {
      const b = tops[(i + 1) % n];
      if (!a || !b) return;
      const sag = a[0]!.distanceTo(b[0]!) * 0.035;
      for (let w = 0; w < 3; w++) {
        let last = a[w]!;
        for (let k = 1; k <= 8; k++) {
          const at = a[w]!.clone().lerp(b[w]!, k / 8);
          at.y -= sag * 4 * (k / 8) * (1 - k / 8);
          wire.push(...last.toArray(), ...at.toArray());
          last = at;
        }
      }
    });
    const wood = 0x3a2a20;
    instances(keep(mergeGeometries([
      tint(new THREE.CylinderGeometry(0.11, 0.17, height, 7).translate(0, height / 2, 0), wood),
      box(2.6, 0.14, 0.14, 0, height - 0.6, 0, wood), box(1.7, 0.12, 0.12, 0, height - 1.5, 0, wood),
      ...[-1.1, 0, 1.1].map((x) => tint(new THREE.CylinderGeometry(0.05, 0.06, 0.16, 6).translate(x, height - 0.46, 0), 0x8a9a94)),
    ])), plain, poles);
    const lines = new THREE.LineSegments(keep(new THREE.BufferGeometry()), keep(new THREE.LineBasicMaterial({ color: 0x120c0a })));
    lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    lines.matrixAutoUpdate = false;
    group.add(lines);

    // Derricks further off, each at the first clear spot of a few.
    const derricks: THREE.Matrix4[] = [];
    for (let s = DERRICK_GAP / 2; s < t.lapLength; s += DERRICK_GAP) {
      for (const [side, out] of [[1, 34], [-1, 38], [1, 58], [-1, 62], [1, 82]] as const) {
        const e = edgeAt(s);
        const foot = point(side * (e + out), 0).setY(ground - 0.2);
        if (!isClear(t, foot.x, foot.z, 6)) continue;
        derricks.push(new THREE.Matrix4().compose(foot, facing(Math.sin(s), Math.cos(s)), one));
        break;
      }
    }
    instances(keep(derrick()), plain, derricks);
    const beacon = keep(new THREE.SphereGeometry(0.28, 8, 6).translate(0, DERRICK_HEIGHT + 1.8, 0));
    instances(beacon, keep(new THREE.MeshStandardMaterial({ color: 0x200000, emissive: 0xff2a14, emissiveIntensity: 3 })), derricks, false);
  }

  return {
    group,
    update(now) {
      // Steady for players who've asked for less motion.
      lampMat.emissiveIntensity = reducedMotion() || Math.sin(now * 5) > -0.2 ? 3.4 : 0.25;
    },
    dispose() {
      for (const o of trash) o.dispose();
    },
  };
}

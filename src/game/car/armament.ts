import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvas2d } from '../canvas';

/*
 * What's bolted onto a car above low quality: a pair of gatling guns on the turret with their
 * ammunition belts, exhaust stacks, bumpers with a tow chain, sill armour, a missile pod, and
 * plates with the car's racing number. All looks: the hitbox, the guns' height and where shots
 * start don't know about any of it.
 *
 * Every edge of a plate is cut at an angle and coloured as bare steel: worn first, and what the
 * light catches. Colours are per vertex, so a car's hardware is one draw.
 */

/** Where a body ends (car space, params.ts): what the hardware is bolted to */
export interface BodyFrame {
  front: number;
  rear: number;
  halfWidth: number;
  roof: number;
}

const GUNMETAL = 0x34373b;
const STEEL = 0x5c6066;
const BARE = 0xa9adb2;
const BLACK = 0x17181a;
const BRASS = 0xd9a62e;
const RUBBER = 0x101011;

/** How far out each gatling sits from the turret's middle, and how far forward its muzzle is (m) */
export const GUN_X = 0.46;
export const GUN_TIP = 1.1;

type V = readonly [number, number, number];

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

/** A box with every edge cut off `cut` metres in, the cuts in `edge`'s colour */
export function plate(w: number, h: number, d: number, color: number, cut = 0.015, edge = BARE): THREE.BufferGeometry {
  const half: V = [w / 2, h / 2, d / 2];
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const face = (pts: V[], c: THREE.Color) => {
    e1.set(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1], pts[1]![2] - pts[0]![2]);
    e2.set(pts[2]![0] - pts[0]![0], pts[2]![1] - pts[0]![1], pts[2]![2] - pts[0]![2]);
    n.crossVectors(e1, e2).normalize();
    // The box is round its own middle: a face looking inward is wound the wrong way.
    const out = n.x * pts[0]![0] + n.y * pts[0]![1] + n.z * pts[0]![2] > 0;
    if (!out) n.negate();
    for (let k = 1; k < pts.length - 1; k++) {
      for (const p of out ? [pts[0]!, pts[k]!, pts[k + 1]!] : [pts[0]!, pts[k + 1]!, pts[k]!]) {
        pos.push(...p);
        nor.push(n.x, n.y, n.z);
        col.push(c.r, c.g, c.b);
      }
    }
  };
  /** The point of the corner with signs `s` that lies on the face across `axis` */
  const at = (s: V, axis: number): V => [0, 1, 2].map((k) => s[k]! * (half[k]! - (k === axis ? 0 : cut))) as unknown as V;
  const main = new THREE.Color(color);
  const worn = new THREE.Color(edge);
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3;
    const c = (a + 2) % 3;
    const sign = (sa: number, sb: number, sc: number): V => {
      const s = [0, 0, 0];
      s[a] = sa; s[b] = sb; s[c] = sc;
      return s as unknown as V;
    };
    for (const s of [-1, 1]) {
      face([at(sign(s, -1, -1), a), at(sign(s, 1, -1), a), at(sign(s, 1, 1), a), at(sign(s, -1, 1), a)], main);
      // The edges running along c, between the faces across a and b.
      for (const u of [-1, 1]) face([at(sign(s, u, -1), a), at(sign(s, u, 1), a), at(sign(s, u, 1), b), at(sign(s, u, -1), b)], worn);
    }
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) face([at([x, y, z], 0), at([x, y, z], 1), at([x, y, z], 2)], worn);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A tube between two points */
function tube(a: V, b: V, r: number, color: number, seg = 8, r2 = r): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const g = new THREE.CylinderGeometry(r2, r, dir.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return tint(g, color);
}

const bolt = (x: number, y: number, z: number, axis: 'x' | 'z') => {
  const g = new THREE.CylinderGeometry(0.014, 0.017, 0.016, 6);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else g.rotateX(Math.PI / 2);
  return tint(g.translate(x, y, z), BARE);
};

/** Links along a sagging line from a to b, each turned a quarter from the last */
function chain(a: V, b: V, sag: number, links: number): THREE.BufferGeometry[] {
  return Array.from({ length: links }, (_, i) => {
    const t = (i + 0.5) / links;
    const g = new THREE.TorusGeometry(0.026, 0.008, 4, 7).scale(1.5, 1, 1);
    if (i % 2) g.rotateX(Math.PI / 2);
    g.rotateZ(Math.atan2(-sag * 4 * (1 - 2 * t), b[0] - a[0]));
    return tint(g.translate(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t), STEEL);
  });
}

/** Everything fixed to the body, in one piece */
function hardware(f: BodyFrame): THREE.BufferGeometry {
  const g: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // Exhaust stacks up behind the cab, in ringed heat shields, with a slanted black mouth.
    const x = s * Math.min(0.74, f.halfWidth * 0.76);
    const top = f.roof + 0.2;
    g.push(tube([x, 0.16, 1.12], [x, top, 1.12], 0.05, STEEL, 10));
    g.push(tube([x, 0.3, 1.12], [x, top - 0.2, 1.12], 0.078, GUNMETAL, 12));
    for (let y = 0.34; y < top - 0.2; y += 0.085) g.push(tube([x, y, 1.12], [x, y + 0.022, 1.12], 0.088, BARE, 12));
    g.push(tube([x, top, 1.12], [x, top + 0.09, 1.16], 0.052, BLACK, 10, 0.06));
    // Sill armour between the wheels: three bolted plates, held off the body by brackets.
    const out = s * (f.halfWidth + 0.03);
    for (const z of [-0.56, 0, 0.56]) {
      g.push(plate(0.045, 0.24, 0.52, GUNMETAL).rotateZ(s * 0.16).translate(out, -0.29, z));
      for (const bz of [-0.2, 0.2]) g.push(bolt(out + s * 0.04, -0.22, z + bz, 'x'), bolt(out + s * 0.012, -0.36, z + bz, 'x'));
      g.push(tube([out, -0.29, z], [s * (f.halfWidth - 0.35), -0.33, z], 0.022, BLACK, 6));
    }
    // The rear bumper's ends, bent forward, and its brackets.
    g.push(plate(0.12, 0.2, 0.34, GUNMETAL).rotateY(s * 0.35).translate(s * 0.93, -0.3, f.rear - 0.06));
    g.push(tube([s * 0.5, -0.3, f.rear + 0.06], [s * 0.5, -0.3, f.rear - 0.4], 0.035, BLACK, 6));
    // Tow hooks for the chain.
    g.push(tint(new THREE.TorusGeometry(0.045, 0.016, 5, 10).translate(s * 0.46, -0.42, f.rear + 0.13), BARE));
    // The bull bar's uprights.
    g.push(tube([s * 0.42, -0.36, f.front - 0.1], [s * 0.36, 0.06, f.front - 0.05], 0.03, GUNMETAL));
    g.push(tube([s * 0.42, -0.34, f.front - 0.1], [s * 0.42, -0.34, f.front + 0.4], 0.03, BLACK, 6));
    g.push(tube([s * 0.42, -0.36, f.front - 0.1], [s * 0.84, -0.32, f.front + 0.12], 0.034, GUNMETAL));
  }
  g.push(plate(1.72, 0.2, 0.11, GUNMETAL).translate(0, -0.3, f.rear + 0.07));
  for (let k = -3; k <= 3; k++) g.push(bolt(k * 0.25, -0.24, f.rear + 0.13, 'z'), bolt(k * 0.25, -0.36, f.rear + 0.13, 'z'));
  g.push(...chain([-0.46, -0.44, f.rear + 0.14], [0.46, -0.44, f.rear + 0.14], 0.1, 19));
  g.push(tube([-0.42, -0.36, f.front - 0.1], [0.42, -0.36, f.front - 0.1], 0.034, GUNMETAL));
  g.push(tube([-0.36, 0.06, f.front - 0.05], [0.36, 0.06, f.front - 0.05], 0.03, GUNMETAL));
  // What the tail's number plate is bolted to.
  g.push(plate(0.7, 0.3, 0.05, BLACK).translate(0, -0.03, f.rear + 0.04));
  return mergeGeometries(g);
}

/** A gun's fixed parts: housing, clamps, motor and the armoured feed box between the two */
function cradle(): THREE.BufferGeometry {
  const g: THREE.BufferGeometry[] = [
    plate(0.36, 0.2, 0.5, GUNMETAL, 0.025).translate(0, 0, 0.04),
    plate(0.24, 0.07, 0.3, STEEL).translate(0, 0.13, 0.08),
    tube([-GUN_X, -0.02, 0.02], [GUN_X, -0.02, 0.02], 0.045, STEEL),
    // A sight between the guns: hooded, with a glass eye.
    plate(0.12, 0.1, 0.16, BLACK).translate(0, 0.1, -0.2),
    tint(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10).rotateX(Math.PI / 2).translate(0, 0.1, -0.29), 0x8a2010),
  ];
  for (const s of [-1, 1]) {
    const x = s * GUN_X;
    g.push(tube([x, 0, 0.26], [x, 0, -0.2], 0.105, GUNMETAL, 14));
    g.push(tube([x, 0, 0.36], [x, 0, 0.26], 0.07, BLACK, 10));
    for (const z of [0.2, 0.02, -0.16]) g.push(tube([x, 0, z], [x, 0, z - 0.035], 0.116, STEEL, 14));
    g.push(plate(0.07, 0.16, 0.22, STEEL).translate(x, -0.12, 0.02));
    // The belt: rounds side by side, sagging from the feed box to the breech.
    for (let i = 0; i < 9; i++) {
      const t = (i + 0.5) / 9;
      const bx = s * (0.17 + (GUN_X - 0.24) * t);
      const by = 0.05 + 0.075 * Math.sin(t * Math.PI);
      g.push(tube([bx, by, -0.1], [bx, by, 0.05], 0.013, i % 3 === 2 ? BLACK : BRASS, 5), tube([bx, by, -0.1], [bx, by, -0.15], 0.012, 0xa85a20, 5, 0.003));
    }
  }
  return mergeGeometries(g);
}

/** The part of a gatling that turns: six barrels in two spacer rings, about its own axis */
function rotor(): THREE.BufferGeometry {
  const g: THREE.BufferGeometry[] = [tube([0, 0, -0.18], [0, 0, -0.8], 0.022, BLACK, 6)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * 0.062;
    const y = Math.sin(a) * 0.062;
    g.push(tube([x, y, -0.18], [x, y, -GUN_TIP], 0.02, STEEL, 6), tube([x, y, -GUN_TIP], [x, y, -GUN_TIP - 0.004], 0.013, RUBBER, 6));
  }
  for (const z of [-0.36, -0.7, -1.02]) g.push(tube([0, 0, z], [0, 0, z - 0.03], 0.092, z < -1 ? BARE : GUNMETAL, 12));
  return mergeGeometries(g);
}

/** A two-by-two missile pod for the rear deck, tilted up a little; origin at the foot of its rams */
function pod(): THREE.BufferGeometry {
  const g: THREE.BufferGeometry[] = [plate(0.56, 0.34, 0.74, GUNMETAL, 0.025).translate(0, 0.38, 0)];
  for (const x of [-0.13, 0.13]) {
    for (const y of [0.3, 0.46]) {
      g.push(tube([x, y, -0.36], [x, y, -0.39], 0.068, BARE, 12), tube([x, y, -0.37], [x, y, -0.4], 0.054, BLACK, 12));
      g.push(tube([x, y, -0.39], [x, y, -0.47], 0.042, 0xb8301a, 10, 0.004));
      g.push(tube([x, y, 0.36], [x, y, 0.385], 0.068, BARE, 12), tube([x, y, 0.38], [x, y, 0.39], 0.054, BLACK, 12));
    }
  }
  for (const s of [-1, 1]) {
    g.push(tube([s * 0.2, 0, 0.1], [s * 0.2, 0.25, 0.02], 0.028, BARE, 8), tube([s * 0.2, -0.1, 0.12], [s * 0.2, 0.08, 0.075], 0.042, BLACK, 8));
    g.push(plate(0.02, 0.24, 0.5, 0xc99a1e, 0.01, BLACK).translate(s * 0.29, 0.38, 0));
  }
  return mergeGeometries(g).rotateX(0.1);
}

/** The flash at a muzzle: petals of flame, white at the root and gone at their tips (drawn additively) */
function flash(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  // Bright down the middle, dark at the sides and the tip, where drawing it additively leaves nothing.
  const petal = (dir: THREE.Vector3, side: THREE.Vector3, long: number, wide: number) => {
    const mid = dir.clone().multiplyScalar(long * 0.35);
    const tip = dir.clone().multiplyScalar(long);
    for (const w of [wide, -wide]) {
      const edge = mid.clone().addScaledVector(side, w);
      pos.push(0, 0, 0, ...mid.toArray(), ...edge.toArray(), ...mid.toArray(), ...tip.toArray(), ...edge.toArray());
      col.push(1, 0.9, 0.65, 1, 0.55, 0.16, 0.02, 0, 0, 1, 0.55, 0.16, 0.05, 0.01, 0, 0.02, 0, 0);
    }
  };
  const side = new THREE.Vector3();
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const out = new THREE.Vector3(Math.cos(a), Math.sin(a), -0.35 - 0.5 * ((i * 7) % 5) / 4).normalize();
    petal(out, side.set(-Math.sin(a), Math.cos(a), 0), 0.2 + 0.26 * ((i * 3) % 4) / 3, 0.055);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    petal(new THREE.Vector3(0, 0, -1), side.set(Math.cos(a), Math.sin(a), 0), 0.95, 0.15);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** The plates a car's number is painted on: the tail and both doors, all showing the whole picture */
function numberPlates(f: BodyFrame): THREE.BufferGeometry {
  const door = () => new THREE.PlaneGeometry(0.62, 0.31);
  return mergeGeometries([
    new THREE.PlaneGeometry(0.64, 0.25).translate(0, -0.03, f.rear + 0.07),
    door().rotateY(Math.PI / 2).translate(f.halfWidth + 0.045, 0.02, 0.05),
    door().rotateY(-Math.PI / 2).translate(-f.halfWidth - 0.045, 0.02, 0.05),
  ]);
}

let common: { cradle: THREE.BufferGeometry; rotor: THREE.BufferGeometry; pod: THREE.BufferGeometry; flash: THREE.BufferGeometry } | null = null;
const fitted = new Map<string, { hardware: THREE.BufferGeometry; numbers: THREE.BufferGeometry }>();

/** The hardware for a body: its shared parts, and those cut to its size (built once per body) */
export function armament(f: BodyFrame) {
  common ??= { cradle: cradle(), rotor: rotor(), pod: pod(), flash: flash() };
  const key = [f.front, f.rear, f.halfWidth, f.roof].map((v) => v.toFixed(3)).join('|');
  let own = fitted.get(key);
  if (!own) fitted.set(key, own = { hardware: hardware(f), numbers: numberPlates(f) });
  return { ...common, ...own };
}

/** A car's racing number, 10 to 99, from its paint: the same on every client */
export const racingNumber = (paint: number): number => 10 + ((Math.imul(paint ^ 0x5bd1e995, 0x9e3779b1) >>> 0) >>> 9) % 90;

/** The number, stencilled over hazard stripes on the car's own colour, and scuffed */
export function numberPicture(paint: number, stripe: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const { canvas, g } = canvas2d(w, h);
  const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  g.fillStyle = css(paint);
  g.fillRect(0, 0, w, h);
  g.fillStyle = css(stripe);
  for (const x0 of [0, w - 46]) {
    g.save();
    g.beginPath();
    g.rect(x0, 0, 46, h);
    g.clip();
    for (let k = -2; k < 8; k++) {
      g.beginPath();
      g.moveTo(x0, k * 34);
      g.lineTo(x0 + 46, k * 34 - 30);
      g.lineTo(x0 + 46, k * 34 - 13);
      g.lineTo(x0, k * 34 + 17);
      g.fill();
    }
    g.restore();
  }
  const text = String(racingNumber(paint));
  g.font = '900 108px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 9;
  g.strokeStyle = '#121212';
  g.strokeText(text, w / 2, h / 2 + 6);
  g.fillStyle = '#ece7da';
  g.fillText(text, w / 2, h / 2 + 6);
  // A stencil's bridges.
  g.fillStyle = css(paint);
  g.fillRect(50, h / 2 - 2, w - 100, 5);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

import * as THREE from 'three';
import { fbm, noise } from '../../textures';

/*
 * The two small tiling textures the shaders in glsl.ts draw everything from, made once out of the
 * same value noise as the procedural textures: a set of plain noises, and a relief (its normal,
 * roughness and occlusion) for whatever has no maps of its own, and for ripples.
 */

const SIZE = 256;

/** 0..1 evenly spread: each value's rank, so "the top 30%" of the noise covers 30% of the ground */
export function spreadEvenly(values: Float32Array): Float32Array {
  const order = Array.from(values.keys()).sort((a, b) => values[a]! - values[b]!);
  const out = new Float32Array(values.length);
  order.forEach((i, rank) => { out[i] = rank / (values.length - 1); });
  return out;
}

const field = (size: number, fn: (u: number, v: number) => number) =>
  Float32Array.from({ length: size * size }, (_, i) => fn((i % size) / size, Math.floor(i / size) / size));

/**
 * How near a point is to the edge between two cells of a scatter of points (1 on it, 0 in the
 * middle of a cell), `cells` a side, tileable: the net that rippled water focuses light into.
 */
export function cellEdge(u: number, v: number, cells: number): number {
  const x = u * cells;
  const y = v * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  let first = 9;
  let second = 9;
  for (let j = cy - 2; j <= cy + 2; j++) {
    for (let i = cx - 2; i <= cx + 2; i++) {
      const px = i + noise(wrap(i) + 17, wrap(j) + 5, 256);
      const py = j + noise(wrap(i) + 71, wrap(j) + 113, 256);
      const d = Math.hypot(px - x, py - y);
      if (d < first) {
        second = first;
        first = d;
      } else if (d < second) second = d;
    }
  }
  return 1 - Math.min(1, second - first);
}

/** Broad noise in red and green (evenly spread), fine in blue, cell edges in alpha */
export function noiseData(size = SIZE): Uint8Array {
  const channels = [
    spreadEvenly(field(size, (u, v) => fbm(u * 4, v * 4, 4, 5))),
    spreadEvenly(field(size, (u, v) => fbm(u * 5 + 90, v * 5 + 40, 5, 4))),
    field(size, (u, v) => noise(u * 64, v * 64, 64)),
    field(size, (u, v) => cellEdge(u, v, 8)),
  ];
  const data = new Uint8Array(size * size * 4);
  channels.forEach((c, k) => c.forEach((x, i) => { data[i * 4 + k] = Math.round(x * 255); }));
  return data;
}

/** A pitted, scuffed surface: its normal's tilt in red and green, roughness in blue, occlusion in alpha */
export function detailData(size = SIZE): Uint8Array {
  const height = field(size, (u, v) => {
    const pits = noise(u * 32, v * 32, 32);
    return fbm(u * 8, v * 8, 8, 5) - Math.max(0, pits - 0.85) * 0.35;
  });
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)));
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 5;
      const dy = (at(x, y - 1) - at(x, y + 1)) * 5;
      const l = Math.hypot(dx, dy, 1);
      // Lower than what's around it: less light gets in.
      const around = (at(x - 5, y) + at(x + 5, y) + at(x, y - 5) + at(x, y + 5)) / 4;
      const h = at(x, y);
      data.set([byte(dx / l * 0.5 + 0.5), byte(dy / l * 0.5 + 0.5), byte(1.1 - h), byte(1 - Math.max(0, around - h) * 5)], (y * size + x) * 4);
    }
  }
  return data;
}

function tiling(data: Uint8Array): THREE.DataTexture {
  const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, SIZE, SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let made: { noise: THREE.DataTexture; detail: THREE.DataTexture } | null = null;

export const fxTextures = () => (made ??= { noise: tiling(noiseData()), detail: tiling(detailData()) });

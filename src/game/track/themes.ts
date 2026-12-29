import type { ThemeId } from './spec';

/*
 * How each theme looks: the Death Race circuits are industrial ruins, each with its own light.
 * Pure data (colours as 0xRRGGBB numbers), shared by the renderer and the lobby previews.
 */

export interface ThemePalette {
  name: string;
  /** Sky gradient: overhead and at the horizon */
  skyTop: number;
  skyHorizon: number;
  fog: number;
  /** Fog end distance on high quality (m); lower tiers shorten it */
  fogFar: number;
  sun: number;
  sunIntensity: number;
  /** Direction the sunlight comes from (toward the sun), roughly normalised */
  sunDir: { x: number; y: number; z: number };
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Tints over the neutral procedural textures */
  road: number;
  verge: number;
  ground: number;
  barrier: number;
  /** Hazard stripes along the barrier tops */
  stripe: number;
  /** Night: floodlights and glowing fires matter */
  night: boolean;
  /** Share of the road under puddles, and of the ground under standing water (0..1) */
  puddles: number;
  pools: number;
  /** The colour deep water takes on */
  water: number;
  /** How thick the mist lies (per metre, where it's thickest) */
  mist: number;
  /** Light that catches the edges of cars and props */
  rim: number;
  /** The dust the cars trail, as it shows on screen, and how much of it lies on the road (0..1) */
  dust: number;
  dustiness: number;
  /** Dark broken cloud overhead, lit from below by a low sun (0: just thin high cloud .. 1) */
  storm: number;
  /** Canyon walls round the horizon, telegraph poles and derricks along the road */
  canyon: boolean;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  docks: {
    name: 'Terminal Docks',
    skyTop: 0x3d4a5a, skyHorizon: 0xc39a72, fog: 0x8f8476, fogFar: 520,
    sun: 0xffd2a0, sunIntensity: 2.4, sunDir: { x: -0.55, y: 0.42, z: -0.72 },
    hemiSky: 0xb4c4d8, hemiGround: 0x5a4c3c, hemiIntensity: 1.7,
    road: 0x6e6e70, verge: 0x8a7a64, ground: 0x6b6152, barrier: 0xb8b4ab, stripe: 0xf2b21b,
    night: false, puddles: 0.3, pools: 0.46, water: 0x3f7f78, mist: 0.024, rim: 0xffc890,
    dust: 0x7d7468, dustiness: 0.22, storm: 0, canyon: false,
  },
  // Dusk in a red canyon: the sun low behind everything, a dark sky over a burning horizon.
  quarry: {
    name: 'Red Quarry',
    skyTop: 0x56698a, skyHorizon: 0xffae66, fog: 0x96583c, fogFar: 640,
    sun: 0xffa45c, sunIntensity: 3.4, sunDir: { x: 0.5, y: 0.24, z: -0.83 },
    hemiSky: 0x9aa4c8, hemiGround: 0x8a4a2a, hemiIntensity: 1.75,
    road: 0x7a6a5e, verge: 0xb06c42, ground: 0xa8603a, barrier: 0xc9bcae, stripe: 0xf0b01c,
    night: false, puddles: 0.07, pools: 0.2, water: 0x4a8a80, mist: 0.006, rim: 0xc87840,
    dust: 0xb0683c, dustiness: 1, storm: 1, canyon: true,
  },
  foundry: {
    name: 'Black Foundry',
    skyTop: 0x07080d, skyHorizon: 0x3b2018, fog: 0x1e140f, fogFar: 380,
    sun: 0x9fb4ff, sunIntensity: 0.9, sunDir: { x: 0.3, y: 0.6, z: 0.7 },
    hemiSky: 0x4a5478, hemiGround: 0x3a1c0c, hemiIntensity: 1.1,
    road: 0x5a5a5e, verge: 0x4a3a30, ground: 0x2e241e, barrier: 0x8d8a85, stripe: 0xff8a1a,
    night: true, puddles: 0.34, pools: 0.42, water: 0x3a4a34, mist: 0.026, rim: 0x8fa8ff,
    dust: 0x3d3632, dustiness: 0.3, storm: 0, canyon: false,
  },
};

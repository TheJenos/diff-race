import * as THREE from 'three';
import type { ThemePalette } from '../../track/themes';
import type { Quality } from '../../settings';
import { COAT, FINISH, LIB, LIGHT, NORMAL, OCCLUDE, RIM, SOFT_SHADOW, SURFACE } from './glsl';
import { fxTextures } from './noise';

/*
 * The race's surface and air effects, added to three's own standard materials: wet road, pools
 * with caustics, weathered props, contact occlusion, soft sun shadows, rim light, light through
 * cloth and drifting mist. `shade(material, role)` patches a material for what it's on.
 *
 * One race draws at a time, so its light, water and mist are one set of uniforms here, shared by
 * every shaded material (beginFx sets them for a theme, and says how much to draw). Low quality
 * and the menus' scenes shade nothing: shade() leaves their materials exactly as they are.
 */

export type FxLevel = 'off' | 'medium' | 'high';
export const fxLevelFor = (q: Quality): FxLevel => (q === 'low' ? 'off' : q);

/** What a material is on */
export type Role = 'road' | 'verge' | 'ground' | 'barrier' | 'skirt' | 'prop' | 'model' | 'car' | 'metal' | 'steel' | 'cliff' | 'cloth';

/** Cars that shade the road under them, and lamps that glow in the mist */
export const MAX_CARS = 8;
export const MAX_LAMPS = 5;
/** Drawn by the race's camera, never in the mirror: what lies in the road's plane, and name tags */
export const UNMIRRORED = 1;

const vec4s = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());

/** Shared by reference with every shaded material */
export const fx = {
  fxTime: { value: 0 },
  fxNoise: { value: null as THREE.Texture | null },
  fxDetail: { value: null as THREE.Texture | null },
  fxSunDir: { value: new THREE.Vector3(0, 1, 0) },
  fxSunDisplay: { value: new THREE.Color() },
  fxSkyTop: { value: new THREE.Color() },
  fxSkyHorizon: { value: new THREE.Color() },
  fxMistDisplay: { value: new THREE.Color() },
  fxMist: { value: new THREE.Vector4(0, 6, 0, 150) },
  fxRim: { value: new THREE.Color() },
  fxWet: { value: new THREE.Vector4() },
  fxAbsorb: { value: new THREE.Vector3() },
  fxScatter: { value: new THREE.Color() },
  fxSand: { value: new THREE.Vector4() },
  fxStorm: { value: 0 },
  fxShadow: { value: new THREE.Vector2(1 / 90, 1 / 399) },
  fxLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3(0, -1000, 0)) },
  fxCars: { value: vec4s(MAX_CARS) },
  fxCarAxis: { value: vec4s(MAX_CARS) },
  fxMirror: { value: null as THREE.Texture | null },
  fxMirrorMatrix: { value: new THREE.Matrix4() },
  fxMirrorOn: { value: 0 },
};

let level: FxLevel = 'off';
let night = false;

/** Whether the race under way is shaded at all */
export const fxOn = (): boolean => level !== 'off';

/** What the race about to start draws with. `ground`: the height the pools stand at. */
export function beginFx(p: ThemePalette, quality: Quality, ground: number): FxLevel {
  level = fxLevelFor(quality);
  night = p.night;
  if (level === 'off') return level;
  const t = fxTextures();
  fx.fxNoise.value = t.noise;
  fx.fxDetail.value = t.detail;
  fx.fxSunDir.value.set(p.sunDir.x, p.sunDir.y, p.sunDir.z).normalize();
  // As they show on screen: three's colours are linear, so these are turned back.
  new THREE.Color(p.sun).getRGB(fx.fxSunDisplay.value, THREE.SRGBColorSpace);
  new THREE.Color(p.fog).getRGB(fx.fxMistDisplay.value, THREE.SRGBColorSpace);
  // The sky dome has always put its linear colours straight on the screen: the themes are tuned to it.
  fx.fxSkyTop.value.set(p.skyTop);
  fx.fxSkyHorizon.value.set(p.skyHorizon);
  fx.fxRim.value.set(p.rim);
  fx.fxMist.value.set(p.mist, 7, ground, 150);
  fx.fxWet.value.set(p.puddles, p.pools, ground, p.night ? 0.25 : 1);
  // What the water soaks up is what it isn't tinted.
  const water = new THREE.Color(p.water);
  fx.fxAbsorb.value.set(1 - water.r, 1 - water.g, 1 - water.b).multiplyScalar(1.5);
  fx.fxScatter.value.copy(water).multiplyScalar(0.5);
  const sand = new THREE.Color(p.dust);
  fx.fxSand.value.set(sand.r, sand.g, sand.b, p.dustiness);
  fx.fxStorm.value = p.storm;
  for (const c of fx.fxCars.value) c.w = 0;
  for (const l of fx.fxLamps.value) l.set(0, -1000, 0);
  fx.fxMirrorOn.value = 0;
  return level;
}

/** Defines per role; FX_GLIMMER is how much light the water nearby throws up onto a point */
const ROLES: Record<Role, Record<string, string>> = {
  road: { FX_FLAT: '', FX_CARS: `${MAX_CARS}` },
  verge: { FX_FLAT: '', FX_CARS: `${MAX_CARS}`, FX_WALL: '' },
  ground: { FX_GROUND: '' },
  // Only by level road: where it's banked (the wall leans with it) there are no puddles.
  barrier: { FX_WALL: '', FX_GLIMMER: '(0.6 * smoothstep(0.0, 0.05, fxPuddle(fxNear)) * (1.0 - smoothstep(0.06, 0.13, abs(fxUp.y))))' },
  skirt: { FX_GLIMMER: '(smoothstep(0.0, 0.02, fxPool(fxNear)) * exp(-max(vFxPos.y - fxWet.z, 0.0) * 0.6))' },
  prop: { FX_PROP: '', FX_FOOT: '', FX_RIM: '0.35', FX_GLIMMER: '(1.3 * smoothstep(0.0, 0.02, fxPool(fxNear)) * exp(-max(vFxPos.y - fxWet.z, 0.0) * 0.45))' },
  model: { FX_FOOT: '', FX_RIM: '0.35', FX_GLIMMER: '(1.3 * smoothstep(0.0, 0.02, fxPool(fxNear)) * exp(-max(vFxPos.y - fxWet.z, 0.0) * 0.45))' },
  car: { FX_RIM: '0.6', FX_GRIME: '', FX_WEAR: '1.0' },
  metal: { FX_RIM: '0.22' },
  steel: { FX_RIM: '0.4', FX_WEAR: '0.7' },
  cliff: { FX_CLIFF: '' },
  cloth: { FX_CLOTH: '' },
};

type Compile = THREE.Material['onBeforeCompile'];
/** Shaded materials: how they compiled before, and what they were last shaded for */
const originals = new WeakMap<THREE.Material, { compile: Compile; key: () => string; state: string }>();

/**
 * Shade `m` for what it's on, on top of any patch it already has (or, with the effects off, put it
 * back as it was: cars' materials outlive a race). Returns `m`.
 */
export function shade<T extends THREE.MeshStandardMaterial>(m: T, role: Role): T {
  const state = level === 'off' ? 'off' : `${role}:${level}:${night}`;
  let was = originals.get(m);
  if (!was) {
    if (level === 'off') return m;
    was = { compile: m.onBeforeCompile, key: m.customProgramCacheKey, state: 'off' };
    originals.set(m, was);
  }
  if (was.state === state) return m;
  const { compile, key } = was;
  was.state = state;
  if (state === 'off') {
    m.onBeforeCompile = compile;
    m.customProgramCacheKey = key;
  } else {
    const defines = definesFor(role);
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer);
      Object.assign(shader.uniforms, fx);
      shader.vertexShader = patchVertex(shader.vertexShader, defines);
      shader.fragmentShader = patchFragment(shader.fragmentShader, defines);
    };
    const before = compile === THREE.Material.prototype.onBeforeCompile ? '' : key.call(m);
    m.customProgramCacheKey = () => `diffrace-fx:${state}:${before}`;
  }
  m.needsUpdate = true;
  return m;
}

/** Air and quality defines, for the materials here and the sky dome's own shader */
export function airDefines(l: FxLevel = level, dark = night): Record<string, string> {
  return {
    FX_STEPS: l === 'high' ? '8' : '4',
    FX_TAPS: l === 'high' ? '12' : '7',
    ...(l === 'high' ? { FX_MIRROR: '' } : {}),
    ...(dark ? { FX_LAMPS: `${MAX_LAMPS}` } : {}),
  };
}

const definesFor = (role: Role): string => header({ ...airDefines(), ...ROLES[role] });
const header = (d: Record<string, string>) => Object.entries(d).map(([k, v]) => `#define ${k} ${v}`).join('\n');

/** Swap `find` for `put`; a three.js that no longer has it should fail loudly, not draw half an effect */
function swap(source: string, find: string, put: string): string {
  if (!source.includes(find)) throw new Error(`Shader patch: three.js no longer has "${find}"`);
  return source.replace(find, () => put);
}

export function patchVertex(source: string, defines: string): string {
  let s = swap(source, '#include <common>', `${defines}
#include <common>
varying vec3 vFxPos;
varying vec3 vFxObj;
varying float vFxFoot;
uniform float fxTime;
#ifdef FX_WALL
attribute float wall;
varying float vFxWall;
#endif`);
  s = swap(s, '#include <begin_vertex>', `#include <begin_vertex>
#ifdef FX_CLOTH
  // Pinned along the pole (x = 0), the cloth ripples harder toward its free end.
  float fxPhase = fxTime * 7.0 + float(gl_InstanceID) * 1.7;
  transformed.z += (sin(position.x * 4.2 - fxPhase) * 0.13 + sin(position.x * 7.3 - fxPhase * 1.6 + position.y * 3.0) * 0.05) * position.x;
  transformed.y -= position.x * position.x * 0.06;
#endif`);
  return swap(s, '#include <fog_vertex>', `#include <fog_vertex>
{
  vec4 fxAt = vec4(transformed, 1.0);
  vFxObj = transformed;
  vFxFoot = transformed.y;
  #ifdef USE_INSTANCING
    vFxFoot *= length(instanceMatrix[1].xyz);
    fxAt = instanceMatrix * fxAt;
  #endif
  vFxPos = (modelMatrix * fxAt).xyz;
  #ifdef FX_WALL
    vFxWall = wall;
  #endif
}`);
}

export function patchFragment(source: string, defines: string): string {
  let s = swap(source, '#include <common>', `${defines}
#include <common>
varying vec3 vFxObj;
varying float vFxFoot;
#ifdef FX_WALL
varying float vFxWall;
#endif
${LIB}`);
  s = swap(s, '#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${SOFT_SHADOW}`);
  s = swap(s, '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${SURFACE}`);
  s = swap(s, '#include <clearcoat_normal_fragment_begin>', `${NORMAL}\n#include <clearcoat_normal_fragment_begin>`);
  // Three expands its chunks after this, so the one to change is put in already expanded.
  s = swap(s, '#include <lights_fragment_begin>', swap(THREE.ShaderChunk.lights_fragment_begin, 'getShadow( directionalShadowMap[ i ]', 'fxSoftShadow( directionalShadowMap[ i ]'));
  s = swap(s, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${COAT}`);
  s = swap(s, '#include <lights_fragment_end>', `#include <lights_fragment_end>\n${LIGHT}`);
  s = swap(s, 'vec3 totalDiffuse =', `${OCCLUDE}\nvec3 totalDiffuse =`);
  s = swap(s, '#include <opaque_fragment>', `${RIM}\n#include <opaque_fragment>`);
  return swap(s, '#include <fog_fragment>', FINISH('#include <fog_fragment>'));
}

/** The sky dome: the same sky the water reflects, with the mist lying along the horizon */
export function skyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: fx,
    vertexShader: 'varying vec3 vFxPos; void main() { vFxPos = (modelMatrix * vec4(position, 1.0)).xyz; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `${header(airDefines())}
#include <common>
${LIB}
void main() {
  vec3 d = normalize(vFxPos - cameraPosition);
  gl_FragColor = vec4(fxAir(fxSky(d), cameraPosition + d * 400.0), 1.0);
}`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
}

/** What the cars' shade on the road needs of each */
export interface CarFootprint {
  position: { x: number; y: number; z: number };
  forward: { x: number; z: number };
}

/** Where the cars are this frame: the ones nearest `eye` shade the road under them. `rest`: a car's height off the road */
export function setCars(cars: readonly CarFootprint[], eye: { x: number; z: number }, rest: number): void {
  const d2 = (c: CarFootprint) => (c.position.x - eye.x) ** 2 + (c.position.z - eye.z) ** 2;
  const near = cars.length > MAX_CARS ? [...cars].sort((a, b) => d2(a) - d2(b)) : cars;
  for (let i = 0; i < MAX_CARS; i++) {
    const c = near[i];
    const at = fx.fxCars.value[i]!;
    if (!c) {
      at.w = 0;
      continue;
    }
    at.set(c.position.x, c.position.y, c.position.z, 1);
    const l = Math.hypot(c.forward.x, c.forward.z) || 1;
    fx.fxCarAxis.value[i]!.set(c.forward.x / l, c.forward.z / l, rest, 0);
  }
}

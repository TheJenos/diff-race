import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../../../track/themes';
import { airDefines, beginFx, fx, MAX_CARS, patchFragment, patchVertex, setCars, shade } from '../shade';

/*
 * The patches lean on three's shader source: these fail if an upgrade moves what they hook into.
 * (Whether the result compiles takes a GPU; whether it's put together right doesn't.)
 */

const lib = THREE.ShaderLib.standard;
const count = (s: string, part: string) => s.split(part).length - 1;

describe('shader patches', () => {
  it('find every hook in three\'s standard shader', () => {
    const vertex = patchVertex(lib.vertexShader, '');
    const fragment = patchFragment(lib.fragmentShader, '');
    expect(vertex).toContain('vFxPos = (modelMatrix * fxAt).xyz;');
    for (const part of ['float fxOpen = 1.0;', 'fxSoftShadow( directionalShadowMap[ i ]', 'reflectedLight.indirectDiffuse *= fxOpen;', 'fxAir(gl_FragColor.rgb, vFxPos)']) {
      expect(count(fragment, part), part).toBe(1);
    }
  });

  it('say which hook is missing rather than drop an effect', () => {
    expect(() => patchFragment(lib.fragmentShader.replace('#include <fog_fragment>', ''), '')).toThrow(/fog_fragment/);
  });

  it('march and mirror only as the quality asks', () => {
    expect(airDefines('high', false)).toHaveProperty('FX_MIRROR');
    expect(airDefines('medium', false)).not.toHaveProperty('FX_MIRROR');
    expect(airDefines('medium', true)).toHaveProperty('FX_LAMPS');
    expect(Number(airDefines('medium', false).FX_STEPS)).toBeLessThan(Number(airDefines('high', false).FX_STEPS));
  });
});

describe('shade', () => {
  it('leaves materials alone on low quality', () => {
    beginFx(THEMES.docks, 'low', 0);
    const m = new THREE.MeshStandardMaterial();
    const before = m.onBeforeCompile;
    expect(shade(m, 'car')).toBe(m);
    expect(m.onBeforeCompile).toBe(before);
    expect(m.version).toBe(0);
  });

  it('keeps a patch the material already had, and puts it back for a low-quality race', () => {
    const m = new THREE.MeshStandardMaterial();
    const own = (s: { fragmentShader: string }) => { s.fragmentShader += '\n// own'; };
    m.onBeforeCompile = own;
    m.customProgramCacheKey = () => 'own';
    beginFx(THEMES.docks, 'high', -1);
    shade(m, 'road');
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    m.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('// own');
    expect(shader.fragmentShader).toContain('#define FX_FLAT');
    expect(shader.uniforms).toHaveProperty('fxWet', fx.fxWet);
    expect(m.customProgramCacheKey()).toContain('own');
    const version = m.version;
    shade(m, 'road');
    expect(m.version).toBe(version);
    beginFx(THEMES.docks, 'low', 0);
    shade(m, 'road');
    expect(m.onBeforeCompile).toBe(own);
    expect(m.customProgramCacheKey()).toBe('own');
  });

  it('gives different roles, qualities and themes their own programs', () => {
    const keyOf = (theme: keyof typeof THEMES, q: 'medium' | 'high', role: 'car' | 'road') => {
      beginFx(THEMES[theme], q, 0);
      return shade(new THREE.MeshStandardMaterial(), role).customProgramCacheKey();
    };
    const keys = [keyOf('docks', 'high', 'car'), keyOf('docks', 'high', 'road'), keyOf('docks', 'medium', 'car'), keyOf('foundry', 'high', 'car')];
    expect(new Set(keys).size).toBe(4);
    expect(keyOf('quarry', 'high', 'car')).toBe(keys[0]);
  });
});

describe('setCars', () => {
  const car = (x: number) => ({ position: { x, y: 1, z: 0 }, forward: { x: 0, z: -2 } });

  it('takes the nearest cars, with flat unit forwards, and clears the rest', () => {
    setCars(Array.from({ length: MAX_CARS + 3 }, (_, i) => car(100 - i * 10)), { x: 0, z: 0 }, 0.6);
    const xs = fx.fxCars.value.map((c) => c.x);
    expect(xs).not.toContain(100);
    expect(xs).toContain(0);
    expect(fx.fxCarAxis.value[0]!.toArray()).toEqual([0, -1, 0.6, 0]);
    setCars([car(5)], { x: 0, z: 0 }, 0.6);
    expect(fx.fxCars.value.map((c) => c.w)).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });
});

import * as THREE from 'three';
import type { Quality } from '../settings';
import { fx, fxLevelFor } from './fx/shade';

/*
 * Smoke, dust, fire and sparks: one ring of camera-facing sprites in one draw, the oldest giving
 * way to the newest. Sprites are quads, not points, so they're sized in metres on any screen and
 * have no largest size. Each fades out where it reaches the ground it was thrown up from, so it
 * never ends in a hard line there, and close to the camera.
 *
 * Above low quality smoke and dust are billows with depth, lit by the sun: they glow when it's
 * behind them. What's hot (fire, sparks: a full red) gives its own light.
 */

const COUNT: Record<Quality, number> = { low: 200, medium: 700, high: 1300 };

export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly count: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly color: Float32Array;
  /** Size (m), opacity, ground height (y), a number of its own (0..1) */
  private readonly look: Float32Array;
  private readonly life: Float32Array;
  private readonly max: Float32Array;
  private readonly strength: Float32Array;
  private readonly grow: Float32Array;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private readonly quad = new THREE.PlaneGeometry(1, 1);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private head = 0;

  constructor(quality: Quality) {
    const n = this.count = COUNT[quality];
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.vel = new Float32Array(n * 3);
    this.color = new Float32Array(n * 3);
    this.look = new Float32Array(n * 4);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    this.strength = new Float32Array(n);
    this.grow = new Float32Array(n);
    const g = this.geometry;
    g.index = this.quad.index;
    g.setAttribute('position', this.quad.getAttribute('position'));
    const each = (a: Float32Array, size: number) => new THREE.InstancedBufferAttribute(a, size).setUsage(THREE.DynamicDrawUsage);
    this.attributes = [each(this.pos, 3), each(this.color, 3), each(this.look, 4)];
    ['at', 'tint', 'look'].forEach((name, i) => g.setAttribute(name, this.attributes[i]!));
    g.instanceCount = n;
    this.material = new THREE.ShaderMaterial({
      uniforms: fx,
      defines: fxLevelFor(quality) === 'off' ? {} : { LIT: '' },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */`
        attribute vec3 at; attribute vec3 tint; attribute vec4 look;
        varying vec2 vUv; varying vec3 vTint; varying vec4 vLook; varying float vUp; varying vec3 vEye;
        void main() {
          vUv = position.xy * 2.0;
          vTint = tint;
          vLook = look;
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 p = at + (right * position.x + up * position.y) * look.x;
          vUp = p.y - look.z;
          vEye = p - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying vec3 vTint; varying vec4 vLook; varying float vUp; varying vec3 vEye;
        #ifdef LIT
        uniform sampler2D fxNoise; uniform vec3 fxSunDir; uniform vec3 fxSunDisplay; uniform vec4 fxWet;
        #endif
        void main() {
          float d = length(vUv);
          float a = vLook.y * smoothstep(1.0, 0.2, d);
          vec3 c = vTint;
          float hot = step(0.95, vTint.r);
          a *= mix(smoothstep(0.0, 0.16 + vLook.x * 0.3, vUp), 1.0, hot * step(vLook.x, 0.5));
          a *= smoothstep(1.2, 4.5, length(vEye));
          if (a < 0.004) discard;
          #ifdef LIT
            // Billows: noise turned its own way in each sprite, eating in from the edge as it thins.
            float turn = vLook.w * 6.283;
            vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * vUv;
            float n = texture2D(fxNoise, q * 0.13 + vLook.w * 7.0).r * 0.65 + texture2D(fxNoise, q * 0.34 + vLook.w * 3.0).g * 0.35;
            a *= mix(smoothstep(0.15 + d * 0.45, 0.75 + d * 0.2, n), 1.0, hot * 0.6);
            // The side toward the sun is lit; looking into the sun, all of it glows.
            vec3 view = normalize(vEye);
            vec3 sunIn = (viewMatrix * vec4(fxSunDir, 0.0)).xyz;
            float side = 0.5 + 0.5 * dot(normalize(vec3(vUv + (n - 0.5), 0.6)), sunIn);
            float through = pow(max(dot(view, fxSunDir), 0.0), 3.0);
            c = mix(c * (0.5 + 0.38 * side) + c * fxSunDisplay * fxWet.w * (0.22 * side + 0.75 * through), c, hot);
          #endif
          gl_FragColor = vec4(c, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
  }

  /**
   * One particle: position, velocity, colour (as it shows on screen), size (m), life (s), opacity,
   * growth (m/s; 0: a falling spark), and the height of the ground under it (none: it's in the air)
   */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number,
    r: number, g: number, b: number, size: number, life: number, alpha: number, grow: number, ground = -9999): void {
    const i = this.head;
    this.head = (this.head + 1) % this.count;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.color.set([r, g, b], i * 3);
    this.look.set([size, alpha, ground, Math.random()], i * 4);
    this.life[i] = life;
    this.max[i] = life;
    this.strength[i] = alpha;
    this.grow[i] = grow;
  }

  update(dt: number): void {
    for (let i = 0; i < this.count; i++) {
      const life = this.life[i]!;
      if (life <= 0) continue;
      const left = this.life[i] = life - dt;
      const k = i * 3;
      const l = i * 4;
      if (left <= 0) {
        this.look[l + 1] = 0;
        this.pos[k + 1] = -9999;
        continue;
      }
      // Smoke rises and slows; sparks fall.
      const spark = this.grow[i] === 0;
      const drag = spark ? 1 : Math.exp(-1.6 * dt);
      this.vel[k] = this.vel[k]! * drag;
      this.vel[k + 1] = this.vel[k + 1]! * (spark ? 1 : Math.exp(-0.8 * dt)) + (spark ? -14 : 0.35) * dt;
      this.vel[k + 2] = this.vel[k + 2]! * drag;
      for (let a = 0; a < 3; a++) this.pos[k + a] = this.pos[k + a]! + this.vel[k + a]! * dt;
      this.look[l] = this.look[l]! + this.grow[i]! * dt;
      const t = left / this.max[i]!;
      // Smoke comes up over its first moments rather than popping in, and thins as it spreads.
      this.look[l + 1] = this.strength[i]! * (spark ? t : t * Math.min(1, (1 - t) * 12 + 0.2));
    }
    for (const a of this.attributes) a.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.quad.dispose();
    this.material.dispose();
  }
}

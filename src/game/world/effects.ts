import * as THREE from 'three';
import type { CarBody } from '../car/carBody';
import type { Quality } from '../settings';
import type { ThemePalette } from '../track/themes';
import { Particles } from './particles';

/*
 * Effects shared by every car on screen: skid marks (one ring-buffer mesh: the oldest marks fade
 * away as new ones are laid), tyre smoke, the dust its rear wheels trail (thick in the quarry,
 * thin on the docks' concrete), sparks (particles.ts), and on high quality one light that jumps to
 * whatever flashed last, a gun or an explosion.
 */

const MARKS = 2400;
const MARK_WIDTH = 0.28;
/** Dust puffs a second from each rear wheel at full speed, where it's dustiest */
const DUST: Record<Quality, number> = { low: 6, medium: 16, high: 28 };
/** Beyond this a car's dust isn't worth the particles (m) */
const DUST_REACH = 150;
/** The flash light's reach (m), and how fast it dies away (1/s) */
const FLASH = { reach: 42, fade: 16 };

interface WheelTrail {
  x: number;
  y: number;
  z: number;
  /** Laying marks now (the last point is valid) */
  on: boolean;
}

export class Effects {
  readonly group = new THREE.Group();
  /** Skid marks */
  readonly marks: THREE.Mesh;
  private readonly markPos: Float32Array;
  private readonly markAlpha: Float32Array;
  private markHead = 0;
  private readonly trails = new Map<CarBody, WheelTrail[]>();

  /** Smoke, dust and sparks */
  private readonly particles: Particles;
  /** High quality only: a light costs every pixel, lit or not */
  private readonly light: THREE.PointLight | null;
  private readonly dust: THREE.Color;

  constructor(private readonly quality: Quality, private readonly palette: ThemePalette) {
    this.group.name = 'effects';
    // Skid marks: quads (4 vertices, 2 triangles each), written round a ring.
    this.markPos = new Float32Array(MARKS * 4 * 3);
    this.markAlpha = new Float32Array(MARKS * 4);
    const idx = new Uint32Array(MARKS * 6);
    for (let i = 0; i < MARKS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(this.markPos, 3).setUsage(THREE.DynamicDrawUsage));
    mg.setAttribute('alpha', new THREE.BufferAttribute(this.markAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    mg.setIndex(new THREE.BufferAttribute(idx, 1));
    this.marks = new THREE.Mesh(mg, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      vertexShader: 'attribute float alpha; varying float vA; void main() { vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4(0.04, 0.04, 0.04, vA * 0.55); }',
    }));
    this.marks.frustumCulled = false;
    this.group.add(this.marks);

    this.particles = new Particles(quality);
    this.group.add(this.particles.mesh);
    // As it shows on screen, like every particle's colour: three's own are linear, so turned back.
    this.dust = new THREE.Color(palette.dust).getRGB(new THREE.Color(), THREE.SRGBColorSpace) as THREE.Color;
    this.light = quality === 'high' ? new THREE.PointLight(0xffa04a, 0, FLASH.reach, 1.7) : null;
    if (this.light) this.group.add(this.light);
  }

  /** What the mirror leaves out: the marks lie in the road, and the particles aren't worth a second pass */
  get unmirrored(): THREE.Object3D[] {
    return [this.marks, this.particles.mesh];
  }

  /** Marks, smoke and dust from one car's wheels this frame; `eye`: where the camera is */
  fromCar(car: CarBody, dt: number, eye: { x: number; z: number }): void {
    let trails = this.trails.get(car);
    if (!trails) {
      trails = car.wheels.map(() => ({ x: 0, y: 0, z: 0, on: false }));
      this.trails.set(car, trails);
    }
    const speed = Math.abs(car.speed);
    const v = car.body.linvel();
    const at = car.body.translation();
    const inSight = Math.hypot(at.x - eye.x, at.z - eye.z) < DUST_REACH;
    for (let k = 0; k < car.wheels.length; k++) {
      const w = car.wheels[k]!;
      const trail = trails[k]!;
      const sliding = w.grounded && w.slide > 0.3 && speed > 5;
      if (sliding) {
        const c = w.contact;
        if (trail.on) this.addMark(trail, c.x, c.y + 0.02, c.z, Math.min(1, w.slide));
        trail.x = c.x;
        trail.y = c.y + 0.02;
        trail.z = c.z;
        trail.on = true;
        // Smoke: thicker the harder the slide.
        if (Math.random() < w.slide * dt * 40) this.emit(c.x, c.y + 0.25, c.z, v.x * 0.15, 0.8, v.z * 0.15, 0.62, 0.59, 0.56, 0.7 + w.slide * 0.6, 1.3, 0.34, 2.2, c.y);
      } else {
        trail.on = false;
      }
      if (inSight && w.grounded && speed > 7) this.trailDust(car.params.wheels[k]!.front, w, v, speed, dt);
    }
  }

  /** Dust behind a wheel: off the road from all four, on it from the rear pair, more with speed and in a slide */
  private trailDust(front: boolean, w: CarBody['wheels'][number], v: { x: number; z: number }, speed: number, dt: number): void {
    const loose = w.surface === 'verge' ? 1 : front || w.surface === 'oil' ? 0 : this.palette.dustiness * (0.75 + w.slide * 0.6);
    const rate = loose * DUST[this.quality] * Math.min(1, speed / 34);
    if (Math.random() >= rate * dt) return;
    const c = w.contact;
    const k = Math.random();
    // Thrown up a little way after the wheel, then left hanging as the car drives out of it.
    const pull = 0.1 + k * 0.16;
    const shade = 0.82 + Math.random() * 0.3;
    this.emit(c.x + (Math.random() - 0.5) * 0.3, c.y + 0.12, c.z + (Math.random() - 0.5) * 0.3,
      v.x * pull + (Math.random() - 0.5) * 2.2, 0.7 + k * 1.3, v.z * pull + (Math.random() - 0.5) * 2.2,
      Math.min(0.94, this.dust.r * shade), this.dust.g * shade, this.dust.b * shade,
      0.55 + k * 0.5, 1.2 + Math.random() * 1.6, 0.3 + 0.3 * loose, 1.7 + speed * 0.045, c.y);
  }

  /** Light up what's round (x, y, z) for a moment, unless something brighter still is */
  flash(x: number, y: number, z: number, power: number): void {
    const l = this.light;
    if (!l || power < l.intensity) return;
    l.position.set(x, y, z);
    l.intensity = power;
  }

  /** A shower of sparks (scrapes, hits) */
  sparks(x: number, y: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 4 + Math.random() * 8;
      this.emit(x, y, z, Math.cos(a) * s, 2 + Math.random() * 5, Math.sin(a) * s, 1, 0.75, 0.3, 0.22, 0.35, 1, 0);
    }
  }

  private addMark(from: WheelTrail, x: number, y: number, z: number, strength: number): void {
    const dx = x - from.x;
    const dz = z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05 || len > 4) return;
    const px = (-dz / len) * MARK_WIDTH * 0.5;
    const pz = (dx / len) * MARK_WIDTH * 0.5;
    const i = this.markHead;
    this.markHead = (this.markHead + 1) % MARKS;
    this.markPos.set([from.x - px, from.y, from.z - pz, from.x + px, from.y, from.z + pz, x - px, y, z - pz, x + px, y, z + pz], i * 12);
    this.markAlpha.fill(strength, i * 4, i * 4 + 4);
    const geo = this.marks.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('alpha') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** One particle (particles.ts) */
  emit(...p: Parameters<Particles['emit']>): void {
    this.particles.emit(...p);
  }

  update(dt: number): void {
    this.particles.update(dt);
    if (this.light) this.light.intensity = this.light.intensity < 1 ? 0 : this.light.intensity * Math.exp(-FLASH.fade * dt);
  }

  forget(car: CarBody): void {
    this.trails.delete(car);
  }

  dispose(): void {
    this.marks.geometry.dispose();
    (this.marks.material as THREE.Material).dispose();
    this.particles.dispose();
    this.light?.dispose();
  }
}

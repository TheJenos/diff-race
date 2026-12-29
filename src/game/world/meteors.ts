import * as THREE from 'three';

/*
 * Burning debris coming down beyond the canyon: every few seconds a fireball streaks across the
 * far sky with a trail behind it, drops behind the walls and lights the horizon for a moment.
 * Scenery only: always far off, never near the track.
 */

const COUNT = 3;
/** How far from the camera they fall, how high they start, and how high the horizon's glow stands (m) */
const AWAY = 620;
const TOP = 330;
const GLOW = 260;

interface Meteor {
  trail: THREE.Mesh;
  glow: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Seconds into its fall (below 0: still to come), how long it takes, and how big it is */
  t: number;
  fall: number;
  size: number;
}

export class Meteors {
  readonly group = new THREE.Group();
  private readonly all: Meteor[];
  private readonly quad = new THREE.PlaneGeometry(1, 1);
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly at = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly long = new THREE.Vector3();

  constructor() {
    this.group.name = 'meteors';
    const material = (body: string) => {
      const m = new THREE.ShaderMaterial({
        uniforms: { power: { value: 0 }, time: { value: 0 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform float power; uniform float time; varying vec2 vUv; void main() { ${body} }`,
      });
      this.materials.push(m);
      return m;
    };
    this.all = Array.from({ length: COUNT }, (_, i) => {
      // A white-hot head at v = 1, its trail narrowing and reddening behind it.
      const trail = new THREE.Mesh(this.quad, material(`
        float x = abs(vUv.x - 0.5) * 2.0;
        float back = 1.0 - vUv.y;
        float wide = mix(0.75, 0.12, back) + 0.1 * sin(back * 40.0 + time * 23.0) * (1.0 - back);
        float a = smoothstep(wide, 0.0, x) * pow(vUv.y, 2.2) * smoothstep(1.0, 0.97, vUv.y);
        gl_FragColor = vec4(mix(vec3(1.0, 0.25, 0.05), vec3(1.0, 0.85, 0.6), pow(vUv.y, 9.0)) * a * power, 1.0);`));
      const glow = new THREE.Mesh(this.quad, material(`
        float d = length((vUv - vec2(0.5, 0.25)) * vec2(2.0, 1.6));
        gl_FragColor = vec4(vec3(1.0, 0.42, 0.14) * pow(max(1.0 - d, 0.0), 2.0) * power, 1.0);`));
      for (const m of [trail, glow]) {
        m.frustumCulled = false;
        m.visible = false;
        this.group.add(m);
      }
      return { trail, glow, from: new THREE.Vector3(), to: new THREE.Vector3(), t: -1 - i * 2.7, fall: 0, size: 1 };
    });
  }

  update(dt: number, camera: THREE.Camera): void {
    const eye = camera.position;
    for (const m of this.all) {
      const fresh = m.t < 0;
      m.t += dt;
      if (m.t < 0) continue;
      if (fresh) this.launch(m, camera);
      const falling = m.t < m.fall;
      m.trail.visible = falling;
      m.glow.visible = !falling;
      const mat = (falling ? m.trail : m.glow).material as THREE.ShaderMaterial;
      if (falling) {
        // Faster as it comes down; the streak lies along its path, turned to face the camera.
        const k = (m.t / m.fall) ** 1.3;
        this.way.copy(m.to).sub(m.from);
        this.at.copy(m.from).addScaledVector(this.way, k);
        this.way.normalize();
        this.look.copy(this.at).normalize();
        this.side.crossVectors(this.way, this.look).normalize();
        const long = 85 * m.size;
        m.trail.matrixAutoUpdate = false;
        m.trail.matrix.makeBasis(this.side.multiplyScalar(9 * m.size), this.long.copy(this.way).multiplyScalar(long), this.look);
        m.trail.matrix.setPosition(this.at.add(eye).addScaledVector(this.way, -long / 2));
        m.trail.matrixWorldNeedsUpdate = true;
        mat.uniforms.power!.value = Math.min(1, m.t * 3);
        mat.uniforms.time!.value = m.t;
        continue;
      }
      const after = m.t - m.fall;
      const size = GLOW * m.size * (1 + after * 0.5);
      m.glow.position.copy(m.to).add(eye).setY(eye.y + size * 0.2);
      m.glow.lookAt(eye);
      m.glow.scale.set(size * 1.7, size, 1);
      mat.uniforms.power!.value = 1.1 * Math.min(1, after * 14) * Math.exp(-after * 2.6);
      if (after > 2.2) {
        m.glow.visible = false;
        m.t = -(2 + Math.random() * 6);
      }
    }
  }

  /** Off on a new fall, somewhere in the half of the sky the camera is looking at */
  private launch(m: Meteor, camera: THREE.Camera): void {
    camera.getWorldDirection(this.look);
    const a = Math.atan2(this.look.z, this.look.x) + (Math.random() - 0.5) * 1.6;
    const drift = (Math.random() - 0.5) * 0.7;
    m.size = 0.45 + Math.random() ** 2 * 1.1;
    m.fall = 2.4 + Math.random() * 1.6;
    m.from.set(Math.cos(a + drift) * AWAY, TOP * (0.7 + Math.random() * 0.4), Math.sin(a + drift) * AWAY);
    m.to.set(Math.cos(a) * AWAY, -10, Math.sin(a) * AWAY);
  }

  dispose(): void {
    this.quad.dispose();
    for (const m of this.materials) m.dispose();
  }
}

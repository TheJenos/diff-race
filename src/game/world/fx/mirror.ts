import * as THREE from 'three';
import { fx, UNMIRRORED } from './shade';

/*
 * What the wet road and the pools reflect: the scene drawn once more each frame, from the camera's
 * mirror image in the road's plane, at half size. It's drawn on the canvas itself, before the real
 * frame, and copied into a texture: that way it uses the very shaders (and tone mapping) of the
 * real frame, where a render target would have every material compile a second one.
 *
 * The road, the ground and the marks on them lie in the mirror's plane, so they're left out
 * (UNMIRRORED), and whatever is behind the plane is clipped by the camera's near plane, slanted
 * onto it (Lengyel's oblique near plane, as three's Reflector does).
 */

/** Share of the canvas's pixels the mirror is drawn at, each way */
const SCALE = 0.5;
/** The far end of the mirror's view (m): past it, things are a pixel or two in a puddle */
const FAR = 420;
/** The mirror sees this much wider than the screen, so its edges stay out of sight */
const WIDER = 1.12;
/** The plane is lowered a little (m), so what stands on the road isn't cut off at the foot */
const SINK = 0.12;

/** `v` mirrored in the plane through `p` with unit normal `n`, in place (a direction: leave out `p`) */
export function mirrored(v: THREE.Vector3, n: THREE.Vector3, p?: THREE.Vector3): THREE.Vector3 {
  const d = v.dot(n) - (p ? p.dot(n) : 0);
  return v.addScaledVector(n, -2 * d);
}

export class Mirror {
  private readonly camera = new THREE.PerspectiveCamera();
  private texture: THREE.FramebufferTexture | null = null;
  private readonly size = new THREE.Vector2();
  private readonly plane = new THREE.Plane();
  private readonly clip = new THREE.Vector4();
  private readonly q = new THREE.Vector4();
  private readonly at = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  /** Draw what `camera` sees mirrored in the plane through `point` with unit normal `normal` */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, point: THREE.Vector3, normal: THREE.Vector3): void {
    camera.updateMatrixWorld();
    this.at.setFromMatrixPosition(camera.matrixWorld);
    // From under the road there's nothing to mirror.
    if (this.plane.setFromNormalAndCoplanarPoint(normal, point).distanceToPoint(this.at) < 0.2) {
      fx.fxMirrorOn.value = 0;
      return;
    }
    const m = this.camera;
    camera.getWorldDirection(this.look);
    this.up.set(0, 1, 0).transformDirection(camera.matrixWorld);
    mirrored(this.at, normal, point);
    m.position.copy(this.at);
    m.up.copy(mirrored(this.up, normal));
    m.lookAt(this.look.copy(mirrored(this.look, normal)).add(this.at));
    m.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * WIDER));
    m.aspect = camera.aspect;
    m.near = camera.near;
    m.far = FAR;
    m.updateProjectionMatrix();
    m.updateMatrixWorld();
    // World to mirror texture, before the near plane is slanted (which only changes depth).
    fx.fxMirrorMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    this.slant(point, normal);

    const texture = this.fitted(renderer);
    const { width, height } = texture.image as { width: number; height: number };
    const ratio = renderer.getPixelRatio();
    const mist = fx.fxMist.value.x;
    const shadows = renderer.shadowMap.autoUpdate;
    // The mist is laid over the water by the real frame; and last frame's shadows will do.
    fx.fxMist.value.x = 0;
    renderer.shadowMap.autoUpdate = false;
    renderer.setViewport(0, 0, width / ratio, height / ratio);
    renderer.render(scene, m);
    renderer.copyFramebufferToTexture(texture);
    mipmaps(renderer, texture);
    renderer.getSize(this.size);
    renderer.setViewport(0, 0, this.size.x, this.size.y);
    renderer.shadowMap.autoUpdate = shadows;
    fx.fxMist.value.x = mist;
    fx.fxMirror.value = texture;
    fx.fxMirrorOn.value = 1;
  }

  /** The mirror camera's near plane, laid along the road */
  private slant(point: THREE.Vector3, normal: THREE.Vector3): void {
    const m = this.camera;
    this.plane.setFromNormalAndCoplanarPoint(normal, point);
    this.plane.constant += SINK;
    this.plane.applyMatrix4(m.matrixWorldInverse);
    const { clip, q } = this;
    clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = m.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
  }

  /** The texture, made again when the canvas changes size */
  private fitted(renderer: THREE.WebGLRenderer): THREE.FramebufferTexture {
    const { width, height } = renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(width * SCALE));
    const h = Math.max(1, Math.floor(height * SCALE));
    const had = this.texture?.image as { width: number; height: number } | undefined;
    if (this.texture && had?.width === w && had.height === h) return this.texture;
    this.texture?.dispose();
    const t = new THREE.FramebufferTexture(w, h);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    this.texture = t;
    return t;
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
    fx.fxMirror.value = null;
    fx.fxMirrorOn.value = 0;
  }
}

/** Smaller copies, for blurred reflections on the damp road (three copies only the full size) */
function mipmaps(renderer: THREE.WebGLRenderer, texture: THREE.Texture): void {
  const gl = renderer.getContext();
  const handle = (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
  if (!handle) return;
  renderer.state.bindTexture(gl.TEXTURE_2D, handle);
  gl.generateMipmap(gl.TEXTURE_2D);
  renderer.state.unbindTexture();
}

/** Leave `objects` out of the mirror (the camera that draws the race must see the layer) */
export function unmirrored(...objects: THREE.Object3D[]): void {
  for (const o of objects) o.layers.set(UNMIRRORED);
}

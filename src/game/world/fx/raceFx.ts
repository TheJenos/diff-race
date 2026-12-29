import * as THREE from 'three';
import type { Quality } from '../../settings';
import type { TrackData } from '../../track/types';
import type { Racer } from '../../racer';
import { THEMES } from '../../track/themes';
import { groundLevel } from '../../track/ground';
import { frameAt, newFrame } from '../../track/sample';
import { CAR } from '../../car/params';
import { buildFlags, type Flags } from '../flags';
import { buildCanyon, type Canyon } from '../canyon';
import { buildTrackside, type Trackside } from '../trackside';
import { Meteors } from '../meteors';
import { Mirror, unmirrored } from './mirror';
import { beginFx, fx, setCars, UNMIRRORED, type CarFootprint } from './shade';

/*
 * A race's effects, frame by frame: made before anything it shades (it sets the theme's light,
 * water and mist), then in charge of drawing the frame, with the mirror's first where there is one.
 */

/** A car's centre above the road when it sits still (m) */
const REST = CAR.wheelRadius + CAR.restLength * 0.5 - CAR.wheels[0]!.y;
/** The mirror lies along the road this far ahead of the car being watched (m): where its puddles show */
const MIRROR_AHEAD = 6;

export class RaceFx {
  /** Whether this race is shaded at all (above low quality) */
  readonly on: boolean;
  private mirror: Mirror | null;
  private readonly flags: Flags | null;
  private readonly trackside: Trackside | null;
  private readonly canyon: Canyon | null;
  private readonly meteors: Meteors | null;
  private last = 0;
  private readonly frame = newFrame();
  private readonly point = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly mist: number;

  constructor(private readonly track: TrackData, quality: Quality, private readonly camera: THREE.PerspectiveCamera) {
    const level = beginFx(THEMES[track.theme], quality, groundLevel(track.bounds));
    this.on = level !== 'off';
    this.mist = fx.fxMist.value.x;
    this.mirror = level === 'high' ? new Mirror() : null;
    this.flags = this.on ? buildFlags(track, level === 'high') : null;
    this.trackside = this.on ? buildTrackside(track, level === 'high') : null;
    const canyon = this.on && THEMES[track.theme].canyon;
    this.canyon = canyon ? buildCanyon(track) : null;
    this.meteors = canyon ? new Meteors() : null;
    camera.layers.enable(UNMIRRORED);
  }

  /** Put up what stands round the track, and keep what lies flat on the road out of the mirror */
  addTo(scene: THREE.Scene, flat: THREE.Object3D[], sun: THREE.DirectionalLight): void {
    this.sun = sun;
    for (const o of [this.flags, this.trackside, this.canyon, this.meteors]) if (o) scene.add(o.group);
    unmirrored(...flat, ...(this.meteors?.group.children ?? []));
  }

  /** Turned down mid-race: the costly parts go at once, the rest from the next race. Turned up again, they come back. */
  setQuality(q: Quality): void {
    if (!this.on) return;
    fx.fxMist.value.x = q === 'low' ? 0 : this.mist;
    this.mirroring = q === 'high';
    if (!this.mirroring) fx.fxMirrorOn.value = 0;
  }

  private mirroring = true;
  private sun: THREE.DirectionalLight | null = null;

  /** Draw the frame: `s` is where on the track the camera is watching */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, racers: readonly Racer[], s: number): void {
    // Two passes, one count of what they cost.
    renderer.info.autoReset = false;
    renderer.info.reset();
    if (this.on) {
      const now = performance.now() / 1000;
      fx.fxTime.value = now;
      this.trackside?.update(now);
      this.meteors?.update(Math.min(0.1, now - this.last), this.camera);
      this.last = now;
      setCars(racers.filter((r) => !r.wrecked).map((r) => this.footprint(r)), this.camera.position, REST);
      // The mirror borrows the last frame's shadows: none yet (the first frame), no mirror yet.
      const shadows = !this.sun?.castShadow || this.sun.shadow.map !== null;
      if (!shadows) fx.fxMirrorOn.value = 0;
      if (this.mirror && this.mirroring && shadows) {
        frameAt(this.track, s + MIRROR_AHEAD, this.frame);
        const { pos, up } = this.frame;
        this.mirror.render(renderer, scene, this.camera, this.point.set(pos.x, pos.y, pos.z), this.normal.set(up.x, up.y, up.z).normalize());
      }
    }
    renderer.render(scene, this.camera);
  }

  private footprint(r: Racer): CarFootprint {
    const f = this.forward.set(0, 0, -1).applyQuaternion(r.car.view.group.quaternion);
    return { position: r.car.position, forward: { x: f.x, z: f.z } };
  }

  dispose(): void {
    this.mirror?.dispose();
    this.mirror = null;
    for (const o of [this.flags, this.trackside, this.canyon, this.meteors]) {
      o?.group.removeFromParent();
      o?.dispose();
    }
  }
}

/*
 * The shader code behind the race's surfaces and air (shade.ts puts it into three's own materials).
 * Everything is in world space. Colours that end in "display" are as they show on screen: the sky,
 * the mist and the reflections are mixed in after tone mapping, as three's fog is.
 *
 * Loops run a fixed number of times on purpose: with a count worked out per pixel, ANGLE's Metal
 * backend can't unroll them, and "fewer steps" came out 3.5 ms a frame slower.
 */

/** Uniforms and functions every shaded material gets */
export const LIB = /* glsl */`
varying vec3 vFxPos;
uniform float fxTime;
uniform sampler2D fxNoise;   // r: broad, evenly spread 0..1; g: another; b: fine; a: cell edges
uniform sampler2D fxDetail;  // rg: normal, b: roughness, a: occlusion
uniform vec3 fxSunDir;
uniform vec3 fxSunDisplay;
uniform vec3 fxSkyTop;
uniform vec3 fxSkyHorizon;
uniform vec3 fxMistDisplay;
uniform vec4 fxMist;         // density, height it thins out over (m), its floor (y), reach (m)
uniform vec3 fxRim;
uniform vec4 fxWet;          // puddle cover, pool cover, water level (y), sun strength
uniform vec3 fxAbsorb;
uniform vec3 fxScatter;
uniform vec4 fxSand;         // the dust lying about, and how much of it is on the road
uniform float fxStorm;       // how much dark cloud there is overhead

float fxDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

/** The sky in direction d (display) */
vec3 fxSky(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(fxSkyHorizon, fxSkyTop, pow(h, mix(0.55, 0.36, fxStorm)));
  // Thin cloud on a flat layer, drifting, fading out toward the horizon.
  vec2 uv = d.xz / (h + 0.12) * 0.09 + fxTime * vec2(0.0011, 0.0006);
  float n = textureLod(fxNoise, uv, 0.0).r * 0.65 + textureLod(fxNoise, uv * 3.1, 0.0).g * 0.35;
  c = mix(c, fxSkyHorizon * 1.15 + fxSkyTop * 0.35, smoothstep(0.5, 0.95, n) * smoothstep(0.02, 0.3, h) * 0.55 * (1.0 - fxStorm));
  float s = max(dot(d, fxSunDir), 0.0);
  // Storm cloud, broken: dark on top of the light, its thin edges lit from below toward the sun.
  float deck = smoothstep(0.26, 0.6, n);
  vec3 under = mix(fxSkyTop * 0.5 + fxSkyHorizon * 0.04, fxSkyHorizon * 0.75, (0.12 + 0.88 * pow(s, 3.0)) * (1.0 - smoothstep(0.4, 0.95, n)) * (1.0 - h * 0.6));
  c = mix(c, under, fxStorm * deck * smoothstep(0.04, 0.3, h) * 0.92);
  return c + fxSunDisplay * fxWet.w * (0.30 * pow(s, 12.0) + 0.35 * pow(s, 90.0) + smoothstep(0.9993, 0.9997, s));
}

#ifdef FX_LAMPS
uniform vec3 fxLamps[FX_LAMPS];
/** Light a lamp scatters toward the eye along a ray through even mist (closed form) */
float fxLampGlow(vec3 ro, vec3 rd, float len, vec3 lamp) {
  vec3 q = ro - lamp;
  float b = dot(rd, q);
  float s = inversesqrt(max(dot(q, q) - b * b, 0.6));
  return s * (atan((len + b) * s) - atan(b * s));
}
#endif

/** The mist between the eye and p: marched through drifting noise that thins with height */
vec3 fxAir(vec3 color, vec3 p) {
  if (fxMist.x <= 0.0) return color;
  vec3 rd = p - cameraPosition;
  float len = length(rd);
  rd /= len;
  // A ray climbing out of the mist is only marched as far as there's any left to cross.
  float reach = min(len, fxMist.w);
  if (rd.y > 0.0) reach = min(reach, max(fxMist.z + fxMist.y * 4.0 - cameraPosition.y, 0.0) / rd.y);
  float stepLen = reach / float(FX_STEPS);
  float t = stepLen * fxDither(gl_FragCoord.xy);
  float depth = 0.0;
  for (int i = 0; i < FX_STEPS; i++) {
    vec3 q = cameraPosition + rd * t;
    float thin = exp(-max(q.y - fxMist.z, 0.0) / fxMist.y);
    vec2 uv = q.xz * 0.009 + vec2(q.y * 0.013, 0.0) + fxTime * vec2(0.006, 0.0035);
    float n = textureLod(fxNoise, uv, 1.0).r * 0.7 + textureLod(fxNoise, uv * 3.7 - fxTime * 0.004, 1.0).g * 0.3;
    depth += thin * (0.12 + smoothstep(0.35, 0.85, n));
    t += stepLen;
  }
  float a = min(1.0 - exp(-depth * stepLen * fxMist.x), 0.72);
  // Looking toward the sun, mist glows (Henyey-Greenstein, g = 0.6).
  float phase = 0.64 / pow(1.36 - 1.2 * dot(rd, fxSunDir), 1.5);
  vec3 lit = fxMistDisplay + fxSunDisplay * fxWet.w * min(phase * 0.07, 0.4);
  color = mix(color, lit, a);
  #ifdef FX_LAMPS
    float g = 0.0;
    for (int i = 0; i < FX_LAMPS; i++) g += fxLampGlow(cameraPosition, rd, len, fxLamps[i]);
    color += vec3(1.0, 0.82, 0.58) * min(g * 0.075, 0.45);
  #endif
  return color;
}

/** Light bent by ripples into a bright net: two nets of cell edges, bent and sliding over each other */
float fxCaustic(vec2 p) {
  float t = fxTime * 0.035;
  vec2 bend = texture2D(fxDetail, p * 0.11 + t * 0.6).rg - 0.5;
  float a = texture2D(fxNoise, p * 0.085 + bend * 0.16 + vec2(t, t * 0.6)).a;
  float b = texture2D(fxNoise, p * 0.107 - bend * 0.16 - vec2(t * 0.7, t)).a;
  return pow(a, 7.0) * 0.55 + pow(b, 7.0) * 0.55 + pow(a * b, 4.0) * 1.3;
}

/** Ripples as a world-space tilt (x, z), from two sliding copies of the relief map */
vec2 fxRipple(vec2 p, float scale) {
  vec2 a = texture2D(fxDetail, p * scale + fxTime * vec2(0.021, 0.013)).rg;
  vec2 b = texture2D(fxDetail, p * scale * 1.7 - fxTime * vec2(0.017, 0.024)).rg;
  return a + b - 1.0;
}

/** How far into a puddle on the road (above 0), or how near one */
float fxPuddle(vec2 p) {
  float n = texture2D(fxNoise, p * 0.021).r * 0.72 + texture2D(fxNoise, p * 0.083).g * 0.28;
  return n - (1.0 - fxWet.x);
}

/** The same for the pools standing on the ground */
float fxPool(vec2 p) {
  float n = texture2D(fxNoise, p * 0.0047 + 0.31).r * 0.8 + texture2D(fxNoise, p * 0.027).g * 0.2;
  return n - (1.0 - fxWet.y);
}

#ifdef FX_MIRROR
uniform sampler2D fxMirror;
uniform mat4 fxMirrorMatrix;
uniform float fxMirrorOn;
#endif

/**
 * What water at p with normal n reflects (display): the mirrored scene where there is one, else
 * the sky. The mirror is drawn for the road's plane under the car; reaching along the reflected
 * ray before looking it up keeps it right on that plane, and close on water above or below it.
 */
vec3 fxReflection(vec3 p, vec3 n, float reach, float blur) {
  vec3 r = reflect(normalize(p - cameraPosition), n);
  r.y = abs(r.y) + 0.01;
  vec3 c = fxSky(normalize(r));
  #ifdef FX_MIRROR
    vec4 q = fxMirrorMatrix * vec4(p + r * reach, 1.0);
    vec2 uv = q.xy / max(q.w, 0.001);
    vec2 edge = smoothstep(vec2(0.0), vec2(0.05), uv) * smoothstep(vec2(0.0), vec2(0.05), 1.0 - uv);
    float k = q.w > 0.0 ? edge.x * edge.y * fxMirrorOn : 0.0;
    c = mix(c, texture2D(fxMirror, clamp(uv, 0.0, 1.0), blur).rgb, k);
  #endif
  return c;
}

#ifdef FX_CARS
uniform vec4 fxCars[FX_CARS];      // where each car is; w: 1 if it's there
uniform vec4 fxCarAxis[FX_CARS];   // xy: its forward, flat; z: its height at rest
/** Ambient light left under and round the cars: each blocks it like a box just above the road */
float fxCarShade(vec3 p) {
  float open = 1.0;
  for (int i = 0; i < FX_CARS; i++) {
    vec3 d = p - fxCars[i].xyz;
    vec2 f = fxCarAxis[i].xy;
    vec2 q = abs(vec2(d.x * -f.y + d.z * f.x, dot(d.xz, f))) - vec2(0.85, 2.05);
    float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float air = max(-d.y - fxCarAxis[i].z, 0.0);
    open *= 1.0 - 0.85 * fxCars[i].w * (1.0 - smoothstep(-0.55, 0.65 + air, dist)) / (1.0 + air * 3.0);
  }
  return open;
}
#endif
`;

/**
 * Sun shadows that soften with distance from what casts them (after "percentage-closer soft
 * shadows"). The shadow map only answers "is this lit?", so the caster's distance is felt out by
 * asking again from nearer the sun: still in shadow there, it's further off. The samples follow
 * the slope of the surface they land on, or a wide blur would shadow itself.
 */
export const SOFT_SHADOW = /* glsl */`
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS > 0
uniform vec2 fxShadow; // one metre across the shadow map, and one metre into it
float fxSoftShadow(sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 coord) {
  vec3 c = coord.xyz / coord.w;
  vec3 dx = dFdx(c);
  vec3 dy = dFdy(c);
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = abs(det) > 1e-14 ? vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det : vec2(0.0);
  slope = clamp(slope, -4.0 * fxShadow.y / fxShadow.x, 4.0 * fxShadow.y / fxShadow.x);
  float phi = fxDither(gl_FragCoord.xy) * PI2;
  c.z += bias;
  // Nothing in the way here or anywhere near: lit, as most of the screen is.
  float near = texture(map, c);
  for (int i = 0; i < 4; i++) {
    vec2 o = vogelDiskSample(i, 4, phi) * 0.5 * fxShadow.x;
    near += texture(map, vec3(c.xy + o, c.z + dot(slope, o) - 0.075 * fxShadow.y));
  }
  if (near > 4.999) return 1.0;
  float far = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vogelDiskSample(i, 4, phi) * 0.45 * fxShadow.x;
    float z = c.z + dot(slope, o);
    far += (1.0 - texture(map, vec3(c.xy + o, z - 2.0 * fxShadow.y))) * 0.9
      + (1.0 - texture(map, vec3(c.xy + o, z - 9.0 * fxShadow.y))) * 1.6;
  }
  float r = max((0.05 + far * 0.055) * fxShadow.x, 1.2 / size.x);
  float lit = 0.0;
  for (int i = 0; i < FX_TAPS; i++) {
    vec2 o = vogelDiskSample(i, FX_TAPS, phi) * r;
    lit += texture(map, vec3(c.xy + o, c.z + dot(slope, o) - r * 0.15 * fxShadow.y / fxShadow.x));
  }
  lit /= float(FX_TAPS);
  // The map ends some way off: fade out rather than stop at a line.
  vec2 e = abs(c.xy - 0.5) * 2.0;
  return mix(1.0, lit, intensity * (1.0 - smoothstep(0.82, 0.98, max(e.x, e.y))));
}
#else
#define fxSoftShadow getShadow
#endif
`;

/** What the surface is made of here: runs once its colour and roughness are known, before its normal */
export const SURFACE = /* glsl */`
float fxOpen = 1.0;
vec3 fxUp = inverseTransformDirection(normalize(vNormal), viewMatrix);
#ifdef FX_FLAT
  // Road, verge and what's painted on them: damp round the puddles, water in them; banked road drains.
  float fxIn = fxPuddle(vFxPos.xz) - (1.0 - smoothstep(0.985, 0.997, fxUp.y)) * 0.6;
  float fxDamp = smoothstep(-0.22, 0.0, fxIn);
  float fxPond = smoothstep(0.0, 0.05, fxIn);
  // Dust blown over it in drifts, thinner where it's damp.
  float fxDrift = smoothstep(0.15, 0.95, texture2D(fxNoise, vFxPos.xz * 0.011 + 0.4).g * 0.45 + texture2D(fxNoise, vFxPos.zx * 0.13).r * 0.3 + texture2D(fxNoise, vFxPos.xz * 0.61).b * 0.25) * fxSand.w * (1.0 - fxDamp);
  diffuseColor.rgb = mix(diffuseColor.rgb, fxSand.rgb * (0.6 + 0.5 * texture2D(fxNoise, vFxPos.xz * 0.9).b), fxDrift * 0.6);
  diffuseColor.rgb *= mix(1.0, 0.5, fxDamp);
  roughnessFactor = mix(roughnessFactor * mix(1.0, 0.6, fxDamp), 0.08, fxPond);
#endif
#ifdef FX_GROUND
  float fxIn = fxPool(vFxPos.xz);
  float fxDamp = smoothstep(-0.05, 0.0, fxIn);
  float fxPond = smoothstep(0.0, 0.012, fxIn);
  float fxDeep = max(fxIn, 0.0) * 5.0;
  diffuseColor.rgb *= mix(1.0, 0.45, fxDamp) * exp(-fxAbsorb * fxDeep);
  roughnessFactor = mix(roughnessFactor, 0.1, fxPond);
#endif
#ifdef FX_PROP
  // Weathering for props with no textures of their own: relief, roughness and occlusion laid on
  // from three sides, streaks down the walls, dirt and shade at the foot.
  vec3 fxSide = pow(abs(fxUp), vec3(4.0));
  fxSide /= fxSide.x + fxSide.y + fxSide.z;
  vec4 fxDx = texture2D(fxDetail, vFxPos.zy * 0.45);
  vec4 fxDy = texture2D(fxDetail, vFxPos.xz * 0.45);
  vec4 fxDz = texture2D(fxDetail, vFxPos.xy * 0.45);
  vec4 fxGrit = fxDx * fxSide.x + fxDy * fxSide.y + fxDz * fxSide.z;
  float fxStreak = texture2D(fxNoise, vec2((vFxPos.x + vFxPos.z) * 0.21, vFxPos.y * 0.03)).g;
  float fxDirt = clamp((1.0 - fxGrit.a) * 0.9 + fxStreak * 0.3 * (1.0 - fxSide.y) + exp(-vFxFoot * 1.4) * 0.45 - 0.2, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.42, 0.35), fxDirt * 0.75);
  roughnessFactor = clamp(roughnessFactor * mix(0.65, 1.3, fxGrit.b), 0.05, 1.0);
  fxOpen *= mix(1.0, fxGrit.a, 0.55);
#endif
#ifdef FX_FOOT
  fxOpen *= 1.0 - 0.55 * exp(-max(vFxFoot, 0.0) * 1.6);
#endif
#ifdef FX_WALL
  // Where the verge meets the barrier, each blocks the other's light.
  fxOpen *= 1.0 - 0.6 * exp(-vFxWall * 2.2);
#endif
#ifdef FX_CARS
  fxOpen *= fxCarShade(vFxPos);
#endif
#ifdef FX_CLIFF
  // Rock laid down in beds: bands of colour that wander a little along the wall, dark in the
  // gullies, scree at the foot.
  float fxWarp = texture2D(fxNoise, vFxPos.xz * 0.0021).r * 9.0;
  float fxBed = texture2D(fxNoise, vec2(0.37, (vFxPos.y + fxWarp) * 0.031)).r * 0.6 + texture2D(fxNoise, vec2(0.71, (vFxPos.y + fxWarp * 0.6) * 0.11)).g * 0.4;
  float fxGully = texture2D(fxNoise, vec2((vFxPos.x - vFxPos.z) * 0.011, vFxPos.y * 0.0022)).g;
  float fxFace = 1.0 - smoothstep(0.35, 0.75, fxUp.y);
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.52, 0.42, 0.40), vec3(1.35, 1.12, 0.95), smoothstep(0.3, 0.7, fxBed)), fxFace);
  fxOpen *= mix(1.0, 0.45 + 0.75 * fxGully, fxFace);
  diffuseColor.rgb *= mix(1.0, 0.6 + 0.5 * fxGully, fxFace);
#endif
#ifdef FX_WEAR
  // Scratches along the panels, chips down to the metal (most on edges and low on the body) and
  // rust round them, laid on from whichever side the panel faces.
  vec3 fxSkin = abs(cross(dFdx(vFxObj), dFdy(vFxObj)));
  vec2 fxOn = fxSkin.x > max(fxSkin.y, fxSkin.z) ? vFxObj.zy : fxSkin.y > fxSkin.z ? vFxObj.zx : vFxObj.xy;
  float fxPixel = max(length(fwidth(vFxObj)), 1e-5);
  float fxLod = log2(fxPixel * 256.0);
  float fxBend = smoothstep(9.0, 40.0, length(fwidth(normalize(vNormal))) / fxPixel);
  float fxPatch = textureLod(fxNoise, fxOn * 0.31 + 0.17, max(fxLod - 1.7, 0.0)).r;
  float fxFleck = textureLod(fxNoise, fxOn * 2.6, max(fxLod + 1.4, 0.0)).g * 0.6 + textureLod(fxNoise, fxOn * 7.3, max(fxLod + 2.9, 0.0)).r * 0.4;
  float fxBare = fxFleck + fxPatch * 0.3 + fxBend * 0.32 + smoothstep(0.1, -0.4, vFxObj.y) * 0.08;
  float fxChip = smoothstep(1.0, 1.04, fxBare);
  float fxRust = smoothstep(0.88, 1.02, fxBare) * (1.0 - fxChip);
  float fxLine = textureLod(fxNoise, vec2(fxOn.x * 0.21, fxOn.y * 5.3), max(fxLod + 2.4, 0.0)).r;
  float fxCross = textureLod(fxNoise, vec2(fxOn.x + fxOn.y * 0.6, (fxOn.y - fxOn.x * 0.6) * 21.0) * 0.27, max(fxLod + 2.5, 0.0)).g;
  float fxScratch = max(smoothstep(0.93, 0.985, fxLine) * smoothstep(0.35, 0.6, fxPatch), smoothstep(0.95, 0.99, fxCross) * smoothstep(0.5, 0.75, 1.0 - fxPatch));
  float fxWorn = clamp(max(fxChip, fxScratch * 0.75), 0.0, 1.0) * FX_WEAR;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.045, 0.016), fxRust * 0.75 * FX_WEAR);
  roughnessFactor = mix(roughnessFactor, 0.9, fxRust * 0.8 * FX_WEAR);
  metalnessFactor = mix(metalnessFactor, 0.0, fxRust * 0.8 * FX_WEAR);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.29, 0.28), fxWorn);
  metalnessFactor = mix(metalnessFactor, 0.85, fxWorn);
  roughnessFactor = mix(roughnessFactor, 0.42, fxWorn);
#endif
#ifdef FX_GRIME
  // Road dirt up a car's flanks, thrown up from the wheels.
  float fxMuck = smoothstep(0.12, -0.42, vFxObj.y + (texture2D(fxNoise, vFxObj.zy * 0.33 + vFxObj.x * 0.11).g - 0.5) * 0.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.038, 0.03), fxMuck * 0.6);
  roughnessFactor = mix(roughnessFactor, 0.85, fxMuck * 0.7);
#endif
`;

/** Once three has worked out the material: no lacquer where the paint is gone */
export const COAT = /* glsl */`
#if defined(FX_WEAR) && defined(USE_CLEARCOAT)
  material.clearcoat *= 1.0 - max(fxWorn, fxRust * 0.8);
#endif
`;

/** The normal, once the maps have had their say */
export const NORMAL = /* glsl */`
#ifdef FX_FLAT
  vec3 fxLevel = normalize(fxUp + vec3(fxRipple(vFxPos.xz, 0.35), 0.0).xzy * 0.03);
  normal = normalize(mix(normal, (viewMatrix * vec4(fxLevel, 0.0)).xyz, fxPond));
#endif
#ifdef FX_GROUND
  vec2 fxWave = fxRipple(vFxPos.xz, 0.12);
  vec3 fxLevel = normalize(vec3(fxWave.x * 0.16, 1.0, fxWave.y * 0.16));
  normal = normalize(mix(normal, (viewMatrix * vec4(fxLevel, 0.0)).xyz, fxPond));
#endif
#ifdef FX_PROP
  vec3 fxTilt = vec3(0.0, fxDx.g - 0.5, fxDx.r - 0.5) * fxSide.x + vec3(fxDy.r - 0.5, 0.0, fxDy.g - 0.5) * fxSide.y + vec3(fxDz.r - 0.5, fxDz.g - 0.5, 0.0) * fxSide.z;
  normal = normalize(normal + (viewMatrix * vec4(fxTilt * 0.9, 0.0)).xyz);
#endif
`;

/** Changes to the light that has landed: caustics, and light through thin cloth and water */
export const LIGHT = /* glsl */`
#if NUM_DIR_LIGHTS > 0
  // The sun is the last light worked out: directLight still holds it, shadow and all.
  #ifdef FX_GROUND
    vec3 fxInto = refract(normalize(vFxPos - cameraPosition), vec3(0.0, 1.0, 0.0), 0.75);
    vec2 fxBed = vFxPos.xz + fxInto.xz / max(-fxInto.y, 0.2) * fxDeep;
    float fxFocus = fxPond * smoothstep(0.0, 0.35, fxDeep) * exp(-fxDeep * 0.5);
    reflectedLight.directDiffuse *= 1.0 + (fxCaustic(fxBed) * 3.2 - 0.6) * fxFocus;
    // Sun scattered inside the water, most through the crests and looking toward the light.
    float fxThru = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
    reflectedLight.directDiffuse += directLight.color * fxScatter * fxPond * (1.0 - exp(-fxDeep * 1.6)) * (0.10 + 0.5 * fxThru) * (0.7 + (fxWave.x + fxWave.y) * 0.8);
  #endif
  #ifdef FX_GLIMMER
    // Sunlight thrown up by the water beside it, onto whatever stands near.
    vec2 fxNear = vFxPos.xz + fxUp.xz * 1.6;
    float fxSource = FX_GLIMMER;
    if (fxSource > 0.0) {
      float fxNet = fxCaustic(vFxPos.xz * 1.6 + vFxPos.y * vec2(1.1, 0.8));
      reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * RECIPROCAL_PI * fxNet * fxSource * (1.0 - abs(fxUp.y) * 0.7);
    }
  #endif
  #ifdef FX_CLOTH
    // Thin cloth: what lands on its far side comes through, tinted twice by the dye.
    float fxBack = saturate(dot(-normal, directLight.direction) * 0.8 + 0.2);
    float fxAhead = pow(saturate(dot(-geometryViewDir, normalize(directLight.direction + normal * 0.25))), 5.0);
    reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * sqrt(diffuseColor.rgb) * RECIPROCAL_PI * (fxBack * 0.9 + fxAhead * 1.8);
  #endif
#endif
`;

/** After every light: occlusion on the ambient light, then the rim */
export const OCCLUDE = /* glsl */`
reflectedLight.indirectDiffuse *= fxOpen;
reflectedLight.indirectSpecular *= fxOpen;
reflectedLight.directDiffuse *= mix(1.0, fxOpen, 0.25);
`;

export const RIM = /* glsl */`
#ifdef FX_RIM
  // Edges turned away from the eye catch the sky, and the sun when it's behind them (Fresnel).
  float fxEdge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 5.0);
  float fxBehind = pow(saturate(dot(normalize(vFxPos - cameraPosition), fxSunDir)), 2.0);
  vec3 fxOut = inverseTransformDirection(normal, viewMatrix);
  outgoingLight += fxRim * fxEdge * FX_RIM * (0.35 + 0.65 * saturate(fxOut.y * 0.5 + 0.5) + fxBehind * 1.4) * fxOpen;
#endif
`;

/** Last, on the finished pixel: water's reflection, the fog as three draws it, then the mist */
export const FINISH = (fog: string) => /* glsl */`
#if defined(FX_FLAT) || defined(FX_GROUND)
  if (fxDamp > 0.0) {
    float fxGraze = pow(1.0 - saturate(dot(fxLevel, normalize(cameraPosition - vFxPos))), 5.0);
    #ifdef FX_FLAT
      // A damp road gives a faint, smeared reflection; a puddle a clear one.
      float fxK = mix(0.25 * fxGraze * fxDamp, 0.04 + 0.86 * fxGraze, fxPond) * mix(0.5, 1.0, fxOpen);
      vec3 fxSeen = fxReflection(vFxPos, fxLevel, 14.0, mix(3.0, 0.0, fxPond));
    #else
      float fxK = (0.03 + 0.87 * fxGraze) * fxPond;
      vec3 fxSeen = fxReflection(vFxPos, fxLevel, 45.0, 0.0);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fxSeen, fxK);
  }
#endif
${fog}
gl_FragColor.rgb = fxAir(gl_FragColor.rgb, vFxPos);
`;

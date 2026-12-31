import * as THREE from 'three';
import type { UtilityItem } from '@roost/match/types';
import { utilityColor } from '../map/utility';
import type { Pattern, Patterns } from './textures';

/** Patterns per metre, across and up, and how many go by in a second. */
type Layer = readonly [pattern: Pattern, across: number, up: number, driftAcross: number, driftUp: number];

export interface Look {
  /** From the darkest part of the pattern to the brightest. */
  deep: string;
  mid: string;
  bright: string;
  layers: readonly [Layer, Layer];
  /** How much of the first, the second, and the two where they meet. */
  mix: readonly [number, number, number];
  /** How far the flow pulls the pattern about, in patterns. */
  bend?: number;
  /** The glow where the surface turns away from the eye. */
  rim?: string;
  rimStrength?: number;
  /** What the top of a wall does: water breaks, fire licks, gas drifts off. */
  top?: 'crest' | 'flame' | 'wisp';
  /** Wires with holes between them instead of a closed surface. */
  net?: boolean;
  opacity?: number;
}

const WATER: Look = {
  deep: '#0a4a63', mid: '#1c93a8', bright: '#c8fbf4', rim: '#7ff0ea', rimStrength: 0.7, bend: 0.12, top: 'crest',
  layers: [['water', 0.28, 0.2, 0.05, -0.16], ['water', 0.17, 0.11, -0.04, -0.09]], mix: [0.75, 0.55, 0.3],
};
const GAS: Look = {
  deep: '#0b2410', mid: '#2f8a2c', bright: '#b6f25a', rim: '#8be04a', rimStrength: 0.5, bend: 0.2, top: 'wisp',
  layers: [['clouds', 0.16, 0.12, 0.03, -0.05], ['swirl', 0.22, 0.16, -0.03, -0.08]], mix: [0.55, 0.35, 0.5],
};
const FIRE: Look = {
  deep: '#c22a06', mid: '#ff8416', bright: '#fff0a0', bend: 0.1, top: 'flame',
  layers: [['fire', 0.45, 0.3, 0.02, -0.75], ['fire', 0.28, 0.2, -0.03, -0.5]], mix: [0.5, 0.5, 0.2],
};
const ICE: Look = {
  deep: '#6fb4cc', mid: '#b4e2ee', bright: '#ffffff', rim: '#ffffff', rimStrength: 0.6, bend: 0.02,
  layers: [['swirl', 0.22, 0.4, 0, 0], ['clouds', 0.3, 0.6, 0, 0]], mix: [0.6, 0.5, 0],
};
const smoke = (deep: string, mid: string, bright: string, rim: string, layers: Look['layers'], extra: Partial<Look> = {}): Look => ({
  deep, mid, bright, rim, rimStrength: 0.45, bend: 0.16, mix: [0.6, 0.45, 0.25], layers, ...extra,
});

/**
 * How each ability looks in the game. Harbor's water, Phoenix's fire and the patterns on Omen's
 * and Jett's smokes are the game's own; the rest is matched to it by eye with those patterns.
 */
const LOOKS: Record<string, Look> = {
  'High Tide': WATER, Cove: { ...WATER, top: undefined }, Reckoning: { ...WATER, top: undefined }, 'Storm Surge': { ...WATER, top: undefined },
  'Toxic Screen': GAS, 'Poison Cloud': { ...GAS, top: undefined }, "Viper's Pit": { ...GAS, top: undefined },
  'Snake Bite': { ...GAS, deep: '#2a5a08', mid: '#6cc41e', bright: '#e6ff7a', top: undefined, layers: [['water', 0.5, 0.5, 0.05, 0.04], ['clouds', 0.4, 0.4, -0.04, 0.03]] },
  Blaze: FIRE, 'Hot Hands': FIRE, Incendiary: FIRE,
  'Mosh Pit': { ...GAS, deep: '#2c6b12', mid: '#8fe02c', bright: '#f4ff9a', top: undefined, layers: [['curls', 0.4, 0.4, 0.04, 0.03], ['clouds', 0.3, 0.3, -0.03, 0.02]] },
  'Barrier Orb': ICE, 'Slow Orb': ICE,
  'Dark Cover': smoke('#0c0a20', '#2a2560', '#7d74e8', '#6a5fd0', [['veins', 0.12, 0.2, 0.05, -0.01], ['clouds', 0.1, 0.12, 0.03, 0.01]], { mix: [0.45, 0.45, 0.35] }),
  Ruse: smoke('#4a2a6e', '#a45fc4', '#ffc4ee', '#f59be0', [['curls', 0.13, 0.16, 0.03, -0.02], ['clouds', 0.12, 0.14, -0.03, 0.02]], { mix: [0.35, 0.6, 0.15] }),
  Nebula: smoke('#0e0828', '#4a2596', '#d9b8ff', '#9a6bff', [['clouds', 0.11, 0.13, 0.02, 0.01], ['swirl', 0.16, 0.2, -0.02, 0.01]], { mix: [0.4, 0.3, 0.5] }),
  'Sky Smoke': smoke('#5a4238', '#a8856c', '#e8cdb0', '#ffb070', [['clouds', 0.12, 0.14, 0.02, 0.01], ['soft', 0.15, 0.15, -0.02, 0.01]]),
  Cloudburst: smoke('#8fa6b2', '#cfdde2', '#ffffff', '#ffffff', [['wind', 0.1, 0.2, 0.12, 0], ['gust', 0.12, 0.16, 0.08, 0.02]], { mix: [0.8, 0.35, 0] }),
  'Cyber Cage': smoke('#0d2c44', '#2f86b4', '#c4f2ff', '#8fe0ff', [['gust', 0.2, 0.05, 0, -0.2], ['clouds', 0.16, 0.1, 0.02, -0.06]]),
  Waveform: smoke('#241a5c', '#7a62dc', '#e2d6ff', '#a890ff', [['curls', 0.12, 0.28, 0.05, 0], ['wind', 0.1, 0.16, 0.06, 0]], { mix: [0.4, 0.5, 0.15] }),
  'Barrier Mesh': { deep: '#1a5f8a', mid: '#58c4ff', bright: '#e8fbff', net: true, layers: [['soft', 0.3, 0.3, 0.1, 0.2], ['soft', 0.2, 0.2, -0.1, 0.1]], mix: [0.6, 0.6, 0] },
};
LOOKS.Dissipate = LOOKS.Nebula;
LOOKS.GravNet = LOOKS['Barrier Mesh'];

/** Anything else keeps its colour on the map, with a drifting pattern on it. */
export function lookOf(item: Pick<UtilityItem, 'ability' | 'kind'>): Look {
  const known = LOOKS[item.ability];
  if (known) return known;
  const color = new THREE.Color(utilityColor(item));
  const shade = (by: number, towards: number) => `#${color.clone().lerp(new THREE.Color(towards), by).getHexString()}`;
  return smoke(shade(0.6, 0x000000), shade(0.1, 0x000000), shade(0.6, 0xffffff), shade(0.4, 0xffffff),
    [['clouds', 0.14, 0.14, 0.02, 0.02], ['swirl', 0.2, 0.2, -0.02, 0.01]]);
}

const VERTEX = /* glsl */ `
attribute vec2 place;
varying vec2 vPlace;
varying vec3 vFacing;
varying vec3 vEye;
varying vec2 vMiddle;
varying float vSide;
#include <fog_pars_vertex>
void main() {
  vPlace = place;
  vMiddle = position.xz;
  vSide = uv.x;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vFacing = normalMatrix * normal;
  vEye = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D first, second, flow;
uniform vec4 firstMove, secondMove;
uniform vec3 deep, mid, bright, rim, blend;
uniform float seconds, bend, rimStrength, opacity, tall, disc;
varying vec2 vPlace;
varying vec3 vFacing;
varying vec3 vEye;
varying vec2 vMiddle;
varying float vSide;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec2 pull = (texture2D(flow, vPlace * vec2(firstMove.x, 0.08) + seconds * 0.02).rg - 0.5) * bend;
  float a = texture2D(first, vPlace * firstMove.xy + seconds * firstMove.zw + pull).r;
  float b = texture2D(second, vPlace * secondMove.xy + seconds * secondMove.zw - pull).r;
  float value = a * blend.x + b * blend.y + a * b * blend.z;
  float glow = 0.0;
  #ifdef TALL
    float up = vPlace.y / tall;
    float ragged = texture2D(flow, vec2(vPlace.x * 0.11 + seconds * 0.05, seconds * 0.04)).r;
  #endif
  #ifdef CREST
    float left = tall - vPlace.y - (0.25 + 0.5 * ragged) - 0.3 * b;
    if (left < 0.0) discard;
    glow = smoothstep(0.45, 0.0, left) + 0.7 * smoothstep(0.5 + 0.4 * a, 0.0, vPlace.y);
    value += 0.12 * up;
  #endif
  #ifdef WISP
    float left = (1.0 - up) * 3.0 - (1.0 - value) * 1.2 - 0.5 * ragged;
    if (left < 0.0) discard;
    value *= 0.75 + 0.35 * up;
  #endif
  #ifdef FLAME
    // Hot at the foot, and only the brightest tongues reach the top.
    value = value + 0.5 * (1.0 - up) - 0.62 * up * up;
    #ifdef CARD
      // A tongue: widest low down, bending more towards its tip, so the card's own edges never show.
      float lean = vSide + 2.4 * (ragged - 0.5) * up;
      float wide = 0.45 + 1.1 * up - 1.55 * up * up;
      value += 0.25 - 1.1 * smoothstep(0.1, 1.0, abs(lean) / max(wide, 0.02)) + 0.5 * (a - 0.5) - 1.5 * smoothstep(0.7, 1.0, abs(vSide));
    #endif
    if (value < 0.3) discard;
    value = value * 0.95 - 0.2;
  #endif
  #ifdef DISC
    float out_ = length(vMiddle) / 100.0;
    float reach = disc - 0.35 * a;
    if (out_ > reach) discard;
    glow = smoothstep(0.22, 0.0, reach - out_);
  #endif
  #ifdef NET
    vec2 across = vec2(vPlace.x + vPlace.y, vPlace.x - vPlace.y) * 1.8;
    vec2 wire = abs(fract(across) - 0.5);
    float near = 0.5 - max(wire.x, wire.y);
    float width = 0.035 + fwidth(across.x) * 0.5;
    if (near > width) discard;
    glow = 1.0 - smoothstep(0.0, width, near);
  #endif
  vec3 color = mix(deep, mid, smoothstep(0.12, 0.55, value));
  color = mix(color, bright, max(smoothstep(0.6, 0.95, value), clamp(glow, 0.0, 1.0) * 0.85));
  float edge = 1.0 - abs(dot(normalize(vFacing), normalize(vEye)));
  color += rim * rimStrength * pow(edge, 3.0);
  gl_FragColor = vec4(color, opacity);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface SurfaceOptions {
  /** A wall or flame this many metres tall, whose top breaks up. */
  tall?: number;
  /** One tongue of fire, which narrows to the sides. */
  card?: boolean;
  /** A round patch with this radius in metres. */
  disc?: number;
  /** Something round has to meet itself after this many metres, so the pattern is fitted to it. */
  around?: number;
}

export type Surface = THREE.ShaderMaterial;

/** The painted surface of an ability. Set `uniforms.seconds` from the replay's clock, so it stops when the replay does. */
export function surfaceOf(look: Look, patterns: Patterns, { tall, card, disc, around }: SurfaceOptions = {}): Surface {
  const fit = (perMetre: number) => (around ? Math.max(1, Math.round(perMetre * around)) / around : perMetre);
  const [first, second] = look.layers;
  const defines: Record<string, string> = {};
  if (tall && look.top) defines.TALL = defines[look.top.toUpperCase()] = '';
  if (card) defines.CARD = '';
  if (disc) defines.DISC = '';
  if (look.net) defines.NET = '';
  const opacity = look.opacity ?? 1;
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, defines, side: THREE.DoubleSide, fog: true, transparent: opacity < 1, depthWrite: opacity === 1,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      first: patterns.uniform(first[0]), second: patterns.uniform(second[0]), flow: patterns.uniform('flow'),
      firstMove: { value: new THREE.Vector4(fit(first[1]), first[2], first[3], first[4]) },
      secondMove: { value: new THREE.Vector4(fit(second[1]), second[2], second[3], second[4]) },
      deep: { value: new THREE.Color(look.deep) }, mid: { value: new THREE.Color(look.mid) }, bright: { value: new THREE.Color(look.bright) },
      rim: { value: new THREE.Color(look.rim ?? '#000000') }, rimStrength: { value: look.rim ? look.rimStrength ?? 0.5 : 0 },
      blend: { value: new THREE.Vector3(...look.mix) }, bend: { value: look.bend ?? 0 },
      seconds: { value: 0 }, opacity: { value: opacity }, tall: { value: tall ?? 1 }, disc: { value: disc ?? 0 },
    },
  });
}

/** Where on the pattern each corner of a geometry is, in metres. */
export function placed(geometry: THREE.BufferGeometry, at: (i: number, position: THREE.BufferAttribute) => readonly [number, number]): THREE.BufferGeometry {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const places = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) places.set(at(i, position), i * 2);
  geometry.setAttribute('place', new THREE.BufferAttribute(places, 2));
  return geometry;
}

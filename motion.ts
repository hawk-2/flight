/** How a player's body moves at any moment, worked out from where they went. The same moment always gives the same pose. */
import { sampleTrack, type Sample } from '@roost/match/track';
import type { DuelClip, Hit, Track, Vec3 } from '@roost/match/types';
import type { Reload } from './guns';

/** The animations were made for these speeds, in cm/s, and lengths, in cm for one round of steps. */
const RUN = { speed: 540, stride: 324 };
const WALK = { speed: 335, stride: 290 };
const CROUCH_STRIDE = 224;
const EYE = { stand: 76, crouch: 58 };
const STEP_MS = 16;
const SPEED_MS = 50;
/** Falling faster than this, in cm/s², for this long is a jump or a drop rather than stairs. */
const FREE_FALL = 800;
const SHORTEST_AIR_MS = 180;
const LAND_MS = 260;
const RECOIL_MS = 130;
/** How long the dead are shown: the game takes them away half a second after they settle. */
export const DEAD_MS = 1600;

/** Parts of the named animations, adding up to 1. */
export type Mix = Map<string, number>;

export interface Air { from: number; to: number; up: boolean }

export interface Motion {
  now: Sample;
  mix: Mix;
  /** Where in the round of steps, 0 to 1. */
  step: number;
  /** For the jump, fall and landing animations: how long they've been going, in ms. */
  sinceAir: number;
  /** 0 standing to 1 crouched. */
  crouch: number;
  /** 1 at a shot, falling to 0. */
  kick: number;
  /** How much of the reload is done, 0 to 1. Null when not reloading. */
  reload: number | null;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ramp = (v: number, from: number, to: number) => { const t = clamp((v - from) / (to - from)); return t * t * (3 - 2 * t); };

/** Which animations fit a movement, and how much of each. Heading: degrees clockwise from where the player faces. */
export function mixFor({ speed, heading, crouch, aim }: { speed: number; heading: number; crouch: number; aim: number }): Mix {
  const mix: Mix = new Map();
  const add = (name: string, part: number) => {
    if (part <= 0.001) return;
    // There is no running with the sights up.
    const aimed = name.startsWith('run') ? 0 : aim;
    if (aimed < 1) mix.set(name, (mix.get(name) ?? 0) + part * (1 - aimed));
    if (aimed > 0) mix.set(`aim${name[0].toUpperCase()}${name.slice(1)}`, part * aimed);
  };
  const quarter = (((heading % 360) + 360) % 360) / 90;
  const side = Math.floor(quarter) % 4;
  // Mostly one direction, with a quick blend halfway between two.
  const next = ramp(quarter - Math.floor(quarter), 0.25, 0.75);
  const sides = [[['', 'E', 'S', 'W'][side], 1 - next], [['', 'E', 'S', 'W'][(side + 1) % 4], next]] as const;
  const move = ramp(speed, 15, 130);
  const run = ramp(speed, WALK.speed + 30, RUN.speed - 60);
  add('stand', (1 - move) * (1 - crouch));
  add('crouch', (1 - move) * crouch);
  for (const [name, part] of sides) {
    add(`crouchWalk${name}`, move * crouch * part);
    add(`walk${name}`, move * (1 - crouch) * (1 - run) * part);
    add(`run${name}`, move * (1 - crouch) * run * part);
  }
  return mix;
}

/** When a player was off the ground. */
export function airTimes(track: Track): Air[] {
  const start = track.t_ms[0];
  const end = track.t_ms.at(-1)!;
  const z = (t: number) => sampleTrack(track, t)!.position.z;
  const found: Air[] = [];
  let from: number | null = null;
  for (let t = start + 48; t <= end; t += STEP_MS) {
    const falls = (z(t + 48) - 2 * z(t) + z(t - 48)) / 0.048 ** 2 < -FREE_FALL;
    if (falls && from === null) from = t;
    if (from !== null && (!falls || t + STEP_MS > end)) {
      if (t - from >= SHORTEST_AIR_MS) found.push({ from, to: t, up: z(from + 48) > z(from) + 8 });
      from = null;
    }
  }
  return found;
}

export interface MotionSource {
  track: Track;
  shots?: readonly number[];
  zoomed?: readonly { t_ms: number; level: number }[];
  reloads?: readonly Reload[];
}

/** Prepares a player's movements. The returned function gives them at a time. */
export function motionOf({ track, shots = [], zoomed = [], reloads = [] }: MotionSource): (time: number) => Motion {
  const start = track.t_ms[0];
  const airs = airTimes(track);
  const at = (t: number) => sampleTrack(track, t)!;
  const crouchAt = (sample: Sample) => clamp((EYE.stand - sample.eyeHeight) / (EYE.stand - EYE.crouch));
  const pace = (t: number) => {
    const a = at(t - SPEED_MS).position;
    const b = at(t + SPEED_MS).position;
    return { x: ((b.x - a.x) * 1000) / (2 * SPEED_MS), y: ((b.y - a.y) * 1000) / (2 * SPEED_MS) };
  };
  // Steps follow the ground covered, so that feet don't slide.
  const steps = [0];
  for (let t = start + STEP_MS; t <= track.t_ms.at(-1)! + STEP_MS; t += STEP_MS) {
    const { x, y } = pace(t);
    const speed = Math.hypot(x, y);
    const upright = WALK.stride + (RUN.stride - WALK.stride) * ramp(speed, WALK.speed + 30, RUN.speed - 60);
    const crouch = crouchAt(at(t));
    steps.push(steps.at(-1)! + (speed * STEP_MS) / 1000 / (upright * (1 - crouch) + CROUCH_STRIDE * crouch));
  }
  const stepAt = (t: number) => {
    const i = Math.max(0, Math.min(steps.length - 1, (t - start) / STEP_MS));
    const low = Math.floor(i);
    return steps[low] + ((steps[low + 1] ?? steps[low]) - steps[low]) * (i - low);
  };
  const aimAt = (t: number) => {
    const last = zoomed.filter(z => z.t_ms <= t).at(-1);
    const before = zoomed.filter(z => z.t_ms <= t).at(-2);
    if (!last) return 0;
    const to = last.level > 0 ? 1 : 0;
    const from = (before?.level ?? 0) > 0 ? 1 : 0;
    return from + (to - from) * ramp(t - last.t_ms, 0, 160);
  };

  return time => {
    const now = at(time);
    const { x, y } = pace(time);
    const crouch = crouchAt(now);
    const mix = mixFor({ speed: Math.hypot(x, y), heading: (Math.atan2(y, x) * 180) / Math.PI - now.yaw, crouch, aim: aimAt(time) });
    const air = airs.find(a => time >= a.from - 40 && time < a.to + LAND_MS);
    let sinceAir = 0;
    if (air) {
      const landed = time >= air.to;
      const part = landed ? 1 - ramp(time - air.to, 0, LAND_MS) : ramp(time - air.from, -40, 90);
      for (const [name, weight] of mix) mix.set(name, weight * (1 - part));
      mix.set(landed ? 'land' : crouch > 0.5 ? 'crouchFall' : air.up ? 'jump' : 'fall', part);
      sinceAir = Math.max(0, time - (landed ? air.to : air.from));
    }
    const shot = shots.filter(t => t <= time).at(-1);
    const load = reloads.find(({ from, to }) => time >= from && time < to);
    return {
      now, mix, step: ((stepAt(time) % 1) + 1) % 1, sinceAir, crouch,
      kick: shot === undefined ? 0 : Math.max(0, 1 - (time - shot) / RECOIL_MS) ** 2,
      reload: load ? (time - load.from) / load.whole : null,
    };
  };
}

export interface Death {
  t_ms: number;
  /** The game's own death animation for the hit. */
  clip: string;
}

const LEGS = /Hip|Knee|Foot|Toe|Splitter/;

/** The game picks how someone falls from where they were hit, which side it came from and how hard. */
export function deathClip({ yaw, position }: Pick<Sample, 'yaw' | 'position'>, from: Vec3 | null, hit: Pick<Hit, 'bone' | 'damage'> | null, headshot = false): string {
  const turn = from ? ((((Math.atan2(from.y - position.y, from.x - position.x) * 180) / Math.PI - yaw) % 360) + 540) % 360 - 180 : 0;
  const side = Math.abs(turn) <= 45 ? 'Front' : Math.abs(turn) >= 135 ? 'Back' : turn > 0 ? 'Right' : 'Left';
  if (headshot || /Head|Neck/.test(hit?.bone ?? '')) return `deathHead${side}${(hit?.damage ?? 100) >= 80 ? 'LG' : 'SM'}`;
  if (LEGS.test(hit?.bone ?? '')) return `deathLeg${side}LG`;
  return `deathBody${side}${(hit?.damage ?? 100) >= 30 ? 'LG' : 'SM'}`;
}

/** When and how a player in the duel died, if they did. `end` is the death that ended it, whoever caused it. */
export function deathOf(clip: Pick<DuelClip, 'hits' | 'tracks' | 'others'>, player: string, end: { t_ms: number; victim_id: string; killer_id: string | null; headshot?: boolean | null } | null): Death | null {
  if (!end || end.victim_id !== player) return null;
  const me = sampleTrack(clip.tracks[player], end.t_ms)!;
  const killer = end.killer_id === null ? null : clip.tracks[end.killer_id] ?? clip.others?.find(o => o.player.player_id === end.killer_id)?.track;
  const from = killer ? sampleTrack(killer, end.t_ms)?.position ?? null : null;
  const hit = clip.hits.filter(h => h.victim_id === player && h.t_ms <= end.t_ms + 1).sort((a, b) => a.t_ms - b.t_ms).at(-1) ?? null;
  return { t_ms: end.t_ms, clip: deathClip(me, from, hit?.killed ? hit : null, !!end.headshot) };
}

/**
 * Where a player's crosshair was beside the opponent's head: right before the duel, while they adjusted, and at
 * each shot. Definitions, evidence and limits are in docs/crosshair.md. The cut-offs are provisional.
 */
import { HEAD_ABOVE_EYE, otherPlayer } from '@roost/match/duel';
import { firedMoving, MOVING_MPS, speedAt } from './movement';
import { sampleTrack, type Sample } from '@roost/match/track';
import type { DuelClip, Engagement, Vec3 } from '@roost/match/types';

/** A head's width in cm: the unit everything beside the head is told in. */
export const HEAD_CM = 20;
/** The opponent's body around the centre of the head, in head widths. The same box as docs/aim-errors.md. */
export const BODY = { side: 1.25, above: 0.75, below: 7.5 };
/** Further to a side than this, a shot wasn't meant for this opponent. As in docs/aim-errors.md. */
const NOT_AT_THEM = 10;
/** Half of the game's 103 degree view. */
const ON_SCREEN_DEG = 51.5;
/** Closer to the side than this at first sight counts as aimed already, and this far as wide (docs/metrics.md, docs/aim-errors.md). */
const PRE_AIM_DEG = 5;
const WIDE_DEG = 10;
/** The crosshair is being moved when it turns this fast, measured over SPEED_MS. */
const TURN_DEG_PER_S = 30;
const SPEED_MS = 24;
/** A smaller turn than this is a twitch and isn't counted. */
const MIN_MOVE_DEG = 0.4;
export const STEP_MS = 8;
const DEG = 180 / Math.PI;

/** Beside the centre of the opponent's head. Right and up are positive. */
export interface Offset {
  /** In head widths at the opponent's distance. */
  x: number; y: number;
  /** The same in degrees. */
  xDeg: number; yDeg: number;
  /** The whole angle from the crosshair to the head. */
  deg: number;
}

const wrap = (deg: number) => ((deg + 540) % 360 + 360) % 360 - 180;
const eyeOf = (s: Sample): Vec3 => ({ ...s.position, z: s.position.z + s.eyeHeight });
const headOf = (s: Sample): Vec3 => ({ ...s.position, z: s.position.z + s.eyeHeight + HEAD_ABOVE_EYE });

function beside(eye: Vec3, yaw: number, pitch: number, head: Vec3): Offset {
  const [dx, dy, dz] = [head.x - eye.x, head.y - eye.y, head.z - eye.z];
  const xDeg = wrap(yaw - Math.atan2(dy, dx) * DEG);
  const yDeg = wrap(pitch) - Math.atan2(dz, Math.hypot(dx, dy)) * DEG;
  const heads = (deg: number) => (Math.tan(Math.max(-89, Math.min(89, deg)) / DEG) * Math.hypot(dx, dy, dz)) / HEAD_CM;
  // Not the two parts put together: far from level, a degree of yaw is less than a degree.
  const [a, b] = [wrap(pitch) / DEG, Math.atan2(dz, Math.hypot(dx, dy))];
  const cos = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(xDeg / DEG);
  return { x: heads(xDeg), y: heads(yDeg), xDeg, yDeg, deg: Math.acos(Math.max(-1, Math.min(1, cos))) * DEG };
}

export const onBody = ({ x, y }: Pick<Offset, 'x' | 'y'>) => Math.abs(x) <= BODY.side && y <= BODY.above && y >= -BODY.below;

/** The crosshair at `t`, with the opponent where they were on the player's screen. */
export function crosshairAt(clip: DuelClip, playerId: string, t: number, delayMs: number): Offset | null {
  const [mine, theirs] = [clip.tracks[playerId], clip.tracks[otherPlayer(clip, playerId)]];
  const [me, them] = [mine && sampleTrack(mine, t), theirs && sampleTrack(theirs, t - delayMs)];
  return me && them ? beside(eyeOf(me), me.yaw, me.pitch, headOf(them)) : null;
}

export interface Move { from: number; to: number; deg: number }

/** Every time the player turned their view between two moments. A turn back the other way is a new one. */
export function movesBetween(clip: DuelClip, playerId: string, from: number, to: number): Move[] {
  const track = clip.tracks[playerId];
  const moves: Move[] = [];
  let open: (Move & { x: number; y: number }) | null = null;
  const close = () => {
    if (open && open.deg >= MIN_MOVE_DEG) moves.push({ from: open.from, to: open.to, deg: open.deg });
    open = null;
  };
  for (let t = from; t < to; t += STEP_MS) {
    const [a, b] = [sampleTrack(track, t - SPEED_MS / 2)!, sampleTrack(track, t + SPEED_MS / 2)!];
    const [x, y] = [wrap(b.yaw - a.yaw), wrap(b.pitch) - wrap(a.pitch)];
    if ((Math.hypot(x, y) * 1000) / SPEED_MS < TURN_DEG_PER_S) { close(); continue; }
    if (open && open.x * x + open.y * y < 0) close();
    const start: number = open?.from ?? t;
    const until = Math.min(t + STEP_MS, to);
    const [first, last] = [sampleTrack(track, start)!, sampleTrack(track, until)!];
    open = { from: start, to: until, x, y, deg: Math.hypot(wrap(last.yaw - first.yaw), wrap(last.pitch) - wrap(first.pitch)) };
  }
  close();
  return moves;
}

export type Placed = 'on' | 'near' | 'wide' | 'off_screen';

export interface ShotMark extends Pick<Offset, 'x' | 'y'> { t_ms: number; hit: boolean;
  /** Where the crosshair was. `x` and `y` are where the bullet went, when it had one path. */
  aim: Offset;
  /** How far the bullet left the crosshair, in head widths. Null for a shotgun. */
  stray: number | null;
  /** The shooter's speed in metres a second, and whether that's too fast for the gun. Null when it isn't known or doesn't matter. */
  mps: number | null; moving: boolean | null;
}

export interface CrosshairStory {
  /** The crosshair at any time. Before first sight it's against the spot where the opponent was about to appear. */
  at(t: number): Offset;
  /** When the opponent came into view, on the player's screen. */
  sight: { t_ms: number; at: Offset; placed: Placed; /** False: it's when the other player had them in view. */ own: boolean } | null;
  /** From first sight to the first shot, or to the end when there was none. Degrees the player turned, and how often. */
  adjust: { from: number; to: number; deg: number; moves: Move[]; at: Offset } | null;
  shots: ShotMark[];
  /** From the first shot to the last: how much of it the crosshair was on the body. Null for a single shot. */
  held: number | null;
}

export function placedAt(at: Offset): Placed {
  const side = Math.abs(at.xDeg);
  return side > ON_SCREEN_DEG ? 'off_screen' : side >= WIDE_DEG ? 'wide' : side >= PRE_AIM_DEG ? 'near' : 'on';
}

export function crosshairStory(clip: DuelClip, playerId: string, engagement: Engagement | null, delayMs: number): CrosshairStory | null {
  const [mine, theirs] = [clip.tracks[playerId], clip.tracks[otherPlayer(clip, playerId)]];
  if (!mine?.t_ms.length || !theirs?.t_ms.length) return null;
  const at = (t: number) => crosshairAt(clip, playerId, t, delayMs)!;

  const seen = new Set<number>();
  const shots = clip.shots
    .filter(shot => shot.player_id === playerId && shot.t_ms >= (engagement?.first_shot_ms ?? -Infinity) && !seen.has(shot.t_ms) && seen.add(shot.t_ms))
    .sort((a, b) => a.t_ms - b.t_ms)
    .flatMap((shot): ShotMark[] => {
      const head = headOf(sampleTrack(theirs, shot.t_ms - delayMs)!);
      // The shot's own record of where the player looked is finer than the movement track.
      const known = shot.error_yaw_deg != null && shot.error_pitch_deg != null ? beside(shot.eye, 0, 0, headOf(sampleTrack(theirs, shot.t_ms)!)) : null;
      const aim = known ? beside(shot.eye, -known.xDeg - shot.error_yaw_deg!, -known.yDeg - shot.error_pitch_deg!, head) : at(shot.t_ms);
      if (Math.abs(aim.x) > NOT_AT_THEM || Math.abs(aim.xDeg) > 90) return [];
      let { x, y } = aim;
      // A shotgun's pellets don't have one place they went.
      if (shot.directions.length === 1) {
        const [d] = shot.directions;
        ({ x, y } = beside(shot.eye, Math.atan2(d.y, d.x) * DEG, Math.atan2(d.z, Math.hypot(d.x, d.y)) * DEG, head));
      }
      const mps = speedAt(mine, shot.t_ms);
      return [{
        t_ms: shot.t_ms, hit: shot.hit !== false, x, y, aim,
        stray: shot.directions.length === 1 ? Math.hypot(x - aim.x, y - aim.y) : null,
        mps, moving: mps === null || firedMoving(shot.weapon) ? null : mps > MOVING_MPS,
      }];
    });

  const own = engagement?.first_sight_ms ?? null;
  const known = own ?? (engagement ? null : clip.first_sight_ms ?? null);
  // The opponent reaches the player's screen a little after the server has them in view.
  const sightAt = known === null ? null : known + delayMs;
  const stop = shots[0]?.t_ms ?? clip.end_ms;
  let sight: CrosshairStory['sight'] = null;
  let adjust: CrosshairStory['adjust'] = null;
  let near = at;
  if (sightAt !== null && sightAt <= stop) {
    const offset = at(sightAt);
    sight = { t_ms: sightAt, at: offset, placed: placedAt(offset), own: own !== null };
    const spot = headOf(sampleTrack(theirs, sightAt - delayMs)!);
    near = t => {
      if (t >= sightAt) return at(t);
      const me = sampleTrack(mine, t)!;
      return beside(eyeOf(me), me.yaw, me.pitch, spot);
    };
    const moves = movesBetween(clip, playerId, sightAt, stop);
    adjust = { from: sightAt, to: stop, deg: moves.reduce((sum, move) => sum + move.deg, 0), moves, at: at(stop) };
  }

  let held: number | null = null;
  const last = shots.at(-1);
  if (last && last.t_ms > shots[0].t_ms) {
    let [on, all] = [0, 0];
    for (let t = shots[0].t_ms; t <= last.t_ms; t += STEP_MS, all++) if (onBody(at(t))) on++;
    held = on / all;
  }
  return { at: near, sight, adjust, shots, held };
}

/** The angle from the crosshair to the head over the whole clip, for the graph under the timeline. */
export function errorTrace(clip: DuelClip, playerId: string, delayMs: number): { t_ms: number[]; error_deg: number[] } | null {
  const track = clip.tracks[playerId];
  if (!track?.t_ms.length || !clip.tracks[otherPlayer(clip, playerId)]?.t_ms.length) return null;
  const t_ms = track.t_ms.filter(t => t >= clip.start_ms && t <= clip.end_ms);
  return { t_ms, error_deg: t_ms.map(t => crosshairAt(clip, playerId, t, delayMs)!.deg) };
}

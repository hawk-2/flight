/**
 * The player's own round, played the better way: the same way in, the same corner, the same enemy, and everyone else
 * where they really were. Only the player's movement, crosshair and gun are made up, and how the enemy answers.
 */
import { HEAD_ABOVE_EYE } from '@roost/match/duel';
import { sampleTrack, type Sample } from '@roost/match/track';
import { samplePlayer } from '@roost/match/tracks';
import type { Bystander, DuelClip, Overview, Shot, Track, Utility, Vec3, PeekDemo } from '@roost/match/types';

/** What the player should notice, from a moment on. */
export interface Beat { t_ms: number; text: string }
export interface Simulation { clip: DuelClip; beats: Beat[] }

const STEP_MS = 10;
/** How much of the real way in is walked again, in cm. */
const LEAD_CM = 1000;
/** No recorded way in this close to the corner: it starts behind it instead. */
const JOIN_CM = 250;
/** The knife is still out for a moment, so it's clear when it goes away. */
const DRAW_MS = 250;
/** Behind the corner, before anything happens. */
const READY_MS = 600;
/** Time to read what comes next before it happens. */
const READ_MS = 400;
/** With a rifle, in cm a second: running, and walking without a sound. */
const RUN = 540;
const WALK = 320;
/** How long it takes to get to full speed, and to stop. */
const SPEED_UP_MS = 250;
const STOP_MS = 120;
/** From standing still to the shot. */
const SHOOT_MS = 130;
/** The crosshair is on its place this long before the corner, after turning there for so long. */
const AIMED_MS = 400;
const TURN_MS = 1000;
/** How many steps to each side a turn on the way in is spread over. */
const STEADY = 20;
/** The shortest shoulder peek, and how long after its furthest point the enemy fires. */
const SHOULDER_MS = 500;
const FIRES_MS = 150;
/** The shoulder sticks out this far past the eye, and this far below it, in cm. */
const SHOULDER_OUT = 25;
const SHOULDER_DOWN = 25;
const DEG = 180 / Math.PI;

/** Null when the clip doesn't have both players at that moment, or there's no time to swing between two shots. */
export function peekDemo(clip: DuelClip, me: string, { from, to, seen_ms, gun, bait }: PeekDemo, overview: Overview | null = null): Simulation | null {
  const them = me === clip.subject_id ? clip.opponent_id : clip.subject_id;
  const [mine, theirs] = [me, them].map(id => clip.tracks[id]?.t_ms.length ? sampleTrack(clip.tracks[id], seen_ms) : null);
  if (!mine || !theirs) return null;

  const eye = { ...theirs.position, z: theirs.position.z + theirs.eyeHeight };
  const head: Vec3 = { ...eye, z: eye.z + HEAD_ABOVE_EYE };
  const aim = towards(to, head);
  // Set before the swing and kept: stepping out is what puts it on the head.
  const yaw = (Math.atan2(aim.y, aim.x) * DEG + 360) % 360;
  const pitch = Math.asin(aim.z) * DEG;

  // When everything happens.
  const lead = wayIn(clip.tracks[me], from, seen_ms);
  const start = lead ? lead[0].t_ms : seen_ms;
  const walked = lead?.at(-1)!.cm ?? 0;
  const corner = start + (walked / WALK) * 1000;
  // The enemy is only known to be there from when they were seen.
  const ready = Math.max(corner, seen_ms) + READY_MS;
  const out = bait ? distanceTo(from, bait.edge) : 0;
  const shoulder = bait ? Math.max(SHOULDER_MS, (1000 * Math.PI * out) / RUN) : 0;
  const fires = bait ? Math.round(ready + shoulder / 2 + FIRES_MS) : null;
  const swings = ready + shoulder;
  const way = distanceTo(from, to);
  const swing = SPEED_UP_MS / 2 + STOP_MS / 2 + (way / RUN) * 1000;
  const shot = Math.round(swings + swing + SHOOT_MS);
  if (bait && shot >= fires! + bait.again_ms) return null;

  const corners: Sample = { position: { ...from, z: from.z - mine.eyeHeight }, yaw, pitch, eyeHeight: mine.eyeHeight };
  const walk = lead ? steady(Array.from({ length: Math.ceil((corner - start) / STEP_MS) + 1 }, (_, i) => along(lead, ((i * STEP_MS) / 1000) * WALK))) : [];
  // Counted on from the way in, so the turn to it never changes its mind about which way round is shorter.
  const last = walk.at(-1)?.yaw ?? yaw;
  const goal = last + around(yaw - last + 180) - 180;
  const where = (t: number): Sample => {
    if (lead && t < corner) {
      const real = walk[Math.floor((t - start) / STEP_MS)];
      const turned = ease((t - (corner - AIMED_MS - TURN_MS)) / TURN_MS);
      return { ...real, yaw: around(real.yaw + (goal - real.yaw) * turned), pitch: real.pitch + (pitch - real.pitch) * turned };
    }
    const cm = t < swings ? out * Math.sin((Math.PI * Math.max(0, t - ready)) / Math.max(1, shoulder)) ** 2 : Math.min(way, distance(t - swings, swing));
    const share = way ? cm / way : 0;
    return { ...corners, position: mix(corners.position, { ...to, z: to.z - mine.eyeHeight }, share) };
  };
  const times: number[] = [];
  for (let t = start; t < shot; t += STEP_MS) times.push(t);
  times.push(shot);

  const shots: Shot[] = [{ t_ms: shot, player_id: me, eye: to, directions: [aim], weapon: gun, hit: true }];
  if (bait && fires !== null) {
    const past = mix(from, to, (out + SHOULDER_OUT) / Math.max(1, way));
    shots.unshift({ t_ms: fires, player_id: them, eye, directions: [towards(eye, { ...past, z: past.z - SHOULDER_DOWN })], weapon: bait.weapon, hit: false });
  }
  const before = clip.held?.[me]?.filter(h => h.t_ms <= start).at(-1)?.item;
  const beats: Beat[] = [
    ...(lead ? [{ t_ms: start, text: before === gun ? 'Same way in, same round' : 'Gun out before you get there' }] : []),
    { t_ms: lead ? Math.max(start + DRAW_MS, corner - AIMED_MS - TURN_MS) : start, text: 'Crosshair where their head will be' },
    ...(bait && fires !== null ? [
      { t_ms: ready - READ_MS, text: 'Show a shoulder to make them shoot' },
      { t_ms: fires, text: `They missed. Swing before the next shot, ${(bait.again_ms / 1000).toFixed(1)} s away` },
    ] : [{ t_ms: swings, text: 'Swing out' }]),
    { t_ms: Math.round(swings + swing - STOP_MS), text: 'Stop, then shoot' },
  ];

  return {
    beats,
    clip: {
      schema: clip.schema, version: clip.version, duel_id: `${clip.duel_id}-demo`, map: clip.map, round: clip.round, players: clip.players,
      start_ms: start, end_ms: shot, key_ms: shot, subject_id: me, opponent_id: them, first_sight_ms: null, approach_ms: { [me]: start },
      tracks: { [me]: trackOf(times, where), [them]: trackOf(times, t => sampleTrack(clip.tracks[them], Math.min(t, seen_ms))!) },
      held: {
        [me]: before && before !== gun ? [{ t_ms: start - 1000, item: before }, { t_ms: start + DRAW_MS, item: gun }] : [{ t_ms: start - 1000, item: gun }],
        ...(clip.held?.[them] && { [them]: clip.held[them].filter(h => h.t_ms <= seen_ms) }),
      },
      shots,
      hits: [{ t_ms: shot, attacker_id: me, victim_id: them, damage: 150, killed: true, bone: 'head', impact: head }],
      outcome: { winner_id: me, killed: true },
      ...(clip.others && { others: clip.others.map(other => carryOn(other, clip.end_ms, shot, overview)) }),
      ...(clip.other_shots && { other_shots: clip.other_shots.filter(s => s.t_ms >= start) }),
    },
  };
}

/** What abilities did, without anything the two of them did after the round went another way. */
export function utilityBefore(utility: Utility | null | undefined, ids: readonly string[], t: number): Utility | null {
  if (!utility) return null;
  const items = utility.items.filter(item => item.start_ms < t || !ids.includes(item.player_id));
  const kept = new Set(items.map(item => item.id));
  const known = <T extends { utility_id?: string | null }>(rows: T[]) => rows.filter(row => !row.utility_id || kept.has(row.utility_id));
  return { ...utility, items, blinds: known(utility.blinds), concusses: known(utility.concusses), damages: known(utility.damages) };
}

interface Step extends Sample { t_ms: number; /** Walked so far. */ cm: number }

/** The last stretch of the way the player really took, and from there straight to the corner. */
function wayIn(track: Track, from: Vec3, until: number): Step[] | null {
  const steps = track.t_ms.flatMap((t_ms, i) => (t_ms <= until ? [{ t_ms, ...sampleTrack(track, t_ms)!, off: Math.hypot(track.x[i] - from.x, track.y[i] - from.y) }] : []));
  if (!steps.length) return null;
  const join = steps.reduce((best, step, i) => (step.off <= steps[best].off ? i : best), 0);
  if (steps[join].off > JOIN_CM) return null;
  const last = steps[join];
  const route = [...steps.slice(0, join + 1), { ...last, position: { ...from, z: from.z - last.eyeHeight } }];
  let cm = 0;
  const back: Step[] = [];
  for (let i = route.length - 1; i >= 0 && cm <= LEAD_CM; i--) {
    if (i < route.length - 1) cm += distanceTo(route[i].position, route[i + 1].position);
    back.push({ ...route[i], cm });
  }
  return cm > 0 ? back.reverse().map(step => ({ ...step, cm: cm - step.cm })) : null;
}

/** The way in at `cm` from its start. */
function along(steps: readonly Step[], cm: number): Sample {
  const next = Math.max(1, steps.findIndex(step => step.cm >= cm));
  const [a, b] = [steps[next - 1], steps[next]];
  const share = b.cm > a.cm ? Math.min(1, (cm - a.cm) / (b.cm - a.cm)) : 1;
  const turn = ((b.yaw - a.yaw + 540) % 360) - 180;
  return { position: mix(a.position, b.position, share), yaw: (a.yaw + turn * share + 360) % 360, pitch: a.pitch + (b.pitch - a.pitch) * share, eyeHeight: a.eyeHeight + (b.eyeHeight - a.eyeHeight) * share };
}

/**
 * The same way in with a calm head. A turn made while standing still takes no distance, so at a constant pace it
 * would be a jump. Its yaw goes on past 360 and below 0.
 */
function steady(samples: readonly Sample[]): Sample[] {
  let yaw = samples[0].yaw;
  const yaws = samples.map(s => (yaw += around(s.yaw - yaw + 180) - 180));
  const smooth = (values: readonly number[]) => values.map((_, i) => {
    const near = values.slice(Math.max(0, i - STEADY), i + STEADY + 1);
    return near.reduce((sum, v) => sum + v, 0) / near.length;
  });
  const [turned, tilted] = [yaws, samples.map(s => s.pitch)].map(values => smooth(smooth(values)));
  return samples.map((s, i) => ({ ...s, yaw: turned[i], pitch: tilted[i] }));
}

/** Someone else, past the end of the clip: where the match has them, for as long as they really lived. */
function carryOn(other: Bystander, from: number, until: number, overview: Overview | null): Bystander {
  const id = other.player.player_id;
  const last = other.alive.at(-1);
  if (until <= from || !overview || !last || last[1] < from) return other;
  const died = overview.events.find(e => e.kind === 'kill' && e.victim_id === id && e.t_ms >= last[1])?.t_ms ?? Infinity;
  const end = sampleTrack(other.track, from)!;
  const added: { t: number; at: Sample }[] = [];
  for (let t = other.track.t_ms.at(-1)! + overview.sample_ms; t < until + overview.sample_ms; t += overview.sample_ms) {
    const at = samplePlayer(overview.tracks[id], overview, t);
    if (!at) break;
    added.push({ t, at: { ...end, position: { ...end.position, x: at.x, y: at.y }, yaw: at.yaw ?? end.yaw } });
  }
  const more = trackOf(added.map(a => a.t), t => added.find(a => a.t === t)!.at);
  const { track } = other;
  const joined = <T>(a: readonly T[], b: readonly T[]) => [...a, ...b];
  return {
    ...other,
    alive: [...other.alive.slice(0, -1), [last[0], Math.min(died, until + 1)]],
    track: {
      ...track, t_ms: joined(track.t_ms, more.t_ms), x: joined(track.x, more.x), y: joined(track.y, more.y), z: joined(track.z, more.z), yaw: joined(track.yaw, more.yaw), pitch: joined(track.pitch, more.pitch),
      ...(track.eye_height && { eye_height: joined(track.eye_height, more.eye_height!) }),
    },
  };
}

function trackOf(t_ms: number[], at: (t: number) => Sample): Track {
  const samples = t_ms.map(at);
  return {
    t_ms, x: samples.map(s => s.position.x), y: samples.map(s => s.position.y), z: samples.map(s => s.position.z),
    yaw: samples.map(s => s.yaw), pitch: samples.map(s => s.pitch), eye_height: samples.map(s => s.eyeHeight),
  };
}

const distanceTo = (a: Vec3, b: Vec3) => Math.hypot(b.x - a.x, b.y - a.y);
const mix = (a: Vec3, b: Vec3, share: number): Vec3 => ({ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, z: a.z + (b.z - a.z) * share });
const around = (yaw: number) => ((yaw % 360) + 360) % 360;
/** Slow at both ends. */
const ease = (share: number) => { const s = Math.min(1, Math.max(0, share)); return s * s * (3 - 2 * s); };

function towards(from: Vec3, to: Vec3): Vec3 {
  const [x, y, z] = [to.x - from.x, to.y - from.y, to.z - from.z];
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
}

/** How far a swing of `length` ms has got after `t`: speeding up, running, then stopping. */
function distance(t: number, length: number): number {
  if (t <= 0) return 0;
  const ran = Math.min(t, length);
  const up = Math.min(ran, SPEED_UP_MS);
  const down = Math.max(0, ran - (length - STOP_MS));
  return (RUN / 1000) * (up * up / (2 * SPEED_UP_MS) + (ran - up) - down * down / (2 * STOP_MS));
}

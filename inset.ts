/** The minimap over the 3D view: the whole map with everyone who is alive, the dead, smokes and walls, and the spike. */
import { teamColor } from '@roost/match/players';
import { fitView, worldToScreen, yawToScreenDir } from '@roost/match/tracks';
import { sampleTrack, type Sample } from '@roost/match/track';
import type { DuelClip, InsightKill, Player, SpikeRow, Utility } from '@roost/match/types';
import { isThere } from './body';
import { drawGround } from './map/draw-utility';
import { drawMarker, drawMinimap, fitMap, INK, TEXT, type MapLayer } from './map/minimap';
import { drawCross, drawSpike } from './map/position-map';
import { headingOnMinimap, minimapPoint } from './map/projection';

export interface InsetArt {
  map?: MapLayer | null; icons?: ReadonlyMap<string, HTMLImageElement>;
  utility?: Utility | null; kills?: readonly InsightKill[]; spikes?: readonly SpikeRow[];
  /** Everyone in the match, for the colours of those who died before the clip. */
  players?: readonly Player[];
}

/** Used when the team isn't known, or both players are on the same one. */
const NO_TEAM = ['#edf1f3', '#9aa8b2'];

export function playerColor(team: string | null | undefined): string {
  return teamColor(team) ?? NO_TEAM[1];
}

export function duelColors(clip: DuelClip): [subject: string, opponent: string] {
  const [a, b] = [clip.subject_id, clip.opponent_id].map(id => teamColor(clip.players.find(p => p.player_id === id)?.team));
  return a && b && a !== b ? [a, b] : [NO_TEAM[0], NO_TEAM[1]];
}

/** The insights put a kill a tick or so away from the clip. */
const SAME_KILL_MS = 50;
const SIGHT_PX = 34;

export interface InsetPlayer { id: string; color: string; at: Sample; role: 'viewer' | 'opponent' | 'other' }
export interface InsetDeath { color: string; x: number; y: number }

/** Who is on the minimap at a time, the viewer last so they're drawn on top, and where people have died this round. */
export function insetPeople(clip: DuelClip, time: number, kills: readonly InsightKill[] = [], players: readonly Player[] = clip.players): { alive: InsetPlayer[]; dead: InsetDeath[] } {
  const [mine, theirs] = duelColors(clip);
  const fallen = kills.filter(kill => kill.round !== null && kill.round === clip.round && kill.t_ms <= time + SAME_KILL_MS);
  // Both were alive when the clip began, so only a death since then counts for them.
  const died = (id: string) => fallen.some(kill => kill.victim_id === id && kill.t_ms >= clip.start_ms) || clip.hits.some(hit => hit.killed && hit.victim_id === id && hit.t_ms <= time);
  const alive: InsetPlayer[] = [];
  for (const { player, track, alive: spans } of clip.others ?? []) {
    const at = isThere(spans, time) ? sampleTrack(track, time) : null;
    if (at) alive.push({ id: player.player_id, color: playerColor(player.team), at, role: 'other' });
  }
  for (const [id, color, role] of [[clip.opponent_id, theirs, 'opponent'], [clip.subject_id, mine, 'viewer']] as const) {
    const at = died(id) ? null : sampleTrack(clip.tracks[id], time);
    if (at) alive.push({ id, color, at, role });
  }
  const teams = new Map(players.map(p => [p.player_id, p.team]));
  const here = new Set(alive.map(p => p.id));
  const latest = new Map(fallen.map(kill => [kill.victim_id, kill]));
  const dead = [...latest.values()].flatMap(({ victim_id, victim_at }) =>
    (victim_id && victim_at && !here.has(victim_id) ? [{ color: playerColor(teams.get(victim_id)), ...victim_at }] : []));
  return { alive, dead };
}

/** `size` is the canvas's side in CSS px. */
export function drawInset(canvas: HTMLCanvasElement, size: number, clip: DuelClip, time: number, art: InsetArt = {}): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || !size) return;
  const { alive, dead } = insetPeople(clip, time, art.kills, art.players);
  ctx.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, size, size);

  const map = art.map;
  const square = map ? fitMap(map, size, size, 8) : null;
  const everywhere = [...alive.map(p => p.at.position), ...dead];
  const view = fitView({
    min_x: Math.min(...everywhere.map(p => p.x)) - 300, max_x: Math.max(...everywhere.map(p => p.x)) + 300,
    min_y: Math.min(...everywhere.map(p => p.y)) - 300, max_y: Math.max(...everywhere.map(p => p.y)) + 300,
  }, size, size, 12);
  const project = (at: { x: number; y: number }) => (map && square ? minimapPoint(map.asset, square, at.x, at.y) : worldToScreen(view, at.x, at.y));
  const heading = (yaw: number) => (map ? headingOnMinimap(map.asset, yaw) : yawToScreenDir(yaw));
  if (map && square) drawMinimap(ctx, map, square, 0.75);

  const [origin, away] = [project({ x: 0, y: 0 }), project({ x: 1000, y: 0 })];
  if (art.utility) drawGround(ctx, art.utility.items, time, {
    project, heading, scale: Math.hypot(away.x - origin.x, away.y - origin.y) / 1000, team: () => TEXT, icon: () => undefined, emphasis: () => 1,
  });
  const spike = art.spikes?.find(row => row.round === clip.round && row.planted_ms <= time && !(row.defused_ms !== null && row.defused_ms <= time));
  if (spike?.at) {
    const at = project(spike.at);
    drawSpike(ctx, at.x, at.y, 7);
  }
  // Small maps have no room for faces, apart from the two in the duel.
  const small = size < 170;
  for (const death of dead) {
    const at = project(death);
    drawCross(ctx, at.x, at.y, death.color, small ? 3.5 : 5);
  }
  for (const { id, color, at, role } of alive) {
    const { x, y } = project(at.position);
    const dir = heading(at.yaw);
    const facing = Math.atan2(dir.y, dir.x);
    const icon = role === 'other' && small ? undefined : art.icons?.get(id);
    const radius = (role === 'other' ? 7 : 9) * (small ? 0.8 : 1);
    if (role !== 'other') {
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, SIGHT_PX, facing - Math.PI / 6, facing + Math.PI / 6);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else drawNose(ctx, x, y, facing, icon ? radius : radius / 2, color);
    drawMarker(ctx, x, y, color, icon, radius);
    if (role !== 'viewer') continue;
    ctx.beginPath();
    ctx.arc(x, y, radius + 2, 0, Math.PI * 2);
    ctx.strokeStyle = TEXT;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

/** Which way someone looks: a tip on the rim of their marker. */
function drawNose(ctx: CanvasRenderingContext2D, x: number, y: number, facing: number, radius: number, color: string): void {
  const reach = radius + 5;
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(facing) * reach, y + Math.sin(facing) * reach);
  for (const side of [0.7, -0.7]) ctx.lineTo(x + Math.cos(facing + side) * radius, y + Math.sin(facing + side) * radius);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.75;
  ctx.stroke();
}

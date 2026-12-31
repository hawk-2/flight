import { describe, expect, it } from 'vitest';
import type { Bystander, DuelClip, InsightKill, Player, Track } from '@roost/match/types';
import { insetPeople } from './inset';

const player = (player_id: string, team: string): Player => ({ player_id, team, agent: null, character_guids: [] });
const still = (x: number): Track => ({ t_ms: [1000, 5000], x: [x, x], y: [0, 0], z: [0, 0], yaw: [0, 0], pitch: [0, 0] });
const other = (id: string, team: string, alive: [number, number][]): Bystander => ({ player: player(id, team), track: still(300), held: [], alive });
const clip: DuelClip = {
  schema: 'vra.duel-clip', version: 1, duel_id: 'd1', map: { id: 'm', geometry: null }, round: 2,
  start_ms: 1000, end_ms: 5000, key_ms: 3000, subject_id: 'me', opponent_id: 'foe',
  players: [player('me', 'Red'), player('foe', 'Blue')], tracks: { me: still(0), foe: still(1000) }, shots: [], hits: [],
  outcome: { winner_id: null, killed: false },
  others: [other('mate', 'Red', [[1000, 5000]]), other('shot', 'Blue', [[1000, 2000]]), other('back', 'Blue', [[3000, 5000]])],
};
const kill = (victim_id: string, t_ms: number, round = 2): InsightKill =>
  ({ t_ms, round, attacker_id: 'x', victim_id, weapon: null, headshot: null, distance_m: null, attacker_at: null, victim_at: { x: t_ms, y: 0 } });
const everyone = [...clip.players, player('mate', 'Red'), player('shot', 'Blue'), player('back', 'Blue'), player('early', 'Red')];
const at = (time: number, kills: InsightKill[] = []) => {
  const { alive, dead } = insetPeople(clip, time, kills, everyone);
  return { alive: alive.map(p => p.id), dead: dead.map(d => d.x) };
};

describe('minimap', () => {
  const kills = [kill('early', 500), kill('shot', 2000), kill('back', 900), kill('mate', 100, 1), kill('me', 4500)];

  it('shows everyone alive with the viewer on top', () => {
    expect(at(1500).alive).toEqual(['mate', 'shot', 'foe', 'me']);
  });

  it('marks this round’s dead where they fell, until they are revived', () => {
    expect(at(1500, kills).dead).toEqual([500, 900]);
    expect(at(2500, kills)).toEqual({ alive: ['mate', 'foe', 'me'], dead: [500, 2000, 900] });
    expect(at(3500, kills)).toEqual({ alive: ['mate', 'back', 'foe', 'me'], dead: [500, 2000] });
  });

  it('turns the viewer into a cross at their own death', () => {
    const end = at(4500, kills);
    expect(end.alive).not.toContain('me');
    expect(end.dead).toContain(4500);
  });

  it('still works for a clip without the others', () => {
    const { alive } = insetPeople({ ...clip, others: undefined }, 1500);
    expect(alive.map(p => p.id)).toEqual(['foe', 'me']);
  });

  it('keeps the colours of the dead', () => {
    const { dead } = insetPeople(clip, 1500, kills, everyone);
    expect(dead.map(d => d.color)).toEqual(['#f0595c', '#4aa3f0']);
  });
});

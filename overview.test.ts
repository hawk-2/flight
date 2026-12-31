import { describe, expect, it } from 'vitest';
import example from './test-data/overview.json';
import type { Overview, OverviewEvent, OverviewTrack } from '@roost/match/types';
import {
  PALETTE, eventAge, eventPosition, fitView, formatClock, gridStep, hitTest, lerpYaw, paletteIndex, playerColor,
  resolvePlayers, sampleTrail, samplePlayer, screenToWorld, summaryLabel, visibleMarkers, worldBounds,
  worldToScreen, yawToScreenDir,
} from '@roost/match/tracks';

const timing = { start_ms: 1000, sample_ms: 100 };
const track: OverviewTrack = {
  x: [0, 10, null, 30, 40],
  y: [0, 20, null, 60, 80],
  yaw: [350, 10, null, 90, null],
};

describe('coordinates', () => {
  const view = fitView({ min_x: 0, max_x: 100, min_y: 0, max_y: 100 }, 300, 200, 0);

  it('draws +X to the right and +Y downward, matching the first-person handedness', () => {
    const origin = worldToScreen(view, 50, 50);
    const east = worldToScreen(view, 60, 50);
    const south = worldToScreen(view, 50, 60);
    expect(east.x).toBeGreaterThan(origin.x);
    expect(east.y).toBeCloseTo(origin.y);
    expect(south.y).toBeGreaterThan(origin.y);
    expect(south.x).toBeCloseTo(origin.x);
  });

  it('puts +Y clockwise of +X on screen', () => {
    const origin = worldToScreen(view, 0, 0);
    const px = worldToScreen(view, 10, 0);
    const py = worldToScreen(view, 0, 10);
    const ax = { x: px.x - origin.x, y: px.y - origin.y };
    const ay = { x: py.x - origin.x, y: py.y - origin.y };
    // With canvas y pointing down, a positive cross product is a clockwise turn as the eye sees it.
    expect(ax.x * ay.y - ax.y * ay.x).toBeGreaterThan(0);
    // Same thing as angles: atan2 grows clockwise on a y-down screen.
    expect(Math.atan2(ay.y, ay.x)).toBeGreaterThan(Math.atan2(ax.y, ax.x));
  });

  it('points yaw 0 along +X and yaw 90 screen-down', () => {
    const zero = yawToScreenDir(0);
    expect(zero.x).toBeCloseTo(1);
    expect(zero.y).toBeCloseTo(0);
    const ninety = yawToScreenDir(90);
    expect(ninety.x).toBeCloseTo(0);
    expect(ninety.y).toBeCloseTo(1);
    expect(yawToScreenDir(180).x).toBeCloseTo(-1);
    expect(yawToScreenDir(270).y).toBeCloseTo(-1);
  });

  it('keeps the aspect ratio, centers, and honors padding', () => {
    const wide = fitView({ min_x: 0, max_x: 200, min_y: 0, max_y: 100 }, 440, 400, 20);
    expect(wide.scale).toBeCloseTo(2); // (440 - 40) / 200, not height-limited
    const tl = worldToScreen(wide, 0, 0);
    const br = worldToScreen(wide, 200, 100);
    expect(tl.x).toBeCloseTo(20);
    expect(br.x).toBeCloseTo(420);
    expect((tl.y + br.y) / 2).toBeCloseTo(200); // vertically centered
    expect((br.x - tl.x) / (br.y - tl.y)).toBeCloseTo(2);

    const tall = fitView({ min_x: 0, max_x: 100, min_y: 0, max_y: 400 }, 500, 300, 10);
    expect(tall.scale).toBeCloseTo(0.7); // (300 - 20) / 400
  });

  it('round-trips world and screen', () => {
    const v = fitView({ min_x: -500, max_x: 2500, min_y: -9000, max_y: -3000 }, 800, 600, 32);
    const s = worldToScreen(v, 1234, -5678);
    const w = screenToWorld(v, s.x, s.y);
    expect(w.x).toBeCloseTo(1234);
    expect(w.y).toBeCloseTo(-5678);
  });

  it('survives zero-size bounds and tiny canvases', () => {
    const b = worldBounds({ bounds: { min_x: 5, max_x: 5, min_y: 9, max_y: 9 }, events: [] });
    expect(b.max_x - b.min_x).toBeGreaterThanOrEqual(1000);
    const v = fitView(b, 10, 10, 32);
    expect(v.scale).toBeGreaterThan(0);
    expect(Number.isFinite(worldToScreen(v, 5, 9).x)).toBe(true);
  });

  it('grows the fitted box to include event positions outside overview.bounds', () => {
    const b = worldBounds({
      bounds: { min_x: 0, max_x: 2000, min_y: 0, max_y: 2000 },
      events: [{ t_ms: 0, kind: 'hit', attacker_id: 'a', victim_id: 'b', duel_id: null, at: { x: 3000, y: -500, z: 0 } }],
    });
    expect(b).toEqual({ min_x: 0, max_x: 3000, min_y: -500, max_y: 2000 });
  });

  it('picks round grid steps', () => {
    expect(gridStep(0.08, 80)).toBe(1000);
    expect(gridStep(0.5, 80)).toBe(200);
    expect(gridStep(0.2, 80)).toBe(500);
    expect(gridStep(0, 80)).toBe(1000);
  });
});

describe('sampling', () => {
  it('interpolates x and y linearly between samples', () => {
    expect(samplePlayer(track, timing, 1050)).toMatchObject({ x: 5, y: 10 });
    expect(samplePlayer(track, timing, 1000)).toMatchObject({ x: 0, y: 0 });
  });

  it('takes the shortest arc for yaw', () => {
    expect(samplePlayer(track, timing, 1050)?.yaw).toBeCloseTo(0);
    expect(lerpYaw(350, 10, 0.25)).toBeCloseTo(355);
    expect(lerpYaw(10, 350, 0.5)).toBeCloseTo(0);
    expect(lerpYaw(0, 180, 0.5)).toBeGreaterThanOrEqual(0);
  });

  it('never interpolates across a null', () => {
    // Between sample 1 (valid) and sample 2 (null): holds sample 1, does not slide toward anything.
    expect(samplePlayer(track, timing, 1150)).toMatchObject({ x: 10, y: 20 });
    // At and after the null sample until the next valid one: not drawn.
    expect(samplePlayer(track, timing, 1200)).toBeNull();
    expect(samplePlayer(track, timing, 1250)).toBeNull();
    // Valid again from sample 3.
    expect(samplePlayer(track, timing, 1300)).toMatchObject({ x: 30, y: 60 });
  });

  it('keeps the known yaw when the neighbor has none', () => {
    expect(samplePlayer(track, timing, 1350)?.yaw).toBe(90);
    expect(samplePlayer(track, timing, 1350)).toMatchObject({ x: 35, y: 70 });
  });

  it('returns null before the start, after the data, and for missing tracks', () => {
    expect(samplePlayer(track, timing, 999)).toBeNull();
    expect(samplePlayer(track, timing, 1000 + 5 * 100)).toBeNull();
    expect(samplePlayer(undefined, timing, 1000)).toBeNull();
    expect(samplePlayer({ x: [], y: [], yaw: [] }, timing, 1000)).toBeNull();
  });

  it('holds the last sample until the next grid time', () => {
    expect(samplePlayer(track, timing, 1450)).toMatchObject({ x: 40, y: 80 });
  });
});

describe('trail', () => {
  const straight: OverviewTrack = {
    x: [0, 100, 200, 300, 400, 500],
    y: [0, 0, 0, 0, 0, 0],
    yaw: [0, 0, 0, 0, 0, 0],
  };
  const t = { start_ms: 0, sample_ms: 100 };

  it('runs oldest to newest and covers the window', () => {
    const trail = sampleTrail(straight, t, 500, 300);
    expect(trail.map(p => p.x)).toEqual([200, 300, 400, 500]);
    expect(trail[trail.length - 1].age).toBe(0);
    expect(trail[0].age).toBeCloseTo(1);
  });

  it('includes the interpolated current position between samples', () => {
    const trail = sampleTrail(straight, t, 250, 2000);
    expect(trail.map(p => p.x)).toEqual([0, 100, 200, 250]);
  });

  it('stops at a gap instead of connecting across it', () => {
    const gappy: OverviewTrack = { x: [0, 100, null, 300, 400], y: [0, 0, null, 0, 0], yaw: [0, 0, null, 0, 0] };
    const trail = sampleTrail(gappy, t, 400, 2000);
    expect(trail.map(p => p.x)).toEqual([300, 400]);
  });

  it('is empty when the player is not drawn', () => {
    expect(sampleTrail(undefined, t, 100)).toEqual([]);
    expect(sampleTrail({ x: [null], y: [null], yaw: [null] }, t, 0)).toEqual([]);
  });
});

describe('event windows', () => {
  it('shows an event from its time until the window closes', () => {
    expect(eventAge(1000, 999)).toBeNull();
    expect(eventAge(1000, 1000)).toBe(0);
    expect(eventAge(1000, 1750)).toBeCloseTo(0.5);
    expect(eventAge(1000, 2500)).toBe(1);
    expect(eventAge(1000, 2501)).toBeNull();
  });

  const ov: Pick<Overview, 'events' | 'tracks' | 'start_ms' | 'sample_ms'> = {
    start_ms: 0,
    sample_ms: 100,
    tracks: { v: { x: [10, 20, 30], y: [1, 2, 3], yaw: [0, 0, 0] } },
    events: [
      { t_ms: 100, kind: 'hit', attacker_id: 'a', victim_id: 'v', duel_id: 'd001', at: { x: 5, y: 6, z: 0 } },
      { t_ms: 100, kind: 'hit', attacker_id: 'a', victim_id: 'v', duel_id: 'd001', at: { x: 5, y: 6, z: 0 } },
      { t_ms: 150, kind: 'kill', attacker_id: 'a', victim_id: 'v', duel_id: 'd001', at: null },
      { t_ms: 5000, kind: 'hit', attacker_id: 'a', victim_id: 'v', duel_id: null, at: { x: 1, y: 1, z: 0 } },
    ],
  };

  it('collapses duplicate events, falls back to the victim track, and puts kills on top', () => {
    const markers = visibleMarkers(ov, 200);
    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({ kind: 'hit', x: 5, y: 6 });
    expect(markers[1]).toMatchObject({ kind: 'kill', x: 25, y: 2.5 }); // t=150 is halfway between the victim's samples
    expect(markers[1].age).toBeCloseTo(50 / 1500);
  });

  it('drops events that are not in the window yet or already over', () => {
    expect(visibleMarkers(ov, 50)).toEqual([]);
    expect(visibleMarkers(ov, 4000)).toEqual([]);
    expect(visibleMarkers(ov, 5000)).toHaveLength(1);
  });

  it('has no position when there is neither `at` nor a victim sample', () => {
    const e: OverviewEvent = { t_ms: 0, kind: 'hit', attacker_id: 'a', victim_id: 'ghost', duel_id: 'd1', at: null };
    expect(eventPosition(e, ov)).toBeNull();
  });
});

describe('hit testing', () => {
  const markers = [
    { x: 100, y: 100, duelId: 'd001', kind: 'hit' as const },
    { x: 104, y: 100, duelId: 'd002', kind: 'kill' as const },
    { x: 200, y: 200, duelId: null, kind: 'hit' as const },
  ];

  it('picks the nearest marker with a duel inside the radius', () => {
    expect(hitTest(markers, 101, 100)?.duelId).toBe('d001');
    expect(hitTest(markers, 103, 100)?.duelId).toBe('d002');
  });

  it('ignores markers without a duel and anything beyond the radius', () => {
    expect(hitTest(markers, 200, 200)).toBeNull();
    expect(hitTest(markers, 100, 111)).toBeNull();
    expect(hitTest(markers, 100, 110)?.duelId).toBe('d001'); // exactly 10 px away counts
    expect(hitTest([], 0, 0)).toBeNull();
  });

  it('prefers the kill when two markers are equally close', () => {
    const tie = [
      { x: 100, y: 100, duelId: 'a', kind: 'hit' as const },
      { x: 100, y: 100, duelId: 'b', kind: 'kill' as const },
    ];
    expect(hitTest(tie, 100, 100)?.duelId).toBe('b');
  });
});

describe('formatting', () => {
  it('formats m:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(999)).toBe('0:00');
    expect(formatClock(5000)).toBe('0:05');
    expect(formatClock(84278)).toBe('1:24');
    expect(formatClock(600000)).toBe('10:00');
    expect(formatClock(-5)).toBe('0:00');
    expect(formatClock(NaN)).toBe('0:00');
  });

  it('writes the canvas summary with correct plurals', () => {
    expect(summaryLabel(1, 0, 2)).toBe('Top-down match overview: 1 player, 0 kills, 2 duels');
    expect(summaryLabel(10, 1, 1)).toBe('Top-down match overview: 10 players, 1 kill, 1 duel');
  });
});

describe('players', () => {
  it('colors by team, and by a stable palette color otherwise', () => {
    expect(playerColor({ player_id: 'x', team: 'attack' })).not.toBe(playerColor({ player_id: 'x', team: 'defense' }));
    const a = playerColor({ player_id: 'p-134', team: 'unknown' });
    expect(a).toBe(playerColor({ player_id: 'p-134', team: 'unknown' }));
    expect(PALETTE).toContain(a);
    expect(paletteIndex('p-134')).toBeGreaterThanOrEqual(0);
    expect(paletteIndex('p-134')).toBeLessThan(PALETTE.length);
  });

  it('lists players named only by a track', () => {
    const list = resolvePlayers({
      players: [{ player_id: 'p-1', character_guids: [1], team: 'attack', agent: 'Jett' }],
      tracks: { 'p-1': { x: [], y: [], yaw: [] }, 'p-2': { x: [], y: [], yaw: [] } },
    });
    expect(list.map(p => p.player_id)).toEqual(['p-1', 'p-2']);
    expect(list[0].label).toBe('p-1 · Jett · attackers');
    expect(list[1].label).toBe('p-2');
  });
});

describe('example overview', () => {
  const ov = example as unknown as Overview;

  it('fits the bounds and samples the moving player', () => {
    const view = fitView(worldBounds(ov), 800, 500, 32);
    expect(view.scale).toBeGreaterThan(0);
    const first = samplePlayer(ov.tracks['p-134'], ov, ov.start_ms);
    expect(first).not.toBeNull();
    const s = worldToScreen(view, first!.x, first!.y);
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.x).toBeLessThanOrEqual(800);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeLessThanOrEqual(500);
  });

  it('shows hits on the bot even though it has no track, and falls back when `at` is null', () => {
    expect(ov.tracks['p-464']).toBeUndefined();
    const shown = visibleMarkers(ov, 34600);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every(m => m.duelId === 'd001')).toBe(true);
    // The 35450 hits have no `at` and the victim has no track: no marker, no crash.
    expect(visibleMarkers(ov, 35500).filter(m => m.age < 0.1)).toEqual([]);
  });
});

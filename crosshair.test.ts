import { describe, expect, it } from 'vitest';
import { crosshairAt, crosshairStory, movesBetween, onBody } from './crosshair';
import { closeUp, reach, steps, whereText } from './crosshair-panel';
import type { DuelClip, Engagement, Track } from '@roost/match/types';

/** `me` stands still and looks along `yaw(t)`. `them` stands 10 m away, `side(t)` cm to the right. A sample every 8 ms for 2 s. */
function clip(yaw: (t: number) => number, side: (t: number) => number = () => 0, shots: { t: number; hit: boolean }[] = []): DuelClip {
  const t_ms = Array.from({ length: 251 }, (_, i) => i * 8);
  const track = (x: number, y: (t: number) => number, look: (t: number) => number): Track => ({
    t_ms, x: t_ms.map(() => x), y: t_ms.map(y), z: t_ms.map(() => 0), yaw: t_ms.map(look), eye_height: t_ms.map(() => 76),
    // Level with the head, 5 cm above the eyes.
    pitch: t_ms.map(() => Math.atan(5 / 1000) * 180 / Math.PI),
  });
  return {
    schema: 'vra.duel-clip', version: 1, duel_id: 'd001', map: { id: 'm', geometry: null }, round: 1, start_ms: 0, end_ms: 2000, key_ms: 1500,
    subject_id: 'me', opponent_id: 'them', players: [], hits: [], outcome: { winner_id: 'me', killed: true }, first_sight_ms: 930,
    tracks: { me: track(0, () => 0, yaw), them: track(1000, side, () => 180) },
    shots: shots.map(({ t, hit }) => ({ t_ms: t, player_id: 'me', eye: { x: 0, y: 0, z: 76 }, directions: [{ x: 1000, y: 0, z: 5 }], weapon: 'Vandal', hit })),
  };
}
const engagement = (first_shot_ms: number, first_sight_ms: number | null = 930) => ({ first_shot_ms, first_sight_ms }) as Engagement;
/** 20° to the right until 1200, onto them by 1300 but 3° past, back by 1440. */
const flick = (t: number) => (t < 1200 ? 20 : t < 1300 ? 20 - 0.23 * (t - 1200) : t < 1400 ? -3 : t < 1440 ? -3 + 0.075 * (t - 1400) : 0);

describe('crosshair', () => {
  it('measures right and up of the head in head widths', () => {
    const at = crosshairAt(clip(() => 2), 'me', 500, 0)!;
    expect(at.xDeg).toBeCloseTo(2);
    expect(at.x).toBeCloseTo(Math.tan(2 * Math.PI / 180) * 50, 1);
    expect(at.y).toBeCloseTo(0);
    expect(at.deg).toBeCloseTo(2);
    expect(onBody(at)).toBe(false);
    expect(onBody({ x: 1, y: -5 })).toBe(true);
  });

  it('puts a running opponent where the player saw them', () => {
    // 5 m/s to the right: 35 cm in 70 ms.
    const running = clip(() => 0, t => t / 2 - 500);
    expect(crosshairAt(running, 'me', 1000, 0)!.x).toBeCloseTo(0);
    expect(crosshairAt(running, 'me', 1000, 70)!.x).toBeCloseTo(1.75, 1);
  });

  it('counts a turn and the correction after it', () => {
    const moves = movesBetween(clip(flick), 'me', 1000, 1600);
    expect(moves).toHaveLength(2);
    expect(moves[0].deg).toBeCloseTo(23, 0);
    expect(moves[1].deg).toBeCloseTo(3, 0);
    expect(movesBetween(clip(() => 5), 'me', 0, 2000)).toEqual([]);
  });

  it('counts a turn across north once', () => {
    const moves = movesBetween(clip(t => (355 + Math.max(0, Math.min(100, t - 1000)) / 10) % 360), 'me', 900, 1300);
    expect(moves).toHaveLength(1);
    expect(moves[0].deg).toBeCloseTo(10, 0);
  });

  it('tells a duel from first sight to the last shot', () => {
    const story = crosshairStory(clip(flick, undefined, [{ t: 1500, hit: false }, { t: 1600, hit: true }]), 'me', engagement(1500), 70)!;
    expect(story.sight).toMatchObject({ t_ms: 1000, placed: 'wide', own: true });
    expect(story.adjust).toMatchObject({ from: 1000, to: 1500 });
    expect(story.held).toBe(1);
    expect(steps(story, 2000).map(step => [step.t_ms, step.title, step.detail])).toEqual([
      [1000, 'Bad placement', '20° right, head height'],
      [story.adjust!.moves[0].to, 'Turned 26°', '1 turn, 1 micro-adjustment, 0.50 s'],
      [1500, 'On the head', 'Missed'],
      [1500, 'Stopped to shoot', '0.0 m/s'],
      [1600, '100% on the body', 'From first shot to last'],
    ]);
  });

  it('measures the crosshair before first sight against where they appeared', () => {
    // They run in from 5 m to the right and are at 0 as they come into view at 930.
    const story = crosshairStory(clip(() => 0, t => Math.max(0, 930 - t)), 'me', engagement(1500), 70)!;
    expect(Math.abs(story.at(600).x)).toBeLessThan(0.1);
    expect(story.sight!.placed).toBe('on');
  });

  it('says so when a player never fired, and leaves first sight out when only shots give it away', () => {
    const quiet = crosshairStory(clip(() => 90), 'me', null, 70)!;
    expect(quiet.sight).toMatchObject({ placed: 'off_screen', own: false });
    expect(steps(quiet, 2000).at(-1)).toMatchObject({ title: 'No shot', t_ms: 2000 });
    const unseen = crosshairStory(clip(() => 0, undefined, [{ t: 1500, hit: true }]), 'me', engagement(1500, null), 70)!;
    expect(unseen.sight).toBeNull();
    expect(steps(unseen, 2000).map(step => step.id)).toEqual(['shot', 'move']);
  });

  it('leaves out shots at someone else', () => {
    expect(crosshairStory(clip(() => 40, undefined, [{ t: 1500, hit: true }]), 'me', engagement(1500), 70)!.shots).toEqual([]);
  });

  it('zooms in as the crosshair gets closer, and never past the head', () => {
    expect(closeUp(0, 500, 3000)).toBe(6);
    expect(closeUp(75, 500, 3000)).toBe(2);
    expect(closeUp(900, 500, 3000)).toBe(1);
    // An enemy up close already fills the view.
    expect(closeUp(0, 500, 370)).toBe(2);
    expect(closeUp(0, 500, 100)).toBe(1);
    const at = (x: number) => ({ shots: [], at: () => ({ x, y: 0, xDeg: 0, yDeg: 0, deg: 0 }) });
    expect(reach(at(0), 500, 0, 1000)).toBe(3);
    expect(reach(at(10), 500, 0, 1000)).toBeCloseTo(13.5);
    expect(reach(at(500), 500, 0, 1000)).toBe(40);
  });

  it('writes a placement out', () => {
    expect(whereText({ x: 0, y: -2.04, xDeg: -4.2, yDeg: 0, deg: 0 }, 'on')).toBe('4.2° left, 2.0 heads low');
    expect(whereText({ x: 0, y: 0.5, xDeg: 0.2, yDeg: 0, deg: 0 }, 'on')).toBe('head height');
  });
});

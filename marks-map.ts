/** What a stop points at, on a small map of its own, for while the duel covers the big one. */
import './marks-map.css';
import { frameOn, throughCamera, zoomSquare } from './map/camera';
import { drawBetterSpots, drawMarks, drawSeen, markPlaces } from './map/marks';
import { autoSizeCanvas, drawMarker, drawMinimap, fitMap, MUTED, type MapLayer } from './map/minimap';
import { minimapPoint } from './map/projection';
import { teamColor } from '@roost/match/players';
import type { FindingMark, Overview, Player } from '@roost/match/types';
import { h } from '@roost/ui/dom';
import { samplePlayer } from '@roost/match/tracks';

export interface MarksMapOptions {
  map: MapLayer; overview: Overview; icons: Map<string, HTMLImageElement>; players: readonly Player[];
  marks: readonly FindingMark[]; t_ms: number;
  /** Who to draw where they stood. */
  ids: readonly string[];
}

/** Whether the marks say more than where the two players stood. */
export const worthDrawing = (marks: readonly FindingMark[]) => marks.some(mark => mark.type !== 'aim' && !(mark.type === 'spot' && (mark.state === 'stood' || mark.state === 'enemy')));

export function mountMarksMap(slot: HTMLElement, { map, overview, icons, players, marks, t_ms, ids }: MarksMapOptions): () => void {
  const team = (id: string) => teamColor(players.find(p => p.player_id === id)?.team) ?? MUTED;
  const spots = ids.flatMap(id => {
    const spot = samplePlayer(overview.tracks[id], overview, t_ms);
    return spot ? [{ id, ...spot }] : [];
  });
  const canvas = h('canvas', { role: 'img', 'aria-label': 'This moment on the map' });
  slot.replaceChildren(h('div', { class: 'mm-map' }, canvas, legend(marks)));
  const { stop } = autoSizeCanvas(canvas, (ctx, width, height) => {
    const flat = fitMap(map, width, height);
    const camera = frameOn([...spots, ...markPlaces(marks)].map(p => minimapPoint(map.asset, flat, p.x, p.y)), width, height);
    const project = (p: { x: number; y: number }) => throughCamera(camera, minimapPoint(map.asset, flat, p.x, p.y), width, height);
    ctx.clearRect(0, 0, width, height);
    drawMinimap(ctx, map, zoomSquare(camera, flat, width, height));
    drawMarks(ctx, marks, project);
    drawSeen(ctx, marks, project, icons, team);
    for (const spot of spots) {
      const { x, y } = project(spot);
      drawMarker(ctx, x, y, team(spot.id), icons.get(spot.id), 11);
    }
    drawBetterSpots(ctx, marks, project);
  });
  return () => { stop(); slot.replaceChildren(); };
}

/** What the lines and signs on the map stand for, only those it shows. */
function legend(marks: readonly FindingMark[]): HTMLElement {
  const has = (state: string) => marks.some(mark => (mark.type === 'line' || mark.type === 'spot') && mark.state === state);
  const paths = marks.filter(mark => mark.type === 'path');
  const walked = (state: string) => paths.some(path => path.state === state);
  return h('div', { class: 'mm-legend' },
    has('unchecked') ? h('span', { class: 'mm-unchecked' }, 'Unchecked') : null,
    has('checked') ? h('span', { class: 'mm-checked' }, 'You cleared') : null,
    has('teammate') ? h('span', { class: 'mm-teammate' }, 'Teammate cleared') : null,
    walked('quiet') ? h('span', { class: 'mm-checked' }, 'You, quiet') : null,
    walked('loud') ? h('span', { class: 'mm-loud' }, 'You, loud') : null,
    marks.some(mark => mark.type === 'sound') ? h('span', { class: 'mm-heard' }, 'About how far it carried') : null,
    walked('enemy') ? h('span', { class: 'mm-route' }, 'Their route') : null,
    paths.some(path => !path.state || path.state === 'teammate') ? h('span', { class: 'mm-checked' }, 'Teammate’s route to you') : null,
    has('trap') ? h('span', { class: 'mm-trap' }, 'Trap') : null,
    has('seen') ? h('span', { class: 'mm-seen' }, 'Last seen') : null,
    ...marks.flatMap(mark => (mark.type === 'step' ? [h('span', {}, h('b', { class: 'mm-order num' }, String(mark.order)), mark.name)] : [])),
    has('better') ? h('span', {}, '★ Better spot') : null);
}

/** The dive from a player's marker on the map into the duel through their eyes, and back. */
import './dive.css';
import type { DuelClip } from '@roost/match/types';
import { h } from '@roost/ui/dom';
import { mountDuelView, type DuelArt, type DuelView } from './duel-view';
import type { Point } from './map/camera';

export interface DiveOptions {
  /** Whose marker it opens from. */
  playerId: string;
  /** Where that marker is, in px from the top left of the window: a map stage's own. */
  whereIs(playerId: string): Point;
  /** Only the 3D view. True when left out. */
  bare?: boolean;
}

export interface Dive {
  /** The duel that is open, opening or closing. */
  readonly view: DuelView | null;
  /**
   * Shows a duel, growing out of the marker over `ms`. With 0 it cuts. The duel is there straight away and paused,
   * and the promise resolves once it fills the stage. When something else took over in the meantime it resolves
   * too: then `view` is no longer the same one. Rejects when the duel can't be shown, and leaves nothing behind.
   */
  open(clip: DuelClip, art: DuelArt, ms: number): Promise<DuelView>;
  /** Shrinks back into the marker from however far it had opened, then clears. */
  close(ms: number): Promise<void>;
  /** Gone at once. */
  clear(): void;
}

const OPENING = 'cubic-bezier(.5, 0, .3, 1)';
const CLOSING = 'cubic-bezier(.6, 0, .6, 1)';

/** `stage` is what the duel covers. It needs a position, such as relative. */
export function mountDive(stage: HTMLElement, { playerId, whereIs, bare = true }: DiveOptions): Dive {
  let open: { layer: HTMLElement; view: DuelView; animation: Animation | null; closing: Promise<void> | null } | null = null;

  /** The circle around the marker, closed and just covering the whole layer. */
  const circles = (layer: HTMLElement): [string, string] => {
    const box = layer.getBoundingClientRect();
    const at = whereIs(playerId);
    const [x, y] = [at.x - box.left, at.y - box.top];
    const reach = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
    return [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`];
  };

  const clear = () => {
    const gone = open;
    open = null;
    gone?.animation?.cancel();
    gone?.view.destroy();
    gone?.layer.remove();
  };

  return {
    get view() { return open?.view ?? null; },
    clear,

    async open(clip, art, ms) {
      clear();
      const area = h('div', { class: 'dive-view' });
      const layer = h('div', { class: 'dive' }, area);
      if (ms > 0) layer.style.clipPath = 'circle(0)';
      stage.append(layer);
      let view: DuelView;
      try {
        view = mountDuelView(area, clip, { viewer: playerId, ...art, bare });
      } catch (error) {
        layer.remove();
        throw error;
      }
      const mine = open = { layer, view, animation: null, closing: null } as NonNullable<typeof open>;
      if (ms <= 0) return view;
      // The first frame of a duel takes long to draw. It would swallow the start of the movement.
      await twoFrames();
      if (open !== mine || mine.closing) return view;
      const [small, large] = circles(layer);
      mine.animation = layer.animate([{ clipPath: small }, { clipPath: large }], { duration: ms, easing: OPENING, fill: 'both' });
      await mine.animation.finished.catch(() => {});
      if (open !== mine || mine.closing) return view;
      layer.style.clipPath = '';
      mine.animation.cancel();
      mine.animation = null;
      return view;
    },

    close(ms) {
      const mine = open;
      if (!mine) return Promise.resolve();
      if (mine.closing && ms > 0) return mine.closing;
      if (ms <= 0) { clear(); return Promise.resolve(); }
      const { layer, view } = mine;
      view.playback.set({ playing: false });
      const [small, large] = circles(layer);
      const now = getComputedStyle(layer).clipPath;
      const before = mine.animation;
      mine.animation = layer.animate([{ clipPath: now === 'none' ? large : now }, { clipPath: small }], { duration: ms, easing: CLOSING, fill: 'both' });
      before?.cancel();
      mine.closing = mine.animation.finished.then(() => {}, () => {}).then(() => { if (open === mine) clear(); });
      return mine.closing;
    },
  };
}

const twoFrames = () => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});

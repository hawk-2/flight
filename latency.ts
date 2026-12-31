import type { Playback } from './state';
import { h } from '@roost/ui/dom';
import { glyph } from '@roost/ui/glyphs';
import './latency.css';

export const DELAY_MIN_MS = 0;
export const DELAY_MAX_MS = 200;
export const DELAY_STEP_MS = 10;
/** What a replay opens with. In the full match, hits line up best with where the enemy was about this long before (docs/aim-errors.md). */
export const DELAY_DEFAULT_MS = 70;
export const DELAY_PARAM = 'delay';
export const DELAY_HELP =
  'Draws the enemy where they were this long ago, the way they appeared on your screen. Typical values are 40 to 120 ms.';

/** Clamp to 0..200 and round to the nearest step. Non-finite input becomes 0. */
export function snapDelay(ms: number): number {
  if (!Number.isFinite(ms)) return DELAY_MIN_MS;
  const clamped = Math.max(DELAY_MIN_MS, Math.min(DELAY_MAX_MS, ms));
  return Math.round(clamped / DELAY_STEP_MS) * DELAY_STEP_MS;
}

/** Parse a `delay` URL value. Returns null when it is missing or not a plain decimal number. */
export function parseDelayParam(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = raw.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? snapDelay(value) : null;
}

/** Text next to the slider: "Off" at 0, otherwise "80 ms". */
export function formatDelay(ms: number): string {
  return ms > 0 ? `${ms} ms` : 'Off';
}

/** Label for the button while a delay is on. Empty when it's off. */
export function badgeText(ms: number): string {
  return ms > 0 ? `Enemy shown ${ms} ms late` : '';
}

/** Read the delay from a query string such as `?replay=x&delay=80`. Null when absent or invalid. */
export function readDelayFromSearch(search: string): number | null {
  return parseDelayParam(new URLSearchParams(search).get(DELAY_PARAM));
}

/** Return the query string with `delay` set, or removed when it's the usual one. Other params stay in place. */
export function withDelayParam(search: string, ms: number): string {
  const params = new URLSearchParams(search);
  if (ms !== DELAY_DEFAULT_MS) params.set(DELAY_PARAM, String(ms));
  else params.delete(DELAY_PARAM);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * Enemy delay: a clock button that opens a slider. The scene draws the opponent `opponentDelayMs` behind;
 * this sets it and remembers it in the URL. The button shows any delay but the usual one.
 * Returns a cleanup function.
 */
export function mountLatencyControl(slot: HTMLElement, playback: Playback): () => void {
  const value = h('span', { class: 'num' });
  const toggle = h('button', { type: 'button', 'aria-expanded': 'false', click: () => open(box.hidden) }, glyph('clock'), value);
  const range = h('input', {
    type: 'range', 'aria-label': 'Enemy delay', min: String(DELAY_MIN_MS), max: String(DELAY_MAX_MS), step: String(DELAY_STEP_MS),
    input: () => playback.set({ opponentDelayMs: snapDelay(Number(range.value)) }),
  });
  const reading = h('output', { class: 'num' });
  const box = h('div', { class: 'latency-box', hidden: true },
    h('div', { class: 'latency-row' }, h('strong', {}, 'Enemy delay'), reading), range, h('p', {}, DELAY_HELP));
  const root = h('div', { class: 'latency' }, toggle, box);

  const open = (on: boolean) => {
    box.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    render();
  };

  const render = () => {
    const ms = playback.state.opponentDelayMs;
    range.value = String(ms);
    range.setAttribute('aria-valuetext', formatDelay(ms));
    reading.textContent = formatDelay(ms);
    const changed = ms !== DELAY_DEFAULT_MS;
    value.textContent = changed ? formatDelay(ms) : '';
    const label = badgeText(ms) || 'Enemy delay';
    toggle.setAttribute('aria-label', label);
    if (box.hidden) toggle.setAttribute('data-tip', label);
    else toggle.removeAttribute('data-tip'); // it would cover the slider
    toggle.classList.toggle('on', changed);
  };

  const writeUrl = (ms: number) => {
    const search = withDelayParam(location.search, ms);
    if (search === location.search) return;
    history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
  };

  const fromUrl = readDelayFromSearch(location.search);
  if (fromUrl !== null) playback.set({ opponentDelayMs: fromUrl });

  const unsubscribe = playback.subscribe((state, changed) => {
    if (!changed.has('opponentDelayMs')) return;
    render();
    writeUrl(state.opponentDelayMs);
  });
  render();

  const onOutside = (event: Event) => {
    if (!box.hidden && event.target instanceof Node && !root.contains(event.target)) open(false);
  };
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || box.hidden) return;
    event.stopPropagation();
    open(false);
    toggle.focus();
  });
  document.addEventListener('pointerdown', onOutside);
  slot.append(root);

  return () => {
    unsubscribe();
    document.removeEventListener('pointerdown', onOutside);
    root.remove();
  };
}

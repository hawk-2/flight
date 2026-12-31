/** Playback state shared by every part of the duel view. Features subscribe instead of reaching into each other. */
export interface PlaybackState {
  time: number;
  playing: boolean;
  speed: number;
  /** Follow the replay's own pace, when it has one, instead of `speed`. */
  auto: boolean;
  xray: boolean;
  /** How far behind the opponent is drawn, to show peeker's advantage. 0 = true positions. */
  opponentDelayMs: number;
}

const PACE_STEP_MS = 4;

type Listener = (state: Readonly<PlaybackState>, changed: ReadonlySet<keyof PlaybackState>) => void;

export class Playback {
  private current: PlaybackState;
  private listeners = new Set<Listener>();
  /** Speed for each moment, for `auto`. */
  pace: ((t: number) => number) | null = null;

  constructor(readonly startMs: number, readonly endMs: number, initial: Partial<PlaybackState> = {}) {
    this.current = { time: startMs, playing: false, speed: 1, auto: false, xray: false, opponentDelayMs: 0, ...initial };
    this.current.time = this.clamp(this.current.time);
  }

  get state(): Readonly<PlaybackState> {
    return this.current;
  }

  set(patch: Partial<PlaybackState>): void {
    const next = { ...this.current, ...patch };
    next.time = this.clamp(next.time);
    const changed = new Set<keyof PlaybackState>();
    for (const key of Object.keys(next) as (keyof PlaybackState)[]) {
      if (next[key] !== this.current[key]) changed.add(key);
    }
    if (!changed.size) return;
    this.current = next;
    for (const listener of this.listeners) listener(this.current, changed);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  togglePlay(): void {
    const atEnd = this.current.time >= this.endMs;
    this.set({ playing: !this.current.playing, ...(atEnd && !this.current.playing ? { time: this.startMs } : {}) });
  }

  /** Advance by wall-clock milliseconds while playing. Stops at the end. */
  tick(elapsedMs: number): void {
    if (!this.current.playing) return;
    let time = this.current.time;
    // In small steps, so one slow frame can't run past a change of pace.
    for (let left = elapsedMs; left > 0 && time < this.endMs; left -= PACE_STEP_MS) time += Math.min(left, PACE_STEP_MS) * this.rate(time);
    this.set(time >= this.endMs ? { time: this.endMs, playing: false } : { time });
  }

  /** How fast it plays at `t`. */
  rate(t = this.current.time): number {
    return this.current.auto && this.pace ? this.pace(t) : this.current.speed;
  }

  private clamp(t: number): number {
    return Math.max(this.startMs, Math.min(this.endMs, t));
  }
}

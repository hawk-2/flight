import type { Catalog } from '@roost/match/catalog';
import type { Match } from '@roost/match/types';

/** Where a click in the map replay can lead. */
interface Target { page?: string; player?: string | null; duel?: string }

/** What the map replay needs from the page it's on. */
export interface ReplayContext {
  match: Match;
  catalog: Catalog;
  /** The player to follow, or null for everyone. */
  route: { player: string | null };
  navigate(to: Target): void;
  link(to: Target, attributes: Record<string, string>, ...children: (Node | string)[]): HTMLAnchorElement;
}

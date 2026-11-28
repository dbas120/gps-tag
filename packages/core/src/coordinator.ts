import { applyEvent, RuleError } from './reducer';
import type { CommittedEvent, GameState, Intent } from './types';

export type SubmitResult =
  | { ok: true; event: CommittedEvent | null; duplicate: boolean }
  | { ok: false; error: string };

/**
 * The single authority for a game: orders intents into numbered events. Runs inside the Cloud
 * Function for online games and on the host's phone for offline-capable games.
 */
export class Coordinator {
  private log: CommittedEvent[] = [];

  constructor(
    public state: GameState,
    private readonly now: () => number,
    private readonly maxLog = 1000,
  ) {}

  submit(intent: Intent): SubmitResult {
    const r = commitIntent(this.state, intent, this.now());
    if (!r.ok) return r;
    if (r.event) {
      this.state = r.state;
      this.log.push(r.event);
      if (this.log.length > this.maxLog) this.log.splice(0, this.log.length - this.maxLog);
    }
    return { ok: true, event: r.event, duplicate: r.duplicate };
  }

  /** Events after `seq`, or null if the log no longer reaches back that far (send a snapshot). */
  eventsAfter(seq: number): CommittedEvent[] | null {
    if (seq >= this.state.seq) return [];
    const first = this.log[0];
    if (!first || first.seq > seq + 1) return null;
    return this.log.filter((e) => e.seq > seq);
  }
}

export type CommitResult =
  | { ok: true; state: GameState; event: CommittedEvent; duplicate: false }
  | { ok: true; state: GameState; event: null; duplicate: true }
  | { ok: false; error: string };

/** Stateless commit step, shared by Coordinator and the Firestore transaction. */
export function commitIntent(state: GameState, intent: Intent, at: number): CommitResult {
  if (intent.gameId !== state.id) return { ok: false, error: 'Wrong game.' };
  if (state.processed[intent.id] !== undefined) return { ok: true, state, event: null, duplicate: true };
  const event: CommittedEvent = {
    seq: state.seq + 1,
    gameId: state.id,
    intentId: intent.id,
    from: intent.from,
    at,
    body: intent.body,
  };
  try {
    return { ok: true, state: applyEvent(state, event), event, duplicate: false };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.message };
    return { ok: false, error: 'Invalid action.' };
  }
}

export type ApplyOutcome = 'applied' | 'stale' | 'gap' | 'invalid';

/** A follower's copy of the game, rebuilt from committed events in sequence order. */
export class Replica {
  state: GameState | null = null;
  private future = new Map<number, CommittedEvent>();

  constructor(initial?: GameState | null) {
    this.state = initial ?? null;
  }

  apply(ev: CommittedEvent): ApplyOutcome {
    if (!this.state || ev.gameId !== this.state.id) return 'gap';
    if (ev.seq <= this.state.seq) return 'stale';
    if (ev.seq > this.state.seq + 1) {
      this.future.set(ev.seq, ev);
      return 'gap';
    }
    try {
      this.state = applyEvent(this.state, ev);
    } catch {
      return 'invalid';
    }
    this.drain();
    return 'applied';
  }

  /** Accepts an authoritative snapshot if it is newer than what we hold. */
  setSnapshot(s: GameState): boolean {
    if (this.state && this.state.id === s.id && s.seq <= this.state.seq) return false;
    this.state = s;
    for (const k of [...this.future.keys()]) if (k <= s.seq) this.future.delete(k);
    this.drain();
    return true;
  }

  get hasGap(): boolean {
    return this.future.size > 0;
  }

  private drain() {
    while (this.state && this.future.has(this.state.seq + 1)) {
      const ev = this.future.get(this.state.seq + 1)!;
      this.future.delete(ev.seq);
      try {
        this.state = applyEvent(this.state, ev);
      } catch {
        this.future.clear();
        return;
      }
    }
  }
}

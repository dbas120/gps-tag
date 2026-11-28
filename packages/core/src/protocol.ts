import type { CommittedEvent, GameState, Intent, Rejection, SharedLocation } from './types';

/** Messages exchanged between phones over local links (LAN / Bluetooth) and bridges. */
export type WireMessage =
  | { k: 'intent'; intent: Intent }
  | { k: 'event'; event: CommittedEvent }
  | { k: 'snapshot'; state: GameState; to: string | null }
  | { k: 'reject'; rejection: Rejection }
  | { k: 'loc'; loc: SharedLocation }
  | { k: 'unloc'; playerId: string }
  | { k: 'sync'; from: string; afterSeq: number }
  | { k: 'ping'; from: string; id: string; t0: number }
  | { k: 'pong'; to: string; id: string; t0: number; ts: number; stratum: number };

export interface Envelope {
  v: 1;
  /** Unique message id for relay de-duplication. */
  id: string;
  /** Game id; links ignore traffic from other games. */
  g: string;
  /** Originating node. */
  o: string;
  /** Remaining relay hops. */
  ttl: number;
  m: WireMessage;
}

/** A piece of an envelope that was too big for a single link frame. */
export interface Fragment {
  v: 1;
  frag: string;
  i: number;
  n: number;
  d: string;
}

export function isEnvelope(x: unknown): x is Envelope {
  const e = x as Envelope;
  return !!e && e.v === 1 && typeof e.id === 'string' && typeof e.g === 'string' && typeof e.ttl === 'number' && !!e.m;
}

export function isFragment(x: unknown): x is Fragment {
  const f = x as Fragment;
  return !!f && f.v === 1 && typeof f.frag === 'string' && typeof f.i === 'number' && typeof f.n === 'number';
}

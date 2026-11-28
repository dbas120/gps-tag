import { visibilityMatrix, type VisibilityMatrix } from './visibility';
import type { GameState } from './types';

/**
 * Shape of `games/{gameId}` in Firestore. Written by the Cloud Function (cloud-coordinated games)
 * or by the host phone (host-coordinated games). `vis` is denormalised so security rules can
 * enforce location visibility without re-implementing game logic.
 */
export interface GameDoc {
  state: GameState;
  code: string;
  hostId: string;
  coordination: GameState['coordination'];
  phase: GameState['phase'];
  seq: number;
  vis: VisibilityMatrix;
  /** Host-coordinated games: host authority clock minus server time, for remote clients. */
  authoritySkewMs: number | null;
  updatedAt: number;
}

export function gameDoc(state: GameState, updatedAt: number, authoritySkewMs: number | null = null): GameDoc {
  return {
    state: stripUndefined(state),
    code: state.code,
    hostId: state.hostId,
    coordination: state.coordination,
    phase: state.phase,
    seq: state.seq,
    vis: visibilityMatrix(state.config, state.phase),
    authoritySkewMs,
    updatedAt,
  };
}

export const eventDocId = (seq: number) => String(seq).padStart(9, '0');

/** Firestore rejects `undefined`; JSON round-tripping drops those keys. */
export function stripUndefined<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

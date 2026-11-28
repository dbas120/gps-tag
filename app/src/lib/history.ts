import { doc, setDoc } from 'firebase/firestore';
import { create } from 'zustand';
import { teamOf, type GameResult, type GameState, type HistoryEntry, type Role } from '@gpstag/core';
import { currentUid, firebase } from './firebase';
import { loadJSON, saveJSON } from './storage';

export interface HistoryItem {
  gameId: string;
  name: string;
  playedAt: number;
  playerId: string;
  myInitialRole: Role | null;
  myFinalRole: Role | null;
  won: boolean;
  result: GameResult;
  timeline: HistoryEntry[];
  synced: boolean;
}

interface HistoryStore {
  items: HistoryItem[];
  record(state: GameState, playerId: string): void;
  sync(): Promise<void>;
}

const KEY = 'history';

export const useHistory = create<HistoryStore>((set, get) => ({
  items: loadJSON<HistoryItem[]>(KEY, []),
  record(state, playerId) {
    if (!state.result || get().items.some((i) => i.gameId === state.id && i.result.endedAt === state.result!.endedAt)) return;
    const me = state.players[playerId];
    const item: HistoryItem = {
      gameId: state.id,
      name: state.config.name,
      playedAt: state.startAt ?? state.createdAt,
      playerId,
      myInitialRole: me?.initialRole ?? null,
      myFinalRole: me?.role ?? null,
      won: !!me && me.status !== 'spectator' && state.result.winner !== null && teamOf(me.role) === state.result.winner,
      result: state.result,
      timeline: state.history,
      synced: false,
    };
    const items = [item, ...get().items.filter((i) => i.gameId !== state.id)].slice(0, 200);
    set({ items });
    saveJSON(KEY, items);
    void get().sync();
  },
  /** Stats are stored locally first and uploaded whenever an internet connection is available. */
  async sync() {
    const f = firebase();
    const uid = currentUid();
    if (!f || !uid) return;
    let changed = false;
    const items = [...get().items];
    for (const it of items) {
      if (it.synced) continue;
      try {
        await setDoc(doc(f.db, 'users', uid, 'history', it.gameId), JSON.parse(JSON.stringify({ ...it, synced: true })));
        it.synced = true;
        changed = true;
      } catch {
        break;
      }
    }
    if (changed) {
      set({ items });
      saveJSON(KEY, items);
    }
  },
}));

export interface PersonalStats {
  games: number;
  wins: number;
  tags: number;
  timesCaught: number;
  bestSurvivalMs: number;
  avgSurvivalMs: number;
  byMode: Record<string, number>;
}

export function personalStats(items: HistoryItem[]): PersonalStats {
  const rows = items
    .map((i) => ({ i, r: i.result.rankings.find((x) => x.playerId === i.playerId) }))
    .filter((x): x is { i: HistoryItem; r: NonNullable<typeof x.r> } => !!x.r);
  const survival = rows.filter((x) => teamOf(x.r.initialRole) === 'prey').map((x) => x.r.survivalMs);
  const byMode: Record<string, number> = {};
  for (const { i } of rows) byMode[i.result.mode] = (byMode[i.result.mode] ?? 0) + 1;
  return {
    games: rows.length,
    wins: rows.filter((x) => x.i.won).length,
    tags: rows.reduce((n, x) => n + x.r.tagCount, 0),
    timesCaught: rows.filter((x) => !x.r.survived).length,
    bestSurvivalMs: survival.length ? Math.max(...survival) : 0,
    avgSurvivalMs: survival.length ? survival.reduce((a, b) => a + b, 0) / survival.length : 0,
    byMode,
  };
}

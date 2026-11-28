import { collection, doc, getDoc, runTransaction } from 'firebase/firestore';
import {
  createGame,
  gameDoc,
  normalizeJoinCode,
  type GameConfig,
  type GameDoc,
  type GameState,
} from '@gpstag/core';
import { ensureSignedIn, currentUid, firebase } from '@/lib/firebase';
import { deviceId, newJoinCode, offlineGameId } from '@/lib/ids';
import { useProfile } from '@/lib/profile';
import { hasInternet } from '@/net/connectivity';
import { gameManager } from './manager';

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

async function identity(): Promise<{ playerId: string; online: boolean }> {
  const uid = hasInternet() ? await withTimeout(ensureSignedIn(), 5000, null) : currentUid();
  return { playerId: uid ?? deviceId(), online: !!uid && hasInternet() };
}

export interface CreateResult {
  gameId: string;
  state: GameState;
  forcedOffline: boolean;
}

/**
 * Creates a game. Offline-capable games are coordinated by the host phone (and mirrored to the
 * cloud when there is internet). Online-only games are coordinated by the Cloud Function.
 */
export async function createGameFlow(config: GameConfig): Promise<CreateResult> {
  const profile = useProfile.getState();
  const { playerId, online } = await identity();
  const forcedOffline = !online && !config.offlineEnabled;
  const cfg: GameConfig = forcedOffline ? { ...config, offlineEnabled: true } : config;
  const host = { id: playerId, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl };
  const f = firebase();

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newJoinCode();
    const gameId = cfg.offlineEnabled || !f ? offlineGameId(code) : doc(collection(f.db, 'games')).id;
    const state = createGame({ id: gameId, code, host, config: cfg, now: Date.now() });

    if (online && f) {
      try {
        await withTimeout(
          runTransaction(f.db, async (tx) => {
            const codeRef = doc(f.db, 'codes', code);
            if ((await tx.get(codeRef)).exists()) throw new Error('code-taken');
            tx.set(codeRef, { gameId, hostId: playerId, createdAt: Date.now() });
            tx.set(doc(f.db, 'games', gameId), gameDoc(state, Date.now()));
          }),
          8000,
          undefined,
        );
      } catch (e) {
        if ((e as Error).message === 'code-taken') continue;
        if (!cfg.offlineEnabled) throw new Error('Could not reach the server. Turn on offline play to host without internet.');
      }
    }
    await gameManager.open({ gameId, playerId, code, mesh: cfg.offlineEnabled, initialState: state });
    return { gameId, state, forcedOffline };
  }
  throw new Error('Could not create a game code. Try again.');
}

export async function joinGameFlow(rawCode: string): Promise<string> {
  const code = normalizeJoinCode(rawCode);
  if (code.length !== 6) throw new Error('Game codes are 6 letters and numbers.');
  const profile = useProfile.getState();
  const { playerId, online } = await identity();
  const f = firebase();
  let gameId = offlineGameId(code);
  let initial: GameState | null = null;
  let mesh = true;

  if (online && f) {
    try {
      const c = await withTimeout(getDoc(doc(f.db, 'codes', code)), 6000, null);
      const id = c?.exists() ? (c.get('gameId') as string) : null;
      if (id) {
        gameId = id;
        const g = await withTimeout(getDoc(doc(f.db, 'games', id)), 6000, null);
        const d = g?.data() as GameDoc | undefined;
        if (d) {
          initial = d.state;
          mesh = d.state.config.offlineEnabled;
        }
      }
    } catch {
      /* fall through to offline discovery */
    }
  }
  if (initial?.phase === 'ended') throw new Error('That game has already ended.');
  await gameManager.open({
    gameId,
    playerId,
    code,
    mesh,
    initialState: initial,
    joinAs: { name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl },
  });
  return gameId;
}

import { AppState, type AppStateStatus } from 'react-native';
import { useSyncExternalStore } from 'react';
import {
  gameClock,
  GameSession,
  MeshChannel,
  type Channel,
  type GameState,
  type PersistedSession,
} from '@gpstag/core';
import { presentNotice } from '@/lib/alerts';
import { firebaseConfigured } from '@/lib/env';
import { currentUid } from '@/lib/firebase';
import { useHistory } from '@/lib/history';
import { newId } from '@/lib/ids';
import { LocationTracker } from '@/lib/location';
import { useProfile } from '@/lib/profile';
import { loadJSON, removeKey, saveJSON, saveJSONDebounced } from '@/lib/storage';
import { FirebaseChannel } from '@/net/firebaseChannel';
import { LanDriver } from '@/net/lanDriver';
import { NearbyDriver } from '@/net/nearbyDriver';

export interface ActiveGameRef {
  gameId: string;
  playerId: string;
  code: string;
  mesh: boolean;
}

export interface OpenOptions extends ActiveGameRef {
  initialState?: GameState | null;
  joinAs?: { name: string; color: string; avatarUrl: string | null };
}

const ACTIVE_KEY = 'activeGame';
const sessionKey = (id: string) => `session:${id}`;

/**
 * Owns the one game this phone is in: wires the shared GameSession to Firebase, local Wi-Fi and
 * Bluetooth, the GPS, persistence and alerts. Game state is saved continuously, so a crash or a
 * closed app resumes exactly where it was.
 */
class GameManager {
  session: GameSession | null = null;
  ref: ActiveGameRef | null = null;
  private version = 0;
  private listeners = new Set<() => void>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private tracker: LocationTracker | null = null;
  private tracking = false;
  private appStateSub: { remove(): void } | null = null;
  private firebaseChannel: FirebaseChannel | null = null;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;

  private bump = () => {
    this.version++;
    for (const l of this.listeners) l();
  };

  get activeRef(): ActiveGameRef | null {
    return this.ref ?? loadJSON<ActiveGameRef | null>(ACTIVE_KEY, null);
  }

  async open(o: OpenOptions): Promise<GameSession> {
    if (this.session && this.ref?.gameId === o.gameId) return this.session;
    if (this.session) await this.close({ leave: false });

    const saved = loadJSON<PersistedSession | null>(sessionKey(o.gameId), null);
    const initial = o.initialState ?? saved?.state ?? null;
    const channels: Channel[] = [];
    let session: GameSession;
    const authorityNow = () => session.now();

    if (firebaseConfigured && currentUid() === o.playerId) {
      this.firebaseChannel = new FirebaseChannel(o.gameId, o.playerId, authorityNow);
      channels.push(this.firebaseChannel);
    }
    if (o.mesh) {
      const p = useProfile.getState();
      const name = initial?.config.name ?? 'GPS Tag';
      channels.push(
        new MeshChannel([new LanDriver(o.playerId, o.code, { gameName: name, playerName: p.name }), new NearbyDriver(o.playerId, o.code)], {
          nodeId: o.playerId,
          gameId: o.gameId,
          newId,
        }),
      );
    }

    session = new GameSession({
      gameId: o.gameId,
      playerId: o.playerId,
      channels,
      newId,
      initialState: initial,
      outbox: saved?.outbox ?? [],
      onChange: this.bump,
      onNotice: presentNotice,
      persist: (p) => {
        saveJSONDebounced(sessionKey(o.gameId), p);
        if (p.state) {
          this.firebaseChannel?.setAuthorityState(p.state);
          this.onState(p.state);
        }
      },
    });
    this.session = session;
    this.ref = { gameId: o.gameId, playerId: o.playerId, code: o.code, mesh: o.mesh };
    saveJSON(ACTIVE_KEY, this.ref);

    await session.start();
    if (o.joinAs && !session.state?.players[o.playerId]) {
      session.submit({ type: 'join', ...o.joinAs });
    }
    this.tickTimer = setInterval(() => session.tick(), 1000);
    this.appStateSub = AppState.addEventListener('change', this.onAppState);
    this.onState(session.state);
    this.bump();
    return session;
  }

  /** Leave (stop sharing location, tell the game) or just disconnect this phone. */
  async close({ leave }: { leave: boolean }) {
    const s = this.session;
    if (!s) return;
    if (leave && s.state && s.me && s.me.status !== 'left' && s.state.phase !== 'ended') {
      s.submit({ type: 'leave' });
      s.stopSharing();
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.appStateSub?.remove();
    await this.stopTracking();
    await s.stop();
    if (leave || s.state?.phase === 'ended') removeKey(sessionKey(s.gameId));
    removeKey(ACTIVE_KEY);
    this.session = null;
    this.ref = null;
    this.firebaseChannel = null;
    this.bump();
  }

  /** Resume the game that was active when the app was last closed. */
  async resume(): Promise<GameSession | null> {
    const ref = loadJSON<ActiveGameRef | null>(ACTIVE_KEY, null);
    if (!ref || this.session) return this.session;
    const saved = loadJSON<PersistedSession | null>(sessionKey(ref.gameId), null);
    if (!saved?.state || saved.state.phase === 'ended') {
      removeKey(ACTIVE_KEY);
      return null;
    }
    return this.open(ref);
  }

  private onState(state: GameState | null) {
    if (!state || !this.session) return;
    const me = state.players[this.session.playerId];
    const shouldTrack = !!me && me.status === 'active' && state.phase !== 'ended';
    if (shouldTrack && !this.tracking) void this.startTracking();
    if (!shouldTrack && this.tracking) void this.stopTracking();
    if (state.phase === 'ended') useHistory.getState().record(state, this.session.playerId);
  }

  private async startTracking() {
    this.tracking = true;
    const t = new LocationTracker();
    this.tracker = t;
    const ok = await t.start((fix) => {
      const s = this.session;
      if (!s) return;
      const self = s.updateOwnLocation(fix);
      const st = s.state;
      const near = !!self.boundary && self.boundary.state !== 'inside';
      t.adapt({ speedMps: fix.speed, nearBoundary: near, inGame: !!st && st.phase === 'running' && gameClock(st, s.now()).phase !== 'paused' });
    });
    if (!ok) this.tracking = false;
  }

  private async stopTracking() {
    this.tracking = false;
    const t = this.tracker;
    this.tracker = null;
    await t?.stop();
  }

  private onAppState = (st: AppStateStatus) => {
    if (st === 'active') this.session?.tick();
  };
}

export const gameManager = new GameManager();

/** Re-renders when anything about the current game changes (state, locations, connection). */
export function useGame() {
  useSyncExternalStore(gameManager.subscribe, gameManager.getVersion);
  const s = gameManager.session;
  return { session: s, state: s?.state ?? null, ref: gameManager.ref };
}

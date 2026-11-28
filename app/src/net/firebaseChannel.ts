import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  eventDocId,
  gameDoc,
  stripUndefined,
  teamOf,
  viewerKind,
  type Channel,
  type ChannelSink,
  type CommittedEvent,
  type ConnectionKind,
  type GameDoc,
  type GameState,
  type Intent,
  type Rejection,
  type SharedLocation,
  type Team,
} from '@gpstag/core';
import { currentUid, firebase, serverNow } from '@/lib/firebase';
import { watchInternet } from './connectivity';

const LOCATION_WRITE_MS = 2500;
const CLOCK_EVERY_MS = 60_000;

/**
 * Firebase as a game channel. In cloud-coordinated games intents go to the Cloud Function and
 * state comes back from Firestore. In host-coordinated games the host phone consumes the intent
 * queue and mirrors its authoritative state up, so remote online players can join in.
 */
export class FirebaseChannel implements Channel {
  readonly name = 'cloud';
  private sink: ChannelSink | null = null;
  private unsubs: Unsubscribe[] = [];
  private teamUnsubs = new Map<Team, Unsubscribe>();
  private eventsUnsub: Unsubscribe | null = null;
  private intentsUnsub: Unsubscribe | null = null;
  private internet = false;
  private healthy = false;
  private doc: GameDoc | null = null;
  private latestState: GameState | null = null;
  private cloudIntentIds = new Set<string>();
  private pendingLoc: SharedLocation | null = null;
  private lastLocWrite = 0;
  private locTimer: ReturnType<typeof setTimeout> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private writeChain: Promise<unknown> = Promise.resolve();
  private eventsFromSeq = -1;

  constructor(
    private readonly gameId: string,
    private readonly playerId: string,
    private readonly authorityNow: () => number,
  ) {}

  upKinds(): ConnectionKind[] {
    return this.isUp() ? ['online'] : [];
  }

  private isUp() {
    return this.internet && this.healthy && currentUid() === this.playerId;
  }

  attach(sink: ChannelSink): void {
    this.sink = sink;
  }

  async start(): Promise<void> {
    const f = firebase();
    if (!f || currentUid() !== this.playerId) return;
    this.unsubs.push(
      watchInternet((on) => {
        const was = this.isUp();
        this.internet = on;
        if (was !== this.isUp()) this.linkChanged();
      }),
    );
    this.unsubs.push(
      onSnapshot(
        doc(f.db, 'games', this.gameId),
        { includeMetadataChanges: true },
        (snap) => {
          const was = this.isUp();
          this.healthy = !snap.metadata.fromCache;
          const data = snap.data() as GameDoc | undefined;
          if (data) {
            this.doc = data;
            this.sink?.onSnapshot(data.state, this);
            this.refreshSubscriptions(data);
          }
          if (was !== this.isUp()) this.linkChanged();
        },
        () => this.markUnhealthy(),
      ),
    );
    this.unsubs.push(
      onSnapshot(
        query(collection(f.db, 'games', this.gameId, 'intents'), where('from', '==', this.playerId), where('status', '==', 'rejected')),
        (qs) => {
          for (const ch of qs.docChanges()) {
            if (ch.type === 'removed') continue;
            const d = ch.doc.data();
            this.sink?.onReject({ gameId: this.gameId, intentId: ch.doc.id, to: this.playerId, error: d.error ?? 'Rejected' }, this);
          }
        },
        () => undefined,
      ),
    );
    this.clockTimer = setInterval(() => void this.sampleClock(), CLOCK_EVERY_MS);
    void this.sampleClock();
  }

  async stop(): Promise<void> {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    for (const u of this.teamUnsubs.values()) u();
    this.teamUnsubs.clear();
    this.eventsUnsub?.();
    this.intentsUnsub?.();
    if (this.clockTimer) clearInterval(this.clockTimer);
    if (this.locTimer) clearTimeout(this.locTimer);
  }

  private amAuthority(state: GameState | null = this.doc?.state ?? null) {
    return !!state && state.coordination === 'host' && state.hostId === this.playerId;
  }

  sendIntent(i: Intent): void {
    const f = firebase();
    if (!f || !this.isUp() || this.amAuthority()) return;
    setDoc(doc(f.db, 'games', this.gameId, 'intents', i.id), { ...stripUndefined(i), status: 'pending', createdAt: serverTimestamp() }).catch(
      () => undefined, // already exists → update denied; the coordinator has it
    );
  }

  sendEvent(e: CommittedEvent, state: GameState, asAuthority: boolean): void {
    if (!asAuthority || !this.amAuthority(state)) return;
    this.latestState = state;
    const f = firebase();
    if (!f || currentUid() !== this.playerId) return;
    const intentDone = this.cloudIntentIds.has(e.intentId);
    this.cloudIntentIds.delete(e.intentId);
    this.writeChain = this.writeChain
      .then(() => {
        const b = writeBatch(f.db);
        b.set(doc(f.db, 'games', this.gameId), gameDoc(state, Date.now(), this.skew));
        b.set(doc(f.db, 'games', this.gameId, 'events', eventDocId(e.seq)), stripUndefined(e));
        if (intentDone) b.update(doc(f.db, 'games', this.gameId, 'intents', e.intentId), { status: 'done', seq: e.seq });
        return b.commit();
      })
      .catch(() => undefined);
  }

  sendSnapshot(): void {
    /* the cloud only accepts state from its authority (handled in sendEvent / requestSync) */
  }

  sendReject(r: Rejection): void {
    const f = firebase();
    if (!f || !this.amAuthority() || !this.cloudIntentIds.has(r.intentId)) return;
    this.cloudIntentIds.delete(r.intentId);
    updateDoc(doc(f.db, 'games', this.gameId, 'intents', r.intentId), { status: 'rejected', error: r.error }).catch(() => undefined);
  }

  sendLocation(l: SharedLocation): void {
    if (l.playerId !== this.playerId || !this.isUp()) return;
    this.pendingLoc = l;
    const wait = LOCATION_WRITE_MS - (Date.now() - this.lastLocWrite);
    if (wait <= 0) return this.flushLocation();
    if (!this.locTimer) this.locTimer = setTimeout(() => this.flushLocation(), wait);
  }

  private flushLocation() {
    this.locTimer = null;
    const f = firebase();
    const l = this.pendingLoc;
    if (!f || !l) return;
    this.pendingLoc = null;
    this.lastLocWrite = Date.now();
    setDoc(doc(f.db, 'games', this.gameId, 'locations', this.playerId), { ...stripUndefined(l), updatedAt: serverTimestamp() }).catch(
      () => undefined,
    );
  }

  removeLocation(playerId: string): void {
    const f = firebase();
    if (!f || playerId !== this.playerId) return;
    this.pendingLoc = null;
    deleteDoc(doc(f.db, 'games', this.gameId, 'locations', playerId)).catch(() => undefined);
  }

  requestSync(_from: string, afterSeq: number): void {
    const f = firebase();
    if (!f || !this.isUp()) return;
    getDoc(doc(f.db, 'games', this.gameId))
      .then((snap) => {
        const d = snap.data() as GameDoc | undefined;
        // A host that was offline pushes its newer authoritative state back up.
        const mine = this.latestState;
        if (mine && this.amAuthority(mine) && (!d || d.state.seq < mine.seq)) {
          this.writeChain = this.writeChain.then(() =>
            setDoc(doc(f.db, 'games', this.gameId), gameDoc(mine, Date.now(), this.skew)).catch(() => undefined),
          );
          return;
        }
        if (d && d.state.seq > afterSeq) this.sink?.onSnapshot(d.state, this);
      })
      .catch(() => this.markUnhealthy());
  }

  /** The host's authoritative state, so it can be mirrored up when the host goes online. */
  setAuthorityState(state: GameState) {
    if (this.amAuthority(state)) this.latestState = state;
  }

  ping(): void {}
  pong(): void {}

  // ─────────────────────────────────────────────────────────────

  private skew: number | null = null;

  private async sampleClock() {
    if (!this.internet) return;
    try {
      const t0 = Date.now();
      const ts = await serverNow();
      const t1 = Date.now();
      const st = this.doc?.state;
      if (st?.coordination === 'host') {
        if (this.amAuthority()) {
          this.skew = this.authorityNow() - (ts + (t1 - t0) / 2);
          this.sink?.onClockSample(t0, ts, t1, 0, this);
        } else {
          const skew = this.doc?.authoritySkewMs ?? 0;
          this.sink?.onClockSample(t0, ts + skew, t1, this.doc?.authoritySkewMs == null ? 2 : 1, this);
        }
      } else {
        this.sink?.onClockSample(t0, ts, t1, 0, this);
      }
    } catch {
      /* functions unreachable; mesh clock sync still works */
    }
  }

  private refreshSubscriptions(d: GameDoc) {
    const f = firebase();
    if (!f) return;
    const s = d.state;
    const me = s.players[this.playerId];
    const kind = viewerKind(me);
    const teams = new Set<Team>(me ? d.vis[kind] : []);
    for (const [t, u] of this.teamUnsubs) {
      if (!teams.has(t)) {
        u();
        this.teamUnsubs.delete(t);
      }
    }
    for (const t of teams) {
      if (this.teamUnsubs.has(t)) continue;
      const q = query(collection(f.db, 'games', this.gameId, 'locations'), where('team', '==', t));
      this.teamUnsubs.set(
        t,
        onSnapshot(
          q,
          (qs) => {
            for (const ch of qs.docChanges()) {
              if (ch.doc.id === this.playerId) continue;
              if (ch.type === 'removed') this.sink?.onLocationRemoved(ch.doc.id, this);
              else this.sink?.onLocation(ch.doc.data() as SharedLocation, this);
            }
          },
          () => {
            this.teamUnsubs.get(t)?.();
            this.teamUnsubs.delete(t);
          },
        ),
      );
    }

    // Events feed (lets this phone bridge cloud updates to offline neighbours over the mesh).
    if (me && !this.eventsUnsub) {
      this.eventsFromSeq = s.seq;
      this.eventsUnsub = onSnapshot(
        query(collection(f.db, 'games', this.gameId, 'events'), where('seq', '>', this.eventsFromSeq), orderBy('seq')),
        (qs) => {
          for (const ch of qs.docChanges()) if (ch.type === 'added') this.sink?.onEvent(ch.doc.data() as CommittedEvent, this);
        },
        () => {
          this.eventsUnsub = null;
        },
      );
    }

    // Host-coordinated games: the host consumes queued intents from remote players.
    if (this.amAuthority(s) && !this.intentsUnsub) {
      this.intentsUnsub = onSnapshot(
        query(collection(f.db, 'games', this.gameId, 'intents'), where('status', '==', 'pending'), orderBy('createdAt')),
        (qs) => {
          for (const ch of qs.docChanges()) {
            if (ch.type !== 'added') continue;
            const i = ch.doc.data() as Intent;
            this.cloudIntentIds.add(ch.doc.id);
            this.sink?.onIntent({ id: ch.doc.id, gameId: i.gameId, from: i.from, sentAt: i.sentAt, body: i.body }, this);
          }
        },
        () => {
          this.intentsUnsub = null;
        },
      );
    } else if (!this.amAuthority(s) && this.intentsUnsub) {
      this.intentsUnsub();
      this.intentsUnsub = null;
    }
    void teamOf;
  }

  private markUnhealthy() {
    const was = this.isUp();
    this.healthy = false;
    if (was) this.linkChanged();
  }

  private linkChanged() {
    this.sink?.onLinkChanged(this);
  }
}

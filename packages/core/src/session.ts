import { checkBoundary, OutOfBoundsTracker, type BoundaryCheck } from './boundary';
import { ClockSync, gameClock, type LivePhase } from './clock';
import { Coordinator } from './coordinator';
import { Replica } from './coordinator';
import { MODES, teamOf } from './modes';
import { assessFix } from './plausibility';
import { winnerLabel } from './results';
import { canSee } from './visibility';
import type {
  CommittedEvent,
  ConnectionKind,
  ConnectionStatus,
  GameState,
  Intent,
  IntentBody,
  PlayerState,
  Rejection,
  SharedLocation,
} from './types';

/** One way of reaching other players: Firebase, or the local mesh (LAN + Bluetooth). */
export interface Channel {
  readonly name: string;
  /** Link types currently connected through this channel (empty = down). */
  upKinds(): ConnectionKind[];
  attach(sink: ChannelSink): void;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendIntent(i: Intent): void;
  /** `asAuthority` = we committed this event; the cloud channel then persists it. */
  sendEvent(e: CommittedEvent, state: GameState, asAuthority: boolean): void;
  sendSnapshot(s: GameState, to: string | null): void;
  sendReject(r: Rejection): void;
  sendLocation(l: SharedLocation): void;
  removeLocation(playerId: string): void;
  requestSync(from: string, afterSeq: number): void;
  ping(from: string, id: string, t0: number): void;
  pong(to: string, id: string, t0: number, ts: number, stratum: number): void;
}

export interface ChannelSink {
  onIntent(i: Intent, via: Channel): void;
  onEvent(e: CommittedEvent, via: Channel): void;
  onSnapshot(s: GameState, via: Channel): void;
  onReject(r: Rejection, via: Channel): void;
  onLocation(l: SharedLocation, via: Channel): void;
  onLocationRemoved(playerId: string, via: Channel): void;
  onSyncRequest(from: string, afterSeq: number, via: Channel): void;
  onPing(from: string, id: string, t0: number, via: Channel): void;
  onClockSample(t0: number, ts: number, t1: number, stratum: number, via: Channel): void;
  onLinkChanged(via: Channel): void;
}

export type NoticeLevel = 'info' | 'success' | 'warning' | 'danger';

export interface GameNotice {
  id: string;
  level: NoticeLevel;
  text: string;
  speak: boolean;
  vibrate: 'none' | 'light' | 'heavy';
}

export interface OwnFix {
  lat: number;
  lng: number;
  accuracy: number;
  /** Device clock ms. */
  ts: number;
  heading: number | null;
  speed: number | null;
  mocked?: boolean;
}

export interface SelfStatus {
  fix: SharedLocation | null;
  boundary: BoundaryCheck | null;
  graceRemainingMs: number | null;
  suspiciousReason: string | null;
}

export interface VisibleLocation {
  player: PlayerState;
  loc: SharedLocation;
  ageMs: number;
  stale: boolean;
}

export interface PersistedSession {
  gameId: string;
  state: GameState | null;
  outbox: Intent[];
}

export interface SessionOptions {
  gameId: string;
  playerId: string;
  channels: Channel[];
  newId: () => string;
  localNow?: () => number;
  initialState?: GameState | null;
  outbox?: Intent[];
  onChange?: () => void;
  onNotice?: (n: GameNotice) => void;
  persist?: (p: PersistedSession) => void;
}

const RESEND_MS = 4000;
const PING_EVERY_MS = 15_000;
const SYNC_THROTTLE_MS = 2000;
const LOCATION_TTL_MS = 120_000;
const LOCATION_STALE_MS = 20_000;
const RECONNECTING_WINDOW_MS = 45_000;
const SILENT_TYPES: IntentBody['type'][] = ['timeUp', 'reportOutOfBounds', 'join'];

class BoundedSet {
  private m = new Map<string, true>();
  constructor(private readonly max = 4000) {}
  has(k: string) {
    return this.m.has(k);
  }
  add(k: string) {
    this.m.set(k, true);
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
}

export class GameSession implements ChannelSink {
  readonly clock: ClockSync;
  readonly gameId: string;
  readonly playerId: string;
  readonly locations = new Map<string, SharedLocation>();
  self: SelfStatus = { fix: null, boundary: null, graceRemainingMs: null, suspiciousReason: null };

  private replica: Replica;
  private coordinator: Coordinator | null = null;
  private outbox = new Map<string, { intent: Intent; lastSent: number }>();
  private forwardedIntents = new BoundedSet();
  private forwardedRejects = new BoundedSet();
  private lastSyncAsk = new Map<Channel, number>();
  private lastSyncAnswer = new Map<string, number>();
  private lastPing = 0;
  private lastUpAt = 0;
  private tracker = new OutOfBoundsTracker();
  private lastBoundaryState: BoundaryCheck['state'] | null = null;
  private lastLive: { phase: LivePhase; shrinking: boolean; minuteWarned: boolean; finalWarned: boolean } | null = null;
  private lastOwnFix: OwnFix | null = null;
  private oobReported = false;
  private readonly localNow: () => number;
  private readonly channels: Channel[];
  private disposed = false;

  constructor(private readonly o: SessionOptions) {
    this.gameId = o.gameId;
    this.playerId = o.playerId;
    this.localNow = o.localNow ?? Date.now;
    this.clock = new ClockSync(this.localNow);
    this.replica = new Replica(o.initialState ?? null);
    this.channels = o.channels;
    for (const i of o.outbox ?? []) this.outbox.set(i.id, { intent: i, lastSent: 0 });
    for (const c of this.channels) c.attach(this);
    this.syncAuthority();
  }

  // ───────────────────────────── public API ─────────────────────────────

  get state(): GameState | null {
    return this.replica.state;
  }

  get me(): PlayerState | undefined {
    return this.state?.players[this.playerId];
  }

  get isAuthority(): boolean {
    const s = this.state;
    return !!s && s.coordination === 'host' && s.hostId === this.playerId;
  }

  get pendingCount(): number {
    return this.outbox.size;
  }

  now(): number {
    return this.clock.now();
  }

  async start(): Promise<void> {
    await Promise.all(this.channels.map((c) => c.start().catch(() => undefined)));
    for (const c of this.channels) this.askSync(c, true);
  }

  async stop(): Promise<void> {
    this.disposed = true;
    await Promise.all(this.channels.map((c) => c.stop().catch(() => undefined)));
  }

  /** Queue an action. It is retried over every link until the authority commits or rejects it. */
  submit(body: IntentBody, id?: string): Intent | null {
    const intentId = id ?? this.o.newId();
    if (this.outbox.has(intentId) || this.state?.processed[intentId] !== undefined) return null;
    const intent: Intent = { id: intentId, gameId: this.gameId, from: this.playerId, sentAt: this.now(), body };
    this.outbox.set(intent.id, { intent, lastSent: 0 });
    this.flush(intent.id);
    this.persist();
    this.changed();
    return intent;
  }

  updateOwnLocation(fix: OwnFix): SelfStatus {
    const s = this.state;
    const ts = fix.ts + this.clock.offset;
    const check = assessFix(this.lastOwnFix, fix, fix.mocked);
    this.lastOwnFix = fix;
    const me = this.me;
    const shared: SharedLocation = {
      playerId: this.playerId,
      team: me ? teamOf(me.role) : 'prey',
      lat: fix.lat,
      lng: fix.lng,
      accuracy: fix.accuracy,
      ts,
      heading: fix.heading,
      speed: fix.speed,
      suspicious: check.suspicious || undefined,
    };
    this.self = { ...this.self, fix: shared, suspiciousReason: check.reason };
    if (s && me && me.status === 'active' && s.phase !== 'ended') {
      for (const c of this.upChannels()) c.sendLocation(shared);
    }
    this.evaluateBoundary(shared);
    this.changed();
    return this.self;
  }

  /** Stop broadcasting our position (on elimination, leaving, or privacy toggle). */
  stopSharing(): void {
    for (const c of this.upChannels()) c.removeLocation(this.playerId);
  }

  visibleLocations(): VisibleLocation[] {
    const s = this.state;
    if (!s) return [];
    const now = this.now();
    const out: VisibleLocation[] = [];
    for (const loc of this.locations.values()) {
      const p = s.players[loc.playerId];
      if (!p || !canSee(s, this.playerId, p)) continue;
      const ageMs = Math.max(0, now - loc.ts);
      out.push({ player: p, loc, ageMs, stale: ageMs > LOCATION_STALE_MS });
    }
    return out;
  }

  connectionStatus(): ConnectionStatus {
    const kinds = new Set(this.channels.flatMap((c) => c.upKinds()));
    if (kinds.has('online')) return 'online';
    if (kinds.has('lan')) return 'lan';
    if (kinds.has('bluetooth')) return 'bluetooth';
    return this.localNow() - this.lastUpAt < RECONNECTING_WINDOW_MS && this.lastUpAt > 0 ? 'reconnecting' : 'offline';
  }

  /** Call about once a second. */
  tick(): void {
    if (this.disposed) return;
    const now = this.localNow();
    if (this.channels.some((c) => c.upKinds().length)) this.lastUpAt = now;
    this.syncAuthority();
    this.pruneOutbox();
    for (const [id, e] of this.outbox) if (now - e.lastSent >= RESEND_MS) this.flush(id);
    this.maybePing(now);
    this.timeChecks();
    for (const [k, l] of this.locations) if (this.now() - l.ts > LOCATION_TTL_MS) this.locations.delete(k);
    this.changed();
  }

  persisted(): PersistedSession {
    return { gameId: this.gameId, state: this.state, outbox: [...this.outbox.values()].map((e) => e.intent) };
  }

  // ───────────────────────────── channel sink ─────────────────────────────

  onIntent(i: Intent, via: Channel): void {
    if (i.gameId !== this.gameId) return;
    if (this.isAuthority) return this.authorityProcess(i, via);
    if (this.forwardedIntents.has(i.id) || this.state?.processed[i.id] !== undefined) return;
    this.forwardedIntents.add(i.id);
    for (const c of this.upChannels()) if (c !== via) c.sendIntent(i);
  }

  onEvent(e: CommittedEvent, via: Channel): void {
    if (e.gameId !== this.gameId || this.isAuthority) return;
    const prev = this.state;
    const outcome = this.replica.apply(e);
    if (outcome === 'applied') {
      this.afterStateChange(prev);
      for (const c of this.upChannels()) if (c !== via) c.sendEvent(e, this.state!, false);
    } else if (outcome === 'gap' || outcome === 'invalid') {
      this.askSync(via);
    }
  }

  onSnapshot(s: GameState, via: Channel): void {
    if (s.id !== this.gameId) return;
    if (this.isAuthority && this.coordinator && s.seq <= this.coordinator.state.seq) return;
    const prev = this.state;
    if (this.replica.setSnapshot(s)) {
      if (this.coordinator && !this.isAuthority) this.coordinator = null;
      this.afterStateChange(prev);
    }
    void via;
  }

  onReject(r: Rejection, via: Channel): void {
    if (r.gameId !== this.gameId) return;
    if (r.to === this.playerId) return this.handleRejection(r);
    const key = `${r.intentId}:${r.error}`;
    if (this.forwardedRejects.has(key)) return;
    this.forwardedRejects.add(key);
    for (const c of this.upChannels()) if (c !== via) c.sendReject(r);
  }

  onLocation(l: SharedLocation, via: Channel): void {
    if (l.playerId === this.playerId) return;
    const prev = this.locations.get(l.playerId);
    if (prev && prev.ts >= l.ts) return;
    const p = assessFix(prev ?? null, l);
    this.locations.set(l.playerId, p.suspicious ? { ...l, suspicious: true } : l);
    for (const c of this.upChannels()) if (c !== via) c.sendLocation(l);
  }

  onLocationRemoved(playerId: string, via: Channel): void {
    if (!this.locations.has(playerId)) return;
    this.locations.delete(playerId);
    for (const c of this.upChannels()) if (c !== via) c.removeLocation(playerId);
  }

  onSyncRequest(from: string, afterSeq: number, via: Channel): void {
    const s = this.state;
    if (!s || from === this.playerId || afterSeq >= s.seq) return;
    const key = `${from}:${afterSeq}`;
    const now = this.localNow();
    if (now - (this.lastSyncAnswer.get(key) ?? 0) < SYNC_THROTTLE_MS) return;
    this.lastSyncAnswer.set(key, now);
    if (this.isAuthority && this.coordinator) {
      const evs = afterSeq >= 0 ? this.coordinator.eventsAfter(afterSeq) : null;
      if (evs && evs.length <= 40) for (const e of evs) via.sendEvent(e, s, true);
      else via.sendSnapshot(s, from);
      return;
    }
    // Bridge: in cloud-coordinated games, any phone with internet serves offline neighbours.
    const cloudUp = this.channels.some((c) => c !== via && c.upKinds().includes('online'));
    if (s.coordination === 'cloud' && cloudUp && !via.upKinds().includes('online')) via.sendSnapshot(s, from);
  }

  onPing(from: string, id: string, t0: number, via: Channel): void {
    if (from === this.playerId) return;
    const s = this.state;
    if (this.isAuthority) return via.pong(from, id, t0, this.now(), 0);
    if (s?.coordination === 'cloud' && this.clock.stratum === 0) via.pong(from, id, t0, this.now(), 1);
  }

  onClockSample(t0: number, ts: number, t1: number, stratum: number, via: Channel): void {
    if (this.isAuthority) {
      // The host's clock is the authority; align it to server time only before play starts.
      if (via.upKinds().includes('online') && this.state?.phase === 'lobby') this.clock.addSample(t0, ts, t1, stratum);
      return;
    }
    this.clock.addSample(t0, ts, t1, stratum);
  }

  onLinkChanged(via: Channel): void {
    if (via.upKinds().length) {
      this.lastUpAt = this.localNow();
      this.askSync(via, true);
      for (const e of this.outbox.values()) if (!this.isAuthority) via.sendIntent(e.intent);
      const me = this.me;
      if (this.self.fix && me?.status === 'active') via.sendLocation({ ...this.self.fix, team: teamOf(me.role) });
    }
    this.changed();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private upChannels(): Channel[] {
    return this.channels.filter((c) => c.upKinds().length > 0);
  }

  private flush(id: string) {
    const e = this.outbox.get(id);
    if (!e) return;
    e.lastSent = this.localNow();
    if (this.isAuthority) return this.authorityProcess(e.intent, null);
    this.forwardedIntents.add(id);
    for (const c of this.upChannels()) c.sendIntent(e.intent);
  }

  private authorityProcess(intent: Intent, via: Channel | null) {
    const co = this.coordinator;
    if (!co) return;
    const r = co.submit(intent);
    if (!r.ok) {
      const rej: Rejection = { gameId: this.gameId, intentId: intent.id, to: intent.from, error: r.error };
      if (intent.from === this.playerId) this.handleRejection(rej);
      else for (const c of this.upChannels()) c.sendReject(rej);
      return;
    }
    if (r.duplicate) {
      // The sender missed the commit; replay it so their outbox clears.
      const seq = co.state.processed[intent.id];
      const ev = co.eventsAfter(seq - 1)?.[0];
      if (via && ev) via.sendEvent(ev, co.state, true);
      else if (via) via.sendSnapshot(co.state, intent.from);
      return;
    }
    const prev = this.state;
    this.replica.state = co.state;
    for (const c of this.channels) c.sendEvent(r.event!, co.state, true);
    this.afterStateChange(prev);
  }

  private handleRejection(r: Rejection) {
    const e = this.outbox.get(r.intentId);
    if (!e) return;
    this.outbox.delete(r.intentId);
    this.persist();
    if (!SILENT_TYPES.includes(e.intent.body.type)) this.notice('danger', r.error, false, 'light');
    if (e.intent.body.type === 'reportOutOfBounds') this.oobReported = false;
    this.changed();
  }

  private pruneOutbox() {
    const s = this.state;
    if (!s) return;
    let changed = false;
    for (const id of [...this.outbox.keys()]) {
      if (s.processed[id] !== undefined) {
        this.outbox.delete(id);
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  private syncAuthority() {
    const s = this.state;
    if (this.isAuthority && s) {
      if (!this.coordinator) {
        this.coordinator = new Coordinator(s, () => this.clock.now());
        if (!this.clock.synced) this.clock.setOffset(0, 0);
        for (const id of [...this.outbox.keys()]) this.flush(id);
      }
      if (s.phase !== 'lobby' && !this.clock.isFrozen) this.clock.freeze();
    } else if (this.coordinator) {
      this.coordinator = null;
    }
  }

  private askSync(c: Channel, force = false) {
    if (!c.upKinds().length) return;
    const now = this.localNow();
    if (!force && now - (this.lastSyncAsk.get(c) ?? 0) < SYNC_THROTTLE_MS) return;
    this.lastSyncAsk.set(c, now);
    c.requestSync(this.playerId, this.state?.seq ?? -1);
  }

  private maybePing(now: number) {
    if (this.isAuthority || this.clock.stratum === 0 || now - this.lastPing < PING_EVERY_MS) return;
    this.lastPing = now;
    for (const c of this.upChannels()) c.ping(this.playerId, this.o.newId(), now);
  }

  private afterStateChange(prev: GameState | null) {
    const next = this.state;
    if (!next) return;
    this.pruneOutbox();
    this.syncAuthority();
    this.diffNotices(prev, next);
    const meNow = next.players[this.playerId];
    const mePrev = prev?.players[this.playerId];
    if (mePrev?.status === 'active' && meNow && meNow.status !== 'active') this.stopSharing();
    if (meNow && mePrev && teamOf(meNow.role) !== teamOf(mePrev.role) && this.self.fix) {
      this.self = { ...this.self, fix: { ...this.self.fix, team: teamOf(meNow.role) } };
    }
    if (prev?.phase !== next.phase || meNow?.status !== 'active') {
      this.tracker.reset();
      this.oobReported = false;
    }
    this.persist();
    this.changed();
  }

  private evaluateBoundary(fix: SharedLocation) {
    const s = this.state;
    const me = this.me;
    if (!s || !me || me.status !== 'active' || s.phase !== 'running') {
      this.self = { ...this.self, boundary: null, graceRemainingMs: null };
      return;
    }
    const clock = gameClock(s, this.now());
    if (clock.phase !== 'active' && clock.phase !== 'headStart') {
      this.self = { ...this.self, boundary: null, graceRemainingMs: null };
      this.tracker.reset();
      return;
    }
    const check = checkBoundary(s.config, clock.radiusM, fix);
    const exempt = teamOf(me.role) === 'hunters' && !s.config.huntersEliminatedByBoundary;
    const t = this.tracker.update(s, fix, check);
    if (check.state !== this.lastBoundaryState) {
      if (check.state === 'warning' && this.lastBoundaryState === 'inside')
        this.notice('warning', check.zone ? `Approaching no-go zone: ${check.zone.label}` : 'You are approaching the boundary!', true, 'light');
      if (check.state === 'outside')
        this.notice(
          'danger',
          exempt
            ? 'You are outside the play area. Head back in!'
            : `Out of bounds! Get back within ${s.config.outOfBoundsGraceSec} seconds.`,
          true,
          'heavy',
        );
      if ((check.state === 'inside' || check.state === 'warning') && this.lastBoundaryState === 'outside')
        this.notice('success', 'Back in bounds.', true, 'light');
      this.lastBoundaryState = check.state;
    }
    this.self = { ...this.self, boundary: check, graceRemainingMs: exempt ? null : t.graceRemainingMs };
    if (t.evidence && !exempt && !this.oobReported) {
      this.oobReported = true;
      this.submit({ type: 'reportOutOfBounds', samples: t.evidence }, `oob:${this.playerId}:${t.evidence[0].ts}`);
    }
  }

  private timeChecks() {
    const s = this.state;
    if (!s || s.phase !== 'running') {
      this.lastLive = null;
      return;
    }
    const c = gameClock(s, this.now());
    const mode = MODES[s.config.mode];
    const me = this.me;
    const prev = this.lastLive;
    if (prev) {
      if (prev.phase === 'countdown' && (c.phase === 'headStart' || c.phase === 'active')) {
        if (c.phase === 'headStart') {
          this.notice('success', me && teamOf(me.role) === 'prey' ? 'GO! Find a hiding spot!' : `Head start! Wait for the ${mode.preyPlural} to hide.`, true, 'heavy');
        } else this.notice('success', 'GO!', true, 'heavy');
      }
      if (prev.phase === 'headStart' && c.phase === 'active')
        this.notice('warning', me && teamOf(me.role) === 'hunters' ? 'Head start over — go find them!' : `${mode.hunterPlural} have been released!`, true, 'heavy');
      if (!prev.shrinking && c.shrinking) this.notice('warning', 'The circle is getting smaller!', true, 'light');
    }
    const minuteWarned = (prev?.minuteWarned ?? false) || (c.phase === 'active' && c.remainingMs <= 60_000);
    if (minuteWarned && !prev?.minuteWarned && c.remainingMs > 0) this.notice('info', 'One minute left!', true, 'light');
    const finalWarned = (prev?.finalWarned ?? false) || (c.radiusM <= s.config.circle.finalRadiusM && c.elapsedMs > 0 && s.config.circle.shrinkSpeedMps > 0);
    if (finalWarned && !prev?.finalWarned && prev) this.notice('info', 'The circle has reached its final size.', false, 'none');
    this.lastLive = { phase: c.phase, shrinking: c.shrinking, minuteWarned, finalWarned };

    if (c.elapsedMs >= s.config.durationSec * 1000 && s.pause.since === null && (this.isAuthority || this.clock.synced)) {
      this.submit({ type: 'timeUp' }, `timeUp:${s.id}`);
    }
  }

  private diffNotices(prev: GameState | null, next: GameState) {
    if (!prev) return;
    const mode = MODES[next.config.mode];
    const meId = this.playerId;
    if (prev.phase === 'lobby' && next.phase === 'running')
      this.notice('info', `${mode.label} starts in ${next.config.countdownSec} seconds!`, true, 'light');
    for (const p of Object.values(next.players)) {
      const q = prev.players[p.id];
      if (!q) {
        if (next.phase === 'lobby' && p.id !== meId) this.notice('info', `${p.name} joined`, false, 'none');
        continue;
      }
      if (q.caughtAtElapsedMs === null && p.caughtAtElapsedMs !== null) {
        if (p.id === meId) {
          const text =
            p.eliminationReason === 'boundary'
              ? mode.convertsOnTag
                ? 'You left the play area and have been infected!'
                : 'You were eliminated for leaving the play area.'
              : mode.convertsOnTag
                ? `You have been infected! Chase the ${mode.preyPlural}.`
                : mode.mode === 'hideSeek'
                  ? 'You have been found.'
                  : 'You were tagged — you are out.';
          this.notice('danger', text, true, 'heavy');
        } else {
          this.notice(
            'warning',
            p.eliminationReason === 'boundary' ? `${p.name} was eliminated (out of bounds)` : mode.tagNotice(p.name),
            false,
            'light',
          );
        }
      }
      if (q.caughtAtElapsedMs !== null && p.caughtAtElapsedMs === null)
        this.notice('info', p.id === meId ? 'The host restored you to the game.' : `${p.name} was restored by the host.`, p.id === meId, 'light');
    }
    if (prev.pause.since === null && next.pause.since !== null)
      this.notice('danger', next.pause.emergency ? `EMERGENCY PAUSE${next.pause.reason ? `: ${next.pause.reason}` : ''} — stop where you are.` : 'Game paused.', true, 'heavy');
    if (prev.pause.since !== null && next.pause.since === null && next.phase === 'running')
      this.notice('success', 'Game resumed!', true, 'heavy');
    if (prev.phase !== 'ended' && next.phase === 'ended' && next.result)
      this.notice('success', winnerLabel(next.result), true, 'heavy');
    if (next.phase === 'running') {
      const prey = (st: GameState) => Object.values(st.players).filter((p) => p.status === 'active' && teamOf(p.role) === 'prey');
      const before = prey(prev).length;
      const after = prey(next);
      if (before > 1 && after.length === 1) {
        if (after[0].id === meId) this.notice('warning', `You are the last remaining ${mode.preyLabel}!`, true, 'heavy');
        else this.notice('info', `Only one ${mode.preyLabel} left!`, false, 'light');
      }
    }
    if (prev.hostId !== meId && next.hostId === meId && next.phase !== 'ended')
      this.notice('info', 'You are now the host.', true, 'light');
  }

  private notice(level: NoticeLevel, text: string, speak: boolean, vibrate: GameNotice['vibrate']) {
    this.o.onNotice?.({ id: this.o.newId(), level, text, speak, vibrate });
  }

  private persist() {
    this.o.persist?.(this.persisted());
  }

  private changed() {
    this.o.onChange?.();
  }
}

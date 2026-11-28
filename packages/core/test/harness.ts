import { Coordinator } from '../src/coordinator';
import type { LinkDriver, LinkListener } from '../src/mesh';
import { MeshChannel } from '../src/meshChannel';
import { createGame } from '../src/reducer';
import { GameSession, type Channel, type ChannelSink, type GameNotice } from '../src/session';
import { defaultConfig } from '../src/config';
import type { CommittedEvent, ConnectionKind, GameConfig, GameState, Intent, Rejection, SharedLocation } from '../src/types';

let idc = 0;
export const newId = () => `id${++idc}`;

/** Deterministic message bus: deliveries queue up and run on flush(). */
export class Net {
  t = 1_700_000_000_000;
  private q: (() => void)[] = [];
  enqueue(fn: () => void) {
    this.q.push(fn);
  }
  flush(max = 100_000) {
    let n = 0;
    while (this.q.length) {
      if (++n > max) throw new Error('network did not settle');
      this.q.shift()!();
    }
  }
  advance(ms: number, sessions: GameSession[] = []) {
    const step = 1000;
    for (let done = 0; done < ms; done += step) {
      this.t += Math.min(step, ms - done);
      for (const s of sessions) s.tick();
      this.flush();
    }
  }
}

/** An in-memory Bluetooth/LAN radio. Links are explicit so tests can build any topology. */
export class MemoryDriver implements LinkDriver {
  private listener: LinkListener | null = null;
  private links = new Map<string, MemoryDriver>();
  constructor(
    readonly net: Net,
    readonly nodeId: string,
    readonly kind: 'lan' | 'bluetooth' = 'bluetooth',
    readonly maxFrame = 1_000_000,
  ) {}
  link(other: MemoryDriver) {
    this.links.set(other.nodeId, other);
    other.links.set(this.nodeId, this);
    this.listener?.onPeersChanged();
    other.listener?.onPeersChanged();
  }
  unlink(other: MemoryDriver) {
    this.links.delete(other.nodeId);
    other.links.delete(this.nodeId);
    this.listener?.onPeersChanged();
    other.listener?.onPeersChanged();
  }
  peers() {
    return [...this.links.keys()];
  }
  send(peerId: string, data: string) {
    if (data.length > this.maxFrame) throw new Error(`frame too big: ${data.length}`);
    const peer = this.links.get(peerId);
    if (!peer) return;
    this.net.enqueue(() => peer.listener?.onData(this.nodeId, data));
  }
  setListener(l: LinkListener) {
    this.listener = l;
  }
  async start() {}
  async stop() {}
}

/** Stand-in for Firebase: an authority (cloud mode) or a relay to the host (host mode). */
export class FakeCloud {
  coordinator: Coordinator | null = null;
  stored: GameState | null = null;
  channels: CloudChannel[] = [];
  constructor(readonly net: Net) {}
  host(state: GameState) {
    this.stored = state;
    if (state.coordination === 'cloud') this.coordinator = new Coordinator(state, () => this.net.t);
  }
  online(): CloudChannel[] {
    return this.channels.filter((c) => c.online);
  }
  submit(i: Intent, from: CloudChannel) {
    const s = this.stored;
    if (!s) return;
    if (this.coordinator) {
      const r = this.coordinator.submit(i);
      this.stored = this.coordinator.state;
      if (!r.ok) {
        const rej: Rejection = { gameId: s.id, intentId: i.id, to: i.from, error: r.error };
        for (const c of this.online()) this.net.enqueue(() => c.sink?.onReject(rej, c));
      } else if (r.event) {
        const ev = r.event;
        const st = this.stored;
        for (const c of this.online()) this.net.enqueue(() => c.sink?.onEvent(ev, c));
        void st;
      } else {
        const st = this.stored;
        this.net.enqueue(() => from.sink?.onSnapshot(st, from));
      }
      return;
    }
    // host mode: relay to the host's device
    for (const c of this.online()) if (c.playerId === s.hostId) this.net.enqueue(() => c.sink?.onIntent(i, c));
  }
}

export class CloudChannel implements Channel {
  readonly name = 'cloud';
  sink: ChannelSink | null = null;
  online = true;
  constructor(
    readonly cloud: FakeCloud,
    readonly playerId: string,
    private readonly localNow: () => number,
  ) {
    cloud.channels.push(this);
  }
  setOnline(v: boolean) {
    this.online = v;
    this.cloud.net.enqueue(() => this.sink?.onLinkChanged(this));
    if (v) this.clockSample();
  }
  /** Round trip measured on the phone's own (skewed) clock against server time. */
  private clockSample() {
    const t0 = this.localNow() - 40;
    const server = this.cloud.net.t;
    this.cloud.net.enqueue(() => this.sink?.onClockSample(t0, server, this.localNow() + 40, 0, this));
  }
  upKinds(): ConnectionKind[] {
    return this.online ? ['online'] : [];
  }
  attach(s: ChannelSink) {
    this.sink = s;
  }
  async start() {
    if (this.online) this.clockSample();
  }
  async stop() {}
  sendIntent(i: Intent) {
    if (this.online) this.cloud.net.enqueue(() => this.cloud.submit(i, this));
  }
  sendEvent(e: CommittedEvent, state: GameState, asAuthority: boolean) {
    if (!this.online || !asAuthority || this.cloud.coordinator) return;
    if (this.cloud.stored && state.seq <= this.cloud.stored.seq) return;
    this.cloud.stored = state;
    for (const c of this.cloud.online()) if (c !== this) this.cloud.net.enqueue(() => c.sink?.onEvent(e, c));
  }
  sendSnapshot() {}
  sendReject(r: Rejection) {
    if (!this.online) return;
    for (const c of this.cloud.online()) if (c !== this && c.playerId === r.to) this.cloud.net.enqueue(() => c.sink?.onReject(r, c));
  }
  sendLocation(l: SharedLocation) {
    if (!this.online || l.playerId !== this.playerId) return;
    for (const c of this.cloud.online()) if (c !== this) this.cloud.net.enqueue(() => c.sink?.onLocation(l, c));
  }
  removeLocation(pid: string) {
    if (!this.online || pid !== this.playerId) return;
    for (const c of this.cloud.online()) if (c !== this) this.cloud.net.enqueue(() => c.sink?.onLocationRemoved(pid, c));
  }
  requestSync() {
    const s = this.cloud.stored;
    if (this.online && s) this.cloud.net.enqueue(() => this.sink?.onSnapshot(s, this));
  }
  ping() {}
  pong() {}
}

export interface Phone {
  id: string;
  session: GameSession;
  radio: MemoryDriver;
  lan: MemoryDriver;
  cloud: CloudChannel | null;
  notices: GameNotice[];
  skew: number;
}

export function makePhone(
  net: Net,
  gameId: string,
  id: string,
  opts: { cloud?: FakeCloud; initial?: GameState | null; skew?: number; maxFrame?: number; online?: boolean } = {},
): Phone {
  const skew = opts.skew ?? 0;
  const localNow = () => net.t + skew;
  const radio = new MemoryDriver(net, id, 'bluetooth', opts.maxFrame);
  const lan = new MemoryDriver(net, id, 'lan');
  const mesh = new MeshChannel([radio, lan], { nodeId: id, gameId, newId, localNow });
  const cloud = opts.cloud ? new CloudChannel(opts.cloud, id, localNow) : null;
  if (cloud && opts.online === false) cloud.online = false;
  const notices: GameNotice[] = [];
  const session = new GameSession({
    gameId,
    playerId: id,
    channels: cloud ? [cloud, mesh] : [mesh],
    newId,
    localNow,
    initialState: opts.initial ?? null,
    onNotice: (n) => notices.push(n),
  });
  return { id, session, radio, lan, cloud, notices, skew };
}

export const CENTER = { lat: 47.6205, lng: -122.3493 };

export function hostGame(net: Net, cfg: Partial<GameConfig> = {}, coordination: 'cloud' | 'host' = 'host'): GameState {
  const config = { ...defaultConfig(CENTER, cfg.mode ?? 'classic'), countdownSec: 5, ...cfg };
  return createGame({
    id: 'game1',
    code: 'ABCDEF',
    host: { id: 'host', name: 'Host', color: '#000', avatarUrl: null },
    config,
    coordination,
    now: net.t,
  });
}

export function join(p: Phone, name = p.id) {
  p.session.submit({ type: 'join', name, color: '#123456', avatarUrl: null });
}

export function snapshotsEqual(phones: Phone[]) {
  const states = phones.map((p) => JSON.stringify(p.session.state));
  return states.every((s) => s === states[0]);
}

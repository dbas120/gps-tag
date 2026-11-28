import { MeshRouter, type LinkDriver } from './mesh';
import type { WireMessage } from './protocol';
import type { Channel, ChannelSink } from './session';
import type { CommittedEvent, ConnectionKind, GameState, Intent, Rejection, SharedLocation } from './types';

/** Adapts the local relay mesh (LAN + Bluetooth links) to the session's Channel interface. */
export class MeshChannel implements Channel {
  readonly name = 'mesh';
  private sink: ChannelSink | null = null;
  private router: MeshRouter;
  private wasUp = false;

  constructor(
    private readonly drivers: LinkDriver[],
    private readonly opts: { nodeId: string; gameId: string; newId: () => string; localNow?: () => number; ttl?: number },
  ) {
    this.router = new MeshRouter(drivers, {
      nodeId: opts.nodeId,
      gameId: opts.gameId,
      newId: opts.newId,
      defaultTtl: opts.ttl,
      now: opts.localNow,
      onMessage: (m) => this.deliver(m),
      onPeersChanged: () => {
        const up = this.upKinds().length > 0;
        if (up !== this.wasUp || up) {
          this.wasUp = up;
          this.sink?.onLinkChanged(this);
        }
      },
    });
  }

  upKinds(): ConnectionKind[] {
    const kinds: ConnectionKind[] = [];
    if (this.drivers.some((d) => d.kind === 'lan' && d.peers().length)) kinds.push('lan');
    if (this.drivers.some((d) => d.kind === 'bluetooth' && d.peers().length)) kinds.push('bluetooth');
    return kinds;
  }

  attach(sink: ChannelSink): void {
    this.sink = sink;
  }

  start(): Promise<void> {
    return this.router.start();
  }

  stop(): Promise<void> {
    return this.router.stop();
  }

  sendIntent(intent: Intent): void {
    this.router.broadcast({ k: 'intent', intent });
  }
  sendEvent(event: CommittedEvent): void {
    this.router.broadcast({ k: 'event', event });
  }
  sendSnapshot(state: GameState, to: string | null): void {
    this.router.broadcast({ k: 'snapshot', state, to });
  }
  sendReject(rejection: Rejection): void {
    this.router.broadcast({ k: 'reject', rejection });
  }
  sendLocation(loc: SharedLocation): void {
    this.router.broadcast({ k: 'loc', loc });
  }
  removeLocation(playerId: string): void {
    this.router.broadcast({ k: 'unloc', playerId });
  }
  requestSync(from: string, afterSeq: number): void {
    this.router.broadcast({ k: 'sync', from, afterSeq });
  }
  ping(from: string, id: string, t0: number): void {
    this.router.broadcast({ k: 'ping', from, id, t0 });
  }
  pong(to: string, id: string, t0: number, ts: number, stratum: number): void {
    this.router.broadcast({ k: 'pong', to, id, t0, ts, stratum });
  }

  private deliver(m: WireMessage) {
    const s = this.sink;
    if (!s) return;
    const me = this.opts.nodeId;
    switch (m.k) {
      case 'intent':
        return s.onIntent(m.intent, this);
      case 'event':
        return s.onEvent(m.event, this);
      case 'snapshot':
        if (m.to === null || m.to === me) s.onSnapshot(m.state, this);
        return;
      case 'reject':
        return s.onReject(m.rejection, this);
      case 'loc':
        return s.onLocation(m.loc, this);
      case 'unloc':
        return s.onLocationRemoved(m.playerId, this);
      case 'sync':
        return s.onSyncRequest(m.from, m.afterSeq, this);
      case 'ping':
        return s.onPing(m.from, m.id, m.t0, this);
      case 'pong':
        if (m.to === me) s.onClockSample(m.t0, m.ts, (this.opts.localNow ?? Date.now)(), m.stratum, this);
        return;
    }
  }
}

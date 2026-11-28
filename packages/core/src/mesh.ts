import { isEnvelope, isFragment, type Envelope, type Fragment, type WireMessage } from './protocol';

/** A physical local link: LAN (TCP) or Bluetooth / Wi-Fi Direct (Nearby / Multipeer). */
export interface LinkDriver {
  readonly kind: 'lan' | 'bluetooth';
  /** Largest string this link can carry in one send. */
  readonly maxFrame: number;
  peers(): string[];
  send(peerId: string, data: string): void;
  setListener(l: LinkListener): void;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface LinkListener {
  onData(peerId: string, data: string): void;
  onPeersChanged(): void;
}

export interface MeshOptions {
  nodeId: string;
  gameId: string;
  newId: () => string;
  defaultTtl?: number;
  onMessage: (m: WireMessage, origin: string) => void;
  onPeersChanged?: () => void;
  now?: () => number;
}

/**
 * Flooding relay across every local link. Each phone forwards what it hears to its other
 * neighbours (bounded by TTL and de-duplicated by message id), so a group spread across a park
 * stays connected even when no single phone can reach the host directly.
 */
export class MeshRouter {
  private seen = new Map<string, number>();
  private partial = new Map<string, { n: number; parts: (string | undefined)[]; got: number; at: number }>();
  private readonly ttl: number;
  private readonly now: () => number;

  constructor(
    private readonly drivers: LinkDriver[],
    private readonly opts: MeshOptions,
  ) {
    // Each phone forwards a message at most once (de-duplicated by id), so a generous hop
    // limit costs no extra traffic — it only lets messages cross a park-wide mesh.
    this.ttl = opts.defaultTtl ?? 12;
    this.now = opts.now ?? Date.now;
    for (const d of drivers) {
      d.setListener({
        onData: (peer, data) => this.receive(d, peer, data),
        onPeersChanged: () => this.opts.onPeersChanged?.(),
      });
    }
  }

  async start(): Promise<void> {
    await Promise.all(this.drivers.map((d) => d.start().catch(() => undefined)));
  }

  async stop(): Promise<void> {
    await Promise.all(this.drivers.map((d) => d.stop().catch(() => undefined)));
  }

  peerCount(kind?: 'lan' | 'bluetooth'): number {
    return this.drivers.filter((d) => !kind || d.kind === kind).reduce((n, d) => n + d.peers().length, 0);
  }

  broadcast(m: WireMessage, ttl = this.ttl): void {
    const env: Envelope = { v: 1, id: this.opts.newId(), g: this.opts.gameId, o: this.opts.nodeId, ttl, m };
    this.markSeen(env.id);
    this.forward(env, null, null);
  }

  private receive(driver: LinkDriver, peer: string, data: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (isFragment(parsed)) {
      const whole = this.reassemble(parsed);
      if (!whole) return;
      try {
        parsed = JSON.parse(whole);
      } catch {
        return;
      }
    }
    if (!isEnvelope(parsed) || parsed.g !== this.opts.gameId) return;
    if (this.seen.has(parsed.id)) return;
    this.markSeen(parsed.id);
    if (parsed.o !== this.opts.nodeId) this.opts.onMessage(parsed.m, parsed.o);
    if (parsed.ttl > 1) this.forward({ ...parsed, ttl: parsed.ttl - 1 }, driver, peer);
  }

  private forward(env: Envelope, fromDriver: LinkDriver | null, fromPeer: string | null) {
    const data = JSON.stringify(env);
    for (const d of this.drivers) {
      const frames = data.length <= d.maxFrame ? [data] : this.fragment(env.id, data, d.maxFrame);
      for (const p of d.peers()) {
        if (d === fromDriver && p === fromPeer) continue;
        for (const f of frames) {
          try {
            d.send(p, f);
          } catch {
            /* link dropped mid-send; mesh redundancy and outbox retries cover it */
          }
        }
      }
    }
  }

  private fragment(id: string, data: string, maxFrame: number): string[] {
    // JSON-escaping a slice can at most double it (plus a split surrogate at either end).
    const overhead = 80 + id.length + 16;
    const size = Math.max(32, Math.floor((maxFrame - overhead) / 2));
    const n = Math.ceil(data.length / size);
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const f: Fragment = { v: 1, frag: id, i, n, d: data.slice(i * size, (i + 1) * size) };
      out.push(JSON.stringify(f));
    }
    return out;
  }

  private reassemble(f: Fragment): string | null {
    if (this.seen.has(f.frag) || f.n > 4096 || f.i < 0 || f.i >= f.n) return null;
    let p = this.partial.get(f.frag);
    if (!p) {
      p = { n: f.n, parts: new Array(f.n), got: 0, at: this.now() };
      this.partial.set(f.frag, p);
      this.gcPartial();
    }
    if (p.parts[f.i] === undefined) {
      p.parts[f.i] = f.d;
      p.got++;
    }
    if (p.got < p.n) return null;
    this.partial.delete(f.frag);
    return p.parts.join('');
  }

  private gcPartial() {
    const cutoff = this.now() - 30_000;
    for (const [k, v] of this.partial) if (v.at < cutoff) this.partial.delete(k);
  }

  private markSeen(id: string) {
    this.seen.set(id, this.now());
    if (this.seen.size > 5000) {
      const drop = this.seen.size - 4000;
      let i = 0;
      for (const k of this.seen.keys()) {
        if (i++ >= drop) break;
        this.seen.delete(k);
      }
    }
  }
}

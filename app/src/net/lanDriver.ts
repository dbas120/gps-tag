import TcpSocket from 'react-native-tcp-socket';
import Zeroconf, { type Service } from 'react-native-zeroconf';
import type { LinkDriver, LinkListener } from '@gpstag/core';
import { extra } from '@/lib/env';

type Socket = ReturnType<typeof TcpSocket.createConnection>;

/**
 * Local Wi-Fi link (no internet needed). Every phone runs a small TCP server and advertises it
 * with Bonjour/mDNS; phones in the same game find each other and connect (the lower id dials, so
 * each pair has one socket). Messages are newline-delimited JSON. Works between iOS and Android.
 */
export class LanDriver implements LinkDriver {
  readonly kind = 'lan' as const;
  readonly maxFrame = 1_000_000;
  private listener: LinkListener | null = null;
  private server: ReturnType<typeof TcpSocket.createServer> | null = null;
  private zc: Zeroconf | null = null;
  private sockets = new Map<string, Socket>();
  private dialing = new Set<string>();
  private port = 0;

  constructor(
    private readonly nodeId: string,
    private readonly code: string,
    private readonly meta: { gameName: string; playerName: string },
  ) {}

  peers(): string[] {
    return [...this.sockets.keys()];
  }

  send(peerId: string, data: string): void {
    this.sockets.get(peerId)?.write(data + '\n');
  }

  setListener(l: LinkListener): void {
    this.listener = l;
  }

  async start(): Promise<void> {
    this.server = TcpSocket.createServer((socket) => this.adopt(socket as unknown as Socket, null));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen({ port: 0, host: '0.0.0.0' }, () => resolve());
    });
    this.port = this.server.address()?.port ?? 0;

    this.zc = new Zeroconf();
    this.zc.on('resolved', (s: Service) => this.onService(s));
    this.zc.on('error', () => undefined);
    this.zc.publishService(extra.lanService, 'tcp', 'local.', `GT-${this.code}-${this.nodeId.slice(0, 8)}`, this.port, {
      c: this.code,
      n: this.nodeId,
      g: this.meta.gameName.slice(0, 40),
      p: this.meta.playerName.slice(0, 24),
    });
    this.zc.scan(extra.lanService, 'tcp', 'local.');
  }

  async stop(): Promise<void> {
    try {
      this.zc?.stop();
      this.zc?.unpublishService(`GT-${this.code}-${this.nodeId.slice(0, 8)}`);
      this.zc?.removeDeviceListeners();
    } catch {
      /* ignore */
    }
    for (const s of this.sockets.values()) s.destroy();
    this.sockets.clear();
    this.server?.close();
    this.server = null;
  }

  private onService(s: Service) {
    const peer = s.txt?.n;
    if (s.txt?.c !== this.code || !peer || peer === this.nodeId) return;
    if (this.sockets.has(peer) || this.dialing.has(peer) || this.nodeId > peer) return;
    const host = s.ipv4?.[0] ?? s.addresses?.[0] ?? s.host;
    if (!host) return;
    this.dialing.add(peer);
    const socket = TcpSocket.createConnection({ host, port: s.port }, () => {
      socket.write(JSON.stringify({ hello: this.nodeId, code: this.code }) + '\n');
    }) as unknown as Socket;
    this.adopt(socket, peer);
    setTimeout(() => this.dialing.delete(peer), 10_000);
  }

  private adopt(socket: Socket, knownPeer: string | null) {
    let peer = knownPeer;
    let buf = '';
    socket.setEncoding('utf8');
    if (knownPeer) this.register(knownPeer, socket);
    socket.on('data', (chunk: string | { toString(enc: 'utf8'): string }) => {
      buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line) continue;
        if (!peer) {
          try {
            const h = JSON.parse(line) as { hello?: string; code?: string };
            if (h.hello && h.code === this.code) {
              peer = h.hello;
              this.register(peer, socket);
            } else socket.destroy();
          } catch {
            socket.destroy();
          }
          continue;
        }
        this.listener?.onData(peer, line);
      }
      if (buf.length > 4_000_000) socket.destroy();
    });
    const drop = () => {
      if (peer && this.sockets.get(peer) === socket) {
        this.sockets.delete(peer);
        this.listener?.onPeersChanged();
      }
    };
    socket.on('close', drop);
    socket.on('error', drop);
  }

  private register(peer: string, socket: Socket) {
    const old = this.sockets.get(peer);
    if (old && old !== socket) old.destroy();
    this.sockets.set(peer, socket);
    this.dialing.delete(peer);
    this.listener?.onPeersChanged();
  }
}

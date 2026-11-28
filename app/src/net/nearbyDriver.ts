import {
  acceptConnection,
  disconnect,
  onConnected,
  onDisconnected,
  onInvitationReceived,
  onPeerFound,
  onPeerLost,
  onTextReceived,
  rejectConnection,
  requestConnection,
  sendText,
  startAdvertise,
  startDiscovery,
  stopAdvertise,
  stopDiscovery,
  Strategy,
  type Unsubscribe,
} from 'expo-nearby-connections';
import type { LinkDriver, LinkListener } from '@gpstag/core';
import { requestNearbyPermissions } from './permissions';

export const NEARBY_PREFIX = 'GT';

export function nearbyName(code: string, tag: string) {
  // iOS Multipeer display names are limited to 63 bytes.
  return `${NEARBY_PREFIX}|${code}|${tag}`;
}

export function parseNearbyName(name: string): { code: string; tag: string } | null {
  const [p, code, tag] = name.split('|');
  return p === NEARBY_PREFIX && code && tag ? { code, tag } : null;
}

/**
 * Device-to-device link with no network at all: Google Nearby Connections on Android (Bluetooth,
 * BLE and Wi-Fi Direct, chosen automatically) and Multipeer Connectivity on iOS. Uses the cluster
 * strategy so every phone can link to several neighbours, and the mesh router relays beyond that.
 * Note: these stacks do not interoperate between Android and iOS — mixed groups use local Wi-Fi.
 */
export class NearbyDriver implements LinkDriver {
  readonly kind = 'bluetooth' as const;
  readonly maxFrame = 12_000;
  private listener: LinkListener | null = null;
  private connected = new Set<string>();
  private subs: Unsubscribe[] = [];
  private tag: string;

  constructor(
    nodeId: string,
    private readonly code: string,
  ) {
    this.tag = nodeId.replace(/-/g, '').slice(0, 12);
  }

  peers(): string[] {
    return [...this.connected];
  }

  send(peerId: string, data: string): void {
    sendText(peerId, data).catch(() => undefined);
  }

  setListener(l: LinkListener): void {
    this.listener = l;
  }

  async start(): Promise<void> {
    if (!(await requestNearbyPermissions())) return;
    const name = nearbyName(this.code, this.tag);
    this.subs.push(
      onPeerFound(({ peerId, name: n }) => {
        const info = parseNearbyName(n);
        // Only the lexicographically smaller tag dials, so each pair connects once.
        if (info?.code === this.code && info.tag > this.tag && !this.connected.has(peerId)) {
          requestConnection(peerId).catch(() => undefined);
        }
      }),
      onPeerLost(({ peerId }) => this.drop(peerId)),
      onInvitationReceived(({ peerId, name: n }) => {
        const info = parseNearbyName(n);
        (info?.code === this.code ? acceptConnection(peerId) : rejectConnection(peerId)).catch(() => undefined);
      }),
      onConnected(({ peerId }) => {
        this.connected.add(peerId);
        this.listener?.onPeersChanged();
      }),
      onDisconnected(({ peerId }) => this.drop(peerId)),
      onTextReceived(({ peerId, text }) => this.listener?.onData(peerId, text)),
    );
    await startAdvertise(name, Strategy.P2P_CLUSTER).catch(() => undefined);
    await startDiscovery(name, Strategy.P2P_CLUSTER).catch(() => undefined);
  }

  async stop(): Promise<void> {
    for (const u of this.subs) u();
    this.subs = [];
    await Promise.allSettled([stopAdvertise(), stopDiscovery(), disconnect()]);
    this.connected.clear();
  }

  private drop(peerId: string) {
    if (this.connected.delete(peerId)) this.listener?.onPeersChanged();
  }
}

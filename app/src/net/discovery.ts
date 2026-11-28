import Zeroconf, { type Service } from 'react-native-zeroconf';
import { onPeerFound, onPeerLost, startDiscovery, stopDiscovery, Strategy } from 'expo-nearby-connections';
import { extra } from '@/lib/env';
import { parseNearbyName } from './nearbyDriver';
import { requestNearbyPermissions } from './permissions';

export interface NearbyGame {
  code: string;
  gameName: string | null;
  hostName: string | null;
  via: 'lan' | 'bluetooth';
}

/** Lists offline games being played nearby (same Wi-Fi or Bluetooth range) for the join screen. */
export function discoverNearbyGames(onChange: (games: NearbyGame[]) => void): () => void {
  const games = new Map<string, NearbyGame>();
  const nearbyPeers = new Map<string, string>();
  const emit = () => onChange([...games.values()]);

  const zc = new Zeroconf();
  zc.on('resolved', (s: Service) => {
    const code = s.txt?.c;
    if (!code) return;
    const prev = games.get(code);
    games.set(code, { code, gameName: s.txt.g ?? prev?.gameName ?? null, hostName: s.txt.p ?? prev?.hostName ?? null, via: 'lan' });
    emit();
  });
  zc.on('error', () => undefined);
  zc.scan(extra.lanService, 'tcp', 'local.');

  const subs: (() => void)[] = [];
  void requestNearbyPermissions().then((ok) => {
    if (!ok) return;
    subs.push(
      onPeerFound(({ peerId, name }) => {
        const info = parseNearbyName(name);
        if (!info) return;
        nearbyPeers.set(peerId, info.code);
        if (!games.has(info.code)) games.set(info.code, { code: info.code, gameName: null, hostName: null, via: 'bluetooth' });
        emit();
      }),
      onPeerLost(({ peerId }) => {
        const code = nearbyPeers.get(peerId);
        nearbyPeers.delete(peerId);
        if (code && games.get(code)?.via === 'bluetooth' && ![...nearbyPeers.values()].includes(code)) {
          games.delete(code);
          emit();
        }
      }),
    );
    startDiscovery('GT|scan|join', Strategy.P2P_CLUSTER).catch(() => undefined);
  });

  return () => {
    try {
      zc.stop();
      zc.removeDeviceListeners();
    } catch {
      /* ignore */
    }
    for (const u of subs) u();
    stopDiscovery().catch(() => undefined);
  };
}

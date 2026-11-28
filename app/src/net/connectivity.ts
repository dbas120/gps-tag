import * as Network from 'expo-network';

type Listener = (online: boolean) => void;
let online = false;
const listeners = new Set<Listener>();
let started = false;

function apply(state: { isConnected?: boolean; isInternetReachable?: boolean }) {
  const next = !!state.isConnected && state.isInternetReachable !== false;
  if (next === online) return;
  online = next;
  for (const l of listeners) l(online);
}

/** Watches the OS network state so channels can switch without the player doing anything. */
export function watchInternet(l: Listener): () => void {
  if (!started) {
    started = true;
    Network.getNetworkStateAsync().then(apply).catch(() => undefined);
    Network.addNetworkStateListener(apply);
  }
  listeners.add(l);
  l(online);
  return () => listeners.delete(l);
}

export const hasInternet = () => online;

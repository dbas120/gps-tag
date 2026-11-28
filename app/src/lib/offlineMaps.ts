import Mapbox from '@rnmapbox/maps';
import { circleBounds, type LatLng } from '@gpstag/core';
import { create } from 'zustand';
import { MAP_STYLES } from './theme';

export interface PackInfo {
  name: string;
  label: string;
  createdAt: number;
  center: LatLng | null;
  radiusM: number | null;
  percentage: number;
  sizeBytes: number;
  state: 'active' | 'complete' | 'inactive' | 'invalid' | 'unknown';
}

interface PackStore {
  packs: PackInfo[];
  errors: Record<string, string>;
  refresh(): Promise<void>;
  download(label: string, center: LatLng, radiusM: number): Promise<void>;
  remove(name: string): Promise<void>;
}

const STATES = ['inactive', 'active', 'complete'] as const;

/**
 * Downloads use Mapbox's offline packs, which the Mapbox terms permit for mobile SDKs. A pack
 * stores the vector tiles (streets, paths, parks, buildings, terrain, labels) for the
 * light and dark styles so the game map works with no signal at all.
 */
export const useOfflineMaps = create<PackStore>((set, get) => ({
  packs: [],
  errors: {},
  async refresh() {
    try {
      const packs = await Mapbox.offlineManager.getPacks();
      const infos = await Promise.all(
        packs.map(async (p): Promise<PackInfo> => {
          const st = await p.status().catch(() => null);
          const md = (p.metadata ?? {}) as { label?: string; createdAt?: number; center?: LatLng; radiusM?: number };
          return {
            name: p.name,
            label: md.label ?? p.name,
            createdAt: md.createdAt ?? 0,
            center: md.center ?? null,
            radiusM: md.radiusM ?? null,
            percentage: st?.percentage ?? 0,
            sizeBytes: st?.completedResourceSize ?? 0,
            state: st ? (STATES[st.state] ?? 'unknown') : 'unknown',
          };
        }),
      );
      set({ packs: infos.sort((a, b) => b.createdAt - a.createdAt) });
    } catch {
      set({ packs: [] });
    }
  },
  async download(label, center, radiusM) {
    const bounds = circleBounds(center, radiusM * 1.15);
    const stamp = Date.now();
    const styles = [MAP_STYLES.streets.light, MAP_STYLES.streets.dark, MAP_STYLES.outdoors.light];
    for (const [i, styleURL] of styles.entries()) {
      const name = `area-${stamp}-${i}`;
      await Mapbox.offlineManager.createPack(
        {
          name,
          styleURL,
          bounds: [bounds[1], bounds[0]],
          minZoom: 11,
          maxZoom: 18,
          metadata: { label, createdAt: stamp, center, radiusM, style: styleURL, group: stamp },
        },
        (_pack, status) => {
          set({
            packs: get().packs.map((p) =>
              p.name === name ? { ...p, percentage: status.percentage ?? p.percentage, state: status.state, sizeBytes: 'completedResourceSize' in status ? status.completedResourceSize : p.sizeBytes } : p,
            ),
          });
        },
        (_pack, err) => set({ errors: { ...get().errors, [name]: err.message } }),
      );
      set({
        packs: [
          { name, label, createdAt: stamp, center, radiusM, percentage: 0, sizeBytes: 0, state: 'active' },
          ...get().packs.filter((p) => p.name !== name),
        ],
      });
    }
  },
  async remove(name) {
    await Mapbox.offlineManager.deletePack(name).catch(() => undefined);
    await get().refresh();
  },
}));

/** Groups the per-style packs of one download into a single row. */
export function groupPacks(packs: PackInfo[]) {
  const groups = new Map<string, PackInfo[]>();
  for (const p of packs) {
    const key = `${p.label}|${p.createdAt}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()].map((ps) => ({
    key: `${ps[0].label}|${ps[0].createdAt}`,
    label: ps[0].label,
    createdAt: ps[0].createdAt,
    center: ps[0].center,
    radiusM: ps[0].radiusM,
    percentage: ps.reduce((a, p) => a + p.percentage, 0) / ps.length,
    sizeBytes: ps.reduce((a, p) => a + p.sizeBytes, 0),
    complete: ps.every((p) => p.state === 'complete'),
    names: ps.map((p) => p.name),
  }));
}

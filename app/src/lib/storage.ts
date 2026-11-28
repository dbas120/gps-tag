import Storage from 'expo-sqlite/kv-store';

/** Small JSON key-value persistence on top of expo-sqlite (survives app restarts and crashes). */
export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = Storage.getItemSync(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  try {
    Storage.setItemSync(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable; game continues in memory */
  }
}

export function removeKey(key: string): void {
  try {
    Storage.removeItemSync(key);
  } catch {
    /* ignore */
  }
}

let pending: Record<string, unknown> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

/** Coalesces frequent writes (game state on every event) into one write per 500 ms. */
export function saveJSONDebounced(key: string, value: unknown): void {
  pending[key] = value;
  if (timer) return;
  timer = setTimeout(() => {
    const batch = pending;
    pending = {};
    timer = null;
    for (const [k, v] of Object.entries(batch)) saveJSON(k, v);
  }, 500);
}

export { Storage };

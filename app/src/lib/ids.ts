import { randomUUID } from 'expo-crypto';
import { makeJoinCode } from '@gpstag/core';
import { loadJSON, saveJSON } from './storage';

export const newId = (): string => randomUUID();

const random = () => {
  const b = new Uint32Array(1);
  globalThis.crypto?.getRandomValues?.(b);
  return b[0] ? b[0] / 2 ** 32 : Math.random();
};

export const newJoinCode = () => makeJoinCode(random);
export const randomSeed = () => Math.floor(random() * 2 ** 31);

/** Offline games derive their id from the join code, so knowing the code is enough to join. */
export const offlineGameId = (code: string) => `off-${code}`;

/** Stable per-install id used when no Firebase account is available. */
export function deviceId(): string {
  let id = loadJSON<string | null>('deviceId', null);
  if (!id) {
    id = newId();
    saveJSON('deviceId', id);
  }
  return id;
}

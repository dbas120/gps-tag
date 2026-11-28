import { distanceM } from './geo';
import type { LocationSample } from './types';

/** Sustained on-foot speeds above this are treated as suspicious (≈ 43 km/h). */
export const MAX_PLAUSIBLE_SPEED_MPS = 12;

export interface PlausibilityResult {
  suspicious: boolean;
  reason: string | null;
  impliedSpeedMps: number | null;
}

/**
 * Flags fixes that look manipulated: OS-reported mock locations, or jumps implying impossible
 * speed. Only flags — the host decides; we never eliminate anyone automatically on this.
 */
export function assessFix(prev: LocationSample | null, next: LocationSample, mocked = false): PlausibilityResult {
  if (mocked) return { suspicious: true, reason: 'Mock location provider', impliedSpeedMps: null };
  if (!prev || next.ts <= prev.ts) return { suspicious: false, reason: null, impliedSpeedMps: null };
  const dt = (next.ts - prev.ts) / 1000;
  const d = Math.max(0, distanceM(prev, next) - prev.accuracy - next.accuracy);
  const v = d / dt;
  if (dt >= 1 && v > MAX_PLAUSIBLE_SPEED_MPS) return { suspicious: true, reason: `Moved ${Math.round(v)} m/s`, impliedSpeedMps: v };
  return { suspicious: false, reason: null, impliedSpeedMps: v };
}

export interface TrackingProfile {
  timeIntervalMs: number;
  distanceIntervalM: number;
  highAccuracy: boolean;
}

/**
 * Battery-aware GPS cadence. Moving players and anyone near the edge get fast fixes; idle
 * hiders and low batteries back off.
 */
export function trackingProfile(input: {
  speedMps: number | null;
  batteryLevel: number | null;
  lowPowerMode: boolean;
  nearBoundary: boolean;
  inGame: boolean;
}): TrackingProfile {
  if (!input.inGame) return { timeIntervalMs: 15_000, distanceIntervalM: 20, highAccuracy: false };
  let interval = (input.speedMps ?? 0) > 1.5 ? 2_000 : (input.speedMps ?? 0) > 0.4 ? 4_000 : 8_000;
  if (input.nearBoundary) interval = Math.min(interval, 2_000);
  const low = input.lowPowerMode || (input.batteryLevel !== null && input.batteryLevel < 0.2);
  if (low && !input.nearBoundary) interval *= 2;
  return { timeIntervalMs: interval, distanceIntervalM: interval <= 2_000 ? 2 : 5, highAccuracy: !low || input.nearBoundary };
}

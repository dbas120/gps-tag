import { radiusAt, elapsedAt } from './clock';
import { distanceM } from './geo';
import type { ExclusionZone, GameConfig, GameState, LocationSample } from './types';

export type BoundaryState = 'inside' | 'warning' | 'uncertain' | 'outside' | 'poorGps';

export interface BoundaryCheck {
  state: BoundaryState;
  radiusM: number;
  distanceToCenterM: number;
  /** Positive = metres inside the edge; negative = metres outside. */
  marginM: number;
  zone: ExclusionZone | null;
}

/**
 * Classifies a fix against the circle and no-go zones. A fix only counts as `outside` when the
 * whole accuracy disc is out of bounds, so GPS noise never eliminates anyone on its own.
 */
export function checkBoundary(cfg: GameConfig, radiusM: number, s: LocationSample): BoundaryCheck {
  const d = distanceM(cfg.circle.center, s);
  const margin = radiusM - d;
  const base = { radiusM, distanceToCenterM: d, marginM: margin, zone: null as ExclusionZone | null };
  if (!(s.accuracy <= cfg.gpsMaxAccuracyM)) return { ...base, state: 'poorGps' };

  if (d - s.accuracy > radiusM) return { ...base, state: 'outside' };
  for (const z of cfg.exclusionZones) {
    const dz = distanceM(z.center, s);
    if (dz + s.accuracy < z.radiusM) return { ...base, zone: z, state: 'outside' };
    if (dz < z.radiusM + cfg.boundaryWarningM) return { ...base, zone: z, state: dz < z.radiusM ? 'uncertain' : 'warning' };
  }
  if (d > radiusM) return { ...base, state: 'uncertain' };
  if (margin < cfg.boundaryWarningM) return { ...base, state: 'warning' };
  return { ...base, state: 'inside' };
}

export const OOB_MAX_GAP_MS = 15_000;
export const OOB_MAX_STALENESS_MS = 30_000;
export const OOB_TOLERANCE_MS = 1_500;

/** Coordinator-side check of a player's out-of-bounds report. Returns an error or null. */
export function validateOutOfBoundsEvidence(state: GameState, samples: LocationSample[], at: number): string | null {
  const cfg = state.config;
  if (!Array.isArray(samples) || samples.length < 2) return 'Not enough location evidence.';
  const sorted = [...samples].sort((a, b) => a.ts - b.ts);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (last.ts - first.ts < cfg.outOfBoundsGraceSec * 1000 - OOB_TOLERANCE_MS) return 'Grace period has not elapsed.';
  if (at - last.ts > OOB_MAX_STALENESS_MS || last.ts - at > OOB_MAX_STALENESS_MS) return 'Location evidence is stale.';
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (i > 0 && s.ts - sorted[i - 1].ts > OOB_MAX_GAP_MS) return 'Location evidence has gaps.';
    const r = radiusAt(cfg.circle, Math.max(0, elapsedAt(state, s.ts)) / 1000);
    if (checkBoundary(cfg, r, s).state !== 'outside') return 'Player was not clearly outside the boundary.';
  }
  return null;
}

/**
 * Client-side tracker: feed your own fixes in order; it tells you when the grace period has
 * run out and hands back the evidence to submit.
 */
export class OutOfBoundsTracker {
  private run: LocationSample[] = [];

  constructor(private readonly maxEvidence = 24) {}

  reset(): void {
    this.run = [];
  }

  get outsideSince(): number | null {
    return this.run.length ? this.run[0].ts : null;
  }

  update(state: GameState, s: LocationSample, check: BoundaryCheck): { graceRemainingMs: number | null; evidence: LocationSample[] | null } {
    if (check.state === 'inside' || check.state === 'warning') {
      this.run = [];
      return { graceRemainingMs: null, evidence: null };
    }
    if (check.state === 'outside') {
      const prev = this.run[this.run.length - 1];
      if (prev && s.ts - prev.ts > OOB_MAX_GAP_MS) this.run = [];
      this.run.push({ lat: s.lat, lng: s.lng, accuracy: s.accuracy, ts: s.ts });
    }
    if (!this.run.length) return { graceRemainingMs: null, evidence: null };
    const graceMs = state.config.outOfBoundsGraceSec * 1000;
    const spent = this.run[this.run.length - 1].ts - this.run[0].ts;
    const remaining = Math.max(0, graceMs - spent);
    if (remaining > 0) return { graceRemainingMs: remaining, evidence: null };
    return { graceRemainingMs: 0, evidence: this.thin() };
  }

  /** Keep first, last and evenly spaced samples without exceeding the max gap. */
  private thin(): LocationSample[] {
    if (this.run.length <= this.maxEvidence) return [...this.run];
    const out: LocationSample[] = [this.run[0]];
    let last = this.run[0];
    for (let i = 1; i < this.run.length - 1; i++) {
      const next = this.run[i + 1];
      if (next.ts - last.ts > OOB_MAX_GAP_MS * 0.8) {
        out.push(this.run[i]);
        last = this.run[i];
      }
    }
    out.push(this.run[this.run.length - 1]);
    return out;
  }
}

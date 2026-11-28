import type { CircleConfig, GameState } from './types';

export type LivePhase = 'lobby' | 'countdown' | 'headStart' | 'active' | 'paused' | 'ended';

export interface GameClock {
  phase: LivePhase;
  /** Play time elapsed (ms), pauses excluded. Negative during countdown. */
  elapsedMs: number;
  remainingMs: number;
  countdownMs: number;
  headStartRemainingMs: number;
  radiusM: number;
  shrinking: boolean;
  huntersReleased: boolean;
}

/** Elapsed play time at authority time `at`, with paused time removed. */
export function elapsedAt(state: Pick<GameState, 'startAt' | 'pause'>, at: number): number {
  if (state.startAt === null) return 0;
  const frozen = state.pause.since !== null ? Math.min(at, state.pause.since) : at;
  return frozen - state.startAt - state.pause.totalMs;
}

export function radiusAt(circle: CircleConfig, elapsedSec: number): number {
  if (elapsedSec <= circle.shrinkStartSec || circle.shrinkSpeedMps <= 0) return circle.startRadiusM;
  let shrinkSec = elapsedSec - circle.shrinkStartSec;
  if (circle.stepIntervalSec) shrinkSec = Math.floor(shrinkSec / circle.stepIntervalSec) * circle.stepIntervalSec;
  return Math.max(circle.finalRadiusM, circle.startRadiusM - circle.shrinkSpeedMps * shrinkSec);
}

/** Pure function of (state, authority time): every device computes the same circle and timer. */
export function gameClock(state: GameState, now: number): GameClock {
  const cfg = state.config;
  const durMs = cfg.durationSec * 1000;
  const base: GameClock = {
    phase: 'lobby',
    elapsedMs: 0,
    remainingMs: durMs,
    countdownMs: 0,
    headStartRemainingMs: cfg.headStartSec * 1000,
    radiusM: cfg.circle.startRadiusM,
    shrinking: false,
    huntersReleased: false,
  };
  if (state.phase === 'lobby' || state.startAt === null) return base;

  const at = state.phase === 'ended' && state.result ? Math.min(now, state.result.endedAt) : now;
  const elapsedMs = Math.min(elapsedAt(state, at), durMs);
  const elapsedSec = Math.max(0, elapsedMs) / 1000;
  const radiusM = radiusAt(cfg.circle, elapsedSec);
  const huntersReleased = elapsedMs >= cfg.headStartSec * 1000;
  let phase: LivePhase;
  if (state.phase === 'ended') phase = 'ended';
  else if (state.pause.since !== null) phase = 'paused';
  else if (elapsedMs < 0) phase = 'countdown';
  else if (elapsedMs >= durMs) phase = 'ended';
  else if (!huntersReleased) phase = 'headStart';
  else phase = 'active';

  return {
    phase,
    elapsedMs,
    remainingMs: Math.max(0, durMs - Math.max(0, elapsedMs)),
    countdownMs: elapsedMs < 0 ? -elapsedMs : 0,
    headStartRemainingMs: Math.max(0, cfg.headStartSec * 1000 - Math.max(0, elapsedMs)),
    radiusM,
    shrinking:
      phase !== 'ended' && radiusM > cfg.circle.finalRadiusM && elapsedSec > cfg.circle.shrinkStartSec && cfg.circle.shrinkSpeedMps > 0,
    huntersReleased,
  };
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/**
 * Cristian-style clock-offset estimator. Feed it round trips (local send time, authority
 * timestamp, local receive time); it keeps the lowest-latency samples, which are the most accurate.
 */
export class ClockSync {
  private samples: { offset: number; rtt: number; at: number; stratum: number }[] = [];
  private frozen = false;
  constructor(private readonly localNow: () => number = Date.now, private readonly keep = 8) {}

  /**
   * `stratum` is how many hops the sample is from the authority clock (0 = the authority
   * itself). Lower strata always win; within a stratum the lowest round-trip wins.
   */
  addSample(t0: number, authorityTs: number, t1: number, stratum = 0): void {
    if (this.frozen) return;
    const rtt = Math.max(0, t1 - t0);
    const staleBefore = t1 - 15 * 60_000;
    this.samples = this.samples.filter((s) => s.at >= staleBefore);
    this.samples.push({ offset: authorityTs - (t0 + t1) / 2, rtt, at: t1, stratum });
    this.samples.sort((a, b) => a.stratum - b.stratum || a.rtt - b.rtt);
    this.samples = this.samples.slice(0, this.keep);
  }

  /** Set an exact offset (e.g. the authority itself, offset 0). */
  setOffset(offset: number, stratum = 0): void {
    this.samples = [{ offset, rtt: 0, at: this.localNow(), stratum }];
  }

  /** Stop accepting samples; the authority does this once a game is running so time never jumps. */
  freeze(): void {
    this.frozen = true;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  get synced(): boolean {
    return this.samples.length > 0;
  }

  get stratum(): number {
    return this.samples.length ? this.samples[0].stratum : Infinity;
  }

  get offset(): number {
    return this.samples.length ? this.samples[0].offset : 0;
  }

  get uncertaintyMs(): number {
    return this.samples.length ? this.samples[0].rtt / 2 : Infinity;
  }

  now(): number {
    return this.localNow() + this.offset;
  }
}

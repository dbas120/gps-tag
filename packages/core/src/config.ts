import type { GameConfig, GameMode, LatLng } from './types';

export function defaultConfig(center: LatLng, mode: GameMode = 'classic'): GameConfig {
  return {
    name: 'Park Tag',
    mode,
    maxPlayers: 50,
    durationSec: 20 * 60,
    countdownSec: 10,
    headStartSec: mode === 'hideSeek' ? 120 : 0,
    spectatorsAllowed: true,
    spectatorsSeeAll: true,
    circle: {
      center,
      startRadiusM: 400,
      finalRadiusM: 50,
      shrinkStartSec: mode === 'hideSeek' ? 180 : 60,
      shrinkSpeedMps: (400 - 50) / (20 * 60 - 60 - 120),
      stepIntervalSec: null,
    },
    outOfBoundsGraceSec: 30,
    boundaryWarningM: 25,
    huntersEliminatedByBoundary: false,
    exclusionZones: [],
    visibility: mode === 'hideSeek' ? 'all' : 'all',
    hideHidersFromSeekers: true,
    hidersSeeEachOther: false,
    showDistanceToHunters: true,
    askWhoTagged: true,
    hostModeration: true,
    infectedCanBeCured: false,
    gpsMaxAccuracyM: 35,
    allowRejoin: true,
    hostCanPause: true,
    anyoneCanEmergencyPause: true,
    offlineEnabled: true,
  };
}

/**
 * Speed (m/s) at which the circle must shrink, starting at shrinkStartSec, to reach the final
 * radius `bufferSec` before the game timer ends.
 */
export function speedToFinishBy(cfg: Pick<GameConfig, 'durationSec' | 'circle'>, bufferSec = 120): number {
  const window = Math.max(1, cfg.durationSec - cfg.circle.shrinkStartSec - bufferSec);
  return Math.max(0, cfg.circle.startRadiusM - cfg.circle.finalRadiusM) / window;
}

export function mergeConfig(base: GameConfig, patch: Partial<GameConfig>): GameConfig {
  return {
    ...base,
    ...patch,
    circle: { ...base.circle, ...(patch.circle ?? {}) },
    exclusionZones: patch.exclusionZones ?? base.exclusionZones,
  };
}

export function validateConfig(c: GameConfig): string[] {
  const errs: string[] = [];
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (!c.name || c.name.trim().length === 0 || c.name.length > 60) errs.push('Game name must be 1–60 characters.');
  if (!['classic', 'infection', 'hideSeek'].includes(c.mode)) errs.push('Unknown game mode.');
  if (!num(c.maxPlayers) || c.maxPlayers < 2 || c.maxPlayers > 100) errs.push('Max players must be 2–100.');
  if (!num(c.durationSec) || c.durationSec < 60 || c.durationSec > 6 * 3600) errs.push('Duration must be 1 minute to 6 hours.');
  if (!num(c.countdownSec) || c.countdownSec < 0 || c.countdownSec > 120) errs.push('Countdown must be 0–120 s.');
  if (!num(c.headStartSec) || c.headStartSec < 0 || c.headStartSec >= c.durationSec) errs.push('Head start must be shorter than the game.');
  const k = c.circle;
  if (!k || !num(k.center?.lat) || !num(k.center?.lng) || Math.abs(k.center.lat) > 85 || Math.abs(k.center.lng) > 180)
    errs.push('Circle centre is invalid.');
  else {
    if (!num(k.startRadiusM) || k.startRadiusM < 20 || k.startRadiusM > 20000) errs.push('Starting radius must be 20 m – 20 km.');
    if (!num(k.finalRadiusM) || k.finalRadiusM < 5 || k.finalRadiusM > k.startRadiusM) errs.push('Final radius must be 5 m up to the starting radius.');
    if (!num(k.shrinkStartSec) || k.shrinkStartSec < 0 || k.shrinkStartSec > c.durationSec) errs.push('Shrinking must start before the game ends.');
    if (!num(k.shrinkSpeedMps) || k.shrinkSpeedMps < 0 || k.shrinkSpeedMps > 20) errs.push('Shrink speed must be 0–20 m/s.');
    if (k.stepIntervalSec !== null && (!num(k.stepIntervalSec) || k.stepIntervalSec < 10)) errs.push('Shrink step interval must be at least 10 s.');
  }
  if (!num(c.outOfBoundsGraceSec) || c.outOfBoundsGraceSec < 5 || c.outOfBoundsGraceSec > 600) errs.push('Out-of-bounds grace must be 5–600 s.');
  if (!num(c.gpsMaxAccuracyM) || c.gpsMaxAccuracyM < 5 || c.gpsMaxAccuracyM > 200) errs.push('GPS accuracy requirement must be 5–200 m.');
  if (!['all', 'huntersVisible', 'teammates'].includes(c.visibility)) errs.push('Unknown visibility setting.');
  if (!Array.isArray(c.exclusionZones) || c.exclusionZones.length > 30) errs.push('Up to 30 exclusion zones.');
  return errs;
}

/** Human-readable summary of the configured rules for the lobby preview. */
export function describeConfig(c: GameConfig): string[] {
  const mins = (s: number) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
  const lines = [
    `${mins(c.durationSec)} game, ${c.countdownSec}s countdown.`,
    `Circle starts at ${Math.round(c.circle.startRadiusM)} m and shrinks to ${Math.round(c.circle.finalRadiusM)} m` +
      (c.circle.shrinkSpeedMps > 0
        ? `, starting after ${mins(c.circle.shrinkStartSec)} at ${(c.circle.shrinkSpeedMps * 60).toFixed(1)} m/min` +
          (c.circle.stepIntervalSec ? ` in steps every ${mins(c.circle.stepIntervalSec)}.` : ' (continuous).')
        : ' (shrinking disabled).'),
    `Leave the circle and you have ${c.outOfBoundsGraceSec}s to get back.`,
  ];
  if (c.headStartSec > 0) lines.push(`Head start: ${mins(c.headStartSec)} before hunters are released.`);
  const vis = {
    all: 'Everyone can see everyone',
    huntersVisible: 'Everyone can see the hunters; runners stay hidden',
    teammates: 'Only teammates can see each other',
  }[c.visibility];
  lines.push(vis + '.');
  if (c.mode === 'hideSeek') {
    lines.push(c.hideHidersFromSeekers ? 'Seekers cannot see Hiders on the map.' : 'Seekers can see Hiders on the map.');
    lines.push(c.hidersSeeEachOther ? 'Hiders can see each other.' : 'Hiders cannot see each other.');
  }
  if (c.exclusionZones.length) lines.push(`${c.exclusionZones.length} no-go zone(s) count as out of bounds.`);
  if (c.spectatorsAllowed) lines.push('Eliminated players can spectate.');
  if (c.offlineEnabled) lines.push('Offline play enabled: the host phone coordinates the game.');
  return lines;
}

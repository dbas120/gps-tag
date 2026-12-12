import { describe, expect, it } from 'vitest';
import { checkBoundary, OutOfBoundsTracker } from '../src/boundary';
import { ClockSync, gameClock, radiusAt } from '../src/clock';
import { defaultConfig, speedToFinishBy, validateConfig } from '../src/config';
import { commitIntent } from '../src/coordinator';
import { destination, distanceM, outsideMask } from '../src/geo';
import { createGame } from '../src/reducer';
import { canSee, visibilityMatrix } from '../src/visibility';
import { parseInvite, inviteUrl, makeJoinCode } from '../src/codes';
import { assessFix } from '../src/plausibility';
import type { GameConfig, GameState, IntentBody, LocationSample } from '../src/types';

const C = { lat: 47.6205, lng: -122.3493 };
const T0 = 1_700_000_000_000;
let n = 0;

function newGame(cfg: Partial<GameConfig> = {}): GameState {
  return createGame({
    id: 'g',
    code: 'ABCDEF',
    host: { id: 'h', name: 'Host', color: '#000', avatarUrl: null },
    config: { ...defaultConfig(C, cfg.mode ?? 'classic'), countdownSec: 10, ...cfg },
    now: T0,
  });
}

function act(s: GameState, from: string, body: IntentBody, at: number): GameState {
  const r = commitIntent(s, { id: `i${++n}`, gameId: s.id, from, sentAt: at, body }, at);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function rejects(s: GameState, from: string, body: IntentBody, at: number): string {
  const r = commitIntent(s, { id: `i${++n}`, gameId: s.id, from, sentAt: at, body }, at);
  if (r.ok) throw new Error(`expected rejection for ${body.type}`);
  return r.error;
}

function lobby(cfg: Partial<GameConfig> = {}, players = ['a', 'b', 'c']): GameState {
  let s = newGame(cfg);
  for (const p of players) s = act(s, p, { type: 'join', name: p.toUpperCase(), color: '#111', avatarUrl: null }, T0 + 1);
  return s;
}

/** Started game; play begins at T0 + 10 s (after countdown). */
function started(cfg: Partial<GameConfig> = {}, hunters = ['h']): GameState {
  let s = lobby(cfg);
  const mode = s.config.mode;
  const hunterRole = mode === 'classic' ? 'tagger' : mode === 'infection' ? 'infected' : 'seeker';
  for (const h of hunters) s = act(s, 'h', { type: 'setRole', playerId: h, role: hunterRole }, T0 + 2);
  return act(s, 'h', { type: 'start' }, T0);
}

const PLAY = T0 + 10_000;

describe('circle', () => {
  const circle = defaultConfig(C).circle;
  it('holds the starting radius until shrinking begins, then shrinks continuously', () => {
    const c = { ...circle, startRadiusM: 500, finalRadiusM: 100, shrinkStartSec: 60, shrinkSpeedMps: 1 };
    expect(radiusAt(c, 0)).toBe(500);
    expect(radiusAt(c, 60)).toBe(500);
    expect(radiusAt(c, 61.5)).toBeCloseTo(498.5);
    expect(radiusAt(c, 160)).toBe(400);
    expect(radiusAt(c, 10_000)).toBe(100);
  });
  it('supports host-enabled stepped shrinking', () => {
    const c = { ...circle, startRadiusM: 500, finalRadiusM: 100, shrinkStartSec: 0, shrinkSpeedMps: 1, stepIntervalSec: 60 };
    expect(radiusAt(c, 59)).toBe(500);
    expect(radiusAt(c, 61)).toBe(440);
  });
  it('computes a speed that reaches the final size before the end', () => {
    const cfg = defaultConfig(C);
    const v = speedToFinishBy(cfg, 120);
    const end = cfg.durationSec - 120;
    expect(radiusAt({ ...cfg.circle, shrinkSpeedMps: v }, end)).toBeCloseTo(cfg.circle.finalRadiusM, 5);
  });
  it('excludes paused time and freezes during pauses', () => {
    let s = started({ circle: { ...defaultConfig(C).circle, shrinkStartSec: 0, shrinkSpeedMps: 1, startRadiusM: 400, finalRadiusM: 50 } });
    expect(gameClock(s, PLAY + 100_000).radiusM).toBeCloseTo(300);
    s = act(s, 'h', { type: 'pause', emergency: false, reason: null }, PLAY + 100_000);
    expect(gameClock(s, PLAY + 500_000).radiusM).toBeCloseTo(300);
    expect(gameClock(s, PLAY + 500_000).phase).toBe('paused');
    s = act(s, 'h', { type: 'resume' }, PLAY + 200_000);
    expect(gameClock(s, PLAY + 210_000).radiusM).toBeCloseTo(290);
    expect(gameClock(s, PLAY + 210_000).remainingMs).toBe(s.config.durationSec * 1000 - 110_000);
  });
  it('out-of-bounds mask is a world ring with a clockwise hole (renders as a hole, not a fill)', () => {
    const area = (r: [number, number][]) => r.slice(0, -1).reduce((a, [x1, y1], i) => a + (x1 * r[i + 1][1] - r[i + 1][0] * y1), 0) / 2;
    const [world, hole] = outsideMask(C, 300).coordinates;
    expect(area(world)).toBeGreaterThan(0);
    expect(area(hole)).toBeLessThan(0);
  });
  it('geo helpers are consistent', () => {
    const p = destination(C, 250, 37);
    expect(distanceM(C, p)).toBeCloseTo(250, 3);
  });
});

describe('Classic Tag', () => {
  it('runs a full game: countdown, tags, tagger wins', () => {
    let s = started();
    expect(gameClock(s, T0 + 5000).phase).toBe('countdown');
    expect(rejects(s, 'a', { type: 'confirmTag', taggerId: 'h' }, T0 + 5000)).toMatch(/not started/);
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 60_000);
    expect(s.players.a.status).toBe('eliminated');
    expect(s.players.a.eliminationReason).toBe('tagged');
    expect(s.players.h.tagCount).toBe(1);
    expect(rejects(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 61_000)).toMatch(/already out/);
    expect(rejects(s, 'h', { type: 'confirmTag', taggerId: null }, PLAY + 61_000)).toMatch(/Only Runners/);
    s = act(s, 'b', { type: 'confirmTag', taggerId: 'h' }, PLAY + 90_000);
    s = act(s, 'c', { type: 'confirmTag', taggerId: null }, PLAY + 120_000);
    expect(s.phase).toBe('ended');
    expect(s.result!.winner).toBe('hunters');
    expect(s.result!.reason).toBe('allCaught');
    expect(s.result!.totalTags).toBe(3);
    expect(s.result!.rankings[0].playerId).toBe('h');
    expect(s.result!.rankings.map((r) => r.playerId)).toEqual(['h', 'c', 'b', 'a']);
    expect(s.history.some((h) => h.text === 'A was tagged! (by Host)')).toBe(true);
  });

  it('runners win when the timer expires with a survivor', () => {
    let s = started();
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 1000);
    const end = PLAY + s.config.durationSec * 1000;
    expect(rejects(s, 'b', { type: 'timeUp' }, end - 10_000)).toMatch(/not up/);
    s = act(s, 'b', { type: 'timeUp' }, end);
    expect(s.result!.winner).toBe('prey');
    expect(s.result!.rankings.find((r) => r.playerId === 'a')!.survivalMs).toBe(1000);
    expect(s.result!.rankings.find((r) => r.playerId === 'b')!.survivalMs).toBe(s.config.durationSec * 1000);
  });

  it('host can revert a disputed tag, even one that ended the game', () => {
    let s = started({}, ['h']);
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 1000);
    s = act(s, 'b', { type: 'confirmTag', taggerId: 'h' }, PLAY + 2000);
    s = act(s, 'c', { type: 'confirmTag', taggerId: 'h' }, PLAY + 3000);
    expect(s.phase).toBe('ended');
    expect(rejects(s, 'a', { type: 'hostRevert', playerId: 'c' }, PLAY + 4000)).toMatch(/Only the host/);
    s = act(s, 'h', { type: 'hostRevert', playerId: 'c' }, PLAY + 4000);
    expect(s.phase).toBe('running');
    expect(s.players.c.status).toBe('active');
    expect(s.players.h.tagCount).toBe(2);
  });

  it('requires at least one tagger and one runner to start', () => {
    const s = lobby();
    expect(rejects(s, 'h', { type: 'start' }, T0)).toMatch(/Choose at least one Tagger/);
    expect(rejects(s, 'a', { type: 'start' }, T0)).toMatch(/Only the host/);
  });

  it('randomizes roles deterministically from a seed', () => {
    const s1 = act(lobby(), 'h', { type: 'randomizeRoles', hunters: 2, seed: 42 }, T0);
    const s2 = act(lobby(), 'h', { type: 'randomizeRoles', hunters: 2, seed: 42 }, T0);
    const roles = (s: GameState) => Object.values(s.players).map((p) => p.role);
    expect(roles(s1)).toEqual(roles(s2));
    expect(roles(s1).filter((r) => r === 'tagger')).toHaveLength(2);
  });

  it('kicked players cannot rejoin; late joiners spectate', () => {
    let s = act(lobby(), 'h', { type: 'kick', playerId: 'c' }, T0);
    expect(s.players.c).toBeUndefined();
    expect(rejects(s, 'c', { type: 'join', name: 'C', color: '#1', avatarUrl: null }, T0)).toMatch(/removed/);
    s = act(s, 'h', { type: 'setRole', playerId: 'h', role: 'tagger' }, T0);
    s = act(s, 'h', { type: 'start' }, T0);
    s = act(s, 'z', { type: 'join', name: 'Z', color: '#1', avatarUrl: null }, PLAY);
    expect(s.players.z.status).toBe('spectator');
  });

  it('enforces max players', () => {
    let s = newGame({ maxPlayers: 2 });
    s = act(s, 'a', { type: 'join', name: 'A', color: '#1', avatarUrl: null }, T0);
    expect(rejects(s, 'b', { type: 'join', name: 'B', color: '#1', avatarUrl: null }, T0)).toMatch(/full/);
  });

  it('runners win if every tagger leaves; host role transfers', () => {
    let s = started();
    s = act(s, 'h', { type: 'leave' }, PLAY + 1000);
    expect(s.hostId).toBe('a');
    expect(s.result!.winner).toBe('prey');
    expect(s.result!.reason).toBe('huntersGone');
  });
});

describe('Infection', () => {
  it('tagged survivors turn infected and join the hunt', () => {
    let s = started({ mode: 'infection' });
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 5000);
    expect(s.players.a.status).toBe('active');
    expect(s.players.a.role).toBe('infected');
    expect(rejects(s, 'a', { type: 'confirmTag', taggerId: null }, PLAY + 6000)).toMatch(/Only Survivors/);
    s = act(s, 'b', { type: 'confirmTag', taggerId: 'a' }, PLAY + 7000);
    expect(s.players.a.tagCount).toBe(1);
    s = act(s, 'c', { type: 'confirmTag', taggerId: 'b' }, PLAY + 9000);
    expect(s.result!.winner).toBe('hunters');
    expect(s.result!.infectedCount).toBe(3);
  });

  it('infected cannot be cured unless the host allows it', () => {
    let s = started({ mode: 'infection', hostModeration: false });
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 5000);
    expect(rejects(s, 'h', { type: 'hostRevert', playerId: 'a' }, PLAY + 6000)).toMatch(/moderation/);
    let cured = started({ mode: 'infection', hostModeration: false, infectedCanBeCured: true });
    cured = act(cured, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 5000);
    cured = act(cured, 'h', { type: 'hostRevert', playerId: 'a' }, PLAY + 6000);
    expect(cured.players.a.role).toBe('survivor');
  });
});

describe('Hide & Seek', () => {
  it('blocks finds during the head start', () => {
    let s = started({ mode: 'hideSeek', headStartSec: 120 });
    expect(gameClock(s, PLAY + 60_000).phase).toBe('headStart');
    expect(rejects(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 60_000)).toMatch(/not been released/);
    s = act(s, 'a', { type: 'confirmTag', taggerId: 'h' }, PLAY + 121_000);
    expect(s.players.a.eliminationReason).toBe('found');
  });

  it('hides hiders from seekers and from each other by default', () => {
    const s = started({ mode: 'hideSeek' });
    const m = visibilityMatrix(s.config, s.phase);
    expect(m.hunters).toEqual(['hunters']);
    expect(m.prey).toEqual(['hunters']);
    expect(canSee(s, 'h', s.players.a)).toBe(false);
    expect(canSee(s, 'a', s.players.b)).toBe(false);
    expect(canSee(s, 'a', s.players.h)).toBe(true);
    expect(canSee(s, 'a', s.players.a)).toBe(true);
    const open = started({ mode: 'hideSeek', hideHidersFromSeekers: false, hidersSeeEachOther: true });
    expect(canSee(open, 'h', open.players.a)).toBe(true);
    expect(canSee(open, 'a', open.players.b)).toBe(true);
  });
});

describe('visibility policies', () => {
  it('huntersVisible shows only hunters; teammates shows own team', () => {
    const s = started({ visibility: 'huntersVisible' });
    expect(canSee(s, 'a', s.players.h)).toBe(true);
    expect(canSee(s, 'a', s.players.b)).toBe(false);
    expect(canSee(s, 'h', s.players.a)).toBe(false);
    const t = started({ visibility: 'teammates' });
    expect(canSee(t, 'a', t.players.b)).toBe(true);
    expect(canSee(t, 'a', t.players.h)).toBe(false);
  });
  it('eliminated players spectate everyone when allowed', () => {
    let s = started({ visibility: 'huntersVisible' });
    s = act(s, 'a', { type: 'confirmTag', taggerId: null }, PLAY + 1000);
    expect(canSee(s, 'a', s.players.b)).toBe(true);
    expect(canSee(s, 'b', s.players.a)).toBe(false);
  });
});

describe('boundary', () => {
  const cfg = { ...defaultConfig(C), gpsMaxAccuracyM: 30, boundaryWarningM: 25 };
  const at = (m: number, acc = 5): LocationSample => ({ ...destination(C, m, 90), accuracy: acc, ts: 0 });

  it('only calls a player outside when the whole accuracy circle is outside', () => {
    expect(checkBoundary(cfg, 400, at(100)).state).toBe('inside');
    expect(checkBoundary(cfg, 400, at(390)).state).toBe('warning');
    expect(checkBoundary(cfg, 400, at(402, 10)).state).toBe('uncertain');
    expect(checkBoundary(cfg, 400, at(420, 10)).state).toBe('outside');
    expect(checkBoundary(cfg, 400, at(600, 80)).state).toBe('poorGps');
  });

  it('treats exclusion zones as out of bounds', () => {
    const z = { ...cfg, exclusionZones: [{ id: 'z', label: 'Road', center: destination(C, 100, 0), radiusM: 30 }] };
    expect(checkBoundary(z, 400, { ...destination(C, 100, 0), accuracy: 5, ts: 0 }).state).toBe('outside');
  });

  it('eliminates only after the grace period with clean evidence', () => {
    let s = started({ outOfBoundsGraceSec: 30 });
    const tracker = new OutOfBoundsTracker();
    let evidence: LocationSample[] | null = null;
    for (let t = 0; t <= 32_000; t += 4000) {
      const fix = { ...destination(C, 500, 90), accuracy: 8, ts: PLAY + 60_000 + t };
      const r = tracker.update(s, fix, checkBoundary(s.config, gameClock(s, fix.ts).radiusM, fix));
      if (t < 28_000) expect(r.evidence).toBeNull();
      evidence = r.evidence ?? evidence;
    }
    expect(evidence).not.toBeNull();
    s = act(s, 'a', { type: 'reportOutOfBounds', samples: evidence! }, PLAY + 93_000);
    expect(s.players.a.eliminationReason).toBe('boundary');
  });

  it('rejects weak evidence and spares hunters by default', () => {
    const s = started({ outOfBoundsGraceSec: 30 });
    const far = (dt: number, d = 500, acc = 8) => ({ ...destination(C, d, 90), accuracy: acc, ts: PLAY + 60_000 + dt });
    const short = [far(0), far(10_000)];
    expect(rejects(s, 'a', { type: 'reportOutOfBounds', samples: short }, PLAY + 71_000)).toMatch(/Grace/);
    const gappy = [far(0), far(31_000)];
    expect(rejects(s, 'a', { type: 'reportOutOfBounds', samples: gappy }, PLAY + 92_000)).toMatch(/gaps/);
    const inside = [far(0), far(10_000, 100), far(20_000), far(30_000)];
    expect(rejects(s, 'a', { type: 'reportOutOfBounds', samples: inside }, PLAY + 92_000)).toMatch(/not clearly outside/);
    const ok = [0, 10_000, 20_000, 30_000].map((t) => far(t));
    expect(rejects(s, 'h', { type: 'reportOutOfBounds', samples: ok }, PLAY + 91_000)).toMatch(/Hunters/);
    expect(rejects(s, 'a', { type: 'reportOutOfBounds', samples: ok }, PLAY + 200_000)).toMatch(/stale/);
  });

  it('in Infection, leaving the circle infects you', () => {
    let s = started({ mode: 'infection', outOfBoundsGraceSec: 10 });
    const far = (dt: number) => ({ ...destination(C, 900, 90), accuracy: 8, ts: PLAY + 60_000 + dt });
    s = act(s, 'a', { type: 'reportOutOfBounds', samples: [far(0), far(5000), far(10_000)] }, PLAY + 71_000);
    expect(s.players.a.role).toBe('infected');
    expect(s.players.a.status).toBe('active');
  });
});

describe('pause', () => {
  it('anyone can emergency-pause; only the host resumes', () => {
    let s = started();
    expect(rejects(s, 'a', { type: 'pause', emergency: false, reason: null }, PLAY + 1000)).toMatch(/Only the host/);
    s = act(s, 'a', { type: 'pause', emergency: true, reason: 'Car on path' }, PLAY + 1000);
    expect(s.pause.emergency).toBe(true);
    expect(rejects(s, 'b', { type: 'confirmTag', taggerId: null }, PLAY + 2000)).toMatch(/paused/);
    expect(rejects(s, 'a', { type: 'resume' }, PLAY + 2000)).toMatch(/Only the host/);
    s = act(s, 'h', { type: 'resume' }, PLAY + 60_000);
    expect(gameClock(s, PLAY + 61_000).elapsedMs).toBe(2000);
  });
  it('host can stop the game for safety', () => {
    let s = started();
    s = act(s, 'h', { type: 'endGame', reason: 'unsafe' }, PLAY + 1000);
    expect(s.result!.winner).toBeNull();
    expect(s.result!.reason).toBe('unsafe');
  });
});

describe('config, codes, clock sync, plausibility', () => {
  it('validates configuration', () => {
    expect(validateConfig(defaultConfig(C))).toEqual([]);
    expect(validateConfig({ ...defaultConfig(C), durationSec: 5 })[0]).toMatch(/Duration/);
    expect(validateConfig({ ...defaultConfig(C), circle: { ...defaultConfig(C).circle, finalRadiusM: 9999 } })[0]).toMatch(/Final radius/);
  });
  it('mode changes in the lobby remap roles by team', () => {
    let s = act(lobby(), 'h', { type: 'setRole', playerId: 'h', role: 'tagger' }, T0);
    s = act(s, 'h', { type: 'updateConfig', config: { mode: 'infection' } }, T0);
    expect(s.players.h.role).toBe('infected');
    expect(s.players.a.role).toBe('survivor');
  });
  it('round-trips invite links', () => {
    const code = makeJoinCode();
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect(parseInvite(inviteUrl({ code, gameId: 'abc', offline: true }))).toEqual({ code, gameId: 'abc', offline: true });
    expect(parseInvite(' abc-def ')).toEqual({ code: 'ABCDEF' });
    expect(parseInvite('nope')).toBeNull();
  });
  it('estimates clock offset from the fastest round trip', () => {
    const c = new ClockSync(() => 1000);
    c.addSample(0, 5050, 100, 1);
    c.addSample(0, 5300, 600, 1);
    expect(c.offset).toBe(5000);
    c.addSample(0, 7010, 20, 0);
    expect(c.offset).toBe(7000);
    expect(c.stratum).toBe(0);
  });
  it('flags teleporting and mocked fixes', () => {
    const a = { ...C, accuracy: 5, ts: 0 };
    expect(assessFix(a, { ...destination(C, 30, 0), accuracy: 5, ts: 10_000 }).suspicious).toBe(false);
    expect(assessFix(a, { ...destination(C, 900, 0), accuracy: 5, ts: 10_000 }).suspicious).toBe(true);
    expect(assessFix(null, a, true).suspicious).toBe(true);
  });
});

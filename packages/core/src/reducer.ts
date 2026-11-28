import { validateOutOfBoundsEvidence } from './boundary';
import { elapsedAt, gameClock } from './clock';
import { mergeConfig, validateConfig } from './config';
import { MODES, canConfirmTag, roleFor, teamOf } from './modes';
import { computeResult } from './results';
import type {
  CommittedEvent,
  Coordination,
  EndReason,
  GameConfig,
  GameState,
  IntentBody,
  PlayerState,
  Team,
} from './types';

export class RuleError extends Error {}

const fail = (msg: string): never => {
  throw new RuleError(msg);
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export const TIME_UP_TOLERANCE_MS = 1500;
export const REVERT_WINDOW_AFTER_END_MS = 2 * 60_000;
/** Keeps snapshots small enough for Bluetooth links. */
export const MAX_HISTORY = 200;

export interface CreateGameParams {
  id: string;
  code: string;
  host: { id: string; name: string; color: string; avatarUrl: string | null };
  config: GameConfig;
  coordination?: Coordination;
  now: number;
}

export function createGame(p: CreateGameParams): GameState {
  const errs = validateConfig(p.config);
  if (errs.length) fail(errs[0]);
  const role = roleFor(p.config.mode, 'prey');
  return {
    id: p.id,
    code: p.code,
    hostId: p.host.id,
    coordination: p.coordination ?? (p.config.offlineEnabled ? 'host' : 'cloud'),
    config: p.config,
    phase: 'lobby',
    seq: 0,
    createdAt: p.now,
    startAt: null,
    pause: { since: null, totalMs: 0, by: null, emergency: false, reason: null },
    players: { [p.host.id]: newPlayer(p.host, role, p.now) },
    processed: {},
    banned: {},
    history: [],
    result: null,
  };
}

function newPlayer(
  info: { id: string; name: string; color: string; avatarUrl: string | null },
  role: PlayerState['role'],
  now: number,
): PlayerState {
  return {
    id: info.id,
    name: sanitizeName(info.name),
    color: info.color,
    avatarUrl: info.avatarUrl,
    role,
    initialRole: role,
    prevRole: null,
    status: 'active',
    eliminationReason: null,
    caughtAtElapsedMs: null,
    caughtBy: null,
    tagCount: 0,
    joinedAt: now,
  };
}

export function sanitizeName(n: string): string {
  const s = String(n ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
  return s || 'Player';
}

/**
 * Applies a committed event. Deterministic: depends only on (state, event), so the coordinator
 * and every replica arrive at identical states. Throws RuleError for invalid intents.
 */
export function applyEvent(prev: GameState, ev: CommittedEvent): GameState {
  if (ev.gameId !== prev.id) fail('Wrong game.');
  if (ev.seq !== prev.seq + 1) fail(`Out-of-order event ${ev.seq} (at ${prev.seq}).`);
  if (prev.processed[ev.intentId] !== undefined) fail('Duplicate intent.');
  const s = clone(prev);
  const note = handle(s, ev);
  s.seq = ev.seq;
  s.processed[ev.intentId] = ev.seq;
  if (note) {
    s.history.push({
      seq: ev.seq,
      at: ev.at,
      elapsedMs: s.startAt !== null ? Math.max(0, elapsedAt(s, ev.at)) : null,
      type: ev.body.type,
      playerId: ev.from,
      targetId: note.target ?? null,
      text: note.text,
    });
    if (s.history.length > MAX_HISTORY) s.history.splice(0, s.history.length - MAX_HISTORY);
  }
  checkWin(s, ev.at);
  return s;
}

type Note = { text: string; target?: string } | null;

function handle(s: GameState, ev: CommittedEvent): Note {
  const b = ev.body;
  const me = s.players[ev.from];
  const isHost = ev.from === s.hostId;
  const requireHost = () => {
    if (!isHost) fail('Only the host can do that.');
  };
  const requirePhase = (...ph: GameState['phase'][]) => {
    if (!ph.includes(s.phase)) fail(s.phase === 'ended' ? 'The game is over.' : s.phase === 'lobby' ? 'The game has not started.' : 'The game has already started.');
  };
  const mode = MODES[s.config.mode];

  switch (b.type) {
    case 'join': {
      if (s.banned[ev.from]) fail('You were removed from this game.');
      if (me) {
        me.name = sanitizeName(b.name);
        me.color = b.color;
        me.avatarUrl = b.avatarUrl;
        if (me.status === 'left') {
          if (s.phase === 'running' && !s.config.allowRejoin) fail('Rejoining is disabled for this game.');
          if (s.phase === 'ended') fail('The game is over.');
          me.status = me.eliminationReason ? 'eliminated' : 'active';
          return { text: `${me.name} rejoined` };
        }
        return null;
      }
      requirePhase('lobby', 'running');
      if (s.phase === 'running') {
        if (!s.config.spectatorsAllowed) fail('The game has already started.');
        const p = newPlayer({ id: ev.from, ...b }, mode.preyRole, ev.at);
        p.status = 'spectator';
        s.players[ev.from] = p;
        return { text: `${p.name} is spectating` };
      }
      const count = Object.values(s.players).filter((p) => p.status !== 'left').length;
      if (count >= s.config.maxPlayers) fail('The game is full.');
      s.players[ev.from] = newPlayer({ id: ev.from, ...b }, mode.preyRole, ev.at);
      return { text: `${s.players[ev.from].name} joined` };
    }

    case 'leave': {
      if (!me) fail('Not in this game.');
      if (s.phase === 'lobby') delete s.players[ev.from];
      else me.status = 'left';
      if (isHost) transferHost(s);
      return { text: `${me.name} left the game` };
    }

    case 'kick': {
      requireHost();
      const t = s.players[b.playerId];
      if (!t) fail('No such player.');
      if (t.id === s.hostId) fail('The host cannot remove themselves.');
      s.banned[t.id] = true;
      if (s.phase === 'lobby') delete s.players[t.id];
      else {
        t.status = 'left';
        t.eliminationReason = t.eliminationReason ?? 'host';
      }
      return { text: `${t.name} was removed by the host`, target: t.id };
    }

    case 'updateConfig': {
      requireHost();
      requirePhase('lobby');
      if ('offlineEnabled' in b.config && b.config.offlineEnabled !== s.config.offlineEnabled)
        fail('Offline play is chosen when the game is created.');
      const next = mergeConfig(s.config, b.config);
      const errs = validateConfig(next);
      if (errs.length) fail(errs[0]);
      if (next.mode !== s.config.mode) {
        for (const p of Object.values(s.players)) p.role = roleFor(next.mode, teamOf(p.role));
      }
      s.config = next;
      return null;
    }

    case 'setRole': {
      requireHost();
      requirePhase('lobby');
      const t = s.players[b.playerId];
      if (!t) fail('No such player.');
      if (b.role !== mode.hunterRole && b.role !== mode.preyRole) fail('That role is not part of this mode.');
      t.role = b.role;
      return null;
    }

    case 'randomizeRoles': {
      requireHost();
      requirePhase('lobby');
      const ids = Object.values(s.players)
        .filter((p) => p.status === 'active')
        .sort((a, c) => a.joinedAt - c.joinedAt || a.id.localeCompare(c.id))
        .map((p) => p.id);
      const k = Math.floor(b.hunters);
      if (k < 1 || k >= ids.length) fail(`Pick between 1 and ${Math.max(1, ids.length - 1)} ${mode.hunterPlural}.`);
      const rnd = mulberry32(b.seed >>> 0);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      ids.forEach((id, i) => (s.players[id].role = i < k ? mode.hunterRole : mode.preyRole));
      return { text: `Roles were shuffled` };
    }

    case 'start': {
      requireHost();
      requirePhase('lobby');
      const errs = validateConfig(s.config);
      if (errs.length) fail(errs[0]);
      const ps = Object.values(s.players).filter((p) => p.status === 'active');
      if (ps.length < 2) fail('Need at least 2 players.');
      if (!ps.some((p) => teamOf(p.role) === 'hunters')) fail(`Choose at least one ${mode.hunterLabel}.`);
      if (!ps.some((p) => teamOf(p.role) === 'prey')) fail(`Need at least one ${mode.preyLabel}.`);
      for (const p of ps) p.initialRole = p.role;
      s.phase = 'running';
      s.startAt = ev.at + s.config.countdownSec * 1000;
      s.pause = { since: null, totalMs: 0, by: null, emergency: false, reason: null };
      return { text: `${mode.label} started` };
    }

    case 'pause': {
      requirePhase('running');
      if (!me || me.status === 'left') fail('Not in this game.');
      if (b.emergency) {
        if (!isHost && !s.config.anyoneCanEmergencyPause) fail('Only the host can pause.');
      } else {
        requireHost();
        if (!s.config.hostCanPause) fail('Pausing is disabled for this game.');
      }
      const clock = gameClock(s, ev.at);
      if (clock.phase === 'paused') fail('Already paused.');
      if (clock.phase === 'countdown') fail('Wait for the countdown to finish.');
      if (clock.phase === 'ended') fail('The game is over.');
      s.pause = { ...s.pause, since: ev.at, by: ev.from, emergency: b.emergency, reason: b.reason?.slice(0, 120) ?? null };
      return { text: b.emergency ? `EMERGENCY PAUSE by ${me.name}${b.reason ? `: ${b.reason}` : ''}` : `Paused by ${me.name}` };
    }

    case 'resume': {
      requireHost();
      requirePhase('running');
      const since = s.pause.since;
      if (since === null) return fail('The game is not paused.');
      s.pause.totalMs += Math.max(0, ev.at - since);
      s.pause = { ...s.pause, since: null, by: null, emergency: false, reason: null };
      return { text: 'Game resumed' };
    }

    case 'confirmTag': {
      requirePhase('running');
      const clock = gameClock(s, ev.at);
      if (clock.phase === 'paused') fail('The game is paused.');
      if (clock.phase === 'countdown') fail('The game has not started yet.');
      if (clock.phase === 'headStart') fail(`${mode.hunterPlural} have not been released yet.`);
      if (clock.phase === 'ended') fail('Time is up.');
      if (!canConfirmTag(me)) fail(me && me.status !== 'active' ? 'You are already out.' : `Only ${mode.preyPlural} can confirm this.`);
      let tagger = b.taggerId ? s.players[b.taggerId] : undefined;
      if (tagger && (tagger.status !== 'active' || teamOf(tagger.role) !== 'hunters')) tagger = undefined;
      catchPlayer(s, me, tagger?.id ?? null, ev.at, s.config.mode === 'hideSeek' ? 'found' : 'tagged');
      if (tagger) tagger.tagCount += 1;
      return { text: mode.tagNotice(me.name) + (tagger ? ` (by ${tagger.name})` : ''), target: me.id };
    }

    case 'reportOutOfBounds': {
      requirePhase('running');
      const clock = gameClock(s, ev.at);
      if (clock.phase === 'paused' || clock.phase === 'countdown' || clock.phase === 'ended') fail('Boundary is not active.');
      if (!me || me.status !== 'active') fail('You are already out.');
      if (teamOf(me.role) === 'hunters' && !s.config.huntersEliminatedByBoundary) fail('Hunters are not eliminated by the boundary.');
      const err = validateOutOfBoundsEvidence(s, b.samples, ev.at);
      if (err) fail(err);
      catchPlayer(s, me, null, ev.at, 'boundary');
      return { text: `${me.name} was eliminated for leaving the play area`, target: me.id };
    }

    case 'hostRevert': {
      requireHost();
      const t = s.players[b.playerId];
      if (!t) fail('No such player.');
      const curable = s.config.mode === 'infection' && s.config.infectedCanBeCured;
      if (!s.config.hostModeration && !curable) fail('Host moderation is disabled.');
      if (s.phase === 'ended') {
        const recent = s.result && s.result.reason === 'allCaught' && ev.at - s.result.endedAt < REVERT_WINDOW_AFTER_END_MS;
        if (!recent) fail('The game is over.');
        s.phase = 'running';
        s.result = null;
      }
      requirePhase('running');
      if (t.caughtAtElapsedMs === null && t.prevRole === null) fail(`${t.name} has not been caught.`);
      if (t.caughtBy && s.players[t.caughtBy]) s.players[t.caughtBy].tagCount = Math.max(0, s.players[t.caughtBy].tagCount - 1);
      t.role = t.prevRole ?? t.role;
      t.prevRole = null;
      if (t.status === 'eliminated') t.status = 'active';
      t.eliminationReason = null;
      t.caughtAtElapsedMs = null;
      t.caughtBy = null;
      return { text: `Host restored ${t.name}`, target: t.id };
    }

    case 'timeUp': {
      requirePhase('running');
      if (s.pause.since !== null) fail('The game is paused.');
      if (elapsedAt(s, ev.at) < s.config.durationSec * 1000 - TIME_UP_TOLERANCE_MS) fail('Time is not up yet.');
      endGame(s, ev.at, activeCount(s, 'prey') > 0 ? 'prey' : 'hunters', 'timeUp');
      return { text: 'Time is up!' };
    }

    case 'endGame': {
      requireHost();
      requirePhase('running');
      endGame(s, ev.at, null, b.reason);
      return { text: b.reason === 'unsafe' ? 'Host stopped the game for safety' : 'Host ended the game' };
    }
  }
  return fail('Unknown action.');
}

function catchPlayer(s: GameState, p: PlayerState, by: string | null, at: number, reason: 'tagged' | 'found' | 'boundary') {
  const mode = MODES[s.config.mode];
  p.prevRole = p.role;
  p.caughtAtElapsedMs = Math.max(0, elapsedAt(s, at));
  p.caughtBy = by;
  p.eliminationReason = reason;
  if (mode.convertsOnTag && teamOf(p.role) === 'prey') {
    p.role = mode.hunterRole;
  } else {
    p.status = 'eliminated';
  }
}

function transferHost(s: GameState) {
  const next = Object.values(s.players)
    .filter((p) => p.status !== 'left' && p.status !== 'spectator' && p.id !== s.hostId)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))[0];
  if (next) s.hostId = next.id;
}

function activeCount(s: GameState, team: Team): number {
  return Object.values(s.players).filter((p) => p.status === 'active' && teamOf(p.role) === team).length;
}

function checkWin(s: GameState, at: number) {
  if (s.phase !== 'running' || s.startAt === null || at < s.startAt) return;
  if (activeCount(s, 'prey') === 0) endGame(s, at, 'hunters', 'allCaught');
  else if (activeCount(s, 'hunters') === 0) endGame(s, at, 'prey', 'huntersGone');
}

function endGame(s: GameState, at: number, winner: Team | null, reason: EndReason) {
  if (s.pause.since !== null) {
    s.pause.totalMs += Math.max(0, at - s.pause.since);
    s.pause.since = null;
  }
  s.phase = 'ended';
  s.result = computeResult(s, at, winner, reason);
}

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type { IntentBody };

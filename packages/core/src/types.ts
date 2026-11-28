export type LatLng = { lat: number; lng: number };

export type GameMode = 'classic' | 'infection' | 'hideSeek';
export type Role = 'tagger' | 'runner' | 'infected' | 'survivor' | 'seeker' | 'hider';
export type Team = 'hunters' | 'prey';

/**
 * active     – in play
 * eliminated – tagged / found / out of bounds (may spectate)
 * spectator  – joined mid-game to watch only
 * left       – left the game or was removed by the host; no longer shares location
 */
export type PlayerStatus = 'active' | 'eliminated' | 'spectator' | 'left';
export type EliminationReason = 'tagged' | 'found' | 'boundary' | 'host';

export type VisibilityPolicy = 'all' | 'huntersVisible' | 'teammates';
export type Coordination = 'cloud' | 'host';
export type ConnectionKind = 'online' | 'lan' | 'bluetooth';
export type ConnectionStatus = ConnectionKind | 'reconnecting' | 'offline';

export interface ExclusionZone {
  id: string;
  label: string;
  center: LatLng;
  radiusM: number;
}

export interface CircleConfig {
  center: LatLng;
  startRadiusM: number;
  finalRadiusM: number;
  /** Seconds of play (after countdown) before the circle starts shrinking. */
  shrinkStartSec: number;
  /** Continuous shrink speed in metres per second. */
  shrinkSpeedMps: number;
  /** Optional host-enabled stepped shrinking; null = smooth continuous shrink. */
  stepIntervalSec: number | null;
}

export interface GameConfig {
  name: string;
  mode: GameMode;
  maxPlayers: number;
  durationSec: number;
  countdownSec: number;
  /** Hunters are frozen for this long after play begins (Hide & Seek head start). */
  headStartSec: number;
  spectatorsAllowed: boolean;
  spectatorsSeeAll: boolean;

  circle: CircleConfig;
  outOfBoundsGraceSec: number;
  boundaryWarningM: number;
  huntersEliminatedByBoundary: boolean;
  exclusionZones: ExclusionZone[];

  visibility: VisibilityPolicy;
  hideHidersFromSeekers: boolean;
  hidersSeeEachOther: boolean;
  showDistanceToHunters: boolean;

  askWhoTagged: boolean;
  hostModeration: boolean;
  infectedCanBeCured: boolean;
  /** Reported fixes worse than this are ignored for boundary decisions. */
  gpsMaxAccuracyM: number;
  allowRejoin: boolean;
  hostCanPause: boolean;
  anyoneCanEmergencyPause: boolean;
  offlineEnabled: boolean;
}

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  role: Role;
  /** Role when play started (for results). */
  initialRole: Role;
  /** Role before the last elimination/infection, for host reverts. */
  prevRole: Role | null;
  status: PlayerStatus;
  eliminationReason: EliminationReason | null;
  /** Elapsed play time (ms) when the player was caught/infected/eliminated. */
  caughtAtElapsedMs: number | null;
  caughtBy: string | null;
  tagCount: number;
  joinedAt: number;
}

export interface PauseState {
  since: number | null;
  totalMs: number;
  by: string | null;
  emergency: boolean;
  reason: string | null;
}

export type EndReason = 'allCaught' | 'timeUp' | 'huntersGone' | 'hostEnded' | 'unsafe';

export interface PlayerResult {
  playerId: string;
  name: string;
  rank: number;
  initialRole: Role;
  finalRole: Role;
  team: Team;
  survived: boolean;
  survivalMs: number;
  tagCount: number;
  eliminationReason: EliminationReason | null;
}

export interface GameResult {
  mode: GameMode;
  winner: Team | null;
  reason: EndReason;
  endedAt: number;
  durationMs: number;
  playerCount: number;
  totalTags: number;
  infectedCount: number;
  rankings: PlayerResult[];
}

export interface GameState {
  id: string;
  code: string;
  hostId: string;
  coordination: Coordination;
  config: GameConfig;
  phase: 'lobby' | 'running' | 'ended';
  seq: number;
  createdAt: number;
  /** Authority-clock ms when play begins (end of countdown). */
  startAt: number | null;
  pause: PauseState;
  players: Record<string, PlayerState>;
  /** intentId -> seq at which it was committed (idempotency). */
  processed: Record<string, number>;
  /** Players removed by the host; they cannot rejoin. */
  banned: Record<string, true>;
  history: HistoryEntry[];
  result: GameResult | null;
}

export interface HistoryEntry {
  seq: number;
  at: number;
  elapsedMs: number | null;
  type: IntentBody['type'];
  playerId: string;
  targetId: string | null;
  text: string;
}

export interface LocationSample {
  lat: number;
  lng: number;
  accuracy: number;
  ts: number;
}

export interface SharedLocation extends LocationSample {
  playerId: string;
  team: Team;
  heading: number | null;
  speed: number | null;
  suspicious?: boolean;
}

export type IntentBody =
  | { type: 'join'; name: string; color: string; avatarUrl: string | null }
  | { type: 'leave' }
  | { type: 'kick'; playerId: string }
  | { type: 'updateConfig'; config: Partial<GameConfig> }
  | { type: 'setRole'; playerId: string; role: Role }
  | { type: 'randomizeRoles'; hunters: number; seed: number }
  | { type: 'start' }
  | { type: 'pause'; emergency: boolean; reason: string | null }
  | { type: 'resume' }
  | { type: 'confirmTag'; taggerId: string | null }
  | { type: 'reportOutOfBounds'; samples: LocationSample[] }
  | { type: 'hostRevert'; playerId: string }
  | { type: 'timeUp' }
  | { type: 'endGame'; reason: 'hostEnded' | 'unsafe' };

export interface Intent {
  id: string;
  gameId: string;
  from: string;
  /** Sender's estimate of authority time; informational only. */
  sentAt: number;
  body: IntentBody;
}

export interface CommittedEvent {
  seq: number;
  gameId: string;
  intentId: string;
  from: string;
  /** Authority-clock ms at commit — the only time the reducer trusts. */
  at: number;
  body: IntentBody;
}

export interface Rejection {
  gameId: string;
  intentId: string;
  to: string;
  error: string;
}

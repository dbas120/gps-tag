import { teamOf } from './modes';
import type { GameConfig, GameState, PlayerState, Team } from './types';

export type ViewerKind = Team | 'spectator';
export type VisibilityMatrix = Record<ViewerKind, Team[]>;

/**
 * Which teams' locations each kind of viewer may receive. Stored on the game document so the
 * Firestore security rules can enforce exactly what the clients render.
 */
export function visibilityMatrix(cfg: GameConfig, phase: GameState['phase']): VisibilityMatrix {
  if (phase === 'lobby' || phase === 'ended') {
    return { hunters: ['hunters', 'prey'], prey: ['hunters', 'prey'], spectator: ['hunters', 'prey'] };
  }
  let hunters: Team[];
  let prey: Team[];
  switch (cfg.visibility) {
    case 'all':
      hunters = ['hunters', 'prey'];
      prey = ['hunters', 'prey'];
      break;
    case 'huntersVisible':
      hunters = ['hunters'];
      prey = ['hunters'];
      break;
    case 'teammates':
      hunters = ['hunters'];
      prey = ['prey'];
      break;
  }
  if (cfg.mode === 'hideSeek') {
    if (cfg.hideHidersFromSeekers) hunters = hunters.filter((t) => t !== 'prey');
    if (!cfg.hidersSeeEachOther) prey = prey.filter((t) => t !== 'prey');
  }
  const spectator: Team[] = cfg.spectatorsAllowed ? (cfg.spectatorsSeeAll ? ['hunters', 'prey'] : ['hunters']) : [];
  return { hunters, prey, spectator };
}

export function viewerKind(p: PlayerState | undefined): ViewerKind {
  if (!p || p.status !== 'active') return 'spectator';
  return teamOf(p.role);
}

export function canSee(state: GameState, viewerId: string, target: PlayerState): boolean {
  if (viewerId === target.id) return true;
  if (target.status !== 'active') return false;
  const viewer = state.players[viewerId];
  return visibilityMatrix(state.config, state.phase)[viewerKind(viewer)].includes(teamOf(target.role));
}

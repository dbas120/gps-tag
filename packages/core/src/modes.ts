import type { GameMode, PlayerState, Role, Team } from './types';

export interface ModeDef {
  mode: GameMode;
  label: string;
  tagline: string;
  hunterRole: Role;
  preyRole: Role;
  hunterLabel: string;
  hunterPlural: string;
  preyLabel: string;
  preyPlural: string;
  /** Tagged prey join the hunters instead of being eliminated. */
  convertsOnTag: boolean;
  eliminatedLabel: string;
  tagButton: string;
  confirmTitle: string;
  confirmBody: string;
  tagNotice: (name: string) => string;
  colors: { hunter: string; prey: string; out: string };
  rules: string[];
}

export const MODES: Record<GameMode, ModeDef> = {
  classic: {
    mode: 'classic',
    label: 'Classic Tag',
    tagline: 'One Tagger hunts everyone else.',
    hunterRole: 'tagger',
    preyRole: 'runner',
    hunterLabel: 'Tagger',
    hunterPlural: 'Taggers',
    preyLabel: 'Runner',
    preyPlural: 'Runners',
    convertsOnTag: false,
    eliminatedLabel: 'Tagged',
    tagButton: 'I GOT TAGGED',
    confirmTitle: 'Were you tagged?',
    confirmBody: 'You will be out of the game. Only confirm if the Tagger physically tagged you.',
    tagNotice: (n) => `${n} was tagged!`,
    colors: { hunter: '#E53935', prey: '#43A047', out: '#9E9E9E' },
    rules: [
      'The Tagger chases everyone else inside the circle.',
      'If you get physically tagged, press “I GOT TAGGED” on your own phone.',
      'Tagged players are out.',
      'The Tagger wins when every Runner is tagged. Runners win if anyone survives the timer.',
    ],
  },
  infection: {
    mode: 'infection',
    label: 'Infection',
    tagline: 'Every tag grows the horde.',
    hunterRole: 'infected',
    preyRole: 'survivor',
    hunterLabel: 'Infected',
    hunterPlural: 'Infected',
    preyLabel: 'Survivor',
    preyPlural: 'Survivors',
    convertsOnTag: true,
    eliminatedLabel: 'Infected',
    tagButton: 'I’M INFECTED',
    confirmTitle: 'Were you infected?',
    confirmBody: 'You will join the Infected and start chasing the remaining Survivors.',
    tagNotice: (n) => `${n} has been infected!`,
    colors: { hunter: '#FB8C00', prey: '#43A047', out: '#9E9E9E' },
    rules: [
      'The Infected chase the Survivors.',
      'If you get physically tagged, press “I’M INFECTED” on your own phone.',
      'You turn orange and join the Infected.',
      'The Infected win when nobody is left uninfected. Survivors win if anyone is uninfected when time runs out.',
    ],
  },
  hideSeek: {
    mode: 'hideSeek',
    label: 'Hide & Seek Tag',
    tagline: 'Hide first. Then run.',
    hunterRole: 'seeker',
    preyRole: 'hider',
    hunterLabel: 'Seeker',
    hunterPlural: 'Seekers',
    preyLabel: 'Hider',
    preyPlural: 'Hiders',
    convertsOnTag: false,
    eliminatedLabel: 'Found',
    tagButton: 'I’VE BEEN FOUND',
    confirmTitle: 'Were you found?',
    confirmBody: 'You will be out of this round. Only confirm if a Seeker physically found and tagged you.',
    tagNotice: (n) => `${n} has been found!`,
    colors: { hunter: '#E53935', prey: '#43A047', out: '#9E9E9E' },
    rules: [
      'Hiders get a head start to hide while Seekers wait.',
      'When the head start ends, Seekers start searching.',
      'If you are found and tagged, press “I’VE BEEN FOUND” on your own phone.',
      'Seekers win when every Hider is found. Hiders win if anyone stays hidden until the timer ends.',
    ],
  },
};

const HUNTER_ROLES: Role[] = ['tagger', 'infected', 'seeker'];

export function teamOf(role: Role): Team {
  return HUNTER_ROLES.includes(role) ? 'hunters' : 'prey';
}

export function roleFor(mode: GameMode, team: Team): Role {
  return team === 'hunters' ? MODES[mode].hunterRole : MODES[mode].preyRole;
}

export function roleLabel(mode: GameMode, role: Role): string {
  return teamOf(role) === 'hunters' ? MODES[mode].hunterLabel : MODES[mode].preyLabel;
}

export function statusLabel(mode: GameMode, p: PlayerState): string {
  if (p.status === 'left') return 'Left';
  if (p.status === 'spectator') return 'Spectating';
  if (p.status === 'eliminated') {
    if (p.eliminationReason === 'boundary') return 'Out of bounds';
    if (p.eliminationReason === 'host') return 'Removed';
    return MODES[mode].eliminatedLabel;
  }
  return roleLabel(mode, p.role);
}

export function markerColor(mode: GameMode, p: PlayerState): string {
  const c = MODES[mode].colors;
  if (p.status !== 'active') return c.out;
  return teamOf(p.role) === 'hunters' ? c.hunter : c.prey;
}

/** Whether this player should currently see the tag/infect/found button. */
export function canConfirmTag(p: PlayerState | undefined): boolean {
  return !!p && p.status === 'active' && teamOf(p.role) === 'prey';
}

export const PLAYER_COLORS = [
  '#1E88E5', '#8E24AA', '#00ACC1', '#3949AB', '#6D4C41', '#D81B60',
  '#00897B', '#5E35B1', '#039BE5', '#7CB342', '#F4511E', '#546E7A',
];

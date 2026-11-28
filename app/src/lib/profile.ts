import { create } from 'zustand';
import { PLAYER_COLORS } from '@gpstag/core';
import { loadJSON, saveJSON } from './storage';

export type MapTheme = 'system' | 'light' | 'dark';
export type MapStyleKind = 'streets' | 'outdoors' | 'satellite';

export interface Profile {
  name: string;
  color: string;
  avatarUrl: string | null;
  ageConfirmed: boolean;
  locationConsent: boolean;
  units: 'metric' | 'imperial';
  mapTheme: MapTheme;
  mapStyle: MapStyleKind;
  voiceAlerts: boolean;
  haptics: boolean;
  backgroundTracking: boolean;
}

const DEFAULT: Profile = {
  name: '',
  color: PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)],
  avatarUrl: null,
  ageConfirmed: false,
  locationConsent: false,
  units: 'metric',
  mapTheme: 'system',
  mapStyle: 'streets',
  voiceAlerts: true,
  haptics: true,
  backgroundTracking: true,
};

interface ProfileStore extends Profile {
  update(p: Partial<Profile>): void;
  reset(): void;
}

export const useProfile = create<ProfileStore>((set, get) => ({
  ...DEFAULT,
  ...loadJSON<Partial<Profile>>('profile', {}),
  update(p) {
    set(p);
    const { update: _u, reset: _r, ...data } = { ...get(), ...p };
    saveJSON('profile', data);
  },
  reset() {
    set(DEFAULT);
    saveJSON('profile', DEFAULT);
  },
}));

export const isOnboarded = (p: Profile) => p.ageConfirmed && p.locationConsent && p.name.trim().length > 0;

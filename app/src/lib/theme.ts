import { useColorScheme } from 'react-native';
import { useProfile } from './profile';

const light = {
  dark: false,
  bg: '#F6F8FC',
  surface: '#FFFFFF',
  surfaceAlt: '#EEF2F8',
  text: '#1F1F1F',
  textMuted: '#5F6368',
  border: '#DADCE0',
  primary: '#0B57D0',
  primaryText: '#FFFFFF',
  danger: '#D93025',
  warning: '#F29900',
  success: '#188038',
  shadow: '#000000',
  overlay: 'rgba(32,33,36,0.45)',
};

const dark: typeof light = {
  dark: true,
  bg: '#111418',
  surface: '#1E2227',
  surfaceAlt: '#2A2F36',
  text: '#E8EAED',
  textMuted: '#9AA0A6',
  border: '#3C4043',
  primary: '#8AB4F8',
  primaryText: '#0B1A33',
  danger: '#F28B82',
  warning: '#FDD663',
  success: '#81C995',
  shadow: '#000000',
  overlay: 'rgba(0,0,0,0.55)',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  const system = useColorScheme();
  const pref = useProfile((p) => p.mapTheme);
  const isDark = pref === 'dark' || (pref === 'system' && system === 'dark');
  return isDark ? dark : light;
}

export const MAP_STYLES = {
  streets: { light: 'mapbox://styles/mapbox/streets-v12', dark: 'mapbox://styles/mapbox/dark-v11' },
  outdoors: { light: 'mapbox://styles/mapbox/outdoors-v12', dark: 'mapbox://styles/mapbox/dark-v11' },
  satellite: { light: 'mapbox://styles/mapbox/satellite-streets-v12', dark: 'mapbox://styles/mapbox/satellite-streets-v12' },
} as const;

export function useMapStyleURL(): string {
  const t = useTheme();
  const kind = useProfile((p) => p.mapStyle);
  return MAP_STYLES[kind][t.dark ? 'dark' : 'light'];
}

import Constants from 'expo-constants';

interface Extra {
  mapboxToken: string;
  lanService: string;
  firebase: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    storageBucket: string;
    messagingSenderId: string;
    appId: string;
  };
  useEmulators: boolean;
  eas?: { projectId?: string };
}

export const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
export const firebaseConfigured = !!extra.firebase?.apiKey && !!extra.firebase?.projectId;
export const mapboxConfigured = !!extra.mapboxToken;

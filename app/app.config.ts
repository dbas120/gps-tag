import type { ExpoConfig } from 'expo/config';

const LAN_SERVICE = 'gpstaglan';
const NEARBY_SERVICE = 'gpstag';

const config: ExpoConfig = {
  name: 'GPS Tag',
  slug: 'gps-tag',
  scheme: 'gpstag',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'app.gpstag',
    supportsTablet: false,
    infoPlist: {
      NSLocalNetworkUsageDescription:
        'GPS Tag finds and talks to nearby players on the same Wi-Fi so you can play without internet.',
      UIBackgroundModes: ['location', 'remote-notification'],
    },
    associatedDomains: ['applinks:gpstag.app'],
  },
  android: {
    package: 'app.gpstag',
    adaptiveIcon: {
      backgroundColor: '#0B57D0',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    permissions: [
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'BLUETOOTH_SCAN',
      'BLUETOOTH_CONNECT',
      'BLUETOOTH_ADVERTISE',
      'NEARBY_WIFI_DEVICES',
      'ACCESS_WIFI_STATE',
      'CHANGE_WIFI_STATE',
      'CHANGE_WIFI_MULTICAST_STATE',
      'ACCESS_NETWORK_STATE',
      'POST_NOTIFICATIONS',
      'VIBRATE',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host: 'gpstag.app', pathPrefix: '/join' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    [
      'expo-location',
      {
        locationWhenInUsePermission: 'GPS Tag shows your position on the game map and shares it with players in your game.',
        locationAlwaysAndWhenInUsePermission:
          'Keeps the game running with your screen off so you can put the phone in your pocket while you play.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    ['expo-camera', { cameraPermission: 'Scan a game QR code to join.', recordAudioAndroid: false }],
    ['expo-notifications', { color: '#0B57D0' }],
    ['@rnmapbox/maps', {}],
    // Listed before expo-nearby-connections: Info.plist mods run in reverse, so this merges after it.
    ['./plugins/withBonjourServices', { services: [`_${NEARBY_SERVICE}._tcp`, `_${NEARBY_SERVICE}._udp`, `_${LAN_SERVICE}._tcp`] }],
    [
      'expo-nearby-connections',
      {
        bonjourServicesName: NEARBY_SERVICE,
        localNetworkUsagePermissionText: 'GPS Tag connects directly to nearby players when there is no internet.',
        bluetoothUsagePermissionText: 'GPS Tag uses Bluetooth to keep your game in sync when there is no internet.',
      },
    ],
  ],
  experiments: { typedRoutes: false },
  extra: {
    mapboxToken: process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '',
    lanService: LAN_SERVICE,
    firebase: {
      apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
      authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
      projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
      storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
      messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
      appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
    },
    useEmulators: process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATORS === '1',
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};

export default config;

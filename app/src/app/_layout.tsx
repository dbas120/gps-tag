import '@/lib/location';
import { useEffect } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setupNotifications } from '@/lib/alerts';
import { ensureSignedIn } from '@/lib/firebase';
import { useHistory } from '@/lib/history';
import { useTheme } from '@/lib/theme';
import { gameManager } from '@/game/manager';
import { watchInternet } from '@/net/connectivity';

export default function RootLayout() {
  const t = useTheme();

  useEffect(() => {
    const stop = watchInternet((online) => {
      if (!online) return;
      void ensureSignedIn().then((uid) => {
        void setupNotifications(uid);
        void useHistory.getState().sync();
      });
    });
    void gameManager.resume().then((s) => {
      const st = s?.state;
      if (!st) return;
      router.push(st.phase === 'lobby' ? `/lobby/${st.id}` : `/game/${st.id}`);
    });
    return stop;
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.surface },
          headerTintColor: t.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: t.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="create" options={{ title: 'Create game' }} />
        <Stack.Screen name="join" options={{ title: 'Join game' }} />
        <Stack.Screen name="lobby/[gameId]" options={{ title: 'Lobby', headerBackVisible: false, gestureEnabled: false }} />
        <Stack.Screen name="game/[gameId]" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="results/[gameId]" options={{ title: 'Results', headerBackVisible: false }} />
        <Stack.Screen name="history" options={{ title: 'Your games' }} />
        <Stack.Screen name="offline-maps" options={{ title: 'Offline maps' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>
    </SafeAreaProvider>
  );
}

import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type LatLng } from '@gpstag/core';
import { GameMap } from '@/components/GameMap';
import { Avatar, Button, styles } from '@/components/ui';
import { useGame } from '@/game/manager';
import { getLastFix } from '@/lib/location';
import * as Location from 'expo-location';
import { isOnboarded, useProfile } from '@/lib/profile';
import { useTheme } from '@/lib/theme';
import { watchInternet } from '@/net/connectivity';

export default function Home() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const profile = useProfile();
  const { state } = useGame();
  const [online, setOnline] = useState(false);
  const [me, setMe] = useState<LatLng | null>(getLastFix());

  useEffect(() => watchInternet(setOnline), []);
  useEffect(() => {
    if (!isOnboarded(profile)) return;
    Location.getForegroundPermissionsAsync()
      .then((p) => (p.granted ? Location.getLastKnownPositionAsync() : null))
      .then((l) => l && setMe({ lat: l.coords.latitude, lng: l.coords.longitude }))
      .catch(() => undefined);
  }, [profile]);

  if (!isOnboarded(profile)) return <Redirect href="/onboarding" />;
  const center = me ?? { lat: 37.7694, lng: -122.4862 };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <GameMap center={center} radiusM={400} showBoundary={false} showUser bottomInset={300} topInset={insets.top} />
      <View style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={[{ flex: 1, height: 48, borderRadius: 24, backgroundColor: t.surface, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 10 }, styles.shadow]}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: t.primary }}>GPS Tag</Text>
          <Text style={{ flex: 1, color: t.textMuted, fontSize: 13 }} numberOfLines={1}>
            {online ? 'Online' : 'No internet — nearby play still works'}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push('/settings')} style={[{ borderRadius: 24 }, styles.shadow]}>
          <Avatar name={profile.name} color={profile.color} size={48} />
        </Pressable>
      </View>

      <View style={[{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: t.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: insets.bottom + 16, gap: 12 }, styles.shadow]}>
        {state && state.phase !== 'ended' ? (
          <Pressable
            onPress={() => router.push(state.phase === 'lobby' ? `/lobby/${state.id}` : `/game/${state.id}`)}
            style={{ backgroundColor: t.primary, borderRadius: 16, padding: 14 }}
          >
            <Text style={{ color: t.primaryText, fontWeight: '800', fontSize: 16 }}>Return to {state.config.name}</Text>
            <Text style={{ color: t.primaryText, opacity: 0.85 }}>{state.phase === 'lobby' ? 'Waiting in the lobby' : 'Game in progress'} · code {state.code}</Text>
          </Pressable>
        ) : (
          <Text style={{ fontSize: 22, fontWeight: '800', color: t.text }}>Hi {profile.name}, ready to play?</Text>
        )}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button style={{ flex: 1 }} size="lg" title="Create game" onPress={() => router.push('/create')} />
          <Button style={{ flex: 1 }} size="lg" variant="secondary" title="Join game" onPress={() => router.push('/join')} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          <Button size="sm" variant="ghost" title="Offline maps" onPress={() => router.push('/offline-maps')} />
          <Button size="sm" variant="ghost" title="Your games" onPress={() => router.push('/history')} />
          <Button size="sm" variant="ghost" title="Settings" onPress={() => router.push('/settings')} />
        </View>
      </View>
    </View>
  );
}

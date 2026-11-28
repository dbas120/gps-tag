import { Alert, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { PLAYER_COLORS } from '@gpstag/core';
import { Button, Card, Field, H2, P, Screen, Segmented, Toggle } from '@/components/ui';
import { gameManager } from '@/game/manager';
import { useProfile, type MapStyleKind, type MapTheme } from '@/lib/profile';
import { Storage } from '@/lib/storage';
import { useTheme } from '@/lib/theme';

export default function Settings() {
  const t = useTheme();
  const p = useProfile();

  return (
    <Screen>
      <Card>
        <H2>Profile</H2>
        <Field label="Display name" value={p.name} maxLength={24} onChangeText={(name) => p.update({ name })} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {PLAYER_COLORS.map((c) => (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityState={{ selected: c === p.color }}
              onPress={() => p.update({ color: c })}
              style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c, borderWidth: c === p.color ? 3 : 0, borderColor: t.text }}
            />
          ))}
        </View>
      </Card>

      <Card>
        <H2>Map</H2>
        <Segmented<MapTheme>
          value={p.mapTheme}
          onChange={(mapTheme) => p.update({ mapTheme })}
          options={[
            { value: 'system', label: 'Auto' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
        <Segmented<MapStyleKind>
          value={p.mapStyle}
          onChange={(mapStyle) => p.update({ mapStyle })}
          options={[
            { value: 'streets', label: 'Streets' },
            { value: 'outdoors', label: 'Terrain' },
            { value: 'satellite', label: 'Satellite' },
          ]}
        />
        <Segmented<'metric' | 'imperial'>
          value={p.units}
          onChange={(units) => p.update({ units })}
          options={[
            { value: 'metric', label: 'Metres' },
            { value: 'imperial', label: 'Feet / miles' },
          ]}
        />
        <Button variant="ghost" title="Manage offline maps" onPress={() => router.push('/offline-maps')} />
      </Card>

      <Card>
        <H2>While playing</H2>
        <Toggle label="Speak alerts aloud" hint="So you don't have to look at your phone while running" value={p.voiceAlerts} onChange={(voiceAlerts) => p.update({ voiceAlerts })} />
        <Toggle label="Vibrate on alerts" value={p.haptics} onChange={(haptics) => p.update({ haptics })} />
        <Toggle
          label="Keep tracking with the screen off"
          hint="Uses background location during games only. Turn off to share location only while the app is open."
          value={p.backgroundTracking}
          onChange={(backgroundTracking) => p.update({ backgroundTracking })}
        />
      </Card>

      <Card>
        <H2>Privacy</H2>
        <P muted>Your location is shared only with players in your current game, only as the host’s visibility rules allow, and only while you are an active player. Leaving a game stops sharing immediately.</P>
        <Button
          variant="danger"
          title="Reset app data"
          onPress={() =>
            Alert.alert('Reset everything?', 'Leaves any current game and deletes your profile, history and saved games from this phone.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Reset',
                style: 'destructive',
                onPress: async () => {
                  await gameManager.close({ leave: true });
                  await Storage.clearAsync();
                  useProfile.getState().reset();
                  router.replace('/onboarding');
                },
              },
            ])
          }
        />
      </Card>
    </Screen>
  );
}

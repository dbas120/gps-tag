import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { PLAYER_COLORS } from '@gpstag/core';
import { Avatar, Button, Card, Field, H1, P, Screen, Toggle } from '@/components/ui';
import { requestForeground } from '@/lib/location';
import { useProfile } from '@/lib/profile';
import { useTheme } from '@/lib/theme';

export default function Onboarding() {
  const t = useTheme();
  const profile = useProfile();
  const [name, setName] = useState(profile.name);
  const [color, setColor] = useState(profile.color);
  const [age, setAge] = useState(profile.ageConfirmed);
  const [consent, setConsent] = useState(profile.locationConsent);
  const [underAge, setUnderAge] = useState(false);
  const [locOk, setLocOk] = useState<boolean | null>(null);

  const done = name.trim().length > 0 && age && consent;

  if (underAge) {
    return (
      <Screen>
        <H1>Ask a parent or guardian</H1>
        <P>GPS Tag shares your live location with other players, so it is for people aged 13 and over. Players under 13 need a parent or guardian to set up and supervise the game on their behalf.</P>
        <Button title="Go back" variant="secondary" onPress={() => setUnderAge(false)} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ height: 24 }} />
      <H1>Welcome to GPS Tag</H1>
      <P muted>Real-world tag on a live map. Pick a name other players will see.</P>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={name || '?'} color={color} size={56} />
          <View style={{ flex: 1 }}>
            <Field label="Display name" value={name} onChangeText={setName} maxLength={24} placeholder="e.g. Sam" autoCapitalize="words" />
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {PLAYER_COLORS.map((c) => (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityLabel={`Colour ${c}`}
              accessibilityState={{ selected: c === color }}
              onPress={() => setColor(c)}
              style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: c === color ? 3 : 0, borderColor: t.text }}
            />
          ))}
        </View>
      </Card>

      <Card>
        <Text style={{ fontWeight: '700', fontSize: 16, color: t.text }}>How your location is used</Text>
        <P muted>
          During a game, your position is shared only with players in that game, and only as the host’s visibility rules allow (for example, Seekers may not see Hiders). Sharing stops when you are out, leave
          the game, or the game ends. Nothing is shared outside a game.
        </P>
        <P muted>Play safely: stay off roads and private property, keep the phone in your pocket — the app speaks important alerts aloud.</P>
        <Toggle label="I understand and agree to share my location during games" value={consent} onChange={setConsent} />
        <Toggle label="I am 13 years old or older" value={age} onChange={setAge} />
        {!age && <Button title="I am under 13" variant="ghost" size="sm" onPress={() => setUnderAge(true)} />}
      </Card>

      <Card>
        <Text style={{ fontWeight: '700', fontSize: 16, color: t.text }}>Location permission</Text>
        <P muted>GPS works without internet or cell signal. Allow location so the map can show where you are.</P>
        <Button
          title={locOk ? 'Location allowed' : 'Allow location'}
          variant={locOk ? 'success' : 'secondary'}
          onPress={async () => setLocOk(await requestForeground())}
        />
        {locOk === false && <P muted>You can enable location later in system settings.</P>}
      </Card>

      <Button
        title="Let's play"
        size="lg"
        disabled={!done}
        onPress={() => {
          useProfile.getState().update({ name: name.trim(), color, ageConfirmed: age, locationConsent: consent });
          router.replace('/');
        }}
      />
    </Screen>
  );
}

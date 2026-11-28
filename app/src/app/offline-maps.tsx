import { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { formatDistance } from '@gpstag/core';
import { Button, Card, H2, P, Screen, Stepper } from '@/components/ui';
import { mapboxConfigured } from '@/lib/env';
import { getLastFix } from '@/lib/location';
import { groupPacks, useOfflineMaps } from '@/lib/offlineMaps';
import { useProfile } from '@/lib/profile';
import { useTheme } from '@/lib/theme';

const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);

export default function OfflineMaps() {
  const t = useTheme();
  const units = useProfile((p) => p.units);
  const { packs, refresh, download, remove } = useOfflineMaps();
  const [radius, setRadius] = useState(1500);
  const groups = groupPacks(packs);
  const total = groups.reduce((a, g) => a + g.sizeBytes, 0);

  useEffect(() => {
    void refresh();
    const i = setInterval(() => void refresh(), 3000);
    return () => clearInterval(i);
  }, [refresh]);

  if (!mapboxConfigured) {
    return (
      <Screen>
        <P>Offline maps need a Mapbox token (EXPO_PUBLIC_MAPBOX_TOKEN).</P>
      </Screen>
    );
  }

  return (
    <Screen>
      <Card>
        <H2>Download an area</H2>
        <P muted>Download while you have Wi-Fi or data. Streets, paths, parks, buildings, terrain and labels are saved for light and dark maps, so the map works with no signal.</P>
        <Stepper label="Radius around you" value={radius} step={250} min={250} max={10000} format={(v) => formatDistance(v, units)} onChange={setRadius} />
        <Button
          title="Download around my location"
          onPress={() => {
            const fix = getLastFix();
            if (!fix) return Alert.alert('Location needed', 'Open the map first so the app knows where you are.');
            download(`Around me (${formatDistance(radius, units)})`, fix, radius).catch((e) => Alert.alert('Download failed', String(e?.message ?? e)));
          }}
        />
        <P muted>Tip: from a game lobby you can download exactly that game’s area.</P>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row' }}>
          <H2>Saved areas</H2>
          <View style={{ flex: 1 }} />
          <Text style={{ color: t.textMuted }}>{mb(total)} used</Text>
        </View>
        {groups.length === 0 && <P muted>No areas downloaded yet.</P>}
        {groups.map((g) => (
          <View key={g.key} style={{ gap: 6, paddingVertical: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: t.text }}>{g.label}</Text>
                <Text style={{ color: t.textMuted, fontSize: 12 }}>
                  {g.createdAt ? new Date(g.createdAt).toLocaleDateString() : ''} · {mb(g.sizeBytes)} · {g.complete ? 'Ready offline' : `${Math.round(g.percentage)}%`}
                </Text>
              </View>
              <Button
                size="sm"
                variant="ghost"
                title="Delete"
                onPress={() =>
                  Alert.alert('Delete this area?', undefined, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: () => g.names.forEach((n) => void remove(n)) },
                  ])
                }
              />
            </View>
            {!g.complete && (
              <View style={{ height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt }}>
                <View style={{ width: `${Math.min(100, g.percentage)}%`, height: 6, borderRadius: 3, backgroundColor: t.primary }} />
              </View>
            )}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

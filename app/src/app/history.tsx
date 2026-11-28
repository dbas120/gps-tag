import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatClock, MODES } from '@gpstag/core';
import { Card, H2, P, Screen } from '@/components/ui';
import { personalStats, useHistory } from '@/lib/history';
import { useTheme } from '@/lib/theme';

export default function History() {
  const t = useTheme();
  const items = useHistory((h) => h.items);
  const s = personalStats(items);
  const unsynced = items.filter((i) => !i.synced).length;

  return (
    <Screen>
      <Card>
        <H2>Your stats</H2>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 }}>
          {[
            ['Games', String(s.games)],
            ['Wins', String(s.wins)],
            ['Tags made', String(s.tags)],
            ['Times caught', String(s.timesCaught)],
            ['Best survival', formatClock(s.bestSurvivalMs)],
            ['Avg survival', formatClock(s.avgSurvivalMs)],
          ].map(([k, v]) => (
            <View key={k} style={{ width: '33%' }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: t.text }}>{v}</Text>
              <Text style={{ color: t.textMuted, fontSize: 12 }}>{k}</Text>
            </View>
          ))}
        </View>
        {unsynced > 0 && <P muted>{unsynced} game(s) saved on this phone; they will sync when you are online.</P>}
      </Card>
      {items.length === 0 && <P muted>Games you play will show up here.</P>}
      {items.map((i) => (
        <Pressable key={i.gameId} onPress={() => router.push(`/results/${i.gameId}`)}>
          <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', fontSize: 16, color: t.text }}>{i.name}</Text>
              <Text style={{ color: t.textMuted }}>
                {MODES[i.result.mode].label} · {new Date(i.playedAt).toLocaleDateString()} · {i.result.playerCount} players
              </Text>
            </View>
            <Text style={{ fontWeight: '800', color: i.won ? t.success : t.textMuted }}>{i.won ? 'WON' : 'LOST'}</Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

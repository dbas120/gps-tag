import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatClock, MODES, roleLabel, winnerLabel, type GameResult, type HistoryEntry } from '@gpstag/core';
import { Avatar, Button, Card, H2, P, Screen } from '@/components/ui';
import { gameManager, useGame } from '@/game/manager';
import { useHistory } from '@/lib/history';
import { useTheme } from '@/lib/theme';

export default function Results() {
  const t = useTheme();
  const { gameId } = useLocalSearchParams<{ gameId: string }>();
  const { session, state } = useGame();
  const saved = useHistory((h) => h.items.find((i) => i.gameId === gameId));
  const live = state?.id === gameId && state.result ? state : null;
  const result: GameResult | undefined = live?.result ?? saved?.result;
  const timeline: HistoryEntry[] = live?.history ?? saved?.timeline ?? [];
  const meId = session?.playerId ?? saved?.playerId;
  const reopened = state?.id === gameId && state.phase === 'running';

  if (reopened) {
    return (
      <Screen>
        <P>The host restored a player — the game is back on!</P>
        <Button title="Back to the game" size="lg" onPress={() => router.replace(`/game/${gameId}`)} />
      </Screen>
    );
  }
  if (!result) {
    return (
      <Screen>
        <P>Results are not available.</P>
        <Button title="Home" onPress={() => router.replace('/')} />
      </Screen>
    );
  }
  const mode = MODES[result.mode];
  const won = result.winner && result.rankings.find((r) => r.playerId === meId)?.team === result.winner;

  return (
    <Screen>
      <Card style={{ alignItems: 'center', backgroundColor: result.winner === 'hunters' ? mode.colors.hunter : result.winner === 'prey' ? mode.colors.prey : t.surfaceAlt }}>
        <Text style={{ fontSize: 28, fontWeight: '900', color: result.winner ? '#fff' : t.text, textAlign: 'center' }}>{winnerLabel(result)}</Text>
        {result.winner && <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{won ? 'Your team won!' : 'Better luck next time'}</Text>}
        <Text style={{ color: result.winner ? '#fff' : t.textMuted }}>
          {mode.label} · {{ allCaught: 'everyone was caught', timeUp: 'time ran out', huntersGone: `no ${mode.hunterPlural} left`, hostEnded: 'ended by host', unsafe: 'stopped for safety' }[result.reason]}
        </Text>
      </Card>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat label="Duration" value={formatClock(result.durationMs)} />
        <Stat label="Players" value={String(result.playerCount)} />
        <Stat label={result.mode === 'infection' ? 'Infected' : 'Tags'} value={String(result.mode === 'infection' ? result.infectedCount : result.totalTags)} />
      </View>

      <Card>
        <H2>Rankings</H2>
        {result.rankings.map((r) => (
          <View key={r.playerId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ width: 26, fontSize: 16, fontWeight: '800', color: t.textMuted }}>{r.rank}</Text>
            <Avatar name={r.name} color={r.team === 'hunters' ? mode.colors.hunter : mode.colors.prey} size={32} dim={!r.survived && r.team === 'prey'} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: t.text }}>
                {r.name}
                {r.playerId === meId ? ' (you)' : ''}
              </Text>
              <Text style={{ fontSize: 12, color: t.textMuted }}>
                {roleLabel(result.mode, r.initialRole)}
                {r.initialRole !== r.finalRole ? ` → ${roleLabel(result.mode, r.finalRole)}` : ''}
                {r.survived ? ' · survived' : ` · ${r.eliminationReason === 'boundary' ? 'out of bounds' : mode.eliminatedLabel.toLowerCase()} at ${formatClock(r.survivalMs)}`}
              </Text>
            </View>
            {r.tagCount > 0 && <Text style={{ fontWeight: '700', color: t.text }}>{r.tagCount} tag{r.tagCount > 1 ? 's' : ''}</Text>}
          </View>
        ))}
      </Card>

      <Card>
        <H2>Game history</H2>
        {timeline.map((h) => (
          <Text key={h.seq} style={{ color: t.text }}>
            <Text style={{ color: t.textMuted, fontVariant: ['tabular-nums'] }}>{h.elapsedMs !== null ? formatClock(h.elapsedMs) : '—'} </Text>
            {h.text}
          </Text>
        ))}
      </Card>

      <Button
        title="Done"
        size="lg"
        onPress={async () => {
          if (gameManager.ref?.gameId === gameId) await gameManager.close({ leave: false });
          router.replace('/');
        }}
      />
      <Button title="Your stats" variant="ghost" onPress={() => router.push('/history')} />
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <Card style={{ flex: 1, alignItems: 'center', gap: 2, padding: 12 }}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: t.text }}>{value}</Text>
      <Text style={{ color: t.textMuted, fontSize: 12 }}>{label}</Text>
    </Card>
  );
}

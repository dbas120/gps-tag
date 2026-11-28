import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { formatClock, markerColor, MODES, statusLabel, type GameSession, type GameState } from '@gpstag/core';
import { useTheme } from '@/lib/theme';
import { Avatar, Button, Divider } from './ui';

/** Host moderation: fix disputed or accidental confirmations, remove players, pause or stop. */
export function HostPanel({ visible, onClose, session, state }: { visible: boolean; onClose: () => void; session: GameSession; state: GameState }) {
  const t = useTheme();
  const paused = state.pause.since !== null;
  const players = Object.values(state.players)
    .filter((p) => p.status !== 'spectator')
    .sort((a, b) => a.name.localeCompare(b.name));
  const confirm = (title: string, msg: string, go: () => void, destructive = true) =>
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', style: destructive ? 'destructive' : 'default', onPress: go },
    ]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16 }}>
          <Text style={{ flex: 1, fontSize: 22, fontWeight: '800', color: t.text }}>Host controls</Text>
          <Button title="Done" variant="ghost" size="sm" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {state.config.hostCanPause || paused ? (
              <Button
                style={{ flex: 1 }}
                title={paused ? 'Resume game' : 'Pause game'}
                variant={paused ? 'success' : 'secondary'}
                onPress={() => session.submit(paused ? { type: 'resume' } : { type: 'pause', emergency: false, reason: null })}
              />
            ) : null}
            <Button
              style={{ flex: 1 }}
              title="End game"
              variant="secondary"
              onPress={() => confirm('End the game?', 'Results will be shown to everyone.', () => session.submit({ type: 'endGame', reason: 'hostEnded' }))}
            />
          </View>
          <Button
            title="Stop — conditions unsafe"
            variant="danger"
            onPress={() => confirm('Stop the game for safety?', 'Everyone is told to stop immediately.', () => session.submit({ type: 'endGame', reason: 'unsafe' }))}
          />
          <Divider />
          <Text style={{ fontSize: 13, fontWeight: '700', color: t.textMuted }}>PLAYERS</Text>
          {players.map((p) => {
            const caught = p.caughtAtElapsedMs !== null;
            const loc = session.locations.get(p.id);
            return (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                <Avatar name={p.name} color={markerColor(state.config.mode, p)} size={34} dim={p.status === 'left'} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontWeight: '600', color: t.text }}>
                    {p.name}
                    {p.id === state.hostId ? ' (host)' : ''}
                    {loc?.suspicious ? ' ⚠︎' : ''}
                  </Text>
                  <Text style={{ fontSize: 12, color: t.textMuted }}>
                    {statusLabel(state.config.mode, p)}
                    {caught ? ` at ${formatClock(p.caughtAtElapsedMs!)}` : ''}
                    {loc?.suspicious ? ' · location looks unusual' : ''}
                  </Text>
                </View>
                {caught && (state.config.hostModeration || (state.config.mode === 'infection' && state.config.infectedCanBeCured)) && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      confirm(`Restore ${p.name}?`, `Undo their ${MODES[state.config.mode].eliminatedLabel.toLowerCase()} status.`, () => session.submit({ type: 'hostRevert', playerId: p.id }), false)
                    }
                    style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: t.surfaceAlt }}
                  >
                    <Text style={{ color: t.primary, fontWeight: '700' }}>Restore</Text>
                  </Pressable>
                )}
                {p.id !== state.hostId && p.status !== 'left' && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => confirm(`Remove ${p.name}?`, 'They will stop sharing location and cannot rejoin.', () => session.submit({ type: 'kick', playerId: p.id }))}
                    style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: t.surfaceAlt }}
                  >
                    <Text style={{ color: t.danger, fontWeight: '700' }}>Remove</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
          <Divider />
          <Text style={{ fontSize: 13, fontWeight: '700', color: t.textMuted }}>GAME HISTORY</Text>
          {[...state.history].reverse().slice(0, 40).map((h) => (
            <Text key={h.seq} style={{ color: t.text, fontSize: 14 }}>
              <Text style={{ color: t.textMuted, fontVariant: ['tabular-nums'] }}>{h.elapsedMs !== null ? formatClock(h.elapsedMs) : '—'} </Text>
              {h.text}
            </Text>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { Alert, Pressable, Share, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import {
  describeConfig,
  inviteUrl,
  markerColor,
  MODES,
  roleLabel,
  teamOf,
  type GameState,
  type PlayerState,
} from '@gpstag/core';
import { GameMap } from '@/components/GameMap';
import { ConnectionBadge, Toasts } from '@/components/Hud';
import { Avatar, Button, Card, Chip, H2, P, Screen, Stepper } from '@/components/ui';
import { gameManager, useGame } from '@/game/manager';
import { randomSeed } from '@/lib/ids';
import { useOfflineMaps } from '@/lib/offlineMaps';
import { useTheme } from '@/lib/theme';

export default function Lobby() {
  const t = useTheme();
  const { session, state, ref } = useGame();
  const [hunters, setHunters] = useState(1);

  useEffect(() => {
    if (state && state.phase !== 'lobby') router.replace(`/game/${state.id}`);
  }, [state]);

  if (!session || !ref) {
    return (
      <Screen>
        <P>This game is no longer open on this phone.</P>
        <Button title="Home" onPress={() => router.replace('/')} />
      </Screen>
    );
  }

  const leave = () =>
    Alert.alert('Leave game?', undefined, [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          await gameManager.close({ leave: true });
          router.replace('/');
        },
      },
    ]);

  if (!state || !state.players[session.playerId]) {
    return (
      <Screen>
        <Toasts />
        <Card>
          <H2>Joining game {ref.code}…</H2>
          <P muted>
            {state ? 'Waiting for the host to accept you.' : 'Looking for the game online and nearby. If you are offline, stay close to the host or on the same Wi-Fi.'}
          </P>
          <ConnectionBadge status={session.connectionStatus()} pending={session.pendingCount} />
        </Card>
        <Button title="Cancel" variant="secondary" onPress={leave} />
      </Screen>
    );
  }

  const isHost = state.hostId === session.playerId;
  const mode = MODES[state.config.mode];
  const players = Object.values(state.players)
    .filter((p) => p.status !== 'left')
    .sort((a, b) => a.joinedAt - b.joinedAt);
  const url = inviteUrl({ code: state.code, gameId: state.id, offline: state.config.offlineEnabled });
  const huntersNow = players.filter((p) => teamOf(p.role) === 'hunters').length;

  return (
    <Screen>
      <Toasts />
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={{ height: 200 }}>
          <GameMap
            center={state.config.circle.center}
            radiusM={state.config.circle.startRadiusM}
            finalRadiusM={state.config.circle.finalRadiusM}
            zones={state.config.exclusionZones}
            markers={session.visibleLocations().map((v) => ({ id: v.player.id, lat: v.loc.lat, lng: v.loc.lng, color: v.player.color, label: v.player.name, stale: v.stale }))}
          />
        </View>
        <View style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: t.text }}>{state.config.name}</Text>
            <Text style={{ color: t.textMuted }}>
              {mode.label} · {players.length}/{state.config.maxPlayers} players
            </Text>
          </View>
          <ConnectionBadge status={session.connectionStatus()} pending={session.pendingCount} />
        </View>
      </Card>

      <Card style={{ alignItems: 'center' }}>
        <Text style={{ color: t.textMuted, fontWeight: '700' }}>GAME CODE</Text>
        <Pressable onPress={() => Clipboard.setStringAsync(state.code)} accessibilityHint="Copies the code">
          <Text style={{ fontSize: 40, letterSpacing: 8, fontWeight: '900', color: t.text }}>{state.code}</Text>
        </Pressable>
        <View style={{ backgroundColor: '#fff', padding: 10, borderRadius: 12 }}>
          <QRCode value={url} size={160} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button size="sm" variant="secondary" title="Share invite" onPress={() => Share.share({ message: `Join my GPS Tag game "${state.config.name}" with code ${state.code}\n${url}` })} />
          <Button size="sm" variant="secondary" title="Copy link" onPress={() => Clipboard.setStringAsync(url)} />
        </View>
        {state.config.offlineEnabled && <P muted style={{ textAlign: 'center' }}>No internet? Nearby phones can find this game under Join → Nearby games.</P>}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <H2>Players</H2>
          <View style={{ flex: 1 }} />
          <Text style={{ color: t.textMuted }}>
            {huntersNow} {huntersNow === 1 ? mode.hunterLabel : mode.hunterPlural}
          </Text>
        </View>
        {players.map((p) => (
          <PlayerRow key={p.id} p={p} state={state} isHost={isHost} meId={session.playerId} online={p.id === session.playerId || !!session.locations.get(p.id)} onToggle={() =>
            session.submit({ type: 'setRole', playerId: p.id, role: teamOf(p.role) === 'hunters' ? mode.preyRole : mode.hunterRole })
          } onKick={() =>
            Alert.alert(`Remove ${p.name}?`, undefined, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => session.submit({ type: 'kick', playerId: p.id }) },
            ])
          } />
        ))}
        {isHost && (
          <>
            <P muted>Tap a role to switch it.</P>
            <Stepper label={`Random ${mode.hunterPlural}`} value={hunters} step={1} min={1} max={Math.max(1, players.length - 1)} format={String} onChange={setHunters} />
            <Button variant="secondary" title="Shuffle roles" onPress={() => session.submit({ type: 'randomizeRoles', hunters, seed: randomSeed() })} />
          </>
        )}
      </Card>

      <Card>
        <H2>Rules</H2>
        {[...mode.rules, ...describeConfig(state.config)].map((l, i) => (
          <P key={i}>• {l}</P>
        ))}
        {isHost && <Button variant="secondary" title="Edit settings" onPress={() => router.push('/create?edit=1')} />}
        <Button
          variant="ghost"
          title="Download this area for offline play"
          onPress={() =>
            useOfflineMaps
              .getState()
              .download(state.config.name, state.config.circle.center, state.config.circle.startRadiusM)
              .then(() => Alert.alert('Downloading map', 'Check progress under Offline maps.'))
              .catch((e) => Alert.alert('Download failed', String(e?.message ?? e)))
          }
        />
      </Card>

      {isHost ? (
        <Button title={`Start ${mode.label}`} size="lg" onPress={() => session.submit({ type: 'start' })} />
      ) : (
        <P muted style={{ textAlign: 'center' }}>Waiting for the host to start…</P>
      )}
      <Button title="Leave game" variant="ghost" onPress={leave} />
    </Screen>
  );
}

function PlayerRow({
  p,
  state,
  isHost,
  meId,
  online,
  onToggle,
  onKick,
}: {
  p: PlayerState;
  state: GameState;
  isHost: boolean;
  meId: string;
  online: boolean;
  onToggle: () => void;
  onKick: () => void;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View>
        <Avatar name={p.name} color={p.color} size={38} />
        <View style={{ position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: t.surface, backgroundColor: online ? '#188038' : '#9AA0A6' }} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: t.text }}>
          {p.name}
          {p.id === meId ? ' (you)' : ''}
        </Text>
        {p.id === state.hostId && <Text style={{ fontSize: 12, color: t.textMuted }}>Host</Text>}
      </View>
      <Pressable disabled={!isHost} onPress={onToggle} accessibilityRole={isHost ? 'button' : undefined} accessibilityLabel={`Role ${roleLabel(state.config.mode, p.role)}`}>
        <Chip label={roleLabel(state.config.mode, p.role)} color={markerColor(state.config.mode, p)} />
      </Pressable>
      {isHost && p.id !== state.hostId && (
        <Pressable onPress={onKick} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`} hitSlop={8}>
          <Text style={{ color: t.danger, fontSize: 18, paddingHorizontal: 6 }}>×</Text>
        </Pressable>
      )}
    </View>
  );
}

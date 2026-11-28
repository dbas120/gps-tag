import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  bearingDeg,
  canConfirmTag,
  checkBoundary,
  compassPoint,
  distanceM,
  formatDistance,
  gameClock,
  markerColor,
  MODES,
  roleLabel,
  statusLabel,
  teamOf,
} from '@gpstag/core';
import { GameMap, type GameMapHandle, type MapMarker } from '@/components/GameMap';
import { HostPanel } from '@/components/HostPanel';
import { BoundaryBanner, MapButton, TopBar } from '@/components/Hud';
import { TagButton, TagConfirmSheet, type Suspect } from '@/components/TagConfirm';
import { Button, styles } from '@/components/ui';
import { gameManager, useGame } from '@/game/manager';
import { useProfile } from '@/lib/profile';
import { useTheme } from '@/lib/theme';

export default function GameScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { session, state } = useGame();
  const units = useProfile((p) => p.units);
  const mapTheme = useProfile((p) => p.mapTheme);
  const map = useRef<GameMapHandle>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [hostOpen, setHostOpen] = useState(false);
  const [follow, setFollow] = useState(false);

  useEffect(() => {
    if (state?.phase === 'ended') {
      const id = state.id;
      const tm = setTimeout(() => router.replace(`/results/${id}`), 2500);
      return () => clearTimeout(tm);
    }
  }, [state?.phase, state?.id]);

  const visible = session?.visibleLocations() ?? [];
  const markerKey = `${state?.seq}|` + visible.map((v) => `${v.player.id}:${v.loc.ts}:${v.player.role}:${v.player.status}:${v.stale}`).join('|');
  const markers = useMemo<MapMarker[]>(() => {
    if (!state || !session) return [];
    const isHost = state.hostId === session.playerId;
    const r = gameClock(state, session.now()).radiusM;
    return visible
      .filter((v) => v.player.id !== session.playerId)
      .map((v) => ({
        id: v.player.id,
        lat: v.loc.lat,
        lng: v.loc.lng,
        color: markerColor(state.config.mode, v.player),
        ring: v.player.color,
        label: v.player.name,
        stale: v.stale,
        warn: isHost && (checkBoundary(state.config, r, v.loc).state === 'outside' || !!v.loc.suspicious),
      }));
    // Rebuild only when a marker actually changes, not on every clock tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerKey]);

  if (!session || !state) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: t.bg }}>
        <Text style={{ color: t.text }}>This game is not open on this phone.</Text>
        <Button title="Home" onPress={() => router.replace('/')} />
      </View>
    );
  }

  const clock = gameClock(state, session.now());
  const me = session.me;
  const mode = MODES[state.config.mode];
  const isHost = state.hostId === session.playerId;
  const self = session.self;
  const myPos = self.fix ? { lat: self.fix.lat, lng: self.fix.lng } : null;
  const myTeam = me ? teamOf(me.role) : null;
  const spectating = !me || me.status !== 'active';

  // Distance to the nearest relevant player (hunters for prey, prey for hunters).
  const others = visible.filter((v) => v.player.id !== session.playerId && v.player.status === 'active');
  const targets = others.filter((v) => (myTeam === 'prey' ? teamOf(v.player.role) === 'hunters' : teamOf(v.player.role) === 'prey'));
  const nearest =
    myPos && (myTeam === 'hunters' || state.config.showDistanceToHunters)
      ? targets.map((v) => ({ v, d: distanceM(myPos, v.loc) })).sort((a, b) => a.d - b.d)[0]
      : undefined;
  const sel = selected ? visible.find((v) => v.player.id === selected) : undefined;

  const suspects: Suspect[] = Object.values(state.players)
    .filter((p) => p.status === 'active' && teamOf(p.role) === 'hunters')
    .map((p) => {
      const l = session.locations.get(p.id);
      return { id: p.id, name: p.name, color: p.color, distanceM: l && myPos ? distanceM(myPos, l) : null };
    })
    .sort((a, b) => (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9));

  const showTag = canConfirmTag(me) && clock.phase === 'active';
  const outside = self.boundary?.state === 'outside';

  const emergency = () =>
    Alert.alert('Emergency pause?', 'Everyone is told to stop where they are. Use this for injuries, traffic, or anything unsafe.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'PAUSE GAME', style: 'destructive', onPress: () => session.submit({ type: 'pause', emergency: true, reason: null }) },
    ]);

  const leave = () =>
    Alert.alert('Leave the game?', 'You will stop sharing your location and cannot win this round.', [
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

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <GameMap
        ref={map}
        center={state.config.circle.center}
        radiusM={clock.radiusM}
        finalRadiusM={state.config.circle.finalRadiusM}
        shrinking={clock.shrinking}
        zones={state.config.exclusionZones}
        markers={markers}
        selectedId={selected}
        onSelect={setSelected}
        followUser={follow}
        me={myPos}
        topInset={insets.top + 110}
        bottomInset={230}
      />

      <TopBar state={state} clock={clock} me={me} conn={session.connectionStatus()} pending={session.pendingCount} />

      <View style={{ position: 'absolute', right: 12, top: insets.top + 170, gap: 10 }}>
        <MapButton icon="◎" label="Center on me" active={follow} onPress={() => (follow ? setFollow(false) : (map.current?.recenter(), setFollow(true)))} />
        <MapButton icon="N" label="Point north" onPress={() => map.current?.northUp()} />
        <MapButton icon="◯" label="Show whole circle" onPress={() => (setFollow(false), map.current?.fitCircle())} />
        <MapButton
          icon={mapTheme === 'dark' ? '☾' : mapTheme === 'light' ? '☼' : '◐'}
          label="Map theme"
          onPress={() => useProfile.getState().update({ mapTheme: mapTheme === 'system' ? 'dark' : mapTheme === 'dark' ? 'light' : 'system' })}
        />
      </View>

      <View style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 12, gap: 10 }}>
        {outside && self.boundary && (
          <BoundaryBanner
            graceMs={self.graceRemainingMs}
            distanceOutM={-self.boundary.marginM}
            units={units}
            exempt={myTeam === 'hunters' && !state.config.huntersEliminatedByBoundary}
          />
        )}
        {clock.phase === 'paused' && (
          <View style={[{ backgroundColor: t.danger, borderRadius: 16, padding: 12 }, styles.shadow]}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16, textAlign: 'center' }}>{state.pause.emergency ? 'EMERGENCY PAUSE — stop where you are' : 'Game paused'}</Text>
            {state.pause.reason ? <Text style={{ color: '#fff', textAlign: 'center' }}>{state.pause.reason}</Text> : null}
            {isHost && <Button style={{ marginTop: 8 }} variant="secondary" title="Resume game" onPress={() => session.submit({ type: 'resume' })} />}
          </View>
        )}
        {sel && myPos && (
          <Pressable onPress={() => setSelected(null)} style={[{ backgroundColor: t.surface, borderRadius: 16, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }, styles.shadow]}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: markerColor(state.config.mode, sel.player) }} />
            <Text style={{ flex: 1, color: t.text, fontWeight: '700' }}>
              {sel.player.name} · {statusLabel(state.config.mode, sel.player)}
            </Text>
            <Text style={{ color: t.text, fontWeight: '700' }}>
              {formatDistance(distanceM(myPos, sel.loc), units)} {compassPoint(bearingDeg(myPos, sel.loc))}
            </Text>
            {sel.stale && <Text style={{ color: t.textMuted }}>· {Math.round(sel.ageMs / 1000)}s ago</Text>}
          </Pressable>
        )}

        <View style={[{ backgroundColor: t.surface, borderRadius: 20, padding: 14, gap: 10 }, styles.shadow]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: t.text }}>
                {spectating ? (me ? `${statusLabel(state.config.mode, me)} — spectating` : 'Spectating') : `You are ${/^[AEIOU]/.test(roleLabel(state.config.mode, me!.role)) ? 'an' : 'a'} ${roleLabel(state.config.mode, me!.role)}`}
              </Text>
              <Text style={{ color: t.textMuted, fontSize: 13 }}>
                {nearest
                  ? `Nearest ${myTeam === 'prey' ? mode.hunterLabel : mode.preyLabel}: ${formatDistance(nearest.d, units)} ${compassPoint(bearingDeg(myPos!, nearest.v.loc))}`
                  : self.fix
                    ? `GPS ±${Math.round(self.fix.accuracy)} m${self.boundary ? ` · ${formatDistance(Math.max(0, self.boundary.marginM), units)} to edge` : ''}`
                    : 'Waiting for GPS…'}
                {self.suspiciousReason ? ' · location check failed' : ''}
              </Text>
            </View>
            {isHost && <Button size="sm" variant="secondary" title="Host" onPress={() => setHostOpen(true)} />}
            {(state.config.anyoneCanEmergencyPause || isHost) && clock.phase !== 'paused' && clock.phase !== 'ended' && (
              <Button size="sm" variant="danger" title="SOS" onPress={emergency} accessibilityHint="Emergency pause for everyone" />
            )}
          </View>
          {showTag && <TagButton mode={state.config.mode} onPress={() => setConfirming(true)} />}
          {clock.phase === 'headStart' && myTeam === 'prey' && <Text style={{ color: t.text, textAlign: 'center', fontWeight: '700' }}>Hide now! {mode.hunterPlural} are waiting.</Text>}
          {clock.phase === 'headStart' && myTeam === 'hunters' && <Text style={{ color: t.text, textAlign: 'center', fontWeight: '700' }}>Stay put — the {mode.preyPlural} are hiding.</Text>}
          {spectating && !state.config.spectatorsAllowed && <Text style={{ color: t.textMuted, textAlign: 'center' }}>Spectating is off for this game.</Text>}
          <Button size="sm" variant="ghost" title="Leave game" onPress={leave} />
        </View>
      </View>

      <TagConfirmSheet
        visible={confirming}
        mode={state.config.mode}
        suspects={suspects}
        askWho={state.config.askWhoTagged}
        units={units}
        onCancel={() => setConfirming(false)}
        onConfirm={(taggerId) => {
          setConfirming(false);
          session.submit({ type: 'confirmTag', taggerId });
        }}
      />
      {isHost && <HostPanel visible={hostOpen} onClose={() => setHostOpen(false)} session={session} state={state} />}
    </View>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Location from 'expo-location';
import {
  defaultConfig,
  describeConfig,
  formatDistance,
  MODES,
  speedToFinishBy,
  validateConfig,
  type GameConfig,
  type GameMode,
  type LatLng,
  type VisibilityPolicy,
} from '@gpstag/core';
import { GameMap, type GameMapHandle } from '@/components/GameMap';
import { Button, Card, Field, H2, P, Screen, Segmented, Stepper, Toggle } from '@/components/ui';
import { createGameFlow } from '@/game/flows';
import { gameManager } from '@/game/manager';
import { newId } from '@/lib/ids';
import { getLastFix } from '@/lib/location';
import { useProfile } from '@/lib/profile';
import { useTheme } from '@/lib/theme';

const mins = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(s % 3600 ? 1 : 0)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

export default function CreateGame() {
  const t = useTheme();
  const units = useProfile((p) => p.units);
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const editing = edit === '1' && !!gameManager.session?.state;
  const fix = getLastFix();
  const [cfg, setCfg] = useState<GameConfig>(() =>
    editing ? gameManager.session!.state!.config : { ...defaultConfig(fix ?? { lat: 37.7694, lng: -122.4862 }), name: `${useProfile.getState().name}'s game` },
  );
  const [autoSpeed, setAutoSpeed] = useState(true);
  const [zoneMode, setZoneMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const map = useRef<GameMapHandle>(null);

  const set = (p: Partial<GameConfig>) => setCfg((c) => withSpeed({ ...c, ...p }));
  const setCircle = (p: Partial<GameConfig['circle']>) => setCfg((c) => withSpeed({ ...c, circle: { ...c.circle, ...p } }));
  const withSpeed = (c: GameConfig): GameConfig => (autoSpeed ? { ...c, circle: { ...c.circle, shrinkSpeedMps: speedToFinishBy(c, 120) } } : c);

  const setMode = (mode: GameMode) => {
    const d = defaultConfig(cfg.circle.center, mode);
    set({ mode, headStartSec: d.headStartSec, circle: { ...cfg.circle, shrinkStartSec: Math.max(cfg.circle.shrinkStartSec, d.headStartSec) } });
  };

  useEffect(() => {
    if (editing || fix) return;
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
      .then((l) => setCfg((c) => ({ ...c, circle: { ...c.circle, center: { lat: l.coords.latitude, lng: l.coords.longitude } } })))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errors = useMemo(() => validateConfig(cfg), [cfg]);
  const fitSoon = () => setTimeout(() => map.current?.fitCircle(), 50);

  const submit = async () => {
    if (errors.length) return Alert.alert('Check settings', errors.join('\n'));
    setBusy(true);
    try {
      if (editing) {
        gameManager.session!.submit({ type: 'updateConfig', config: cfg });
        router.back();
      } else {
        const r = await createGameFlow(cfg);
        if (r.forcedOffline) Alert.alert('No internet', 'Your game was created for offline play. Players can join over local Wi-Fi or Bluetooth.');
        router.replace(`/lobby/${r.gameId}`);
      }
    } catch (e) {
      Alert.alert('Could not create game', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onMapPress = (p: LatLng) => {
    if (zoneMode) {
      setCfg((c) => ({ ...c, exclusionZones: [...c.exclusionZones, { id: newId(), label: `No-go ${c.exclusionZones.length + 1}`, center: p, radiusM: 30 }] }));
      setZoneMode(false);
    } else {
      setCircle({ center: p });
    }
  };

  return (
    <Screen>
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={{ height: 280 }}>
          <GameMap
            ref={map}
            center={cfg.circle.center}
            radiusM={cfg.circle.startRadiusM}
            finalRadiusM={cfg.circle.finalRadiusM}
            zones={cfg.exclusionZones}
            onPress={onMapPress}
            onLongPress={(p) => {
              setZoneMode(true);
              onMapPress(p);
            }}
          />
        </View>
        <View style={{ padding: 12, gap: 8 }}>
          <P muted>
            {zoneMode ? 'Tap the map to place a no-go zone (roads, private property, water).' : 'Tap the map to move the centre. Long-press to add a no-go zone.'}
          </P>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button style={{ flex: 1 }} size="sm" variant="secondary" title="Use my location" onPress={() => fix && (setCircle({ center: fix }), fitSoon())} disabled={!fix} />
            <Button style={{ flex: 1 }} size="sm" variant={zoneMode ? 'danger' : 'secondary'} title={zoneMode ? 'Cancel zone' : 'Add no-go zone'} onPress={() => setZoneMode(!zoneMode)} />
            <Button style={{ flex: 1 }} size="sm" variant="secondary" title="Fit circle" onPress={() => map.current?.fitCircle()} />
          </View>
        </View>
      </Card>

      <H2>Game mode</H2>
      <View style={{ gap: 10 }}>
        {(Object.keys(MODES) as GameMode[]).map((m) => {
          const d = MODES[m];
          const on = cfg.mode === m;
          return (
            <Pressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => setMode(m)}
              style={{ borderRadius: 16, padding: 14, backgroundColor: t.surface, borderWidth: 2, borderColor: on ? t.primary : t.border, flexDirection: 'row', gap: 12, alignItems: 'center' }}
            >
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: d.colors.hunter }} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 17, fontWeight: '700', color: t.text }}>{d.label}</Text>
                <Text style={{ color: t.textMuted }}>{d.tagline}</Text>
              </View>
              <Text style={{ fontSize: 20, color: on ? t.primary : t.border }}>{on ? '●' : '○'}</Text>
            </Pressable>
          );
        })}
      </View>

      <Card>
        <H2>Game</H2>
        <Field label="Game name" value={cfg.name} onChangeText={(name) => set({ name })} maxLength={60} />
        <Stepper label="Duration" value={cfg.durationSec} step={300} min={300} max={4 * 3600} format={mins} onChange={(durationSec) => set({ durationSec })} />
        <Stepper label="Max players" value={cfg.maxPlayers} step={1} min={2} max={100} format={String} onChange={(maxPlayers) => set({ maxPlayers })} />
        <Stepper label="Start countdown" value={cfg.countdownSec} step={5} min={0} max={60} format={(v) => `${v} s`} onChange={(countdownSec) => set({ countdownSec })} />
        {cfg.mode === 'hideSeek' && (
          <Stepper label="Hider head start" hint="Seekers wait this long" value={cfg.headStartSec} step={30} min={30} max={900} format={mins} onChange={(headStartSec) => set({ headStartSec })} />
        )}
        <Toggle label="Eliminated players can spectate" value={cfg.spectatorsAllowed} onChange={(spectatorsAllowed) => set({ spectatorsAllowed })} />
      </Card>

      <Card>
        <H2>Circle</H2>
        <Stepper label="Starting radius" value={cfg.circle.startRadiusM} step={25} min={50} max={5000} format={(v) => formatDistance(v, units)} onChange={(startRadiusM) => setCircle({ startRadiusM, finalRadiusM: Math.min(cfg.circle.finalRadiusM, startRadiusM) })} />
        <Stepper label="Final radius" value={cfg.circle.finalRadiusM} step={5} min={5} max={cfg.circle.startRadiusM} format={(v) => formatDistance(v, units)} onChange={(finalRadiusM) => setCircle({ finalRadiusM })} />
        <Stepper label="Start shrinking after" value={cfg.circle.shrinkStartSec} step={60} min={0} max={Math.max(0, cfg.durationSec - 60)} format={mins} onChange={(shrinkStartSec) => setCircle({ shrinkStartSec })} />
        <Toggle
          label="Reach final size near the end"
          hint="Speed is set so the circle reaches its final size 2 minutes before time runs out"
          value={autoSpeed}
          onChange={(v) => {
            setAutoSpeed(v);
            if (v) setCfg((c) => ({ ...c, circle: { ...c.circle, shrinkSpeedMps: speedToFinishBy(c, 120) } }));
          }}
        />
        {!autoSpeed && (
          <Stepper
            label="Shrink speed"
            value={Math.round(cfg.circle.shrinkSpeedMps * 60)}
            step={1}
            min={0}
            max={300}
            format={(v) => `${v} m/min`}
            onChange={(v) => setCircle({ shrinkSpeedMps: v / 60 })}
          />
        )}
        <P muted>Shrinks at {(cfg.circle.shrinkSpeedMps * 60).toFixed(1)} m per minute, always around the same centre.</P>
        <Toggle
          label="Shrink in steps"
          hint="Off = smooth continuous shrinking (recommended)"
          value={cfg.circle.stepIntervalSec !== null}
          onChange={(v) => setCircle({ stepIntervalSec: v ? 120 : null })}
        />
        {cfg.circle.stepIntervalSec !== null && (
          <Stepper label="Step every" value={cfg.circle.stepIntervalSec} step={30} min={30} max={900} format={mins} onChange={(stepIntervalSec) => setCircle({ stepIntervalSec })} />
        )}
        <Stepper label="Out-of-bounds grace" value={cfg.outOfBoundsGraceSec} step={5} min={5} max={300} format={(v) => `${v} s`} onChange={(outOfBoundsGraceSec) => set({ outOfBoundsGraceSec })} />
        <Stepper label="Edge warning distance" value={cfg.boundaryWarningM} step={5} min={5} max={100} format={(v) => formatDistance(v, units)} onChange={(boundaryWarningM) => set({ boundaryWarningM })} />
        <Toggle label={`${MODES[cfg.mode].hunterPlural} can be eliminated by the boundary`} value={cfg.huntersEliminatedByBoundary} onChange={(huntersEliminatedByBoundary) => set({ huntersEliminatedByBoundary })} />
        {cfg.exclusionZones.map((z) => (
          <View key={z.id} style={{ gap: 4 }}>
            <Stepper
              label={z.label}
              hint="No-go zone — counts as out of bounds"
              value={z.radiusM}
              step={5}
              min={10}
              max={500}
              format={(v) => formatDistance(v, units)}
              onChange={(radiusM) => set({ exclusionZones: cfg.exclusionZones.map((x) => (x.id === z.id ? { ...x, radiusM } : x)) })}
            />
            <Button size="sm" variant="ghost" title={`Remove ${z.label}`} onPress={() => set({ exclusionZones: cfg.exclusionZones.filter((x) => x.id !== z.id) })} />
          </View>
        ))}
      </Card>

      <Card>
        <H2>Visibility</H2>
        <Segmented<VisibilityPolicy>
          value={cfg.visibility}
          onChange={(visibility) => set({ visibility })}
          options={[
            { value: 'all', label: 'Everyone' },
            { value: 'huntersVisible', label: `Only ${MODES[cfg.mode].hunterPlural}` },
            { value: 'teammates', label: 'Teammates' },
          ]}
        />
        {cfg.mode === 'hideSeek' && (
          <>
            <Toggle label="Hide Hiders from Seekers" value={cfg.hideHidersFromSeekers} onChange={(hideHidersFromSeekers) => set({ hideHidersFromSeekers })} />
            <Toggle label="Hiders can see each other" value={cfg.hidersSeeEachOther} onChange={(hidersSeeEachOther) => set({ hidersSeeEachOther })} />
          </>
        )}
        {cfg.spectatorsAllowed && <Toggle label="Spectators see all players" value={cfg.spectatorsSeeAll} onChange={(spectatorsSeeAll) => set({ spectatorsSeeAll })} />}
        <Toggle label={`Show distance to ${MODES[cfg.mode].hunterPlural}`} hint="Only when they are visible to you" value={cfg.showDistanceToHunters} onChange={(showDistanceToHunters) => set({ showDistanceToHunters })} />
      </Card>

      <Card>
        <H2>Rules & safety</H2>
        <Toggle label="Ask who made the tag" value={cfg.askWhoTagged} onChange={(askWhoTagged) => set({ askWhoTagged })} />
        <Toggle label="Host can correct disputed tags" value={cfg.hostModeration} onChange={(hostModeration) => set({ hostModeration })} />
        {cfg.mode === 'infection' && <Toggle label="Special rule: host can cure the Infected" value={cfg.infectedCanBeCured} onChange={(infectedCanBeCured) => set({ infectedCanBeCured })} />}
        <Stepper label="Required GPS accuracy" hint="Worse readings never count against anyone" value={cfg.gpsMaxAccuracyM} step={5} min={10} max={100} format={(v) => `±${v} m`} onChange={(gpsMaxAccuracyM) => set({ gpsMaxAccuracyM })} />
        <Toggle label="Players can rejoin" value={cfg.allowRejoin} onChange={(allowRejoin) => set({ allowRejoin })} />
        <Toggle label="Host can pause" value={cfg.hostCanPause} onChange={(hostCanPause) => set({ hostCanPause })} />
        <Toggle label="Anyone can trigger an emergency pause" value={cfg.anyoneCanEmergencyPause} onChange={(anyoneCanEmergencyPause) => set({ anyoneCanEmergencyPause })} />
        <Toggle
          label="Offline multiplayer"
          hint={editing ? 'Chosen when the game is created' : 'Your phone coordinates the game over Wi-Fi and Bluetooth; works with no internet'}
          value={cfg.offlineEnabled}
          disabled={editing}
          onChange={(offlineEnabled) => set({ offlineEnabled })}
        />
      </Card>

      <Card>
        <H2>Rules preview</H2>
        {[...MODES[cfg.mode].rules, ...describeConfig(cfg)].map((l, i) => (
          <P key={i}>• {l}</P>
        ))}
      </Card>

      {errors.length > 0 && <P style={{ color: t.danger }}>{errors[0]}</P>}
      <Button title={editing ? 'Save settings' : 'Create game'} size="lg" loading={busy} disabled={errors.length > 0} onPress={submit} />
    </Screen>
  );
}

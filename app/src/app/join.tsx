import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { normalizeJoinCode, parseInvite } from '@gpstag/core';
import { Button, Card, H2, P, Screen } from '@/components/ui';
import { joinGameFlow } from '@/game/flows';
import { useTheme } from '@/lib/theme';
import { discoverNearbyGames, type NearbyGame } from '@/net/discovery';

export default function Join() {
  const t = useTheme();
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(normalizeJoinCode(params.code ?? ''));
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [nearby, setNearby] = useState<NearbyGame[]>([]);
  const [perm, requestPerm] = useCameraPermissions();
  const scanned = useRef(false);

  const join = async (c: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const gameId = await joinGameFlow(c);
      router.replace(`/lobby/${gameId}`);
    } catch (e) {
      Alert.alert('Could not join', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Invite links (gpstag://join?code=…) join straight away.
  useEffect(() => {
    const c = params.code;
    if (!c || normalizeJoinCode(c).length !== 6) return;
    const id = setTimeout(() => void join(c), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.code]);

  useEffect(() => discoverNearbyGames(setNearby), []);

  return (
    <Screen>
      <Card>
        <H2>Enter game code</H2>
        <CodeInput value={code} onChange={setCode} />
        <Button title="Join" size="lg" loading={busy} disabled={code.length !== 6} onPress={() => join(code)} />
      </Card>

      <Card>
        <H2>Scan QR code</H2>
        {scanning && perm?.granted ? (
          <View style={{ height: 280, borderRadius: 12, overflow: 'hidden' }}>
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                if (scanned.current) return;
                const inv = parseInvite(data);
                if (!inv) return;
                scanned.current = true;
                setScanning(false);
                setCode(inv.code);
                void join(inv.code).finally(() => (scanned.current = false));
              }}
            />
          </View>
        ) : (
          <Button
            title="Open camera"
            variant="secondary"
            onPress={async () => {
              if (!perm?.granted && !(await requestPerm()).granted) return;
              setScanning(true);
            }}
          />
        )}
      </Card>

      <Card>
        <H2>Nearby games</H2>
        <P muted>Games on the same Wi-Fi or within Bluetooth range — no internet needed.</P>
        {nearby.length === 0 && <P muted>Searching…</P>}
        {nearby.map((g) => (
          <Pressable
            key={g.code}
            onPress={() => join(g.code)}
            style={{ flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: t.surfaceAlt, gap: 10 }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', fontSize: 16, color: t.text }}>{g.gameName ?? `Game ${g.code}`}</Text>
              <Text style={{ color: t.textMuted }}>
                {g.hostName ? `${g.hostName} · ` : ''}
                {g.via === 'lan' ? 'Local Wi-Fi' : 'Bluetooth'} · {g.code}
              </Text>
            </View>
            <Text style={{ color: t.primary, fontWeight: '700' }}>Join</Text>
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
}

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  return (
    <TextInput
      value={value}
      onChangeText={(v) => onChange(normalizeJoinCode(v).slice(0, 6))}
      autoCapitalize="characters"
      autoCorrect={false}
      maxLength={8}
      placeholder="ABC234"
      placeholderTextColor={t.textMuted}
      accessibilityLabel="Game code"
      style={{ height: 64, borderRadius: 14, borderWidth: 2, borderColor: t.border, textAlign: 'center', fontSize: 32, letterSpacing: 8, fontWeight: '800', color: t.text, backgroundColor: t.surface }}
    />
  );
}

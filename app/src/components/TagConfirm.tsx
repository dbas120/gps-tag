import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { formatDistance, MODES, type GameMode } from '@gpstag/core';
import { useTheme } from '@/lib/theme';
import { Avatar, Button, styles } from './ui';

/** The big mode-specific button: I GOT TAGGED / I'M INFECTED / I'VE BEEN FOUND. */
export function TagButton({ mode, onPress, disabled }: { mode: GameMode; onPress: () => void; disabled?: boolean }) {
  const m = MODES[mode];
  const bg = mode === 'infection' ? '#E65100' : '#C5221F';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m.tagButton}
      accessibilityHint="Opens a confirmation. Only press if you were physically tagged."
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { height: 72, borderRadius: 36, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: '#ffffff' },
        styles.shadow,
        pressed && { transform: [{ scale: 0.97 }] },
        disabled && { opacity: 0.5 },
      ]}
    >
      <Text style={{ color: '#fff', fontSize: 24, fontWeight: '900', letterSpacing: 1 }}>{m.tagButton}</Text>
    </Pressable>
  );
}

export interface Suspect {
  id: string;
  name: string;
  color: string;
  distanceM: number | null;
}

/**
 * Confirmation sheet — a tag only counts when the tagged player confirms on their own phone.
 * Optionally records who tagged them (nearest hunters are suggested from GPS, never assumed).
 */
export function TagConfirmSheet({
  visible,
  mode,
  suspects,
  askWho,
  units,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  mode: GameMode;
  suspects: Suspect[];
  askWho: boolean;
  units: 'metric' | 'imperial';
  onCancel: () => void;
  onConfirm: (taggerId: string | null) => void;
}) {
  const t = useTheme();
  const m = MODES[mode];
  const [who, setWho] = useState<string | null>(null);
  const verb = mode === 'infection' ? 'infected' : mode === 'hideSeek' ? 'found' : 'tagged';
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <Pressable style={{ flex: 1, backgroundColor: t.overlay }} onPress={onCancel} accessibilityLabel="Cancel" />
      <View style={{ backgroundColor: t.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36, gap: 14 }}>
        <Text style={{ fontSize: 24, fontWeight: '800', color: t.text }}>{m.confirmTitle}</Text>
        <Text style={{ fontSize: 15, color: t.textMuted, lineHeight: 21 }}>{m.confirmBody}</Text>
        {askWho && suspects.length > 0 && (
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: t.textMuted }}>WHO {verb.toUpperCase()} YOU? (OPTIONAL)</Text>
            {suspects.slice(0, 4).map((s) => (
              <Pressable
                key={s.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: who === s.id }}
                onPress={() => setWho(who === s.id ? null : s.id)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 10,
                  borderRadius: 12,
                  borderWidth: 2,
                  borderColor: who === s.id ? t.primary : t.border,
                }}
              >
                <Avatar name={s.name} color={s.color} size={30} />
                <Text style={{ flex: 1, fontSize: 16, color: t.text, fontWeight: '600' }}>{s.name}</Text>
                {s.distanceM !== null && <Text style={{ color: t.textMuted }}>{formatDistance(s.distanceM, units)}</Text>}
              </Pressable>
            ))}
          </View>
        )}
        <Button title={`Yes, I was ${verb}`} variant="danger" size="lg" onPress={() => onConfirm(who)} />
        <Button title="No, go back" variant="secondary" onPress={onCancel} />
      </View>
    </Modal>
  );
}

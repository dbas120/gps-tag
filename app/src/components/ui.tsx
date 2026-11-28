import { type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme';

export function Screen({ children, scroll = true, padded = true }: { children: ReactNode; scroll?: boolean; padded?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const style = { padding: padded ? 16 : 0, paddingBottom: insets.bottom + 24, gap: 14 };
  return scroll ? (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={style} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, backgroundColor: t.bg }, style]}>{children}</View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View
      style={[
        { backgroundColor: t.surface, borderRadius: 16, padding: 16, gap: 12, borderWidth: t.dark ? 1 : 0, borderColor: t.border },
        !t.dark && styles.shadow,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={{ fontSize: 26, fontWeight: '700', color: t.text }}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={{ fontSize: 17, fontWeight: '700', color: t.text }}>{children}</Text>;
}

export function P({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: StyleProp<any> }) {
  const t = useTheme();
  return <Text style={[{ fontSize: 15, lineHeight: 21, color: muted ? t.textMuted : t.text }, style]}>{children}</Text>;
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled,
  loading,
  icon,
  style,
  accessibilityHint,
}: {
  title: string;
  onPress?: () => void;
  variant?: Variant;
  size?: 'md' | 'lg' | 'sm';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
}) {
  const t = useTheme();
  const bg = { primary: t.primary, secondary: t.surfaceAlt, danger: t.danger, ghost: 'transparent', success: t.success }[variant];
  const fg = variant === 'secondary' || variant === 'ghost' ? (variant === 'ghost' ? t.primary : t.text) : t.dark ? '#111' : '#fff';
  const h = { sm: 36, md: 48, lg: 60 }[size];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        { height: h, borderRadius: h / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, flexDirection: 'row', gap: 8 },
        (disabled || loading) && { opacity: 0.45 },
        pressed && { opacity: 0.8, transform: [{ scale: 0.98 }] },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Text style={{ fontSize: size === 'lg' ? 20 : 16, color: fg }}>{icon}</Text> : null}
      <Text style={{ color: fg, fontWeight: '700', fontSize: size === 'lg' ? 18 : size === 'sm' ? 14 : 16 }}>{title}</Text>
    </Pressable>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, color: t.text }}>{label}</Text>
        {hint ? <Text style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function Toggle({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Row label={label} hint={hint}>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: t.primary, false: t.border }} />
    </Row>
  );
}

export function Stepper({
  label,
  hint,
  value,
  onChange,
  step,
  min,
  max,
  format,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
  min: number;
  max: number;
  format: (v: number) => string;
}) {
  const t = useTheme();
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  const btn = (txt: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${d > 0 ? 'Increase' : 'Decrease'} ${label}`}
      onPress={() => onChange(clamp(value + d))}
      onLongPress={() => onChange(clamp(value + d * 5))}
      style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontSize: 20, color: t.text, fontWeight: '600' }}>{txt}</Text>
    </Pressable>
  );
  return (
    <Row label={label} hint={hint}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {btn('−', -step)}
        <Text style={{ minWidth: 74, textAlign: 'center', fontSize: 15, fontWeight: '600', color: t.text }}>{format(value)}</Text>
        {btn('+', step)}
      </View>
    </Row>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.surfaceAlt, borderRadius: 12, padding: 3 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center', backgroundColor: on ? t.surface : 'transparent' }}
          >
            <Text style={{ fontSize: 13, fontWeight: on ? '700' : '500', color: on ? t.text : t.textMuted }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 13, color: t.textMuted, fontWeight: '600' }}>{label}</Text>
      <TextInput
        placeholderTextColor={t.textMuted}
        style={[{ height: 48, borderRadius: 12, borderWidth: 1, borderColor: t.border, paddingHorizontal: 14, fontSize: 16, color: t.text, backgroundColor: t.surface }, style]}
        {...rest}
      />
    </View>
  );
}

export function Chip({ label, color, textColor = '#fff' }: { label: string; color: string; textColor?: string }) {
  return (
    <View style={{ backgroundColor: color, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
      <Text style={{ color: textColor, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

export function Avatar({ name, color, size = 36, dim }: { name: string; color: string; size?: number; dim?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center', opacity: dim ? 0.45 : 1 }}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.42 }}>{name.trim().charAt(0).toUpperCase() || '?'}</Text>
    </View>
  );
}

export function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.border }} />;
}

export const styles = StyleSheet.create({
  shadow: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
});

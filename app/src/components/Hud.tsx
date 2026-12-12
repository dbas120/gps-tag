import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatClock,
  formatDistance,
  MODES,
  roleLabel,
  statusLabel,
  teamOf,
  type ConnectionStatus,
  type GameClock,
  type GameState,
  type PlayerState,
} from '@gpstag/core';
import { useToasts } from '@/lib/alerts';
import { useTheme } from '@/lib/theme';
import { styles } from './ui';

const CONN: Record<ConnectionStatus, { label: string; color: string; icon: string }> = {
  online: { label: 'Online', color: '#188038', icon: '●' },
  lan: { label: 'Local Wi-Fi', color: '#1A73E8', icon: '◉' },
  bluetooth: { label: 'Bluetooth', color: '#7B1FA2', icon: '◈' },
  reconnecting: { label: 'Reconnecting', color: '#F29900', icon: '◌' },
  offline: { label: 'Offline', color: '#9AA0A6', icon: '○' },
};

export function ConnectionBadge({ status, pending }: { status: ConnectionStatus; pending: number }) {
  const t = useTheme();
  const c = CONN[status];
  return (
    <View
      accessibilityLabel={`Connection: ${c.label}${pending ? `, ${pending} actions waiting to send` : ''}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, height: 26, borderRadius: 13, backgroundColor: t.surface }}
    >
      <Text style={{ color: c.color, fontSize: 11 }}>{c.icon}</Text>
      <Text style={{ color: t.text, fontSize: 12, fontWeight: '600' }}>{c.label}</Text>
      {pending > 0 && <Text style={{ color: t.warning, fontSize: 12, fontWeight: '700' }}>↻{pending}</Text>}
    </View>
  );
}

export function TopBar({
  state,
  clock,
  me,
  conn,
  pending,
}: {
  state: GameState;
  clock: GameClock;
  me: PlayerState | undefined;
  conn: ConnectionStatus;
  pending: number;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const mode = MODES[state.config.mode];
  const ps = Object.values(state.players).filter((p) => p.status !== 'spectator' && p.status !== 'left');
  const prey = ps.filter((p) => p.status === 'active' && teamOf(p.role) === 'prey').length;
  const hunters = ps.filter((p) => p.status === 'active' && teamOf(p.role) === 'hunters').length;
  const big =
    clock.phase === 'countdown' ? formatClock(clock.countdownMs) : clock.phase === 'headStart' ? formatClock(clock.headStartRemainingMs) : formatClock(clock.remainingMs);
  const sub =
    clock.phase === 'countdown'
      ? 'Starting in'
      : clock.phase === 'headStart'
        ? 'Head start'
        : clock.phase === 'paused'
          ? 'PAUSED'
          : clock.phase === 'ended'
            ? 'Game over'
            : 'Time left';
  const roleColor = me ? (me.status === 'active' ? (teamOf(me.role) === 'hunters' ? mode.colors.hunter : mode.colors.prey) : mode.colors.out) : t.textMuted;

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 6, left: 10, right: 10, gap: 6 }}>
      <View style={[{ backgroundColor: t.surface, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }, styles.shadow]}>
        <View style={{ minWidth: 86 }}>
          <Text style={{ fontSize: 11, color: clock.phase === 'paused' ? t.danger : t.textMuted, fontWeight: '700', letterSpacing: 0.5 }}>{sub.toUpperCase()}</Text>
          <Text accessibilityLabel={`${sub} ${big}`} style={{ fontSize: 26, fontWeight: '800', color: t.text, fontVariant: ['tabular-nums'] }}>
            {big}
          </Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, color: t.textMuted, fontWeight: '600' }} numberOfLines={1}>
            {mode.label} · {Math.round(clock.radiusM)} m
          </Text>
          <Text style={{ fontSize: 15, color: t.text, fontWeight: '700' }} numberOfLines={1}>
            {prey} {prey === 1 ? mode.preyLabel : mode.preyPlural} left
          </Text>
          <Text style={{ fontSize: 12, color: t.textMuted, fontWeight: '600' }} numberOfLines={1}>
            {hunters} {hunters === 1 ? mode.hunterLabel : mode.hunterPlural}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <View style={{ backgroundColor: roleColor, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{me ? (me.status === 'active' ? roleLabel(state.config.mode, me.role) : statusLabel(state.config.mode, me)) : 'Viewer'}</Text>
          </View>
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-start' }}>
        <ConnectionBadge status={conn} pending={pending} />
      </View>
      <Toasts />
    </View>
  );
}

export function Toasts() {
  const t = useTheme();
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  const color = { info: t.primary, success: t.success, warning: t.warning, danger: t.danger };
  return (
    <View pointerEvents="box-none" style={{ gap: 6, alignItems: 'center' }}>
      {items.map((n) => (
        <Pressable
          key={n.id}
          onPress={() => dismiss(n.id)}
          accessibilityLiveRegion="polite"
          style={[{ backgroundColor: t.surface, borderLeftWidth: 5, borderLeftColor: color[n.level], borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '92%' }, styles.shadow]}
        >
          <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }}>{n.text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function BoundaryBanner({ graceMs, distanceOutM, units, exempt }: { graceMs: number | null; distanceOutM: number; units: 'metric' | 'imperial'; exempt: boolean }) {
  return (
    <View style={[{ backgroundColor: '#D93025', borderRadius: 16, padding: 12, alignItems: 'center' }, styles.shadow]}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>OUT OF BOUNDS</Text>
      <Text style={{ color: '#fff', fontSize: 14 }}>
        {exempt ? 'Head back into the circle' : graceMs !== null ? `Return within ${Math.ceil(graceMs / 1000)} s` : 'Return to the circle'} · {formatDistance(distanceOutM, units)} outside
      </Text>
    </View>
  );
}

export function MapButton({ icon, label, onPress, active }: { icon: string; label: string; onPress: () => void; active?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        { width: 46, height: 46, borderRadius: 23, backgroundColor: active ? t.primary : t.surface, alignItems: 'center', justifyContent: 'center' },
        styles.shadow,
        pressed && { opacity: 0.75 },
      ]}
    >
      <Text style={{ fontSize: 19, color: active ? t.primaryText : t.text }}>{icon}</Text>
    </Pressable>
  );
}

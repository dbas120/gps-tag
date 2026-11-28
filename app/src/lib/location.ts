import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { trackingProfile, type OwnFix, type TrackingProfile } from '@gpstag/core';
import { useProfile } from './profile';

export const LOCATION_TASK = 'gpstag-location';

type FixListener = (fix: OwnFix) => void;
let listener: FixListener | null = null;
let lastFix: OwnFix | null = null;

function toFix(l: Location.LocationObject): OwnFix {
  return {
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy: l.coords.accuracy ?? 999,
    ts: l.timestamp,
    heading: l.coords.heading != null && l.coords.heading >= 0 ? l.coords.heading : null,
    speed: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null,
    mocked: l.mocked,
  };
}

function deliver(l: Location.LocationObject) {
  const f = toFix(l);
  if (lastFix && f.ts <= lastFix.ts) return;
  lastFix = f;
  listener?.(f);
}

// Background task: must be defined at module scope, before the app renders.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  for (const l of data.locations) deliver(l);
});

export const getLastFix = () => lastFix;

export async function requestForeground(): Promise<boolean> {
  const r = await Location.requestForegroundPermissionsAsync();
  return r.granted;
}

/**
 * GPS reads come straight from the phone's GNSS receiver — no internet needed. Cadence adapts to
 * movement, battery and how close you are to the edge; with background permission the game keeps
 * tracking while the phone is in a pocket (Android shows a persistent notification).
 */
export class LocationTracker {
  private sub: Location.LocationSubscription | null = null;
  private usingTask = false;
  private profile: TrackingProfile | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private battery: number | null = null;
  private lowPower = false;
  private batterySub: { remove(): void } | null = null;

  async start(onFix: FixListener): Promise<boolean> {
    listener = onFix;
    if (!(await requestForeground())) return false;
    try {
      this.battery = await Battery.getBatteryLevelAsync();
      this.lowPower = await Battery.isLowPowerModeEnabledAsync();
      this.batterySub = Battery.addLowPowerModeListener((e) => {
        this.lowPower = e.lowPowerMode;
      });
    } catch {
      /* battery info unavailable */
    }
    await this.apply(trackingProfile({ speedMps: null, batteryLevel: this.battery, lowPowerMode: this.lowPower, nearBoundary: false, inGame: true }));
    return true;
  }

  /** Re-tune cadence; restarts are debounced since they briefly interrupt fixes. */
  adapt(input: { speedMps: number | null; nearBoundary: boolean; inGame: boolean }) {
    const next = trackingProfile({ ...input, batteryLevel: this.battery, lowPowerMode: this.lowPower });
    const cur = this.profile;
    if (cur && cur.timeIntervalMs === next.timeIntervalMs && cur.highAccuracy === next.highAccuracy) return;
    const urgent = next.timeIntervalMs < (cur?.timeIntervalMs ?? Infinity);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => void this.apply(next), urgent ? 0 : 15_000);
  }

  async stop(): Promise<void> {
    listener = null;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.batterySub?.remove();
    await this.teardown();
    this.profile = null;
  }

  private async apply(p: TrackingProfile) {
    this.profile = p;
    const opts = {
      accuracy: p.highAccuracy ? Location.Accuracy.BestForNavigation : Location.Accuracy.Balanced,
      timeInterval: p.timeIntervalMs,
      distanceInterval: p.distanceIntervalM,
    };
    await this.teardown();
    const wantsBackground = useProfile.getState().backgroundTracking;
    if (wantsBackground) {
      try {
        const bg = await Location.requestBackgroundPermissionsAsync();
        if (bg.granted) {
          await Location.startLocationUpdatesAsync(LOCATION_TASK, {
            ...opts,
            activityType: Location.ActivityType.Fitness,
            pausesUpdatesAutomatically: false,
            showsBackgroundLocationIndicator: true,
            foregroundService: {
              notificationTitle: 'GPS Tag game in progress',
              notificationBody: 'Sharing your location with players in your game. Leave the game to stop.',
              notificationColor: '#0B57D0',
              killServiceOnDestroy: true,
            },
          });
          this.usingTask = true;
          return;
        }
      } catch {
        /* fall back to foreground-only tracking */
      }
    }
    this.sub = await Location.watchPositionAsync(opts, deliver);
  }

  private async teardown() {
    this.sub?.remove();
    this.sub = null;
    if (this.usingTask) {
      this.usingTask = false;
      try {
        if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
      } catch {
        /* ignore */
      }
    }
  }
}

import Mapbox from '@rnmapbox/maps';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import {
  circleBounds,
  circlePolygon,
  outsideMask,
  type ExclusionZone,
  type LatLng,
} from '@gpstag/core';
import { mapboxConfigured, extra } from '@/lib/env';
import { useMapStyleURL, useTheme } from '@/lib/theme';
import { P } from './ui';

if (mapboxConfigured) Mapbox.setAccessToken(extra.mapboxToken);

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string;
  /** Ring colour for the hunter/prey role. */
  ring?: string;
  stale?: boolean;
  warn?: boolean;
}

export interface GameMapHandle {
  recenter(target?: LatLng | null): void;
  northUp(): void;
  fitCircle(): void;
}

interface Props {
  center: LatLng;
  radiusM: number;
  finalRadiusM?: number;
  shrinking?: boolean;
  zones?: ExclusionZone[];
  markers?: MapMarker[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onPress?: (p: LatLng) => void;
  onLongPress?: (p: LatLng) => void;
  showUser?: boolean;
  followUser?: boolean;
  me?: LatLng | null;
  interactive?: boolean;
  bottomInset?: number;
  topInset?: number;
  showBoundary?: boolean;
}

/** Smoothly glides markers to new positions instead of jumping. */
function useAnimatedMarkers(markers: MapMarker[]): MapMarker[] {
  const [shown, setShown] = useState(markers);
  const from = useRef(new Map<string, { lat: number; lng: number }>());
  const raf = useRef<number | null>(null);
  useEffect(() => {
    const start = Date.now();
    const DUR = 900;
    const prev = new Map(from.current);
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / DUR);
      const e = 1 - (1 - k) ** 3;
      const next = markers.map((m) => {
        const p = prev.get(m.id);
        if (!p) return m;
        return { ...m, lat: p.lat + (m.lat - p.lat) * e, lng: p.lng + (m.lng - p.lng) * e };
      });
      setShown(next);
      for (const m of next) from.current.set(m.id, { lat: m.lat, lng: m.lng });
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(step);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [markers]);
  return shown;
}

export const GameMap = forwardRef<GameMapHandle, Props>(function GameMap(p, ref) {
  const t = useTheme();
  const styleURL = useMapStyleURL();
  const camera = useRef<Mapbox.Camera>(null);
  const markers = useAnimatedMarkers(p.markers ?? []);
  const radius = Math.max(1, p.radiusM);

  useImperativeHandle(ref, () => ({
    recenter(target) {
      const c = target ?? p.me ?? p.center;
      camera.current?.setCamera({ centerCoordinate: [c.lng, c.lat], zoomLevel: 17, animationDuration: 700 });
    },
    northUp() {
      camera.current?.setCamera({ heading: 0, pitch: 0, animationDuration: 500 });
    },
    fitCircle() {
      const [sw, ne] = circleBounds(p.center, radius);
      camera.current?.fitBounds(ne, sw, [(p.topInset ?? 0) + 40, 40, (p.bottomInset ?? 0) + 40, 40], 700);
    },
  }));

  const mask = useMemo(() => outsideMask(p.center, radius), [p.center, radius]);
  const ring = useMemo(() => circlePolygon(p.center, radius), [p.center, radius]);
  const finalRing = useMemo(() => (p.finalRadiusM ? circlePolygon(p.center, p.finalRadiusM) : null), [p.center, p.finalRadiusM]);
  const zones = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: (p.zones ?? []).map((z) => ({ type: 'Feature', id: z.id, properties: { label: z.label }, geometry: circlePolygon(z.center, z.radiusM) })),
    }),
    [p.zones],
  );
  const points = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: markers.map((m) => ({
        type: 'Feature',
        id: m.id,
        properties: {
          id: m.id,
          color: m.color,
          ring: m.ring ?? '#ffffff',
          label: m.label,
          opacity: m.stale ? 0.45 : 1,
          selected: m.id === p.selectedId ? 1 : 0,
          warn: m.warn ? 1 : 0,
        },
        geometry: { type: 'Point', coordinates: [m.lng, m.lat] },
      })),
    }),
    [markers, p.selectedId],
  );

  if (!mapboxConfigured) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.surfaceAlt, padding: 24 }}>
        <P muted>Map unavailable: set EXPO_PUBLIC_MAPBOX_TOKEN and rebuild. Gameplay, GPS and sync still work.</P>
      </View>
    );
  }

  const edge = p.shrinking ? '#D93025' : t.dark ? '#8AB4F8' : '#0B57D0';
  const [sw0, ne0] = circleBounds(p.center, radius);

  return (
    <Mapbox.MapView
      style={{ flex: 1 }}
      styleURL={styleURL}
      compassEnabled
      compassFadeWhenNorth
      compassPosition={{ top: (p.topInset ?? 0) + 8, right: 12 }}
      scaleBarEnabled={false}
      logoPosition={{ bottom: (p.bottomInset ?? 0) + 4, left: 8 }}
      attributionPosition={{ bottom: (p.bottomInset ?? 0) + 4, right: 8 }}
      rotateEnabled={p.interactive !== false}
      pitchEnabled={p.interactive !== false}
      scrollEnabled={p.interactive !== false}
      zoomEnabled={p.interactive !== false}
      onPress={(f) => {
        const [lng, lat] = f.geometry.coordinates;
        if (p.onPress) p.onPress({ lat, lng });
        else p.onSelect?.(null);
      }}
      onLongPress={(f) => {
        const [lng, lat] = f.geometry.coordinates;
        p.onLongPress?.({ lat, lng });
      }}
    >
      <Mapbox.Camera
        ref={camera}
        defaultSettings={{ bounds: { ne: ne0, sw: sw0, paddingTop: 60, paddingBottom: 60, paddingLeft: 30, paddingRight: 30 } }}
        followUserLocation={!!p.followUser}
        followZoomLevel={17}
      />
      {p.showUser !== false && <Mapbox.LocationPuck puckBearingEnabled puckBearing="heading" pulsing={{ isEnabled: true, color: t.primary, radius: 'accuracy' }} />}

      {p.showBoundary !== false && (
        <Mapbox.ShapeSource id="oob" shape={mask}>
          <Mapbox.FillLayer id="oob-fill" style={{ fillColor: t.dark ? '#000000' : '#202124', fillOpacity: t.dark ? 0.55 : 0.42 }} />
        </Mapbox.ShapeSource>
      )}
      {finalRing && (
        <Mapbox.ShapeSource id="final" shape={finalRing}>
          <Mapbox.LineLayer id="final-line" style={{ lineColor: edge, lineWidth: 1.5, lineOpacity: 0.6, lineDasharray: [2, 2] }} />
        </Mapbox.ShapeSource>
      )}
      {p.showBoundary !== false && (
        <Mapbox.ShapeSource id="ring" shape={ring}>
          <Mapbox.LineLayer id="ring-glow" style={{ lineColor: edge, lineWidth: 10, lineOpacity: 0.18, lineBlur: 4 }} />
          <Mapbox.LineLayer id="ring-line" style={{ lineColor: edge, lineWidth: 3 }} />
        </Mapbox.ShapeSource>
      )}
      <Mapbox.ShapeSource id="zones" shape={zones}>
        <Mapbox.FillLayer id="zones-fill" style={{ fillColor: '#D93025', fillOpacity: 0.28 }} />
        <Mapbox.LineLayer id="zones-line" style={{ lineColor: '#D93025', lineWidth: 2, lineDasharray: [1.5, 1] }} />
        <Mapbox.SymbolLayer id="zones-label" style={{ textField: ['get', 'label'], textSize: 11, textColor: '#B3261E', textHaloColor: '#fff', textHaloWidth: 1.2 }} />
      </Mapbox.ShapeSource>

      <Mapbox.ShapeSource
        id="players"
        shape={points}
        hitbox={{ width: 32, height: 32 }}
        onPress={(e) => {
          const id = e.features[0]?.properties?.id as string | undefined;
          if (id) p.onSelect?.(id);
        }}
      >
        <Mapbox.CircleLayer
          id="players-warn"
          filter={['==', ['get', 'warn'], 1]}
          style={{ circleRadius: 19, circleColor: '#F29900', circleOpacity: 0.35 }}
        />
        <Mapbox.CircleLayer
          id="players-halo"
          style={{ circleRadius: ['case', ['==', ['get', 'selected'], 1], 18, 13], circleColor: ['get', 'ring'], circleOpacity: ['*', ['get', 'opacity'], 0.9] }}
        />
        <Mapbox.CircleLayer
          id="players-dot"
          style={{
            circleRadius: 9,
            circleColor: ['get', 'color'],
            circleStrokeColor: '#ffffff',
            circleStrokeWidth: 2.5,
            circleOpacity: ['get', 'opacity'],
            circleStrokeOpacity: ['get', 'opacity'],
          }}
        />
        <Mapbox.SymbolLayer
          id="players-label"
          style={{
            textField: ['get', 'label'],
            textSize: 12,
            textOffset: [0, 1.7],
            textAnchor: 'top',
            textColor: t.dark ? '#E8EAED' : '#202124',
            textHaloColor: t.dark ? '#111418' : '#ffffff',
            textHaloWidth: 1.5,
            textAllowOverlap: false,
            textOpacity: ['get', 'opacity'],
          }}
        />
      </Mapbox.ShapeSource>
    </Mapbox.MapView>
  );
});

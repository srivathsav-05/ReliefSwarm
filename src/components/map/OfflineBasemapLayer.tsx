import type { GeoJsonObject } from 'geojson';
import { memo, useEffect, useState } from 'react';
import { GeoJSON, TileLayer } from 'react-leaflet';

/** Tracks browser online status and tile load failures to switch between OpenStreetMap tiles and the offline GeoJSON outline. */
export function useOfflineBasemapState() {
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setBrowserOnline(true);
      setTilesFailed(false);
    };
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return {
    useFallbackBasemap: !browserOnline || tilesFailed,
    onTileError: () => setTilesFailed(true),
    onTileLoad: () => setTilesFailed(false),
  };
}

export const OfflineBasemapLayer = memo(function OfflineBasemapLayer({
  useFallbackBasemap,
  onTileError,
  onTileLoad,
}: {
  useFallbackBasemap: boolean;
  onTileError: () => void;
  onTileLoad: () => void;
}) {
  const [outlines, setOutlines] = useState<GeoJsonObject | null>(null);

  useEffect(() => {
    if (!useFallbackBasemap || outlines) return;
    let cancelled = false;
    void fetch('/cache/district-outlines.geojson')
      .then((res) => (res.ok ? (res.json() as Promise<GeoJsonObject>) : null))
      .then((data) => {
        if (!cancelled && data) setOutlines(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [useFallbackBasemap, outlines]);

  if (!useFallbackBasemap) {
    return (
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        eventHandlers={{ tileerror: onTileError, tileload: onTileLoad }}
      />
    );
  }

  return outlines ? (
    <GeoJSON
      data={outlines}
      style={{
        color: '#475569',
        weight: 1.5,
        dashArray: '4 4',
        fillColor: '#cbd5e1',
        fillOpacity: 0.25,
      }}
    />
  ) : null;
});

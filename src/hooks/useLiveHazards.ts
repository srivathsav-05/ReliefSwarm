import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { fetchLiveHazardsFeed } from '../engine/liveHazards';
import { fetchLiveWeatherReadings } from '../engine/weather';
import type { WeatherHazardReading, WeatherSnapshot } from '../types/domain';

export function useLiveHazards(params: {
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
}) {
  const { onlineMode, liveWeatherEnabled, weatherRef } = params;
  const [liveStatusText, setLiveStatusText] = useState<string | null>(null);
  const liveWeatherRef = useRef<WeatherHazardReading[] | null>(null);

  useEffect(() => {
    if (!onlineMode || !liveWeatherEnabled) {
      liveWeatherRef.current = null;
      return;
    }
    const points = weatherRef.current?.points.map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
    }));
    if (!points || points.length === 0) return;

    fetchLiveWeatherReadings(points)
      .then((readings) => {
        liveWeatherRef.current = readings;
      })
      .catch(() => {
        liveWeatherRef.current = null;
      });
  }, [onlineMode, liveWeatherEnabled, weatherRef]);

  const loadLiveAndhraFeed = async (
    points: Array<{ id: string; name: string; lat: number; lng: number }>
  ) => {
    const live = await fetchLiveHazardsFeed({
      points:
        points.length > 0 ? points : [{ id: 'vja', name: 'Vijayawada', lat: 16.5062, lng: 80.648 }],
      centerLat: 16.5062,
      centerLng: 80.648,
    });
    if (live.weatherReadings.length > 0) {
      liveWeatherRef.current = live.weatherReadings;
    }
    setLiveStatusText(live.summaryText);
    return live;
  };

  return {
    liveWeatherRef,
    liveStatusText,
    setLiveStatusText,
    loadLiveAndhraFeed,
  };
}

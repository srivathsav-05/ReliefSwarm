import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { fetchLiveHazardsFeed, type LiveHazardsFeed } from '../engine/liveHazards';
import { fetchLiveWeatherReadings } from '../engine/weather';
import type { WeatherHazardReading, WeatherSnapshot } from '../types/domain';

export function useLiveHazards(params: {
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
}) {
  const { onlineMode, liveWeatherEnabled, weatherRef } = params;
  const [liveStatusText, setLiveStatusText] = useState<string | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveHazardsFeed | null>(null);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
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

  const loadLiveAndhraFeed = useCallback(
    async (points: Array<{ id: string; name: string; lat: number; lng: number }>) => {
      setLiveRefreshing(true);
      try {
        const live = await fetchLiveHazardsFeed({
          points:
            points.length > 0
              ? points
              : [{ id: 'vja', name: 'Vijayawada', lat: 16.5062, lng: 80.648 }],
          centerLat: 16.5062,
          centerLng: 80.648,
        });
        if (live.weatherReadings && live.weatherReadings.length > 0) {
          liveWeatherRef.current = live.weatherReadings;
        } else {
          liveWeatherRef.current = null;
        }
        setLiveFeed(live);
        setLiveStatusText(live.summaryText);
        return live;
      } finally {
        setLiveRefreshing(false);
      }
    },
    []
  );

  return {
    liveWeatherRef,
    liveFeed,
    setLiveFeed,
    liveRefreshing,
    liveStatusText,
    setLiveStatusText,
    loadLiveAndhraFeed,
  };
}

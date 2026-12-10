import {
  GPS_DROPOUT_DURATION_SIM_SEC,
  GPS_REPORT_INTERVAL_SIM_SEC,
  WEATHER_POLL_INTERVAL_SIM_SEC,
} from '../../config/weights';
import type {
  AgentFeedEntry,
  SimulationState,
  Truck,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../../types/domain';
import { getWeatherReadingsAtSimTime } from '../weather';
import { cloneTruck, formatSimTime } from './state';

/** Injects a 10-sim-minute GPS telemetry dropout on the target or first idle truck. */
export function triggerGpsDropout(
  prevState: SimulationState,
  truckId?: string
): SimulationState {
  const trucks = prevState.trucks.map(cloneTruck);
  const target =
    (truckId ? trucks.find((t) => t.id === truckId) : undefined) ??
    trucks.find((t) => t.status === 'idle') ??
    trucks[0];
  if (!target) return prevState;

  target.gpsDropoutUntilSimSec = prevState.simTimeSec + GPS_DROPOUT_DURATION_SIM_SEC;

  const entry: AgentFeedEntry = {
    id: `feed_gps_${prevState.feed.length + 1}_${Math.round(prevState.simTimeSec)}`,
    simTimeSec: prevState.simTimeSec,
    agent: 'route',
    agentLabel: 'Route Safety',
    message: `GPS dropout injected on ${target.name} for 10 sim min (telemetry paused until ${formatSimTime(target.gpsDropoutUntilSimSec)}).`,
  };

  return {
    ...prevState,
    trucks,
    feed: [entry, ...prevState.feed].slice(0, 100),
  };
}

/** Polls weather telemetry every 10 sim minutes and updates truck GPS reports every 30 sim seconds. */
export function updateTelemetry(params: {
  prevState: SimulationState;
  nextSimTime: number;
  trucks: Truck[];
  weatherSnapshot: WeatherSnapshot | null;
  liveWeatherReadings: WeatherHazardReading[] | null;
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): { weatherReadings: WeatherHazardReading[]; lastWeatherPollSimSec: number } {
  const { prevState, nextSimTime, trucks, weatherSnapshot, liveWeatherReadings, pushFeed } =
    params;

  let lastWeatherPollSimSec = prevState.lastWeatherPollSimSec;
  const shouldPollWeather =
    prevState.weatherReadings.length === 0 ||
    nextSimTime - lastWeatherPollSimSec >= WEATHER_POLL_INTERVAL_SIM_SEC;

  const weatherReadings = shouldPollWeather
    ? liveWeatherReadings && liveWeatherReadings.length > 0
      ? liveWeatherReadings
      : getWeatherReadingsAtSimTime(weatherSnapshot, nextSimTime)
    : prevState.weatherReadings;

  if (shouldPollWeather && weatherReadings.length > 0) {
    lastWeatherPollSimSec = nextSimTime;
    const maxPt = weatherReadings.reduce((a, b) =>
      b.precipitationMm > a.precipitationMm ? b : a
    );
    pushFeed(
      'weather',
      'Weather & Hazard',
      `Rainfall poll (10m interval): peak ${maxPt.precipitationMm.toFixed(1)} mm/h at ${maxPt.pointName} (risk ${maxPt.risk.toFixed(2)}).`
    );
  }

  for (const truck of trucks) {
    if (
      nextSimTime >= truck.gpsDropoutUntilSimSec &&
      nextSimTime - truck.lastGpsReportSimSec >= GPS_REPORT_INTERVAL_SIM_SEC
    ) {
      truck.lastGpsReportSimSec = nextSimTime;
    }
  }

  return { weatherReadings, lastWeatherPollSimSec };
}

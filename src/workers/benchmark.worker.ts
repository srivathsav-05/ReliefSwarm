import { runHeadlessBenchmark } from '../engine/benchmark';
import type { RouteSnapshot, WeatherSnapshot } from '../types/domain';

interface WorkerInput {
  snapshot: RouteSnapshot;
  weather: WeatherSnapshot | null;
  runCount: number;
}

self.onmessage = (event: MessageEvent<WorkerInput>) => {
  const { snapshot, weather, runCount } = event.data;
  const report = runHeadlessBenchmark(snapshot, weather, runCount, (completed, total) => {
    self.postMessage({ type: 'progress', completed, total });
  });
  self.postMessage({ type: 'done', report });
};

import { runHeadlessBenchmark } from '../engine/benchmark';
import type { RouteSnapshot, ScenarioPack, WeatherSnapshot } from '../types/domain';

interface WorkerInput {
  snapshot: RouteSnapshot;
  weather: WeatherSnapshot | null;
  runCount: number;
  scenario?: ScenarioPack;
}

self.onmessage = (event: MessageEvent<WorkerInput>) => {
  const { snapshot, weather, runCount, scenario } = event.data;
  const report = runHeadlessBenchmark(
    snapshot,
    weather,
    runCount,
    (completed, total) => {
      self.postMessage({ type: 'progress', completed, total });
    },
    scenario
  );
  self.postMessage({ type: 'done', report });
};

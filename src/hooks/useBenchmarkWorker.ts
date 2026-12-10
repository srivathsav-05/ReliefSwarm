import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { PanelTab } from '../components/RightPanel';
import { runHeadlessBenchmark, type BenchmarkReport } from '../engine/benchmark';
import type { RouteSnapshot, ScenarioPack, WeatherSnapshot } from '../types/domain';

type WorkerMsg =
  | { type: 'progress'; completed: number; total: number }
  | { type: 'done'; report: BenchmarkReport };

function spawnBenchmarkWorker(params: {
  snapshot: RouteSnapshot;
  weather: WeatherSnapshot | null;
  scenario: ScenarioPack | undefined;
  workerRef: MutableRefObject<Worker | null>;
  onProgress: (p: { completed: number; total: number } | null) => void;
  onDone: (report: BenchmarkReport) => void;
}) {
  const { snapshot, weather, scenario, workerRef, onProgress, onDone } = params;
  workerRef.current?.terminate();
  const worker = new Worker(new URL('../workers/benchmark.worker.ts', import.meta.url), {
    type: 'module',
  });
  workerRef.current = worker;
  worker.onmessage = (event: MessageEvent<WorkerMsg>) => {
    if (event.data.type === 'progress') {
      onProgress({ completed: event.data.completed, total: event.data.total });
      return;
    }
    onDone(event.data.report);
    worker.terminate();
    if (workerRef.current === worker) workerRef.current = null;
  };
  worker.onerror = () => {
    worker.terminate();
    if (workerRef.current === worker) workerRef.current = null;
    onDone(runHeadlessBenchmark(snapshot, weather, 30, undefined, scenario));
  };
  worker.postMessage({ snapshot, weather, runCount: 30, scenario });
}

export function useBenchmarkWorker(params: {
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  activeScenarioRef: MutableRefObject<ScenarioPack | null>;
  setActiveTab: (tab: PanelTab) => void;
}) {
  const { snapshotRef, weatherRef, activeScenarioRef, setActiveTab } = params;
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null);
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const executeBenchmark = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap || benchmarkRunning) return;
    setBenchmarkRunning(true);
    setBenchmarkProgress({ completed: 0, total: 30 });
    setActiveTab('benchmark');

    const finish = (report: BenchmarkReport) => {
      setBenchmarkReport(report);
      setBenchmarkRunning(false);
      setBenchmarkProgress(null);
    };

    if (typeof Worker !== 'undefined') {
      spawnBenchmarkWorker({
        snapshot: snap,
        weather: weatherRef.current,
        scenario: activeScenarioRef.current ?? undefined,
        workerRef,
        onProgress: setBenchmarkProgress,
        onDone: finish,
      });
      return;
    }

    window.setTimeout(() => {
      try {
        finish(
          runHeadlessBenchmark(
            snap,
            weatherRef.current,
            30,
            undefined,
            activeScenarioRef.current ?? undefined
          )
        );
      } finally {
        setBenchmarkRunning(false);
        setBenchmarkProgress(null);
      }
    }, 20);
  }, [benchmarkRunning, snapshotRef, weatherRef, activeScenarioRef, setActiveTab]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  return {
    benchmarkReport,
    setBenchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    executeBenchmark,
  };
}

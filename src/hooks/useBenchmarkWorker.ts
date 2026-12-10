import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { PanelTab } from '../components/RightPanel';
import { runHeadlessBenchmark, type BenchmarkReport } from '../engine/benchmark';
import type { RouteSnapshot, ScenarioPack, WeatherSnapshot } from '../types/domain';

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
    if (!snapshotRef.current || benchmarkRunning) return;
    setBenchmarkRunning(true);
    setBenchmarkProgress({ completed: 0, total: 30 });
    setActiveTab('benchmark');

    if (typeof Worker !== 'undefined') {
      workerRef.current?.terminate();
      const worker = new Worker(
        new URL('../workers/benchmark.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;
      worker.onmessage = (
        event: MessageEvent<
          | { type: 'progress'; completed: number; total: number }
          | { type: 'done'; report: BenchmarkReport }
        >
      ) => {
        if (event.data.type === 'progress') {
          setBenchmarkProgress({ completed: event.data.completed, total: event.data.total });
        } else if (event.data.type === 'done') {
          setBenchmarkReport(event.data.report);
          setBenchmarkRunning(false);
          setBenchmarkProgress(null);
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
        }
      };
      worker.onerror = () => {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        const report = runHeadlessBenchmark(
          snapshotRef.current!,
          weatherRef.current,
          30,
          undefined,
          activeScenarioRef.current ?? undefined
        );
        setBenchmarkReport(report);
        setBenchmarkRunning(false);
        setBenchmarkProgress(null);
      };
      worker.postMessage({
        snapshot: snapshotRef.current,
        weather: weatherRef.current,
        runCount: 30,
        scenario: activeScenarioRef.current ?? undefined,
      });
      return;
    }

    window.setTimeout(() => {
      try {
        const report = runHeadlessBenchmark(
          snapshotRef.current!,
          weatherRef.current,
          30,
          undefined,
          activeScenarioRef.current ?? undefined
        );
        setBenchmarkReport(report);
      } finally {
        setBenchmarkRunning(false);
        setBenchmarkProgress(null);
      }
    }, 20);
  }, [benchmarkRunning, snapshotRef, weatherRef, activeScenarioRef, setActiveTab]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  return {
    benchmarkReport,
    setBenchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    executeBenchmark,
  };
}

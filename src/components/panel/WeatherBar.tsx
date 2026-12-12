import { memo } from 'react';
import { CloudRain } from 'lucide-react';

interface WeatherBarProps {
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  weatherSourceLabel: string;
  peakRain: number;
  onToggleLiveWeather: () => void;
}

function formatShortWeatherLabel(
  weatherSourceLabel: string,
  liveWeatherEnabled: boolean,
  onlineMode: boolean
): string {
  if (liveWeatherEnabled && onlineMode) return 'Live (Open-Meteo)';
  if (/2023/i.test(weatherSourceLabel)) return 'Archive (Dec 2023)';
  if (/2024/i.test(weatherSourceLabel)) return 'Archive (Aug-Sep 2024)';
  return weatherSourceLabel;
}

export const WeatherBar = memo(function WeatherBar({
  onlineMode,
  liveWeatherEnabled,
  weatherSourceLabel,
  peakRain,
  onToggleLiveWeather,
}: WeatherBarProps) {
  const fullWeatherLabel =
    liveWeatherEnabled && onlineMode ? 'Rainfall: Live (Open-Meteo current)' : weatherSourceLabel;
  const shortWeatherLabel = formatShortWeatherLabel(
    weatherSourceLabel,
    liveWeatherEnabled,
    onlineMode
  );
  return (
    <div className="px-grid-2 py-1.5 bg-surface border-b border-outline flex items-center justify-between gap-2 text-[11px] shrink-0">
      <div className="flex items-center gap-1.5 text-on-surface-muted min-w-0">
        <CloudRain className="w-3.5 h-3.5 text-agent-weather shrink-0" />
        <span title={fullWeatherLabel} className="truncate">
          {shortWeatherLabel}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="font-mono text-on-surface">Peak {peakRain.toFixed(1)} mm/h</span>
        {onlineMode && (
          <button
            type="button"
            onClick={onToggleLiveWeather}
            aria-pressed={liveWeatherEnabled}
            aria-label="Use live Open-Meteo rainfall"
            className={`px-1.5 py-0.5 rounded-sm font-mono text-[10px] border ${
              liveWeatherEnabled
                ? 'bg-primary-container border-primary text-on-primary-container'
                : 'bg-surface-panel border-outline text-on-surface-muted'
            }`}
          >
            {liveWeatherEnabled ? 'Live ON' : 'Use Live'}
          </button>
        )}
      </div>
    </div>
  );
});

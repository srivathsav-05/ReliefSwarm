import { memo } from 'react';
import { CircleMarker, Popup } from 'react-leaflet';
import type { WeatherHazardReading } from '../../types/domain';

interface WeatherLayerProps {
  weatherReadings: WeatherHazardReading[];
  weatherSourceLabel: string;
}

export const WeatherLayer = memo(function WeatherLayer({
  weatherReadings,
  weatherSourceLabel,
}: WeatherLayerProps) {
  return (
    <>
      {weatherReadings.map((wx) => {
        const color =
          wx.precipitationMm > 10 ? '#EF4444' : wx.precipitationMm >= 2 ? '#F59E0B' : '#3B82F6';
        return (
          <CircleMarker
            key={wx.pointId}
            center={[wx.lat, wx.lng]}
            radius={14}
            pathOptions={{
              color,
              fillColor: color,
              fillOpacity: wx.precipitationMm > 2 ? 0.22 : 0.1,
              weight: 1,
              dashArray: '3 3',
            }}
          >
            <Popup>
              <div className="min-w-[190px] space-y-1 text-xs">
                <div className="font-semibold text-on-surface">{wx.pointName}</div>
                <div className="font-mono text-primary">
                  {wx.precipitationMm.toFixed(1)} mm/h (risk {wx.risk.toFixed(2)})
                </div>
                <div className="text-[11px] text-on-surface-muted">{weatherSourceLabel}</div>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}
    </>
  );
});

import { memo } from 'react';
import { CircleMarker, Popup } from 'react-leaflet';
import { SUPPLY_ITEMS, type ReliefOrder, type ReliefSite, type SiteTier } from '../../types/domain';

const TIER_COLORS: Record<SiteTier, string> = {
  Hospital: '#EF4444',
  Shelter: '#F59E0B',
  Village: '#22D3EE',
  Depot: '#9CA3AF',
};

interface SiteLayerProps {
  sites: ReliefSite[];
  orders: ReliefOrder[];
}

export const SiteLayer = memo(function SiteLayer({ sites, orders }: SiteLayerProps) {
  return (
    <>
      {sites.map((site) => {
        const color = TIER_COLORS[site.tier];
        const totalNeed =
          site.needs.Water + site.needs.Medkits + site.needs.Food + site.needs.Blankets;
        const blockedOrders = orders.filter((o) => o.siteId === site.id && o.status === 'blocked');
        const isBlocked = blockedOrders.length > 0;
        return (
          <CircleMarker
            key={site.id}
            center={[site.lat, site.lng]}
            radius={site.tier === 'Hospital' ? 9 : site.tier === 'Shelter' ? 8 : 7}
            pathOptions={{
              color: isBlocked ? '#EF4444' : color,
              fillColor: color,
              fillOpacity: totalNeed > 0 ? 0.85 : 0.45,
              weight: isBlocked ? 3 : site.vulnerable ? 2.5 : 1.5,
              dashArray: isBlocked ? '3 3' : undefined,
            }}
          >
            <Popup>
              <div className="min-w-[210px] space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-on-surface">{site.name}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated text-on-surface-muted border border-outline">
                    {site.tier}
                  </span>
                </div>
                {isBlocked && (
                  <div className="font-mono text-[11px] px-1.5 py-1 rounded-sm bg-danger-container text-on-danger-container border border-danger/40">
                    BLOCKED: {blockedOrders[0].blockedReason ?? 'cut off by flood'}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-on-surface-muted">
                  <span>
                    Pop: {site.population.toLocaleString()} ({site.populationSource ?? 'Simulated'})
                  </span>
                  {site.vulnerable && <span className="text-warning font-medium">Vulnerable</span>}
                </div>
                {site.exposedPopulation !== undefined && (
                  <div className="text-[11px] font-mono text-primary">
                    Exposed: ~{site.exposedPopulation.toLocaleString()} (estimate, sev{' '}
                    {site.severity ?? 1})
                  </div>
                )}
                <div className="border-t border-outline pt-1 space-y-1">
                  {SUPPLY_ITEMS.map((item) => (
                    <div
                      key={item}
                      className="flex items-center justify-between font-mono text-[11px]"
                    >
                      <span className="text-on-surface-muted">{item}</span>
                      <span className="text-on-surface">
                        Need {site.needs[item]} / Delivered {site.delivered[item]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}
    </>
  );
});

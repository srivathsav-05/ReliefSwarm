import type { DischargePoint, ReliefSite, ScenarioDataSource } from '../../types/domain';

interface DataTabProps {
  sites: ReliefSite[];
  weatherSourceLabel: string;
  dataSources?: ScenarioDataSource[];
  dischargeTimeline?: DischargePoint[];
  isLiveMode?: boolean;
}

function buildDefaultSources(
  weatherSourceLabel: string,
  isLiveMode: boolean
): ScenarioDataSource[] {
  const weatherSource: ScenarioDataSource = isLiveMode
    ? {
        dataset: 'Live Hazards & Weather Feed',
        source: 'Open-Meteo, GloFAS, GDACS',
        year: String(new Date().getUTCFullYear()),
        tag: 'live',
        detail: weatherSourceLabel,
      }
    : {
        dataset: 'Historical Rainfall Replay',
        source: 'Open-Meteo Historical Weather Archive',
        year: '2024',
        tag: 'real',
        detail: weatherSourceLabel,
      };
  return [
    {
      dataset: 'Vijayawada Sites, Fleet & Regional Suppliers',
      source: 'ReliefSwarm Scripted Scenario',
      year: '2026',
      tag: 'Simulated',
      detail: '12 relief sites, 6 trucks, 3 Regional Suppliers',
    },
    weatherSource,
    {
      dataset: 'Unit Demand Constants',
      source: 'Planning Assumptions (src/config/demand.ts)',
      year: '2026',
      tag: 'estimate',
      detail: 'Water 0.15 can, Food 0.2 kit, Medkits 0.05, Blankets 0.5 per person/day',
    },
  ];
}

function SiteExposureList({ sites }: { sites: ReliefSite[] }) {
  return (
    <div className="space-y-1">
      {sites.map((site) => (
        <div
          key={site.id}
          className="rounded bg-surface border border-outline px-2 py-1.5 flex items-center justify-between gap-2 text-[11px]"
        >
          <div className="min-w-0">
            <div title={site.name} className="text-on-surface font-medium truncate">
              {site.name}
            </div>
            <div className="text-on-surface-muted font-mono">
              Pop {site.population.toLocaleString()} ({site.populationSource ?? 'Simulated'})
            </div>
          </div>
          <div className="text-right font-mono shrink-0">
            {site.exposedPopulation !== undefined ? (
              <>
                <div className="text-primary">
                  ~{site.exposedPopulation.toLocaleString()} (estimate)
                </div>
                <div className="text-on-surface-muted">sev {site.severity ?? 1}</div>
              </>
            ) : (
              <span className="text-on-surface-muted">{site.tier}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DataTab({
  sites,
  weatherSourceLabel,
  dataSources,
  dischargeTimeline,
  isLiveMode = false,
}: DataTabProps) {
  const sources =
    !isLiveMode && dataSources && dataSources.length > 0
      ? dataSources
      : buildDefaultSources(weatherSourceLabel, isLiveMode);

  return (
    <section className="space-y-grid-2">
      <div className="font-label text-section-label uppercase text-on-surface-muted">
        Data Sources & Provenance
      </div>
      <div className="space-y-1.5">
        {sources.map((ds) => (
          <div
            key={ds.dataset}
            className="rounded bg-surface border border-outline p-grid-1 space-y-1 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-on-surface">{ds.dataset}</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm border ${
                  ds.tag === 'real'
                    ? 'bg-success-container text-on-success-container border-success/40'
                    : ds.tag === 'live'
                      ? 'bg-primary-container text-primary border-primary/40'
                      : ds.tag === 'estimate'
                        ? 'bg-warning-container text-on-warning-container border-warning/40'
                        : 'bg-surface-elevated text-on-surface-muted border-outline'
                }`}
              >
                {ds.tag} ({ds.year})
              </span>
            </div>
            <div className="text-[11px] text-primary font-mono">{ds.source}</div>
            <div className="text-[11px] text-on-surface-muted">{ds.detail}</div>
          </div>
        ))}
      </div>

      <div className="font-label text-section-label uppercase text-on-surface-muted pt-1">
        Site Populations & Exposure
      </div>
      <SiteExposureList sites={sites} />

      {dischargeTimeline && dischargeTimeline.length > 0 && (
        <div className="rounded bg-surface border border-outline p-grid-1 space-y-1">
          <div className="font-label text-section-label uppercase text-on-surface-muted">
            Peak GloFAS River Discharge (m3/s, 2023)
          </div>
          <div className="grid grid-cols-1 gap-1 text-[11px] font-mono">
            {Array.from(new Set(dischargeTimeline.map((d) => d.mandalName))).map((mName) => {
              const maxD = Math.max(
                ...dischargeTimeline
                  .filter((d) => d.mandalName === mName)
                  .map((d) => d.dischargeM3s)
              );
              return (
                <div key={mName} className="flex justify-between">
                  <span className="text-on-surface-muted">{mName}</span>
                  <span className="text-on-surface">{maxD.toFixed(1)} m3/s</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

interface FooterBarProps {
  routeCount: number;
  routeProvider: string | null;
  routesStatus: 'loading' | 'ready' | 'error';
  onlineMode: boolean;
  rateLimited: boolean;
  scenarioFooterText?: string;
}

export function FooterBar({
  routeCount,
  routeProvider,
  routesStatus,
  onlineMode,
  rateLimited,
  scenarioFooterText,
}: FooterBarProps) {
  let rightText = 'Offline mode: Loading snapshot';
  let rightTone = 'text-on-surface-muted';

  if (routesStatus === 'error') {
    rightText = 'Route snapshot failed to load';
    rightTone = 'text-danger';
  } else if (rateLimited) {
    rightText = 'Online limit reached, using cached data';
    rightTone = 'text-warning';
  } else if (onlineMode) {
    rightText = `Online mode: Live proxy + ${routeCount} cached pairs`;
    rightTone = 'text-primary';
  } else if (routeCount > 0) {
    rightText = `Offline mode: Cached (${routeProvider?.toUpperCase()}, ${routeCount} pairs)`;
  }

  return (
    <footer className="h-7 shrink-0 bg-surface-panel border-t border-outline px-grid-2 flex items-center justify-between gap-grid-2">
      <span className="font-label text-label-sm text-on-surface-muted truncate">
        {scenarioFooterText ??
          'Simulated scenario data: trucks, stock, sites, and requests are simulated.'}
      </span>
      <span role="status" className={`font-mono text-mono-sm shrink-0 ${rightTone}`}>
        {rightText}
      </span>
    </footer>
  );
}

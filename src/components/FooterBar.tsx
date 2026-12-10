interface FooterBarProps {
  routeCount: number;
  routeProvider: string | null;
  routesStatus: 'loading' | 'ready' | 'error';
}

export function FooterBar({ routeCount, routeProvider, routesStatus }: FooterBarProps) {
  return (
    <footer className="h-7 shrink-0 bg-surface-panel border-t border-outline px-grid-2 flex items-center justify-between gap-grid-2">
      <span className="font-label text-label-sm text-on-surface-muted truncate">
        Simulated scenario data: trucks, stock, sites, and requests are simulated.
      </span>
      <span
        className={`font-mono text-mono-sm shrink-0 ${
          routesStatus === 'error' ? 'text-danger' : 'text-on-surface-muted'
        }`}
      >
        {routesStatus === 'error'
          ? 'Route snapshot failed to load'
          : routeCount > 0
            ? `Offline mode: Cached (${routeProvider?.toUpperCase()}, ${routeCount} pairs)`
            : 'Offline mode: Loading snapshot'}
      </span>
    </footer>
  );
}

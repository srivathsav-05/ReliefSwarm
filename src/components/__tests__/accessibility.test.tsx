// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import { createInitialSimulationState, stepSimulation } from '../../engine/simulator';
import type { RouteSnapshot, SimulationState } from '../../types/domain';
import { CommanderDock } from '../CommanderDock';
import { ErrorBoundary } from '../ErrorBoundary';
import { FooterBar } from '../FooterBar';
import { LiveHazardsCard } from '../panel/LiveHazardsCard';
import { OrderRow } from '../panel/OrderRow';
import { RightPanel, nextTabForKey, type PanelTab } from '../RightPanel';
import { TopBar } from '../TopBar';

afterEach(() => cleanup());

async function expectNoAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    // Colour contrast needs real layout and CSS, which jsdom does not compute.
    rules: { 'color-contrast': { enabled: false } },
  });
  const summary = results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`);
  expect(summary).toEqual([]);
}

function stateWithCommanderRequest(): SimulationState {
  const snapshot = routesSnapshotData as unknown as RouteSnapshot;
  let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
  for (let i = 0; i < 2000 && state.commanderQueue.length === 0; i += 1) {
    state = stepSimulation(state, 5, snapshot);
  }
  return state;
}

function runningState(): SimulationState {
  const snapshot = routesSnapshotData as unknown as RouteSnapshot;
  let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
  for (let i = 0; i < 4; i += 1) state = stepSimulation(state, 5, snapshot);
  return state;
}

const noop = () => undefined;

function renderTopBar(overrides: Partial<Parameters<typeof TopBar>[0]> = {}) {
  return render(
    <TopBar
      runState="idle"
      simTimeSec={0}
      speedMultiplier={1}
      routeCount={138}
      routeProvider="ors"
      routesStatus="ready"
      onlineMode={false}
      rateLimited={false}
      injectFloodOpen={false}
      autoPlayActive={false}
      benchmarkRunning={false}
      benchmarkProgress={null}
      onStartPause={noop}
      onReset={noop}
      onSpeedChange={noop}
      onToggleOnline={noop}
      onToggleInjectFlood={noop}
      onGpsDropout={noop}
      onRunBenchmark={noop}
      onToggleAutoPlay={noop}
      {...overrides}
    />
  );
}

function PanelHarness({ state }: { state: SimulationState }) {
  const [tab, setTab] = useState<PanelTab>('overview');
  return (
    <RightPanel
      state={state}
      onlineMode={false}
      liveWeatherEnabled={false}
      onToggleLiveWeather={noop}
      onSubmitNeed={async () => undefined}
      lastIntakeNotice={null}
      benchmarkReport={null}
      benchmarkRunning={false}
      benchmarkProgress={null}
      onRunBenchmark={noop}
      activeTab={tab}
      onTabChange={setTab}
      autoPlayStage={null}
    />
  );
}

describe('TopBar accessibility', () => {
  it('has no axe violations and every button has an accessible name', async () => {
    const { container } = renderTopBar();
    await expectNoAxeViolations(container);
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveProperty('textContent');
      const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
      expect(name.trim().length).toBeGreaterThan(0);
    }
  });

  it('exposes toggle state with aria-pressed', () => {
    renderTopBar({ speedMultiplier: 5, injectFloodOpen: true });
    expect(screen.getByRole('button', { name: 'Speed 5x' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.getByRole('button', { name: 'Speed 1x' }).getAttribute('aria-pressed')).toBe(
      'false'
    );
    expect(screen.getByRole('button', { name: 'Inject Flood' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
  });

  it('disables Start while routes load and calls handlers on click', () => {
    const onStartPause = vi.fn();
    const { unmount } = renderTopBar({ routesStatus: 'loading', onStartPause });
    expect((screen.getByRole('button', { name: /loading/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    unmount();
    renderTopBar({ onStartPause });
    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    expect(onStartPause).toHaveBeenCalledTimes(1);
  });
});

describe('RightPanel accessibility', () => {
  it('has no axe violations in the idle state', async () => {
    const { container } = render(<PanelHarness state={createInitialSimulationState()} />);
    await expectNoAxeViolations(container);
  });

  it('has no axe violations with live orders, decisions and feed', async () => {
    const { container } = render(<PanelHarness state={runningState()} />);
    await expectNoAxeViolations(container);
    expect(screen.getByRole('log', { name: 'Agent Negotiation Feed' })).toBeTruthy();
  });

  it('implements the ARIA tabs pattern with arrow-key navigation', () => {
    render(<PanelHarness state={createInitialSimulationState()} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(5);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('tabindex')).toBe('-1');

    act(() => {
      tabs[0].focus();
      fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    });
    expect(screen.getAllByRole('tab')[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('panel-tab-orders');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('panel-tab-orders');
  });

  it('labels the field report input and limits its length', () => {
    render(<PanelHarness state={createInitialSimulationState()} />);
    const input = screen.getByLabelText(/report a need/i) as HTMLInputElement;
    expect(input.maxLength).toBe(500);
  });

  it('maps keys to tabs with wrap-around', () => {
    expect(nextTabForKey('overview', 'ArrowLeft')).toBe('data');
    expect(nextTabForKey('data', 'ArrowRight')).toBe('overview');
    expect(nextTabForKey('orders', 'Home')).toBe('overview');
    expect(nextTabForKey('orders', 'End')).toBe('data');
    expect(nextTabForKey('orders', 'a')).toBeNull();
  });
});

describe('CommanderDock accessibility', () => {
  it('renders nothing for an empty queue', () => {
    const { container } = render(<CommanderDock queue={[]} onResolve={noop} />);
    expect(container.innerHTML).toBe('');
  });

  it('has no axe violations, a labelled region, a progressbar and named actions', async () => {
    const state = stateWithCommanderRequest();
    const request = state.commanderQueue[0] ?? null;
    expect(request).not.toBeNull();
    if (!request) return;
    const onResolve = vi.fn();
    const { container } = render(
      <CommanderDock queue={state.commanderQueue} onResolve={onResolve} />
    );
    await expectNoAxeViolations(container);
    expect(screen.getByRole('region', { name: /human commander/i })).toBeTruthy();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /approve dispatch/i }));
    expect(onResolve).toHaveBeenCalledWith(request.id, 'approve');
  });
});

describe('FooterBar and ErrorBoundary', () => {
  it('announces data status and error fallbacks', async () => {
    const { container } = render(
      <FooterBar
        routeCount={0}
        routeProvider={null}
        routesStatus="error"
        onlineMode={false}
        rateLimited={false}
      />
    );
    expect(screen.getByRole('status').textContent).toContain('Route snapshot failed to load');
    await expectNoAxeViolations(container);
  });

  it('shows an alert with a retry button when a child throws', () => {
    const Boom = () => {
      throw new Error('boom');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary label="Map View">
        <Boom />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert').textContent).toContain('Map View encountered an error');
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
    spy.mockRestore();
  });
});

describe('LiveHazardsCard accessibility', () => {
  it('passes axe and displays unavailable with reason when a feed fails', async () => {
    const { container } = render(
      <LiveHazardsCard
        feed={{
          fetchedAt: '2026-12-10T10:15:00.000Z',
          source: 'partial',
          weatherReadings: [
            {
              pointId: 'wx_ggh',
              pointName: 'GGH Central',
              lat: 16.512,
              lng: 80.633,
              precipitationMm: 2.5,
              risk: 0.25,
            },
          ],
          riverDischargeM3s: null,
          gdacsEvents: [
            {
              id: '101',
              name: 'Bay Flood Watch',
              type: 'FL',
              alertLevel: 'Orange',
              country: 'Indonesia',
              lat: -6.2,
              lng: 106.8,
              date: '2026-12-10',
              fromDate: '2026-12-09',
              toDate: '2026-12-10',
              status: 'Active',
              url: 'https://www.gdacs.org/report.aspx?eventtype=FL&eventid=101',
            },
          ],
          errors: ['GloFAS discharge: HTTP 503'],
          summaryText: 'Live: rain peak 2.5 mm/h, GloFAS unavailable, 1 GDACS alerts.',
        }}
        refreshing={false}
        nextUpdateSec={299}
        onRefresh={noop}
      />
    );
    await expectNoAxeViolations(container);
    expect(container.textContent).toContain('Next update in 4:59');
    expect(container.textContent).toContain('unavailable (GloFAS discharge: HTTP 503)');
    expect(container.textContent).toContain('No active alerts in Andhra Pradesh');
    expect(container.textContent).toContain('Bay Flood Watch');
  });

  it('passes axe with selected out-of-area GDACS event, aria-current, and role="status" notice', async () => {
    const { container } = render(
      <LiveHazardsCard
        feed={{
          fetchedAt: '2026-12-10T10:15:00.000Z',
          source: 'live',
          weatherReadings: [
            {
              pointId: 'wx_ggh',
              pointName: 'GGH Central',
              lat: 16.512,
              lng: 80.633,
              precipitationMm: 0,
              risk: 0,
            },
          ],
          riverDischargeM3s: 7.8,
          gdacsEvents: [
            {
              id: '202',
              name: 'RecentEndedCyclone',
              type: 'TC',
              alertLevel: 'Red',
              country: 'Philippines',
              lat: 14.5,
              lng: 121.0,
              date: '2026-12-03',
              fromDate: '2026-11-30',
              toDate: '2026-12-03',
              status: 'Recent (ended)',
              url: 'https://www.gdacs.org/report.aspx?eventtype=TC&eventid=202',
            },
          ],
          errors: [],
          summaryText: 'Live: rain peak 0.0 mm/h, GloFAS 7.8 m3/s, 1 GDACS alerts.',
        }}
        refreshing={false}
        onRefresh={noop}
        selectedEventId="202"
        onSelectEvent={noop}
      />
    );
    await expectNoAxeViolations(container);
    expect(container.querySelector('[aria-current="true"]')).not.toBeNull();
    const statusEl = container.querySelector('[role="status"]');
    expect(statusEl?.textContent).toContain(
      'Outside the ReliefSwarm operating area: monitoring only'
    );
    expect(container.textContent).toContain('No active flood or cyclone alerts');
    expect(container.textContent).toContain('2026-11-30 to 2026-12-03');
  });

  it('renders Nellore truck IDs (ntrk_1) as Truck 1 without a leading n', () => {
    const { container } = render(
      <OrderRow
        order={{
          id: 'ord_n1',
          siteId: 'mnd_indukurpet',
          siteName: 'Indukurpet Mandal',
          siteTier: 'Shelter',
          item: 'Water',
          quantity: 40,
          reservedQuantity: 40,
          fulfilledQuantity: 0,
          status: 'reserved',
          createdAtSimSec: 0,
          reservedAtSimSec: 10,
          pickedUpAtSimSec: null,
          deliveredAtSimSec: null,
          assignedTruckId: 'ntrk_1',
          assignedSupplierId: 'nsup_nh16_west',
        }}
      />
    );
    expect(container.textContent).toContain('Truck 1');
    expect(container.textContent).not.toContain('nTruck');
  });
});

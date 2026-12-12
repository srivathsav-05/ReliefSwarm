import { describe, expect, it } from 'vitest';
import { handleLiveHazardsProxy, type LiveHazardsApiResponse } from '../liveHazardsHandler.ts';

function mockResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('handleLiveHazardsProxy', () => {
  it('returns all three live feeds when Open-Meteo, GloFAS, and GDACS succeed', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('flood-api.open-meteo.com')) {
        return mockResponse(200, { daily: { river_discharge: [12.4, 18.7] } });
      }
      if (url.includes('api.open-meteo.com')) {
        return mockResponse(200, [{ current: { rain: 4.2 } }]);
      }
      return mockResponse(200, {
        features: [
          {
            properties: {
              eventid: 901,
              eventtype: 'FL',
              name: 'Godavari Basin Flood',
              alertlevel: 'Orange',
              country: 'India',
              fromdate: '2026-12-10T00:00:00',
            },
            geometry: { coordinates: [81.7, 17.0] },
          },
        ],
      });
    };

    const res = await handleLiveHazardsProxy({
      ip: '10.10.1.1',
      body: { points: [{ id: 'p1', name: 'GGH Central', lat: 16.512, lng: 80.633 }] },
      fetchImpl,
      nowMs: Date.parse('2026-12-10T12:00:00Z'),
    });

    expect(res.status).toBe(200);
    const body = res.body as LiveHazardsApiResponse;
    expect(body.errors).toEqual([]);
    expect(body.rain?.[0].mmPerHour).toBe(4.2);
    expect(body.dischargeM3s).toBe(18.7);
    expect(body.gdacs).toHaveLength(1);
    expect(body.gdacs?.[0].name).toBe('Godavari Basin Flood');
    expect(body.gdacs?.[0].status).toBe('Active');
  });

  it('filters GDACS to 14-day window, labels Active vs Recent (ended), and sorts Active first', async () => {
    let requestedGdacsUrl = '';
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('flood-api.open-meteo.com')) {
        return mockResponse(200, { daily: { river_discharge: [5.5] } });
      }
      if (url.includes('api.open-meteo.com')) {
        return mockResponse(200, [{ current: { rain: 0 } }]);
      }
      requestedGdacsUrl = url;
      return mockResponse(200, {
        features: [
          {
            properties: {
              eventid: 1,
              eventtype: 'TC',
              name: 'Old Cyclone (October)',
              alertlevel: 'Red',
              country: 'India',
              fromdate: '2026-10-20T00:00:00',
              todate: '2026-10-25T00:00:00',
            },
            geometry: { coordinates: [80.5, 16.0] },
          },
          {
            properties: {
              eventid: 2,
              eventtype: 'FL',
              name: 'Ended Recent Flood',
              alertlevel: 'Orange',
              country: 'India',
              fromdate: '2026-12-01T00:00:00',
              todate: '2026-12-05T00:00:00',
            },
            geometry: { coordinates: [81.0, 16.5] },
          },
          {
            properties: {
              eventid: 3,
              eventtype: 'FL',
              name: 'Ongoing Coastal Flood',
              alertlevel: 'Red',
              country: 'India',
              fromdate: '2026-12-08T00:00:00',
              todate: '2026-12-10T00:00:00',
            },
            geometry: { coordinates: [80.8, 16.4] },
          },
        ],
      });
    };

    const res = await handleLiveHazardsProxy({
      ip: '10.10.1.50',
      body: {},
      fetchImpl,
      nowMs: Date.parse('2026-12-10T12:00:00Z'),
    });

    expect(res.status).toBe(200);
    expect(requestedGdacsUrl).toContain('fromdate=2026-11-26');
    expect(requestedGdacsUrl).toContain('todate=2026-12-10');
    const body = res.body as LiveHazardsApiResponse;
    expect(body.gdacs).toHaveLength(2);
    expect(body.gdacs?.[0]).toMatchObject({
      id: '3',
      name: 'Ongoing Coastal Flood',
      status: 'Active',
      fromDate: '2026-12-08',
      toDate: '2026-12-10',
    });
    expect(body.gdacs?.[1]).toMatchObject({
      id: '2',
      name: 'Ended Recent Flood',
      status: 'Recent (ended)',
      fromDate: '2026-12-01',
      toDate: '2026-12-05',
    });
  });

  it('returns null and error entry when one feed fails (never 0)', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('flood-api.open-meteo.com')) {
        return mockResponse(503, { error: 'upstream down' });
      }
      if (url.includes('api.open-meteo.com')) {
        return mockResponse(200, [{ current: { rain: 0 } }]);
      }
      return mockResponse(200, { features: [] });
    };

    const res = await handleLiveHazardsProxy({
      ip: '10.10.1.2',
      body: { points: [{ id: 'p1', name: 'GGH Central', lat: 16.512, lng: 80.633 }] },
      fetchImpl,
    });

    expect(res.status).toBe(200);
    const body = res.body as LiveHazardsApiResponse;
    expect(body.dischargeM3s).toBeNull();
    expect(body.rain?.[0].mmPerHour).toBe(0);
    expect(body.gdacs).toEqual([]);
    expect(body.errors).toEqual(['GloFAS discharge: HTTP 503']);
  });

  it('returns null for all feeds and 3 errors when all feeds fail', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('network error');
    };

    const res = await handleLiveHazardsProxy({
      ip: '10.10.1.3',
      body: {},
      fetchImpl,
    });

    expect(res.status).toBe(200);
    const body = res.body as LiveHazardsApiResponse;
    expect(body.rain).toBeNull();
    expect(body.dischargeM3s).toBeNull();
    expect(body.gdacs).toBeNull();
    expect(body.errors).toHaveLength(3);
  });

  it('enforces 10/min per-IP rate limit on /api/live-hazards', async () => {
    const fetchImpl: typeof fetch = async () =>
      mockResponse(200, { current: { rain: 0 }, daily: { river_discharge: [1] }, features: [] });
    const now = 1_700_000_000_000;
    for (let i = 0; i < 10; i += 1) {
      const ok = await handleLiveHazardsProxy({ ip: '10.10.1.99', fetchImpl, nowMs: now });
      expect(ok.status).toBe(200);
    }
    const blocked = await handleLiveHazardsProxy({ ip: '10.10.1.99', fetchImpl, nowMs: now });
    expect(blocked.status).toBe(429);
  });

  it('treats GDACS 204 and empty 200 responses as [] without errors, and flags HTML with content-type', async () => {
    const runWithGdacs = async (gdacsRes: Response, ip: string) => {
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('flood-api.open-meteo.com')) {
          return mockResponse(200, { daily: { river_discharge: [3.2] } });
        }
        if (url.includes('api.open-meteo.com')) {
          return mockResponse(200, [{ current: { rain: 0 } }]);
        }
        return gdacsRes;
      };
      return handleLiveHazardsProxy({
        ip,
        body: { points: [{ id: 'p1', name: 'GGH Central', lat: 16.512, lng: 80.633 }] },
        fetchImpl,
      });
    };

    const res204 = await runWithGdacs(new Response(null, { status: 204 }), '10.10.2.1');
    expect((res204.body as LiveHazardsApiResponse).gdacs).toEqual([]);
    expect((res204.body as LiveHazardsApiResponse).errors).toEqual([]);

    const resEmpty = await runWithGdacs(new Response('   ', { status: 200 }), '10.10.2.2');
    expect((resEmpty.body as LiveHazardsApiResponse).gdacs).toEqual([]);
    expect((resEmpty.body as LiveHazardsApiResponse).errors).toEqual([]);

    const resHtml = await runWithGdacs(
      new Response('<html><body>Rate limited</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
      '10.10.2.3'
    );
    expect((resHtml.body as LiveHazardsApiResponse).gdacs).toBeNull();
    expect((resHtml.body as LiveHazardsApiResponse).errors).toEqual([
      'GDACS alerts: invalid JSON (text/html)',
    ]);
  });
});

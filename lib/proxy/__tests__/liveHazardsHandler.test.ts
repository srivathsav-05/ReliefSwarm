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
    });

    expect(res.status).toBe(200);
    const body = res.body as LiveHazardsApiResponse;
    expect(body.errors).toEqual([]);
    expect(body.rain?.[0].mmPerHour).toBe(4.2);
    expect(body.dischargeM3s).toBe(18.7);
    expect(body.gdacs).toHaveLength(1);
    expect(body.gdacs?.[0].name).toBe('Godavari Basin Flood');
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
});

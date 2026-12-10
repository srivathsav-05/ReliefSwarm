// Best-effort in-memory rate limiter for public Vercel deployment protection.
// Caps:
// - ORS: max 20 requests/min and 300/day
// - Gemini: max 10 requests/min and 200/day
// - Per IP: max 5 requests/min across proxied routes

export type ProxyService = 'ors' | 'gemini';

const SERVICE_LIMITS: Record<ProxyService, { perMin: number; perDay: number }> = {
  ors: { perMin: 20, perDay: 300 },
  gemini: { perMin: 10, perDay: 200 },
};

const IP_LIMIT_PER_MIN = 5;

const serviceMinuteBuckets = new Map<ProxyService, number[]>();
const serviceDayBuckets = new Map<ProxyService, { dayKey: string; count: number }>();
const ipMinuteBuckets = new Map<string, number[]>();
const liveHazardsIpBuckets = new Map<string, number[]>();
const LIVE_HAZARDS_IP_LIMIT_PER_MIN = 10;

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function pruneOlderThan(timestamps: number[], cutoffMs: number): number[] {
  return timestamps.filter((t) => t > cutoffMs);
}

export interface RateLimitResult {
  allowed: boolean;
  status: number;
  message?: string;
}

export function checkLiveHazardsRateLimit(ip: string, nowMs = Date.now()): RateLimitResult {
  const minuteCutoff = nowMs - 60_000;
  const cleanIp = ip.trim() || 'unknown';
  const timestamps = pruneOlderThan(liveHazardsIpBuckets.get(cleanIp) ?? [], minuteCutoff);
  if (timestamps.length >= LIVE_HAZARDS_IP_LIMIT_PER_MIN) {
    liveHazardsIpBuckets.set(cleanIp, timestamps);
    return {
      allowed: false,
      status: 429,
      message: 'Live hazards rate limit reached (10/min per IP), using previous data',
    };
  }
  timestamps.push(nowMs);
  liveHazardsIpBuckets.set(cleanIp, timestamps);
  return { allowed: true, status: 200 };
}

export function checkAndRecordRateLimit(
  service: ProxyService,
  ip: string,
  nowMs = Date.now()
): RateLimitResult {
  const minuteCutoff = nowMs - 60_000;
  const cleanIp = ip.trim() || 'unknown';

  // 1. Per-IP limit (5 req/min)
  const ipTimestamps = pruneOlderThan(ipMinuteBuckets.get(cleanIp) ?? [], minuteCutoff);
  if (ipTimestamps.length >= IP_LIMIT_PER_MIN) {
    ipMinuteBuckets.set(cleanIp, ipTimestamps);
    return {
      allowed: false,
      status: 429,
      message: 'Online limit reached (per-IP rate limit), using cached data',
    };
  }

  // 2. Service per-minute limit
  const limits = SERVICE_LIMITS[service];
  const svcTimestamps = pruneOlderThan(serviceMinuteBuckets.get(service) ?? [], minuteCutoff);
  if (svcTimestamps.length >= limits.perMin) {
    serviceMinuteBuckets.set(service, svcTimestamps);
    return {
      allowed: false,
      status: 429,
      message: `Online limit reached (${service.toUpperCase()} minute cap), using cached data`,
    };
  }

  // 3. Service daily limit
  const dayKey = utcDayKey(nowMs);
  const existingDay = serviceDayBuckets.get(service);
  const dayCount = existingDay && existingDay.dayKey === dayKey ? existingDay.count : 0;
  if (dayCount >= limits.perDay) {
    return {
      allowed: false,
      status: 429,
      message: `Online limit reached (${service.toUpperCase()} daily cap), using cached data`,
    };
  }

  ipTimestamps.push(nowMs);
  ipMinuteBuckets.set(cleanIp, ipTimestamps);

  svcTimestamps.push(nowMs);
  serviceMinuteBuckets.set(service, svcTimestamps);

  serviceDayBuckets.set(service, { dayKey, count: dayCount + 1 });

  return { allowed: true, status: 200 };
}

export function resetRateLimitersForTest(): void {
  serviceMinuteBuckets.clear();
  serviceDayBuckets.clear();
  ipMinuteBuckets.clear();
}

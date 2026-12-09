// Typed client for the keyless Gridomics API (https://api.gridomics.com/api/v1/openapi.json).
// All demo users share this server's outbound IP and therefore one anonymous rate limit (60/min, 1,000/h,
// 10,000/day), so every call goes through a TTL cache with request coalescing, a token bucket, a concurrency cap,
// and Retry-After handling that serves the last good value when the API throttles or fails.

export type Freshness = "fresh" | "delayed" | "modeled" | "unknown";

export interface ZoneSnapshot {
  zoneId: string;
  observedAt: string | null;
  intensityGCO2eqPerKwh: number | null;
  consumptionIntensityGCO2eqPerKwh: number | null;
  mix: Record<string, number> | null;
  perFuelMW: Record<string, number> | null;
  freshness: Freshness;
  provenance?: { method?: string; sources?: string[]; citationChain?: string[] };
  coverage: number | null;
  renewableShare: number | null;
  demandMW: number | null;
  priceEurPerMWh: number | null;
  priceObservedAt: string | null;
  crossBorderFlowsMW: Record<string, number> | null;
}
export interface SnapshotPayload {
  schemaVersion: number;
  generatedAt: string;
  zones: Record<string, ZoneSnapshot>;
}
export interface HistoryPoint {
  observedAt: string;
  intensity: number | null;
  consumptionIntensity: number | null;
  renewableShare: number | null;
  demandMW: number | null;
  priceEurPerMWh: number | null;
}
export interface HistoryPayload {
  zoneId: string;
  window: "24h" | "7d";
  points: HistoryPoint[];
}
export interface AtZone {
  intensityGCO2eqPerKwh: number | null;
  consumptionIntensityGCO2eqPerKwh: number | null;
  priceEurPerMWh: number | null;
  renewableShare: number | null;
  crossBorderFlowsMW: Record<string, number> | null;
}
export interface AtPayload {
  at: string;
  generatedAt: string;
  zones: Record<string, AtZone>;
}
export interface DailyDay {
  day: string;
  intensity: number | null;
  consumptionIntensity: number | null;
  priceEurPerMWh: number | null;
  renewableShare: number | null;
  windSolarShareOfDemand: number | null;
  minIntensity: number | null;
  maxIntensity: number | null;
  perFuelMW: Record<string, number> | null;
  hourlyPrice: (number | null)[] | null;
  sampleCount: number;
}
export interface DailyPayload {
  zoneId: string;
  from: string;
  to: string;
  days: DailyDay[];
}
export interface ForecastPoint {
  atIso: string;
  priceEurPerMWh: number | null;
  windSolarShareOfDemand: number | null;
}
export interface ForecastPayload {
  generatedAt: string;
  horizonEndIso: string | null;
  zones: Record<string, ForecastPoint[]>;
}
export interface EuropeDay {
  dayUtc: string;
  zoneCount: number;
  avgIntensity: number | null;
  minZoneAvgIntensity: number | null;
  maxZoneAvgIntensity: number | null;
  avgPrice: number | null;
  avgRenewableShare: number | null;
}
export interface StatsPayload {
  generatedAt: string;
  windowDays: number;
  coverageFloor: number;
  europeDaily: EuropeDay[];
  europeFuelDaily: { dayUtc: string; zoneCount: number; perFuelMW: Record<string, number> }[];
}
export interface PriceBaselinePayload {
  generatedAt: string;
  zones: Record<string, Record<string, { mean: number; stdev: number; n: number }>>;
}

export class GridomicsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GridomicsError";
  }
}

export interface GridomicsOptions {
  baseUrl?: string;
  /** Optional `grd_live_…` key (Bearer) that lifts the anonymous limits 10× */
  apiKey?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Token bucket size and refill per minute; stays below the API's 60/min */
  ratePerMinute?: number;
  maxConcurrent?: number;
  timeoutMs?: number;
  /** Longest we wait for a rate-limit token before giving up */
  maxQueueMs?: number;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const MAX_ENTRIES = 2000;

interface Entry {
  value: unknown;
  expiresAt: number;
}

export function createGridomicsClient(opts: GridomicsOptions = {}) {
  const baseUrl = (opts.baseUrl ?? "https://api.gridomics.com/api/v1").replace(/\/$/, "");
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const capacity = opts.ratePerMinute ?? (opts.apiKey ? 500 : 50);
  const maxConcurrent = opts.maxConcurrent ?? 8;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxQueueMs = opts.maxQueueMs ?? 20_000;

  const cache = new Map<string, Entry>();
  const inflight = new Map<string, Promise<unknown>>();
  let tokens = capacity;
  let refilledAt = now();
  let blockedUntil = 0;
  let active = 0;
  const waiters: (() => void)[] = [];
  const metrics = { requests: 0, cacheHits: 0, staleServed: 0, throttled: 0 };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function takeToken() {
    const deadline = now() + maxQueueMs;
    for (;;) {
      const t = now();
      if (t < blockedUntil) throw new GridomicsError(`Gridomics rate limit reached; retry in ${Math.ceil((blockedUntil - t) / 1000)} s`, 429);
      tokens = Math.min(capacity, tokens + ((t - refilledAt) * capacity) / MIN);
      refilledAt = t;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      const wait = ((1 - tokens) * MIN) / capacity;
      if (t + wait > deadline) throw new GridomicsError("Gridomics request budget exhausted, try again in a minute", 429);
      await sleep(wait);
    }
  }

  async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) await new Promise<void>((r) => waiters.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiters.shift()?.();
    }
  }

  async function request<T>(path: string): Promise<T> {
    await takeToken();
    return withSlot(async () => {
      metrics.requests++;
      const headers: Record<string, string> = { accept: "application/json", "user-agent": "grid-pulse-europe-mcp/1.0 (+demo)" };
      if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
      let res: Response;
      try {
        res = await doFetch(`${baseUrl}${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        throw new GridomicsError(`Gridomics unreachable: ${(e as Error).message}`);
      }
      if (res.status === 429) {
        metrics.throttled++;
        const retry = Number(res.headers.get("retry-after"));
        blockedUntil = now() + (Number.isFinite(retry) && retry > 0 ? retry * 1000 : MIN);
        throw new GridomicsError("Gridomics rate limit reached", 429);
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new GridomicsError(`Gridomics ${path} failed: HTTP ${res.status} ${body.slice(0, 200)}`, res.status);
      }
      return (await res.json()) as T;
    });
  }

  function evict() {
    if (cache.size <= MAX_ENTRIES) return;
    const t = now();
    for (const [k, e] of cache) if (e.expiresAt < t - HOUR) cache.delete(k);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  }

  /** Cached GET: fresh hit → value; concurrent misses share one request; on failure the last value is served. */
  function get<T>(path: string, ttlMs: number): Promise<T> {
    const hit = cache.get(path);
    if (hit && hit.expiresAt > now()) {
      metrics.cacheHits++;
      return Promise.resolve(hit.value as T);
    }
    const pending = inflight.get(path);
    if (pending) return pending as Promise<T>;
    const p = (async () => {
      try {
        const value = await request<T>(path);
        cache.delete(path);
        cache.set(path, { value, expiresAt: now() + ttlMs });
        evict();
        return value;
      } catch (e) {
        if (hit) {
          metrics.staleServed++;
          return hit.value as T;
        }
        throw e;
      } finally {
        inflight.delete(path);
      }
    })();
    inflight.set(path, p);
    return p;
  }

  const enc = encodeURIComponent;
  return {
    metrics,
    /** Current snapshot of all zones */
    snapshot: () => get<SnapshotPayload>("/zones", MIN),
    /** One zone's trailing ~15-min series */
    history: (zoneId: string, window: "24h" | "7d" = "24h") =>
      get<HistoryPayload>(`/zones/${enc(zoneId)}/history?window=${window}`, 5 * MIN),
    /** Permanent daily roll-ups (archive starts 2026-06-07), ≤ 366 days per call */
    daily: (zoneId: string, from: string, to: string) =>
      get<DailyPayload>(`/zones/${enc(zoneId)}/daily?from=${from}&to=${to}`, 6 * HOUR),
    /** All zones as of a past instant (~7 days back). Past hours never change, so they are cached for a day. */
    at: (iso: string) => get<AtPayload>(`/history/at?t=${enc(iso)}`, Date.parse(iso) < now() - 2 * HOUR ? 24 * HOUR : MIN),
    forecast: () => get<ForecastPayload>("/forecast", 10 * MIN),
    stats: (days = 30) => get<StatsPayload>(`/stats?days=${Math.max(1, Math.min(90, Math.round(days)))}`, HOUR),
    priceBaseline: () => get<PriceBaselinePayload>("/price-baseline", HOUR),
  };
}

export type GridomicsClient = ReturnType<typeof createGridomicsClient>;

let shared: GridomicsClient | undefined;
/** Process-wide client: one cache and one rate budget for all MCP requests */
export function gridomics(): GridomicsClient {
  shared ??= createGridomicsClient({ apiKey: process.env.GRIDOMICS_API_KEY || undefined, baseUrl: process.env.GRIDOMICS_BASE_URL });
  return shared;
}

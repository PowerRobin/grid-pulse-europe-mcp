// Pure functions for Grid Pulse Europe: building columnar map frames, charging windows and compact series.
import { ZONE_IDS, flowKey, type GridFrame } from "../../../../shared/energy.js";
import type { AtZone, ForecastPayload, HistoryPoint, PriceBaselinePayload, ZoneSnapshot } from "./gridomics.js";

export const HOUR_MS = 3_600_000;

const round = (v: number | null | undefined, digits = 0): number | null => {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
export const r0 = (v: number | null | undefined) => round(v, 0);
export const r1 = (v: number | null | undefined) => round(v, 1);
export const r3 = (v: number | null | undefined) => round(v, 3);

export const hourFloor = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;

type FrameSource = Pick<AtZone, "intensityGCO2eqPerKwh" | "priceEurPerMWh" | "renewableShare" | "crossBorderFlowsMW">;

/** Price anomaly in σ vs the same UTC hour over the last 7 days (null when there is no honest baseline). */
export function priceAnomaly(baseline: PriceBaselinePayload | undefined, zone: string, iso: string, price: number | null): number | null {
  if (price == null || !baseline) return null;
  const b = baseline.zones?.[zone]?.[String(new Date(iso).getUTCHours())];
  if (!b || !(b.stdev > 0) || b.n < 3) return null;
  return r1((price - b.mean) / b.stdev);
}

/** Converts per-zone records (from /zones or /history/at) into a columnar frame in ZONE_IDS order. */
export function buildFrame(
  t: string,
  kind: GridFrame["kind"],
  zones: Record<string, FrameSource | ZoneSnapshot | undefined>,
  baseline?: PriceBaselinePayload,
): GridFrame {
  const f: Record<string, number> = {};
  for (const [a, z] of Object.entries(zones)) {
    for (const [b, mw] of Object.entries(z?.crossBorderFlowsMW ?? {})) {
      const key = flowKey(a, b);
      if (key in f || !Number.isFinite(mw)) continue;
      // positive = export from the reporting zone; store relative to the first id of the sorted pair
      f[key] = Math.round(a < b ? mw : -mw);
    }
  }
  return {
    t,
    kind,
    c: ZONE_IDS.map((id) => r0(zones[id]?.intensityGCO2eqPerKwh)),
    p: ZONE_IDS.map((id) => r1(zones[id]?.priceEurPerMWh)),
    r: ZONE_IDS.map((id) => r3(zones[id]?.renewableShare)),
    a: ZONE_IDS.map((id) => priceAnomaly(baseline, id, t, zones[id]?.priceEurPerMWh ?? null)),
    f,
  };
}

/** Day-ahead frames after `afterIso`: price + wind/solar share only (no honest CO₂ or flow forecast exists). */
export function buildForecastFrames(fc: ForecastPayload, afterIso: string, baseline?: PriceBaselinePayload): GridFrame[] {
  const after = Date.parse(afterIso);
  const byTime = new Map<string, Map<string, { p: number | null; w: number | null }>>();
  for (const [zone, pts] of Object.entries(fc.zones ?? {})) {
    for (const pt of pts) {
      const ms = Date.parse(pt.atIso);
      if (!(ms > after)) continue;
      const t = new Date(ms).toISOString();
      if (!byTime.has(t)) byTime.set(t, new Map());
      byTime.get(t)!.set(zone, { p: pt.priceEurPerMWh, w: pt.windSolarShareOfDemand });
    }
  }
  return [...byTime.keys()].sort().map((t) => {
    const z = byTime.get(t)!;
    return {
      t,
      kind: "forecast" as const,
      c: ZONE_IDS.map(() => null),
      p: ZONE_IDS.map((id) => r1(z.get(id)?.p)),
      r: ZONE_IDS.map(() => null),
      w: ZONE_IDS.map((id) => r3(z.get(id)?.w)),
      a: ZONE_IDS.map((id) => priceAnomaly(baseline, id, t, z.get(id)?.p ?? null)),
    };
  });
}

export interface WindowResult {
  /** Start of the window (ISO) */
  from: string;
  /** End of the window (ISO, exclusive) */
  to: string;
  avgPriceEurPerMWh: number;
  avgWindSolarShareOfDemand: number | null;
}

/**
 * Finds the cheapest, greenest (highest forecast wind+solar share of demand) and priciest windows of
 * `hours` consecutive hourly slots. Windows spanning a gap in the data are skipped.
 */
export function findChargingWindows(
  points: { t: string; price: number | null; windSolar: number | null }[],
  hours: number,
): { cheapest: WindowResult; greenest: WindowResult | null; priciest: WindowResult } | null {
  const pts = points.filter((p) => p.price != null).sort((a, b) => a.t.localeCompare(b.t));
  const windows: WindowResult[] = [];
  for (let i = 0; i + hours <= pts.length; i++) {
    const slice = pts.slice(i, i + hours);
    const start = Date.parse(slice[0].t);
    if (Date.parse(slice[hours - 1].t) - start !== (hours - 1) * HOUR_MS) continue;
    const ws = slice.map((s) => s.windSolar).filter((v): v is number => v != null);
    windows.push({
      from: slice[0].t,
      to: new Date(start + hours * HOUR_MS).toISOString(),
      avgPriceEurPerMWh: r1(slice.reduce((a, s) => a + s.price!, 0) / hours)!,
      avgWindSolarShareOfDemand: ws.length === hours ? r3(ws.reduce((a, b) => a + b, 0) / hours) : null,
    });
  }
  if (!windows.length) return null;
  const by = (cmp: (a: WindowResult, b: WindowResult) => number) => windows.reduce((best, w) => (cmp(w, best) < 0 ? w : best));
  const green = windows.filter((w) => w.avgWindSolarShareOfDemand != null);
  return {
    cheapest: by((a, b) => a.avgPriceEurPerMWh - b.avgPriceEurPerMWh),
    priciest: by((a, b) => b.avgPriceEurPerMWh - a.avgPriceEurPerMWh),
    greenest: green.length ? green.reduce((best, w) => (w.avgWindSolarShareOfDemand! > best.avgWindSolarShareOfDemand! ? w : best)) : null,
  };
}

/** Averages ~15-min history points into buckets of `stepHours` (keeps model payloads small). */
export function downsample(points: HistoryPoint[], stepHours: number) {
  const step = stepHours * HOUR_MS;
  const buckets = new Map<number, HistoryPoint[]>();
  for (const p of points) {
    const k = Math.floor(Date.parse(p.observedAt) / step) * step;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(p);
  }
  const mean = (arr: HistoryPoint[], key: keyof HistoryPoint) => {
    const v = arr.map((p) => p[key]).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, arr]) => ({
      t: new Date(k).toISOString(),
      intensity: r0(mean(arr, "intensity")),
      price: r1(mean(arr, "priceEurPerMWh")),
      renewableShare: r3(mean(arr, "renewableShare")),
    }));
}

export function summarize(values: (number | null)[]) {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x));
  if (!v.length) return null;
  return { min: Math.min(...v), max: Math.max(...v), avg: v.reduce((a, b) => a + b, 0) / v.length, latest: v[v.length - 1] };
}

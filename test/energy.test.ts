import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ZONE_IDS, resolveZone } from "../shared/energy";
import { buildForecastFrames, buildFrame, findChargingWindows } from "../server/src/servers/energy/analysis";
import { parseMapTime } from "../server/src/servers/energy/gridMap";
import { createGridomicsClient, type DailyDay } from "../server/src/servers/energy/gridomics";
import { isFlatLined } from "../server/src/servers/energy/trends";

const H = 3_600_000;

describe("resolveZone", () => {
  it("maps ids, aliases, names and split countries", () => {
    expect(resolveZone("de-lu")).toEqual({ id: "DE" });
    expect(resolveZone("Germany")).toEqual({ id: "DE" });
    expect(resolveZone("Norway · South")).toEqual({ id: "NO-2" });
    expect(resolveZone("Sweden")).toMatchObject({ id: "SE-3", note: expect.stringMatching(/4 bidding zones/) });
    expect(resolveZone("Atlantis")).toBeNull();
  });
});

describe("buildFrame", () => {
  it("orients flows to the sorted pair, keeps gaps as null and computes the price anomaly", () => {
    const t = "2026-12-08T08:00:00.000Z";
    const frame = buildFrame(
      t,
      "past",
      {
        FR: { intensityGCO2eqPerKwh: 75.6, priceEurPerMWh: 120, renewableShare: 0.25, crossBorderFlowsMW: { DE: 1500.4 } },
        DE: { intensityGCO2eqPerKwh: 400, priceEurPerMWh: null, renewableShare: 0.4, crossBorderFlowsMW: { FR: -1500.4, PL: -900 } },
      },
      { generatedAt: t, zones: { FR: { "8": { mean: 100, stdev: 10, n: 7 } } } },
    );
    const fr = ZONE_IDS.indexOf("FR");
    expect(frame.c[fr]).toBe(76);
    expect(frame.a![fr]).toBe(2);
    expect(frame.p[ZONE_IDS.indexOf("DE")]).toBeNull();
    expect(frame.c[ZONE_IDS.indexOf("ES")]).toBeNull();
    // FR exports to DE: key "DE|FR" stores MW from DE to FR → negative
    expect(frame.f).toEqual({ "DE|FR": -1500, "DE|PL": -900 });
  });

  it("forecast frames never carry CO₂ or flows", () => {
    const frames = buildForecastFrames(
      {
        generatedAt: "",
        horizonEndIso: null,
        zones: { DE: [{ atIso: "2026-12-08T07:00:00Z", priceEurPerMWh: 1, windSolarShareOfDemand: 0.1 }, { atIso: "2026-12-08T10:00:00Z", priceEurPerMWh: 250, windSolarShareOfDemand: 0.4 }] },
      },
      "2026-12-08T09:45:00Z",
    );
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ t: "2026-12-08T10:00:00.000Z", kind: "forecast" });
    expect(frames[0].c.every((v) => v === null)).toBe(true);
    expect(frames[0].f).toBeUndefined();
    expect(frames[0].p[ZONE_IDS.indexOf("DE")]).toBe(250);
  });
});

describe("findChargingWindows", () => {
  const t0 = Date.parse("2026-12-08T10:00:00Z");
  const pts = (prices: (number | null)[], ws: number[] = []) =>
    prices.map((price, i) => ({ t: new Date(t0 + i * H).toISOString(), price, windSolar: ws[i] ?? 0.2 }));

  it("finds cheapest, greenest and priciest consecutive windows", () => {
    const res = findChargingWindows(pts([300, 280, 100, 90, 400, 410], [0.2, 0.6, 0.7, 0.1, 0.1, 0.1]), 2)!;
    expect(res.cheapest).toMatchObject({ from: "2026-12-08T12:00:00.000Z", to: "2026-12-08T14:00:00.000Z", avgPriceEurPerMWh: 95 });
    expect(res.greenest!.from).toBe("2026-12-08T11:00:00.000Z");
    expect(res.priciest.avgPriceEurPerMWh).toBe(405);
  });

  it("skips windows across gaps and returns null when nothing fits", () => {
    const res = findChargingWindows(pts([500, null, 10, 20]), 2)!;
    expect(res.cheapest.avgPriceEurPerMWh).toBe(15);
    expect(findChargingWindows(pts([1, null, 2]), 2)).toBeNull();
  });
});

describe("parseMapTime", () => {
  const now = Date.parse("2026-12-08T09:45:00Z");
  it("normalises relative and absolute times to whole hours within the replay/forecast range", () => {
    expect(parseMapTime(undefined, now)).toEqual({ time: "now" });
    expect(parseMapTime("-6h", now)).toEqual({ time: "2026-12-08T03:00:00.000Z" });
    expect(parseMapTime("+3h", now)).toEqual({ time: "2026-12-08T12:00:00.000Z" });
    expect(parseMapTime("-48h", now)).toMatchObject({ time: "2026-12-07T09:00:00.000Z", note: expect.any(String) });
    expect(parseMapTime("2026-12-08T09:10:00Z", now)).toEqual({ time: "now" });
  });
});

describe("gridomics client", () => {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  it("coalesces concurrent requests and caches until the TTL expires", async () => {
    let clock = 0;
    const fetchMock = vi.fn(async () => json({ generatedAt: "x", zones: {} }));
    const c = createGridomicsClient({ fetch: fetchMock as typeof fetch, now: () => clock });
    await Promise.all([c.snapshot(), c.snapshot(), c.snapshot()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clock += 30_000;
    await c.snapshot();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clock += 31_000;
    await c.snapshot();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("serves the last value on 429 and honours Retry-After", async () => {
    let clock = 0;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ generatedAt: "old", zones: {} }))
      .mockResolvedValueOnce(json({ error: "slow down" }, 429, { "retry-after": "30" }));
    const c = createGridomicsClient({ fetch: fetchMock as typeof fetch, now: () => clock });
    await c.snapshot();
    clock += 61_000;
    expect((await c.snapshot()).generatedAt).toBe("old");
    // blocked: no further network call, stale value again
    expect((await c.snapshot()).generatedAt).toBe("old");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(c.forecast()).rejects.toThrow(/rate limit/);
  });
});

describe("isFlatLined", () => {
  const day = (min: number | null, max: number | null, sampleCount = 96) =>
    ({ day: "2026-11-11", intensity: min, minIntensity: min, maxIntensity: max, sampleCount }) as unknown as DailyDay;
  it("flags full days that report one constant value, not normal or sparse days", () => {
    expect(isFlatLined(day(12, 12))).toBe(true);
    expect(isFlatLined(day(12, 640))).toBe(false);
    expect(isFlatLined(day(300, 300, 3))).toBe(false);
    expect(isFlatLined(day(null, null))).toBe(false);
  });
});

describe("zone geometry", () => {
  it("dissolves administrative seams instead of stroking shared edges twice", () => {
    const geo = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../data/zones-europe.json"), "utf8"));
    for (const id of ZONE_IDS.filter((id) => id.includes("-"))) {
      const seen = new Set<string>();
      for (const ring of geo.zones[id].d.matchAll(/M([^Z]+)Z/g)) {
        const points = ring[1].split("L") as string[];
        for (let i = 0; i < points.length; i++) {
          const a = points[i];
          const b = points[(i + 1) % points.length];
          const [ax, ay] = a.split(",").map(Number);
          const [bx, by] = b.split(",").map(Number);
          // Sub-pixel coastline slivers can collapse onto themselves during SVG simplification.
          if (Math.hypot(ax - bx, ay - by) < 2) continue;
          const edge = [a, b].sort().join("|");
          expect(seen.has(edge), `${id}: repeated internal edge ${edge}`).toBe(false);
          seen.add(edge);
        }
      }
    }
    expect(geo.zones["NO-1"].d.match(/M/g)).toHaveLength(1);
    expect(geo.zones["IT-NORD"].d.match(/M/g)).toHaveLength(1);
  });

  it("has a path and label anchor for every bidding zone", () => {
    const geo = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../data/zones-europe.json"), "utf8"));
    for (const id of ZONE_IDS) {
      expect(geo.zones[id]?.d, id).toMatch(/^M/);
      expect(geo.zones[id].cx).toBeGreaterThan(0);
      expect(geo.zones[id].cx).toBeLessThan(geo.width);
    }
  });
});

// Model-facing data tools (no UI): compact JSON + text the agent can reason over.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ATTRIBUTION, ZONE_IDS, evCharge, fuelLabel, groupFuels, resolveZone, zoneName, type ZoneId } from "../../../../shared/energy.js";
import { errorResult, textResult } from "../../lib/widget.js";
import { downsample, findChargingWindows, hourFloor, HOUR_MS, r0, r1, r3, summarize } from "./analysis.js";
import { gridomics, type ZoneSnapshot } from "./gridomics.js";

type ToolResult = ReturnType<typeof textResult> | ReturnType<typeof errorResult>;

/** Turns API failures into a readable tool error instead of a protocol error */
export async function guarded(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    console.warn("[grid-pulse]", e);
    return errorResult(`Live grid data is temporarily unavailable (${(e as Error).message}). Try again shortly.`);
  }
}

export function zoneOrError(input: string): { id: ZoneId; note?: string } | { error: ToolResult } {
  const z = resolveZone(input);
  return z ?? { error: errorResult(`Unknown bidding zone "${input}". Use a country name or one of: ${ZONE_IDS.join(", ")}.`) };
}

const fmt = (v: number | null | undefined, digits = 0, unit = "") => (v == null ? "n/a" : `${v.toFixed(digits)}${unit}`);
const pct = (v: number | null | undefined) => (v == null ? "n/a" : `${Math.round(v * 100)} %`);

/** Largest fuel shares, e.g. [["Wind onshore", 0.31], ["Gas", 0.25]] */
export function topFuels(z: ZoneSnapshot, n = 4) {
  return Object.entries(z.mix ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([code, share]) => ({ fuel: fuelLabel(code), share: r3(share) }));
}

export function netExport(z: ZoneSnapshot) {
  const flows = Object.values(z.crossBorderFlowsMW ?? {});
  return flows.length ? Math.round(flows.reduce((a, b) => a + b, 0)) : null;
}

const METRICS = {
  co2: { key: "intensityGCO2eqPerKwh", label: "carbon intensity of generation", best: "asc" },
  consumptionCo2: { key: "consumptionIntensityGCO2eqPerKwh", label: "carbon intensity of consumption (flow-traced)", best: "asc" },
  price: { key: "priceEurPerMWh", label: "day-ahead price", best: "asc" },
  renewables: { key: "renewableShare", label: "renewable share of generation", best: "desc" },
} as const;

export function registerDataTools(server: McpServer) {
  server.registerTool(
    "get_grid_snapshot",
    {
      title: "Get live grid snapshot",
      description:
        "Live values for Europe's 45 electricity bidding zones: carbon intensity (gCO₂/kWh), day-ahead price (€/MWh), " +
        "renewable share, fuel mix, net exports and data freshness. Ranks zones by a metric or returns specific zones. " +
        "Use for questions like 'who is cleanest/cheapest right now' or 'why is X expensive'. Data only, no UI.",
      inputSchema: z.object({
        metric: z.enum(["co2", "consumptionCo2", "price", "renewables"]).optional().describe("Ranking metric (default co2)"),
        order: z.enum(["best", "worst"]).optional().describe("best = cleanest/cheapest/most renewable first (default)"),
        limit: z.number().int().min(1).max(45).optional().describe("Number of ranked zones (default 8)"),
        zones: z.array(z.string()).max(12).optional().describe("Only these zones (names or ids like 'Germany', 'NO-2'); includes fuel mix"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ metric = "co2", order = "best", limit = 8, zones }) =>
      guarded(async () => {
        const snap = await gridomics().snapshot();
        const m = METRICS[metric];
        const notes: string[] = [];
        let ids: ZoneId[] = ZONE_IDS;
        if (zones?.length) {
          ids = [];
          for (const name of zones) {
            const r = zoneOrError(name);
            if ("error" in r) return r.error;
            if (r.note) notes.push(r.note);
            ids.push(r.id);
          }
        }
        const rows = ids
          .map((id) => ({ id, z: snap.zones[id] }))
          .filter((x): x is { id: ZoneId; z: ZoneSnapshot } => !!x.z)
          .map(({ id, z }) => ({
            zoneId: id,
            name: zoneName(id),
            intensity: r0(z.intensityGCO2eqPerKwh),
            consumptionIntensity: r0(z.consumptionIntensityGCO2eqPerKwh),
            price: r1(z.priceEurPerMWh),
            renewableShare: r3(z.renewableShare),
            freshness: z.freshness,
            observedAt: z.observedAt,
            netExportMW: netExport(z),
            value: z[m.key] as number | null,
            ...(zones?.length || limit <= 5 ? { topFuels: topFuels(z) } : {}),
          }));
        const dir = (m.best === "asc") === (order === "best") ? 1 : -1;
        const ranked = rows.filter((r) => r.value != null).sort((a, b) => dir * (a.value! - b.value!));
        const noData = rows.filter((r) => r.value == null).map((r) => r.zoneId);
        const shown = zones?.length ? [...ranked, ...rows.filter((r) => r.value == null)] : ranked.slice(0, limit);
        const all = Object.values(snap.zones);
        const avg = (k: keyof ZoneSnapshot) => {
          const v = all.map((z) => z[k]).filter((x): x is number => typeof x === "number");
          return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
        };
        const europe = {
          zonesWithData: all.filter((z) => z.freshness !== "unknown").length,
          avgIntensity: r0(avg("intensityGCO2eqPerKwh")),
          avgPrice: r1(avg("priceEurPerMWh")),
          avgRenewableShare: r3(avg("renewableShare")),
        };
        const lines = shown.map(
          (r, i) =>
            `${i + 1}. ${r.name} (${r.zoneId}): ${fmt(r.intensity, 0, " g/kWh")} · ${fmt(r.price, 1, " €/MWh")} · renewables ${pct(r.renewableShare)}` +
            (r.netExportMW != null ? ` · net ${r.netExportMW >= 0 ? "export" : "import"} ${Math.abs(r.netExportMW)} MW` : "") +
            (r.topFuels ? ` · mix: ${r.topFuels.map((f) => `${f.fuel} ${pct(f.share)}`).join(", ")}` : "") +
            (r.freshness !== "fresh" ? ` [${r.freshness}]` : ""),
        );
        const text = [
          `Grid snapshot ${snap.generatedAt} — ${zones?.length ? "selected zones" : `${order === "best" ? "best" : "worst"} by ${m.label}`}:`,
          ...lines,
          `Europe (unweighted zone mean): ${fmt(europe.avgIntensity, 0, " g/kWh")}, ${fmt(europe.avgPrice, 1, " €/MWh")}, renewables ${pct(europe.avgRenewableShare)}; ${europe.zonesWithData}/45 zones reporting.`,
          noData.length ? `No trustworthy data (not guessed): ${noData.join(", ")}.` : "",
          ...notes,
          ATTRIBUTION + ".",
        ].filter(Boolean);
        return textResult(lines.length ? text.join("\n") : "No data.", {
          generatedAt: snap.generatedAt,
          metric,
          zones: shown.map(({ value: _v, ...r }) => r),
          europe,
          noData,
          attribution: ATTRIBUTION,
        });
      }),
  );

  server.registerTool(
    "get_zone_history",
    {
      title: "Get zone history",
      description:
        "Trailing time series for one bidding zone: carbon intensity, day-ahead price and renewable share, hourly for the " +
        "last 24 hours or 4-hourly for the last 7 days, with min/max/average. Data only, no UI.",
      inputSchema: z.object({
        zone: z.string().describe("Zone or country, e.g. 'Germany', 'FR', 'NO-2'"),
        window: z.enum(["24h", "7d"]).optional().describe("Default 24h"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ zone, window = "24h" }) =>
      guarded(async () => {
        const r = zoneOrError(zone);
        if ("error" in r) return r.error;
        const h = await gridomics().history(r.id, window);
        const points = downsample(h.points, window === "24h" ? 1 : 4);
        const s = {
          intensity: summarize(points.map((p) => p.intensity)),
          price: summarize(points.map((p) => p.price)),
          renewableShare: summarize(points.map((p) => p.renewableShare)),
        };
        const peak = points.reduce((a, p) => ((p.price ?? -Infinity) > (a.price ?? -Infinity) ? p : a), points[0]);
        const line = (label: string, v: ReturnType<typeof summarize>, d: number, unit: string, mul = 1) =>
          v ? `${label}: avg ${(v.avg * mul).toFixed(d)}${unit}, min ${(v.min * mul).toFixed(d)}, max ${(v.max * mul).toFixed(d)}, latest ${(v.latest * mul).toFixed(d)}` : `${label}: no data`;
        const text = [
          `${zoneName(r.id)} (${r.id}), last ${window} (${points.length} ${window === "24h" ? "hourly" : "4-hourly"} points):`,
          line("CO₂ intensity", s.intensity, 0, " g/kWh"),
          line("Price", s.price, 1, " €/MWh"),
          line("Renewable share", s.renewableShare, 0, " %", 100),
          peak?.price != null ? `Price peak: ${peak.price} €/MWh at ${peak.t}.` : "",
          r.note ?? "",
        ].filter(Boolean);
        return textResult(text.join("\n"), { zoneId: r.id, window, summary: s, points });
      }),
  );

  server.registerTool(
    "get_europe_stats",
    {
      title: "Get Europe-wide daily statistics",
      description:
        "Europe-wide daily trend over the last 7–90 days: average carbon intensity with the cleanest/dirtiest country " +
        "band, average day-ahead price, renewable share and the latest Europe-wide generation mix. Data only, no UI.",
      inputSchema: z.object({ days: z.number().int().min(7).max(90).optional().describe("Look-back in days (default 30)") }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ days = 30 }) =>
      guarded(async () => {
        const st = await gridomics().stats(days);
        const rows = st.europeDaily.map((d) => ({
          day: d.dayUtc,
          zones: d.zoneCount,
          avgIntensity: r0(d.avgIntensity),
          cleanestCountryAvg: r0(d.minZoneAvgIntensity),
          dirtiestCountryAvg: r0(d.maxZoneAvgIntensity),
          avgPrice: r1(d.avgPrice),
          avgRenewableShare: r3(d.avgRenewableShare),
        }));
        const valid = rows.filter((r) => r.avgIntensity != null);
        const wk = (arr: typeof valid, k: "avgIntensity" | "avgPrice" | "avgRenewableShare") =>
          arr.length ? arr.reduce((a, r) => a + (r[k] ?? 0), 0) / arr.length : null;
        const first = valid.slice(0, 7);
        const last = valid.slice(-7);
        const fuel = st.europeFuelDaily.at(-1);
        const mixGW = fuel ? Object.fromEntries(Object.entries(groupFuels(fuel.perFuelMW)).map(([g, mw]) => [g, r1(mw / 1000)])) : null;
        const text = [
          `Europe daily statistics, last ${days} days (${valid.length} days with ≥ ${st.coverageFloor} zones):`,
          `CO₂ intensity: first week ${fmt(wk(first, "avgIntensity"), 0)} → last week ${fmt(wk(last, "avgIntensity"), 0)} g/kWh.`,
          `Price: ${fmt(wk(first, "avgPrice"), 1)} → ${fmt(wk(last, "avgPrice"), 1)} €/MWh. Renewables: ${pct(wk(first, "avgRenewableShare"))} → ${pct(wk(last, "avgRenewableShare"))}.`,
          mixGW ? `Latest Europe mix (${fuel!.dayUtc}, daily mean GW): ${Object.entries(mixGW).map(([g, v]) => `${g} ${v}`).join(", ")}.` : "",
          rows.length > valid.length ? "Days with too few reporting zones are left empty instead of averaged." : "",
        ].filter(Boolean);
        return textResult(text.join("\n"), { windowDays: days, daily: rows, latestMixGW: mixGW, mixDay: fuel?.dayUtc ?? null });
      }),
  );

  server.registerTool(
    "find_charging_window",
    {
      title: "Find the best time to use electricity",
      description:
        "Finds the cheapest, greenest and most expensive N-hour windows in the day-ahead forecast for a zone — e.g. when " +
        "to charge an EV, run a heat pump, dishwasher or electrolyser. 'Greenest' uses the forecast wind+solar share of " +
        "demand because no honest CO₂ forecast exists. Returns wholesale cost for the given energy. Data only, no UI.",
      inputSchema: z.object({
        zone: z.string().describe("Zone or country, e.g. 'Germany'"),
        energyKWh: z.number().min(1).max(100000).optional().describe("Energy to consume (default 60 kWh = one EV charge)"),
        durationHours: z.number().int().min(1).max(12).optional().describe("Length of the window in hours (default 4)"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ zone, energyKWh = 60, durationHours = 4 }) =>
      guarded(async () => {
        const r = zoneOrError(zone);
        if ("error" in r) return r.error;
        const fc = await gridomics().forecast();
        const from = hourFloor(Date.now());
        const pts = (fc.zones[r.id] ?? [])
          .filter((p) => Date.parse(p.atIso) >= from)
          .map((p) => ({ t: new Date(Date.parse(p.atIso)).toISOString(), price: p.priceEurPerMWh, windSolar: p.windSolarShareOfDemand }));
        const res = findChargingWindows(pts, durationHours);
        if (!res) {
          return errorResult(
            `Not enough forecast hours for ${zoneName(r.id)} (${pts.length} h available, ${durationHours} h needed). ` +
              "Tomorrow's day-ahead auction is published around 12:45 CET.",
          );
        }
        const cost = (p: number) => r1(evCharge(p, null, energyKWh).eur!)!;
        const describe = (w: typeof res.cheapest) => ({ ...w, wholesaleCostEur: cost(w.avgPriceEurPerMWh) });
        const out = {
          zoneId: r.id,
          energyKWh,
          durationHours,
          horizonEnd: new Date(Date.parse(pts.at(-1)!.t) + HOUR_MS).toISOString(),
          cheapest: describe(res.cheapest),
          greenest: res.greenest ? describe(res.greenest) : null,
          priciest: describe(res.priciest),
          savingsVsPriciestEur: r1(cost(res.priciest.avgPriceEurPerMWh) - cost(res.cheapest.avgPriceEurPerMWh)),
          co2Forecast: null,
          source: "ENTSO-E day-ahead auction (A44) and wind+solar vs load forecast (A69/A65) via Gridomics",
        };
        const w = (label: string, x: ReturnType<typeof describe> | null) =>
          x ? `${label}: ${x.from} → ${x.to}, avg ${x.avgPriceEurPerMWh} €/MWh, wind+solar ${pct(x.avgWindSolarShareOfDemand)} of demand, wholesale €${x.wholesaleCostEur}` : `${label}: no wind+solar forecast`;
        const text = [
          `${durationHours}-hour windows for ${energyKWh} kWh in ${zoneName(r.id)} (${r.id}), forecast until ${out.horizonEnd} (times UTC):`,
          w("Cheapest", out.cheapest),
          w("Greenest", out.greenest),
          w("Most expensive", out.priciest),
          `Saving cheapest vs most expensive: €${out.savingsVsPriciestEur} (wholesale energy only, excl. grid fees and taxes).`,
          "No CO₂ forecast exists, so 'greenest' is based on the forecast wind+solar share of demand.",
          r.note ?? "",
        ].filter(Boolean);
        return textResult(text.join("\n"), out);
      }),
  );
}

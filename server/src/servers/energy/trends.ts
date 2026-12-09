// show_energy_trends: long-horizon diagrams from the permanent daily archive (+ Europe-wide stats).
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ATTRIBUTION, FUEL_GROUPS, groupFuels, zoneName, type FuelGroup, type TrendSeries, type TrendsMeta, type ZoneId } from "../../../../shared/energy.js";
import { registerWidgetResource, textResult } from "../../lib/widget.js";
import { r0, r1, r3 } from "./analysis.js";
import { guarded, zoneOrError } from "./dataTools.js";
import { gridomics, type DailyDay } from "./gridomics.js";

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function monthlyMix(days: DailyDay[]): TrendSeries["monthlyMix"] {
  const months = new Map<string, { days: number; mw: Record<FuelGroup, number> }>();
  for (const d of days) {
    if (!d.perFuelMW || !Object.keys(d.perFuelMW).length) continue;
    const m = d.day.slice(0, 7);
    const acc = months.get(m) ?? { days: 0, mw: groupFuels({}) };
    const g = groupFuels(d.perFuelMW);
    for (const k of Object.keys(g) as FuelGroup[]) acc.mw[k] += g[k];
    acc.days++;
    months.set(m, acc);
  }
  return [...months.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, v]) => ({
      month,
      days: v.days,
      mw: Object.fromEntries(FUEL_GROUPS.map(({ group }) => [group, Math.round(v.mw[group] / v.days)])) as Record<FuelGroup, number>,
    }));
}

const mean = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => n != null);
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
};

/**
 * A full day whose min and max intensity are identical is a source artefact (e.g. DE on 2026-11-11: 96 samples of
 * exactly 12 g/kWh at 100 % renewables), not a real grid state. Such days become gaps rather than being charted.
 */
export const isFlatLined = (d: DailyDay) => d.minIntensity != null && d.minIntensity === d.maxIntensity && d.sampleCount >= 24;

export function registerTrends(server: McpServer) {
  const resourceUri = registerWidgetResource(server, {
    ns: "energy",
    name: "energy-trends",
    title: "Grid Pulse Europe trends",
    description: "Daily CO₂ intensity, renewables, price and monthly generation mix for up to four zones.",
  });

  registerAppTool(
    server,
    "show_energy_trends",
    {
      title: "Show long-term energy trends",
      description:
        "Shows interactive diagrams comparing 1–4 bidding zones over up to a year of daily data: CO₂ intensity with the " +
        "daily min–max band, renewable share, day-ahead price, monthly generation mix by fuel and the Europe-wide average. " +
        "Use for comparisons over weeks or months (e.g. 'Germany vs France over the last 6 months'). The daily archive " +
        "starts in June 2026.",
      inputSchema: z.object({
        zones: z.array(z.string()).min(1).max(4).describe("Zones or countries, e.g. ['Germany', 'France']"),
        days: z.number().int().min(7).max(366).optional().describe("Look-back in days ending today (default 180)"),
        includeEurope: z.boolean().optional().describe("Add the Europe-wide average (default true, last 90 days)"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri, visibility: ["model", "app"] } },
    },
    ({ zones, days = 180, includeEurope = true }) =>
      guarded(async () => {
        const ids: ZoneId[] = [];
        const notes: string[] = [];
        for (const name of zones) {
          const r = zoneOrError(name);
          if ("error" in r) return r.error;
          if (!ids.includes(r.id)) ids.push(r.id);
          if (r.note) notes.push(r.note);
        }
        const toMs = Date.now();
        const to = isoDay(toMs);
        const from = isoDay(toMs - (days - 1) * DAY_MS);
        const [dailies, stats] = await Promise.all([
          Promise.all(ids.map((id) => gridomics().daily(id, from, to))),
          includeEurope ? gridomics().stats(90).catch(() => null) : Promise.resolve(null),
        ]);
        const series: TrendSeries[] = dailies.map((d, i) => {
          const ok = d.days.map((x) => !isFlatLined(x));
          const gap = <T,>(v: T, k: number) => (ok[k] ? v : null);
          return {
            zoneId: ids[i],
            name: zoneName(ids[i]),
            days: d.days.map((x) => x.day),
            intensity: d.days.map((x, k) => gap(r0(x.intensity), k)),
            minIntensity: d.days.map((x, k) => gap(r0(x.minIntensity), k)),
            maxIntensity: d.days.map((x, k) => gap(r0(x.maxIntensity), k)),
            price: d.days.map((x) => r1(x.priceEurPerMWh)),
            renewableShare: d.days.map((x, k) => gap(r3(x.renewableShare), k)),
            monthlyMix: monthlyMix(d.days.filter((_, k) => ok[k])),
          };
        });
        for (const [i, d] of dailies.entries()) {
          const flat = d.days.filter(isFlatLined).map((x) => x.day);
          if (flat.length) notes.push(`${zoneName(ids[i])}: ${flat.join(", ")} reported one constant value all day (suspected feed outage) and ${flat.length > 1 ? "are" : "is"} shown as a gap.`);
        }
        const europe = stats
          ? {
              days: stats.europeDaily.map((d) => d.dayUtc),
              avgIntensity: stats.europeDaily.map((d) => r0(d.avgIntensity)),
              avgPrice: stats.europeDaily.map((d) => r1(d.avgPrice)),
              avgRenewableShare: stats.europeDaily.map((d) => r3(d.avgRenewableShare)),
            }
          : null;

        const perZone = series.map((s) => {
          const third = Math.max(1, Math.floor(s.days.length / 3));
          const idxMax = s.intensity.reduce<number>((bi, v, i) => (v != null && v > (s.intensity[bi] ?? -1) ? i : bi), 0);
          const idxMin = s.intensity.reduce<number>((bi, v, i) => (v != null && v < (s.intensity[bi] ?? Infinity) ? i : bi), 0);
          return {
            zoneId: s.zoneId,
            name: s.name,
            daysWithData: s.days.length,
            firstDay: s.days[0] ?? null,
            avgIntensity: r0(mean(s.intensity)),
            avgPrice: r1(mean(s.price)),
            avgRenewableShare: r3(mean(s.renewableShare)),
            intensityFirstThird: r0(mean(s.intensity.slice(0, third))),
            intensityLastThird: r0(mean(s.intensity.slice(-third))),
            dirtiestDay: s.days.length ? { day: s.days[idxMax], intensity: s.intensity[idxMax] } : null,
            cleanestDay: s.days.length ? { day: s.days[idxMin], intensity: s.intensity[idxMin] } : null,
          };
        });
        const lines = perZone.map((z) =>
          z.daysWithData
            ? `${z.name} (${z.zoneId}), ${z.daysWithData} days from ${z.firstDay}: avg ${z.avgIntensity} g/kWh (first third ${z.intensityFirstThird} → last third ${z.intensityLastThird}), ` +
              `${z.avgPrice} €/MWh, renewables ${z.avgRenewableShare == null ? "n/a" : Math.round(z.avgRenewableShare * 100) + " %"}; ` +
              `cleanest day ${z.cleanestDay?.day} (${z.cleanestDay?.intensity}), dirtiest ${z.dirtiestDay?.day} (${z.dirtiestDay?.intensity}).`
            : `${z.name} (${z.zoneId}): no archived days in this range.`,
        );
        const withData = perZone.filter((z) => z.avgIntensity);
        if (withData.length >= 2) {
          const [a, b] = [...withData].sort((x, y) => x.avgIntensity! - y.avgIntensity!);
          lines.push(`${a.name} was on average ${(b.avgIntensity! / a.avgIntensity!).toFixed(1)}× cleaner than ${b.name}.`);
        }
        const eu = europe ? r0(mean(europe.avgIntensity)) : null;
        if (eu != null) lines.push(`Europe-wide average over the last 90 days: ${eu} g/kWh.`);
        const meta: TrendsMeta = { from, to, zones: series, europe };
        return textResult(
          [`The trends dashboard (${from} → ${to}) is now shown to the user.`, ...lines, ...notes, ATTRIBUTION + "."].join("\n"),
          { from, to, zones: perZone, europeAvgIntensity90d: eu },
          { trends: meta },
        );
      }),
  );
}

// show_grid_map (UI) + app-only helpers the widget calls: get_grid_timeline (hourly preload) and get_zone_detail.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ATTRIBUTION, MAP_LAYERS, ZONE_IDS, zoneName, type GridMapMeta, type GridMapView, type MapLayer, type ZoneDetail, type ZoneId } from "../../../../shared/energy.js";
import { errorResult, registerWidgetResource, textResult } from "../../lib/widget.js";
import { buildForecastFrames, buildFrame, hourFloor, HOUR_MS, r0, r1, r3 } from "./analysis.js";
import { guarded, netExport, topFuels, zoneOrError } from "./dataTools.js";
import { gridomics, type PriceBaselinePayload } from "./gridomics.js";

/** The replay covers the 24 full hours before the current hour (Gridomics keeps ~7 days of hourly history). */
export const REPLAY_HOURS = 24;

async function baselineOrUndefined(): Promise<PriceBaselinePayload | undefined> {
  try {
    return await gridomics().priceBaseline();
  } catch {
    return undefined;
  }
}

/** "now" | "-6h" | "+3h" | ISO → hour-aligned ISO or "now", plus a note when it had to be clamped */
export function parseMapTime(input: string | undefined, nowMs: number): { time: string; note?: string } {
  const s = (input ?? "now").trim().toLowerCase();
  if (!s || s === "now" || s === "live") return { time: "now" };
  const rel = /^([+-])\s*(\d{1,3})\s*h/.exec(s);
  const target = rel ? nowMs + (rel[1] === "-" ? -1 : 1) * Number(rel[2]) * HOUR_MS : Date.parse(input!);
  if (!Number.isFinite(target)) return { time: "now", note: `Could not parse time "${input}"; showing now.` };
  const h = hourFloor(target);
  const oldest = hourFloor(nowMs) - REPLAY_HOURS * HOUR_MS;
  if (h < oldest) return { time: new Date(oldest).toISOString(), note: `The map replay covers the last ${REPLAY_HOURS} hours; showing the oldest hour.` };
  if (h <= hourFloor(nowMs) && target <= nowMs) return h === hourFloor(nowMs) ? { time: "now" } : { time: new Date(h).toISOString() };
  return { time: new Date(h).toISOString() };
}

const LAYER_LABEL: Record<MapLayer, string> = {
  co2: "carbon intensity",
  price: "day-ahead price",
  renewables: "renewable share",
  anomaly: "price anomaly vs the usual for this hour",
};

export function registerGridMap(server: McpServer) {
  const resourceUri = registerWidgetResource(server, {
    ns: "energy",
    name: "grid-map",
    title: "Grid Pulse Europe map",
    description: "Live map of Europe's 45 power bidding zones with replay, forecast, flows and zone details.",
  });

  registerAppTool(
    server,
    "show_grid_map",
    {
      title: "Show Europe's power grid map",
      description:
        "Shows an interactive live map of Europe's 45 electricity bidding zones in the chat: carbon intensity, day-ahead " +
        "price, renewable share or price anomaly, animated cross-border flows, a time scrubber (last 24 h replay → now → " +
        "day-ahead forecast) and a detail panel per zone. You control the widget through the arguments: layer, time " +
        "(e.g. '-12h', '+6h', ISO), focusZone, highlightZones and autoplay (animated 24 h replay). When the user clicks " +
        "a zone, its values are shared with you as context; refer to it as the user's selection.",
      inputSchema: z.object({
        layer: z.enum(MAP_LAYERS as [MapLayer, ...MapLayer[]]).optional().describe("co2 (default) | price | renewables | anomaly"),
        time: z.string().optional().describe("'now' (default), relative like '-6h' / '+8h', or an ISO time (last 24 h or day-ahead)"),
        focusZone: z.string().optional().describe("Zone or country to zoom to and open, e.g. 'Germany', 'NO-2'"),
        highlightZones: z.array(z.string()).max(10).optional().describe("Zones to outline"),
        autoplay: z.boolean().optional().describe("Animate the last 24 hours up to now (replay)"),
        title: z.string().max(80).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri, visibility: ["model", "app"] } },
    },
    (args) =>
      guarded(async () => {
        const nowMs = Date.now();
        const [snap, baseline] = await Promise.all([gridomics().snapshot(), baselineOrUndefined()]);
        const notes: string[] = [];
        let focus: ZoneId | null = null;
        if (args.focusZone) {
          const r = zoneOrError(args.focusZone);
          if ("error" in r) return r.error;
          focus = r.id;
          if (r.note) notes.push(r.note);
        }
        const highlight = (args.highlightZones ?? []).map((h) => zoneOrError(h)).flatMap((r) => ("id" in r ? [r.id] : []));
        let { time, note } = parseMapTime(args.autoplay ? `-${REPLAY_HOURS}h` : args.time, nowMs);
        if (note) notes.push(note);
        const layer = args.layer ?? "co2";
        if (time !== "now" && Date.parse(time) > nowMs) {
          const fc = await gridomics().forecast();
          const end = fc.horizonEndIso ? Date.parse(fc.horizonEndIso) : nowMs;
          if (Date.parse(time) > end) {
            time = new Date(hourFloor(end)).toISOString();
            notes.push(`The day-ahead forecast currently ends at ${fc.horizonEndIso}; showing its last hour.`);
          }
          if (layer === "co2") notes.push("There is no honest CO₂ forecast, so future hours show 'no data' on the CO₂ layer.");
        }
        const now = buildFrame(snap.generatedAt, "now", snap.zones, baseline);
        const view: GridMapView = { layer, time, focusZone: focus, highlightZones: highlight, autoplay: !!args.autoplay, title: args.title ?? null };

        const ranked = (key: "c" | "p" | "r", dir: 1 | -1) =>
          ZONE_IDS.map((id, i) => ({ id, v: now[key][i] }))
            .filter((x): x is { id: ZoneId; v: number } => x.v != null)
            .sort((a, b) => dir * (a.v - b.v))
            .slice(0, 3);
        const list = (xs: { id: ZoneId; v: number }[], unit: string, mul = 1) => xs.map((x) => `${zoneName(x.id)} ${Math.round(x.v * mul)}${unit}`).join(", ");
        const prices = now.p.filter((v): v is number => v != null);
        const fz = focus ? snap.zones[focus] : undefined;
        const summary = {
          generatedAt: snap.generatedAt,
          cleanest: ranked("c", 1),
          dirtiest: ranked("c", -1),
          cheapest: ranked("p", 1),
          priciest: ranked("p", -1),
          priceSpread: prices.length ? r1(Math.max(...prices) - Math.min(...prices)) : null,
          focus: fz
            ? {
                zoneId: focus,
                intensity: r0(fz.intensityGCO2eqPerKwh),
                price: r1(fz.priceEurPerMWh),
                renewableShare: r3(fz.renewableShare),
                netExportMW: netExport(fz),
                topFuels: topFuels(fz, 3),
              }
            : null,
        };
        const text = [
          `The interactive grid map is now shown to the user (layer: ${LAYER_LABEL[layer]}, time: ${time === "now" ? "now" : time}${view.autoplay ? ", replaying the last 24 hours" : ""}).`,
          `Snapshot ${snap.generatedAt}. Cleanest: ${list(summary.cleanest, " g/kWh")}. Dirtiest: ${list(summary.dirtiest, " g/kWh")}.`,
          `Cheapest: ${list(summary.cheapest, " €/MWh")}. Priciest: ${list(summary.priciest, " €/MWh")}.`,
          summary.focus
            ? `Focused on ${zoneName(focus!)}: ${summary.focus.intensity ?? "n/a"} g/kWh, ${summary.focus.price ?? "n/a"} €/MWh, renewables ${summary.focus.renewableShare == null ? "n/a" : Math.round(summary.focus.renewableShare * 100) + " %"}.`
            : "",
          ...notes,
          "Do not repeat all numbers; the user sees them in the map. " + ATTRIBUTION + ".",
        ].filter(Boolean);
        const meta: GridMapMeta = { view, now, generatedAt: snap.generatedAt, replayHours: REPLAY_HOURS };
        return textResult(text.join("\n"), { view, summary }, { gridMap: meta });
      }),
  );

  registerAppTool(
    server,
    "get_grid_timeline",
    {
      title: "Grid timeline (widget helper)",
      description:
        "Hourly map frames for the replay scrubber: hour offsets [from, to) relative to the current hour, or the day-ahead " +
        "forecast frames. The widget preloads the 24 h replay in parallel chunks.",
      inputSchema: z.object({
        from: z.number().int().min(-REPLAY_HOURS).max(0).optional().describe("First hour offset (inclusive), e.g. -24"),
        to: z.number().int().min(-REPLAY_HOURS + 1).max(0).optional().describe("Last hour offset (exclusive), e.g. -18"),
        forecast: z.boolean().optional().describe("Return the day-ahead forecast frames instead"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri, visibility: ["app"] } },
    },
    ({ from = -REPLAY_HOURS, to = 0, forecast }) =>
      guarded(async () => {
        const baseline = await baselineOrUndefined();
        if (forecast) {
          const fc = await gridomics().forecast();
          const frames = buildForecastFrames(fc, new Date().toISOString(), baseline);
          return textResult(`${frames.length} forecast frames`, { frames, horizonEnd: fc.horizonEndIso });
        }
        if (to <= from) return errorResult("`to` must be greater than `from`.");
        const h = hourFloor(Date.now());
        const times = Array.from({ length: to - from }, (_, i) => new Date(h + (from + i) * HOUR_MS).toISOString());
        const snaps = await Promise.all(times.map((t) => gridomics().at(t)));
        const frames = snaps.map((s, i) => buildFrame(times[i], "past", s.zones, baseline));
        return textResult(`${frames.length} hourly frames ${times[0]} → ${times.at(-1)}`, { frames });
      }),
  );

  registerAppTool(
    server,
    "get_zone_detail",
    {
      title: "Zone detail (widget helper)",
      description: "Fuel mix, consumption intensity, flows, freshness and provenance for one zone. Used by the map's zone panel.",
      inputSchema: z.object({ zoneId: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri, visibility: ["app"] } },
    },
    ({ zoneId }) =>
      guarded(async () => {
        const r = zoneOrError(zoneId);
        if ("error" in r) return r.error;
        const z = (await gridomics().snapshot()).zones[r.id];
        if (!z) return errorResult(`No data for ${r.id}`);
        const detail: ZoneDetail = {
          zoneId: r.id,
          observedAt: z.observedAt,
          freshness: z.freshness,
          coverage: r3(z.coverage),
          consumptionIntensity: r0(z.consumptionIntensityGCO2eqPerKwh),
          mix: Object.fromEntries(Object.entries(z.mix ?? {}).map(([k, v]) => [k, r3(v)!])),
          flows: Object.fromEntries(Object.entries(z.crossBorderFlowsMW ?? {}).map(([k, v]) => [k, Math.round(v)])),
          provenance: (z.provenance?.citationChain ?? []).slice(0, 2),
        };
        return textResult(`${zoneName(r.id)} detail`, { ...detail });
      }),
  );
}

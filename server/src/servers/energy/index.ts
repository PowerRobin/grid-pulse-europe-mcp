import type { ServerDef } from "../registry.js";
import { registerDataTools } from "./dataTools.js";
import { registerGridMap } from "./gridMap.js";
import { registerTrends } from "./trends.js";

/** Grid Pulse Europe: live European electricity data (Gridomics) as maps, diagrams and data tools. */
export const energyServer: ServerDef = {
  id: "energy",
  info: { name: "grid-pulse-europe", title: "Grid Pulse Europe", version: "1.0.0" },
  description:
    "Live European electricity grid: CO₂ intensity, day-ahead prices, renewables and cross-border flows for 45 bidding " +
    "zones as an interactive map with 24 h replay and forecast, long-term diagrams and data-only tools.",
  instructions: [
    "Grid Pulse Europe answers questions about Europe's electricity grid with live data (45 bidding zones; source: Gridomics/ENTSO-E).",
    "- Map questions ('show me', 'where', 'right now', replays, the future): show_grid_map. Control it through its arguments:",
    "  layer (co2/price/renewables/anomaly), time ('-12h', '+6h', ISO), focusZone, highlightZones, autoplay=true for the 24 h replay.",
    "  To change what the user sees, call show_grid_map again with new arguments.",
    "- Comparisons over weeks or months: show_energy_trends (1–4 zones, daily archive since June 2026).",
    "- Facts you need to reason or answer in text: get_grid_snapshot, get_zone_history, get_europe_stats.",
    "- 'When should I charge / run / consume?': find_charging_window (cheapest, greenest and worst hours from the day-ahead forecast).",
    "When the user clicks a zone in the map, its current values arrive in updated app context. Words like 'there', 'this zone',",
    "'selected country' or 'selected zone' refer to the latest Selected zone in that context, not a previous map focus or comparison.",
    "For questions about that zone's last 24 hours, call get_zone_history for that zone ID; do not infer missing history from the map snapshot.",
    "An explicit 'My selected country / bidding zone is ...' user message also sets that selection. Widget buttons may send such messages.",
    "Honesty: there is no CO₂ or flow forecast, and zones without trustworthy data are reported as 'no data'. Never invent values.",
    "Keep answers short when a widget already shows the numbers, and credit 'data via Gridomics' when quoting figures.",
  ].join("\n"),
  tools: [
    ["show_grid_map", "Live map: CO₂, price, renewables or price anomaly, flows, 24 h replay → forecast, zone details."],
    ["show_energy_trends", "Daily diagrams for up to 4 zones: CO₂ band, renewables, price, monthly fuel mix, Europe average."],
    ["get_grid_snapshot", "Data: rank zones or get specific zones right now (values, mix, net exports, freshness)."],
    ["get_zone_history", "Data: 24 h hourly or 7 d 4-hourly series for one zone."],
    ["get_europe_stats", "Data: Europe-wide daily trend over 7–90 days and the latest mix."],
    ["find_charging_window", "Data: cheapest / greenest / worst N-hour windows from the day-ahead forecast."],
  ],
  register(server) {
    registerGridMap(server);
    registerTrends(server);
    registerDataTools(server);
  },
};

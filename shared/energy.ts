// Energy domain constants shared by the Grid Pulse Europe server (server/src/servers/energy) and its widgets.

/** The 45 bidding zones Gridomics reports, in a fixed order (columnar timeline arrays use this order). */
export const ZONES = {
  EE: { name: "Estonia", country: "EE" },
  FI: { name: "Finland", country: "FI" },
  LT: { name: "Lithuania", country: "LT" },
  LV: { name: "Latvia", country: "LV" },
  "NO-1": { name: "Norway · Oslo", country: "NO" },
  "NO-2": { name: "Norway · South", country: "NO" },
  "NO-3": { name: "Norway · Central", country: "NO" },
  "NO-4": { name: "Norway · North", country: "NO" },
  "NO-5": { name: "Norway · West", country: "NO" },
  "SE-1": { name: "Sweden · Luleå", country: "SE" },
  "SE-2": { name: "Sweden · Sundsvall", country: "SE" },
  "SE-3": { name: "Sweden · Stockholm", country: "SE" },
  "SE-4": { name: "Sweden · Malmö", country: "SE" },
  IE: { name: "Ireland", country: "IE" },
  GB: { name: "Great Britain", country: "GB" },
  AL: { name: "Albania", country: "AL" },
  BA: { name: "Bosnia & Herzegovina", country: "BA" },
  BG: { name: "Bulgaria", country: "BG" },
  GR: { name: "Greece", country: "GR" },
  HR: { name: "Croatia", country: "HR" },
  ME: { name: "Montenegro", country: "ME" },
  MK: { name: "North Macedonia", country: "MK" },
  RO: { name: "Romania", country: "RO" },
  RS: { name: "Serbia", country: "RS" },
  SI: { name: "Slovenia", country: "SI" },
  AT: { name: "Austria", country: "AT" },
  BE: { name: "Belgium", country: "BE" },
  CH: { name: "Switzerland", country: "CH" },
  CZ: { name: "Czechia", country: "CZ" },
  DE: { name: "Germany", country: "DE" },
  FR: { name: "France", country: "FR" },
  HU: { name: "Hungary", country: "HU" },
  NL: { name: "Netherlands", country: "NL" },
  PL: { name: "Poland", country: "PL" },
  SK: { name: "Slovakia", country: "SK" },
  ES: { name: "Spain", country: "ES" },
  PT: { name: "Portugal", country: "PT" },
  "IT-NORD": { name: "Italy · North", country: "IT" },
  "IT-CNOR": { name: "Italy · Centre-North", country: "IT" },
  "IT-CSUD": { name: "Italy · Centre-South", country: "IT" },
  "IT-SUD": { name: "Italy · South", country: "IT" },
  "IT-SARD": { name: "Italy · Sardinia", country: "IT" },
  "IT-SICI": { name: "Italy · Sicily", country: "IT" },
  "DK-1": { name: "Denmark · West", country: "DK" },
  "DK-2": { name: "Denmark · East", country: "DK" },
} as const;

export type ZoneId = keyof typeof ZONES;
export const ZONE_IDS = Object.keys(ZONES) as ZoneId[];
export const isZoneId = (id: string): id is ZoneId => id in ZONES;

export const zoneName = (id: string) => (isZoneId(id) ? ZONES[id].name : id);
/** "Norway · South" → "Norway" */
export const countryName = (id: string) => zoneName(id).split(" · ")[0];

/** Countries split into several bidding zones → the zone used when the user just names the country. */
const REPRESENTATIVE: Record<string, ZoneId> = { NO: "NO-1", SE: "SE-3", IT: "IT-NORD", DK: "DK-2" };
const ALIASES: Record<string, ZoneId> = {
  "DE-LU": "DE", LU: "DE", LUXEMBOURG: "DE", UK: "GB", "UNITED KINGDOM": "GB", BRITAIN: "GB", ENGLAND: "GB",
  SCOTLAND: "GB", WALES: "GB", "CZECH REPUBLIC": "CZ", HOLLAND: "NL", "THE NETHERLANDS": "NL", BOSNIA: "BA",
  MACEDONIA: "MK", DEUTSCHLAND: "DE", FRANKREICH: "FR", "ÖSTERREICH": "AT", SCHWEIZ: "CH", SPANIEN: "ES",
  POLEN: "PL", NIEDERLANDE: "NL", BELGIEN: "BE", TSCHECHIEN: "CZ", OSLO: "NO-1", BERGEN: "NO-5", STOCKHOLM: "SE-3",
  "MALMÖ": "SE-4", MALMO: "SE-4", MILAN: "IT-NORD", ROME: "IT-CSUD", NAPLES: "IT-CSUD", COPENHAGEN: "DK-2",
  AARHUS: "DK-1", SICILY: "IT-SICI", SARDINIA: "IT-SARD",
};
const COUNTRY_ALIASES: Record<string, string> = {
  NORWAY: "NO", NORWEGEN: "NO", SWEDEN: "SE", SCHWEDEN: "SE", ITALY: "IT", ITALIEN: "IT", DENMARK: "DK", "DÄNEMARK": "DK",
};

export interface ResolvedZone {
  id: ZoneId;
  /** Explanation when a country with several bidding zones was mapped to one of them */
  note?: string;
}

/** Resolves "DE", "de-lu", "Germany", "Norway", "Norway · South" or "NO-2" to a bidding zone. */
export function resolveZone(input: string | undefined | null): ResolvedZone | null {
  if (!input) return null;
  const up = input.trim().toUpperCase();
  if (isZoneId(up)) return { id: up };
  if (ALIASES[up]) return { id: ALIASES[up] };
  const byName = ZONE_IDS.find((id) => zoneName(id).toUpperCase() === up);
  if (byName) return { id: byName };
  const country = REPRESENTATIVE[up] ? up : COUNTRY_ALIASES[up];
  if (country) {
    const id = REPRESENTATIVE[country];
    const all = ZONE_IDS.filter((z) => z.startsWith(country + "-"));
    return { id, note: `${countryName(id)} has ${all.length} bidding zones (${all.join(", ")}); using ${id} (${zoneName(id)}).` };
  }
  const byCountry = ZONE_IDS.find((id) => countryName(id).toUpperCase() === up);
  return byCountry ? { id: byCountry } : null;
}

export type FuelGroup = "Solar" | "Wind" | "Hydro" | "Nuclear" | "Bio & other RE" | "Gas" | "Coal & lignite" | "Oil & other";
export const FUEL_GROUPS: { group: FuelGroup; color: string }[] = [
  { group: "Solar", color: "#ffd54f" },
  { group: "Wind", color: "#4db6ac" },
  { group: "Hydro", color: "#29b6f6" },
  { group: "Nuclear", color: "#ba68c8" },
  { group: "Bio & other RE", color: "#7cb342" },
  { group: "Gas", color: "#f57c00" },
  { group: "Coal & lignite", color: "#6d4c41" },
  { group: "Oil & other", color: "#78909c" },
];

/** ENTSO-E production types (PsrType) → label, colour, display group */
export const FUELS: Record<string, { label: string; color: string; group: FuelGroup }> = {
  B01: { label: "Biomass", color: "#7cb342", group: "Bio & other RE" },
  B02: { label: "Lignite", color: "#6d4c41", group: "Coal & lignite" },
  B03: { label: "Coal gas", color: "#5d4037", group: "Coal & lignite" },
  B04: { label: "Gas", color: "#f57c00", group: "Gas" },
  B05: { label: "Hard coal", color: "#424242", group: "Coal & lignite" },
  B06: { label: "Oil", color: "#8d6e63", group: "Oil & other" },
  B07: { label: "Oil shale", color: "#795548", group: "Coal & lignite" },
  B08: { label: "Peat", color: "#a1887f", group: "Coal & lignite" },
  B09: { label: "Geothermal", color: "#e57373", group: "Bio & other RE" },
  B10: { label: "Pumped storage", color: "#4fc3f7", group: "Hydro" },
  B11: { label: "Hydro (river)", color: "#29b6f6", group: "Hydro" },
  B12: { label: "Hydro (reservoir)", color: "#0288d1", group: "Hydro" },
  B13: { label: "Marine", color: "#00acc1", group: "Bio & other RE" },
  B14: { label: "Nuclear", color: "#ba68c8", group: "Nuclear" },
  B15: { label: "Other renewable", color: "#9ccc65", group: "Bio & other RE" },
  B16: { label: "Solar", color: "#ffd54f", group: "Solar" },
  B17: { label: "Waste", color: "#90a4ae", group: "Oil & other" },
  B18: { label: "Wind offshore", color: "#4db6ac", group: "Wind" },
  B19: { label: "Wind onshore", color: "#80cbc4", group: "Wind" },
  B20: { label: "Other", color: "#78909c", group: "Oil & other" },
};
export const fuelLabel = (code: string) => FUELS[code]?.label ?? code;

/** Sums PsrType values (MW or shares) into display groups */
export function groupFuels(values: Record<string, number> | null | undefined): Record<FuelGroup, number> {
  const out = Object.fromEntries(FUEL_GROUPS.map((g) => [g.group, 0])) as Record<FuelGroup, number>;
  for (const [code, v] of Object.entries(values ?? {})) {
    const g = FUELS[code]?.group;
    if (g && Number.isFinite(v)) out[g] += v;
  }
  return out;
}

export type MapLayer = "co2" | "price" | "renewables" | "anomaly";
export const MAP_LAYERS: MapLayer[] = ["co2", "price", "renewables", "anomaly"];

/**
 * One hourly map frame in columnar form: arrays follow ZONE_IDS order (null = no data, never guessed).
 * c = gCO₂/kWh, p = €/MWh, r = renewable share of generation (0–1), w = forecast wind+solar share of demand,
 * a = price anomaly in σ vs the same hour over the last 7 days, f = cross-border flows keyed "A|B" (sorted pair),
 * value = MW exported from A to B (negative = B → A).
 */
export interface GridFrame {
  t: string;
  kind: "past" | "now" | "forecast";
  c: (number | null)[];
  p: (number | null)[];
  r: (number | null)[];
  w?: (number | null)[];
  a?: (number | null)[];
  f?: Record<string, number>;
}

export const flowKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Wholesale cost and CO₂ of one EV charge — the "relatable" unit used across the demo */
export const EV_KWH = 60;
export const PETROL_KG_PER_KM = 0.12;
export function evCharge(priceEurPerMWh: number | null | undefined, gPerKwh: number | null | undefined, kwh = EV_KWH) {
  return {
    eur: priceEurPerMWh == null ? null : (priceEurPerMWh * kwh) / 1000,
    kgCo2: gPerKwh == null ? null : (gPerKwh * kwh) / 1000,
    petrolKm: gPerKwh == null ? null : (gPerKwh * kwh) / 1000 / PETROL_KG_PER_KM,
  };
}

export const ATTRIBUTION = "Data via Gridomics (ENTSO-E Transparency Platform, IPCC AR5 emission factors)";

/** show_grid_map → widget (result._meta.gridMap; not sent to the model) */
export interface GridMapView {
  layer: MapLayer;
  /** "now", or an hour-aligned ISO instant in the replay (past) or day-ahead (future) range */
  time: string;
  focusZone: ZoneId | null;
  highlightZones: ZoneId[];
  autoplay: boolean;
  title: string | null;
}
export interface GridMapMeta {
  view: GridMapView;
  now: GridFrame;
  generatedAt: string;
  replayHours: number;
}

/** get_zone_detail → widget */
export interface ZoneDetail {
  zoneId: ZoneId;
  observedAt: string | null;
  freshness: "fresh" | "delayed" | "modeled" | "unknown";
  coverage: number | null;
  consumptionIntensity: number | null;
  mix: Record<string, number>;
  flows: Record<string, number>;
  provenance: string[];
}

/** show_energy_trends → widget (result._meta.trends) */
export interface TrendSeries {
  zoneId: ZoneId;
  name: string;
  days: string[];
  intensity: (number | null)[];
  minIntensity: (number | null)[];
  maxIntensity: (number | null)[];
  price: (number | null)[];
  renewableShare: (number | null)[];
  /** Mean MW per fuel group per calendar month (days without fuel data are skipped) */
  monthlyMix: { month: string; days: number; mw: Record<FuelGroup, number> }[];
}
export interface TrendsMeta {
  from: string;
  to: string;
  zones: TrendSeries[];
  europe: { days: string[]; avgIntensity: (number | null)[]; avgPrice: (number | null)[]; avgRenewableShare: (number | null)[] } | null;
}

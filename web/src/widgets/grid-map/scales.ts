import { ZONE_IDS, type GridFrame, type MapLayer } from "@common/energy";

export interface LayerDef {
  label: string;
  short: string;
  unit: string;
  title: string;
  stops: [number, string][];
  ticks: number[];
  /** Higher is better (renewables) → "best" means max */
  higherIsBetter?: boolean;
  format: (v: number) => string;
}

export const LAYERS: Record<MapLayer, LayerDef> = {
  co2: {
    label: "CO₂",
    short: "CO₂",
    unit: "g/kWh",
    title: "Carbon intensity of generation",
    stops: [[0, "#1a9850"], [100, "#66bd63"], [200, "#d9ef8b"], [320, "#fee08b"], [450, "#f46d43"], [650, "#a50026"]],
    ticks: [0, 200, 400, 650],
    format: (v) => `${Math.round(v)}`,
  },
  price: {
    label: "Price",
    short: "€",
    unit: "€/MWh",
    title: "Day-ahead price",
    stops: [[0, "#2c7bb6"], [60, "#5fa2d0"], [120, "#abd9e9"], [180, "#fee090"], [260, "#f46d43"], [400, "#a50026"]],
    ticks: [0, 120, 260, 400],
    format: (v) => `${Math.round(v)}`,
  },
  renewables: {
    label: "Renewables",
    short: "%",
    unit: "%",
    title: "Renewable share of generation",
    stops: [[0, "#7f3b08"], [0.2, "#d36a1f"], [0.4, "#f3c37a"], [0.6, "#9fd6c9"], [0.8, "#35978f"], [1, "#01665e"]],
    ticks: [0, 0.5, 1],
    higherIsBetter: true,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  anomaly: {
    label: "Anomaly",
    short: "σ",
    unit: "σ",
    title: "Price vs usual for this hour (7-day baseline)",
    stops: [[-3, "#2166ac"], [-1.5, "#67a9cf"], [0, "#e9e6df"], [1.5, "#ef8a62"], [3, "#b2182b"]],
    ticks: [-3, 0, 3],
    format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}σ`,
  },
};

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Colour for a value on a layer's scale; null → the "no data" hatch */
export function colorFor(layer: MapLayer, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "url(#gp-hatch)";
  const st = LAYERS[layer].stops;
  if (v <= st[0][0]) return st[0][1];
  if (v >= st[st.length - 1][0]) return st[st.length - 1][1];
  for (let i = 1; i < st.length; i++) {
    if (v <= st[i][0]) {
      const [a, ca] = st[i - 1];
      const [b, cb] = st[i];
      const k = (v - a) / (b - a);
      const A = rgb(ca);
      const B = rgb(cb);
      return `rgb(${A.map((x, j) => Math.round(x + (B[j] - x) * k)).join(",")})`;
    }
  }
  return st[st.length - 1][1];
}

export function gradientCss(layer: MapLayer): string {
  const st = LAYERS[layer].stops;
  const lo = st[0][0];
  const hi = st[st.length - 1][0];
  return `linear-gradient(90deg,${st.map(([v, c]) => `${c} ${(((v - lo) / (hi - lo)) * 100).toFixed(0)}%`).join(",")})`;
}

/** A frame at a fractional timeline position: values and flows blend between hours, gaps stay gaps */
export interface ViewFrame {
  t: string;
  kind: GridFrame["kind"];
  c: (number | null)[];
  p: (number | null)[];
  r: (number | null)[];
  w: (number | null)[];
  a: (number | null)[];
  f: Record<string, number>;
}

const lerp = (a: number | null | undefined, b: number | null | undefined, k: number): number | null => {
  if (a == null || b == null) return (k < 0.5 ? a : b) ?? null;
  return a + (b - a) * k;
};
const empty = () => ZONE_IDS.map(() => null);

export function frameAt(frames: GridFrame[], pos: number): ViewFrame {
  const i = Math.max(0, Math.min(frames.length - 1, Math.floor(pos)));
  const j = Math.min(frames.length - 1, i + 1);
  const k = Math.max(0, Math.min(1, pos - i));
  const A = frames[i];
  const B = frames[j];
  const arr = (key: "c" | "p" | "r" | "w" | "a") => {
    const a = A[key] ?? empty();
    const b = B[key] ?? empty();
    return k < 1e-3 || i === j ? a.slice() : a.map((v, n) => lerp(v, b[n], k));
  };
  const f: Record<string, number> = {};
  for (const key of new Set([...Object.keys(A.f ?? {}), ...Object.keys(B.f ?? {})])) {
    f[key] = lerp(A.f?.[key] ?? 0, B.f?.[key] ?? 0, k)!;
  }
  const t = i === j ? A.t : new Date(Date.parse(A.t) + (Date.parse(B.t) - Date.parse(A.t)) * k).toISOString();
  return { t, kind: k < 0.5 ? A.kind : B.kind, c: arr("c"), p: arr("p"), r: arr("r"), w: arr("w"), a: arr("a"), f };
}

/** Value shown on a layer; on forecast frames "renewables" is the forecast wind+solar share of demand */
export function layerValue(frame: Pick<ViewFrame, "kind" | "c" | "p" | "r" | "w" | "a">, layer: MapLayer, i: number): number | null {
  switch (layer) {
    case "co2":
      return frame.c[i];
    case "price":
      return frame.p[i];
    case "renewables":
      return frame.kind === "forecast" ? frame.w[i] : frame.r[i];
    case "anomaly":
      return frame.a[i];
  }
}

export const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

export function reportingMean(values: (number | null)[]): number | null {
  const reported = values.filter((v): v is number => v != null);
  return reported.length ? reported.reduce((sum, v) => sum + v, 0) / reported.length : null;
}

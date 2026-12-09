import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ZONE_IDS, zoneName, type MapLayer, type ZoneId } from "@common/energy";
import geo from "@data/zones-europe.json";
import { LAYERS, colorFor, gradientCss, layerValue, reportingMean, type ViewFrame } from "./scales";
import { Flag, flagUrl } from "./Flag";

interface ZoneGeo {
  d: string;
  cx: number;
  cy: number;
}
const ZONES = geo.zones as Record<ZoneId, ZoneGeo>;
const W = geo.width;
const H = geo.height;

/** Value labels only where they fit at the default zoom (always shown for the selected zone) */
const SMALL = new Set<string>([
  "ME", "MK", "AL", "SI", "IT-SICI", "IT-SARD", "DK-2", "LV", "LT", "EE", "BA", "BE", "NL", "CH", "SK", "HU", "HR", "AT",
  "CZ", "PT", "IE", "RS", "DK-1", "IT-CSUD", "IT-CNOR", "SE-4", "NO-1", "NO-5",
]);
const FLOW_MIN_MW = 250;

export interface MapViewProps {
  frame: ViewFrame;
  layer: MapLayer;
  selected: ZoneId | null;
  highlight: Set<string>;
  showFlows: boolean;
  showLabels: boolean;
  /** Playback/glide in progress: CSS colour transitions are disabled so per-frame interpolation drives the colours */
  animating: boolean;
  width: number;
  height: number;
  /** Space covered by the zone panel (px) so the camera centres the zone in the visible area */
  insetRight: number;
  insetBottom: number;
  onSelect(id: ZoneId | null): void;
  formatTime(iso: string): string;
}

function arc(a: ZoneGeo, b: ZoneGeo) {
  const mx = (a.cx + b.cx) / 2 - (b.cy - a.cy) * 0.18;
  const my = (a.cy + b.cy) / 2 + (b.cx - a.cx) * 0.18;
  return `M${a.cx},${a.cy}Q${mx.toFixed(1)},${my.toFixed(1)} ${b.cx},${b.cy}`;
}

/** Animated viewBox: flies to the selected zone, keeping it centred in the area not covered by the panel */
function useCamera(selected: ZoneId | null, width: number, height: number, insetRight: number, insetBottom: number) {
  const [vb, setVb] = useState<[number, number, number, number]>([0, 0, W, H]);
  const cur = useRef(vb);
  useEffect(() => {
    // Fit the whole map into the container (preserveAspectRatio="xMidYMid meet" handles the rest)
    let target: [number, number, number, number] = [0, 0, W, H];
    if (selected && ZONES[selected] && width > 0) {
      const z = ZONES[selected];
      const visW = Math.max(160, width - insetRight);
      const visH = Math.max(160, height - insetBottom);
      // ~2.1× zoom relative to the fitted map; units per px so the zone sits in the middle of the visible area
      const scale = Math.max(W / width, H / height) / 2.1;
      const vw = width * scale;
      const vh = height * scale;
      target = [z.cx - (visW / 2) * scale, z.cy - (visH / 2) * scale, vw, vh];
    } else if (width > 0) {
      const scale = Math.max(W / width, H / height);
      target = [W / 2 - (width * scale) / 2, H / 2 - (height * scale) / 2, width * scale, height * scale];
    }
    const from = cur.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 750);
      const e = 1 - Math.pow(1 - k, 3);
      const next = from.map((v, i) => v + (target[i] - v) * e) as [number, number, number, number];
      cur.current = next;
      setVb(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [selected, width, height, insetRight, insetBottom]);
  return vb;
}

const Background = memo(function Background() {
  return <path d={geo.background} className="gp-bg-land" />;
});

export function MapView(p: MapViewProps) {
  const vb = useCamera(p.selected, p.width, p.height, p.insetRight, p.insetBottom);
  const [hover, setHover] = useState<{ id: ZoneId; x: number; y: number } | null>(null);
  const [flowHover, setFlowHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Flow dash speed is fixed per arc on first sight; changing animation-duration mid-flight would make arrows jump
  const durations = useRef(new Map<string, number>());

  const values = useMemo(() => ZONE_IDS.map((_, i) => layerValue(p.frame, p.layer, i)), [p.frame, p.layer]);
  const average = reportingMean(values);
  const order = useMemo(() => [
    ...ZONE_IDS.filter((z) => z !== p.selected && z !== hover?.id),
    ...(hover?.id && hover.id !== p.selected ? [hover.id] : []),
    ...(p.selected ? [p.selected] : []),
  ], [p.selected, hover?.id]);

  const flows = p.showFlows
    ? Object.entries(p.frame.f).flatMap(([key, mw]) => {
        const [a, b] = key.split("|") as [ZoneId, ZoneId];
        if (!ZONES[a] || !ZONES[b]) return [];
        const abs = Math.abs(mw);
        if (!durations.current.has(key)) durations.current.set(key, Math.max(0.4, 2.4 - abs / 1500));
        const opacity = Math.max(0, Math.min(0.8, (abs - FLOW_MIN_MW) / 250));
        if (opacity === 0) return [];
        const d = mw >= 0 ? arc(ZONES[a], ZONES[b]) : arc(ZONES[b], ZONES[a]);
        return [{ key, d, from: mw >= 0 ? a : b, to: mw >= 0 ? b : a, mw: abs, width: Math.min(5, 0.8 + abs / 900), opacity, dur: durations.current.get(key)! }];
      })
    : [];

  const zoom = W / vb[2];
  const hoverValue = hover ? values[ZONE_IDS.indexOf(hover.id)] : null;
  const L = LAYERS[p.layer];
  const hoveredFlow = flows.find((f) => f.key === flowHover?.key);
  useEffect(() => {
    if (!hoveredFlow) setFlowHover(null);
  }, [hoveredFlow?.key]);

  return (
    <div ref={boxRef} className="gp-mapbox relative overflow-hidden" style={{ width: p.width, height: p.height }} onMouseLeave={() => { setHover(null); setFlowHover(null); }}>
      <svg
        viewBox={vb.map((v) => v.toFixed(1)).join(" ")}
        width={p.width}
        height={p.height}
        className={p.animating ? "gp-svg gp-animating" : "gp-svg"}
        role="img"
        aria-label={`Map of European bidding zones: ${L.title}`}
        onClick={(e) => {
          if ((e.target as Element).tagName === "svg") p.onSelect(null);
        }}
      >
        <defs>
          <pattern id="gp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" className="gp-hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="6" className="gp-hatch-line" strokeWidth="2.2" />
          </pattern>
          <marker id="gp-arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M0,0L10,5L0,10z" className="gp-arrow" />
          </marker>
          <marker id="gp-arrow-active" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0,0L10,5L0,10z" fill="var(--app-accent)" />
          </marker>
        </defs>
        <Background />
        <g>
          {order.map((id) => {
            const i = ZONE_IDS.indexOf(id);
            return (
              <path
                key={id}
                data-zone={id}
                d={ZONES[id].d}
                fill={colorFor(p.layer, values[i])}
                className={`gp-zone${id === p.selected ? " sel" : ""}${hover?.id === id ? " hovered" : ""}${p.highlight.has(id) ? " hl" : ""}`}
                style={{ strokeWidth: (id === p.selected || hover?.id === id ? 2.4 : p.highlight.has(id) ? 1.4 : 0.6) / Math.sqrt(zoom) }}
                onMouseMove={(e) => {
                  const r = boxRef.current!.getBoundingClientRect();
                  setFlowHover(null);
                  setHover({ id, x: e.clientX - r.left, y: e.clientY - r.top });
                }}
                onMouseLeave={() => setHover(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onSelect(id === p.selected ? null : id);
                }}
              />
            );
          })}
        </g>
      </svg>
      {/* Animated overlay on its own compositing layer: flow dashes and the pulse repaint only these light paths,
          not the 45 detailed zone outlines underneath */}
      <svg
        viewBox={vb.map((v) => v.toFixed(1)).join(" ")}
        width={p.width}
        height={p.height}
        className={p.animating ? "gp-overlay gp-animating" : "gp-overlay"}
        aria-label="Cross-border electricity flows"
      >
        <g>
          {flows.map((f) => (
            <g key={f.key}>
              <path
                d={f.d}
                className={`gp-flow${hoveredFlow?.key === f.key ? " active" : ""}`}
                markerEnd={hoveredFlow?.key === f.key ? "url(#gp-arrow-active)" : "url(#gp-arrow)"}
                style={{ strokeWidth: f.width + (hoveredFlow?.key === f.key ? 1.5 : 0), opacity: hoveredFlow?.key === f.key ? 1 : f.opacity, animationDuration: `${f.dur}s` }}
              />
              <path
                d={f.d}
                className="gp-flow-hit"
                data-flow={f.key}
                vectorEffect="non-scaling-stroke"
                tabIndex={0}
                role="img"
                aria-label={`${zoneName(f.from)} exports ${Math.round(f.mw).toLocaleString("en-GB")} MW to ${zoneName(f.to)}, ${p.formatTime(p.frame.t)}`}
                onMouseMove={(e) => {
                  const r = boxRef.current!.getBoundingClientRect();
                  setHover(null);
                  setFlowHover({ key: f.key, x: e.clientX - r.left, y: e.clientY - r.top });
                }}
                onMouseLeave={() => setFlowHover(null)}
                onFocus={(e) => {
                  const r = boxRef.current!.getBoundingClientRect();
                  const bounds = e.currentTarget.getBoundingClientRect();
                  setHover(null);
                  setFlowHover({ key: f.key, x: bounds.x + bounds.width / 2 - r.x, y: bounds.y + bounds.height / 2 - r.y });
                }}
                onBlur={() => setFlowHover(null)}
              />
            </g>
          ))}
        </g>
        {p.showLabels ? (
          <g>
            {ZONE_IDS.map((id, i) => {
              if (SMALL.has(id) && id !== p.selected && zoom < 1.6) return null;
              const v = values[i];
              if (v == null) return null;
              return (
                <g key={id}>
                  <image href={flagUrl(id)} x={ZONES[id].cx - 7 / Math.sqrt(zoom)} y={ZONES[id].cy - 18 / Math.sqrt(zoom)} width={14 / Math.sqrt(zoom)} height={10 / Math.sqrt(zoom)} />
                  <text x={ZONES[id].cx} y={ZONES[id].cy + 3} className="gp-label" style={{ fontSize: 9.5 / Math.sqrt(zoom) }}>
                    {L.format(v)}
                  </text>
                </g>
              );
            })}
          </g>
        ) : null}
      </svg>

      {hover ? (
        <div className="gp-tip pointer-events-none absolute z-20 whitespace-nowrap" style={{ left: hover.x, top: hover.y }}>
          <Flag id={hover.id} /> <b>{zoneName(hover.id)}</b> · {hoverValue == null ? "no data" : `${L.format(hoverValue)}${p.layer === "renewables" || p.layer === "anomaly" ? "" : ` ${L.unit}`}`}
        </div>
      ) : null}
      {hoveredFlow && flowHover ? (
        <div role="tooltip" className="gp-tip gp-flow-tip pointer-events-none absolute z-20" style={{ left: Math.max(130, Math.min(p.width - 130, flowHover.x)), top: Math.max(100, Math.min(p.height - 8, flowHover.y)) }}>
          <b><Flag id={hoveredFlow.from} /> {zoneName(hoveredFlow.from)} → <Flag id={hoveredFlow.to} /> {zoneName(hoveredFlow.to)}</b>
          <div>{Math.round(hoveredFlow.mw).toLocaleString("en-GB")} MW exported</div>
          <div className="text-[10px] text-muted">{p.formatTime(p.frame.t)}{p.frame.kind === "past" ? " · replay" : ""}</div>
        </div>
      ) : null}

      <div className="gp-legend gp-glass absolute bottom-2.5 left-2.5 z-10 px-2.5 py-2 text-[11px] text-muted">
        <div className="text-fg">{p.layer === "renewables" && p.frame.kind === "forecast" ? "Wind + solar share of demand (forecast)" : L.title}</div>
        <div className="gp-average mt-1 text-fg" title="Unweighted mean of reporting bidding zones">
          Europe avg: <b>{average == null ? "no data" : L.format(average)}</b>{average != null && p.layer !== "renewables" && p.layer !== "anomaly" ? ` ${L.unit}` : ""}
        </div>
        <div className="my-1 h-2 w-44 rounded" style={{ background: gradientCss(p.layer) }} />
        <div className="flex justify-between">
          {L.ticks.map((t) => (
            <span key={t}>{p.layer === "renewables" ? `${t * 100}%` : p.layer === "anomaly" ? `${t > 0 ? "+" : ""}${t}σ` : t}</span>
          ))}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <svg width="16" height="9" aria-hidden="true">
            <rect width="16" height="9" rx="2" fill="url(#gp-hatch)" />
          </svg>
          no data — never guessed
        </div>
      </div>
      {p.frame.kind === "forecast" && p.layer === "co2" ? (
        <div className="gp-banner absolute top-2.5 left-1/2 z-10 max-w-[88%] -translate-x-1/2 px-3 py-1.5 text-center text-xs">
          No honest CO₂ forecast exists, so future hours show "no data" instead of a guess. Price and wind + solar go to tomorrow.
        </div>
      ) : null}
    </div>
  );
}

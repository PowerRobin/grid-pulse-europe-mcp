import { useState } from "react";
import { motion } from "motion/react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Button, Checkbox, Tab, TabList } from "@fluentui/react-components";
import { BarChart3, Check, ExternalLink, History, MessageSquare, Sparkles, X } from "lucide-react";
import { FUELS, ZONE_IDS, fuelLabel, zoneName, type GridFrame, type ZoneDetail, type ZoneId } from "@common/energy";
import { cn } from "@shared/ui";
import type { ViewFrame } from "./scales";
import { Flag } from "./Flag";

const fmt = (v: number | null | undefined, digits = 0) =>
  v == null ? "–" : v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });

interface PriceSample {
  time: number;
  value: number | null;
  europe: number | null;
  kind: GridFrame["kind"];
}

function PriceHistory({ samples, time, timeZone, error, replayHours, onReplayHour }: {
  samples: PriceSample[];
  time: number;
  timeZone?: string;
  error: string | null;
  replayHours: number;
  onReplayHour(index: number): void;
}) {
  const [compareEurope, setCompareEurope] = useState(false);
  const shortTime = (v: number) => new Date(v).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  const fullTime = (v: number) => new Date(v).toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone, timeZoneName: "short",
  });
  if (!samples.length) return <div className="py-4 text-center text-xs text-muted">{error ? `History unavailable: ${error}` : "Loading the last 24 hours…"}</div>;
  const values = samples.flatMap((s) => s.value == null ? [] : [s.value]);
  // Only rank completed replay hours, not the live snapshot (which can fall between hours).
  const observed = samples.flatMap((s, index) => s.kind === "past" && s.value != null ? [{ index, time: s.time, price: s.value }] : []);
  const low = observed.reduce<(typeof observed)[number] | undefined>((best, s) => !best || s.price < best.price ? s : best, undefined);
  const ticks = [samples[0].time, samples[Math.floor((samples.length - 1) / 2)].time, samples[samples.length - 1].time];
  return (
    <div className="gp-history" aria-label="Day-ahead price history">
      {low && <div className="energy-insight my-2" aria-label="Cheapest reported hour">
        <div className="text-xs font-semibold">Cheapest reported hour</div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
          <strong className="text-xl tabular-nums">{fmt(low.price, 1)}</strong><span className="text-xs">€/MWh</span>
        </div>
        <div className="mb-1.5 text-xs">{fullTime(low.time)} · {observed.length} of {replayHours} hours reported</div>
        <Button size="small" icon={<History size={14} />} onClick={() => onReplayHour(low.index)}>View this hour on the map</Button>
      </div>}
      {!low && <div className="my-2 text-xs text-muted">No completed hourly prices reported.</div>}
      <Checkbox label="Compare Europe average" checked={compareEurope} onChange={(_, data) => setCompareEurope(data.checked === true)} />
      {compareEurope && <div className="mb-1 text-[11px] text-muted">Dashed line: mean of reporting zones at each time</div>}
      <div className="flex justify-between text-[10px] text-muted">
        <span>€/MWh</span>
        <span className="text-right">{fullTime(samples[0].time)} → {fullTime(samples.at(-1)!.time)}</span>
      </div>
      <ResponsiveContainer width="100%" height={132}>
        <LineChart data={samples} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--app-line)" />
          <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} ticks={[...new Set(ticks)]} tickFormatter={shortTime} tick={{ fontSize: 10, fill: "var(--app-muted)" }} tickLine={false} />
          <YAxis width={42} tick={{ fontSize: 10, fill: "var(--app-muted)" }} tickLine={false} domain={["auto", "auto"]} />
          <Tooltip
            filterNull={false}
            labelFormatter={(v) => fullTime(Number(v))}
            formatter={(v, name) => [v == null ? "No data" : `${fmt(Number(v), 1)} €/MWh`, name]}
            contentStyle={{ background: "var(--app-surface)", border: "1px solid var(--app-line)", borderRadius: 8, fontSize: 11 }}
            cursor={{ stroke: "var(--app-fg)", strokeDasharray: "3 3" }}
          />
          {time >= samples[0].time && time <= samples.at(-1)!.time ? <ReferenceLine x={time} stroke="var(--app-muted)" strokeDasharray="2 3" /> : null}
          {compareEurope && <Line dataKey="europe" name="Europe avg" stroke="var(--app-muted)" strokeDasharray="4 3" dot={false} connectNulls={false} isAnimationActive={false} />}
          <Line dataKey="value" name="Zone price" stroke="var(--app-accent)" strokeWidth={2} dot={values.length === 1} activeDot={{ r: 4, stroke: "var(--app-surface)", strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
          {low && <ReferenceDot x={low.time} y={low.price} r={3.5} fill="var(--app-surface)" stroke="var(--app-accent)" strokeWidth={2} />}
        </LineChart>
      </ResponsiveContainer>
      {!values.length ? <div className="text-center text-xs text-muted">No history reported</div> : null}
    </div>
  );
}

/** idle: this card has not shared anything yet, because the user has not interacted with it */
export type ContextStatus = "idle" | "pending" | "shared" | "failed";

export interface ZonePanelProps {
  id: ZoneId;
  frame: ViewFrame;
  spark: PriceSample[];
  replayHours: number;
  onReplayHour(index: number): void;
  time: number;
  timeZone?: string;
  historyError: string | null;
  detail: ZoneDetail | undefined;
  detailError?: string;
  compact: boolean;
  contextStatus: ContextStatus;
  whenLabel: string;
  compareWith: ZoneId;
  onClose(): void;
  onAsk(): void;
  onCompare(): void;
  onShare(): void;
  onOpenLink(url: string): void;
}

export function ZonePanel(p: ZonePanelProps) {
  const [activeFuel, setActiveFuel] = useState<string | null>(null);
  const [tab, setTab] = useState<"pricing" | "generation" | "flows">("pricing");
  const i = ZONE_IDS.indexOf(p.id);
  const isFc = p.frame.kind === "forecast";
  const c = p.frame.c[i];
  const price = p.frame.p[i];
  const ren = isFc ? p.frame.w[i] : p.frame.r[i];
  const mix = Object.entries(p.detail?.mix ?? {})
    .filter(([, v]) => v > 0.004)
    .sort((a, b) => b[1] - a[1]);
  const fresh = p.detail?.freshness;
  const flows = Object.entries(p.frame.f).flatMap(([key, mw]) => {
    const [a, b] = key.split("|");
    if (a !== p.id && b !== p.id) return [];
    const other = a === p.id ? b : a;
    const exported = a === p.id ? mw : -mw;
    return [{ other, exported }];
  }).sort((a, b) => Math.abs(b.exported) - Math.abs(a.exported));
  const imports = flows.reduce((sum, f) => sum + Math.max(0, -f.exported), 0);
  const exports = flows.reduce((sum, f) => sum + Math.max(0, f.exported), 0);

  return (
    <motion.aside
      initial={p.compact ? { y: 40, opacity: 0 } : { x: 40, opacity: 0 }}
      animate={{ x: 0, y: 0, opacity: 1 }}
      exit={p.compact ? { y: 40, opacity: 0 } : { x: 40, opacity: 0 }}
      transition={{ type: "spring", stiffness: 320, damping: 32 }}
      className={cn(
        "gp-panel absolute z-20 overflow-y-auto p-3.5",
        p.compact ? "inset-x-2 bottom-2 max-h-[52%] rounded-2xl" : "top-2 right-2 bottom-2 w-[280px] rounded-2xl",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 truncate text-base font-semibold text-fg"><Flag id={p.id} /> {zoneName(p.id)}</h4>
          <div className="text-[11px] text-muted">
            {p.id} ·{" "}
            {fresh ? <Badge appearance="tint" size="small" color={fresh === "fresh" ? "success" : fresh === "delayed" ? "warning" : "subtle"}>{fresh}</Badge> : "…"}
            {p.detail?.observedAt ? ` · observed ${p.detail.observedAt.slice(11, 16)} UTC` : ""}
          </div>
        </div>
        <Button onClick={p.onClose} title="Close" aria-label="Close" appearance="subtle" size="small" icon={<X size={15} />} />
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        {[
          ["CO₂", c == null ? "n/a" : fmt(c), c == null ? "" : "g/kWh"],
          ["Price", fmt(price), "€/MWh"],
          [isFc ? "Wind+solar" : "Renewables", ren == null ? "–" : fmt(ren * 100), "%"],
        ].map(([l, v, u]) => (
          <div key={l} className="min-w-0 rounded-xl border border-line bg-surface px-2 py-1.5">
            <div className="truncate text-[10.5px] text-muted">{l}</div>
            <div className="text-[17px] font-semibold tabular-nums text-fg">
              {v}
              <span className="ml-0.5 text-[10px] font-normal text-muted">{u}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-1 text-[10px] text-muted">{p.whenLabel}</div>
      <TabList aria-label="Country details" className="mt-2" size="small" selectedValue={tab} onTabSelect={(_, { value }) => {
        if (value === "pricing" || value === "generation" || value === "flows") setTab(value);
      }}>
        {([["pricing", "Pricing"], ["generation", "Generation mix"], ["flows", "Flows"]] as const).map(([id, label]) => (
          <Tab key={id} value={id} id={`gp-tab-${id}`} aria-controls={tab === id ? `gp-tabpanel-${id}` : undefined}>{label}</Tab>
        ))}
      </TabList>

      {tab === "pricing" ? <div role="tabpanel" id="gp-tabpanel-pricing" aria-labelledby="gp-tab-pricing">
      <div className="mt-2.5 text-[11.5px] text-muted">Last 24 h · day-ahead price (hourly)</div>
      <PriceHistory samples={p.spark} time={p.time} timeZone={p.timeZone} error={p.historyError} replayHours={p.replayHours} onReplayHour={p.onReplayHour} />
      <button onClick={() => p.onOpenLink(`https://gridomics.com/stats/${p.id}`)} className="mt-2 inline-flex items-center gap-1 text-[11px] text-accent underline"><ExternalLink size={11} /> Review {zoneName(p.id)} prices online</button>
      </div> : null}

      {tab === "generation" ? <div role="tabpanel" id="gp-tabpanel-generation" aria-labelledby="gp-tab-generation">
      <div className="mt-2 text-[11.5px] text-muted">Generation mix now</div>
      {p.frame.kind !== "now" ? <div className="text-[10px] text-muted">Latest reported mix, not the {isFc ? "forecast" : "replay"} hour</div> : null}
      {mix.length ? (
        <>
          <div className="gp-mix my-2 flex h-3 rounded-md" onMouseLeave={() => setActiveFuel(null)}>
            {mix.map(([code, v]) => (
              <button
                key={code}
                aria-label={`${fuelLabel(code)} ${(v * 100).toFixed(1)}% of current generation`}
                className={cn("gp-mix-segment", activeFuel === code && "active")}
                onMouseEnter={() => setActiveFuel(code)}
                onFocus={() => setActiveFuel(code)}
                onBlur={() => setActiveFuel(null)}
                style={{ flex: v, background: FUELS[code]?.color ?? "#888", opacity: activeFuel && activeFuel !== code ? 0.35 : 1 }}
              />
            ))}
          </div>
          <div className="gp-mix-info min-h-5 text-[11px] text-fg" role="status">
            {activeFuel ? `${fuelLabel(activeFuel)} · ${((p.detail?.mix[activeFuel] ?? 0) * 100).toFixed(1)}% of current generation` : "Hover or focus a fuel for its share"}
          </div>
          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
            {mix.map(([code, v]) => (
              <button key={code} className={cn("inline-flex items-center gap-1", activeFuel === code && "font-semibold text-fg")} onMouseEnter={() => setActiveFuel(code)} onMouseLeave={() => setActiveFuel(null)} onFocus={() => setActiveFuel(code)} onBlur={() => setActiveFuel(null)}>
                <span className="size-2 rounded-sm" style={{ background: FUELS[code]?.color }} />
                {fuelLabel(code)} {Math.round(v * 100)}%
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="py-2 text-xs text-muted">{p.detailError ? `Generation mix unavailable: ${p.detailError}` : p.detail ? "No mix reported" : "Loading…"}</div>
      )}
      <button onClick={() => p.onOpenLink(`https://gridomics.com/?zone=${p.id}`)} className="mt-2 inline-flex items-center gap-1 text-[11px] text-accent underline"><ExternalLink size={11} /> Review generation online</button>
      </div> : null}

      {tab === "flows" ? <div role="tabpanel" id="gp-tabpanel-flows" aria-labelledby="gp-tab-flows" className="mt-2">
        {!isFc && flows.length > 0 && <div className="energy-insight mb-2">
          <div className="text-xs">Reported cross-border balance</div>
          <strong className="text-base tabular-nums">{imports === exports ? "Balanced" : `${fmt(Math.abs(exports - imports))} MW net ${exports > imports ? "export" : "import"}`}</strong>
          {imports + exports > 0 && <div className="my-1.5 flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
            <span style={{ flex: imports, background: "var(--colorBrandBackground)" }} />
            <span style={{ flex: exports, background: "var(--colorPaletteGoldBackground3)" }} />
          </div>}
          <div className="text-[11px]">In: {fmt(imports)} MW · Out: {fmt(exports)} MW</div>
        </div>}
        <div className="text-[11px] text-muted">All reported connections · {p.whenLabel}</div>
        {flows.length ? <ul className="mt-1 divide-y divide-line">
          {flows.map(({ other, exported }) => <li key={other} className="flex items-center justify-between gap-2 py-2 text-[11px] text-fg">
            <span>{zoneName(other)}</span>
            <span className="shrink-0 text-right tabular-nums"><b>{fmt(Math.abs(exported))} MW</b><br /><span className="text-muted">{exported > 0 ? "Export →" : exported < 0 ? "← Import" : "No net flow"}</span></span>
          </li>)}
        </ul> : <div className="py-3 text-xs text-muted">{isFc ? "No flow forecast is available" : "No flows reported for this zone at this time"}</div>}
        <button onClick={() => p.onOpenLink(`https://gridomics.com/?zone=${p.id}`)} className="mt-2 inline-flex items-center gap-1 text-[11px] text-accent underline"><ExternalLink size={11} /> Review cross-border flows online</button>
      </div> : null}

      <div className="mt-3 grid gap-1.5">
        <Button size="small" appearance="primary" icon={<Sparkles size={14} />} onClick={p.onAsk}>Ask Copilot why {zoneName(p.id).split(" · ")[0]} looks like this</Button>
        <Button size="small" icon={<BarChart3 size={14} />} onClick={p.onCompare}>Compare with {zoneName(p.compareWith)} · last 6 months</Button>
        <Button size="small" appearance="subtle" icon={<MessageSquare size={14} />} onClick={p.onShare}>Share selection in chat</Button>
      </div>
      <div role="status" className={cn("mt-2 flex items-center gap-1 text-[11px]", p.contextStatus === "shared" ? "text-emerald-600 dark:text-emerald-400" : "text-muted")}>
        {p.contextStatus === "shared" ? <><Check size={12} /> Selection context accepted by host</> : p.contextStatus === "pending" ? "Sharing selection with Copilot…" : p.contextStatus === "idle" ? "Zones you select here are shared with Copilot" : "Context sharing unavailable — use Share selection in chat"}
      </div>
      <div className="mt-1 text-[10px] text-muted">If Copilot misses your selection, share it explicitly using the button above.</div>
      {p.detail?.provenance?.length ? (
        <div className="mt-2 border-t border-dashed border-line pt-1.5 text-[10.5px] leading-snug text-muted">
          Provenance: {p.detail.provenance[0]}
          {p.detail.coverage != null ? ` · factor coverage ${(p.detail.coverage * 100).toFixed(1)} %` : ""}
        </div>
      ) : null}
      <button onClick={() => p.onOpenLink("https://gridomics.com/provenance")} className="mt-2 inline-flex items-center gap-1 text-[10.5px] text-accent underline"><ExternalLink size={11} /> Data sources and methodology</button>
    </motion.aside>
  );
}

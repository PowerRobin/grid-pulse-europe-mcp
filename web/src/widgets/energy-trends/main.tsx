import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Map as MapIcon } from "lucide-react";
import { Badge, Button, Tab, TabList } from "@fluentui/react-components";
import "@shared/styles.css";
import { useMcpHost, type McpHost } from "@shared/useMcpHost";
import { WidgetGate, cn } from "@shared/ui";
import { EnergyFullscreenButton, EnergyTheme } from "@shared/energyFluent";
import { FUEL_GROUPS, countryName, type FuelGroup, type TrendsMeta } from "@common/energy";

const COLORS = ["#f0b429", "#5b8cff", "#2fbf71", "#ef5b5b"];
const month = (d: string) => new Date(d + "T00:00:00Z").toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
const dayLabel = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const mean = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => n != null);
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
};

const tooltipStyle = {
  contentStyle: { background: "var(--app-surface)", border: "1px solid var(--app-line)", borderRadius: 10, fontSize: 12 },
  labelStyle: { color: "var(--app-fg)", fontWeight: 600 },
  itemStyle: { padding: 0 },
  cursor: { stroke: "var(--app-muted)", strokeDasharray: "3 3" },
};
const activeDot = { r: 4, stroke: "var(--app-surface)", strokeWidth: 2 };
const axis = { tick: { fontSize: 10, fill: "var(--app-muted)" }, tickLine: false, axisLine: false } as const;

function Panel({
  title,
  children,
  className,
  legend,
  actions,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  legend?: { name: string; color: string; dashed?: boolean; onEnter?(): void; onLeave?(): void; active?: boolean }[];
  actions?: React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0 bg-surface px-3 pt-2 pb-1", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h5 className="text-xs font-medium text-muted">{title}</h5>
          {actions}
        </div>
        {legend ? (
          <div className="flex flex-wrap gap-x-2.5 text-[11px] text-muted">
            {legend.map((l) => (
              <span key={l.name} tabIndex={l.onEnter ? 0 : undefined} onMouseEnter={l.onEnter} onMouseLeave={l.onLeave} onFocus={l.onEnter} onBlur={l.onLeave} className={cn("inline-flex items-center gap-1", l.active && "font-semibold text-fg")}>
                <span className="inline-block h-0.5 w-3" style={{ background: l.color, opacity: l.dashed ? 0.7 : 1 }} />
                {l.name}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function Trends({ host, meta }: { host: McpHost; meta: TrendsMeta }) {
  const zones = meta.zones.filter((z) => z.days.length);
  const [mixZone, setMixZone] = useState(0);
  const [mixFuel, setMixFuel] = useState<FuelGroup | null>(null);
  const inline = !host.isFullscreen;
  const height = host.isFullscreen ? window.innerHeight : undefined;

  const rows = useMemo(() => {
    const days = [...new Set(zones.flatMap((z) => z.days))].sort();
    const idx = zones.map((z) => new Map(z.days.map((d, i) => [d, i])));
    const eu = new Map((meta.europe?.days ?? []).map((d, i) => [d, i]));
    return days.map((day) => {
      const row: Record<string, unknown> = { day };
      zones.forEach((z, n) => {
        const i = idx[n].get(day);
        if (i == null) return;
        row[`c${n}`] = z.intensity[i];
        row[`p${n}`] = z.price[i];
        row[`r${n}`] = z.renewableShare[i] == null ? null : Math.round(z.renewableShare[i]! * 1000) / 10;
        if (n === 0 && z.minIntensity[i] != null && z.maxIntensity[i] != null) row.band = [z.minIntensity[i], z.maxIntensity[i]];
      });
      const e = eu.get(day);
      if (e != null) row.eu = meta.europe!.avgIntensity[e];
      return row;
    });
  }, [zones, meta.europe]);

  const ticks = useMemo(() => {
    const months = rows.filter((r) => (r.day as string).endsWith("-01")).map((r) => r.day as string);
    return months.length ? months : [...new Set([rows[0]?.day, rows[Math.floor(rows.length / 2)]?.day, rows.at(-1)?.day].filter((d): d is string => typeof d === "string"))];
  }, [rows]);
  const mz = zones[Math.min(mixZone, zones.length - 1)];
  const mixRows = (mz?.monthlyMix ?? []).map((m) => ({
    month: m.month,
    partial: m.days < 20,
    ...Object.fromEntries(FUEL_GROUPS.map(({ group }) => [group, Math.round(m.mw[group] / 100) / 10])),
  }));
  const stats = zones.map((z) => ({ z, c: mean(z.intensity), p: mean(z.price), r: mean(z.renewableShare) }));
  const ranked = stats.filter((s) => s.c != null).sort((a, b) => a.c! - b.c!);
  const title = zones.length ? zones.map((z) => countryName(z.zoneId)).join(" vs ") : "Energy trends";
  const lineLegend = zones.map((z, i) => ({ name: z.name, color: COLORS[i] }));

  if (!zones.length) {
    return <div className="m-2 rounded-xl border border-line bg-surface p-4 text-sm text-muted">No archived days for these zones in {meta.from} → {meta.to}.</div>;
  }

  return (
    <div className="flex w-full flex-col overflow-auto border border-line bg-surface" style={{ borderRadius: host.isFullscreen ? 0 : 16, height }}>
      <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 text-white">
          <BarChart3 size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-fg">{title} · daily</div>
          <div className="truncate text-[11.5px] text-muted">
            {dayLabel(rows[0].day as string)} → {dayLabel(rows[rows.length - 1].day as string)} · {rows.length} days · permanent daily archive
          </div>
        </div>
        <Badge color="brand" appearance="tint">Archive</Badge>
        <EnergyFullscreenButton host={host} />
      </div>

      <div
        className="grid gap-px border-b border-line bg-line"
        style={{ gridTemplateColumns: `repeat(${Math.min(5, stats.length + (ranked.length > 1 ? 1 : 0))}, minmax(0, 1fr))` }}
      >
        {stats.map((s, i) => (
          <div key={s.z.zoneId} className="min-w-0 bg-surface px-3 py-1.5">
            <div className="flex items-center gap-1.5 truncate text-[11px] text-muted">
              <span className="size-2 rounded-full" style={{ background: COLORS[i] }} /> {s.z.name}
            </div>
            <div className="text-[18px] font-semibold tabular-nums text-fg">
              {s.c == null ? "–" : Math.round(s.c)}
              <small className="ml-1 text-[11px] font-normal text-muted">g/kWh</small>
            </div>
            <div className="truncate text-[11px] text-muted">
              €{s.p == null ? "–" : Math.round(s.p)}/MWh · {s.r == null ? "–" : Math.round(s.r * 100)}% RE
            </div>
          </div>
        ))}
        {ranked.length > 1 ? (
          <div className="min-w-0 bg-surface px-3 py-1.5">
            <div className="truncate text-[11px] text-muted">Cleaner by</div>
            <div className="text-[18px] font-semibold tabular-nums text-fg">
              {(ranked[ranked.length - 1].c! / ranked[0].c!).toFixed(1)}
              <small className="ml-1 text-[11px] font-normal text-muted">×</small>
            </div>
            <div className="truncate text-[11px] text-muted">
              {countryName(ranked[0].z.zoneId)} vs {countryName(ranked[ranked.length - 1].z.zoneId)}
            </div>
          </div>
        ) : null}
      </div>

      <div className="border-b border-line px-3 py-1.5 text-xs text-muted">Hover a day to compare its price, carbon intensity and renewable share across all three charts.</div>
      <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2">
        <Panel
          title={`CO₂ intensity (g/kWh)${zones.length ? ` — ${countryName(zones[0].zoneId)}'s daily min–max shaded` : ""}`}
          legend={[...lineLegend, ...(meta.europe ? [{ name: "Europe avg", color: "var(--app-muted)", dashed: true }] : [])]}
          className="sm:col-span-2"
        >
          <ResponsiveContainer width="100%" height={inline ? 140 : 200}>
            <ComposedChart data={rows} syncId="energy-archive-day" margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--app-line)" />
              <XAxis dataKey="day" ticks={ticks} tickFormatter={month} {...axis} />
              <YAxis {...axis} width={44} />
              <Tooltip {...tooltipStyle} labelFormatter={(d) => dayLabel(String(d))} formatter={(v, name) => (Array.isArray(v) ? [`${v[0]}–${v[1]}`, "range"] : [v, name])} />
              <Area dataKey="band" stroke="none" fill={COLORS[0]} fillOpacity={0.14} name="min–max" isAnimationActive animationDuration={1200} />
              {meta.europe ? <Line dataKey="eu" name="Europe avg" stroke="var(--app-muted)" strokeDasharray="4 3" dot={false} activeDot={activeDot} strokeWidth={1.2} /> : null}
              {zones.map((z, i) => (
                <Line key={z.zoneId} dataKey={`c${i}`} name={z.name} stroke={COLORS[i]} dot={false} activeDot={activeDot} unit=" g/kWh" strokeWidth={1.8} animationDuration={1400} />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Renewable share of generation (%)">
          <ResponsiveContainer width="100%" height={inline ? 108 : 170}>
            <LineChart syncId="energy-archive-day" data={rows} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--app-line)" />
              <XAxis dataKey="day" ticks={ticks} tickFormatter={month} {...axis} />
              <YAxis domain={[0, 100]} {...axis} width={44} />
              <Tooltip {...tooltipStyle} labelFormatter={(d) => dayLabel(String(d))} formatter={(v, n) => [`${v} %`, n]} />
              {zones.map((z, i) => (
                <Line key={z.zoneId} dataKey={`r${i}`} name={z.name} stroke={COLORS[i]} dot={false} activeDot={activeDot} strokeWidth={1.6} animationDuration={1400} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Day-ahead price (€/MWh, daily mean)">
          <ResponsiveContainer width="100%" height={inline ? 108 : 170}>
            <LineChart syncId="energy-archive-day" data={rows} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--app-line)" />
              <XAxis dataKey="day" ticks={ticks} tickFormatter={month} {...axis} />
              <YAxis {...axis} width={44} label={{ value: "€/MWh", position: "insideTopLeft", angle: -90, offset: 18, fill: "var(--app-muted)", fontSize: 9 }} />
              <Tooltip {...tooltipStyle} labelFormatter={(d) => dayLabel(String(d))} formatter={(v, n) => [`${v} €/MWh`, n]} />
              {zones.map((z, i) => (
                <Line key={z.zoneId} dataKey={`p${i}`} name={z.name} stroke={COLORS[i]} dot={false} activeDot={activeDot} strokeWidth={1.6} animationDuration={1400} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </Panel>
        <Panel
          title={`${mz ? countryName(mz.zoneId) : ""}'s generation by month (avg GW)`}
          className="sm:col-span-2"
          legend={FUEL_GROUPS.map((g) => ({ name: g.group, color: g.color, active: mixFuel === g.group, onEnter: () => setMixFuel(g.group), onLeave: () => setMixFuel(null) }))}
          actions={
            zones.length > 1 ? (
              <TabList aria-label="Generation mix zone" className="flex-wrap" size="small" selectedValue={mz ? zones.indexOf(mz) : undefined} onTabSelect={(_, { value }) => {
                if (typeof value === "number") setMixZone(value);
              }}>
                {zones.map((z, i) => (
                  <Tab key={z.zoneId} value={i}>{z.name}</Tab>
                ))}
              </TabList>
            ) : null
          }
        >
          <ResponsiveContainer width="100%" height={inline ? 118 : 200}>
            <BarChart data={mixRows} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--app-line)" />
              <XAxis dataKey="month" tickFormatter={(m) => month(`${m}-01`) + (mixRows.find((r) => r.month === m)?.partial ? "*" : "")} {...axis} />
              <YAxis {...axis} width={44} />
              <Tooltip {...tooltipStyle} labelFormatter={(m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) + (mixRows.find((r) => r.month === m)?.partial ? " · partial month" : "")} formatter={(v, n) => [`${v} GW`, n]} cursor={{ fill: "var(--app-surface-2)" }} />
              {FUEL_GROUPS.map((g, i) => (
                <Bar key={g.group} dataKey={g.group} stackId="mix" fill={g.color} fillOpacity={mixFuel && mixFuel !== g.group ? 0.3 : 1} onMouseEnter={() => setMixFuel(g.group)} onMouseLeave={() => setMixFuel(null)} activeBar={{ stroke: "var(--app-fg)", strokeWidth: 1.5 }} radius={i === FUEL_GROUPS.length - 1 ? [3, 3, 0, 0] : 0} animationDuration={900} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3.5 py-1.5 text-[10.5px] text-muted">
        <span>Data via Gridomics daily archive · * partial month</span>
        <Button size="small" icon={<MapIcon size={14} />}
          onClick={() => host.sendMessage(`Show ${zones.map((z) => z.name).join(" and ")} on the live grid map.`)}
        >
          Show on the live map
        </Button>
      </div>
    </div>
  );
}

function TrendsApp() {
  const host = useMcpHost("Grid Pulse Trends");
  const meta = host.toolResult?._meta?.trends as TrendsMeta | undefined;
  if (host.toolResult?.isError) {
    return (
      <div className="m-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
        {host.toolResult.content?.map((c) => c.text).join(" ")}
      </div>
    );
  }
  return (
    <EnergyTheme theme={host.theme}><WidgetGate host={host} ready={!!meta} loadingLabel="Loading the daily archive…">
      {meta ? <Trends host={host} meta={meta} /> : null}
    </WidgetGate></EnergyTheme>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TrendsApp />
  </StrictMode>,
);

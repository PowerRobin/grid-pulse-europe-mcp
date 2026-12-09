import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, Pause, Play, RotateCcw, Tags, Zap } from "lucide-react";
import { Badge, Button, ProgressBar, Tab, TabList, ToggleButton } from "@fluentui/react-components";
import "@shared/styles.css";
import "./grid-map.css";
import { readWidgetState, useMcpHost, type McpHost } from "@shared/useMcpHost";
import { WidgetGate, cn } from "@shared/ui";
import { EnergyFullscreenButton, EnergyTheme } from "@shared/energyFluent";
import {
  MAP_LAYERS,
  ZONE_IDS,
  zoneName,
  type GridFrame,
  type GridMapMeta,
  type MapLayer,
  type ZoneDetail,
  type ZoneId,
} from "@common/energy";
import { MapView } from "./MapView";
import { ZonePanel, type ContextStatus } from "./ZonePanel";
import { LAYERS, easeInOut, frameAt, reportingMean } from "./scales";

/** The replay is preloaded as 4 parallel 6-hour chunks of hourly snapshots (never 15-min data) */
const CHUNKS: [number, number][] = [[-24, -18], [-18, -12], [-12, -6], [-6, 0]];
const REPLAY_HOURS = 24;
const MS_PER_HOUR = 600;
const PANEL_W = 288;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const framesOf = (r: { structuredContent?: Record<string, unknown> }) => ((r.structuredContent?.frames as GridFrame[] | undefined) ?? []);
const textOf = (r: { content?: { text?: string }[] }) => r.content?.map((c) => c.text ?? "").join(" ") ?? "";

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(() => Math.min(window.innerWidth, 720));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function GridMap({ host, meta }: { host: McpHost; meta: GridMapMeta }) {
  const view = meta.view;
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useWidth(rootRef);
  const compact = width < 560;
  const naturalMapH = Math.round(Math.max(280, Math.min(420, width * 0.66)));
  const [mapH, setMapH] = useState(naturalMapH);
  const dimensions = host.hostContext?.containerDimensions;
  const heightLimit = host.isFullscreen ? window.innerHeight : dimensions && ("height" in dimensions ? dimensions.height : dimensions.maxHeight);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const chrome = [...root.children].filter((el) => !el.classList.contains("gp-map-area")).reduce((sum, el) => sum + el.getBoundingClientRect().height, 2);
      // Some hosts resize the iframe without updating displayMode or containerDimensions.
      const limit = host.isFullscreen ? window.innerHeight : heightLimit == null ? undefined : Math.max(heightLimit, window.innerHeight);
      setMapH(limit == null ? naturalMapH : Math.max(0, limit - chrome));
    };
    const observer = new ResizeObserver(measure);
    for (const el of root.children) if (!el.classList.contains("gp-map-area")) observer.observe(el);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [naturalMapH, heightLimit, host.isFullscreen]);

  // A remounted copy of this card (e.g. the host's fullscreen view) shows what the user last shared from it
  const [restored] = useState(() => {
    const state = readWidgetState<{ layer: unknown; selectedZone: { zoneId?: unknown } | null }>();
    const zone = state?.selectedZone?.zoneId;
    return {
      layer: MAP_LAYERS.find((l) => l === state?.layer),
      selected: state && "selectedZone" in state ? (ZONE_IDS.find((id) => id === zone) ?? null) : undefined,
    };
  });
  const [layer, setLayer] = useState<MapLayer>(restored.layer ?? view.layer);
  const [selected, setSelected] = useState<ZoneId | null>(restored.selected !== undefined ? restored.selected : view.focusZone);
  const [showFlows, setShowFlows] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [details, setDetails] = useState<Partial<Record<ZoneId, ZoneDetail>>>({});
  const [detailErrors, setDetailErrors] = useState<Partial<Record<ZoneId, string>>>({});
  const [contextStatus, setContextStatus] = useState<ContextStatus>("idle");
  const [interaction, setInteraction] = useState(0);
  const interact = useCallback(() => setInteraction((n) => n + 1), []);
  const contextQueue = useRef(Promise.resolve());
  const contextVersion = useRef(0);
  const sentContext = useRef<{ key: string; status: ContextStatus } | null>(null);
  const wantedContext = useRef("");
  const [toast, setToast] = useState<string | null>(null);

  // ---- timeline: past (hourly, preloaded) + live frame + day-ahead forecast ----
  const [past, setPast] = useState<GridFrame[] | null>(null);
  const [forecast, setForecast] = useState<GridFrame[]>([]);
  const [loadedHours, setLoadedHours] = useState(0);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [showPreload, setShowPreload] = useState(view.autoplay);
  const frames = useMemo(() => [...(past ?? []), meta.now, ...forecast], [past, meta.now, forecast]);
  const nowIdx = past?.length ?? 0;

  // ---- playback position (fractional frame index) ----
  const [pos, setPosState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [animating, setAnimating] = useState(false);
  const posRef = useRef(0);
  const rafRef = useRef(0);
  const playingRef = useRef(false);
  const lenRef = useRef({ past: 0, total: 1 });
  lenRef.current = { past: nowIdx, total: frames.length };
  const setPos = useCallback((v: number) => {
    posRef.current = v;
    setPosState(v);
  }, []);

  const stop = useCallback(() => {
    playingRef.current = false;
    cancelAnimationFrame(rafRef.current);
    setPlaying(false);
    setAnimating(false);
  }, []);

  const loadPromise = useRef<Promise<boolean> | null>(null);
  const loadTimeline = useCallback(() => {
    loadPromise.current ??= (async () => {
      host
        .callTool("get_grid_timeline", { forecast: true })
        .then((r) => !r.isError && setForecast(framesOf(r)))
        .catch(() => {});
      try {
        const parts = await Promise.all(
          CHUNKS.map(async ([from, to]) => {
            const r = await host.callTool("get_grid_timeline", { from, to });
            if (r.isError) throw new Error(textOf(r));
            setLoadedHours((h) => h + (to - from));
            return framesOf(r);
          }),
        );
        const flat = parts.flat();
        // Inserting the past in front shifts every index; keep the view on the same moment
        lenRef.current = { past: flat.length, total: lenRef.current.total + flat.length };
        setPos(posRef.current + flat.length);
        setPast(flat);
        return true;
      } catch (e) {
        loadPromise.current = null;
        setLoadedHours(0);
        setTimelineError((e as Error).message || "Replay unavailable");
        return false;
      }
    })();
    return loadPromise.current;
  }, [host, setPos]);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline]);

  /** Eased jump to a frame (scrub release, chat-driven time, rewind before replay) */
  const glideTo = useCallback(
    (target: number, ms = 700) =>
      new Promise<void>((resolve) => {
        cancelAnimationFrame(rafRef.current);
        playingRef.current = false;
        setPlaying(false);
        const from = posRef.current;
        if (Math.abs(target - from) < 0.01) return resolve();
        setAnimating(true);
        const t0 = performance.now();
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / ms);
          setPos(from + (target - from) * easeInOut(k));
          if (k < 1) rafRef.current = requestAnimationFrame(step);
          else {
            setAnimating(false);
            resolve();
          }
        };
        rafRef.current = requestAnimationFrame(step);
      }),
    [setPos],
  );

  /** Preload (if needed) → rewind when at the end → play hour by hour with interpolated transitions */
  const play = useCallback(async () => {
    if (playingRef.current) return;
    if (!lenRef.current.past) {
      setShowPreload(true);
      const ok = await loadTimeline();
      await sleep(250);
      setShowPreload(false);
      if (!ok) return;
      await sleep(350);
    }
    const nowI = lenRef.current.past;
    const last = lenRef.current.total - 1;
    const p0 = posRef.current;
    // In the past → play up to now. Inside the forecast → play to its end. At now / the end → rewind and replay 24 h.
    let end = p0 < nowI - 0.01 ? nowI : p0 > nowI + 0.01 && p0 < last - 0.01 ? last : -1;
    if (end < 0) {
      await glideTo(0, 900);
      end = nowI;
    }
    playingRef.current = true;
    setPlaying(true);
    setAnimating(true);
    let prev = performance.now();
    let rendered = 0;
    const tick = (t: number) => {
      if (!playingRef.current) return;
      const next = Math.min(end, posRef.current + (t - prev) / MS_PER_HOUR);
      prev = t;
      posRef.current = next;
      // ~30 fps is plenty for interpolated colours and keeps slow (software-rendered) hosts responsive
      if (t - rendered >= 32 || next >= end) {
        rendered = t;
        setPos(next);
      }
      if (next >= end) return stop();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [glideTo, loadTimeline, setPos, stop]);

  // Apply the agent's requested time / autoplay once the frames it needs are loaded
  const initApplied = useRef(false);
  useEffect(() => {
    if (initApplied.current || !past) return;
    if (view.autoplay) {
      initApplied.current = true;
      (async () => {
        setShowPreload(false);
        await sleep(350);
        play();
      })();
      return;
    }
    if (view.time === "now") {
      initApplied.current = true;
      return;
    }
    const idx = frames.findIndex((f) => f.t === view.time);
    const isFuture = Date.parse(view.time) > Date.parse(meta.now.t);
    if (idx < 0 && isFuture && !forecast.length) return; // wait for the forecast
    initApplied.current = true;
    if (idx >= 0) glideTo(idx, 1100);
  }, [past, forecast, frames, view, meta.now.t, glideTo, play]);

  const focusZone = useRef(view.focusZone);
  useEffect(() => {
    if (focusZone.current === view.focusZone) return;
    focusZone.current = view.focusZone;
    setSelected(view.focusZone);
  }, [view.focusZone]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // Lazy zone detail (mix, provenance) via the app-only tool
  useEffect(() => {
    if (!selected || details[selected] || detailErrors[selected]) return;
    let active = true;
    host
      .callTool("get_zone_detail", { zoneId: selected })
      .then((r) => {
        if (r.isError) throw new Error(textOf(r));
        if (!r.structuredContent) throw new Error("No zone detail returned");
        if (active) setDetails((d) => ({ ...d, [selected]: r.structuredContent as unknown as ZoneDetail }));
      })
      .catch((e: unknown) => {
        console.warn("[grid-map] Zone detail unavailable", e);
        if (active) setDetailErrors((d) => ({ ...d, [selected]: e instanceof Error ? e.message : String(e) }));
      });
    return () => { active = false; };
  }, [selected, details, detailErrors, host.callTool]);

  const frame = useMemo(() => frameAt(frames, Math.min(pos, frames.length - 1)), [frames, pos]);
  const frameIdx = Math.round(pos);

  const tz = host.hostContext?.timeZone;
  const fmtTime = useMemo(() => {
    const f = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz, timeZoneName: "short" });
    return (iso: string) => f.format(new Date(iso));
  }, [tz]);

  // Share what the user is looking at with the agent (silently; carried into the next turn). Hosts keep only the
  // latest update, so a card shares only after the user interacted with it: a remounted, fullscreen or older copy
  // must never replace the selection the user made in another copy with its own initial view.
  useEffect(() => {
    if (!host.connected || !interaction) return;
    const f = frames[Math.min(frameIdx, frames.length - 1)];
    const when = f.kind === "now" ? `now (${f.t})` : `${f.kind === "forecast" ? "forecast for" : "replay at"} ${f.t}`;
    const parts = [`The user is viewing the Grid Pulse map: layer ${LAYERS[layer].title}, time ${when}.`];
    let structured: Record<string, unknown> = { layer, time: f.t, frameKind: f.kind, selectedZone: null };
    if (selected) {
      const i = ZONE_IDS.indexOf(selected);
      const d = details[selected];
      const vals = {
        zoneId: selected,
        name: zoneName(selected),
        intensityGCO2PerKwh: f.c[i],
        priceEurPerMWh: f.p[i],
        renewableShare: f.kind === "forecast" ? null : f.r[i],
        forecastWindSolarShareOfDemand: f.kind === "forecast" ? (f.w?.[i] ?? null) : undefined,
        priceAnomalySigma: f.a?.[i] ?? null,
        freshness: d?.freshness,
        topFuels: d ? Object.entries(d.mix).sort((a, b) => b[1] - a[1]).slice(0, 4) : undefined,
      };
      parts.push(
        `Selected zone: ${vals.name} (${selected}): ${vals.intensityGCO2PerKwh ?? "n/a"} gCO2/kWh, ${vals.priceEurPerMWh ?? "n/a"} EUR/MWh` +
          (vals.renewableShare != null ? `, renewables ${Math.round(vals.renewableShare * 100)} %` : "") +
          `. "There", "this zone", and "the selected country" refer to ${vals.name} (${selected}), not a previous comparison.`,
      );
      structured = { ...structured, selectedZone: vals };
    } else {
      parts.push("No country or bidding zone is selected. This clears the previous map selection.");
    }
    const text = parts.join(" ");
    const key = JSON.stringify([text, structured]);
    wantedContext.current = key;
    if (sentContext.current?.key === key) {
      setContextStatus(sentContext.current.status);
      return;
    }
    const version = ++contextVersion.current;
    setContextStatus("pending");
    // Serialize updates so a slow request for a previous selection cannot overwrite the latest one.
    const t = setTimeout(() => {
      contextQueue.current = contextQueue.current.then(async () => {
        if (contextVersion.current !== version) return;
        const sent: { key: string; status: ContextStatus } = (sentContext.current = { key, status: "pending" });
        sent.status = (await host.updateContext(text, structured)) ? "shared" : "failed";
        if (wantedContext.current === key) setContextStatus(sent.status);
      });
    }, 100);
    return () => {
      clearTimeout(t);
      ++contextVersion.current;
    };
  }, [selected, layer, frameIdx, details, frames, interaction, host.connected, host.updateContext]);

  const select = (id: ZoneId | null) => {
    interact();
    setSelected(id);
  };
  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };
  const send = async (text: string) => {
    if (!(await host.sendMessage(text))) showToast("Couldn't post to the chat in this host");
  };

  const spark = useMemo(
    () => {
      if (!selected || !past) return [];
      const zone = ZONE_IDS.indexOf(selected);
      return [...past, meta.now].map((f) => ({
        time: Date.parse(f.t), value: f.p[zone], europe: reportingMean(f.p), kind: f.kind,
      }));
    },
    [selected, past, meta.now],
  );

  const badge = frame.kind === "now" ? "LIVE" : frame.kind === "past" ? "REPLAY" : "FORECAST";
  const total = frames.length - 1 || 1;
  const pastPct = (nowIdx / total) * 100;
  const panelOpen = !!selected;

  return (
    <div
      ref={rootRef}
      className={cn("gp-root flex w-full flex-col overflow-hidden border border-line bg-surface", animating && "gp-moving")}
      style={{ borderRadius: host.isFullscreen ? 0 : 16, height: host.isFullscreen ? "100vh" : undefined }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <span className="gp-logo grid size-7 shrink-0 place-items-center rounded-lg text-white">
          <Zap size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-fg">{view.title ?? "Europe's power grid"}</div>
          {!compact ? <div className="truncate text-[11.5px] text-muted">45 bidding zones · ENTSO-E via Gridomics</div> : null}
        </div>
        <Badge className="gp-badge" appearance="tint" color={badge === "LIVE" ? "success" : badge === "REPLAY" ? "brand" : "warning"}>{badge}</Badge>
        <TabList aria-label="Map layer" className={compact ? "order-last w-full" : undefined} size="small" selectedValue={layer} onTabSelect={(_, { value }) => {
          const next = MAP_LAYERS.find((l) => l === value);
          if (next) {
            interact();
            setLayer(next);
          }
        }}>
          {MAP_LAYERS.map((l) => (
            <Tab key={l} value={l} title={LAYERS[l].title} aria-label={LAYERS[l].label}>
              {LAYERS[l].label}
            </Tab>
          ))}
        </TabList>
        <EnergyFullscreenButton host={host} />
      </div>

      {/* Map */}
      <div className="gp-map-area relative">
        <MapView
          frame={frame}
          layer={layer}
          selected={selected}
          highlight={new Set(view.highlightZones)}
          showFlows={showFlows}
          showLabels={showLabels}
          animating={animating}
          width={width}
          height={mapH}
          insetRight={panelOpen && !compact ? PANEL_W : 0}
          insetBottom={panelOpen && compact ? Math.round(mapH * 0.52) : 0}
          onSelect={select}
          formatTime={fmtTime}
        />
        <div className={cn("absolute top-2.5 z-10 flex flex-col gap-1.5 transition-[right] duration-300", panelOpen && !compact ? "right-[300px]" : "right-2.5")}>
          <ToggleButton size="small" checked={showFlows} onClick={() => setShowFlows((v) => !v)} icon={<ArrowLeftRight size={14} />} title="Cross-border flows">Flows</ToggleButton>
          <ToggleButton size="small" checked={showLabels} onClick={() => setShowLabels((v) => !v)} icon={<Tags size={14} />} title="Value labels">Labels</ToggleButton>
        </div>
        <AnimatePresence>
          {selected ? (
            <ZonePanel
              key="panel"
              id={selected}
              frame={frame}
              spark={spark}
              replayHours={meta.replayHours}
              onReplayHour={(index) => { interact(); stop(); setLayer("price"); setPos(index); }}
              time={Date.parse(frame.t)}
              timeZone={tz}
              historyError={timelineError}
              detail={details[selected]}
              detailError={detailErrors[selected]}
              compact={compact}
              contextStatus={contextStatus}
              whenLabel={frame.kind === "now" ? "right now" : `at ${fmtTime(frame.t)}${frame.kind === "forecast" ? " (forecast)" : ""}`}
              compareWith={selected === "FR" ? "DE" : selected === "DE" ? "FR" : "DE"}
              onClose={() => select(null)}
              onShare={() => {
                interact();
                send(`My selected country / bidding zone is ${zoneName(selected)} (${selected}) on the Grid Pulse map, ${fmtTime(frame.t)} (${frame.kind}), viewing ${LAYERS[layer].title}. Use ${selected} for my follow-up questions about "the selected country" or "there".`);
              }}
              onOpenLink={host.openLink}
              onAsk={() => {
                const i = ZONE_IDS.indexOf(selected);
                send(`Why does ${zoneName(selected)} (${selected}) look like this at ${fmtTime(frame.t)} (${frame.kind}: ${frame.c[i] ?? "n/a"} gCO₂/kWh, ${frame.p[i] ?? "n/a"} €/MWh)?`);
              }}
              onCompare={() => {
                const other = selected === "FR" ? "DE" : selected === "DE" ? "FR" : "DE";
                send(`Compare ${zoneName(selected)} and ${zoneName(other)} over the last 6 months.`);
              }}
            />
          ) : null}
        </AnimatePresence>
        <AnimatePresence>
          {showPreload ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className="gp-preload absolute inset-0 z-30 grid place-content-center justify-items-center gap-2"
            >
              <div className="text-sm font-semibold text-fg">Preloading {REPLAY_HOURS} hourly snapshots…</div>
              <ProgressBar className="w-60" aria-label="Replay hours loaded" value={loadedHours} max={REPLAY_HOURS} />
              <div className="text-[11.5px] tabular-nums text-muted">
                {timelineError ? `Replay unavailable: ${timelineError}` : `${loadedHours} / ${REPLAY_HOURS} hours`}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <AnimatePresence>
          {toast ? (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="gp-glass absolute bottom-3 left-1/2 z-40 -translate-x-1/2 px-3 py-1.5 text-xs text-fg">
              {toast}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* Time scrubber */}
      <div className="flex items-center gap-3 border-t border-line px-3.5 py-2">
        <Button size="small" appearance="primary" shape="circular" icon={playing ? <Pause size={15} /> : <Play size={15} />}
          onClick={() => {
            interact();
            if (playing) stop();
            else play();
          }}
          disabled={!!timelineError && !past}
          title={playing ? "Pause" : "Replay the last 24 hours"}
          aria-label={playing ? "Pause" : "Replay the last 24 hours"}
        />
        <Button size="small" appearance="subtle" icon={<RotateCcw size={14} />}
          title="Reset time to now"
          aria-label="Reset time to now"
          onClick={() => { interact(); stop(); glideTo(nowIdx, 300); }}
        />
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute top-[7px] right-0 left-0 h-1 overflow-hidden rounded-full">
            {past ? (
              <>
                <div className="gp-seg-past absolute top-0 bottom-0 left-0" style={{ width: `${pastPct}%` }} />
                <div className="gp-seg-fc absolute top-0 right-0 bottom-0" style={{ left: `${pastPct}%` }} />
              </>
            ) : (
              <div className="gp-seg-loading absolute inset-0" />
            )}
          </div>
          <input
            type="range"
            aria-label="Time"
            min={0}
            max={total}
            step="any"
            value={Math.min(pos, total)}
            disabled={!past}
            onChange={(e) => {
              interact();
              if (playingRef.current) stop();
              cancelAnimationFrame(rafRef.current);
              setAnimating(true);
              setPos(Number(e.target.value));
            }}
            onPointerUp={() => glideTo(Math.round(posRef.current), 300)}
            onKeyUp={() => glideTo(Math.round(posRef.current), 200)}
            className="gp-range relative w-full"
          />
          <div className="mt-0.5 flex text-[10.5px] text-muted">
            {past ? (
              <>
                <span style={{ width: `${pastPct}%` }}>−24 h replay</span>
                <span className="flex-1 text-right">{forecast.length ? "day-ahead forecast ▸" : "now"}</span>
              </>
            ) : (
              <span>{timelineError ? "Replay unavailable" : `Preparing replay… ${loadedHours}/${REPLAY_HOURS} h`}</span>
            )}
          </div>
        </div>
        <div className="gp-clock w-[136px] shrink-0 text-right text-xs font-semibold tabular-nums text-fg">{fmtTime(frame.t)}</div>
      </div>

      <div className="gp-footer flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-3.5 py-2 text-[10.5px] text-muted">
        <span>Data via <button onClick={() => host.openLink("https://gridomics.com")} className="text-accent underline">Gridomics</button> · <button onClick={() => host.openLink("https://transparency.entsoe.eu")} className="text-accent underline">ENTSO-E Transparency Platform</button> · <button onClick={() => host.openLink("https://gridomics.com/provenance")} className="text-accent underline">IPCC AR5 emission factors</button></span>
        <span role="status">{contextStatus === "shared" && selected ? `${zoneName(selected)} context accepted by host` : contextStatus === "failed" ? "Context sharing unavailable — use Share selection in chat" : contextStatus === "pending" ? "Sharing with Copilot…" : "MCP App"}</span>
      </div>
    </div>
  );
}

function GridMapApp() {
  const host = useMcpHost("Grid Pulse Map");
  const meta = host.toolResult?._meta?.gridMap as GridMapMeta | undefined;
  if (host.toolResult?.isError) {
    return (
      <div className="m-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
        {textOf(host.toolResult)}
      </div>
    );
  }
  return (
    <EnergyTheme theme={host.theme}><WidgetGate host={host} ready={!!meta} loadingLabel="Loading live grid data…">
      {meta ? <GridMap host={host} meta={meta} /> : null}
    </WidgetGate></EnergyTheme>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GridMapApp />
  </StrictMode>,
);

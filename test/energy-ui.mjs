// Deterministic Energy widget checks against a minimal local MCP Apps host.
// Run after building the widgets: node test/energy-ui.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";

const geo = JSON.parse(await fs.readFile(new URL("../data/zones-europe.json", import.meta.url), "utf8"));
const ids = Object.keys(geo.zones);
const now = Date.parse("2026-12-08T00:45:00Z");
const hour = 3_600_000;
const snapshot = (offset, kind = "past") => ({
  t: new Date(offset === 0 ? now : Math.floor(now / hour) * hour + offset * hour).toISOString(),
  kind,
  c: ids.map(() => kind === "forecast" ? null : 200),
  p: ids.map((id, i) => {
    if (kind === "past") {
      if (id === "GB" || (id === "FR" && offset === -12)) return null;
      if (id === "FR" && [-4, -2].includes(offset)) return -200;
      if (id === "ES") return Math.abs(offset + 7);
    }
    return i * 3 + offset * 7;
  }),
  r: ids.map(() => 0.6),
  w: ids.map(() => 0.4),
  f: kind === "forecast" ? {} : { "DE|FR": -1500, "DE|PL": -80, "DE|NL": 0, "DE|UA": 20, "ES|FR": 450 },
});
const mapMeta = {
  view: { layer: "price", time: "now", focusZone: "DE", highlightZones: [], autoplay: false, title: null },
  now: snapshot(0, "now"), generatedAt: new Date(now).toISOString(), replayHours: 24,
};
const days = ["2026-11-01", "2026-11-02", "2026-12-01", "2026-12-02"];
const groups = ["Solar", "Wind", "Hydro", "Nuclear", "Bio & other RE", "Gas", "Coal & lignite", "Oil & other"];
const trendsMeta = {
  from: days[0], to: days.at(-1), europe: null,
  zones: ["DE", "FR"].map((zoneId, i) => ({
    zoneId, name: zoneId === "DE" ? "Germany" : "France", days,
    intensity: [200, 300, 250, 220].map((v) => v / (i + 1)),
    minIntensity: [100, 150, 100, 100], maxIntensity: [350, 400, 320, 330],
    price: [-15, 20, 100, 110], renewableShare: [0.2, 0.3, 0.5, 0.4],
    monthlyMix: ["2026-11", "2026-12"].map((month) => ({ month, days: month.endsWith("12") ? 2 : 30, mw: Object.fromEntries(groups.map((g) => [g, 3000])) })),
  })),
};
const browser = await chromium.launch({ channel: "msedge", headless: true });
const errors = [];

async function open(widget = "grid-map", options = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, timezoneId: "America/Los_Angeles" });
  page.on("pageerror", (e) => errors.push(e.message));
  const html = await fs.readFile(new URL(`../dist/web/${widget}.html`, import.meta.url), "utf8");
  const origin = "http://energy.test/";
  await page.route(origin, (route) => route.fulfill({ contentType: "text/html", body: '<iframe sandbox="allow-scripts allow-forms" title="Energy test" style="border:0;width:960px;height:640px"></iframe>' }));
  await page.goto(origin);
  page.on("request", (req) => { if (/^https?:/.test(req.url())) errors.push(`Unexpected network request: ${req.url()}`); });
  await page.evaluate(({ html, mapMeta, trendsMeta, options, widget, frames }) => {
    const iframe = document.querySelector("iframe");
    const state = window.energyTest = { events: [], contexts: [], messages: [], links: [], widgetStates: [] };
    const notify = (method, params) => iframe.contentWindow.postMessage({ jsonrpc: "2.0", method, params }, "*");
    // contextCaps: undefined = text + structuredContent, null = not advertised, otherwise the advertised object
    const contextCaps = options.contextCaps === undefined ? { text: {}, structuredContent: {} } : options.contextCaps;
    window.addEventListener("message", (e) => {
      if (e.source !== iframe.contentWindow) return;
      if (e.data?.energyWidgetState) state.widgetStates.push(e.data.energyWidgetState);
      if (!e.data?.method) return;
      const { id, method, params } = e.data;
      state.events.push({ method, params });
      const reply = (result) => e.source.postMessage({ jsonrpc: "2.0", id, result }, "*");
      if (method === "ui/initialize") {
        reply({
          protocolVersion: params.protocolVersion,
          hostInfo: { name: "Energy regression host", version: "1.0.0" },
          hostCapabilities: { ...(contextCaps ? { updateModelContext: contextCaps } : {}), serverTools: {}, message: { text: {} }, openLinks: {} },
          hostContext: { theme: "light", timeZone: options.timeZone ?? "Europe/Stockholm", displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"], containerDimensions: { width: 960, maxHeight: 640 } },
        });
      } else if (method === "ui/notifications/initialized") {
        notify("ui/notifications/tool-input", { arguments: {} });
        notify("ui/notifications/tool-result", { content: [], _meta: widget === "grid-map" ? { gridMap: mapMeta } : { trends: trendsMeta } });
      } else if (method === "tools/call") {
        if (params.name === "get_grid_timeline") {
          reply({ structuredContent: { frames: params.arguments.forecast ? frames.filter((f) => f.kind === "forecast") : frames.filter((f) => f.offset >= params.arguments.from && f.offset < params.arguments.to) }, content: [] });
        } else if (params.name === "get_zone_detail") {
          reply({ structuredContent: { zoneId: params.arguments.zoneId, observedAt: mapMeta.now.t, freshness: "fresh", coverage: 1, mix: { B16: 0.5, B04: 0.3, B14: 0.2 }, flows: {}, provenance: ["ENTSO-E test fixture"] }, content: [] });
        }
      } else if (method === "ui/update-model-context") {
        const accept = () => {
          state.contexts.push(params);
          if (options.rejectContext) e.source.postMessage({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }, "*");
          else reply({});
        };
        setTimeout(accept, options.delayContext ?? 0);
      } else if (method === "ui/message") {
        state.messages.push(params); reply({});
      } else if (method === "ui/open-link") {
        state.links.push(params.url); reply({});
      } else if (method === "ui/request-display-mode") {
        const mode = params.mode;
        iframe.style.height = mode === "fullscreen" ? "860px" : "640px";
        reply({ mode });
        notify("ui/notifications/host-context-changed", { displayMode: mode });
      } else if (id != null) reply({});
    });
    const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'";
    // A host with OpenAI-compatible widget state keeps the latest state per card and hands it to a remounted copy
    const widgetStateApi = (saved) => `<script>window.openai={widgetState:${JSON.stringify(saved ?? null)},setWidgetState(s){this.widgetState=s;parent.postMessage({energyWidgetState:s},"*");return Promise.resolve()}}</script>`;
    window.energyMount = ({ keepWidgetState = true } = {}) => {
      const saved = keepWidgetState ? state.widgetStates.at(-1) : null;
      iframe.srcdoc = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${csp}">${options.widgetState ? widgetStateApi(saved) : ""}`);
    };
    window.energyMount();
  }, {
    html, mapMeta: options.mapMeta ?? mapMeta, trendsMeta, options, widget,
    frames: [...Array.from({ length: 24 }, (_, i) => ({ ...snapshot(i - 24), offset: i - 24 })), snapshot(1, "forecast"), snapshot(2, "forecast")],
  });
  const frame = page.frameLocator("iframe");
  await frame.locator(widget === "grid-map" ? ".gp-root" : ".recharts-surface").first().waitFor();
  return { page, frame };
}

async function contextIs(page, zone, layer) {
  await page.waitForFunction(({ zone, layer }) => {
    const c = window.energyTest.contexts.at(-1)?.structuredContent;
    return c && c.selectedZone?.zoneId === zone && (!layer || c.layer === layer);
  }, { zone, layer });
}

async function hoverPoint(page, locator, fraction = 0.5) {
  const p = await locator.evaluate((el, fraction) => {
    const pt = el.getPointAtLength(el.getTotalLength() * fraction).matrixTransform(el.getScreenCTM());
    return { x: pt.x, y: pt.y };
  }, fraction);
  const iframe = await page.locator("iframe").boundingBox();
  await page.mouse.move(iframe.x + p.x, iframe.y + p.y);
}

async function footerVisible(frame) {
  const bounds = await frame.locator(".gp-footer").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, viewport: innerHeight, root: document.querySelector(".gp-root").getBoundingClientRect().bottom };
  });
  assert(bounds.top >= 0 && bounds.bottom <= bounds.viewport + 1 && bounds.bottom <= bounds.root + 1, JSON.stringify(bounds));
}

try {
  const { page, frame } = await open("grid-map", { delayContext: 300 });
  const panelStatus = frame.locator(".gp-panel [role=status]");
  await frame.locator(".gp-panel").getByText("Zones you select here are shared with Copilot", { exact: true }).waitFor();
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => window.energyTest.contexts.length), 0, "an untouched card must not replace the agent context");
  assert.equal(await frame.locator(".gp-kpi").count(), 0);
  assert.match(await frame.locator(".gp-average").innerText(), new RegExp(`Europe avg: ${3 * (ids.length - 1) / 2} €/MWh`));
  assert.equal(await frame.locator(".gp-pulse").count(), 0);
  await frame.getByRole("img", { name: "Germany flag", exact: true }).waitFor();
  assert(await frame.getByRole("img", { name: "Germany flag", exact: true }).evaluate((el) => el.complete && el.naturalWidth > 0));
  await frame.locator(".gp-history .recharts-xAxis-tick-labels").waitFor();
  assert.match(await frame.locator(".gp-history").innerText(), /01:45/);
  assert.match(await frame.locator(".gp-history").innerText(), /CET/);
  await frame.getByRole("tab", { name: "Pricing", exact: true }).press("ArrowRight");
  await page.keyboard.press("Enter");
  const solar = frame.getByRole("button", { name: "Solar 50.0% of current generation", exact: true });
  await solar.hover();
  assert.match(await frame.locator(".gp-mix-info").innerText(), /Solar.*50\.0%/);
  assert.equal(await frame.locator(".gp-mix-segment.active").count(), 1);
  assert.match(await solar.evaluate((el) => getComputedStyle(el).transform), /1\.7/);
  await frame.getByRole("tab", { name: "Flows", exact: true }).click();
  const flowTab = frame.getByRole("tabpanel");
  assert.match(await flowTab.innerText(), /1,560 MW net import/);
  assert.match(await flowTab.innerText(), /In: 1,580 MW · Out: 20 MW/);
  assert.match(await flowTab.innerText(), /France[\s\S]*1,500 MW[\s\S]*Import/);
  assert.match(await flowTab.innerText(), /Poland[\s\S]*80 MW[\s\S]*Import/);
  assert.match(await flowTab.innerText(), /UA[\s\S]*20 MW[\s\S]*Export/);
  assert.match(await flowTab.innerText(), /Netherlands[\s\S]*0 MW[\s\S]*No net flow/);
  await frame.getByRole("button", { name: "Review cross-border flows online" }).click();
  await page.waitForFunction(() => window.energyTest.links.length === 1);
  assert.deepEqual(await page.evaluate(() => window.energyTest.links), ["https://gridomics.com/?zone=DE"]);
  await page.waitForTimeout(800);
  await hoverPoint(page, frame.locator('[data-flow="DE|FR"]'));
  await frame.getByRole("tooltip").waitFor();
  assert.match(await frame.getByRole("tooltip").innerText(), /France.*Germany[\s\S]*1,500 MW exported/);
  assert.match(await frame.locator(".gp-flow.active").getAttribute("marker-end"), /gp-arrow-active/);
  await frame.locator('[data-flow="DE|FR"]').dispatchEvent("click");
  await page.waitForTimeout(400);
  assert.equal((await frame.locator(".gp-panel h4").textContent()).trim(), "Germany");
  await frame.getByRole("button", { name: "Flows", exact: true }).click();
  assert.equal(await frame.locator(".gp-flow-hit").count(), 0);
  assert.equal(await frame.locator(".gp-flow-tip").count(), 0);
  await frame.getByRole("button", { name: "Flows", exact: true }).click();
  assert.equal(await frame.locator(".gp-flow.active").count(), 0);
  assert.equal(await page.evaluate(() => window.energyTest.contexts.length), 0, "tabs, links, flows and data loads are not map selections");

  await frame.locator('[data-zone="FR"]').dispatchEvent("click");
  await page.waitForTimeout(150);
  await frame.locator('[data-zone="ES"]').dispatchEvent("click");
  await contextIs(page, "ES");
  await page.waitForTimeout(400);
  await contextIs(page, "ES");
  await panelStatus.getByText("Selection context accepted by host", { exact: true }).waitFor();
  await frame.getByRole("tab", { name: "CO₂", exact: true }).click();
  await contextIs(page, "ES", "co2");
  await frame.getByRole("tab", { name: "Pricing", exact: true }).click();
  assert.match(await frame.locator(".gp-history").innerText(), /€\/MWh/);
  assert.equal(await frame.locator(".energy-insight strong").textContent(), "0.0");
  await frame.getByRole("button", { name: "View this hour on the map" }).click();
  await page.waitForFunction((time) => {
    const c = window.energyTest.contexts.at(-1)?.structuredContent;
    return c?.selectedZone?.zoneId === "ES" && c.layer === "price" && c.frameKind === "past" && c.time === time && c.selectedZone.priceEurPerMWh === 0;
  }, snapshot(-7).t);
  const slider = frame.getByRole("slider", { name: "Time" });
  await slider.fill("0");
  await slider.dispatchEvent("keyup");
  await page.waitForFunction(() => window.energyTest.contexts.at(-1)?.structuredContent.frameKind === "past");
  await frame.getByRole("button", { name: "Reset time to now" }).click();
  await page.waitForFunction(() => window.energyTest.contexts.at(-1)?.structuredContent.frameKind === "now");
  await slider.fill("26");
  await slider.dispatchEvent("keyup");
  await page.waitForFunction(() => window.energyTest.contexts.at(-1)?.structuredContent.frameKind === "forecast");
  await frame.getByRole("tab", { name: "Flows", exact: true }).click();
  assert.match(await flowTab.innerText(), /No flow forecast/);
  await frame.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForFunction(() => window.energyTest.contexts.at(-1)?.structuredContent.selectedZone === null);
  assert.equal((await page.evaluate(() => window.energyTest.messages)).length, 0);
  for (const width of [380, 520, 960]) {
    await page.locator("iframe").evaluate((el, width) => { el.style.width = `${width}px`; }, width);
    await page.waitForTimeout(250);
    await footerVisible(frame);
  }
  await frame.getByRole("button", { name: "Expand" }).click();
  await page.waitForTimeout(250);
  await footerVisible(frame);
  const expanded = await frame.locator(".gp-mapbox").evaluate((el) => ({ map: el.getBoundingClientRect().height, viewport: innerHeight }));
  assert(expanded.map > expanded.viewport * 0.75, `expanded map too short: ${JSON.stringify(expanded)}`);
  await frame.getByRole("button", { name: "Exit fullscreen" }).click();
  await page.evaluate(() => {
    const iframe = document.querySelector("iframe");
    iframe.style.height = "780px";
    iframe.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { displayMode: "inline", containerDimensions: { width: 960, height: 780 } } }, "*");
  });
  await page.waitForTimeout(250);
  const expandedInline = await frame.locator(".gp-root").evaluate((el) => el.getBoundingClientRect().height);
  assert(Math.abs(expandedInline - 780) <= 1, `host-sized inline layout leaves unused space: ${expandedInline}`);
  await footerVisible(frame);
  await page.locator("iframe").evaluate((el) => { el.style.height = "850px"; });
  await page.waitForTimeout(250);
  const resizedWithoutContext = await frame.locator(".gp-root").evaluate((el) => el.getBoundingClientRect().height);
  assert(Math.abs(resizedWithoutContext - 850) <= 1, `host resize without context leaves unused space: ${resizedWithoutContext}`);
  await footerVisible(frame);
  await page.close();
  console.log("✓ selection ordering/clear, hover details, flags, tabs, links, reset and responsive attribution");

  const history = await open("grid-map", { mapMeta: { ...mapMeta,
    view: { ...mapMeta.view, focusZone: "FR" }, now: { ...mapMeta.now, p: ids.map((id, i) => id === "FR" ? -250 : mapMeta.now.p[i]) },
  } });
  const line = history.frame.locator(".gp-history .recharts-line-curve");
  await line.waitFor();
  assert.equal((await line.getAttribute("d")).split("M").length - 1, 2, "missing sample must break the line");
  const low = history.frame.locator(".energy-insight");
  assert.match(await low.innerText(), /-200\.0/);
  assert.match(await low.innerText(), /21:00 CET · 23 of 24 hours reported/);
  await low.getByRole("button").click();
  await history.page.waitForFunction((time) => {
    const c = window.energyTest.contexts.at(-1)?.structuredContent;
    return c?.time === time && c.selectedZone?.zoneId === "FR";
  }, snapshot(-4).t);
  await history.frame.getByRole("checkbox", { name: "Compare Europe average" }).check();
  await history.frame.locator(".gp-history .recharts-line-curve").nth(1).waitFor();
  await history.frame.locator(".gp-history .recharts-wrapper").scrollIntoViewIfNeeded();
  const plot = await history.frame.locator(".gp-history .recharts-wrapper").boundingBox();
  await history.page.mouse.move(plot.x + plot.width * 0.3, plot.y + 55);
  const tooltip = history.frame.locator(".gp-history .recharts-tooltip-wrapper");
  await tooltip.getByText("Zone price", { exact: true }).waitFor();
  await tooltip.getByText("Europe avg", { exact: true }).waitFor();
  const stamp = await tooltip.locator(".recharts-tooltip-label").textContent();
  const sample = Array.from({ length: 24 }, (_, i) => snapshot(i - 24)).find((s) => new Date(s.t).toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Stockholm", timeZoneName: "short",
  }) === stamp);
  assert(sample, `unknown replay timestamp ${stamp}`);
  const reported = sample.p.filter((v) => v != null);
  const avg = (reported.reduce((sum, v) => sum + v, 0) / reported.length).toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  assert.equal(await tooltip.locator(".recharts-tooltip-item").filter({ hasText: "Europe avg" }).locator(".recharts-tooltip-item-value").textContent(), `${avg} €/MWh`);
  await history.frame.locator(".gp-history .recharts-active-dot circle").first().waitFor();
  const guide = history.frame.locator(".gp-history .recharts-tooltip-cursor");
  await guide.waitFor({ state: "attached" });
  assert(await guide.evaluate((el) => el.getTotalLength() > 0 && getComputedStyle(el).stroke !== "none"));
  assert.match(await history.frame.locator(".gp-history .recharts-yAxis-tick-labels").textContent(), /-/);
  await history.frame.locator('[data-zone="GB"]').dispatchEvent("click");
  await history.frame.getByText("No completed hourly prices reported.").waitFor();
  assert.equal(await history.frame.getByRole("button", { name: "View this hour on the map" }).count(), 0);
  const themeColor = () => history.frame.locator(".energy-theme").evaluate((el) => getComputedStyle(el).backgroundColor);
  const initialColor = await themeColor();
  await history.page.evaluate(() => document.querySelector("iframe").contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { theme: "dark" } }, "*"));
  await history.frame.locator("html[data-theme=dark]").waitFor();
  const darkColor = await themeColor();
  assert.notEqual(darkColor, initialColor);
  assert.equal(await history.frame.locator(".gp-root").evaluate((el) => getComputedStyle(el).backgroundColor), darkColor);
  await history.page.close();
  console.log("✓ cheapest reported hour replay, benchmark values, price hover/gaps and host Fluent theme switching");

  const remount = await open("grid-map", { widgetState: true });
  await remount.frame.locator('[data-zone="ES"]').dispatchEvent("click");
  await contextIs(remount.page, "ES");
  await remount.page.waitForFunction(() => window.energyTest.widgetStates.at(-1)?.selectedZone?.zoneId === "ES");
  assert.match(await remount.page.evaluate(() => window.energyTest.widgetStates.at(-1).context), /Selected zone: Spain \(ES\)/);
  const shared = await remount.page.evaluate(() => window.energyTest.contexts.length);
  for (const keepWidgetState of [true, false]) {
    await remount.page.evaluate((keepWidgetState) => window.energyMount({ keepWidgetState }), keepWidgetState);
    await remount.frame.locator(".gp-panel h4").getByText(keepWidgetState ? "Spain" : "Germany", { exact: true }).waitFor();
    await remount.frame.locator(".gp-panel").getByText("Zones you select here are shared with Copilot", { exact: true }).waitFor();
    await remount.page.waitForTimeout(800);
    assert.equal(await remount.page.evaluate(() => window.energyTest.contexts.length), shared, "a remounted card must not overwrite the shared selection");
    await contextIs(remount.page, "ES");
  }
  await remount.frame.locator('[data-zone="FR"]').dispatchEvent("click");
  await contextIs(remount.page, "FR");
  await remount.page.close();
  console.log("✓ remounted/fullscreen copies keep the user's shared selection and restore it from widget state");

  const capabilityCases = [
    { name: "not advertised", contextCaps: null, text: true, structured: false },
    { name: "empty", contextCaps: {}, text: true, structured: false },
    { name: "text-only", contextCaps: { text: {} }, text: true, structured: false },
    { name: "structured-only", contextCaps: { structuredContent: {} }, text: false, structured: true },
    { name: "not implemented", contextCaps: null, rejectContext: true, text: true, structured: false },
  ];
  for (const { name, text, structured, ...option } of capabilityCases) {
    const item = await open("grid-map", option);
    await item.frame.locator('[data-zone="FR"]').dispatchEvent("click");
    await item.page.waitForFunction(() => window.energyTest.contexts.length > 0);
    const sent = await item.page.evaluate(() => window.energyTest.contexts.at(-1));
    assert.equal("content" in sent, text, `${name}: text`);
    assert.equal("structuredContent" in sent, structured, `${name}: structuredContent`);
    if (text) assert.match(sent.content[0].text, /Selected zone: France \(FR\)/, name);
    if (structured) assert.equal(sent.structuredContent.selectedZone.zoneId, "FR", name);
    const status = option.rejectContext ? "Context sharing unavailable — use Share selection in chat" : "Selection context accepted by host";
    await item.frame.locator(".gp-panel").getByText(status, { exact: true }).waitFor();
    assert.equal((await item.page.evaluate(() => window.energyTest.messages)).length, 0);
    if (option.rejectContext) {
      await item.frame.getByRole("button", { name: "Share selection in chat", exact: true }).click();
      await item.page.waitForFunction(() => window.energyTest.messages.length === 1);
      assert.match(await item.page.evaluate(() => window.energyTest.messages[0].content[0].text), /My selected country \/ bidding zone is France \(FR\)/);
    }
    await item.page.close();
  }
  console.log("✓ context formats follow advertised capabilities; unadvertised hosts get text; failures offer the chat fallback");

  const trends = await open("energy-trends");
  const price = trends.frame.locator(".recharts-wrapper").nth(2);
  await price.scrollIntoViewIfNeeded();
  const pb = await price.boundingBox();
  await trends.page.mouse.move(pb.x + pb.width * 0.5, pb.y + pb.height * 0.4);
  await price.locator(".recharts-tooltip-wrapper").getByText(/€\/MWh/).first().waitFor();
  await price.locator(".recharts-active-dot circle").first().waitFor();
  const archiveDate = await price.locator(".recharts-tooltip-label").textContent();
  for (const i of [0, 1]) {
    await trends.frame.locator(".recharts-wrapper").nth(i).getByText(archiveDate, { exact: true }).waitFor();
  }
  const mix = trends.frame.locator(".recharts-wrapper").nth(3);
  assert(!await mix.locator(".recharts-tooltip-wrapper").isVisible(), "monthly mix must not follow the daily hover");
  await trends.frame.getByRole("tab", { name: "France" }).click();
  await trends.frame.getByText("France's generation by month (avg GW)", { exact: true }).waitFor();
  await mix.scrollIntoViewIfNeeded();
  await mix.locator(".recharts-bar-rectangle path").first().hover();
  await mix.locator(".recharts-tooltip-wrapper").getByText(/2026/).first().waitFor();
  await mix.locator(".recharts-tooltip-wrapper").getByText(/GW/).first().waitFor();
  await trends.page.close();
  assert.deepEqual(errors, []);
  console.log("✓ Trends date/unit tooltips, active dots and generation hover; no browser exceptions");
} catch (error) {
  for (const page of browser.contexts().flatMap((c) => c.pages())) {
    console.error(await page.frames()[1]?.evaluate(() => ({
      history: document.querySelector(".gp-history")?.innerHTML.slice(0, 2500),
      panel: document.querySelector(".gp-panel")?.getBoundingClientRect().toJSON(),
      axes: [...document.querySelectorAll(".gp-history .recharts-cartesian-axis")].map((el) => el.outerHTML.slice(0, 1800)),
    })));
  }
  throw error;
} finally {
  await browser.close();
}

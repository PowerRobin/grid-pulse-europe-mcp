# Grid Pulse Europe MCP

An [MCP](https://modelcontextprotocol.io) server with interactive [MCP Apps](https://github.com/modelcontextprotocol/ext-apps)
widgets for **Europe's live electricity grid**: carbon intensity, day-ahead prices, renewable share, price anomalies and
cross-border flows for 45 bidding zones. It includes a 24-hour replay, a day-ahead forecast, long-term trend diagrams and
data tools such as *"when is the cheapest and greenest time to charge my EV?"*.

Data comes from the keyless [Gridomics API](https://gridomics.com/api), which is based on the ENTSO-E Transparency
Platform and IPCC AR5 emission factors (*data via Gridomics*).

| `show_grid_map` | `show_energy_trends` |
| --- | --- |
| ![Live grid map](docs/screenshots/grid-map.png) | ![Trend diagrams](docs/screenshots/energy-trends.png) |

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `show_grid_map` | UI | Map of all zones showing CO₂ intensity, day-ahead price, renewable share or price anomaly (σ vs the same hour over 7 days). It has animated cross-border flows, flags, the Europe average in the legend, and a zone panel with **Pricing**, **Generation mix** and **Flows** tabs. A **time scrubber** runs from the 24 h replay through now to the day-ahead forecast. The agent sets `layer`, `time` (`-12h`, `+6h`, ISO), `focusZone`, `highlightZones` and `autoplay`. |
| `show_energy_trends` | UI | Daily diagrams for 1–4 zones over up to 366 days: CO₂ with a min–max band and the Europe average, renewables, price, and monthly generation mix by fuel. |
| `get_grid_snapshot` · `get_zone_history` · `get_europe_stats` · `find_charging_window` | data only | Compact JSON plus text for the model: rankings, hourly and 4-hourly series, Europe-wide trends, and the cheapest, greenest and worst N-hour windows from the forecast. |
| `get_grid_timeline` · `get_zone_detail` | app only | Widget helpers hidden from the model: hourly replay frames (columnar) and zone details. |

```jsonc
// show_grid_map
{ "layer": "price", "autoplay": true, "focusZone": "Germany" }      // 24 h price replay, zoomed on Germany
{ "layer": "renewables", "time": "+8h" }                             // forecast wind + solar share of demand
// show_energy_trends
{ "zones": ["Germany", "France"], "days": 180 }
// find_charging_window
{ "zone": "Germany", "energyKWh": 60, "durationHours": 4 }
```

### Widget ↔ chat

- Clicking a zone, or changing the layer or time, silently updates the model context via `ui/update-model-context`.
  That way *"why is it so expensive **there**?"* refers to the selected zone. The widget sends only the context formats
  the host advertises. If the host doesn't pick up the selection, **Share selection in chat** posts it explicitly.
- The panel buttons *Ask Copilot why…* and *Compare with … · last 6 months* send a `ui/message`, and the agent continues,
  for example with `show_energy_trends`. *Show on the live map* in the trends widget does the reverse.
- Both widgets bundle Fluent UI React v9 and the flag icons, need no CDN, and follow the host's light or dark theme.

### Honesty and rate limits

- Zones without trustworthy data are hatched as *no data*. There is no CO₂ or flow forecast, so future hours say so
  instead of guessing. Days on which the source reported one constant value all day (feed outage) become gaps.
- The anonymous Gridomics budget is 60 requests/min, 1,000/h and 10,000/day per outbound IP. The server keeps a
  process-wide TTL cache with request coalescing, a token bucket, a concurrency cap and `Retry-After` handling, and it
  serves the last good value when throttled. Set `GRIDOMICS_API_KEY` for higher limits.

## Run locally

Requires Node.js 22 or later.

```powershell
npm install
npm run build        # widgets (dist/web/*.html) + bundled server (dist/server.mjs)
npm start            # http://localhost:3001/energy/mcp  ·  preview host: http://localhost:3001/preview
npm test             # unit tests (offline)
```

`npm run dev` runs the server from source and restarts it on changes (run `npm run build:web` once first for the
widgets). Set `PORT` to change the port.

**Preview host:** `/preview` is a local MCP Apps host emulator. It calls tools, reads the `ui://` resources and renders
them in a sandboxed iframe with the spec's default restrictive CSP. It also emulates light/dark theme, widths and
fullscreen, and logs every `ui/message`, `ui/update-model-context` and widget tool call. Unless `NODE_ENV=production`,
rebuilt widget HTML is picked up without restarting the server.

**Browser tests** (they use the installed Microsoft Edge through `playwright-core`):

```powershell
npm run test:ui                                     # deterministic widget checks, no network (build first)
npm start  # in a second terminal, then:
npm run smoke                                       # end-to-end via /preview, hits the live Gridomics API
node test/shot.mjs show_grid_map --dark --width=520 # screenshots
```

`BASE_URL` points `smoke` and `shot` at another server.

## Connect it

The MCP endpoint is **`https://<your-host>/energy/mcp`** (Streamable HTTP, stateless, no authentication). Any MCP
client can call the tools. The widgets render in hosts that support MCP Apps, for example Copilot Studio test chat,
Microsoft 365 Copilot and Copilot Cowork. Hosts without MCP Apps support get a text summary from every tool.

### Copilot Studio

1. Open your agent → **Tools** → **Add a tool** → **Model Context Protocol (MCP)**.
2. **Name** `Grid Pulse Europe`, **Description** *"Live European electricity grid: interactive map with replay and
   forecast, trend diagrams and data about CO₂ intensity, prices, renewables and flows."*, **Server URL**
   `https://<your-host>/energy/mcp`, **Authentication** None → **Add** → **Save**.
3. Test in the test chat. The server sends its own `instructions` on `initialize`, so no agent instructions are needed.

### Microsoft 365 Copilot / Cowork plugin

```powershell
node scripts/build-cowork-package.mjs https://<your-host>   # writes dist/cowork-energy.zip
```

The package contains an app manifest with an anonymous `remoteMcpServer` connector, icons and a skill that tells Copilot
when to use which tool. Upload it as a plugin, or org-wide in the Microsoft 365 admin center.

## Deploy

### Azure Container Apps

```powershell
az login
./infra/deploy.ps1                       # or: npm run deploy
./infra/deploy.ps1 -ResourceGroup rg-energy -Location northeurope -AppName my-grid-pulse
```

The script is idempotent. It:

1. Builds the app and stages `dist/` with `infra/Dockerfile`.
2. Builds the image in Azure with `az acr build`, so no local Docker is needed.
3. Creates or updates a Container Apps environment (consumption, no Log Analytics) and a container app with
   0.25 vCPU / 0.5 GiB and **one always-on replica** (no cold starts).
4. Waits until `/healthz` reports the new build, then checks MCP `initialize`.
5. Builds the Cowork package for the deployed URL.

You need the Azure CLI with the `containerapp` extension. `-GridomicsApiKey` (or `GRIDOMICS_API_KEY`) stores an API key
as a Container App secret.

### Docker anywhere

```powershell
npm run build
docker build -f infra/Dockerfile -t grid-pulse-europe .
docker run -p 3001:3001 grid-pulse-europe
```

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `GRIDOMICS_API_KEY` | none | Optional Gridomics API key for higher rate limits |
| `GRIDOMICS_BASE_URL` | `https://api.gridomics.com/api/v1` | Alternative API base URL |
| `NODE_ENV` | unset | `production` caches widget HTML (the Docker image sets it); any other value re-reads it on every request |

The server also serves `/` (landing page), `/healthz` and `/preview`. Public URLs are derived from the request
(proxy headers are trusted), so no base-URL setting is needed behind a reverse proxy.

## Architecture

```
server/src/
  index.ts             Express + stateless Streamable HTTP (CORS *, gzip): /<id>/mcp per server, /healthz, /preview
  servers/registry.ts  ServerDef list → createServer(def)
  servers/energy/      gridomics.ts (cached, rate-limited API client), analysis.ts (frames, charging windows),
                       gridMap.ts / trends.ts (UI tools + app-only helpers), dataTools.ts, index.ts (ServerDef)
  lib/widget.ts        ui:// resource helper (text/html;profile=mcp-app, content-hashed URIs for cache busting)
shared/energy.ts       zones, fuels, frame and payload types shared by server and widgets (@common alias)
web/
  <widget>.html        one entry per widget → a single self-contained HTML file (vite-plugin-singlefile)
  src/shared/          useMcpHost (ext-apps useApp), host theme, Fluent UI setup, UI kit
  src/widgets/         grid-map (map, zone panel, colour scales and replay interpolation), energy-trends, preview
data/zones-europe.json bidding-zone geometry, bundled into the map widget at build time
```

Design points, driven by the MCP Apps host limits:

- **Self-contained HTML**, served as `text`. The widgets need no network access (the default CSP blocks it). Live data
  reaches them only through tool calls, never through `fetch` from the iframe.
- **Tool results stay small:** large or lazy data, such as replay frames and trend series, goes through `_meta` or
  app-only tools. The replay timeline is columnar and loaded in chunks.
- **Inline 200–720 px wide, ≤ 640 px high:** responsive layouts plus a fullscreen toggle. The map switches to a bottom
  sheet on narrow widths.
- **Smooth replay:** 24 hourly snapshots are preloaded, then a `requestAnimationFrame` loop interpolates colours,
  labels and flows between hours. Zones and the animated overlay are two stacked SVGs, so the flow animation doesn't
  re-rasterise the detailed zone outlines.

## Data and licenses

- Code: [MIT](LICENSE).
- Bidding-zone geometry: Natural Earth (public domain) and geoBoundaries (CC BY 4.0). Split-zone borders (NO, SE, IT,
  DK) follow administrative regions and are approximate. See [data/LICENSES.md](data/LICENSES.md).
- Flags: [flag-icons](https://github.com/lipis/flag-icons) (MIT).
- Live data: [Gridomics](https://gridomics.com/methodology), attribution *"data via Gridomics"* required. The widgets
  show it, and the tools include it. Check the Gridomics terms before customer-facing use.

## Security

The server is intentionally **unauthenticated**: it serves only public open data and runs no user-supplied code. Don't
add confidential data or secrets to it without adding authentication first.

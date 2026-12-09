// Builds the Microsoft 365 app package (manifest v1.28) for the Grid Pulse Europe MCP server. It adds the server as an
// anonymous connector to Copilot Cowork / Microsoft 365 Copilot, plus a skill that explains when to use which tool.
// Usage: node scripts/build-cowork-package.mjs https://<your-host>   → dist/cowork-energy.zip
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const baseUrl = (process.argv[2] ?? process.env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
if (!/^https:\/\//.test(baseUrl)) {
  console.error("Usage: node scripts/build-cowork-package.mjs https://<your-host>");
  process.exit(1);
}
const host = new URL(baseUrl).host;
const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "dist");

// The app id is derived from this seed. Keep it stable (set COWORK_APP_ID_SEED) if you move the server to another URL,
// otherwise re-uploading the package creates a second app instead of updating the existing one.
const APP_ID_SEED = process.env.COWORK_APP_ID_SEED ?? baseUrl;

/** Stable app id per seed so re-uploads update the same app */
function appId(seed) {
  const hex = crypto.createHash("sha256").update(seed).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// --- icons (drawn per pixel: (x, y, size) → RGBA) ---
function bolt(color, bg) {
  const poly = [[0.58, 0.1], [0.27, 0.56], [0.47, 0.56], [0.4, 0.9], [0.73, 0.42], [0.53, 0.42], [0.62, 0.1]];
  return (x, y, s) => {
    const px = x / s, py = y / s;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? color : bg;
  };
}

const WHITE = [255, 255, 255, 255];
const CLEAR = [0, 0, 0, 0];

const PACKAGES = [
  {
    server: "energy",
    seed: `${APP_ID_SEED}/energy`,
    name: { short: "Grid Pulse Europe", full: "Grid Pulse Europe (live European electricity grid)" },
    description: {
      short: "Live map, replay, forecast and trends of Europe's power grid: CO₂, prices, renewables, flows.",
      full:
        "Live European electricity data for 45 bidding zones (Gridomics / ENTSO-E): an interactive map with carbon " +
        "intensity, day-ahead prices, renewables, price anomalies and cross-border flows, a 24-hour replay and day-ahead " +
        "forecast, long-term comparison diagrams, and data tools such as the cheapest and greenest time to charge an EV.",
    },
    accentColor: "#6D28D9",
    icon: (c, b) => bolt(c, b),
    iconBg: [91, 33, 182, 255],
    connector: { id: "grid-pulse-europe", displayName: "Grid Pulse Europe", description: "Live European electricity grid data as maps, diagrams and data." },
    skillFolder: "grid-pulse-europe",
    skill: `---
name: grid-pulse-europe
description: Use for any question about Europe's electricity grid — how green or expensive power is right now or at a past/future hour, which countries are cleanest or cheapest, cross-border flows, how a country's grid changed over weeks or months, or when to charge an EV / run appliances. Shows a live map or diagrams, or returns data.
---

# Grid Pulse Europe

Live data for Europe's 45 electricity bidding zones (source: Gridomics, based on ENTSO-E). Credit "data via Gridomics".

| Situation | Tool |
| --- | --- |
| "Show me", "where", "right now", a past or future hour, "replay the last day" | \`show_grid_map\` (\`layer\` co2/price/renewables/anomaly, \`time\` like "-12h" or "+6h", \`focusZone\`, \`highlightZones\`, \`autoplay\`) |
| Compare zones over weeks or months | \`show_energy_trends\` (1–4 zones, up to 366 days; archive since June 2026) |
| Facts to answer in text | \`get_grid_snapshot\`, \`get_zone_history\`, \`get_europe_stats\` |
| "When should I charge / run / consume?" | \`find_charging_window\` |

## Rules

1. To change what the user sees on the map, call \`show_grid_map\` again with new arguments — e.g. \`autoplay: true\` for the animated 24-hour replay, or a \`time\` in the forecast.
2. When the user clicks a zone, its current values arrive in your context. "There", "this zone" or "this country" refer to that selection — use it without asking.
3. Buttons in the widgets can send messages on the user's behalf (e.g. "Compare Germany and France over the last 6 months"); treat them like normal user requests.
4. Never invent values. There is no CO₂ or flow forecast; zones without trustworthy data are "no data".
5. When a widget already shows the numbers, keep the text answer short and add insight instead of repeating values.
`,
  },
];

// --- minimal PNG + ZIP writers (no dependencies) ---
function png(size, draw) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = draw(x + 0.5, y + 0.5, size);
      raw.set([r, g, b, a], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cenBuf, end]);
}

fs.mkdirSync(outDir, { recursive: true });
for (const p of PACKAGES) {
  const id = appId(p.seed);
  const mcpServerUrl = `${baseUrl}/${p.server}/mcp`;
  const authorization = p.authorization ?? { type: "None" };
  const manifest = {
    $schema: "https://developer.microsoft.com/json-schemas/teams/v1.28/MicrosoftTeams.schema.json",
    manifestVersion: "1.28",
    version: "1.1.0",
    id,
    developer: { name: "Grid Pulse Europe", websiteUrl: baseUrl, privacyUrl: baseUrl, termsOfUseUrl: baseUrl },
    name: p.name,
    description: p.description,
    icons: { color: "color.png", outline: "outline.png" },
    accentColor: p.accentColor,
    validDomains: [host],
    agentSkills: [{ folder: `./skills/${p.skillFolder}` }],
    agentConnectors: [{ ...p.connector, toolSource: { remoteMcpServer: { mcpServerUrl, authorization } } }],
  };
  const files = [
    ["manifest.json", Buffer.from(JSON.stringify(manifest, null, 2))],
    ["color.png", png(192, p.icon(WHITE, p.iconBg))],
    ["outline.png", png(32, p.icon(WHITE, CLEAR))],
    [`skills/${p.skillFolder}/SKILL.md`, Buffer.from(p.skill)],
  ];
  const out = path.join(outDir, `cowork-${p.server}.zip`);
  fs.writeFileSync(out, zip(files));
  console.log(`✓ ${path.relative(root, out)}  (connector → ${mcpServerUrl}, app id ${id})`);
}

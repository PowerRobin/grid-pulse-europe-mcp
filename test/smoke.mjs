// End-to-end smoke test through the /preview host. Usage: BASE_URL=http://localhost:3001 node test/smoke.mjs
import { chromium } from "playwright-core";

const base = process.env.BASE_URL ?? "http://localhost:3001";
const browser = await chromium.launch({ channel: "msedge", headless: true });
let failed = 0;

async function run(tool, check, { server = "energy", args } = {}) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/favicon|width\(0\)/.test(m.text()) && errors.push(m.text()));
  const t0 = Date.now();
  try {
    await page.goto(`${base}/preview?server=${server}`);
    await page.click(`button:has-text("${tool}")`, { timeout: 20000 });
    if (args) await page.fill("textarea", JSON.stringify(args));
    await page.click('button:has-text("Run tool")');
    const frame = page.frameLocator("iframe").first();
    await check(page, frame);
    if (errors.length) throw new Error(`console errors: ${errors.join(" | ")}`);
    console.log(`✓ ${server}/${tool} (${Date.now() - t0} ms)`);
  } catch (e) {
    failed++;
    console.log(`✗ ${server}/${tool}: ${e.message.split("\n")[0]}`);
  } finally {
    await page.close();
  }
}

const hostEvent = (page, type) => page.locator("aside").first().getByText(type, { exact: true }).first().waitFor({ timeout: 20000 });
const widgetReady = (page) => page.waitForSelector("text=ui/initialized", { timeout: 20000 });

// Grid Pulse Europe (live Gridomics data)
await run(
  "show_grid_map",
  async (page, frame) => {
    await widgetReady(page);
    await frame.locator(".gp-zone").nth(44).waitFor({ timeout: 20000 });
    // replay: hourly frames are preloaded, then playback interpolates from −24 h towards now
    await frame.getByText("−24 h replay").waitFor({ timeout: 30000 });
    await frame.locator('button[title="Replay the last 24 hours"]').click();
    await frame.locator(".gp-badge", { hasText: "REPLAY" }).waitFor({ timeout: 10000 });
    const t1 = await frame.locator(".gp-clock").innerText();
    await page.waitForTimeout(1500);
    const t2 = await frame.locator(".gp-clock").innerText();
    if (t1 === t2) throw new Error(`replay clock did not advance (${t1})`);
    await frame.locator('button[title="Pause"]').click();
    // selecting a zone shares it with the model; the panel button posts a chat message
    // dispatch instead of a pointer click: with the map zoomed to Germany, France's centre is under the legend/panel
    await frame.locator('.gp-zone[data-zone="FR"]').dispatchEvent("click");
    await frame.getByRole("heading", { name: "France" }).waitFor({ timeout: 10000 });
    await hostEvent(page, "ui/update-model-context");
    await frame.getByRole("button", { name: /Compare with Germany/ }).click();
    await hostEvent(page, "ui/message");
  },
  { args: { layer: "price", focusZone: "Germany" } },
);

await run(
  "show_energy_trends",
  async (page, frame) => {
    await widgetReady(page);
    await frame.getByText("Cleaner by").waitFor({ timeout: 20000 });
    await frame.locator(".recharts-surface").nth(3).waitFor({ timeout: 15000 });
  },
);

await run(
  "find_charging_window",
  async (page) => {
    await page.getByText(/Cheapest: .*wholesale/).waitFor({ timeout: 20000 });
  },
);

await browser.close();
console.log(failed ? `${failed} smoke test(s) failed` : "all smoke tests passed");
process.exit(failed ? 1 : 0);

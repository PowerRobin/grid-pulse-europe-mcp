// Visual smoke-test driver: node test/shot.mjs <tool> [--dark] [--width=720] [--steps=click:<sel>,text:<txt>,mouse:XxY,wait:ms,shot]
import { chromium } from "playwright-core";
import fs from "node:fs";

const args = process.argv.slice(2);
const tool = args.find((a) => !a.startsWith("--")) ?? "show_grid_map";
const dark = args.includes("--dark");
const width = Number(args.find((a) => a.startsWith("--width="))?.split("=")[1] ?? 720);
const out = process.env.SHOT_DIR ?? ".";
const base = process.env.BASE_URL ?? "http://localhost:3001";
const steps = (args.find((a) => a.startsWith("--steps="))?.slice(8) ?? "").split(",").filter(Boolean);

const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, colorScheme: dark ? "dark" : "light" });
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") errors.push(`[${m.type()}] ${m.text()}`);
});
page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(`${base}/preview${process.env.SERVER ? `?server=${process.env.SERVER}` : ""}`);
await page.waitForSelector(`button:has-text("${tool}")`, { timeout: 15000 });
await page.click(`button:has-text("${tool}")`);
await page.locator(`select:has(option[value="${width}"])`).selectOption(String(width));
await page.click('button:has-text("Run tool")');
await page.waitForSelector("iframe", { timeout: 15000 });
const frame = page.frameLocator("iframe").first();
await page.waitForTimeout(Number(process.env.WAIT ?? 4500));
const shot = async (name) => {
  const p = `${out}/${tool}-${dark ? "dark" : "light"}-${name}.png`;
  if (process.env.CROP) await page.locator("iframe").first().screenshot({ path: p });
  else await page.screenshot({ path: p });
  console.log("screenshot", p);
};
await shot("0");
let i = 1;
for (const s of steps) {
  const [kind, ...rest] = s.split(":");
  const arg = rest.join(":");
  if (kind === "dump") {
    const info = await page.frames()[1].evaluate((sel) =>
      [...document.querySelectorAll(sel)].map((e) => {
        const cs = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return `${e.textContent?.slice(0, 30)} | side=${e.dataset.side} op=${cs.opacity} vis=${cs.visibility} style.op=${e.style.opacity} rect=${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      }), arg);
    console.log(info.join("\n"));
  }
  if (kind === "btn") await frame.getByRole("button", { name: arg }).first().dispatchEvent("click", undefined, { timeout: 8000 });
  if (kind === "click") await frame.locator(arg).first().dispatchEvent("click", undefined, { timeout: 8000 });
  if (kind === "type") {
    const idx = arg.lastIndexOf("=>");
    await frame.locator(arg.slice(0, idx)).first().fill(arg.slice(idx + 2), { timeout: 8000 });
  }
  if (kind === "text") await frame.getByText(arg, { exact: false }).first().click({ timeout: 8000 });
  if (kind === "mouse") {
    const [x, y] = arg.split("x").map(Number);
    const box = await page.locator("iframe").first().boundingBox();
    await page.mouse.click(box.x + x, box.y + y);
  }
  if (kind === "wait") await page.waitForTimeout(Number(arg));
  if (kind === "shot") await shot(String(i++));
}
const log = await page.locator("aside").first().innerText().catch(() => "");
fs.writeFileSync(`${out}/${tool}-${dark ? "dark" : "light"}-log.txt`, `${errors.join("\n")}\n---- host log ----\n${log}`);
console.log(`errors: ${errors.length}`);
for (const e of errors.slice(0, 15)) console.log(e.slice(0, 300));
await browser.close();

// Builds every web/*.html entry into a self-contained dist/web/<name>.html
import { build } from "vite";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const only = process.argv.slice(2);
const entries = (await fs.readdir(path.join(root, "web")))
  .filter((f) => f.endsWith(".html"))
  .map((f) => f.replace(/\.html$/, ""))
  .filter((n) => only.length === 0 || only.includes(n));

await fs.mkdir(path.join(root, "dist/web"), { recursive: true });
for (const name of entries) {
  process.env.WIDGET = name;
  console.log(`\n▶ building widget: ${name}`);
  await build({ configFile: path.join(root, "vite.config.ts"), logLevel: "warn" });
  const { size } = await fs.stat(path.join(root, "dist/web", `${name}.html`));
  console.log(`  ✓ dist/web/${name}.html  ${(size / 1024).toFixed(0)} KB`);
}

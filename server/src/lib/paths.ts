import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repo/deployment root: the nearest ancestor folder that contains package.json. */
function findRoot(): string {
  if (process.env.APP_ROOT) return process.env.APP_ROOT;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  return process.cwd();
}

export const ROOT = findRoot();
export const DATA_DIR = path.join(ROOT, "data");
export const WEB_DIST_DIR = path.join(ROOT, "dist", "web");
export const IS_DEV = process.env.NODE_ENV !== "production";

/** Public base URL of this server (Azure App Service sets WEBSITE_HOSTNAME, Container Apps the app name + DNS suffix). */
export function publicBaseUrl(): string | undefined {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  if (process.env.WEBSITE_HOSTNAME) return `https://${process.env.WEBSITE_HOSTNAME}`;
  if (process.env.CONTAINER_APP_NAME && process.env.CONTAINER_APP_ENV_DNS_SUFFIX) {
    return `https://${process.env.CONTAINER_APP_NAME}.${process.env.CONTAINER_APP_ENV_DNS_SUFFIX}`;
  }
  return undefined;
}

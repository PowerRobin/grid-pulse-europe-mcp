import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { IS_DEV, WEB_DIST_DIR } from "./paths.js";

const htmlCache = new Map<string, string>();

/** Reads the single-file widget bundle built by `npm run build:web`. */
export function widgetHtml(name: string): string {
  if (!IS_DEV && htmlCache.has(name)) return htmlCache.get(name)!;
  const file = path.join(WEB_DIST_DIR, `${name}.html`);
  if (!fs.existsSync(file)) {
    throw new Error(`Widget bundle not found: ${file}. Run "npm run build:web" first.`);
  }
  const html = fs.readFileSync(file, "utf8");
  htmlCache.set(name, html);
  return html;
}

export interface UiCsp {
  connectDomains?: string[];
  resourceDomains?: string[];
}

export interface WidgetResourceOptions {
  /** Owning server id (ServerDef.id); becomes the ui:// authority so each server has its own namespace */
  ns: string;
  /** Widget bundle name (web/<name>.html) */
  name: string;
  title: string;
  description: string;
  csp?: UiCsp;
  prefersBorder?: boolean;
}

const uriCache = new Map<string, string>();
/** ui:// URI for a widget. Includes a content hash so hosts that cache UI resources pick up redeploys. */
export function widgetUri(ns: string, name: string): string {
  const key = `${ns}/${name}`;
  if (!IS_DEV && uriCache.has(key)) return uriCache.get(key)!;
  const hash = crypto.createHash("sha256").update(widgetHtml(name)).digest("hex").slice(0, 10);
  const uri = `ui://${ns}/${name}.${hash}.html`;
  uriCache.set(key, uri);
  return uri;
}

/** Registers the HTML resource for a widget (served as text with the MCP Apps mime type). */
export function registerWidgetResource(server: McpServer, opts: WidgetResourceOptions): string {
  const uri = widgetUri(opts.ns, opts.name);
  const uiMeta = {
    prefersBorder: opts.prefersBorder ?? false,
    ...(opts.csp ? { csp: opts.csp } : {}),
  };
  registerAppResource(
    server,
    opts.title,
    uri,
    { mimeType: RESOURCE_MIME_TYPE, description: opts.description, _meta: { ui: uiMeta } },
    async () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: widgetHtml(opts.name), _meta: { ui: uiMeta } }],
    }),
  );
  return uri;
}

export function textResult(text: string, structuredContent?: Record<string, unknown>, meta?: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text }],
    ...(structuredContent ? { structuredContent } : {}),
    ...(meta ? { _meta: meta } : {}),
  };
}

export function errorResult(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true };
}

import fs from "node:fs";
import path from "node:path";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import compression from "compression";
import onHeaders from "on-headers";
import cors from "cors";
import type { Request, Response } from "express";
import { WEB_DIST_DIR } from "./lib/paths.js";
import { createServer, findServer, SERVERS, type ServerDef } from "./servers/registry.js";
import { landingPage } from "./landing.js";

const port = parseInt(process.env.PORT ?? "3001", 10);
const app = createMcpExpressApp({ host: "0.0.0.0" });
app.set("trust proxy", true);

/** Every hosted server answers on /<id>/mcp */
const MCP_PATH = /^\/[a-z0-9-]+\/mcp$/;

app.use(cors({ origin: "*", exposedHeaders: ["Mcp-Session-Id", "Mcp-Protocol-Version", "WWW-Authenticate"] }));
// Widget HTML resources are ~1-3 MB; gzip makes resources/read several times faster for hosts.
// POST replies are short-lived SSE streams (one message, then end) so they are safe to compress;
// GET would be a long-lived stream and is left uncompressed.
app.use(
  compression({
    filter: (req, res) => {
      if (MCP_PATH.test(req.path)) return req.method === "POST";
      return compression.filter(req, res);
    },
  }),
);
// The SDK marks its SSE replies "no-transform", which disables gzip. In stateless mode each POST reply is a
// single message followed by end-of-stream, so allowing compression is safe. Registered after compression()
// so this header hook runs first.
app.use((req, res, next) => {
  if (req.method === "POST" && MCP_PATH.test(req.path)) {
    onHeaders(res, function () {
      const cc = this.getHeader("cache-control");
      if (cc) this.setHeader("cache-control", String(cc).replace(/,?\s*no-transform/i, ""));
    });
  }
  next();
});

const baseUrl = (req: Request) => `${req.protocol}://${req.get("host")}`;

// Stateless Streamable HTTP: a fresh server + transport per request. Auth (if any) runs before this as def.auth.
function mcpHandler(def: ServerDef) {
  return async (req: Request, res: Response) => {
    const server = createServer(def);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error(`MCP error (${def.id}):`, error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  };
}

for (const def of SERVERS) {
  def.mount?.(app);
  app.all(`/${def.id}/mcp`, ...(def.auth ? [def.auth] : []), mcpHandler(def));
  app.get(`/${def.id}`, (_req, res) => res.redirect(302, `/preview?server=${def.id}`));
  app.get(`/${def.id}/preview`, (_req, res) => res.redirect(302, `/preview?server=${def.id}`));
}

// Servers live at /<id>/mcp; tell clients that try the bare /mcp where to go instead of a bare 404.
app.all("/mcp", (req, res) => {
  const endpoints = SERVERS.map((s) => `${baseUrl(req)}/${s.id}/mcp`);
  res.status(404).json({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32601, message: `No MCP server at /mcp. Use: ${endpoints.join(", ")}`, data: { endpoints } },
  });
});

const buildFile = path.join(WEB_DIST_DIR, "..", "build.json");
/** Build id written by infra/deploy.ps1 (lets the deploy script wait for the new instance) */
const BUILD_ID: string | undefined = fs.existsSync(buildFile) ? JSON.parse(fs.readFileSync(buildFile, "utf8")).buildId : undefined;

app.get("/healthz", (_req, res) => {
  res.json({ status: "ok", build: BUILD_ID, servers: SERVERS.map((s) => ({ id: s.id, path: `/${s.id}/mcp`, auth: s.auth ? "oauth" : "none", ...s.info })) });
});

app.get("/favicon.ico", (_req, res) => {
  res.status(204).end();
});

// Local preview harness that hosts widgets like Copilot does (see web/preview.html). ?server=<id> picks the server.
app.get("/preview", (req, res) => {
  const requested = typeof req.query.server === "string" ? req.query.server : undefined;
  if (requested && !findServer(requested)) {
    res.status(404).type("text/plain").send(`Unknown server "${requested}". Available: ${SERVERS.map((s) => s.id).join(", ")}`);
    return;
  }
  const file = path.join(WEB_DIST_DIR, "preview.html");
  if (!fs.existsSync(file)) {
    res.status(404).send("Preview not built. Run npm run build:web.");
    return;
  }
  res.type("html").send(fs.readFileSync(file, "utf8"));
});

app.get("/", (req, res) => {
  res.type("html").send(landingPage(baseUrl(req)));
});

const httpServer = app.listen(port, (err?: Error) => {
  if (err) {
    console.error("Failed to start server:", err);
    process.exit(1);
  }
  for (const s of SERVERS) console.log(`MCP server "${s.id}" listening on http://localhost:${port}/${s.id}/mcp`);
  console.log(`Preview: http://localhost:${port}/preview`);
});

const shutdown = () => httpServer.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

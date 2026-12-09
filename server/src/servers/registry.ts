import { McpServer } from "@modelcontextprotocol/server";
import type { Express, RequestHandler } from "express";
import { energyServer } from "./energy/index.js";

export interface ServerDef {
  /** URL segment: the server is mounted at /<id>/mcp and its widgets use ui://<id>/… */
  id: string;
  info: { name: string; title: string; version: string };
  /** One-liner for the landing page */
  description: string;
  instructions: string;
  /** Model-visible tools for the landing page: [name, description] */
  tools: [string, string][];
  register(server: McpServer): void;
  /** Optional extra HTTP routes, e.g. an OAuth authorization server for this MCP server */
  mount?(app: Express): void;
  /** Optional gate in front of /<id>/mcp (e.g. bearer auth). Servers without it are anonymous. */
  auth?: RequestHandler;
}

/**
 * All MCP servers hosted by this process. To add one: create server/src/servers/<id>.ts exporting a ServerDef
 * and list it here; it becomes available at /<id>/mcp and in the preview harness (/preview?server=<id>).
 */
export const SERVERS: ServerDef[] = [energyServer];

export function findServer(id: string): ServerDef | undefined {
  return SERVERS.find((s) => s.id === id);
}

export function createServer(def: ServerDef): McpServer {
  const server = new McpServer(def.info, { instructions: def.instructions });
  def.register(server);
  return server;
}

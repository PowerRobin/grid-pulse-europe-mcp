import type { App, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { applyHostFonts, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { useCallback, useEffect, useMemo, useState } from "react";

export type Theme = "light" | "dark";

export interface ToolResultLike {
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpHost {
  app: App | null;
  connected: boolean;
  error: Error | null;
  toolInput: Record<string, unknown> | null;
  toolResult: ToolResultLike | null;
  hostContext: McpUiHostContext | undefined;
  theme: Theme;
  isFullscreen: boolean;
  canFullscreen: boolean;
  /** Posts a user message into the conversation (continues the chat). Returns false if unsupported/rejected. */
  sendMessage: (text: string) => Promise<boolean>;
  /** Silently updates the agent's context for the next turn (and the host's widget state, where supported). */
  updateContext: (text: string, structured?: Record<string, unknown>) => Promise<boolean>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolResultLike>;
  toggleFullscreen: () => Promise<void>;
  openLink: (url: string) => Promise<void>;
}

/** OpenAI Apps SDK compatibility surface; Microsoft 365 Copilot documents widgetState/setWidgetState as supported. */
interface WidgetStateApi {
  widgetState?: unknown;
  setWidgetState?: (state: Record<string, unknown>) => unknown;
}
const widgetStateApi = () => (globalThis as { openai?: WidgetStateApi }).openai;

/** Widget state the host kept for this card (e.g. after a remount), when the host exposes it. */
export function readWidgetState<T extends Record<string, unknown>>(): Partial<T> | null {
  try {
    const state = widgetStateApi()?.widgetState;
    return state && typeof state === "object" ? (state as Partial<T>) : null;
  } catch {
    return null;
  }
}

async function saveWidgetState(state: Record<string, unknown>) {
  const api = widgetStateApi();
  if (typeof api?.setWidgetState !== "function") return false;
  try {
    await Promise.race([
      Promise.resolve(api.setWidgetState(state)),
      new Promise((_, reject) => setTimeout(() => reject(new Error("setWidgetState timed out")), 15000)),
    ]);
    return true;
  } catch (e) {
    console.warn("[mcp-app] setWidgetState failed", e);
    return false;
  }
}

function systemTheme(): Theme {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Connects to the MCP Apps host and exposes tool data, theme and host actions. */
export function useMcpHost(name: string, opts?: { themeOverride?: Theme | "auto" }): McpHost {
  const [toolInput, setToolInput] = useState<Record<string, unknown> | null>(null);
  const [toolResult, setToolResult] = useState<ToolResultLike | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>();

  const { app, isConnected, error } = useApp({
    appInfo: { name, version: "1.0.0" },
    capabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    autoResize: true,
    onAppCreated: (a) => {
      a.ontoolinput = (p) => setToolInput((p.arguments as Record<string, unknown>) ?? {});
      a.ontoolresult = (r) => setToolResult(r as ToolResultLike);
      a.onhostcontextchanged = (ctx) => setHostContext((prev) => ({ ...prev, ...ctx }));
      a.onteardown = async () => ({});
      a.onerror = (e) => console.error("[mcp-app]", e);
    },
  });

  useEffect(() => {
    if (app && isConnected) setHostContext(app.getHostContext());
  }, [app, isConnected]);

  useEffect(() => {
    const vars = hostContext?.styles?.variables;
    if (vars) applyHostStyleVariables(vars);
    const fonts = hostContext?.styles?.css?.fonts;
    if (fonts) applyHostFonts(fonts);
  }, [hostContext?.styles]);

  const override = opts?.themeOverride;
  const theme: Theme = override && override !== "auto" ? override : (hostContext?.theme ?? systemTheme());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const isFullscreen = hostContext?.displayMode === "fullscreen";
  const canFullscreen =
    !!app && (hostContext?.availableDisplayModes ? hostContext.availableDisplayModes.includes("fullscreen") : true);

  const sendMessage = useCallback(
    async (text: string) => {
      if (!app) return false;
      try {
        const res = await app.sendMessage(
          { role: "user", content: [{ type: "text", text }] },
          { signal: AbortSignal.timeout(15000) },
        );
        return !res?.isError;
      } catch (e) {
        console.warn("[mcp-app] sendMessage failed", e);
        return false;
      }
    },
    [app],
  );

  const updateContext = useCallback(
    async (text: string, structured?: Record<string, unknown>) => {
      if (!app) return false;
      const payload = { ...structured, context: text };
      // A host that lists modalities gets only those. A host that lists none (absent or `{}`) still gets text,
      // like Microsoft's MCP Apps samples; it answers with an error if it cannot take it.
      const caps = app.getHostCapabilities()?.updateModelContext;
      const listed = !!caps && Object.keys(caps).length > 0;
      const sendText = !listed || !!caps?.text;
      const sendStructured = listed && !!caps?.structuredContent;
      const viaContext = (async () => {
        if (!sendText && !sendStructured) return false;
        try {
          const result = await app.updateModelContext({
            ...(sendText ? { content: [{ type: "text" as const, text }] } : {}),
            ...(sendStructured ? { structuredContent: payload } : {}),
          }, { signal: AbortSignal.timeout(15000) });
          if ("isError" in result && result.isError) {
            console.warn("[mcp-app] updateModelContext rejected by host", result);
            return false;
          }
          return true;
        } catch (e) {
          console.warn("[mcp-app] updateModelContext failed", e);
          return false;
        }
      })();
      const [shared, saved] = await Promise.all([viaContext, saveWidgetState(payload)]);
      return shared || saved;
    },
    [app],
  );

  const callTool = useCallback(
    async (toolName: string, args: Record<string, unknown>) => {
      if (!app) throw new Error("Not connected");
      return (await app.callServerTool({ name: toolName, arguments: args })) as ToolResultLike;
    },
    [app],
  );

  const toggleFullscreen = useCallback(async () => {
    if (!app) return;
    try {
      const res = await app.requestDisplayMode({ mode: isFullscreen ? "inline" : "fullscreen" });
      setHostContext((prev) => ({ ...prev, displayMode: res.mode }));
    } catch (e) {
      console.warn("[mcp-app] requestDisplayMode failed", e);
    }
  }, [app, isFullscreen]);

  const openLink = useCallback(
    async (url: string) => {
      if (!app) return;
      try {
        await app.openLink({ url });
      } catch {
        window.open(url, "_blank", "noopener");
      }
    },
    [app],
  );

  return useMemo(
    () => ({
      app,
      connected: isConnected,
      error,
      toolInput,
      toolResult,
      hostContext,
      theme,
      isFullscreen,
      canFullscreen,
      sendMessage,
      updateContext,
      callTool,
      toggleFullscreen,
      openLink,
    }),
    [app, isConnected, error, toolInput, toolResult, hostContext, theme, isFullscreen, canFullscreen, sendMessage, updateContext, callTool, toggleFullscreen, openLink],
  );
}

/** Reads a typed payload, preferring result._meta[key], then structuredContent, then tool input. */
export function pickPayload<T>(host: McpHost, metaKey?: string): T | null {
  const r = host.toolResult;
  if (metaKey && r?._meta && r._meta[metaKey] != null) return r._meta[metaKey] as T;
  if (r?.structuredContent) return r.structuredContent as T;
  return (host.toolInput as T) ?? null;
}

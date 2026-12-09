import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppBridge, PostMessageTransport, getToolUiResourceUri, isToolVisibilityAppOnly } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client, StreamableHTTPClientTransport, type CallToolResult, type Tool } from "@modelcontextprotocol/client";
import { Bot, Moon, Play, Sun, Trash2, User } from "lucide-react";
import "@shared/styles.css";
import { Badge, Button, cn } from "@shared/ui";
import { SAMPLES } from "./samples";

type Theme = "light" | "dark";
type ChatItem =
  | { id: number; kind: "user"; text: string; fromApp?: boolean }
  | { id: number; kind: "assistant"; text: string; error?: boolean }
  | { id: number; kind: "widget"; tool: Tool; args: Record<string, unknown>; result: Promise<CallToolResult>; html: string; csp?: Csp };
interface LogItem {
  id: number;
  time: string;
  type: string;
  detail: string;
}
interface Csp {
  connectDomains?: string[];
  resourceDomains?: string[];
}

let nextId = 1;

/** The restrictive default CSP from the MCP Apps spec, widened only by the resource's declared domains. */
function buildCsp(csp?: Csp): string {
  const res = (csp?.resourceDomains ?? []).join(" ");
  const con = (csp?.connectDomains ?? []).join(" ");
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${res}`,
    `style-src 'self' 'unsafe-inline' ${res}`,
    `img-src 'self' data: ${res}`,
    `font-src 'self' data: ${res}`,
    `media-src 'self' data: ${res}`,
    `connect-src ${con || "'none'"}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
}

function injectCsp(html: string, csp?: Csp): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(csp)}">`;
  return html.replace(/<head[^>]*>/i, (m) => `${m}${meta}`);
}

function WidgetFrame({
  item,
  client,
  theme,
  width,
  log,
  onUserMessage,
  onContext,
}: {
  item: Extract<ChatItem, { kind: "widget" }>;
  client: Client;
  theme: Theme;
  width: number;
  log(type: string, detail: unknown): void;
  onUserMessage(text: string): void;
  onContext(ctx: unknown): void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const [height, setHeight] = useState(160);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const iframe = iframeRef.current!;
    const caps = client.getServerCapabilities();
    const bridge = new AppBridge(
      client,
      { name: "MCP Apps Preview Host", version: "1.0.0" },
      { openLinks: {}, serverTools: caps?.tools, serverResources: caps?.resources, updateModelContext: { text: {} }, message: { text: {} } },
      {
        hostContext: {
          theme,
          platform: "web",
          locale: navigator.language,
          displayMode: "inline",
          availableDisplayModes: ["inline", "fullscreen"],
          containerDimensions: { maxHeight: 640, width },
        },
      },
    );
    bridgeRef.current = bridge;
    bridge.oninitialized = () => {
      log("ui/initialized", "");
      bridge.sendToolInput({ arguments: item.args });
      item.result.then(
        (r) => bridge.sendToolResult(r),
        (e) => bridge.sendToolCancelled({ reason: String(e) }),
      );
    };
    bridge.onmessage = async (p) => {
      const text = p.content.map((c) => ("text" in c ? c.text : `[${c.type}]`)).join("\n");
      log("ui/message", text);
      onUserMessage(text);
      return {};
    };
    bridge.onupdatemodelcontext = async (p) => {
      log("ui/update-model-context", p);
      onContext(p);
      return {};
    };
    bridge.onopenlink = async (p) => {
      log("ui/open-link", p.url);
      window.open(p.url, "_blank", "noopener");
      return {};
    };
    bridge.onsizechange = ({ height: h }) => {
      if (h) setHeight(Math.min(h, 640));
    };
    bridge.onrequestdisplaymode = async (p) => {
      log("ui/request-display-mode", p.mode);
      const mode = p.mode === "fullscreen" ? "fullscreen" : "inline";
      setFullscreen(mode === "fullscreen");
      bridge.sendHostContextChange({ displayMode: mode });
      return { mode };
    };
    bridge.onloggingmessage = (p) => log("log", p);
    bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!)).then(() => {
      iframe.srcdoc = injectCsp(item.html, item.csp);
    });
    return () => {
      bridge.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    bridgeRef.current?.sendHostContextChange({ theme });
  }, [theme]);

  return (
    <div
      className={cn(
        fullscreen ? "fixed inset-0 z-50 bg-black/40 p-4 backdrop-blur-sm" : "relative",
        "transition-all",
      )}
    >
      <iframe
        ref={iframeRef}
        title={item.tool.name}
        sandbox="allow-scripts allow-forms"
        className="block w-full rounded-2xl border border-line bg-transparent"
        style={{ height: fullscreen ? "100%" : height, maxWidth: fullscreen ? "100%" : width, colorScheme: "normal" }}
      />
    </div>
  );
}

function Preview() {
  const serverId = new URLSearchParams(location.search).get("server") ?? "energy";
  const [client, setClient] = useState<Client | null>(null);
  const [tools, setTools] = useState<Tool[]>([]);
  const [toolName, setToolName] = useState("show_grid_map");
  const [argsText, setArgsText] = useState(JSON.stringify(SAMPLES[toolName]?.args ?? {}, null, 2));
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [theme, setTheme] = useState<Theme>(() => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [width, setWidth] = useState(720);
  const [context, setContext] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverIds, setServerIds] = useState<string[]>([serverId]);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/healthz")
      .then((r) => r.json())
      .then((h: { servers?: { id: string }[] }) => h.servers && setServerIds(h.servers.map((s) => s.id)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    (async () => {
      try {
        const c = new Client({ name: "preview-host", version: "1.0.0" });
        await c.connect(new StreamableHTTPClientTransport(new URL(`/${serverId}/mcp`, location.href)));
        const list = await c.listTools();
        const visible = list.tools.filter((t) => !isToolVisibilityAppOnly(t));
        setTools(visible);
        setToolName((current) => {
          if (visible.some((t) => t.name === current) || !visible[0]) return current;
          setArgsText(JSON.stringify(SAMPLES[visible[0].name]?.args ?? {}, null, 2));
          return visible[0].name;
        });
        setClient(c);
      } catch (e) {
        setError(String(e));
      }
    })();
  }, []);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.length]);

  const log = useCallback((type: string, detail: unknown) => {
    setLogs((l) => [
      { id: nextId++, time: new Date().toLocaleTimeString(), type, detail: typeof detail === "string" ? detail : JSON.stringify(detail, null, 1) },
      ...l.slice(0, 80),
    ]);
  }, []);

  const pickTool = (name: string) => {
    setToolName(name);
    setArgsText(JSON.stringify(SAMPLES[name]?.args ?? {}, null, 2));
  };

  const run = async () => {
    if (!client) return;
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(argsText);
    } catch (e) {
      setError(`Invalid JSON: ${(e as Error).message}`);
      return;
    }
    setError(null);
    const tool = tools.find((t) => t.name === toolName)!;
    setChat((c) => [...c, { id: nextId++, kind: "user", text: SAMPLES[toolName]?.prompt ?? `Call ${toolName}` }]);
    log("tools/call", { name: toolName });
    const result = client.callTool({ name: toolName, arguments: args }) as Promise<CallToolResult>;
    const uri = getToolUiResourceUri(tool);
    try {
      const r = await result;
      const text = r.content?.map((c) => ("text" in c ? c.text : "")).join("\n") ?? "";
      if (r.isError || !uri) {
        setChat((c) => [...c, { id: nextId++, kind: "assistant", text, error: r.isError === true }]);
        return;
      }
      const res = await client.readResource({ uri });
      const content = res.contents[0] as { text?: string; _meta?: { ui?: { csp?: Csp } } };
      log("resources/read", `${uri} (${Math.round((content.text?.length ?? 0) / 1024)} KB)`);
      setChat((c) => [
        ...c,
        { id: nextId++, kind: "widget", tool, args, result, html: content.text ?? "", csp: content._meta?.ui?.csp },
        { id: nextId++, kind: "assistant", text },
      ]);
    } catch (e) {
      setChat((c) => [...c, { id: nextId++, kind: "assistant", text: String(e), error: true }]);
    }
  };

  return (
    <div className="flex h-screen bg-surface-2/60 text-fg">
      <aside className="flex w-[380px] shrink-0 flex-col gap-3 overflow-hidden border-r border-line bg-surface p-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-bold">MCP Apps Preview</h1>
            <p className="text-xs text-muted">Local host emulating Copilot (spec CSP, sandboxed iframe)</p>
            <label className="mt-1.5 flex items-center gap-2 text-xs text-muted">
              Server
              <select
                value={serverId}
                onChange={(e) => (location.search = `?server=${encodeURIComponent(e.target.value)}`)}
                className="h-7 rounded-lg border border-line bg-surface px-1.5 font-mono text-xs text-fg"
              >
                {(serverIds.includes(serverId) ? serverIds : [serverId, ...serverIds]).map((s) => (
                  <option key={s} value={s}>
                    /{s}/mcp
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            className="grid size-9 cursor-pointer place-items-center rounded-xl border border-line hover:bg-surface-2"
            title="Toggle theme"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tools.map((t) => (
            <button
              key={t.name}
              onClick={() => pickTool(t.name)}
              className={cn(
                "cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-xs",
                t.name === toolName ? "border-accent bg-accent/10 text-accent" : "border-line hover:bg-surface-2",
              )}
            >
              {t.name}
            </button>
          ))}
        </div>
        <textarea
          value={argsText}
          onChange={(e) => setArgsText(e.target.value)}
          spellCheck={false}
          className="min-h-0 flex-1 resize-none rounded-xl border border-line bg-surface-2/50 p-3 font-mono text-[11.5px] leading-relaxed outline-none focus:border-accent"
        />
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted">Width</label>
          <select
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm"
          >
            {[380, 520, 720, 960].map((w) => (
              <option key={w} value={w}>
                {w}px
              </option>
            ))}
          </select>
          <div className="flex-1" />
          <Button variant="ghost" size="md" onClick={() => setChat([])} title="Clear chat">
            <Trash2 size={15} />
          </Button>
          <Button onClick={run} disabled={!client}>
            <Play size={15} /> Run tool
          </Button>
        </div>
        {error ? <div className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-600">{error}</div> : null}
        <div className="h-[34%] shrink-0 overflow-auto rounded-xl border border-line bg-surface-2/40 p-2">
          <div className="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Host events <span>{logs.length}</span>
          </div>
          {logs.map((l) => (
            <div key={l.id} className="border-b border-line/60 px-1 py-1 font-mono text-[10.5px]">
              <span className="text-muted">{l.time}</span> <span className="font-semibold text-accent">{l.type}</span>
              <pre className="whitespace-pre-wrap break-all text-fg/80">{l.detail.slice(0, 600)}</pre>
            </div>
          ))}
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-auto px-6 py-6">
          <div className="mx-auto flex flex-col gap-4" style={{ maxWidth: Math.max(width, 520) + 60 }}>
            {chat.length === 0 ? (
              <div className="mt-24 text-center text-sm text-muted">Pick a tool and press “Run tool” to simulate an agent call.</div>
            ) : null}
            {chat.map((item) =>
              item.kind === "user" ? (
                <div key={item.id} className="flex items-start justify-end gap-2">
                  <div className="max-w-[80%] rounded-2xl rounded-tr-sm bg-accent px-4 py-2 text-sm text-accent-fg shadow-sm">
                    {item.fromApp ? <div className="mb-0.5 text-[10px] font-semibold uppercase opacity-70">sent from widget</div> : null}
                    <span className="whitespace-pre-wrap">{item.text}</span>
                  </div>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface text-muted">
                    <User size={14} />
                  </span>
                </div>
              ) : item.kind === "assistant" ? (
                <div key={item.id} className="flex items-start gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                    <Bot size={14} />
                  </span>
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl rounded-tl-sm border px-4 py-2 text-sm",
                      item.error ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-line bg-surface",
                    )}
                  >
                    <span className="whitespace-pre-wrap">{item.text}</span>
                  </div>
                </div>
              ) : (
                <div key={item.id} className="pl-9">
                  <div className="mb-1 flex items-center gap-2 text-xs text-muted">
                    <Badge tone="accent">{item.tool.name}</Badge> MCP App
                  </div>
                  {client ? (
                    <WidgetFrame
                      item={item}
                      client={client}
                      theme={theme}
                      width={width}
                      log={log}
                      onUserMessage={(text) => setChat((c) => [...c, { id: nextId++, kind: "user", text, fromApp: true }])}
                      onContext={setContext}
                    />
                  ) : null}
                </div>
              ),
            )}
            <div ref={chatEnd} />
          </div>
        </div>
        {context ? (
          <div className="border-t border-line bg-surface px-6 py-2 text-xs">
            <span className="font-semibold text-accent">Model context (from widget): </span>
            <span className="text-muted">
              {JSON.stringify((context as { content?: { text?: string }[] }).content?.[0]?.text ?? context).slice(0, 300)}
            </span>
          </div>
        ) : null}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);

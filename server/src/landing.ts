import { SERVERS } from "./servers/registry.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function landingPage(base: string): string {
  const cards = SERVERS.map(
    (s) => `<div class="card">
  <div class="head"><h2>${esc(s.info.title)}</h2><a href="/preview?server=${s.id}">Preview →</a></div>
  <p>${esc(s.description)}</p>
  <div class="lbl">MCP endpoint (Streamable HTTP)${s.auth ? ' · <span class="auth">OAuth 2.1 (Dynamic discovery / DCR)</span>' : ""}</div><code>${base}/${s.id}/mcp</code>
  <div class="lbl">Tools</div><ul>${s.tools.map(([n, d]) => `<li><b>${n}</b> — ${esc(d)}</li>`).join("")}</ul>
</div>`,
  ).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grid Pulse Europe MCP</title>
<style>
  :root{color-scheme:light dark;--bg:#f8fafc;--fg:#0f172a;--mut:#64748b;--card:#fff;--bd:#e2e8f0;--acc:#2563eb}
  @media (prefers-color-scheme:dark){:root{--bg:#0b1120;--fg:#e2e8f0;--mut:#94a3b8;--card:#111827;--bd:#1f2937;--acc:#60a5fa}}
  body{margin:0;font:15px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--fg)}
  main{max-width:800px;margin:0 auto;padding:48px 24px}
  h1{font-size:28px;margin:0 0 4px} h2{font-size:18px;margin:0} p{color:var(--mut);margin:0 0 14px}
  .card{background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:18px 20px;margin-bottom:16px}
  .head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:4px}
  .lbl{font-weight:600;font-size:13px;margin:12px 0 4px}
  code{font:13px ui-monospace,Consolas,monospace;background:rgba(127,127,127,.12);padding:3px 8px;border-radius:6px;word-break:break-all}
  ul{margin:0;padding-left:18px} li{margin:4px 0} b{font-family:ui-monospace,Consolas,monospace;font-size:13px}
  a{color:var(--acc)} .auth{color:#b45309;font-weight:600}
</style></head><body><main>
<h1>Grid Pulse Europe MCP</h1>
<p>MCP server with interactive MCP Apps widgets for Copilot Studio, Microsoft 365 Copilot and Cowork.
${SERVERS.filter((s) => s.auth).length ? `Anonymous except ${SERVERS.filter((s) => s.auth).map((s) => esc(s.info.title)).join(", ")}, which signs you in with OAuth.` : "No authentication."}</p>
${cards}
<p>Health: <a href="/healthz">/healthz</a></p>
</main></body></html>`;
}

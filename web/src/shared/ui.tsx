import { Component, useState, type ButtonHTMLAttributes, type ErrorInfo, type HTMLAttributes, type ReactNode } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import type { McpHost } from "./useMcpHost";

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.12)]",
        className,
      )}
      {...p}
    />
  );
}
export const CardHeader = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("px-5 pt-4 pb-2", className)} {...p} />
);
export const CardTitle = ({ className, ...p }: HTMLAttributes<HTMLHeadingElement>) => (
  <h3 className={cn("text-sm font-semibold tracking-tight text-fg", className)} {...p} />
);
export const CardContent = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("px-5 pb-4", className)} {...p} />
);

type ButtonVariant = "primary" | "secondary" | "ghost" | "outline";
export function Button({
  variant = "primary",
  size = "md",
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md" | "lg" }) {
  const v = {
    primary: "bg-accent text-accent-fg hover:brightness-110 shadow-sm",
    secondary: "bg-surface-2 text-fg hover:brightness-95 dark:hover:brightness-125",
    ghost: "text-fg hover:bg-surface-2",
    outline: "border border-line text-fg hover:bg-surface-2",
  }[variant];
  const s = { sm: "h-8 px-3 text-xs", md: "h-9 px-4 text-sm", lg: "h-11 px-5 text-base" }[size];
  return (
    <button
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-medium transition-all duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        v,
        s,
        className,
      )}
      {...p}
    />
  );
}

export function Badge({
  tone = "neutral",
  className,
  ...p
}: HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "accent" | "success" | "warning" | "danger" }) {
  const t = {
    neutral: "bg-surface-2 text-muted",
    accent: "bg-accent/15 text-accent",
    success: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    warning: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    danger: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  }[tone];
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", t, className)} {...p} />;
}

export function Stat({ label, value, delta, unit, caption }: { label: string; value: ReactNode; delta?: number; unit?: string; caption?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <span className="text-2xl font-semibold tabular-nums tracking-tight text-fg">
        {value}
        {unit ? <span className="ml-1 text-base font-medium text-muted">{unit}</span> : null}
      </span>
      {delta != null || caption ? (
        <span className="flex items-center gap-2 text-xs">
          {delta != null ? (
            <span className={cn("font-semibold", delta >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
              {delta >= 0 ? "▲" : "▼"} {Math.abs(delta).toLocaleString(undefined, { maximumFractionDigits: 1 })}%
            </span>
          ) : null}
          {caption ? <span className="text-muted">{caption}</span> : null}
        </span>
      ) : null}
    </div>
  );
}

export function Progress({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-surface-2", className)}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: `${v}%` }} />
    </div>
  );
}

export function Table({ columns, rows, className }: { columns: string[]; rows: ReactNode[][]; className?: string }) {
  return (
    <div className={cn("overflow-auto rounded-xl border border-line", className)}>
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-surface-2">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line transition-colors hover:bg-surface-2/60">
              {r.map((cell, j) => (
                <td key={j} className="px-3 py-2 tabular-nums text-fg">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs({ tabs, className }: { tabs: { label: string; content: ReactNode }[]; className?: string }) {
  const [active, setActive] = useState(0);
  return (
    <div className={className}>
      <div className="mb-3 inline-flex rounded-xl bg-surface-2 p-1">
        {tabs.map((t, i) => (
          <button
            key={t.label}
            onClick={() => setActive(i)}
            className={cn(
              "cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
              i === active ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div key={active} className="animate-fade-up">
        {tabs[active]?.content}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 p-8 text-sm text-muted">
      <span className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      {label}
    </div>
  );
}

export class ErrorBoundary extends Component<
  { children: ReactNode; fallback?: (error: Error, reset: () => void) => ReactNode; onError?: (e: Error) => void },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[widget]", error, info.componentStack);
    this.props.onError?.(error);
  }
  reset = () => this.setState({ error: null });
  render() {
    if (this.state.error) {
      return this.props.fallback ? (
        this.props.fallback(this.state.error, this.reset)
      ) : (
        <div className="m-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          <div className="font-semibold">Something went wrong</div>
          <pre className="mt-2 whitespace-pre-wrap font-mono text-xs">{this.state.error.message}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

export function FullscreenButton({ host, className }: { host: McpHost; className?: string }) {
  if (!host.canFullscreen) return null;
  return (
    <button
      onClick={host.toggleFullscreen}
      title={host.isFullscreen ? "Exit fullscreen" : "Expand"}
      className={cn(
        "grid size-8 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg",
        className,
      )}
    >
      {host.isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  );
}

/** Standard connect/loading/error wrapper used by every widget. */
export function WidgetGate({ host, ready, loadingLabel, children }: { host: McpHost; ready: boolean; loadingLabel?: string; children: ReactNode }) {
  if (host.error) {
    return (
      <div className="m-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Could not connect to host: {host.error.message}
      </div>
    );
  }
  if (!host.connected || !ready) return <Spinner label={loadingLabel ?? "Loading…"} />;
  return <ErrorBoundary>{children}</ErrorBoundary>;
}

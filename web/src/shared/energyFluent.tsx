import { Button, FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { Maximize2, Minimize2 } from "lucide-react";
import type { PropsWithChildren } from "react";
import type { McpHost, Theme } from "./useMcpHost";
import "./energyFluent.css";

export function EnergyTheme({ theme, children }: PropsWithChildren<{ theme: Theme }>) {
  return <FluentProvider className="energy-theme" theme={theme === "dark" ? webDarkTheme : webLightTheme}>{children}</FluentProvider>;
}

export function EnergyFullscreenButton({ host }: { host: McpHost }) {
  if (!host.canFullscreen) return null;
  const label = host.isFullscreen ? "Exit fullscreen" : "Expand";
  return <Button appearance="subtle" size="small" title={label} aria-label={label}
    icon={host.isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />} onClick={host.toggleFullscreen} />;
}

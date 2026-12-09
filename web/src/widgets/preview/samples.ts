export const SAMPLES: Record<string, { prompt: string; args: Record<string, unknown> }> = {
  show_grid_map: {
    prompt: "How green is Europe's electricity right now?",
    args: { layer: "co2" },
  },
  show_energy_trends: {
    prompt: "Compare Germany and France over the last 6 months",
    args: { zones: ["Germany", "France"], days: 180 },
  },
  get_grid_snapshot: {
    prompt: "Who has the cheapest electricity right now?",
    args: { metric: "price", limit: 5 },
  },
  get_zone_history: {
    prompt: "How did Germany's grid develop over the last 24 hours?",
    args: { zone: "Germany", window: "24h" },
  },
  get_europe_stats: {
    prompt: "How has Europe's grid trended this month?",
    args: { days: 30 },
  },
  find_charging_window: {
    prompt: "When should I charge my EV in Germany today?",
    args: { zone: "Germany", energyKWh: 60, durationHours: 4 },
  },
};

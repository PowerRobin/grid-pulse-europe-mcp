import { ZONES, countryName, type ZoneId } from "@common/energy";

const flags = import.meta.glob<string>("../../../../node_modules/flag-icons/flags/4x3/{al,at,ba,be,bg,ch,cz,de,dk,ee,es,fi,fr,gb,gr,hr,hu,ie,it,lt,lv,me,mk,nl,no,pl,pt,ro,rs,se,si,sk}.svg", {
  eager: true,
  query: "?raw",
  import: "default",
});

export function flagUrl(id: ZoneId): string {
  const svg = flags[`../../../../node_modules/flag-icons/flags/4x3/${ZONES[id].country.toLowerCase()}.svg`];
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function Flag({ id }: { id: ZoneId }) {
  return <img src={flagUrl(id)} alt={`${countryName(id)} flag`} className="inline-block h-3.5 w-5 shrink-0 rounded-sm object-cover align-middle shadow-sm" />;
}

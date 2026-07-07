import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from "react-leaflet";
import { Globe, RefreshCw } from "lucide-react";
import type { GeoResult } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { fmtNum } from "../utils/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const HEAT_STOPS = ["#1e40af", "#3b82f6", "#d97706", "#f97316", "#dc2626"];

// Graduated colour scale by request volume (low → high).
function heat(v: number, max: number): string {
  const t = max > 0 ? Math.min(1, Math.log10(v + 1) / Math.log10(max + 1)) : 0;
  return HEAT_STOPS[Math.min(HEAT_STOPS.length - 1, Math.floor(t * HEAT_STOPS.length))];
}

interface CountryCentroid {
  country: string;
  lat: number;
  lon: number;
  requests: number;
}

export function MapView() {
  const { filter, patchFilter } = useApp();
  const qc = useQueryClient();
  const [resolving, setResolving] = useState(false);
  const fk = JSON.stringify(filter);
  const { data: geo } = useQuery<GeoResult>({ queryKey: ["geo", fk], queryFn: () => api.geo(filter) });

  async function resolveNow() {
    setResolving(true);
    try {
      await api.resolveGeo();
      await qc.invalidateQueries();
    } finally {
      setResolving(false);
    }
  }

  // Derive country centroids from the city points (request-weighted average).
  const centroids = useMemo<CountryCentroid[]>(() => {
    if (!geo) return [];
    const acc = new Map<string, { lat: number; lon: number; w: number }>();
    for (const c of geo.cities) {
      const e = acc.get(c.country) ?? { lat: 0, lon: 0, w: 0 };
      e.lat += c.lat * c.requests;
      e.lon += c.lon * c.requests;
      e.w += c.requests;
      acc.set(c.country, e);
    }
    return [...acc.entries()].map(([country, e]) => ({
      country,
      lat: e.lat / e.w,
      lon: e.lon / e.w,
      requests: e.w,
    }));
  }, [geo]);

  if (geo && !geo.available) return <GeoUnavailable unresolved={geo.unresolved} />;

  const maxCountry = geo?.countries[0]?.requests ?? 1;
  const maxCity = geo?.cities[0]?.requests ?? 1;

  return (
    <div className="grid h-[calc(100vh-120px)] grid-cols-[1fr_260px] gap-4">
      <div className="overflow-hidden rounded-xl border">
        <MapContainer center={[20, 0]} zoom={2} style={{ height: "100%", width: "100%" }} worldCopyJump>
          <TileLayer
            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
            attribution="&copy; OpenStreetMap &copy; CARTO"
          />
          {geo?.cities.map((c, i) => (
            <CircleMarker
              key={`city-${i}`}
              center={[c.lat, c.lon]}
              radius={Math.max(2, Math.sqrt(c.requests) / 3)}
              pathOptions={{ color: heat(c.requests, maxCity), fillOpacity: 0.5, weight: 0.5 }}
            >
              <Tooltip>
                {c.city ?? "Unknown"}, {c.country}: {fmtNum(c.requests)} req
              </Tooltip>
            </CircleMarker>
          ))}
          {centroids.map((c) => (
            <CircleMarker
              key={`country-${c.country}`}
              center={[c.lat, c.lon]}
              radius={Math.max(6, Math.sqrt(c.requests) / 2)}
              pathOptions={{ color: heat(c.requests, maxCountry), fillOpacity: 0.25, weight: 1.5 }}
              eventHandlers={{ click: () => patchFilter({ country: c.country }) }}
            >
              <Popup>
                <b>{c.country}</b>: {fmtNum(c.requests)} requests
                <br />
                <span
                  style={{ cursor: "pointer", color: "#2f81f7" }}
                  onClick={() => patchFilter({ country: c.country })}
                >
                  Filter grid by {c.country} →
                </span>
              </Popup>
            </CircleMarker>
          ))}
        </MapContainer>
      </div>

      <div className="flex flex-col gap-3">
        <Card className="gap-3 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-sm">Top countries</CardTitle>
          </CardHeader>
          <CardContent className="px-4">
            <ul className="flex flex-col text-xs">
              {geo?.countries.slice(0, 18).map((c) => (
                <li key={c.country} className="flex items-center gap-2 border-b py-1 font-mono last:border-0">
                  <span
                    className="flex-1 cursor-pointer truncate hover:underline"
                    style={{ color: "var(--info)" }}
                    onClick={() => patchFilter({ country: c.country })}
                  >
                    {c.countryName ?? c.country}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{fmtNum(c.requests)}</span>
                </li>
              ))}
              {geo && geo.countries.length === 0 ? (
                <li className="text-muted-foreground">No resolved IPs</li>
              ) : null}
            </ul>
            {geo && geo.unresolved > 0 ? (
              <div className="mt-2">
                <div className="text-xs text-muted-foreground">
                  {fmtNum(geo.unresolved)} requests from unresolved IPs.
                </div>
                <Button variant="outline" size="sm" className="mt-1.5" disabled={resolving} onClick={resolveNow}>
                  <RefreshCw className={resolving ? "animate-spin" : ""} />
                  {resolving ? "Resolving…" : "Resolve IPs now"}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="py-3">
          <CardContent className="px-4 text-xs">
            <div className="text-muted-foreground">Request volume</div>
            <div className="my-1.5 flex gap-1">
              {HEAT_STOPS.map((c) => (
                <span key={c} className="inline-block size-3 rounded-sm" style={{ background: c }} />
              ))}
            </div>
            <div className="text-muted-foreground">low → high · click a country to filter</div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function GeoUnavailable({ unresolved }: { unresolved: number }) {
  return (
    <div className="grid h-[60vh] place-items-center text-center">
      <div className="max-w-[520px]">
        <div className="mb-1.5 flex items-center justify-center gap-2 text-base font-medium">
          <Globe className="size-5 text-primary" /> GeoIP not enabled
        </div>
        <p className="text-muted-foreground">
          {fmtNum(unresolved)} requests are ready to map, but no MaxMind database was found. Geo
          resolution runs automatically after ingestion once the database is present.
        </p>
        <p className="mt-2 text-muted-foreground">
          Download <b>GeoLite2-City.mmdb</b> (free, requires a MaxMind account) and place it at:
        </p>
        <div className="mt-1.5 font-mono">data/geoip/GeoLite2-City.mmdb</div>
        <p className="mt-2 text-muted-foreground">
          Then re-ingest a file (or restart the server) to resolve IPs.
        </p>
      </div>
    </div>
  );
}

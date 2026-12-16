import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import L from 'leaflet';
import {
  CloudRain,
  Flame,
  Globe2,
  Layers,
  Loader2,
  Navigation,
  RotateCcw,
  Route as RouteIcon,
  Search,
  Truck,
} from 'lucide-react';
import { RV_EASE } from './MotionPrimitives';
import { BENGALURU_OSM_STREETS } from '../data/bengaluruStreets';
import type {
  CityRoadConditionResult,
  DamageSeverity,
  MaintenanceTeam,
  OptimizedRouteResponse,
  RoadReport,
} from '../types/roadvision';

interface InteractiveGISMapProps {
  reports: RoadReport[];
  teams?: MaintenanceTeam[];
  optimizedRoute?: OptimizedRouteResponse | null;
  selectedReportId?: string | null;
  onSelectReport?: (report: RoadReport) => void;
  pickerMode?: boolean;
  pickedCoords?: { lat: number; lng: number } | null;
  onPickCoords?: (lat: number, lng: number) => void;
  heightClass?: string;
  showControls?: boolean;
}

const SEVERITY_COLORS: Record<DamageSeverity, string> = {
  CRITICAL: '#DC2626',
  HIGH: '#FA5D19',
  MEDIUM: '#D97706',
  LOW: '#0A844E',
};

const BENGALURU_CENTER: [number, number] = [12.952, 77.648];

const QUICK_CITIES = [
  'Bengaluru',
  'Mumbai',
  'New Delhi',
  'Chennai',
  'Hyderabad',
  'Pune',
  'Mysuru',
  'Kolkata',
];

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function approxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * 111;
  const dLon = (lon2 - lon1) * 111 * Math.cos((lat1 * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLon * dLon);
}

export function InteractiveGISMap({
  reports,
  teams = [],
  optimizedRoute = null,
  selectedReportId,
  onSelectReport,
  pickerMode = false,
  pickedCoords = null,
  onPickCoords,
  heightClass = 'h-[520px]',
  showControls = true,
}: InteractiveGISMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);

  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [showTeams, setShowTeams] = useState<boolean>(true);
  const [showStreets, setShowStreets] = useState<boolean>(!pickerMode);

  // Multi-city search state
  const [cityInput, setCityInput] = useState<string>('');
  const [citySearching, setCitySearching] = useState<boolean>(false);
  const [cityError, setCityError] = useState<string | null>(null);
  const [cityResult, setCityResult] = useState<CityRoadConditionResult | null>(null);

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (severityFilter !== 'ALL' && r.severity !== severityFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${r.complaintId} ${r.ward} ${r.address} ${r.damageType} ${r.landmark || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, severityFilter, statusFilter, searchQuery]);

  const filteredBengaluruStreets = useMemo(() => {
    if (!searchQuery.trim()) return BENGALURU_OSM_STREETS;
    const q = searchQuery.toLowerCase();
    const matched = BENGALURU_OSM_STREETS.filter(
      (s) => s.name.toLowerCase().includes(q) || s.zone.toLowerCase().includes(q),
    );
    return matched.length > 0 ? matched : BENGALURU_OSM_STREETS;
  }, [searchQuery]);

  const nearbyCityReportCount = useMemo(() => {
    if (!cityResult) return 0;
    return reports.filter((r) => approxDistanceKm(cityResult.lat, cityResult.lng, r.latitude, r.longitude) <= 35).length;
  }, [cityResult, reports]);

  const handleCitySearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? cityInput).trim();
    if (q.length < 2) return;
    setCityInput(q);
    setCitySearching(true);
    setCityError(null);
    try {
      const resp = await fetch(`/api/cities/search?q=${encodeURIComponent(q)}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not locate city road conditions.');
      }
      const res = data as CityRoadConditionResult;
      setCityResult(res);
      if (mapRef.current) {
        mapRef.current.flyTo([res.lat, res.lng], res.zoom, { duration: 1.0 });
      }
    } catch (err: unknown) {
      setCityError(err instanceof Error ? err.message : 'City lookup failed.');
    } finally {
      setCitySearching(false);
    }
  };

  const handleResetToBengaluru = () => {
    setCityResult(null);
    setCityInput('');
    setCityError(null);
    if (mapRef.current) {
      mapRef.current.flyTo(BENGALURU_CENTER, 12, { duration: 0.9 });
    }
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: pickedCoords ? [pickedCoords.lat, pickedCoords.lng] : BENGALURU_CENTER,
      zoom: pickerMode ? 14 : 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layersRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // Handle interactive coordinate picking
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pickerMode || !onPickCoords) return;

    const handler = (e: L.LeafletMouseEvent) => {
      onPickCoords(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [pickerMode, onPickCoords]);

  // Recenter when pickedCoords changes externally
  useEffect(() => {
    const map = mapRef.current;
    if (map && pickerMode && pickedCoords) {
      map.setView([pickedCoords.lat, pickedCoords.lng], Math.max(map.getZoom(), 15), { animate: true });
    }
  }, [pickerMode, pickedCoords]);

  // Render Bengaluru OSM street layer, searched-city overlays, heatmap, markers, teams & routes
  useEffect(() => {
    const group = layersRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    // 1. Real OpenStreetMap Street Road Network across Bengaluru
    if (showStreets && !pickerMode) {
      filteredBengaluruStreets.forEach((street) => {
        let nearestReport: RoadReport | null = null;
        let minDist = Infinity;
        for (const r of reports) {
          const d = approxDistanceKm(street.lat, street.lng, r.latitude, r.longitude);
          if (d < 0.65 && d < minDist) {
            minDist = d;
            nearestReport = r;
          }
        }

        const lineColor = nearestReport ? SEVERITY_COLORS[nearestReport.severity] : '#0A844E';
        const lineWeight = nearestReport
          ? nearestReport.severity === 'CRITICAL'
            ? 4
            : 3
          : street.highway === 'trunk' || street.highway === 'primary'
            ? 2.6
            : 1.8;

        const poly = L.polyline(street.coords, {
          color: lineColor,
          weight: lineWeight,
          opacity: nearestReport ? 0.85 : 0.45,
        });

        poly.bindTooltip(
          `<div style="font-size:12px;line-height:1.4;color:#030303">
            <strong>${escapeHtml(street.name)}</strong><br/>
            <span style="color:#696969">${escapeHtml(street.highway.toUpperCase())} · ${escapeHtml(street.surface)} · ${escapeHtml(street.zone.replace(/_/g, ' '))}</span><br/>
            ${
              nearestReport
                ? `<span style="color:${lineColor};font-weight:600">Nearby Issue: ${escapeHtml(nearestReport.complaintId)} (${nearestReport.severity})</span>`
                : `<span style="color:#0A844E">OSM Corridor Monitored · No active nearby hazard</span>`
            }
          </div>`,
          { sticky: true },
        );

        poly.on('click', () => {
          if (nearestReport && onSelectReport) {
            onSelectReport(nearestReport);
          }
        });

        poly.addTo(group);
      });
    }

    // 2. Searched Other-City OSM Corridors & Live Condition Pin
    if (cityResult) {
      const riskColorMap: Record<CityRoadConditionResult['waterloggingRisk'], string> = {
        CRITICAL: '#DC2626',
        HIGH: '#FA5D19',
        MODERATE: '#D97706',
        LOW: '#0A844E',
      };
      const riskColor = riskColorMap[cityResult.waterloggingRisk];

      cityResult.roadSegments.forEach((seg) => {
        L.polyline(seg.coords, {
          color: riskColor,
          weight: 3.5,
          opacity: 0.78,
        })
          .bindTooltip(
            `<div style="font-size:12px;color:#030303"><strong>${escapeHtml(seg.name)}</strong><br/>${escapeHtml(seg.highway.toUpperCase())} · ${escapeHtml(seg.surface)}<br/>Surface: ${escapeHtml(cityResult.surfaceCondition)}</div>`,
            { sticky: true },
          )
          .addTo(group);
      });

      const cityIcon = L.divIcon({
        className: 'rv-city-pin',
        html: `<div style="width:26px;height:26px;border-radius:9999px;background:#030303;border:2.5px solid #72E3AD;"></div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      L.marker([cityResult.lat, cityResult.lng], { icon: cityIcon })
        .bindTooltip(
          `<div style="font-size:12px;line-height:1.4;color:#030303">
            <strong>${escapeHtml(cityResult.cityName)}</strong><br/>
            ${escapeHtml(cityResult.surfaceCondition)}<br/>
            <span style="color:#0A844E">${cityResult.temperatureC}°C · Rain ${cityResult.precipitationMm} mm (${cityResult.precipProbability}% prob.)</span>
          </div>`,
        )
        .addTo(group);
    }

    // 3. Heatmap density circles
    if (showHeatmap) {
      filteredReports.forEach((r) => {
        const color = SEVERITY_COLORS[r.severity] || '#0A844E';
        const radius =
          r.severity === 'CRITICAL' ? 750 : r.severity === 'HIGH' ? 560 : r.severity === 'MEDIUM' ? 400 : 260;
        L.circle([r.latitude, r.longitude], {
          radius: radius + r.confirmationsCount * 20,
          color: 'transparent',
          fillColor: color,
          fillOpacity: 0.24,
          interactive: false,
        }).addTo(group);
      });
    }

    // 4. Road damage markers
    filteredReports.forEach((r) => {
      const color = SEVERITY_COLORS[r.severity] || '#0A844E';
      const isSelected = selectedReportId === r.id;

      const marker = L.circleMarker([r.latitude, r.longitude], {
        radius: isSelected ? 12 : r.severity === 'CRITICAL' ? 10 : 8,
        color: isSelected ? '#030303' : '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: 0.92,
      });

      marker.bindTooltip(
        `<div style="font-size:12px;line-height:1.4;color:#030303">
          <strong>${escapeHtml(r.complaintId)}</strong> · ${r.severity}<br/>
          ${escapeHtml(r.damageType)} (${escapeHtml(r.ward)})<br/>
          <span style="color:#696969">${escapeHtml(r.address)}</span><br/>
          <span style="color:#0A844E">Priority ${r.priorityScore}/100 · ${escapeHtml(r.status)}</span>
        </div>`,
        { direction: 'top', offset: [0, -6] },
      );

      marker.on('click', () => {
        if (onSelectReport) onSelectReport(r);
      });

      marker.addTo(group);
    });

    // 5. Maintenance Team Live Positions
    if (showTeams && teams.length > 0 && !pickerMode) {
      teams.forEach((team) => {
        const teamIcon = L.divIcon({
          className: 'rv-team-icon',
          html: `<div style="width:26px;height:26px;border-radius:6px;background:#030303;border:1.5px solid #72E3AD;color:#72E3AD;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;font-family:Source Code Pro,monospace;">T</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        L.marker([team.currentLat, team.currentLng], { icon: teamIcon })
          .bindTooltip(
            `<div style="font-size:12px;color:#030303"><strong>${escapeHtml(team.teamName)}</strong><br/>${escapeHtml(team.availability)} · ${escapeHtml(team.ward)}</div>`,
          )
          .addTo(group);
      });
    }

    // 6. Optimized Inspection Route Polyline
    if (optimizedRoute && optimizedRoute.polyline.length > 1) {
      const poly = L.polyline(optimizedRoute.polyline, {
        color: '#0A844E',
        weight: 4,
        dashArray: '8, 6',
        opacity: 0.9,
      }).addTo(group);

      optimizedRoute.stops.forEach((stop) => {
        const stopIcon = L.divIcon({
          className: 'rv-route-stop',
          html: `<div style="width:24px;height:24px;border-radius:9999px;background:#030303;border:2px solid #72E3AD;color:#72E3AD;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;font-family:Source Code Pro,monospace;">${stop.order}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        L.marker([stop.latitude, stop.longitude], { icon: stopIcon })
          .bindTooltip(`Stop #${stop.order}: ${escapeHtml(stop.complaintId)} (${stop.legDistanceKm} km)`)
          .addTo(group);
      });

      map.fitBounds(poly.getBounds(), { padding: [36, 36] });
    }

    // 7. Picked pin marker
    if (pickerMode && pickedCoords) {
      const pinIcon = L.divIcon({
        className: 'rv-picked-pin',
        html: `<div style="width:26px;height:26px;border-radius:9999px;background:#0A844E;border:3px solid #FFFFFF;"></div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker([pickedCoords.lat, pickedCoords.lng], { icon: pinIcon })
        .bindTooltip(`Selected Pin: ${pickedCoords.lat.toFixed(5)}, ${pickedCoords.lng.toFixed(5)}`)
        .addTo(group);
    }
  }, [
    filteredReports,
    filteredBengaluruStreets,
    reports,
    teams,
    showHeatmap,
    showTeams,
    showStreets,
    optimizedRoute,
    selectedReportId,
    pickerMode,
    pickedCoords,
    cityResult,
    onSelectReport,
  ]);

  return (
    <div className="space-y-3">
      {showControls && (
        <div className="bg-white border border-black/15 rounded-[12px] p-4 space-y-3">
          {/* City & Street Road Condition Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCitySearch();
            }}
            className="flex flex-wrap items-center gap-2 pb-3 border-b border-black/10"
          >
            <div className="relative flex-1 min-w-[230px]">
              <Globe2 className="w-4 h-4 text-[#0A844E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                placeholder="Check any city or street road condition (e.g. Mumbai, Delhi, Mysuru, MG Road)..."
                aria-label="Search city or street road condition"
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] placeholder:text-[#696969] focus:outline-none focus:border-[#0A844E]"
              />
            </div>

            <button
              type="submit"
              disabled={citySearching || cityInput.trim().length < 2}
              className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {citySearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              {citySearching ? 'Checking...' : 'Check City Roads'}
            </button>

            {cityResult && (
              <button
                type="button"
                onClick={handleResetToBengaluru}
                className="rv-btn-outline inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset to Bengaluru
              </button>
            )}

            <div className="w-full flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mr-1">Quick Cities:</span>
              {QUICK_CITIES.map((city) => (
                <button
                  key={city}
                  type="button"
                  onClick={() => handleCitySearch(city)}
                  className={`px-2.5 py-1 text-xs rounded-[6px] border transition-colors ${
                    cityResult?.cityName.toLowerCase() === city.toLowerCase()
                      ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                      : 'bg-[#FDFDFD] text-[#464646] border-black/14 hover:border-black/30 hover:text-[#030303]'
                  }`}
                >
                  {city}
                </button>
              ))}
            </div>
          </form>

          <AnimatePresence>
            {cityError && (
              <motion.div
                key="city-error"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: RV_EASE }}
                className="p-2.5 bg-red-50 border border-red-200 rounded-[8px] text-xs text-red-700"
              >
                {cityError}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {cityResult && (
              <motion.div
                key={cityResult.cityName}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: RV_EASE }}
                className="p-3.5 bg-[#FDFDFD] border border-black/14 rounded-[8px] flex flex-wrap items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1 max-w-2xl">
                  <p className="font-semibold text-[#030303] flex items-center gap-1.5">
                    <CloudRain className="w-4 h-4 text-[#0A844E] shrink-0" />
                    <span>{cityResult.displayName}</span>
                  </p>
                  <p className="text-[#464646]">
                    <span className="font-semibold text-[#030303]">{cityResult.surfaceCondition}</span> — {cityResult.advisory}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[#464646]">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.04em] text-[#696969]">Temp / Wind</p>
                    <p className="font-semibold text-[#030303]">
                      {cityResult.temperatureC}°C · {cityResult.windSpeedKmh} km/h
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.04em] text-[#696969]">Rain / Risk</p>
                    <p
                      className={`font-semibold ${
                        cityResult.waterloggingRisk === 'CRITICAL'
                          ? 'text-red-600'
                          : cityResult.waterloggingRisk === 'HIGH'
                            ? 'text-[#FA5D19]'
                            : cityResult.waterloggingRisk === 'MODERATE'
                              ? 'text-amber-700'
                              : 'text-[#0A844E]'
                      }`}
                    >
                      {cityResult.precipitationMm} mm · {cityResult.waterloggingRisk}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.04em] text-[#696969]">OSM Roads / Tickets</p>
                    <p className="font-semibold text-[#0A844E]">
                      {cityResult.cityName.toLowerCase().includes('bengaluru')
                        ? BENGALURU_OSM_STREETS.length
                        : cityResult.roadSegments.length}{' '}
                      streets · {nearbyCityReportCount} tickets
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Local Reports & Bengaluru Street Layer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-[#696969] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter ward, street name, ID..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] placeholder:text-[#696969] focus:outline-none focus:border-[#0A844E]"
                />
              </div>

              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                aria-label="Filter by severity"
                className="px-3 py-1.5 text-sm border border-black/16 rounded-[8px] bg-[#FDFDFD] text-[#030303] focus:outline-none focus:border-[#0A844E]"
              >
                <option value="ALL">All Severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3 py-1.5 text-sm border border-black/16 rounded-[8px] bg-[#FDFDFD] text-[#030303] focus:outline-none focus:border-[#0A844E]"
              >
                <option value="ALL">All Statuses</option>
                <option value="Submitted">Submitted</option>
                <option value="Under Verification">Under Verification</option>
                <option value="Verified">Verified</option>
                <option value="Assigned">Assigned</option>
                <option value="Repair In Progress">Repair In Progress</option>
                <option value="Citizen Verification Pending">Citizen Verification Pending</option>
                <option value="Closed">Closed</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!pickerMode && (
                <button
                  type="button"
                  onClick={() => setShowStreets((v) => !v)}
                  aria-pressed={showStreets}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors whitespace-nowrap shrink-0 ${
                    showStreets
                      ? 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35'
                      : 'bg-[#FDFDFD] text-[#464646] border-black/15 hover:border-black/30'
                  }`}
                >
                  <RouteIcon className="w-3.5 h-3.5" />
                  Bengaluru Streets ({BENGALURU_OSM_STREETS.length})
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowHeatmap((v) => !v)}
                aria-pressed={showHeatmap}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors whitespace-nowrap shrink-0 ${
                  showHeatmap
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-[#FDFDFD] text-[#464646] border-black/15 hover:border-black/30'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                Damage Heatmap
              </button>

              {teams.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowTeams((v) => !v)}
                  aria-pressed={showTeams}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors whitespace-nowrap shrink-0 ${
                    showTeams
                      ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                      : 'bg-[#FDFDFD] text-[#464646] border-black/15 hover:border-black/30'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  Crew GPS
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="relative rounded-[12px] overflow-hidden border border-black/15 bg-[#FDFDFD]">
        <div ref={containerRef} className={`w-full ${heightClass}`} />

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 bg-white border-t border-black/12 text-xs text-[#464646]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> Critical
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#FA5D19] inline-block" /> High
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> Medium
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#0A844E] inline-block" /> Low
            </span>
            {showStreets && !pickerMode && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-0.5 bg-[#0A844E] inline-block" /> OSM Street Road
              </span>
            )}
            {teams.length > 0 && showTeams && !pickerMode && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded-[4px] bg-[#030303] text-[#72E3AD] text-[9px] font-mono font-bold inline-flex items-center justify-center">
                  T
                </span>{' '}
                Repair Crew
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono tabular-nums text-[#696969]">
            {pickerMode ? (
              <span className="inline-flex items-center gap-1 text-[#0A844E] font-medium">
                <Navigation className="w-3.5 h-3.5" />
                Click map to drop damage pin
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" />
                {filteredReports.length} reports · {showStreets ? `${filteredBengaluruStreets.length} OSM streets` : 'Streets hidden'}
              </span>
            )}
          </div>
        </div>
      </div>

      {!pickerMode && (
        <p className="text-[11px] text-[#696969]">
          Street network lines reflect real OpenStreetMap roads across Bengaluru; live city road conditions use Open-Meteo telemetry. Real-time last-7-days photography for every individual street does not exist in open public feeds—upload fresh field photos via Report a Road Issue.
        </p>
      )}
    </div>
  );
}

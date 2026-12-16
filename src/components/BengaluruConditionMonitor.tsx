import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import L from 'leaflet';
import {
  AlertTriangle,
  Calendar,
  CameraOff,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Loader2,
  MapPin,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { BeforeAfter } from './BeforeAfter';
import { CountUpNumber, RV_EASE, SmoothImage } from './MotionPrimitives';
import { WorkFeedbackPanel } from './WorkFeedbackPanel';
import {
  monitoredStreetToRegionReport,
  SEEDED_TEST_REGIONS,
} from '../services/roadImageValidation';
import type {
  BengaluruMonitorSnapshot,
  BengaluruZone,
  MonitorDangerLevel,
  MonitorRoadStatus,
  MonitoredStreetRecord,
  RoadRegionReport,
  UserProfile,
  UserRole,
} from '../types/roadvision';

interface BengaluruConditionMonitorProps {
  currentUser?: UserProfile | null;
  userRole?: UserRole;
  onApproveStreetForRepair?: (street: MonitoredStreetRecord) => Promise<void>;
}

const STATUS_META: Record<
  MonitorRoadStatus,
  { label: string; mapColor: string; badgeClass: string }
> = {
  NOT_FIXED: {
    label: 'NOT_FIXED',
    mapColor: '#DC2626',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
  IN_PROGRESS: {
    label: 'IN_PROGRESS',
    mapColor: '#FA5D19',
    badgeClass: 'bg-orange-50 text-[#FA5D19] border-orange-200',
  },
  FIXED: {
    label: 'FIXED',
    mapColor: '#0A844E',
    badgeClass: 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35',
  },
  UNVERIFIED: {
    label: 'UNVERIFIED',
    mapColor: '#696969',
    badgeClass: 'bg-[#FDFDFD] text-[#464646] border-black/20',
  },
};

const DANGER_META: Record<
  MonitorDangerLevel,
  { label: string; ringColor: string; badgeClass: string }
> = {
  LOW: {
    label: 'LOW',
    ringColor: '#0A844E',
    badgeClass: 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35',
  },
  MEDIUM: {
    label: 'MEDIUM',
    ringColor: '#D97706',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  HIGH: {
    label: 'HIGH',
    ringColor: '#FA5D19',
    badgeClass: 'bg-orange-50 text-[#FA5D19] border-orange-300',
  },
  CRITICAL: {
    label: 'CRITICAL',
    ringColor: '#DC2626',
    badgeClass: 'bg-red-50 text-red-800 border-red-300',
  },
};

const BENGALURU_ZONES: BengaluruZone[] = ['North', 'South', 'East', 'West', 'Central'];

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 10);
}

export function BengaluruConditionMonitor({
  currentUser = null,
  userRole,
  onApproveStreetForRepair,
}: BengaluruConditionMonitorProps = {}) {
  const [snapshot, setSnapshot] = useState<BengaluruMonitorSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actingStreetId, setActingStreetId] = useState<string | null>(null);
  const [actingType, setActingType] = useState<'approve_repair' | 'remove' | 'accept_work' | null>(null);
  const [acceptedSeedMap, setAcceptedSeedMap] = useState<Record<string, { by: string; at: string }>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MonitorRoadStatus>('ALL');
  const [dangerFilter, setDangerFilter] = useState<'ALL' | MonitorDangerLevel>('ALL');
  const [zoneFilter, setZoneFilter] = useState<'ALL' | BengaluruZone>('ALL');
  const [dateFrom, setDateFrom] = useState('2025-05-01');
  const [dateTo, setDateTo] = useState('2026-12-14');
  const userEditedDatesRef = useRef(false);

  const [selectedStreet, setSelectedStreet] = useState<MonitoredStreetRecord | null>(null);
  const [selectedSeedRegion, setSelectedSeedRegion] = useState<RoadRegionReport | null>(null);
  const [brokenCardIds, setBrokenCardIds] = useState<Record<string, boolean>>({});
  const [exportingCsv, setExportingCsv] = useState(false);

  const effectiveRole = userRole || currentUser?.role;
  const isOfficialOrAdmin = effectiveRole === 'official' || effectiveRole === 'admin';

  const activeRegionReport: RoadRegionReport | null = useMemo(() => {
    if (selectedStreet) return monitoredStreetToRegionReport(selectedStreet);
    if (selectedSeedRegion) return selectedSeedRegion;
    return null;
  }, [selectedStreet, selectedSeedRegion]);

  useEffect(() => {
    if (!activeRegionReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedStreet(null);
        setSelectedSeedRegion(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeRegionReport]);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const applySnapshot = (data: BengaluruMonitorSnapshot) => {
    setSnapshot(data);
    if (!userEditedDatesRef.current && data.dateWindow?.start && data.dateWindow?.end) {
      setDateFrom(data.dateWindow.start);
      setDateTo(data.dateWindow.end);
    }
  };

  const loadSnapshot = async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
    }
    try {
      const resp = await fetch('/api/monitor/streets');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as BengaluruMonitorSnapshot;
      applySnapshot(data);
    } catch (err) {
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load monitor dataset.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadSnapshot();
  }, []);

  useEffect(() => {
    if (!snapshot?.isRefreshing) return;
    const timer = setInterval(() => {
      loadSnapshot(true);
    }, 2000);
    return () => clearInterval(timer);
  }, [snapshot?.isRefreshing]);

  const handleRefreshFeeds = async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/monitor/refresh', { method: 'POST' });
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(`Refresh failed with HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as BengaluruMonitorSnapshot & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Refresh failed with HTTP ${resp.status}`);
      }
      userEditedDatesRef.current = false;
      applySnapshot(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to refresh street feeds.');
    } finally {
      setRefreshing(false);
    }
  };

  const streets = snapshot?.streets || [];

  const filteredStreets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00.000Z`) : 0;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : Infinity;

    return streets.filter((st) => {
      if (statusFilter !== 'ALL' && st.roadStatus !== statusFilter) return false;
      if (dangerFilter !== 'ALL' && st.dangerLevel !== dangerFilter) return false;
      if (zoneFilter !== 'ALL' && st.zone !== zoneFilter) return false;
      const capMs = Date.parse(st.latestCapturedAt);
      if (Number.isFinite(capMs) && (capMs < fromMs || capMs > toMs)) return false;
      if (q) {
        const hay = `${st.streetName} ${st.area} ${st.ward} ${st.zone} ${st.damageType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [streets, searchQuery, statusFilter, dangerFilter, zoneFilter, dateFrom, dateTo]);

  const stats = useMemo(() => {
    const total = filteredStreets.length;
    const fixed = filteredStreets.filter((s) => s.roadStatus === 'FIXED').length;
    const pctFixed = total > 0 ? Math.round((fixed / total) * 100) : 0;
    const byDanger: Record<MonitorDangerLevel, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
    };
    filteredStreets.forEach((s) => {
      byDanger[s.dangerLevel] += 1;
    });
    return { total, fixed, pctFixed, byDanger };
  }, [filteredStreets]);

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [12.9716, 77.5946],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Render filtered street markers onto Leaflet map
  useEffect(() => {
    const map = mapRef.current;
    const group = markersLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (filteredStreets.length === 0) return;

    const bounds: [number, number][] = [];

    filteredStreets.forEach((st) => {
      const statusCfg = STATUS_META[st.roadStatus];
      const dangerCfg = DANGER_META[st.dangerLevel];
      bounds.push([st.lat, st.lng]);

      const marker = L.circleMarker([st.lat, st.lng], {
        radius: 9,
        fillColor: statusCfg.mapColor,
        fillOpacity: 0.92,
        color: dangerCfg.ringColor,
        weight: 3.5,
        opacity: 1,
      });

      const popupEl = document.createElement('div');
      popupEl.className = 'space-y-1.5 min-w-[210px]';
      popupEl.innerHTML = `
        <div class="text-xs font-semibold text-[#030303]">${escapeHtml(st.streetName)}</div>
        <div class="text-[11px] text-[#696969]">${escapeHtml(st.area)} · ${escapeHtml(st.zone)} Zone</div>
        <div class="flex flex-wrap gap-1 pt-0.5">
          <span class="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border" style="border-color:${statusCfg.mapColor}; color:${statusCfg.mapColor}">${escapeHtml(st.roadStatus)}</span>
          <span class="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border" style="border-color:${dangerCfg.ringColor}; color:${dangerCfg.ringColor}">${escapeHtml(st.dangerLevel)} · AI estimate</span>
        </div>
        <div class="text-[11px] text-[#464646]">${escapeHtml(st.dangerReason)}</div>
        <div class="text-[10px] font-mono text-[#696969]">Captured: ${escapeHtml(formatShortDate(st.latestCapturedAt))} · Conf: ${(st.confidence * 100).toFixed(0)}%</div>
      `;

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.textContent = 'Inspect Street Detail';
      detailBtn.className =
        'mt-1 w-full px-2.5 py-1.5 text-[11px] font-medium text-[#030303] bg-[#72E3AD] border border-[#0A844E]/45 rounded-[6px] hover:bg-[#3FCF8E] cursor-pointer';
      detailBtn.onclick = () => {
        setSelectedSeedRegion(null);
        setSelectedStreet(st);
      };
      popupEl.appendChild(detailBtn);

      marker.bindPopup(popupEl);
      marker.addTo(group);
    });

    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 14 });
    }
  }, [filteredStreets]);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const resp = await fetch('/api/monitor/export-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ streets: filteredStreets }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bengaluru-road-condition-monitor.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportPdf = () => {
    window.print();
  };

  const handleStreetAction = async (
    street: MonitoredStreetRecord,
    action: 'approve_repair' | 'remove' | 'accept_work',
  ) => {
    if (actingStreetId) return;
    setActingStreetId(street.id);
    setActingType(action);
    setErrorMsg(null);
    setActionNotice(null);
    try {
      const resp = await fetch('/api/monitor/street-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          streetId: street.id,
          action,
          actorName: currentUser?.displayName || 'Authorized Official',
          actorRole: effectiveRole || 'official',
        }),
      });
      const data = (await resp.json()) as BengaluruMonitorSnapshot & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Action failed with HTTP ${resp.status}`);
      }
      applySnapshot(data);

      if (action === 'remove') {
        setSelectedStreet(null);
        setActionNotice(`Removed "${street.streetName}" from the monitored feed (not damaged).`);
      } else {
        const updated = data.streets.find((s) => s.id === street.id) || null;
        setSelectedStreet(updated);
        if (action === 'approve_repair') {
          if (onApproveStreetForRepair) {
            await onApproveStreetForRepair(updated || street);
          }
          setActionNotice(`"${street.streetName}" verified damaged and approved for the repairing process.`);
        } else if (action === 'accept_work') {
          setActionNotice(`Repair work accepted as done for "${street.streetName}".`);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Street action failed.');
    } finally {
      setActingStreetId(null);
      setActingType(null);
    }
  };

  const handleAcceptSeedWork = (region: RoadRegionReport) => {
    const actor = currentUser?.displayName || 'Authorized Official';
    setAcceptedSeedMap((prev) => ({
      ...prev,
      [region.id]: { by: actor, at: new Date().toISOString() },
    }));
    setActionNotice(`Repair work accepted as done for "${region.region_name}".`);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Interactive Top Section */}
      <div className="no-print space-y-6">
        <div className="bg-white border border-black/15 rounded-[12px] p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono font-medium uppercase tracking-[0.06em] text-[#0A844E]">
                BENGALURU ROAD CONDITION MONITOR
              </span>
              <span className="text-xs font-mono text-[#696969]">
                · Window: {snapshot?.dateWindow.start || '2026-10-01'} to {snapshot?.dateWindow.end || '2026-12-14'}
              </span>
            </div>
            <h1 className="font-display text-2xl font-medium tracking-[-0.02em] text-[#030303]">
              Verified Street-Level Condition &amp; Repair Monitor
            </h1>
            <p className="text-sm text-[#464646] max-w-3xl">
              Tracks real geo-tagged street captures across North, South, East, West, and Central Bengaluru from Panoramax, Mapillary, KartaView, and public civic feeds, reverse-geocoded via OpenStreetMap Nominatim and evaluated by AI vision.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshFeeds}
              disabled={refreshing || snapshot?.isRefreshing}
              className="rv-btn-mint inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-60"
            >
              {refreshing || snapshot?.isRefreshing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {refreshing || snapshot?.isRefreshing ? 'Syncing Live Feeds...' : 'Refresh Live Feeds'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv}
              className="rv-btn-outline inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-60"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="rv-btn-outline inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
            >
              <Printer className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        <AnimatePresence>
          {errorMsg && (
            <motion.div
              key="monitor-error"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: RV_EASE }}
              className="bg-red-50 border border-red-200 rounded-[12px] p-4 text-xs text-red-700 flex items-center justify-between gap-3"
            >
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="text-red-500 hover:text-red-800">
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {actionNotice && (
            <motion.div
              key="monitor-notice"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: RV_EASE }}
              className="bg-[#72E3AD]/16 border border-[#0A844E]/35 rounded-[12px] p-4 text-xs text-[#030303] flex items-center justify-between gap-3"
            >
              <span>{actionNotice}</span>
              <button type="button" onClick={() => setActionNotice(null)} className="text-[#0A844E] hover:text-[#030303]">
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div className="rv-card-interactive bg-white border border-black/15 rounded-[12px] p-4">
            <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Verified Streets</p>
            <p className="text-2xl font-semibold font-mono tabular-nums text-[#030303] mt-1">
              <CountUpNumber value={stats.total} />
            </p>
            <p className="text-[11px] text-[#696969] mt-0.5">
              Target 40–50 · Actual {snapshot?.totalVerifiedStreets ?? 0}
            </p>
          </div>

          <div className="rv-card-interactive bg-[#030303] border border-black rounded-[12px] p-4 text-white">
            <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#9A9A9A]">% Fixed</p>
            <p className="text-2xl font-semibold font-mono tabular-nums text-[#72E3AD] mt-1">
              <CountUpNumber value={stats.pctFixed} suffix="%" />
            </p>
            <p className="text-[11px] text-[#A3A3A3] mt-0.5">{stats.fixed} verified fixed</p>
          </div>

          {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as MonitorDangerLevel[]).map((lvl) => (
            <div key={lvl} className="rv-card-interactive bg-white border border-black/15 rounded-[12px] p-4">
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">{lvl} Danger</p>
              <p
                className="text-2xl font-semibold font-mono tabular-nums mt-1"
                style={{ color: DANGER_META[lvl].ringColor }}
              >
                <CountUpNumber value={stats.byDanger[lvl]} />
              </p>
              <p className="text-[11px] text-[#696969] mt-0.5">AI estimate</p>
            </div>
          ))}
        </div>

        {snapshot?.windowNote && (
          <div className="bg-[#72E3AD]/15 border border-[#0A844E]/30 rounded-[12px] px-4 py-3 text-xs text-[#030303] flex items-center justify-between gap-3">
            <span>{snapshot.windowNote}</span>
          </div>
        )}

        {/* Live Data Sources & Cache Status */}
        {snapshot && (
          <div className="bg-white border border-black/15 rounded-[12px] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#696969]">
              <span className="font-semibold text-[#030303]">Live Imagery &amp; Feed Sources</span>
              <span className="font-mono">
                Last Sync:{' '}
                {snapshot.lastRefreshedAt
                  ? new Date(snapshot.lastRefreshedAt).toLocaleString()
                  : snapshot.isRefreshing
                    ? 'Syncing...'
                    : 'Not synced yet'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {snapshot.sourcesStatus.map((src) => (
                <div
                  key={src.source}
                  className="rv-card-interactive border border-black/14 rounded-[8px] p-3 bg-[#FDFDFD] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#030303]">{src.source}</span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border ${
                        src.ok
                          ? 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35'
                          : src.configured
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-white text-[#696969] border-black/15'
                      }`}
                    >
                      {src.ok ? 'ACTIVE' : src.configured ? 'ATTENTION' : 'NOT CONFIGURED'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#464646] leading-snug">{src.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filters & Search Bar */}
        <div className="bg-white border border-black/15 rounded-[12px] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#030303]">
            <Filter className="w-3.5 h-3.5 text-[#0A844E]" />
            <span>Filter Verified Bengaluru Streets</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2 relative">
              <Search className="w-4 h-4 text-[#696969] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by street name, area, or ward..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] placeholder:text-[#696969] focus:outline-none focus:border-[#0A844E]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | MonitorRoadStatus)}
              aria-label="Filter by repair status"
              className="px-3 py-2 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
            >
              <option value="ALL">All Statuses</option>
              <option value="NOT_FIXED">NOT_FIXED</option>
              <option value="IN_PROGRESS">IN_PROGRESS</option>
              <option value="FIXED">FIXED</option>
              <option value="UNVERIFIED">UNVERIFIED</option>
            </select>

            <select
              value={dangerFilter}
              onChange={(e) => setDangerFilter(e.target.value as 'ALL' | MonitorDangerLevel)}
              aria-label="Filter by danger level"
              className="px-3 py-2 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
            >
              <option value="ALL">All Danger Levels</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>

            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value as 'ALL' | BengaluruZone)}
              aria-label="Filter by Bengaluru zone"
              className="px-3 py-2 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
            >
              <option value="ALL">All Bengaluru Zones</option>
              {BENGALURU_ZONES.map((z) => (
                <option key={z} value={z}>
                  {z} Zone
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                min={snapshot?.dateWindow.start || '2024-01-01'}
                max={snapshot?.dateWindow.end || '2026-12-14'}
                onChange={(e) => {
                  userEditedDatesRef.current = true;
                  setDateFrom(e.target.value);
                }}
                aria-label="Capture start date"
                className="w-1/2 px-2 py-2 text-[11px] font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
              />
              <input
                type="date"
                value={dateTo}
                min={snapshot?.dateWindow.start || '2024-01-01'}
                max={snapshot?.dateWindow.end || '2026-12-14'}
                onChange={(e) => {
                  userEditedDatesRef.current = true;
                  setDateTo(e.target.value);
                }}
                aria-label="Capture end date"
                className="w-1/2 px-2 py-2 text-[11px] font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
              />
            </div>
          </div>
        </div>

        {/* Interactive Leaflet + OSM Map */}
        <div className="bg-white border border-black/15 rounded-[12px] overflow-hidden">
          <div className="px-4 py-3 border-b border-black/12 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-[#030303]">Marker Fill (Status):</span>
              <span className="inline-flex items-center gap-1.5 text-[#464646]">
                <span className="w-3 h-3 rounded-full bg-red-600 inline-block" /> NOT_FIXED
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#464646]">
                <span className="w-3 h-3 rounded-full bg-[#FA5D19] inline-block" /> IN_PROGRESS
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#464646]">
                <span className="w-3 h-3 rounded-full bg-[#0A844E] inline-block" /> FIXED
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#464646]">
                <span className="w-3 h-3 rounded-full bg-[#696969] inline-block" /> UNVERIFIED
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-[#030303]">Outer Ring (AI Danger):</span>
              <span className="inline-flex items-center gap-1 text-[#464646]">
                <span className="w-3 h-3 rounded-full border-2 border-[#0A844E] inline-block" /> LOW
              </span>
              <span className="inline-flex items-center gap-1 text-[#464646]">
                <span className="w-3 h-3 rounded-full border-2 border-amber-600 inline-block" /> MEDIUM
              </span>
              <span className="inline-flex items-center gap-1 text-[#464646]">
                <span className="w-3 h-3 rounded-full border-2 border-[#FA5D19] inline-block" /> HIGH
              </span>
              <span className="inline-flex items-center gap-1 text-[#464646]">
                <span className="w-3 h-3 rounded-full border-2 border-red-600 inline-block" /> CRITICAL
              </span>
            </div>
          </div>

          <div ref={mapContainerRef} className="w-full h-[440px]" />
        </div>

        {/* Loading / Empty State / Verified Street Card Grid */}
        {loading || (streets.length === 0 && snapshot?.isRefreshing) ? (
          <div className="bg-white border border-black/15 rounded-[12px] p-12 flex flex-col items-center justify-center gap-2 text-sm text-[#464646]">
            <div className="flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#0A844E]" />
              <span>Scanning Bengaluru street-level imagery, reverse-geocoding streets, and running AI inspection...</span>
            </div>
            <p className="text-xs text-[#696969]">
              Verified streets will appear automatically as each zone batch completes.
            </p>
          </div>
        ) : filteredStreets.length === 0 ? (
          <div className="bg-white border border-black/15 rounded-[12px] p-8 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-amber-600 mx-auto" />
            <h2 className="font-display text-base font-semibold text-[#030303]">
              {streets.length === 0
                ? 'No Verified Bengaluru Streets Loaded Yet'
                : 'No Streets Match Current Filters'}
            </h2>
            <p className="text-xs text-[#464646] max-w-xl mx-auto leading-relaxed">
              {streets.length === 0
                ? 'Click Refresh Live Feeds above to ingest verified street-level captures across Bengaluru.'
                : 'Adjust your status, danger level, zone, date range, or street name search to view matching verified streets.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredStreets.map((st, idx) => {
              const statusCfg = STATUS_META[st.roadStatus];
              const dangerCfg = DANGER_META[st.dangerLevel];
              return (
                <article
                  key={`${st.id}_${st.afterCapture?.id || idx}`}
                  className="rv-card-interactive bg-white border border-black/15 rounded-[12px] overflow-hidden flex flex-col hover:border-black/40"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSeedRegion(null);
                      setSelectedStreet(st);
                    }}
                    className="rv-no-press text-left focus:outline-none group"
                  >
                    <div className="aspect-[16/10] rv-shimmer overflow-hidden relative">
                      {!brokenCardIds[st.id] && st.primaryImageUrl ? (
                        <SmoothImage
                          src={st.primaryImageUrl}
                          alt={`${st.streetName}, ${st.area}`}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={() =>
                            setBrokenCardIds((prev) => ({ ...prev, [st.id]: true }))
                          }
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#FDFDFD] border-b border-dashed border-black/25 flex flex-col items-center justify-center p-4 text-center gap-1.5 text-[#696969]">
                          <CameraOff className="w-5 h-5 text-[#696969]" />
                          <span className="text-[11px]">No valid road photo available for this location</span>
                        </div>
                      )}
                    </div>
                  </button>

                  {/* Mandatory Source & Licence Attribution directly under each photo */}
                  <div className="px-4 py-2 bg-[#FDFDFD] border-b border-black/12 text-[11px] text-[#464646] flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{st.attribution}</span>
                    <span className="font-mono text-[#696969] shrink-0">{st.licence}</span>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-[#030303] leading-snug">
                            {st.streetName}
                          </h3>
                          <p className="text-xs text-[#696969]">
                            {st.area} · {st.zone} Zone
                          </p>
                        </div>
                        <span className="text-[11px] font-mono text-[#696969] shrink-0 flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {formatShortDate(st.latestCapturedAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border ${statusCfg.badgeClass}`}
                        >
                          {statusCfg.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border ${dangerCfg.badgeClass}`}
                        >
                          {dangerCfg.label} · AI estimate
                        </span>
                        <span className="px-2 py-0.5 text-[10px] font-mono text-[#464646] bg-[#FDFDFD] rounded-[4px] border border-black/14">
                          Conf: {(st.confidence * 100).toFixed(0)}%
                        </span>
                        {st.verificationDecision === 'APPROVED_FOR_REPAIR' && (
                          <span className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-[#72E3AD]/20 text-[#0A844E] rounded-[4px] border border-[#0A844E]/35">
                            APPROVED FOR REPAIR
                          </span>
                        )}
                        {st.workAccepted && (
                          <span className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-[#030303] text-[#72E3AD] rounded-[4px] border border-[#030303]">
                            WORK ACCEPTED
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[#464646] line-clamp-2">{st.dangerReason}</p>
                    </div>

                    <div className="pt-2 border-t border-black/10 flex items-center justify-between text-xs">
                      <span className="text-[#696969] font-mono">
                        {st.captureCount} capture{st.captureCount > 1 ? 's' : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSeedRegion(null);
                          setSelectedStreet(st);
                        }}
                        className="font-semibold text-[#0A844E] hover:underline"
                      >
                        View Timeline &amp; Details
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Seeded Test Scenarios (Tests A1, A2, B–E Verification) */}
        <div className="bg-white border border-black/15 rounded-[12px] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#030303]">
                Before &amp; After Automated Case Verification Samples (2 Fixed Regions &amp; Repair States)
              </h2>
              <p className="text-xs text-[#696969]">
                Inspect dynamic case detection across two Verified Fixed roads (Electronic City &amp; Jayanagar), Not Fixed Yet, In Progress, Awaiting Repair Evidence, and Unverified states.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {SEEDED_TEST_REGIONS.map((region) => (
              <button
                key={region.id}
                type="button"
                onClick={() => {
                  setSelectedStreet(null);
                  setSelectedSeedRegion(region);
                }}
                className="rv-card-interactive text-left p-3 rounded-[8px] border border-black/15 bg-[#FDFDFD] hover:border-[#0A844E] hover:bg-[#72E3AD]/10 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border uppercase ${
                      region.status === 'fixed' && region.after_image
                        ? 'bg-[#72E3AD]/20 border-[#0A844E]/35 text-[#0A844E]'
                        : 'bg-white border-black/15 text-[#030303]'
                    }`}
                  >
                    {region.status === 'fixed' && region.after_image ? 'FIXED · VERIFIED' : region.repair_status || region.status}
                  </span>
                  <span className="text-[10px] font-mono text-[#696969]">{region.zone}</span>
                </div>
                <p className="text-xs font-semibold text-[#030303] line-clamp-1">{region.region_name}</p>
                <p className="text-[11px] text-[#464646] line-clamp-2">{region.danger_reason}</p>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Street / Region Detail Modal */}
      <AnimatePresence>
        {activeRegionReport && (
          <motion.div
            key="monitor-detail-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            onClick={() => {
              setSelectedStreet(null);
              setSelectedSeedRegion(null);
            }}
            className="no-print fixed inset-0 z-50 bg-[#030303]/60 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 6 }}
              transition={{ duration: 0.22, ease: RV_EASE }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-black/20 rounded-[12px] max-w-4xl w-full max-h-[90vh] overflow-y-auto"
            >
            <div className="sticky top-0 bg-white border-b border-black/12 px-6 py-4 flex items-start justify-between gap-4 z-10">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border bg-[#FDFDFD] text-[#030303] border-black/15 uppercase">
                    {selectedStreet ? selectedStreet.roadStatus : activeRegionReport.status}
                  </span>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border ${
                      DANGER_META[(activeRegionReport.severity as MonitorDangerLevel) || 'LOW']?.badgeClass ||
                      'bg-[#FDFDFD] text-[#464646] border-black/15'
                    }`}
                  >
                    {activeRegionReport.severity} · AI estimate
                  </span>
                  {typeof activeRegionReport.confidence === 'number' && (
                    <span className="text-xs font-mono text-[#696969]">
                      Confidence {(activeRegionReport.confidence * 100).toFixed(0)}%
                    </span>
                  )}
                </div>
                <h2 className="font-display text-xl font-medium tracking-[-0.01em] text-[#030303] mt-1">
                  {activeRegionReport.region_name}
                </h2>
                <p className="text-xs text-[#696969] flex flex-wrap items-center gap-3 mt-0.5">
                  <span>
                    {activeRegionReport.area || 'Bengaluru'} · Ward: {activeRegionReport.ward || 'BBMP'}
                    {activeRegionReport.zone ? ` · ${activeRegionReport.zone} Zone` : ''}
                  </span>
                  <span className="font-mono inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#0A844E]" />
                    {activeRegionReport.latitude.toFixed(6)}, {activeRegionReport.longitude.toFixed(6)}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedStreet(null);
                  setSelectedSeedRegion(null);
                }}
                aria-label="Close region details"
                className="p-1.5 text-[#696969] hover:text-[#030303] rounded-[6px] hover:bg-[#FDFDFD] border border-transparent hover:border-black/14 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {activeRegionReport.danger_reason && (
                <div className="p-4 rounded-[12px] bg-[#FDFDFD] border border-black/15 flex items-start gap-3">
                  <ShieldAlert className="w-4 h-4 text-[#030303] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#464646] space-y-1">
                    <p className="font-semibold text-[#030303]">
                      AI Assessment ({activeRegionReport.damage_type}) · AI estimate
                    </p>
                    <p>{activeRegionReport.danger_reason}</p>
                  </div>
                </div>
              )}

              {/* Street Damage Verification & Official Work Acceptance */}
              {selectedStreet && (
                <div className="p-4 rounded-[12px] bg-[#FDFDFD] border border-black/15 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#030303] flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#0A844E]" />
                        <span>Street Damage Verification &amp; Repair Acceptance</span>
                      </h3>
                      <p className="text-xs text-[#464646] mt-0.5">
                        Inspect the street imagery below. If damaged, approve it for the repairing process; if undamaged or false positive, remove it from monitoring.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded-[4px] border ${
                        selectedStreet.workAccepted
                          ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                          : selectedStreet.verificationDecision === 'APPROVED_FOR_REPAIR'
                            ? 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35'
                            : 'bg-white text-[#464646] border-black/15'
                      }`}
                    >
                      {selectedStreet.workAccepted
                        ? `WORK ACCEPTED · ${selectedStreet.workAcceptedBy || 'Official'}`
                        : selectedStreet.verificationDecision === 'APPROVED_FOR_REPAIR'
                          ? `APPROVED FOR REPAIR · ${selectedStreet.verifiedBy || 'Official'}`
                          : 'PENDING VERIFICATION'}
                    </span>
                  </div>

                  {isOfficialOrAdmin ? (
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={
                          actingStreetId === selectedStreet.id ||
                          selectedStreet.verificationDecision === 'APPROVED_FOR_REPAIR' ||
                          selectedStreet.workAccepted === true
                        }
                        onClick={() => handleStreetAction(selectedStreet, 'approve_repair')}
                        className="rv-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-50"
                      >
                        {actingStreetId === selectedStreet.id && actingType === 'approve_repair' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wrench className="w-3.5 h-3.5" />
                        )}
                        {selectedStreet.verificationDecision === 'APPROVED_FOR_REPAIR'
                          ? 'Approved for Repairing Process'
                          : 'Damaged — Approve for Repairing Process'}
                      </button>

                      <button
                        type="button"
                        disabled={actingStreetId === selectedStreet.id}
                        onClick={() => handleStreetAction(selectedStreet, 'remove')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-[6px] hover:bg-red-50 disabled:opacity-50 transition-colors"
                      >
                        {actingStreetId === selectedStreet.id && actingType === 'remove' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        Not Damaged — Remove
                      </button>

                      <button
                        type="button"
                        disabled={actingStreetId === selectedStreet.id || selectedStreet.workAccepted === true}
                        onClick={() => handleStreetAction(selectedStreet, 'accept_work')}
                        className="rv-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-50"
                      >
                        {actingStreetId === selectedStreet.id && actingType === 'accept_work' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {selectedStreet.workAccepted ? 'Work Accepted as Done' : 'Accept Work Done'}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-[#696969]">
                      Official or Admin sign-in is required to approve streets for repair, remove non-damaged entries, or accept completed work.
                    </p>
                  )}
                </div>
              )}

              {selectedSeedRegion && selectedSeedRegion.status === 'fixed' && (
                <div className="p-4 rounded-[12px] bg-[#72E3AD]/12 border border-[#0A844E]/30 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#030303] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#0A844E]" />
                      <span>Admin &amp; Official Work Acceptance</span>
                    </h3>
                    <p className="text-xs text-[#464646] mt-0.5">
                      {acceptedSeedMap[selectedSeedRegion.id]
                        ? `Repair work accepted as done by ${acceptedSeedMap[selectedSeedRegion.id].by}.`
                        : 'Confirm that post-repair asphalt restoration meets municipal standards.'}
                    </p>
                  </div>
                  {isOfficialOrAdmin ? (
                    <button
                      type="button"
                      disabled={Boolean(acceptedSeedMap[selectedSeedRegion.id])}
                      onClick={() => handleAcceptSeedWork(selectedSeedRegion)}
                      className="rv-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-55"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {acceptedSeedMap[selectedSeedRegion.id] ? 'Work Accepted as Done' : 'Accept Work Done'}
                    </button>
                  ) : (
                    <span className="text-xs text-[#696969]">Official/Admin sign-in required</span>
                  )}
                </div>
              )}

              {/* Validated Before & After Street-Level Comparison */}
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#030303]">
                  Before &amp; After Street-Level Comparison
                </h3>
                <BeforeAfter report={activeRegionReport} enableRemoteLookup={true} />
              </div>

              {/* Citizen Work Feedback (Like, Dislike & Comments) */}
              <WorkFeedbackPanel
                targetId={activeRegionReport.id}
                title="Citizen Work Feedback (Like, Dislike & Comments)"
                currentUser={currentUser}
              />

              {/* Capture Timeline (only when verified captures exist) */}
              {selectedStreet && selectedStreet.captures.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-[#030303]">Verified Road Capture Timeline</h3>
                  <div className="divide-y divide-black/10 border border-black/15 rounded-[12px]">
                    {selectedStreet.captures.map((cap) => (
                      <div key={cap.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="space-y-0.5">
                          <p className="font-mono font-semibold text-[#030303]">
                            {new Date(cap.capturedAt).toLocaleString()}
                          </p>
                          <p className="text-[#464646]">
                            Damage: <span className="font-medium text-[#030303]">{cap.damageType}</span> · Danger:{' '}
                            <span className="font-medium text-[#030303]">{cap.dangerLevel} (AI estimate)</span> · Conf:{' '}
                            {(cap.confidence * 100).toFixed(0)}%
                          </p>
                          <p className="text-[11px] text-[#696969]">{cap.attribution}</p>
                        </div>
                        {cap.sourceUrl && (
                          <a
                            href={cap.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0A844E] hover:underline font-medium"
                          >
                            Source Record
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-2 border-t border-black/12 flex flex-wrap items-center justify-between gap-3">
                <a
                  href={activeRegionReport.gba_report_url || 'https://bbmp.karnataka.gov.in/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#030303] rounded-[6px] hover:bg-[#1A1A1A] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#72E3AD]" />
                  Report to GBA
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStreet(null);
                    setSelectedSeedRegion(null);
                  }}
                  className="rv-btn-outline px-4 py-2 text-xs font-medium"
                >
                  Close
                </button>
              </div>
            </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Printable PDF Table View */}
      <div className="hidden print:block space-y-4 text-[#030303]">
        <div className="border-b border-black/20 pb-3 flex items-center justify-between">
          <div>
            <h1 className="font-display text-lg font-bold">Bengaluru Road Condition Monitor Report</h1>
            <p className="text-xs text-[#464646]">
              Capture Window: 2026-10-01 to 2026-12-14 · Verified Streets: {stats.total} · Fixed: {stats.pctFixed}% · Danger Ratings are AI estimates
            </p>
          </div>
          <span className="text-xs font-mono">Generated {new Date().toISOString().slice(0, 10)}</span>
        </div>

        <table className="w-full text-[11px] border-collapse border border-black/20">
          <thead>
            <tr className="bg-[#FDFDFD]">
              <th className="border border-black/20 p-1.5 text-left">Photo</th>
              <th className="border border-black/20 p-1.5 text-left">Street &amp; Area</th>
              <th className="border border-black/20 p-1.5 text-left">Zone / Date</th>
              <th className="border border-black/20 p-1.5 text-left">Status</th>
              <th className="border border-black/20 p-1.5 text-left">Danger (AI estimate)</th>
              <th className="border border-black/20 p-1.5 text-left">Source &amp; Links</th>
            </tr>
          </thead>
          <tbody>
            {filteredStreets.map((st, idx) => (
              <tr key={`print_${st.id}_${st.afterCapture?.id || idx}`}>
                <td className="border border-black/20 p-1.5 w-24">
                  <img
                    src={st.primaryImageUrl}
                    alt={st.streetName}
                    className="w-20 h-14 object-cover rounded-[4px]"
                  />
                </td>
                <td className="border border-black/20 p-1.5">
                  <div className="font-semibold">{st.streetName}</div>
                  <div>{st.area}</div>
                  <div className="font-mono text-[10px] text-[#696969]">
                    {st.lat.toFixed(5)}, {st.lng.toFixed(5)}
                  </div>
                </td>
                <td className="border border-black/20 p-1.5">
                  <div>{st.zone}</div>
                  <div className="font-mono">{formatShortDate(st.latestCapturedAt)}</div>
                </td>
                <td className="border border-black/20 p-1.5 font-mono font-semibold">
                  <span
                    className={`px-1.5 py-0.5 rounded-[4px] border ${STATUS_META[st.roadStatus].badgeClass}`}
                  >
                    {st.roadStatus}
                  </span>
                </td>
                <td className="border border-black/20 p-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded-[4px] border font-mono font-semibold ${
                      DANGER_META[st.dangerLevel].badgeClass
                    }`}
                  >
                    {st.dangerLevel}
                  </span>
                  <div className="text-[10px] mt-0.5">
                    Conf {(st.confidence * 100).toFixed(0)}% · {st.dangerReason}
                  </div>
                </td>
                <td className="border border-black/20 p-1.5 text-[10px]">
                  <div>{st.attribution}</div>
                  <div className="text-[#0A844E] underline break-all">{st.primaryImageUrl}</div>
                  <div className="text-[#464646]">{st.gbaReportUrl}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

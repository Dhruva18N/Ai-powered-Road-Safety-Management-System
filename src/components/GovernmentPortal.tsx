import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CloudRain,
  Download,
  FileText,
  Loader2,
  Navigation,
  Route,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Video,
} from 'lucide-react';
import { AIBoundingBoxViewer } from './AIBoundingBoxViewer';
import { InteractiveGISMap } from './InteractiveGISMap';
import { CountUpNumber, RV_EASE } from './MotionPrimitives';
import { ALL_BENGALURU_WARDS } from '../data/bengaluruSeed';
import type {
  Department,
  MaintenanceTeam,
  OptimizedRouteResponse,
  RoadHealthRecord,
  RoadReport,
  WeatherMonitorResponse,
} from '../types/roadvision';

export type GovTab = 'overview' | 'complaints' | 'gis-routes' | 'ai-center' | 'predictive' | 'analytics';

interface GovernmentPortalProps {
  reports: RoadReport[];
  departments: Department[];
  teams: MaintenanceTeam[];
  roadHealth: RoadHealthRecord[];
  slaHours: number;
  activeTab?: GovTab;
  onTabChange?: (tab: GovTab) => void;
  onSelectReport: (report: RoadReport) => void;
  onRunEscalationSweep: () => Promise<number>;
  onQuickAssignTeam: (report: RoadReport, teamId: string) => Promise<void>;
  onHumanVerifyAI: (report: RoadReport) => Promise<void>;
}

const COLORS = ['#DC2626', '#FA5D19', '#D97706', '#0A844E', '#030303', '#696969'];

export function GovernmentPortal({
  reports,
  departments,
  teams,
  roadHealth,
  slaHours,
  activeTab,
  onTabChange,
  onSelectReport,
  onRunEscalationSweep,
  onQuickAssignTeam,
  onHumanVerifyAI,
}: GovernmentPortalProps) {
  const [internalTab, setInternalTab] = useState<GovTab>('overview');
  const tab = activeTab ?? internalTab;
  const setTab = (next: GovTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [wardFilter, setWardFilter] = useState('ALL');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [sevFilter, setSevFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [escalationMsg, setEscalationMsg] = useState<string | null>(null);

  // Weather state
  const [weather, setWeather] = useState<WeatherMonitorResponse | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  // Route optimizer state
  const [routeResult, setRouteResult] = useState<OptimizedRouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  // Authorized dashcam opt-in consent state
  const [dashcamAuthorized, setDashcamAuthorized] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  useEffect(() => {
    setWeatherLoading(true);
    fetch('/api/weather/bengaluru')
      .then((r) => r.json())
      .then((d: WeatherMonitorResponse) => setWeather(d))
      .catch(() => {})
      .finally(() => setWeatherLoading(false));
  }, []);

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (wardFilter !== 'ALL' && r.ward !== wardFilter) return false;
      if (deptFilter !== 'ALL' && r.departmentId !== deptFilter) return false;
      if (sevFilter !== 'ALL' && r.severity !== sevFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      return true;
    });
  }, [reports, wardFilter, deptFilter, sevFilter, statusFilter]);

  const kpis = useMemo(() => {
    const total = filteredReports.length;
    const pending = filteredReports.filter((r) =>
      ['Submitted', 'AI Analysis Pending', 'Under Verification', 'Verified'].includes(r.status),
    ).length;
    const critical = filteredReports.filter((r) => r.severity === 'CRITICAL').length;
    const inProgress = filteredReports.filter((r) => ['Assigned', 'Repair In Progress'].includes(r.status)).length;
    const completed = filteredReports.filter((r) =>
      ['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status),
    ).length;

    const estCost = filteredReports.reduce(
      (sum, r) => sum + (r.repairCostInr ?? r.aiAnalysis?.estimatedRepairCostInr ?? 15000),
      0,
    );

    const resolutionHoursList = filteredReports
      .filter((r) => r.resolvedAt)
      .map((r) => Math.max(1, (new Date(r.resolvedAt!).getTime() - new Date(r.createdAt).getTime()) / 3600000));
    const avgResolutionHours =
      resolutionHoursList.length > 0
        ? Math.round(resolutionHoursList.reduce((a, b) => a + b, 0) / resolutionHoursList.length)
        : 34;

    return { total, pending, critical, inProgress, completed, estCost, avgResolutionHours };
  }, [filteredReports]);

  // Analytics datasets computed dynamically from reports
  const severityChart = useMemo(() => {
    const counts: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    filteredReports.forEach((r) => {
      counts[r.severity] = (counts[r.severity] || 0) + 1;
    });
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [filteredReports]);

  const categoryChart = useMemo(() => {
    const counts: Record<string, number> = {};
    filteredReports.forEach((r) => {
      counts[r.damageType] = (counts[r.damageType] || 0) + 1;
    });
    return Object.entries(counts).map(([category, count]) => ({ category, count }));
  }, [filteredReports]);

  const deptPerformanceChart = useMemo(() => {
    return departments.map((d) => {
      const deptRpts = filteredReports.filter((r) => r.departmentId === d.id);
      const resolved = deptRpts.filter((r) => ['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status)).length;
      const open = deptRpts.length - resolved;
      return {
        name: d.departmentName.replace('BBMP ', '').slice(0, 18),
        open,
        resolved,
      };
    });
  }, [departments, filteredReports]);

  const timelineChart = useMemo(() => {
    const buckets: Record<string, { date: string; reports: number; costLakhs: number }> = {};
    [...filteredReports]
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .forEach((r) => {
        const day = new Date(r.createdAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
        if (!buckets[day]) buckets[day] = { date: day, reports: 0, costLakhs: 0 };
        buckets[day].reports += 1;
        buckets[day].costLakhs = Number(
          (buckets[day].costLakhs + (r.repairCostInr ?? r.aiAnalysis?.estimatedRepairCostInr ?? 15000) / 100000).toFixed(2),
        );
      });
    return Object.values(buckets);
  }, [filteredReports]);

  const handleOptimizeRoute = async () => {
    const openTarget = filteredReports
      .filter((r) => !['Closed', 'Rejected', 'Resolved'].includes(r.status))
      .sort((a, b) => b.priorityScore - a.priorityScore)
      .slice(0, 6);
    if (openTarget.length === 0) return;

    setRouteLoading(true);
    try {
      const res = await fetch('/api/routes/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startLat: 12.9716,
          startLng: 77.5946,
          reports: openTarget,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as OptimizedRouteResponse;
        setRouteResult(data);
      }
    } finally {
      setRouteLoading(false);
    }
  };

  const handleExportCSV = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const res = await fetch('/api/analytics/export-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reports: filteredReports }),
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'roadvision-bengaluru-reports.csv';
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingCsv(false);
    }
  };

  const handleEscalationCheck = async () => {
    if (escalating) return;
    setEscalating(true);
    try {
      const count = await onRunEscalationSweep();
      setEscalationMsg(
        count > 0
          ? `Escalated ${count} overdue critical report(s) exceeding the ${slaHours}h SLA.`
          : `All critical issues are within the ${slaHours}h SLA or already escalated.`,
      );
    } finally {
      setEscalating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Government Navigation Tabs + Export */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4 bg-white border border-black/15 rounded-[12px] p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'overview', label: 'Command Overview' },
            { id: 'complaints', label: 'Complaint Management' },
            { id: 'gis-routes', label: 'GIS & Route Optimizer' },
            { id: 'ai-center', label: 'AI Analysis Center' },
            { id: 'predictive', label: 'Predictive & Weather' },
            { id: 'analytics', label: 'Analytics & Exports' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as GovTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-[6px] transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-[#030303] text-[#72E3AD]'
                  : 'text-[#696969] hover:bg-black/5 hover:text-[#030303]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={escalating}
            onClick={handleEscalationCheck}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#991B1B] bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[6px] hover:bg-[#FEE2E2] whitespace-nowrap transition-colors disabled:opacity-60"
          >
            {escalating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#DC2626]" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-[#DC2626]" />
            )}
            {escalating ? 'Checking SLA...' : 'Check SLA Escalations'}
          </button>
          <button
            type="button"
            disabled={exportingCsv}
            onClick={handleExportCSV}
            className="rv-btn-outline inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap disabled:opacity-60"
          >
            {exportingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {exportingCsv ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {escalationMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="p-3 bg-[#FFFBEB] border border-[#D97706]/30 rounded-[8px] text-xs text-[#92400E] flex items-center justify-between"
          >
            <span>{escalationMsg}</span>
            <button type="button" onClick={() => setEscalationMsg(null)} className="underline font-medium">
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Filters */}
      <div className="no-print grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-black/15 rounded-[12px] p-3">
        <select
          value={wardFilter}
          onChange={(e) => setWardFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
        >
          <option value="ALL">All Wards (Entire Bengaluru)</option>
          {ALL_BENGALURU_WARDS.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>

        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
        >
          <option value="ALL">All Departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.departmentName}
            </option>
          ))}
        </select>

        <select
          value={sevFilter}
          onChange={(e) => setSevFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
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
          className="px-3 py-1.5 text-xs bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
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

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Total Complaints</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#030303] mt-1">
            <CountUpNumber value={kpis.total} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Pending Review</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#B45309] mt-1">
            <CountUpNumber value={kpis.pending} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Critical Priority</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#DC2626] mt-1">
            <CountUpNumber value={kpis.critical} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Repairs Active</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#FA5D19] mt-1">
            <CountUpNumber value={kpis.inProgress} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Avg. Resolution</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#030303] mt-1">
            <CountUpNumber value={kpis.avgResolutionHours} suffix="h" />
          </p>
        </div>
        <div className="bg-[#030303] border border-black rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#A3A3A3]">Est. Expenditure</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#72E3AD] mt-1">
            <CountUpNumber value={kpis.estCost / 100000} decimals={2} prefix="₹" suffix="L" />
          </p>
        </div>
      </div>

      {/* OVERVIEW */}
      <AnimatePresence mode="wait">
      {tab === 'overview' && (
        <motion.div
          key="overview"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-5"
        >
          <div className="lg:col-span-7 space-y-3">
            <h3 className="font-display text-base font-medium text-[#030303]">Jurisdiction GIS Damage Monitor</h3>
            <InteractiveGISMap
              reports={filteredReports}
              teams={teams}
              onSelectReport={onSelectReport}
              heightClass="h-[440px]"
            />
          </div>

          <div className="lg:col-span-5 bg-white border border-black/15 rounded-[12px] p-5 space-y-4">
            <h3 className="font-display text-base font-medium text-[#030303]">Priority Dispatch Queue</h3>
            <div className="divide-y divide-black/10">
              {[...filteredReports]
                .sort((a, b) => b.priorityScore - a.priorityScore)
                .slice(0, 6)
                .map((r) => (
                  <div key={r.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => onSelectReport(r)} className="text-left group">
                        <p className="text-sm font-medium text-[#030303] group-hover:text-[#0A844E] transition-colors">
                          <span className="font-mono text-xs">{r.complaintId}</span> · {r.damageType}
                        </p>
                        <p className="text-xs text-[#696969]">
                          {r.ward} · {r.severity} · {r.status}
                        </p>
                      </button>
                      <span className="font-mono text-sm font-semibold text-[#0A844E] tabular-nums">
                        {r.priorityScore}/100
                      </span>
                    </div>
                    {!r.assignedTeamId && !['Closed', 'Rejected', 'Resolved'].includes(r.status) && (
                      <div className="flex items-center gap-2">
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) onQuickAssignTeam(r, e.target.value);
                          }}
                          className="flex-1 px-2.5 py-1.5 text-xs border border-black/16 rounded-[6px] bg-[#FDFDFD] text-[#030303]"
                        >
                          <option value="">Assign maintenance squad...</option>
                          {teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.teamName} ({t.availability})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </div>
        </motion.div>
      )}

      {/* COMPLAINT MANAGEMENT */}
      {tab === 'complaints' && (
        <motion.div
          key="complaints"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <h3 className="font-display text-base font-medium text-[#030303]">
            Municipal Complaint Queue ({filteredReports.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-black/15 text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
                  <th className="py-2.5 pr-4 font-medium">Complaint ID</th>
                  <th className="py-2.5 pr-4 font-medium">Location &amp; Category</th>
                  <th className="py-2.5 pr-4 font-medium">Severity</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Priority</th>
                  <th className="py-2.5 pr-4 font-medium">Department / Crew</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 font-medium text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/10">
                {filteredReports.map((r) => (
                  <tr key={r.id} className="rv-row-interactive hover:bg-[#FDFDFD]">
                    <td className="py-3 pr-4 font-mono text-xs font-medium text-[#030303] whitespace-nowrap">
                      {r.complaintId}
                      {r.escalated && (
                        <span className="block text-[10px] text-[#DC2626] font-semibold">SLA ESCALATED</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#030303]">{r.damageType}</p>
                      <p className="text-xs text-[#696969]">
                        {r.ward} · {r.address}
                      </p>
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono font-semibold text-[#030303]">{r.severity}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#0A844E]">
                      {r.priorityScore}
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#464646]">
                      <p>{r.departmentName || 'Unassigned'}</p>
                      <p className="text-[#696969]">{r.assignedTeamName || 'No crew assigned'}</p>
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#464646]">{r.status}</td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectReport(r)}
                        className="rv-btn-mint px-3 py-1.5 text-xs font-medium"
                      >
                        Review / Dispatch
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* GIS & SMART INSPECTION ROUTE OPTIMIZER */}
      {tab === 'gis-routes' && (
        <motion.div
          key="gis-routes"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="space-y-6"
        >
          <div className="bg-white border border-black/15 rounded-[12px] p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-medium text-[#030303]">
                Smart Inspection Route Optimization
              </h3>
              <p className="text-xs text-[#696969] mt-0.5">
                Generates priority-weighted shortest dispatch path from Bengaluru Central for top open damage sites.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOptimizeRoute}
              disabled={routeLoading}
              className="rv-btn-mint inline-flex items-center gap-2 px-4 py-2 text-xs font-medium"
            >
              <Route className="w-4 h-4" />
              {routeLoading ? 'Computing Optimal Sequence...' : 'Generate Optimal Inspection Route'}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8">
              <InteractiveGISMap
                reports={filteredReports}
                teams={teams}
                optimizedRoute={routeResult}
                onSelectReport={onSelectReport}
                heightClass="h-[480px]"
              />
            </div>
            <div className="lg:col-span-4 bg-white border border-black/15 rounded-[12px] p-5 space-y-4">
              <h4 className="font-display text-sm font-medium text-[#030303]">Optimized Inspection Sequence</h4>
              {!routeResult ? (
                <p className="text-xs text-[#696969]">
                  Click "Generate Optimal Inspection Route" to compute travel distances and stop order.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 bg-[#72E3AD]/15 border border-[#0A844E]/30 rounded-[8px] text-xs">
                    <span className="font-medium text-[#030303]">Total Route</span>
                    <span className="font-mono font-semibold text-[#0A844E] tabular-nums">
                      {routeResult.totalDistanceKm} km · ~{routeResult.estimatedTotalMinutes} min
                    </span>
                  </div>
                  <div className="divide-y divide-black/10">
                    {routeResult.stops.map((s) => (
                      <div key={s.reportId} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                        <div>
                          <p className="font-medium text-[#030303]">
                            <span className="font-mono text-[#0A844E] mr-1.5">#{s.order}</span>
                            <span className="font-mono">{s.complaintId}</span> ({s.ward})
                          </p>
                          <p className="text-[#696969] mt-0.5">{s.address}</p>
                        </div>
                        <div className="text-right font-mono tabular-nums text-[#464646] shrink-0">
                          <p>{s.legDistanceKm} km</p>
                          <p>P{s.priorityScore}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}

      {/* AI ANALYSIS CENTER */}
      {tab === 'ai-center' && (
        <motion.div
          key="ai-center"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="space-y-6"
        >
          <div className="bg-white border border-black/15 rounded-[12px] p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-medium text-[#030303]">
                AI Computer Vision Verification Queue
              </h3>
              <p className="text-xs text-[#696969] mt-0.5">
                AI detections are advisory recommendations requiring authorized engineering sign-off.
              </p>
            </div>
            <span className="text-xs font-mono text-[#464646]">
              <ScanLine className="w-4 h-4 inline mr-1.5 text-[#0A844E]" />
              Active Pipeline: gemini-4-hydrogen
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredReports
              .filter((r) => r.aiAnalysis)
              .map((r) => (
                <div key={r.id} className="bg-white border border-black/15 rounded-[12px] p-5 space-y-4 rv-card-interactive">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-mono text-[#696969]">
                        {r.complaintId} · {r.ward}
                      </p>
                      <h4 className="font-display text-sm font-medium text-[#030303]">
                        {r.aiAnalysis?.detectedDamageType} ({r.aiAnalysis?.severity})
                      </h4>
                    </div>
                    <span className="text-xs font-mono font-semibold text-[#0A844E] tabular-nums">
                      {Math.round(r.aiAnalysis?.confidenceScore || 0)}% conf.
                    </span>
                  </div>

                  <AIBoundingBoxViewer
                    imageUrl={r.mediaUrls[0]}
                    boxes={r.aiAnalysis?.boundingBoxes || []}
                    alt={r.damageType}
                  />

                  <p className="text-xs text-[#464646] leading-relaxed">{r.aiAnalysis?.aiDescription}</p>

                  <div className="flex items-center justify-between pt-3 border-t border-black/10 text-xs">
                    <span className="font-mono text-[#696969]">
                      {r.aiAnalysis?.humanVerified ? 'Human Verified' : 'Awaiting Engineer Verification'}
                    </span>
                    <div className="flex gap-2">
                      {!r.aiAnalysis?.humanVerified && (
                        <button
                          type="button"
                          disabled={verifyingId === r.id}
                          onClick={async () => {
                            if (verifyingId) return;
                            setVerifyingId(r.id);
                            try {
                              await onHumanVerifyAI(r);
                            } finally {
                              setVerifyingId(null);
                            }
                          }}
                          className="rv-btn-mint inline-flex items-center gap-1.5 px-3 py-1.5 font-medium disabled:opacity-55"
                        >
                          {verifyingId === r.id && <Loader2 className="w-3 h-3 animate-spin" />}
                          {verifyingId === r.id ? 'Verifying...' : 'Verify AI Output'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectReport(r)}
                        className="rv-btn-outline px-3 py-1.5 font-medium"
                      >
                        Open Ticket
                      </button>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </motion.div>
      )}

      {/* PREDICTIVE MAINTENANCE & WEATHER-AWARE MONITORING */}
      {tab === 'predictive' && (
        <motion.div
          key="predictive"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="space-y-6"
        >
          {/* Weather-Aware Monitoring */}
          <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <CloudRain className="w-5 h-5 text-[#0A844E]" />
                <div>
                  <h3 className="font-display text-base font-medium text-[#030303]">
                    Weather-Aware Road Monitoring — Bengaluru
                  </h3>
                  <p className="text-xs text-[#696969]">
                    {weather
                      ? `${weather.conditionLabel} · ${weather.temperatureC}°C · Wind ${weather.windSpeedKmh} km/h · ${
                          weather.isLiveApi ? 'Live Open-Meteo Feed' : 'Cached Telemetry Mode'
                        }`
                      : weatherLoading
                        ? 'Fetching meteorological telemetry...'
                        : 'Meteorological feed'}
                  </p>
                </div>
              </div>
            </div>

            {weather && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {weather.wardRisks.map((w) => (
                  <div key={w.ward} className="p-3.5 border border-black/15 rounded-[8px] space-y-1.5 bg-[#FDFDFD] rv-card-interactive">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-[#030303]">{w.ward}</span>
                      <span
                        className={`text-xs font-mono font-semibold ${
                          w.waterloggingRisk === 'CRITICAL'
                            ? 'text-[#DC2626]'
                            : w.waterloggingRisk === 'HIGH'
                              ? 'text-[#FA5D19]'
                              : w.waterloggingRisk === 'MODERATE'
                                ? 'text-[#B45309]'
                                : 'text-[#0A844E]'
                        }`}
                      >
                        {w.waterloggingRisk}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[#464646] tabular-nums">
                      Est. Rain {w.rainfallMm} mm · {w.precipProbability}% prob.
                    </p>
                    <p className="text-xs text-[#696969]">{w.advisory}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Predictive Road Deterioration Table */}
          <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-medium text-[#030303]">
                  Predictive Road Maintenance &amp; Health Forecasts
                </h3>
                <p className="text-xs text-[#696969] mt-0.5">
                  Forecasts combine historical cracking frequency, traffic stress, and monsoon drainage factors (distinct from confirmed reports).
                </p>
              </div>
              <Sparkles className="w-5 h-5 text-[#0A844E]" />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-black/15 text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
                    <th className="py-2.5 pr-4 font-medium">Road Segment</th>
                    <th className="py-2.5 pr-4 font-medium">Ward</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Health Score</th>
                    <th className="py-2.5 pr-4 font-medium">Deterioration Risk</th>
                    <th className="py-2.5 pr-4 font-medium">Inspect By</th>
                    <th className="py-2.5 font-medium">Recommended Preventive Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {roadHealth.map((seg) => (
                    <tr key={seg.segmentId} className="hover:bg-[#FDFDFD]">
                      <td className="py-3 pr-4 font-medium text-[#030303]">
                        {seg.roadName}
                        <span className="block text-[11px] font-mono text-[#696969]">
                          {seg.isPrediction ? 'PREDICTIVE MODEL FORECAST' : 'CONFIRMED CORRIDOR AUDIT'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-[#464646]">{seg.ward}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#030303]">
                        {seg.healthScore}/100
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono font-semibold">
                        <span
                          className={
                            seg.deteriorationRisk === 'SEVERE'
                              ? 'text-[#DC2626]'
                              : seg.deteriorationRisk === 'HIGH'
                                ? 'text-[#FA5D19]'
                                : seg.deteriorationRisk === 'MODERATE'
                                  ? 'text-[#B45309]'
                                  : 'text-[#0A844E]'
                          }
                        >
                          {seg.deteriorationRisk}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs tabular-nums text-[#464646]">
                        {seg.recommendedInspectionDate}
                      </td>
                      <td className="py-3 text-xs text-[#696969] max-w-md">{seg.recommendedAction}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Authorized Vehicle Dashcam Discovery Module */}
          <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Video className="w-5 h-5 text-[#030303]" />
                <div>
                  <h3 className="font-display text-base font-medium text-[#030303]">
                    Authorized Municipal Dashcam Road Discovery
                  </h3>
                  <p className="text-xs text-[#696969]">
                    Privacy-controlled ingestion for authorized BMTC / municipal inspection vehicles only. Private cameras remain excluded.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDashcamAuthorized((v) => !v)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-[6px] border transition-colors ${
                  dashcamAuthorized
                    ? 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/35'
                    : 'rv-btn-mint'
                }`}
              >
                {dashcamAuthorized ? 'Fleet Telemetry Authorized' : 'Authorize Municipal Fleet Feed'}
              </button>
            </div>

            {dashcamAuthorized ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                {[
                  {
                    bus: 'BMTC-EV-500D #KA01F-8821',
                    corridor: 'Outer Ring Rd · Bellandur Gate',
                    finding: 'Transverse crack cluster detected (87% conf.)',
                  },
                  {
                    bus: 'BBMP-SURVEY-VAN #KA03G-1140',
                    corridor: 'Whitefield · Hoodi Circle',
                    finding: 'Edge spalling along bus bay (91% conf.)',
                  },
                  {
                    bus: 'BMTC-VAYU-335E #KA57F-4022',
                    corridor: 'Indiranagar · Domlur Flyover',
                    finding: 'No critical defects detected (Health 86/100)',
                  },
                ].map((feed) => (
                  <div key={feed.bus} className="p-3.5 border border-black/15 rounded-[8px] bg-[#FDFDFD] text-xs space-y-1">
                    <p className="font-mono font-semibold text-[#030303]">{feed.bus}</p>
                    <p className="text-[#464646] flex items-center gap-1">
                      <Navigation className="w-3 h-3" /> {feed.corridor}
                    </p>
                    <p className="text-[#0A844E] font-medium">{feed.finding}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[8px] text-xs text-[#464646] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
                Explicit authorization required before processing GPS-tagged municipal fleet dashcam frames.
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* ANALYTICS & EXPORTS */}
      {tab === 'analytics' && (
        <motion.div
          key="analytics"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="space-y-6"
        >
          <div className="no-print flex flex-wrap items-center justify-between gap-4 bg-white border border-black/15 rounded-[12px] p-5">
            <div>
              <h3 className="font-display text-base font-medium text-[#030303]">Executive Infrastructure Analytics</h3>
              <p className="text-xs text-[#696969]">
                Real-time aggregations computed from active filtered records.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleExportCSV}
                className="rv-btn-outline inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                CSV / Excel Dataset
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="rv-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
              >
                <FileText className="w-3.5 h-3.5" />
                Print / Export PDF Report
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-black/15 rounded-[12px] p-5">
              <h4 className="font-display text-sm font-medium text-[#030303] mb-4">
                Reports &amp; Estimated Expenditure (INR Lakhs)
              </h4>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timelineChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(3,3,3,0.1)" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#696969' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#696969' }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="reports" name="Reports" stroke="#0A844E" fill="#72E3AD" fillOpacity={0.35} />
                    <Area type="monotone" dataKey="costLakhs" name="Cost (INR Lakhs)" stroke="#030303" fill="#030303" fillOpacity={0.08} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-black/15 rounded-[12px] p-5">
              <h4 className="font-display text-sm font-medium text-[#030303] mb-4">
                Department Resolution Performance
              </h4>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={deptPerformanceChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(3,3,3,0.1)" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#696969' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#696969' }} />
                    <Tooltip />
                    <Bar dataKey="open" name="Active" fill="#FA5D19" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="resolved" name="Resolved" fill="#0A844E" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-black/15 rounded-[12px] p-5">
              <h4 className="font-display text-sm font-medium text-[#030303] mb-4">
                Damage Distribution by Category
              </h4>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryChart} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(3,3,3,0.1)" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#696969' }} />
                    <YAxis dataKey="category" type="category" width={125} tick={{ fontSize: 11, fill: '#464646' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Complaints" fill="#030303" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-black/15 rounded-[12px] p-5">
              <h4 className="font-display text-sm font-medium text-[#030303] mb-4">Severity Distribution</h4>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={severityChart} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={88} label>
                      {severityChart.map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

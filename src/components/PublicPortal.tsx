import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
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
import { ArrowRight, Check, MapPin, ShieldCheck } from 'lucide-react';
import { BengaluruConditionMonitor } from './BengaluruConditionMonitor';
import { InteractiveGISMap } from './InteractiveGISMap';
import { CountUpNumber, RV_EASE, SmoothImage } from './MotionPrimitives';
import { RoleLoginPages } from './RoleLoginPages';
import { IMG_HERO_ROAD } from '../data/bengaluruSeed';
import type {
  MaintenanceTeam,
  RoadHealthRecord,
  RoadReport,
  UserProfile,
  UserRole,
} from '../types/roadvision';

interface PublicPortalProps {
  activeSection: 'home' | 'about' | 'how-it-works' | 'map' | 'stats' | 'road-monitor' | 'auth';
  onNavigate: (sec: PublicPortalProps['activeSection']) => void;
  reports: RoadReport[];
  teams: MaintenanceTeam[];
  roadHealth: RoadHealthRecord[];
  onSelectReport: (report: RoadReport) => void;
  selectedLoginRole: UserRole | null;
  onSelectLoginRole: (role: UserRole | null) => void;
  onSignInForRole: (role: UserRole) => Promise<void>;
  onSwitchAccount: () => Promise<void>;
  onOpenAssignedPortal: () => void;
  signedInMismatchUser: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
}

const CHART_COLORS = ['#030303', '#3FCF8E', '#FA5D19', '#0A844E', '#464646', '#696969'];

const DIGIT_BITMAPS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
  '%': ['101', '001', '010', '100', '101'],
};

function DotMatrixNumeral({ value, rawCount, label }: { value: string; rawCount: number; label: string }) {
  const chars = value.split('');
  return (
    <div
      className="rv-dot-field rv-card-interactive border border-black/15 rounded-[12px] p-6 sm:p-8 flex flex-col items-end justify-between gap-4 bg-white"
      aria-label={`${value} ${label}`}
    >
      <div className="flex items-center gap-3 sm:gap-4" aria-hidden="true">
        {chars.map((ch, charIdx) => {
          const rows = DIGIT_BITMAPS[ch] || DIGIT_BITMAPS['0'];
          return (
            <div key={`${ch}-${charIdx}`} className="grid grid-cols-3 gap-1.5">
              {rows.flatMap((rowStr, rIdx) =>
                rowStr.split('').map((cell, cIdx) => (
                  <span
                    key={`${rIdx}-${cIdx}`}
                    className={`w-2.5 h-2.5 sm:w-3 sm:h-3 block transition-transform duration-200 ${
                      cell === '1'
                        ? 'bg-[#72E3AD] border border-[#0A844E]/40 hover:scale-110'
                        : 'bg-[#030303]/6'
                    }`}
                  />
                )),
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs font-mono text-[#464646] text-right">
        <span className="font-semibold text-[#030303] tabular-nums">
          <CountUpNumber value={rawCount} />
        </span>{' '}
        · {label}
      </p>
    </div>
  );
}

export function PublicPortal({
  activeSection,
  onNavigate,
  reports,
  teams,
  roadHealth,
  onSelectReport,
  selectedLoginRole,
  onSelectLoginRole,
  onSignInForRole,
  onSwitchAccount,
  onOpenAssignedPortal,
  signedInMismatchUser,
  authLoading,
  authError,
}: PublicPortalProps) {
  const [heroImgError, setHeroImgError] = useState(false);
  const [panelTab, setPanelTab] = useState<'map' | 'telemetry' | 'monitor'>('map');

  const metrics = useMemo(() => {
    const total = reports.length;
    const critical = reports.filter((r) => r.severity === 'CRITICAL').length;
    const resolved = reports.filter((r) =>
      ['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status),
    ).length;
    const avgSafety =
      roadHealth.length > 0
        ? Math.round(roadHealth.reduce((s, r) => s + r.safetyScore, 0) / roadHealth.length)
        : 72;
    const wardsCount = new Set(reports.map((r) => r.ward)).size;
    return { total, critical, resolved, avgSafety, wardsCount };
  }, [reports, roadHealth]);

  const byDamageType = useMemo(() => {
    const counts: Record<string, number> = {};
    reports.forEach((r) => {
      counts[r.damageType] = (counts[r.damageType] || 0) + 1;
    });
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [reports]);

  const byWard = useMemo(() => {
    const counts: Record<string, { ward: string; open: number; resolved: number }> = {};
    reports.forEach((r) => {
      if (!counts[r.ward]) counts[r.ward] = { ward: r.ward, open: 0, resolved: 0 };
      if (['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status)) {
        counts[r.ward].resolved += 1;
      } else {
        counts[r.ward].open += 1;
      }
    });
    return Object.values(counts);
  }, [reports]);

  return (
    <div className="space-y-20 pb-20">
      {/* HOME / PAPER-WHITE TECHNICAL MINT OVERVIEW */}
      {activeSection === 'home' && (
        <>
          {/* Two-Column Editorial Hero */}
          <section className="pt-4 sm:pt-8 space-y-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-end">
              <div className="lg:col-span-7 space-y-6">
                <h1
                  className="font-display font-medium tracking-tight text-[#030303] text-[36px] sm:text-[46px] leading-[1.04]"
                  style={{ textWrap: 'balance' }}
                >
                  Inspect every urban road
                  <span className="block text-[#15B674]">Coordinate rapid repair</span>
                </h1>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectLoginRole('citizen');
                      onNavigate('auth');
                    }}
                    className="rv-btn-mint inline-flex items-center gap-2 h-[38px] px-4 text-sm font-display font-medium whitespace-nowrap shrink-0"
                  >
                    <span>Report a Road Issue</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('map')}
                    className="rv-btn-outline inline-flex items-center gap-2 h-[38px] px-4 text-sm font-display font-medium whitespace-nowrap shrink-0"
                  >
                    <MapPin className="w-4 h-4" />
                    <span>Explore GIS Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('road-monitor')}
                    className="rv-btn-outline inline-flex items-center gap-2 h-[38px] px-4 text-sm font-display font-medium whitespace-nowrap shrink-0"
                  >
                    <span>Condition Monitor</span>
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                <p className="text-[16px] text-[#696969] leading-[1.5]">
                  RoadVision AI connects commuters, BBMP engineers, and field patch squads through multimodal computer vision detection, geospatial priority scoring, and street-level before-and-after verification.
                </p>
                <p className="text-xs font-mono text-[#464646]">
                  GET /api/monitor/streets · <CountUpNumber value={metrics.total} /> active reports ·{' '}
                  <CountUpNumber value={metrics.avgSafety} />/100 safety index
                </p>
              </div>
            </div>

            {/* 12-Column Asymmetric Bento Feature Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Lead Card (~50% width / col-span-6) */}
              <div className="lg:col-span-6 bg-white border border-black/15 rounded-[12px] p-6 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center rv-card-interactive">
                <div className="sm:col-span-7 space-y-4">
                  <p className="text-xs font-mono text-[#0A844E]">01 · Vision Detection</p>
                  <h2 className="text-[18px] font-display font-semibold text-[#030303] leading-snug">
                    Automated surface defect localization
                  </h2>
                  <p className="text-sm text-[#696969] leading-relaxed">
                    Every uploaded photo or video frame is evaluated for potholes, longitudinal cracks, and monsoon waterlogging.
                  </p>
                  <ul className="space-y-1.5 text-xs text-[#464646]">
                    {[
                      'Normalized bounding-box coordinates',
                      'Advisory severity & INR cost estimate',
                      '180m duplicate report clustering',
                    ].map((line) => (
                      <li key={line} className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#0A844E] shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="sm:col-span-5">
                  <div className="border border-black/15 rounded-[8px] overflow-hidden bg-[#FDFDFD] aspect-[4/3]">
                    {!heroImgError ? (
                      <SmoothImage
                        src={IMG_HERO_ROAD}
                        alt="Bengaluru arterial road corridor inspection preview"
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImgError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center p-4 text-xs font-mono text-[#696969]">
                        Bengaluru Road Corridor
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Card 2 (col-span-3) */}
              <div className="lg:col-span-3 bg-white border border-black/15 rounded-[12px] p-6 flex flex-col justify-between space-y-4 rv-card-interactive">
                <div className="space-y-2.5">
                  <p className="text-xs font-mono text-[#0A844E]">02 · Priority Engine</p>
                  <h2 className="text-[16px] font-display font-semibold text-[#030303]">
                    Weighted dispatch scoring
                  </h2>
                  <p className="text-sm text-[#696969] leading-relaxed">
                    Combines hospital/school proximity, live rainfall, and citizen confirmations into an auditable 0–100 score.
                  </p>
                </div>
                <div className="pt-3 border-t border-black/10 flex items-center justify-between text-xs font-mono">
                  <span className="text-[#696969]">Critical alerts</span>
                  <span className="font-semibold text-[#030303] tabular-nums">
                    <CountUpNumber value={metrics.critical} /> active
                  </span>
                </div>
              </div>

              {/* Card 3 (col-span-3) */}
              <div className="lg:col-span-3 bg-white border border-black/15 rounded-[12px] p-6 flex flex-col justify-between space-y-4 rv-card-interactive">
                <div className="space-y-2.5">
                  <p className="text-xs font-mono text-[#0A844E]">03 · Street Verification</p>
                  <h2 className="text-[16px] font-display font-semibold text-[#030303]">
                    Before &amp; after evidence
                  </h2>
                  <p className="text-sm text-[#696969] leading-relaxed">
                    Matches road-only geotagged street captures and crew uploads with official approval and citizen sign-off.
                  </p>
                </div>
                <div className="pt-3 border-t border-black/10 flex items-center justify-between text-xs font-mono">
                  <span className="text-[#696969]">Verified repairs</span>
                  <span className="font-semibold text-[#0A844E] tabular-nums">
                    <CountUpNumber value={metrics.resolved} /> closed
                  </span>
                </div>
              </div>
            </div>

            {/* 4-Up Editorial Workflow Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  num: '01',
                  title: 'Citizen & Voice Capture',
                  body: 'Geo-tagged photos, video frames, and multilingual voice transcripts enter the municipal queue.',
                },
                {
                  num: '02',
                  title: 'Vision Defect Audit',
                  body: 'Computer vision categorizes potholes, surface wear, and edge collapse with bounding boxes.',
                },
                {
                  num: '03',
                  title: 'Squad Dispatch & Routes',
                  body: 'Officials override priority scores if needed and assign field maintenance squads along optimal paths.',
                },
                {
                  num: '04',
                  title: 'Citizen Verification',
                  body: 'Post-repair photos undergo comparison checks, official acceptance, and community feedback.',
                },
              ].map((step) => (
                <div key={step.num} className="bg-white border border-black/15 rounded-[12px] p-5 space-y-2 rv-card-interactive">
                  <p className="text-xs font-mono font-semibold text-[#0A844E]">{step.num}.</p>
                  <h3 className="text-[16px] font-display font-semibold text-[#030303]">{step.title}</h3>
                  <p className="text-sm text-[#696969] leading-relaxed">{step.body}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Full-Width Tabbed Interactive Dashboard Panel (0px radius, 0px outer padding) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-[#0A844E]">LIVE INFRASTRUCTURE CONSOLE</p>
                <h2 className="text-2xl sm:text-3xl font-display font-medium tracking-tight text-[#030303] mt-1">
                  Inspect live Bengaluru telemetry
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(panelTab === 'telemetry' ? 'stats' : panelTab === 'monitor' ? 'road-monitor' : 'map')}
                className="text-xs font-display font-semibold text-[#030303] hover:text-[#0A844E] inline-flex items-center gap-1"
              >
                <span>Open full workspace</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="border border-black/20 bg-white rounded-none p-0 overflow-hidden">
              <div className="grid grid-cols-3 border-b border-black/15 bg-[#FDFDFD]">
                {[
                  { id: 'map' as const, label: 'Interactive GIS Map' },
                  { id: 'telemetry' as const, label: 'Ward Telemetry & Charts' },
                  { id: 'monitor' as const, label: 'Condition Monitor Preview' },
                ].map((tabItem) => (
                  <button
                    key={tabItem.id}
                    type="button"
                    onClick={() => setPanelTab(tabItem.id)}
                    className={`relative h-[60px] px-4 text-xs sm:text-sm font-display font-medium rounded-none transition-colors whitespace-nowrap truncate ${
                      panelTab === tabItem.id
                        ? 'text-[#030303] bg-white'
                        : 'text-[#696969] hover:bg-white/60 hover:text-[#464646]'
                    }`}
                  >
                    {tabItem.label}
                    {panelTab === tabItem.id && (
                      <motion.span
                        layoutId="rv-public-console-tab"
                        transition={{ duration: 0.22, ease: RV_EASE }}
                        className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#3FCF8E]"
                      />
                    )}
                  </button>
                ))}
              </div>

              <AnimatePresence mode="wait">
                {panelTab === 'map' && (
                  <motion.div
                    key="map"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16, ease: RV_EASE }}
                    className="p-0"
                  >
                    <InteractiveGISMap
                      reports={reports}
                      teams={teams}
                      onSelectReport={onSelectReport}
                      heightClass="h-[460px]"
                    />
                  </motion.div>
                )}

                {panelTab === 'telemetry' && (
                  <motion.div
                    key="telemetry"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: RV_EASE }}
                    className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6"
                  >
                    <div>
                      <h3 className="text-sm font-display font-semibold text-[#030303] mb-4">
                        Open vs. Resolved Complaints by Ward
                      </h3>
                      <div className="h-72">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={byWard}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                            <XAxis dataKey="ward" tick={{ fontSize: 11, fill: '#464646' }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#464646' }} />
                            <Tooltip />
                            <Bar dataKey="open" name="Open / In Progress" fill="#030303" radius={[2, 2, 0, 0]} />
                            <Bar dataKey="resolved" name="Resolved / Closed" fill="#3FCF8E" radius={[2, 2, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                    <div>
                      <h3 className="text-sm font-display font-semibold text-[#030303] mb-4">
                        Damage Distribution by Category
                      </h3>
                      <div className="h-72">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={byDamageType} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={95} label>
                              {byDamageType.map((_, idx) => (
                                <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </motion.div>
                )}

                {panelTab === 'monitor' && (
                  <motion.div
                    key="monitor"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: RV_EASE }}
                    className="p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <p className="text-sm text-[#696969]">
                        Inspect verified street-level before and after imagery, road approval controls, and community work feedback across Bengaluru corridors.
                      </p>
                      <button
                        type="button"
                        onClick={() => onNavigate('road-monitor')}
                        className="rv-btn-mint h-[34px] px-3.5 text-xs font-display font-semibold shrink-0"
                      >
                        Launch Full Street Monitor
                      </button>
                    </div>
                    <div className="overflow-x-auto border-t border-black/10 pt-3">
                      <table className="w-full text-sm text-left">
                        <thead>
                          <tr className="border-b border-black/15 text-xs text-[#696969]">
                            <th className="py-2 pr-4 font-medium">Complaint ID</th>
                            <th className="py-2 pr-4 font-medium">Corridor</th>
                            <th className="py-2 pr-4 font-medium">Damage</th>
                            <th className="py-2 pr-4 font-medium text-right">Priority</th>
                            <th className="py-2 font-medium text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/10">
                          {reports.slice(0, 6).map((r) => (
                            <tr
                              key={r.id}
                              onClick={() => onSelectReport(r)}
                              className="rv-row-interactive hover:bg-[#FDFDFD] cursor-pointer"
                            >
                              <td className="py-2.5 pr-4 font-mono text-xs text-[#030303]">{r.complaintId}</td>
                              <td className="py-2.5 pr-4 text-xs text-[#464646]">{r.ward} · {r.address}</td>
                              <td className="py-2.5 pr-4 text-xs font-medium text-[#030303]">{r.damageType}</td>
                              <td className="py-2.5 pr-4 text-right font-mono text-xs font-semibold tabular-nums text-[#0A844E]">
                                {r.priorityScore}
                              </td>
                              <td className="py-2.5 text-right text-xs text-[#464646]">{r.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </section>

          {/* Municipal Division Strip + Orange Gradient Spotlight Card & 4 Color-Block Tiles */}
          <section className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                'BBMP Mahadevapura',
                'BBMP East Division',
                'BBMP South Zone',
                'BBMP Yelahanka',
                'Traffic & Smart City',
              ].map((org) => (
                <div
                  key={org}
                  className="bg-white border border-black/10 px-3 py-3 text-center text-xs font-mono text-[#696969] rv-card-interactive"
                >
                  {org}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Single Orange Gradient Spotlight Card */}
              <div className="lg:col-span-6 rv-spotlight-orange rv-card-interactive p-8 flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-mono text-white/90">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>VERIFIED CIVIC WORKFLOW</span>
                  </div>
                  <p className="text-lg sm:text-xl font-display font-medium italic leading-relaxed text-white">
                    “Every repair moves from citizen photo to verified asphalt restoration with transparent before-and-after evidence anyone in the ward can audit.”
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/20">
                  <div>
                    <p className="text-sm font-display font-semibold text-white">Bengaluru Road Operations</p>
                    <p className="text-xs text-white/85">Greater Bengaluru Infrastructure Coordination</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('road-monitor')}
                    className="inline-flex items-center gap-1.5 text-xs font-display font-semibold text-white underline underline-offset-4 hover:opacity-85"
                  >
                    <span>Inspect Street Evidence</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Four Narrow Color-Block Metric Tiles (0px radius) */}
              <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div
                  className="p-5 text-white flex flex-col justify-between min-h-[150px] rv-card-interactive"
                  style={{ background: 'linear-gradient(to left bottom, #464ECC 0%, #1E2DC4 100%)' }}
                >
                  <span className="text-[11px] font-mono text-white/80">TRACKED</span>
                  <div>
                    <p className="text-3xl font-mono font-semibold tabular-nums">
                      <CountUpNumber value={metrics.total} />
                    </p>
                    <p className="text-xs text-white/85 mt-1">Road Reports</p>
                  </div>
                </div>

                <div
                  className="p-5 text-white flex flex-col justify-between min-h-[150px] rv-card-interactive"
                  style={{ background: 'linear-gradient(to left bottom, #2A2A2A 0%, #181818 100%)' }}
                >
                  <span className="text-[11px] font-mono text-white/75">COVERAGE</span>
                  <div>
                    <p className="text-3xl font-mono font-semibold tabular-nums">
                      <CountUpNumber value={metrics.wardsCount} />
                    </p>
                    <p className="text-xs text-white/80 mt-1">Active Wards</p>
                  </div>
                </div>

                <div className="p-5 text-white bg-[#FA5D19] flex flex-col justify-between min-h-[150px] rv-card-interactive">
                  <span className="text-[11px] font-mono text-white/85">PRIORITY</span>
                  <div>
                    <p className="text-3xl font-mono font-semibold tabular-nums">
                      <CountUpNumber value={metrics.critical} />
                    </p>
                    <p className="text-xs text-white/90 mt-1">Critical Alerts</p>
                  </div>
                </div>

                <div className="p-5 text-white bg-[#030303] flex flex-col justify-between min-h-[150px] rv-card-interactive">
                  <span className="text-[11px] font-mono text-[#72E3AD]">SAFETY</span>
                  <div>
                    <p className="text-3xl font-mono font-semibold tabular-nums text-[#72E3AD]">
                      <CountUpNumber value={metrics.avgSafety} suffix="%" />
                    </p>
                    <p className="text-xs text-neutral-300 mt-1">Corridor Index</p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Dot-Matrix Stat Numeral Band */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center border-t border-black/15 pt-12">
            <div className="lg:col-span-6 space-y-4">
              <p className="text-xs font-mono text-[#0A844E]">PUBLIC TRANSPARENCY METRIC</p>
              <h2
                className="font-display font-medium tracking-tight text-[#030303] text-3xl sm:text-[40px] leading-[1.06]"
                style={{ textWrap: 'balance' }}
              >
                Auditable road repairs across Bengaluru
              </h2>
              <p className="text-[16px] text-[#696969] leading-[1.5] max-w-lg">
                Track every active, assigned, and verified street restoration in real time without guesswork or opaque spreadsheets.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('stats')}
                  className="rv-btn-outline inline-flex items-center gap-2 h-[38px] px-4 text-sm font-display font-medium"
                >
                  <span>View Public Statistics</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <DotMatrixNumeral
                value={`${metrics.resolved}`}
                rawCount={metrics.resolved}
                label={`Verified Repairs Out of ${metrics.total} Reports`}
              />
            </div>
          </section>
        </>
      )}

      {/* ABOUT & HOW IT WORKS */}
      {(activeSection === 'about' || activeSection === 'how-it-works') && (
        <section className="space-y-8 pt-2">
          <div className="bg-white border border-black/15 rounded-[12px] p-8 space-y-4">
            <p className="text-xs font-mono text-[#0A844E]">PLATFORM ARCHITECTURE</p>
            <h1 className="text-3xl font-display font-medium tracking-tight text-[#030303]">
              {activeSection === 'about'
                ? 'About RoadVision AI Smart-City Infrastructure'
                : 'How the AI Detection & Priority Pipeline Works'}
            </h1>
            <p className="text-base text-[#696969] max-w-3xl leading-relaxed">
              RoadVision AI is designed for municipal engineering divisions (such as BBMP zones in Bengaluru), field maintenance squads, and commuters. By pairing multimodal computer vision with geospatial prioritization and weather risk modeling, cities shift from reactive complaints to predictive pavement preservation.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-2 rv-card-interactive">
              <h3 className="text-base font-display font-semibold text-[#030303]">
                Computer Vision &amp; Human Verification
              </h3>
              <p className="text-sm text-[#696969] leading-relaxed">
                Uploaded photos and extracted video frames are analyzed on the server to identify potholes, longitudinal/transverse cracks, alligator fatigue, subsidence, and drainage hazards. All AI severities are advisory and support authorized official verification.
              </p>
            </div>
            <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-2 rv-card-interactive">
              <h3 className="text-base font-display font-semibold text-[#030303]">
                Weather-Aware Predictive Risk
              </h3>
              <p className="text-sm text-[#696969] leading-relaxed">
                Live Bengaluru meteorological telemetry combines with ward drainage factors and historical crack density to flag corridors likely to deteriorate before monsoon flooding occurs.
              </p>
            </div>
            <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-2 rv-card-interactive">
              <h3 className="text-base font-display font-semibold text-[#030303]">
                Authorized Fleet Dashcam Discovery
              </h3>
              <p className="text-sm text-[#696969] leading-relaxed">
                Supports explicit opt-in telemetry from municipal transit buses and inspection vehicles—strictly privacy-scoped with GPS frame anonymization and zero unauthorized private camera access.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* PUBLIC MAP */}
      {activeSection === 'map' && (
        <section className="space-y-4 pt-2">
          <div>
            <p className="text-xs font-mono text-[#0A844E]">PUBLIC GIS EXPLORER</p>
            <h1 className="text-2xl sm:text-3xl font-display font-medium tracking-tight text-[#030303] mt-1">
              Public GIS Road Damage Explorer
            </h1>
            <p className="text-sm text-[#696969] mt-1">
              Filter reported road hazards across Bengaluru, toggle the damage concentration heatmap, and inspect live repair timelines.
            </p>
          </div>
          <div className="border border-black/20 rounded-none overflow-hidden bg-white">
            <InteractiveGISMap
              reports={reports}
              teams={teams}
              onSelectReport={onSelectReport}
              heightClass="h-[580px]"
            />
          </div>
        </section>
      )}

      {/* BENGALURU ROAD CONDITION MONITOR */}
      {activeSection === 'road-monitor' && <BengaluruConditionMonitor currentUser={null} />}

      {/* PUBLIC STATISTICS */}
      {activeSection === 'stats' && (
        <section className="space-y-6 pt-2">
          <div>
            <p className="text-xs font-mono text-[#0A844E]">WARD TELEMETRY</p>
            <h1 className="text-2xl sm:text-3xl font-display font-medium tracking-tight text-[#030303] mt-1">
              Public Transparency &amp; Road Safety Statistics
            </h1>
            <p className="text-sm text-[#696969] mt-1">
              Live figures computed directly from active database records across Bengaluru wards.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-black/15 rounded-[12px] p-6">
              <h3 className="text-sm font-display font-semibold text-[#030303] mb-4">
                Open vs. Resolved Complaints by Ward
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byWard}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis dataKey="ward" tick={{ fontSize: 11, fill: '#464646' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#464646' }} />
                    <Tooltip />
                    <Bar dataKey="open" name="Open / In Progress" fill="#030303" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="resolved" name="Resolved / Closed" fill="#3FCF8E" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-black/15 rounded-[12px] p-6">
              <h3 className="text-sm font-display font-semibold text-[#030303] mb-4">
                Damage Distribution by Category
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={byDamageType} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={95} label>
                      {byDamageType.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Community Road Safety Scores */}
          <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <h3 className="text-base font-display font-semibold text-[#030303]">
              Neighborhood Corridor Health &amp; Safety Scores
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-black/15 text-xs text-[#696969]">
                    <th className="py-2.5 pr-4 font-medium">Corridor</th>
                    <th className="py-2.5 pr-4 font-medium">Ward</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Road Health</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Safety Score</th>
                    <th className="py-2.5 font-medium">Risk Classification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {roadHealth.map((seg) => (
                    <tr key={seg.segmentId} className="hover:bg-[#FDFDFD]">
                      <td className="py-3 pr-4 font-medium text-[#030303]">{seg.roadName}</td>
                      <td className="py-3 pr-4 text-[#696969]">{seg.ward}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#030303]">
                        {seg.healthScore}/100
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#0A844E] font-semibold">
                        {seg.safetyScore}/100
                      </td>
                      <td className="py-3 text-xs font-medium text-[#464646]">
                        {seg.deteriorationRisk} {seg.isPrediction ? '· Forecast' : '· Verified'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ROLE-BASED LOGIN PAGES */}
      {activeSection === 'auth' && (
        <RoleLoginPages
          selectedRole={selectedLoginRole}
          onSelectRolePage={onSelectLoginRole}
          onSignInForRole={onSignInForRole}
          onSwitchAccount={onSwitchAccount}
          onOpenAssignedPortal={onOpenAssignedPortal}
          signedInMismatchUser={signedInMismatchUser}
          authLoading={authLoading}
          authError={authError}
        />
      )}
    </div>
  );
}

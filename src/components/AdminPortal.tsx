import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Building2,
  Database,
  FileCode2,
  Loader2,
  ScrollText,
  Settings,
  Shield,
  Users,
} from 'lucide-react';
import { CountUpNumber, RV_EASE } from './MotionPrimitives';
import type {
  AuditLog,
  Department,
  MaintenanceTeam,
  RoadReport,
  SystemConfig,
  UserProfile,
  UserRole,
} from '../types/roadvision';

interface AdminPortalProps {
  users: UserProfile[];
  departments: Department[];
  teams: MaintenanceTeam[];
  reports: RoadReport[];
  auditLogs: AuditLog[];
  config: SystemConfig;
  isFirebaseSignedIn: boolean;
  onUpdateUserRole: (uid: string, role: UserRole) => Promise<void>;
  onAddDepartment: (dept: Omit<Department, 'id' | 'createdAt'>) => Promise<void>;
  onSaveSystemConfig: (cfg: SystemConfig) => Promise<void>;
  onSeedFirestore: () => Promise<void>;
}

type AdminTab = 'users' | 'departments' | 'config' | 'audit' | 'api-docs';

export function AdminPortal({
  users,
  departments,
  teams,
  reports,
  auditLogs,
  config,
  isFirebaseSignedIn,
  onUpdateUserRole,
  onAddDepartment,
  onSaveSystemConfig,
  onSeedFirestore,
}: AdminPortalProps) {
  const [tab, setTab] = useState<AdminTab>('users');
  const [cfgDraft, setCfgDraft] = useState<SystemConfig>(config);
  const [cfgSaved, setCfgSaved] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [creatingDept, setCreatingDept] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedDone, setSeedDone] = useState(false);

  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptJurisdiction, setNewDeptJurisdiction] = useState('');
  const [newDeptEmail, setNewDeptEmail] = useState('');
  const [newDeptSla, setNewDeptSla] = useState(24);

  const [apiDocs, setApiDocs] = useState<Array<{ method: string; path: string; description: string }>>([]);

  useEffect(() => {
    setCfgDraft(config);
  }, [config]);

  useEffect(() => {
    if (tab === 'api-docs' && apiDocs.length === 0) {
      fetch('/api/docs')
        .then((r) => r.json())
        .then((d) => setApiDocs(d.endpoints || []))
        .catch(() => {});
    }
  }, [tab, apiDocs.length]);

  const handleSaveConfig = async () => {
    if (savingConfig) return;
    setSavingConfig(true);
    try {
      await onSaveSystemConfig({ ...cfgDraft, updatedAt: new Date().toISOString() });
      setCfgSaved(true);
      setTimeout(() => setCfgSaved(false), 2500);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingDept || !newDeptName.trim() || !newDeptJurisdiction.trim()) return;
    setCreatingDept(true);
    try {
      await onAddDepartment({
        departmentName: newDeptName.trim(),
        jurisdiction: newDeptJurisdiction.trim(),
        contactEmail: newDeptEmail.trim() || 'infra@bbmp.gov.in',
        slaHours: newDeptSla,
      });
      setNewDeptName('');
      setNewDeptJurisdiction('');
      setNewDeptEmail('');
    } finally {
      setCreatingDept(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Platform Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Registered Accounts</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#030303] mt-1">
            <CountUpNumber value={users.length} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Departments / Crews</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#030303] mt-1">
            <CountUpNumber value={departments.length} /> / <CountUpNumber value={teams.length} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Total Road Records</p>
          <p className="text-2xl font-medium font-mono tabular-nums text-[#0A844E] mt-1">
            <CountUpNumber value={reports.length} />
          </p>
        </div>
        <div className="bg-white border border-black/15 rounded-[12px] p-4 flex flex-col justify-between rv-card-interactive">
          <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
            Cloud Firestore Dataset Seed
          </p>
          <button
            type="button"
            disabled={!isFirebaseSignedIn || seeding}
            onClick={async () => {
              setSeeding(true);
              try {
                await onSeedFirestore();
                setSeedDone(true);
              } finally {
                setSeeding(false);
              }
            }}
            className="rv-btn-mint mt-2 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5" />
            {!isFirebaseSignedIn
              ? 'Sign in with Google to Sync'
              : seeding
                ? 'Syncing...'
                : seedDone
                  ? 'Bengaluru Dataset Synced'
                  : 'Sync Bengaluru Dataset'}
          </button>
        </div>
      </div>

      {/* Admin Sub-Nav */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white border border-black/15 rounded-[12px] p-3">
        {[
          { id: 'users', label: 'User Management', icon: Users },
          { id: 'departments', label: 'Departments & Crews', icon: Building2 },
          { id: 'config', label: 'AI & SLA Configuration', icon: Settings },
          { id: 'audit', label: 'System Audit Logs', icon: ScrollText },
          { id: 'api-docs', label: 'REST API Reference', icon: FileCode2 },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as AdminTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-[#030303] text-[#72E3AD]'
                  : 'text-[#696969] hover:bg-black/5 hover:text-[#030303]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* USERS */}
      <AnimatePresence mode="wait">
      {tab === 'users' && (
        <motion.div
          key="users"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#0A844E]" />
            <h3 className="font-display text-base font-medium text-[#030303]">Role-Based Access Control (RBAC)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-black/15 text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
                  <th className="py-2.5 pr-4 font-medium">User</th>
                  <th className="py-2.5 pr-4 font-medium">Ward</th>
                  <th className="py-2.5 pr-4 font-medium">Assigned Role</th>
                  <th className="py-2.5 font-medium text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/10">
                {users.map((u) => (
                  <tr key={u.uid} className="rv-row-interactive hover:bg-[#FDFDFD]">
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#030303]">{u.displayName}</p>
                      <p className="text-xs font-mono text-[#696969]">{u.uid}</p>
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#464646]">{u.ward || 'Bengaluru'}</td>
                    <td className="py-3 pr-4">
                      <select
                        value={u.role}
                        onChange={(e) => onUpdateUserRole(u.uid, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs border border-black/16 rounded-[6px] bg-[#FDFDFD] text-[#030303]"
                      >
                        <option value="citizen">Citizen</option>
                        <option value="official">Government Official</option>
                        <option value="maintenance">Maintenance Team</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-xs text-[#030303]">{u.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* DEPARTMENTS */}
      {tab === 'departments' && (
        <motion.div
          key="departments"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-5"
        >
          <div className="lg:col-span-7 bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <h3 className="font-display text-base font-medium text-[#030303]">Municipal Engineering Departments</h3>
            <div className="divide-y divide-black/10">
              {departments.map((d) => (
                <div key={d.id} className="py-3 flex items-start justify-between gap-4 text-xs">
                  <div>
                    <p className="text-sm font-medium text-[#030303]">{d.departmentName}</p>
                    <p className="text-[#464646] mt-0.5">Jurisdiction: {d.jurisdiction}</p>
                    <p className="font-mono text-[#696969] mt-0.5">{d.contactEmail}</p>
                  </div>
                  <span className="font-mono font-semibold text-[#0A844E] whitespace-nowrap">SLA {d.slaHours}h</span>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleCreateDept} className="lg:col-span-5 bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
            <h3 className="font-display text-base font-medium text-[#030303]">Register New Department</h3>
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                Department Name
              </label>
              <input
                type="text"
                required
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="e.g., BBMP West Zone Roads"
                className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                Ward Jurisdiction
              </label>
              <input
                type="text"
                required
                value={newDeptJurisdiction}
                onChange={(e) => setNewDeptJurisdiction(e.target.value)}
                placeholder="e.g., Malleswaram, Rajajinagar"
                className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Contact Email
                </label>
                <input
                  type="email"
                  value={newDeptEmail}
                  onChange={(e) => setNewDeptEmail(e.target.value)}
                  placeholder="west@bbmp.gov.in"
                  className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Escalation SLA (hrs)
                </label>
                <input
                  type="number"
                  min={4}
                  max={168}
                  value={newDeptSla}
                  onChange={(e) => setNewDeptSla(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={creatingDept}
              className="rv-btn-mint inline-flex items-center justify-center gap-1.5 w-full py-2.5 text-sm font-medium disabled:opacity-55"
            >
              {creatingDept && <Loader2 className="w-4 h-4 animate-spin" />}
              {creatingDept ? 'Adding Department...' : 'Add Municipal Department'}
            </button>
          </form>
        </motion.div>
      )}

      {/* AI & SYSTEM CONFIG */}
      {tab === 'config' && (
        <motion.div
          key="config"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 max-w-2xl space-y-5"
        >
          <h3 className="font-display text-base font-medium text-[#030303]">AI Detection &amp; Escalation Policies</h3>

          <div className="space-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label className="font-medium text-[#464646]">AI Confidence Verification Threshold</label>
                <span className="font-mono font-semibold text-[#0A844E]">{cfgDraft.confidenceThreshold}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={95}
                value={cfgDraft.confidenceThreshold}
                onChange={(e) => setCfgDraft({ ...cfgDraft, confidenceThreshold: Number(e.target.value) })}
                className="w-full accent-[#0A844E]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Critical SLA Auto-Escalation (Hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={cfgDraft.escalationSlaHours}
                  onChange={(e) => setCfgDraft({ ...cfgDraft, escalationSlaHours: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Duplicate Detection Radius (Meters)
                </label>
                <input
                  type="number"
                  min={25}
                  max={1000}
                  value={cfgDraft.duplicateRadiusMeters}
                  onChange={(e) => setCfgDraft({ ...cfgDraft, duplicateRadiusMeters: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>
            </div>

            <label className="flex items-center gap-3 p-3 border border-black/15 rounded-[8px] bg-[#FDFDFD] cursor-pointer">
              <input
                type="checkbox"
                checked={cfgDraft.autoAnalyzeUploads}
                onChange={(e) => setCfgDraft({ ...cfgDraft, autoAnalyzeUploads: e.target.checked })}
                className="w-4 h-4 accent-[#0A844E]"
              />
              <span className="text-xs font-medium text-[#030303]">
                Automatically trigger Gemini Computer Vision analysis upon report submission
              </span>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveConfig}
              className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium disabled:opacity-55"
            >
              {savingConfig && <Loader2 className="w-4 h-4 animate-spin" />}
              {savingConfig ? 'Saving...' : 'Save Configuration'}
            </button>
            {cfgSaved && <span className="text-xs text-[#0A844E] font-medium">Configuration saved.</span>}
          </div>
        </motion.div>
      )}

      {/* AUDIT LOGS */}
      {tab === 'audit' && (
        <motion.div
          key="audit"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <h3 className="font-display text-base font-medium text-[#030303]">System Activity &amp; Security Audit Trail</h3>
          <div className="divide-y divide-black/10">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div>
                  <p className="font-mono font-semibold text-[#030303]">
                    {log.action} · {log.targetId}
                  </p>
                  <p className="text-[#464646] mt-0.5">{log.details}</p>
                </div>
                <div className="text-right text-[#696969] font-mono tabular-nums">
                  <p>{log.actorName}</p>
                  <p>{new Date(log.createdAt).toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      )}

      {/* API DOCS */}
      {tab === 'api-docs' && (
        <motion.div
          key="api-docs"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <h3 className="font-display text-base font-medium text-[#030303]">Express REST &amp; AI Pipeline Endpoints</h3>
          <div className="divide-y divide-black/10">
            {apiDocs.map((ep) => (
              <div key={ep.path} className="py-2.5 flex flex-wrap items-center gap-3 text-xs">
                <span className="font-mono font-semibold text-[#0A844E] w-14">{ep.method}</span>
                <span className="font-mono text-[#030303] min-w-[240px]">{ep.path}</span>
                <span className="text-[#696969]">{ep.description}</span>
              </div>
            ))}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

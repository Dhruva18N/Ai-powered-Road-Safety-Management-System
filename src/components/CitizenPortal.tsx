import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, CheckCheck, Loader2, MapPin, PlusCircle, Shield, ThumbsUp } from 'lucide-react';
import { InteractiveGISMap } from './InteractiveGISMap';
import { CountUpNumber, RV_EASE } from './MotionPrimitives';
import { ReportSubmissionWizard } from './ReportSubmissionWizard';
import { ALL_BENGALURU_WARDS } from '../data/bengaluruSeed';
import type {
  NotificationItem,
  RoadHealthRecord,
  RoadReport,
  UserProfile,
} from '../types/roadvision';

export type CitizenTab = 'overview' | 'submit' | 'my-complaints' | 'nearby' | 'notifications' | 'profile';

interface CitizenPortalProps {
  currentUser: UserProfile;
  reports: RoadReport[];
  notifications: NotificationItem[];
  roadHealth: RoadHealthRecord[];
  duplicateRadiusMeters: number;
  activeTab?: CitizenTab;
  onTabChange?: (tab: CitizenTab) => void;
  onSelectReport: (report: RoadReport) => void;
  onSubmitReport: (payload: Omit<RoadReport, 'id' | 'createdAt' | 'updatedAt'>) => Promise<RoadReport>;
  onConfirmDamage: (report: RoadReport) => Promise<void>;
  onMarkNotificationRead: (notifId: string) => Promise<void>;
  onUpdateProfileWard: (ward: string) => Promise<void>;
}

export function CitizenPortal({
  currentUser,
  reports,
  notifications,
  roadHealth,
  duplicateRadiusMeters,
  activeTab,
  onTabChange,
  onSelectReport,
  onSubmitReport,
  onConfirmDamage,
  onMarkNotificationRead,
  onUpdateProfileWard,
}: CitizenPortalProps) {
  const [internalTab, setInternalTab] = useState<CitizenTab>('overview');
  const tab = activeTab ?? internalTab;
  const setTab = (next: CitizenTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [wardDraft, setWardDraft] = useState(currentUser.ward || 'Whitefield');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [savingWard, setSavingWard] = useState(false);

  const handleConfirm = async (report: RoadReport) => {
    if (confirmingId) return;
    setConfirmingId(report.id);
    try {
      await onConfirmDamage(report);
    } finally {
      setConfirmingId(null);
    }
  };

  const myReports = useMemo(
    () => reports.filter((r) => r.createdByUid === currentUser.uid),
    [reports, currentUser.uid],
  );

  const nearbyReports = useMemo(() => {
    const userWard = currentUser.ward || 'Whitefield';
    return [...reports].sort((a, b) => {
      const aMatch = a.ward === userWard ? 1 : 0;
      const bMatch = b.ward === userWard ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return b.priorityScore - a.priorityScore;
    });
  }, [reports, currentUser.ward]);

  const stats = useMemo(() => {
    const submitted = myReports.length;
    const underReview = myReports.filter((r) =>
      ['Submitted', 'AI Analysis Pending', 'Under Verification', 'Verified'].includes(r.status),
    ).length;
    const repairing = myReports.filter((r) => ['Assigned', 'Repair In Progress'].includes(r.status)).length;
    const resolved = myReports.filter((r) =>
      ['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status),
    ).length;

    const wardHealth = roadHealth.find((h) => h.ward === (currentUser.ward || 'Whitefield'));
    return {
      submitted,
      underReview,
      repairing,
      resolved,
      safetyScore: wardHealth?.safetyScore ?? 64,
    };
  }, [myReports, roadHealth, currentUser.ward]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="space-y-6">
      {/* Citizen Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-black/15 rounded-[12px] p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'overview', label: 'Dashboard' },
            { id: 'my-complaints', label: `My Complaints (${myReports.length})` },
            { id: 'nearby', label: 'Nearby Conditions' },
            { id: 'notifications', label: `Notifications${unreadCount > 0 ? ` (${unreadCount})` : ''}` },
            { id: 'profile', label: 'Profile' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as CitizenTab)}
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

        <button
          type="button"
          onClick={() => setTab('submit')}
          className="rv-btn-mint inline-flex items-center gap-2 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0"
        >
          <PlusCircle className="w-4 h-4" />
          REPORT A ROAD ISSUE
        </button>
      </div>

      <AnimatePresence mode="wait">
        {tab === 'submit' && (
          <motion.div
            key="submit"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
          >
            <ReportSubmissionWizard
              currentUser={currentUser}
              existingReports={reports}
              duplicateRadiusMeters={duplicateRadiusMeters}
              onCancel={() => setTab('overview')}
              onSubmitReport={async (payload) => {
                return onSubmitReport(payload);
              }}
              onConfirmExisting={onConfirmDamage}
            />
          </motion.div>
        )}

        {tab === 'overview' && (
          <motion.div
            key="overview"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="space-y-6"
          >
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
                <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Total Reports</p>
                <p className="text-2xl font-medium font-mono tabular-nums text-[#030303] mt-1">
                  <CountUpNumber value={stats.submitted} />
                </p>
              </div>
              <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
                <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Under Review</p>
                <p className="text-2xl font-medium font-mono tabular-nums text-[#B45309] mt-1">
                  <CountUpNumber value={stats.underReview} />
                </p>
              </div>
              <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
                <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Being Repaired</p>
                <p className="text-2xl font-medium font-mono tabular-nums text-[#FA5D19] mt-1">
                  <CountUpNumber value={stats.repairing} />
                </p>
              </div>
              <div className="bg-white border border-black/15 rounded-[12px] p-4 rv-card-interactive">
                <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Resolved</p>
                <p className="text-2xl font-medium font-mono tabular-nums text-[#0A844E] mt-1">
                  <CountUpNumber value={stats.resolved} />
                </p>
              </div>
              <div className="bg-[#030303] border border-black rounded-[12px] p-4 rv-card-interactive">
                <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#A3A3A3]">
                  {currentUser.ward || 'Whitefield'} Score
                </p>
                <p className="text-2xl font-medium font-mono tabular-nums text-[#72E3AD] mt-1">
                  <CountUpNumber value={stats.safetyScore} />/100
                </p>
              </div>
            </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-3">
              <h3 className="font-display text-base font-medium text-[#030303]">Reported Road Issues Map</h3>
              <InteractiveGISMap
                reports={reports}
                onSelectReport={onSelectReport}
                heightClass="h-[420px]"
                showControls={true}
              />
            </div>

            <div className="lg:col-span-5 bg-white border border-black/15 rounded-[12px] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-medium text-[#030303]">Recent &amp; Nearby Activity</h3>
                <button
                  type="button"
                  onClick={() => setTab('nearby')}
                  className="text-xs font-medium text-[#0A844E] hover:underline"
                >
                  View All
                </button>
              </div>
              <div className="divide-y divide-black/10">
                {nearbyReports.slice(0, 5).map((r) => (
                  <div key={r.id} className="py-3 flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectReport(r)}
                      className="text-left group flex-1"
                    >
                      <p className="text-sm font-medium text-[#030303] group-hover:text-[#0A844E] transition-colors">
                        {r.damageType} · {r.ward}
                      </p>
                      <p className="text-xs text-[#696969] mt-0.5 line-clamp-1">{r.address}</p>
                      <p className="text-xs font-mono text-[#696969] mt-1">
                        {r.complaintId} · {r.severity} · {r.status}
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={confirmingId === r.id}
                      onClick={() => handleConfirm(r)}
                      title="Confirm this road damage"
                      className="rv-btn-outline inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium shrink-0 disabled:opacity-55"
                    >
                      {confirmingId === r.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ThumbsUp className="w-3 h-3" />
                      )}
                      <span className="font-mono tabular-nums">{r.confirmationsCount}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
          </motion.div>
        )}

      {(tab === 'my-complaints' || tab === 'nearby') && (
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-medium text-[#030303]">
              {tab === 'my-complaints' ? 'My Submitted Road Complaints' : 'Nearby Road Conditions (Bengaluru)'}
            </h3>
            {tab === 'my-complaints' && (
              <button
                type="button"
                onClick={() => setTab('submit')}
                className="text-xs font-medium text-[#0A844E] hover:underline"
              >
                + New Report
              </button>
            )}
          </div>

          {(tab === 'my-complaints' ? myReports : nearbyReports).length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm text-[#696969]">No complaints recorded under your account yet.</p>
              <button
                type="button"
                onClick={() => setTab('submit')}
                className="rv-btn-mint px-4 py-2 text-xs font-medium"
              >
                Submit First Road Issue
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-black/15 text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
                    <th className="py-2.5 pr-4 font-medium">Complaint ID</th>
                    <th className="py-2.5 pr-4 font-medium">Damage &amp; Location</th>
                    <th className="py-2.5 pr-4 font-medium">Severity</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Priority</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {(tab === 'my-complaints' ? myReports : nearbyReports).map((r) => (
                    <tr key={r.id} className="rv-row-interactive hover:bg-[#FDFDFD]">
                      <td className="py-3 pr-4 font-mono text-xs font-medium text-[#030303] whitespace-nowrap">
                        {r.complaintId}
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
                      <td className="py-3 pr-4 text-xs text-[#464646]">{r.status}</td>
                      <td className="py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          disabled={confirmingId === r.id}
                          onClick={() => handleConfirm(r)}
                          className="rv-btn-outline px-2.5 py-1 text-xs disabled:opacity-55"
                        >
                          {confirmingId === r.id ? 'Confirming...' : `Confirm (${r.confirmationsCount})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectReport(r)}
                          className="rv-btn-mint px-2.5 py-1 text-xs font-medium"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      )}

      {tab === 'notifications' && (
        <motion.div
          key="notifications"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Bell className={`w-4 h-4 text-[#0A844E] ${unreadCount > 0 ? 'rv-bell-ring' : ''}`} />
            <h3 className="font-display text-base font-medium text-[#030303]">
              Repair &amp; Verification Notifications
            </h3>
          </div>
          {notifications.length === 0 ? (
            <p className="text-sm text-[#696969] py-6">No notifications yet.</p>
          ) : (
            <div className="divide-y divide-black/10">
              {notifications.map((n) => (
                <div key={n.id} className="py-3 flex items-start justify-between gap-4">
                  <div>
                    <p className={`text-sm ${n.isRead ? 'text-[#464646]' : 'font-semibold text-[#030303]'}`}>
                      {n.title}
                    </p>
                    <p className="text-xs text-[#696969] mt-0.5">{n.message}</p>
                    <p className="text-[11px] font-mono text-[#696969] mt-1">
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationRead(n.id)}
                      className="rv-btn-outline inline-flex items-center gap-1 px-2.5 py-1 text-xs shrink-0"
                    >
                      <CheckCheck className="w-3.5 h-3.5 text-[#0A844E]" />
                      Mark Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </motion.div>
      )}

      {tab === 'profile' && (
        <motion.div
          key="profile"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: RV_EASE }}
          className="bg-white border border-black/15 rounded-[12px] p-6 max-w-xl space-y-4"
        >
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#0A844E]" />
            <h3 className="font-display text-base font-medium text-[#030303]">
              Citizen Civic Contribution Profile
            </h3>
          </div>
          <div className="grid grid-cols-3 gap-4 py-3 border-y border-black/12 text-center">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Reports</p>
              <p className="text-xl font-medium font-mono tabular-nums text-[#030303]">
                <CountUpNumber value={stats.submitted} />
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Confirmations</p>
              <p className="text-xl font-medium font-mono tabular-nums text-[#030303]">
                <CountUpNumber value={currentUser.confirmationsGiven} />
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Civic Points</p>
              <p className="text-xl font-medium font-mono tabular-nums text-[#0A844E]">
                <CountUpNumber value={currentUser.points} />
              </p>
            </div>
          </div>
          <div className="space-y-3 text-sm">
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                Display Name
              </label>
              <p className="font-medium text-[#030303]">{currentUser.displayName}</p>
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                Primary Home Ward
              </label>
              <div className="flex gap-2">
                <select
                  value={wardDraft}
                  onChange={(e) => setWardDraft(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm border border-black/16 rounded-[8px] bg-[#FDFDFD] text-[#030303]"
                >
                  {ALL_BENGALURU_WARDS.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={savingWard}
                  onClick={async () => {
                    if (savingWard) return;
                    setSavingWard(true);
                    try {
                      await onUpdateProfileWard(wardDraft);
                    } finally {
                      setSavingWard(false);
                    }
                  }}
                  className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-55"
                >
                  {savingWard ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
                  {savingWard ? 'Saving...' : 'Save Ward'}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

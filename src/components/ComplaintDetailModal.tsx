import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  RotateCcw,
  ShieldAlert,
  ThumbsUp,
  UserCheck,
  X,
} from 'lucide-react';
import { AIBoundingBoxViewer } from './AIBoundingBoxViewer';
import { BeforeAfter } from './BeforeAfter';
import { CountUpNumber, RV_EASE } from './MotionPrimitives';
import { WorkFeedbackPanel } from './WorkFeedbackPanel';
import { roadReportToRegionReport } from '../services/roadImageValidation';
import type {
  ComplaintStatus,
  Department,
  MaintenanceTeam,
  ReportHistoryEntry,
  RoadReport,
  UserProfile,
} from '../types/roadvision';

interface ComplaintDetailModalProps {
  report: RoadReport;
  history: ReportHistoryEntry[];
  currentUser: UserProfile | null;
  departments: Department[];
  teams: MaintenanceTeam[];
  onClose: () => void;
  onConfirmDamage: (report: RoadReport) => Promise<void>;
  onOfficialUpdate: (
    report: RoadReport,
    updates: {
      status?: ComplaintStatus;
      priorityScore?: number;
      priorityOverrideReason?: string;
      departmentId?: string;
      departmentName?: string;
      assignedTeamId?: string;
      assignedTeamName?: string;
      repairVerificationStatus?: string;
      humanVerified?: boolean;
      escalated?: boolean;
      escalationReason?: string;
    },
    remarks: string,
  ) => Promise<void>;
  onCitizenVerifyRepair: (report: RoadReport, accepted: boolean, feedback: string) => Promise<void>;
}

const TIMELINE_MILESTONES = [
  'Submitted',
  'Under Verification',
  'Verified',
  'Assigned',
  'Repair In Progress',
  'Citizen Verification Pending',
  'Closed',
];

export function ComplaintDetailModal({
  report,
  history,
  currentUser,
  departments,
  teams,
  onClose,
  onConfirmDamage,
  onOfficialUpdate,
  onCitizenVerifyRepair,
}: ComplaintDetailModalProps) {
  const [confirming, setConfirming] = useState(false);
  const [overrideScore, setOverrideScore] = useState<number>(report.priorityScore);
  const [overrideReason, setOverrideReason] = useState<string>(report.priorityOverrideReason || '');
  const [selectedDeptId, setSelectedDeptId] = useState<string>(report.departmentId || departments[0]?.id || '');
  const [selectedTeamId, setSelectedTeamId] = useState<string>(report.assignedTeamId || '');
  const [selectedStatus, setSelectedStatus] = useState<ComplaintStatus>(report.status);
  const [citizenFeedback, setCitizenFeedback] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [verifyingRepair, setVerifyingRepair] = useState(false);

  const isOfficialOrAdmin = currentUser?.role === 'official' || currentUser?.role === 'admin';
  const isReporter = currentUser?.uid === report.createdByUid;
  const regionEvidenceReport = useMemo(() => roadReportToRegionReport(report), [report]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeStepIdx = Math.max(
    0,
    TIMELINE_MILESTONES.findIndex((m) => m === report.status || (report.status === 'Resolved' && m === 'Citizen Verification Pending')),
  );

  const handleConfirm = async () => {
    if (confirming) return;
    setConfirming(true);
    try {
      await onConfirmDamage(report);
    } finally {
      setConfirming(false);
    }
  };

  const handleSaveOfficial = async () => {
    setSaving(true);
    try {
      const dept = departments.find((d) => d.id === selectedDeptId);
      const team = teams.find((t) => t.id === selectedTeamId);
      const scoreChanged = overrideScore !== report.priorityScore;
      await onOfficialUpdate(
        report,
        {
          status: selectedStatus,
          priorityScore: overrideScore,
          priorityOverrideReason: scoreChanged ? overrideReason || 'Authorized municipal priority override' : report.priorityOverrideReason,
          departmentId: dept?.id,
          departmentName: dept?.departmentName,
          assignedTeamId: team?.id,
          assignedTeamName: team?.teamName,
          humanVerified: true,
        },
        `Updated status to ${selectedStatus}${team ? ` · Assigned to ${team.teamName}` : ''}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAcceptWorkDone = async () => {
    setSaving(true);
    try {
      await onOfficialUpdate(
        report,
        {
          status: 'Closed',
          repairVerificationStatus: 'VERIFIED_REPAIRED',
          humanVerified: true,
        },
        `Repair work verified and accepted as done by ${currentUser?.displayName || 'Admin/Official'}.`,
      );
      setSelectedStatus('Closed');
    } finally {
      setSaving(false);
    }
  };

  const handleRequestRework = async () => {
    setSaving(true);
    try {
      await onOfficialUpdate(
        report,
        {
          status: 'Repair In Progress',
          humanVerified: true,
        },
        `${currentUser?.displayName || 'Admin/Official'} requested rework on road repair.`,
      );
      setSelectedStatus('Repair In Progress');
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: RV_EASE }}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#030303]/60 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.22, ease: RV_EASE }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-black/20 rounded-[12px] w-full max-w-4xl max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-black/12 px-6 py-4 flex items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#696969]">
              <span className="font-mono font-semibold text-[#030303]">{report.complaintId}</span>
              <span aria-hidden="true">·</span>
              <span>{report.ward}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{new Date(report.createdAt).toLocaleString()}</span>
              {report.isSimulated && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#0A844E] font-medium">Bengaluru Seed Record · Real City Photo</span>
                </>
              )}
            </div>
            <h2 className="font-display text-xl font-medium text-[#030303] mt-1 tracking-[-0.01em]">
              {report.damageType} — {report.address}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close complaint details"
            className="p-2 text-[#696969] hover:text-[#030303] hover:bg-[#FDFDFD] border border-transparent hover:border-black/14 rounded-[6px] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Escalation Notice */}
          {report.escalated && (
            <div className="flex items-start gap-3 p-4 bg-red-50 border border-red-200 rounded-[8px] text-sm text-red-900">
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Automatic Escalation Active</p>
                <p className="text-red-700 mt-0.5">
                  {report.escalationReason || 'Critical complaint exceeded SLA window and was escalated to senior authority.'}
                </p>
              </div>
            </div>
          )}

          {/* Top Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-6 border-b border-black/12">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Severity Classification</p>
              <p className="text-base font-semibold text-[#030303] mt-1">{report.severity}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Smart Priority Score</p>
              <p className="text-base font-semibold font-mono tabular-nums text-[#0A844E] mt-1">
                <CountUpNumber value={report.priorityScore} durationMs={400} /> / 100
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Current Status</p>
              <p className="text-base font-semibold text-[#030303] mt-1">{report.status}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Community Confirmations</p>
              <p className="text-base font-semibold font-mono tabular-nums text-[#030303] mt-1">
                <CountUpNumber value={report.confirmationsCount} durationMs={400} /> citizens
              </p>
            </div>
          </div>

          {/* Visual Inspection & AI Output */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[#030303]">AI Vision Damage Inspection</h3>
              <AIBoundingBoxViewer
                imageUrl={report.mediaUrls[0]}
                boxes={report.aiAnalysis?.boundingBoxes || []}
                alt={`${report.damageType} at ${report.address}`}
              />
              <div className="flex items-center justify-between text-xs text-[#696969]">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#0A844E]" />
                  <span className="font-mono tabular-nums">
                    {report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}
                  </span>
                </span>
                <span>Reported by {report.reporterAlias}</span>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-[#030303]">Citizen Description</h3>
                <p className="text-sm text-[#464646] mt-1 leading-relaxed">{report.description}</p>
                <div className="mt-2 text-xs text-[#696969] flex flex-wrap gap-3">
                  <span>Blocking Traffic: {report.isBlockingTraffic ? 'Yes' : 'No'}</span>
                  <span>·</span>
                  <span>Safety Hazard: {report.isSafetyHazard ? 'Yes' : 'No'}</span>
                  {report.landmark && (
                    <>
                      <span>·</span>
                      <span>Landmark: {report.landmark}</span>
                    </>
                  )}
                </div>
              </div>

              {report.aiAnalysis ? (
                <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[8px] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-[#030303]">AI Assessment Summary</h4>
                    <span className="text-xs font-mono tabular-nums text-[#0A844E] font-medium">
                      {Math.round(report.aiAnalysis.confidenceScore)}% confidence · {report.aiAnalysis.defectCount} defect(s)
                    </span>
                  </div>
                  <p className="text-xs text-[#464646] leading-relaxed">{report.aiAnalysis.aiDescription}</p>
                  <div className="pt-2 border-t border-black/10 text-xs text-[#464646] space-y-1">
                    <p>
                      <span className="font-medium text-[#030303]">Recommended Action:</span>{' '}
                      {report.aiAnalysis.recommendedAction}
                    </p>
                    <p>
                      <span className="font-medium text-[#030303]">Estimated Cost:</span>{' '}
                      <span className="font-mono tabular-nums">
                        INR {report.aiAnalysis.estimatedRepairCostInr.toLocaleString('en-IN')}
                      </span>
                    </p>
                    <p className="text-[#696969]">
                      Model: {report.aiAnalysis.modelName}{' '}
                      {report.aiAnalysis.humanVerified ? '· Human Verified' : '· Pending Official Verification'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[8px] text-xs text-[#696969]">
                  AI computer vision analysis has not yet been attached to this report.
                </div>
              )}

              {/* Citizen Confirm Button */}
              {!['Closed', 'Rejected'].includes(report.status) && (
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={confirming}
                  className="rv-btn-outline inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0A844E] border-[#0A844E]/40 hover:bg-[#72E3AD]/15 disabled:opacity-60"
                >
                  <ThumbsUp className="w-4 h-4 text-[#0A844E]" />
                  {confirming ? 'Recording Confirmation...' : 'Confirm This Road Issue (+3 Priority)'}
                </button>
              )}
            </div>
          </div>

          {/* Before & After Street-Level Comparison */}
          <div className="pt-4 border-t border-black/12 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#030303]">Before &amp; After Street-Level Comparison</h3>
              {report.repairVerificationStatus && (
                <span className="text-xs font-mono font-medium text-[#0A844E]">
                  AI Comparison: {report.repairVerificationStatus}
                </span>
              )}
            </div>
            <BeforeAfter report={regionEvidenceReport} enableRemoteLookup={true} />
            {report.repairNotes && (
              <p className="text-xs text-[#464646] bg-[#FDFDFD] border border-black/15 rounded-[8px] p-3">
                <span className="font-semibold text-[#030303]">Crew Notes:</span> {report.repairNotes}
                {report.repairCostInr ? ` · Actual Expenditure: INR ${report.repairCostInr.toLocaleString('en-IN')}` : ''}
              </p>
            )}
          </div>

          {/* Admin & Official Work Acceptance */}
          {isOfficialOrAdmin && !['Closed', 'Rejected'].includes(report.status) && (
            <div className="p-4 bg-[#72E3AD]/12 border border-[#0A844E]/30 rounded-[12px] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-[#030303] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0A844E]" />
                  <span>Admin &amp; Official Work Acceptance</span>
                </h4>
                <p className="text-xs text-[#464646] mt-0.5">
                  Review before/after road photos above and confirm when repair work is done to close this ticket.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {['Resolved', 'Citizen Verification Pending', 'Repair In Progress'].includes(report.status) && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleRequestRework}
                    className="rv-btn-outline inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 border-amber-300 hover:bg-amber-50 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Request Rework
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleAcceptWorkDone}
                  className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {saving ? 'Accepting...' : 'Accept Work Done & Close'}
                </button>
              </div>
            </div>
          )}

          {/* Citizen Post-Repair Verification */}
          {(report.status === 'Citizen Verification Pending' || report.status === 'Resolved') &&
            (isReporter || currentUser?.role === 'citizen') && (
              <div className="p-4 bg-[#72E3AD]/12 border border-[#0A844E]/30 rounded-[12px] space-y-3">
                <div className="flex items-center gap-2 text-[#030303]">
                  <UserCheck className="w-4 h-4 text-[#0A844E]" />
                  <h4 className="text-sm font-semibold">Citizen Repair Verification</h4>
                </div>
                <p className="text-xs text-[#464646]">
                  Maintenance crew marked this repair completed. Please confirm whether the road surface is safely restored.
                </p>
                <input
                  type="text"
                  value={citizenFeedback}
                  onChange={(e) => setCitizenFeedback(e.target.value)}
                  placeholder="Optional feedback on repair quality..."
                  className="w-full px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] placeholder:text-[#696969] focus:outline-none focus:border-[#0A844E]"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={verifyingRepair}
                    onClick={async () => {
                      if (verifyingRepair) return;
                      setVerifyingRepair(true);
                      try {
                        await onCitizenVerifyRepair(report, true, citizenFeedback || 'Verified satisfactory repair.');
                      } finally {
                        setVerifyingRepair(false);
                      }
                    }}
                    className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-55"
                  >
                    {verifyingRepair && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Confirm Repair & Close Ticket
                  </button>
                  <button
                    type="button"
                    disabled={verifyingRepair}
                    onClick={async () => {
                      if (verifyingRepair) return;
                      setVerifyingRepair(true);
                      try {
                        await onCitizenVerifyRepair(report, false, citizenFeedback || 'Damage persists; reopen inspection.');
                      } finally {
                        setVerifyingRepair(false);
                      }
                    }}
                    className="px-4 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-[6px] hover:bg-red-50 transition-colors disabled:opacity-55"
                  >
                    Report Incomplete Repair
                  </button>
                </div>
              </div>
            )}

          {/* Citizen Work Feedback (Like, Dislike & Comments) */}
          <WorkFeedbackPanel
            targetId={report.id}
            title="Citizen Work Feedback (Like, Dislike & Comments)"
            currentUser={currentUser}
          />

          {/* Government Official / Admin Controls */}
          {isOfficialOrAdmin && (
            <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[12px] space-y-4">
              <h3 className="text-sm font-semibold text-[#030303]">Official Verification & Dispatch Controls</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">Complaint Status</label>
                  <select
                    value={selectedStatus}
                    onChange={(e) => setSelectedStatus(e.target.value as ComplaintStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
                  >
                    <option value="Submitted">Submitted</option>
                    <option value="Under Verification">Under Verification</option>
                    <option value="Verified">Verified</option>
                    <option value="Assigned">Assigned</option>
                    <option value="Repair In Progress">Repair In Progress</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Citizen Verification Pending">Citizen Verification Pending</option>
                    <option value="Closed">Closed</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">Assigned Department</label>
                  <select
                    value={selectedDeptId}
                    onChange={(e) => setSelectedDeptId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.departmentName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">Maintenance Crew</label>
                  <select
                    value={selectedTeamId}
                    onChange={(e) => setSelectedTeamId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
                  >
                    <option value="">Unassigned</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.teamName} ({t.availability})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">Priority Score (0-100)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={overrideScore}
                    onChange={(e) => setOverrideScore(Math.min(100, Math.max(0, Number(e.target.value))))}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
                  />
                </div>
              </div>

              {overrideScore !== report.priorityScore && (
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                    Priority Override Justification (Recorded in Audit Log)
                  </label>
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason for adjusting AI-calculated priority score..."
                    className="w-full px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
                  />
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveOfficial}
                  disabled={saving}
                  className="rv-btn-mint px-4 py-2 text-sm font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving Decision...' : 'Verify & Save Dispatch'}
                </button>
              </div>
            </div>
          )}

          {/* Citizen Trust & Transparency Timeline */}
          <div className="pt-4 border-t border-black/12 space-y-4">
            <h3 className="text-sm font-semibold text-[#030303]">Public Transparency Timeline & Status Audit Log</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {TIMELINE_MILESTONES.map((step, idx) => {
                const completed = idx <= activeStepIdx;
                return (
                  <div
                    key={step}
                    className={`p-2.5 rounded-[8px] border text-xs ${
                      completed
                        ? 'bg-[#72E3AD]/18 border-[#0A844E]/35 text-[#030303]'
                        : 'bg-white border-black/14 text-[#696969]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      {completed ? <CheckCircle2 className="w-3.5 h-3.5 text-[#0A844E] shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate">{step}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {history.length > 0 && (
              <div className="divide-y divide-black/10 border border-black/15 rounded-[8px] bg-white">
                {history.map((h) => (
                  <div key={h.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <p className="text-[#030303] font-medium">
                        {h.previousStatus} → {h.newStatus}
                      </p>
                      <p className="text-[#464646]">{h.remarks}</p>
                    </div>
                    <div className="text-right text-[#696969] font-mono tabular-nums">
                      <p>{h.changedByName}</p>
                      <p>{new Date(h.createdAt).toLocaleString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

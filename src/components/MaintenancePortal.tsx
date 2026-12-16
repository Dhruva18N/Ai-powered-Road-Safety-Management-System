import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { AIBoundingBoxViewer } from './AIBoundingBoxViewer';
import { RV_EASE } from './MotionPrimitives';
import { IMG_FIXING_POTHOLES, IMG_REPAIRED } from '../data/bengaluruSeed';
import type {
  MaintenanceTeam,
  RepairVerificationResult,
  RoadReport,
  UserProfile,
} from '../types/roadvision';

interface MaintenancePortalProps {
  currentUser: UserProfile;
  reports: RoadReport[];
  teams: MaintenanceTeam[];
  onSelectReport: (report: RoadReport) => void;
  onUpdateRepairProgress: (
    report: RoadReport,
    updates: {
      status: RoadReport['status'];
      beforeImageUrl?: string;
      afterImageUrl?: string;
      repairVerificationStatus?: string;
      repairCostInr?: number;
      repairNotes?: string;
    },
    remarks: string,
  ) => Promise<void>;
  onUpdateTeamAvailability: (teamId: string, availability: MaintenanceTeam['availability']) => Promise<void>;
}

export function MaintenancePortal({
  reports,
  teams,
  onSelectReport,
  onUpdateRepairProgress,
  onUpdateTeamAvailability,
}: MaintenancePortalProps) {
  const [selectedTask, setSelectedTask] = useState<RoadReport | null>(null);
  const [activeTeamId, setActiveTeamId] = useState<string>(teams[0]?.id || 'team_alpha');
  const [beforeUrl, setBeforeUrl] = useState<string>('');
  const [afterUrl, setAfterUrl] = useState<string>('');
  const [repairCost, setRepairCost] = useState<number>(18500);
  const [repairNotes, setRepairNotes] = useState<string>('');
  const [uploadingTarget, setUploadingTarget] = useState<'before' | 'after' | null>(null);
  const [verifyingAI, setVerifyingAI] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<'in_progress' | 'completed' | null>(null);
  const [updatingAvailability, setUpdatingAvailability] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<RepairVerificationResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeTeam = teams.find((t) => t.id === activeTeamId) || teams[0];

  const assignedTasks = useMemo(() => {
    return reports.filter(
      (r) =>
        ['Assigned', 'Repair In Progress'].includes(r.status) ||
        r.assignedTeamId === activeTeamId,
    );
  }, [reports, activeTeamId]);

  const completedHistory = useMemo(() => {
    return reports.filter((r) =>
      ['Resolved', 'Citizen Verification Pending', 'Closed'].includes(r.status),
    );
  }, [reports]);

  const handleOpenTask = (task: RoadReport) => {
    setSelectedTask(task);
    setBeforeUrl(task.beforeImageUrl || task.mediaUrls[0] || '');
    setAfterUrl(task.afterImageUrl || '');
    setRepairCost(task.repairCostInr || task.aiAnalysis?.estimatedRepairCostInr || 18500);
    setRepairNotes(task.repairNotes || '');
    setAiResult(null);
    setErrorMsg(null);
  };

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>, target: 'before' | 'after') => {
    const file = e.target.files?.[0];
    if (!file || uploadingTarget) return;
    setUploadingTarget(target);
    setErrorMsg(null);
    try {
      const formData = new FormData();
      formData.append('files', file);
      const res = await fetch('/api/uploads', { method: 'POST', body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      const uploadedUrl = json.files[0].url as string;
      if (target === 'before') setBeforeUrl(uploadedUrl);
      else setAfterUrl(uploadedUrl);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingTarget(null);
      e.target.value = '';
    }
  };

  const handleVerifyBeforeAfterAI = async () => {
    if (verifyingAI) return;
    if (!beforeUrl || !afterUrl) {
      setErrorMsg('Please attach both Before and After repair photos first.');
      return;
    }
    setVerifyingAI(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/verify-repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beforeUrl,
          afterUrl,
          notes: repairNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI comparison failed');
      setAiResult(json.verification as RepairVerificationResult);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'AI verification error.');
    } finally {
      setVerifyingAI(false);
    }
  };

  const handleMarkInProgress = async () => {
    if (!selectedTask || submittingAction) return;
    setSubmittingAction('in_progress');
    setErrorMsg(null);
    try {
      await onUpdateRepairProgress(
        selectedTask,
        { status: 'Repair In Progress', repairNotes },
        'Maintenance crew arrived on site and began repair work.',
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleMarkCompleted = async () => {
    if (!selectedTask || submittingAction) return;
    setSubmittingAction('completed');
    setErrorMsg(null);
    try {
      await onUpdateRepairProgress(
        selectedTask,
        {
          status: 'Citizen Verification Pending',
          beforeImageUrl: beforeUrl || selectedTask.mediaUrls[0] || undefined,
          afterImageUrl: afterUrl || undefined,
          repairVerificationStatus: aiResult?.verificationStatus || 'VERIFIED_REPAIRED',
          repairCostInr: repairCost,
          repairNotes: repairNotes || 'Asphalt milling, compaction, and lane marking completed.',
        },
        `Maintenance crew completed repair (INR ${repairCost.toLocaleString('en-IN')}); awaiting citizen verification.`,
      );
      setSelectedTask(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit completion.');
    } finally {
      setSubmittingAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Squad Selector & Availability Bar */}
      <div className="bg-white border border-black/15 rounded-[12px] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-8 h-8 rounded-[6px] bg-[#030303] text-[#72E3AD] flex items-center justify-center shrink-0">
            <Wrench className="w-4 h-4" />
          </span>
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Active Field Squad</p>
            <select
              value={activeTeamId}
              onChange={(e) => setActiveTeamId(e.target.value)}
              className="font-display text-sm font-medium text-[#030303] bg-transparent focus:outline-none"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.teamName} ({t.ward})
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeTeam && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">Availability:</span>
            {(['Available', 'On Task', 'En Route', 'Off Duty'] as const).map((status) => (
              <button
                key={status}
                type="button"
                disabled={Boolean(updatingAvailability)}
                onClick={async () => {
                  if (updatingAvailability) return;
                  setUpdatingAvailability(status);
                  try {
                    await onUpdateTeamAvailability(activeTeam.id, status);
                  } finally {
                    setUpdatingAvailability(null);
                  }
                }}
                aria-pressed={activeTeam.availability === status}
                className={`px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors disabled:opacity-65 ${
                  activeTeam.availability === status
                    ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                    : 'bg-[#FDFDFD] text-[#464646] border-black/15 hover:border-black/35 hover:text-[#030303]'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Active Task Workspace */}
      <AnimatePresence>
        {selectedTask && (
          <motion.div
            key={selectedTask.id}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: RV_EASE }}
            className="bg-white border border-[#0A844E]/45 rounded-[12px] p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-black/12">
              <div>
                <p className="text-xs font-mono text-[#0A844E] font-semibold">{selectedTask.complaintId}</p>
                <h3 className="font-display text-lg font-medium text-[#030303]">
                  {selectedTask.damageType} — {selectedTask.address}
                </h3>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${selectedTask.latitude}&mlon=${selectedTask.longitude}#map=17/${selectedTask.latitude}/${selectedTask.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-mono text-[#0A844E] hover:underline mt-1"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Navigate ({selectedTask.latitude.toFixed(5)}, {selectedTask.longitude.toFixed(5)})
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="rv-btn-outline px-3 py-1.5 text-xs font-medium"
              >
                Close Workbench
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Before Photo */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#464646]">
                    Before-Repair Photograph
                  </p>
                  <label
                    className={`inline-flex items-center gap-1 text-xs font-medium text-[#0A844E] hover:underline ${
                      uploadingTarget ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    {uploadingTarget === 'before' && <Loader2 className="w-3 h-3 animate-spin" />}
                    {uploadingTarget === 'before' ? 'Uploading...' : 'Upload New'}
                    <input
                      type="file"
                      disabled={Boolean(uploadingTarget)}
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => handleUploadPhoto(e, 'before')}
                      className="hidden"
                    />
                  </label>
                </div>
                <AIBoundingBoxViewer imageUrl={beforeUrl} alt="Before repair photo" />
              </div>

              {/* After Photo */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#464646]">
                    After-Repair Photograph
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setAfterUrl(IMG_FIXING_POTHOLES)}
                      className="text-xs text-[#696969] hover:text-[#030303] hover:underline"
                    >
                      Use JP Nagar Patch Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => setAfterUrl(IMG_REPAIRED)}
                      className="text-xs text-[#696969] hover:text-[#030303] hover:underline"
                    >
                      Use E-City Resurfaced Photo
                    </button>
                    <label
                      className={`inline-flex items-center gap-1 text-xs font-medium text-[#0A844E] hover:underline ${
                        uploadingTarget ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      {uploadingTarget === 'after' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      {uploadingTarget === 'after' ? 'Uploading...' : 'Upload After Photo'}
                      <input
                        type="file"
                        disabled={Boolean(uploadingTarget)}
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleUploadPhoto(e, 'after')}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
                <AIBoundingBoxViewer imageUrl={afterUrl} alt="After repair completion" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Material &amp; Crew Cost (INR)
                </label>
                <input
                  type="number"
                  value={repairCost}
                  onChange={(e) => setRepairCost(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Materials Used, Delay Notes, or Obstacles
                </label>
                <input
                  type="text"
                  value={repairNotes}
                  onChange={(e) => setRepairNotes(e.target.value)}
                  placeholder="e.g., 1.8 tons dense bituminous concrete, cold tack coat, thermoplastic striping..."
                  className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>
            </div>

            <AnimatePresence>
              {errorMsg && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: RV_EASE }}
                  className="p-3 bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] text-xs text-[#991B1B]"
                >
                  {errorMsg}
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {aiResult && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: RV_EASE }}
                  className="p-4 bg-[#72E3AD]/15 border border-[#0A844E]/30 rounded-[8px] text-xs space-y-1"
                >
                  <p className="font-medium text-[#030303]">
                    AI Before/After Comparison: <span className="font-mono">{aiResult.verificationStatus}</span> · Quality{' '}
                    <span className="font-mono text-[#0A844E]">{aiResult.surfaceQualityScore}/100</span> (
                    {aiResult.confidenceScore}% conf.)
                  </p>
                  <p className="text-[#464646]">{aiResult.summary}</p>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={Boolean(submittingAction)}
                onClick={handleMarkInProgress}
                className="rv-btn-outline inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-60"
              >
                {submittingAction === 'in_progress' && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0A844E]" />}
                {submittingAction === 'in_progress' ? 'Updating...' : 'Mark Work In Progress'}
              </button>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleVerifyBeforeAfterAI}
                  disabled={verifyingAI}
                  className="rv-btn-outline inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-60"
                >
                  {verifyingAI ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0A844E]" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#0A844E]" />
                  )}
                  Run AI Before/After Verification
                </button>
                <button
                  type="button"
                  disabled={Boolean(submittingAction)}
                  onClick={handleMarkCompleted}
                  className="rv-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-60"
                >
                  {submittingAction === 'completed' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {submittingAction === 'completed' ? 'Submitting...' : 'Submit Completion & Evidence'}
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Assigned Repair Tasks Table */}
      <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
        <h3 className="font-display text-base font-medium text-[#030303]">
          Assigned Field Repair Tasks ({assignedTasks.length})
        </h3>
        {assignedTasks.length === 0 ? (
          <p className="text-sm text-[#696969] py-6">No active field assignments right now.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-black/15 text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969]">
                  <th className="py-2.5 pr-4 font-medium">Complaint ID</th>
                  <th className="py-2.5 pr-4 font-medium">Issue &amp; Corridor</th>
                  <th className="py-2.5 pr-4 font-medium">Severity</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 font-medium text-right">Field Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/10">
                {assignedTasks.map((t) => (
                  <tr key={t.id} className="rv-row-interactive hover:bg-[#FDFDFD]">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-[#030303]">{t.complaintId}</td>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#030303]">{t.damageType}</p>
                      <p className="text-xs text-[#696969]">
                        {t.ward} · {t.address}
                      </p>
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono font-semibold text-[#030303]">{t.severity}</td>
                    <td className="py-3 pr-4 text-xs text-[#464646]">{t.status}</td>
                    <td className="py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onSelectReport(t)}
                        className="rv-btn-outline px-3 py-1.5 text-xs font-medium"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenTask(t)}
                        className="rv-btn-mint px-3 py-1.5 text-xs font-medium"
                      >
                        Upload Evidence
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Completed Work History */}
      <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-4">
        <h3 className="font-display text-base font-medium text-[#030303]">
          Completed Maintenance Work History ({completedHistory.length})
        </h3>
        <div className="divide-y divide-black/10">
          {completedHistory.map((h) => (
            <div key={h.id} className="rv-row-interactive py-3 px-2 -mx-2 rounded-[6px] hover:bg-[#FDFDFD] flex flex-wrap items-center justify-between gap-4 text-xs">
              <div>
                <p className="font-medium text-[#030303]">
                  <span className="font-mono">{h.complaintId}</span> · {h.damageType} ({h.ward})
                </p>
                <p className="text-[#696969] mt-0.5">{h.repairNotes || h.address}</p>
              </div>
              <div className="text-right font-mono tabular-nums">
                <p className="font-semibold text-[#0A844E]">{h.status}</p>
                <p className="text-[#696969]">INR {(h.repairCostInr || 0).toLocaleString('en-IN')}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

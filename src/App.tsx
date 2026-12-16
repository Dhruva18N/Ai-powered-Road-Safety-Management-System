import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  ClipboardList,
  CloudRain,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Map as MapIcon,
  MapPin,
  PlusCircle,
  Route,
  Shield,
  ShieldCheck,
  Sparkles,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { MagnificationDock, type DockItemData } from './components/MagnificationDock';
import { RV_EASE } from './components/MotionPrimitives';
import { AdminPortal } from './components/AdminPortal';
import { BengaluruConditionMonitor } from './components/BengaluruConditionMonitor';
import { CitizenPortal, type CitizenTab } from './components/CitizenPortal';
import { ComplaintDetailModal } from './components/ComplaintDetailModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GovernmentPortal, type GovTab } from './components/GovernmentPortal';
import { MaintenancePortal } from './components/MaintenancePortal';
import { PublicPortal } from './components/PublicPortal';
import { ROLE_LOGIN_CONFIGS } from './components/RoleLoginPages';
import {
  auth,
  formatFirebaseAuthError,
  logOutFirebase,
  signInWithGoogle,
  testFirestoreConnection,
} from './lib/firebase';
import {
  confirmReportInFirestore,
  createAuditLogInFirestore,
  createRoadReportInFirestore,
  ensureUserProfileInFirestore,
  fetchAllRoadReportsFromFirestore,
  fetchAuditLogsAdmin,
  fetchDepartmentsFromFirestore,
  fetchNotificationsForUser,
  fetchReportHistoryFromFirestore,
  fetchRoadHealthFromFirestore,
  fetchTeamsFromFirestore,
  fetchUsersAdmin,
  getInitialCivicDataset,
  markNotificationReadInFirestore,
  saveRoadImageEvidenceToFirestore,
  seedBengaluruDatasetToFirestore,
  updateRoadReportInFirestore,
  updateSystemConfigInFirestore,
  updateUserRoleInFirestore,
} from './services/dataStore';
import { invalidateRegionValidationCache } from './services/roadImageValidation';
import type {
  AuditLog,
  ComplaintStatus,
  Department,
  MaintenanceTeam,
  MonitoredStreetRecord,
  NotificationItem,
  ReportHistoryEntry,
  RoadHealthRecord,
  RoadReport,
  SystemConfig,
  UserProfile,
  UserRole,
} from './types/roadvision';

type PublicSection = 'home' | 'about' | 'how-it-works' | 'map' | 'stats' | 'road-monitor' | 'auth';

const ROLE_SLUGS: Record<string, UserRole> = {
  citizen: 'citizen',
  official: 'official',
  maintenance: 'maintenance',
  admin: 'admin',
};

function parseLocationAuthState(): { section: PublicSection; role: UserRole | null } {
  if (typeof window === 'undefined') {
    return { section: 'home', role: null };
  }
  const cleanPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (cleanPath === '/login') {
    return { section: 'auth', role: null };
  }
  if (cleanPath.startsWith('/login/')) {
    const slug = cleanPath.slice('/login/'.length);
    return { section: 'auth', role: ROLE_SLUGS[slug] ?? null };
  }
  return { section: 'home', role: null };
}

interface ToastBanner {
  id: string;
  title: string;
  message: string;
}

function RoadVisionApp() {
  const initialDataset = getInitialCivicDataset();
  const initialRoute = parseLocationAuthState();

  const [publicSection, setPublicSection] = useState<PublicSection>(initialRoute.section);
  const [selectedLoginRole, setSelectedLoginRole] = useState<UserRole | null>(initialRoute.role);
  const [signedInMismatchUser, setSignedInMismatchUser] = useState<UserProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeWorkspaceRole, setActiveWorkspaceRole] = useState<UserRole>('citizen');
  const [citizenTab, setCitizenTab] = useState<CitizenTab>('overview');
  const [govTab, setGovTab] = useState<GovTab>('overview');
  const [showMonitorInWorkspace, setShowMonitorInWorkspace] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const selectedLoginRoleRef = useRef<UserRole | null>(initialRoute.role);
  const requestedLoginRoleRef = useRef<UserRole | null>(null);
  const popupInFlightRef = useRef(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  const [reports, setReports] = useState<RoadReport[]>(initialDataset.reports);
  const [departments, setDepartments] = useState<Department[]>(initialDataset.departments);
  const [teams, setTeams] = useState<MaintenanceTeam[]>(initialDataset.teams);
  const [roadHealth, setRoadHealth] = useState<RoadHealthRecord[]>(initialDataset.roadHealth);
  const [notifications, setNotifications] = useState<NotificationItem[]>(initialDataset.notifications);
  const [historyMap, setHistoryMap] = useState<Record<string, ReportHistoryEntry[]>>(initialDataset.historyByReport);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(initialDataset.auditLogs);
  const [usersList, setUsersList] = useState<UserProfile[]>(initialDataset.users);
  const [systemConfig, setSystemConfig] = useState<SystemConfig>(initialDataset.config);

  const [selectedReport, setSelectedReport] = useState<RoadReport | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<ReportHistoryEntry[]>([]);
  const [toasts, setToasts] = useState<ToastBanner[]>([]);

  const pushToast = useCallback((title: string, message: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [...prev.slice(-2), { id, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  // Test Firestore connectivity on boot & load public records
  useEffect(() => {
    let active = true;
    testFirestoreConnection().then(async (connected) => {
      if (!connected || !active) return;
      try {
        const [fsReports, fsDepts, fsTeams, fsHealth] = await Promise.all([
          fetchAllRoadReportsFromFirestore(),
          fetchDepartmentsFromFirestore(),
          fetchTeamsFromFirestore(),
          fetchRoadHealthFromFirestore(),
        ]);
        if (!active) return;
        if (fsReports.length > 0) setReports(fsReports);
        if (fsDepts.length > 0) setDepartments(fsDepts);
        if (fsTeams.length > 0) setTeams(fsTeams);
        if (fsHealth.length > 0) setRoadHealth(fsHealth);
      } catch {
        // Keep seeded Bengaluru data if Firestore is initially empty
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Sync browser back/forward navigation for /login and /login/<role>
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseLocationAuthState();
      selectedLoginRoleRef.current = parsed.role;
      setSelectedLoginRole(parsed.role);
      setPublicSection(parsed.section);
      setAuthError(null);
      setSignedInMismatchUser(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Close profile popover on outside click or Escape
  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(ev.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  const navigatePublicSection = useCallback((sec: PublicSection) => {
    setPublicSection(sec);
    if (sec === 'auth') {
      const rolePath = selectedLoginRoleRef.current ? `/login/${selectedLoginRoleRef.current}` : '/login';
      if (window.location.pathname !== rolePath) {
        window.history.pushState({}, '', rolePath);
      }
    } else if (window.location.pathname.startsWith('/login')) {
      window.history.pushState({}, '', '/');
    }
  }, []);

  const handleSelectLoginRole = useCallback((role: UserRole | null) => {
    selectedLoginRoleRef.current = role;
    setSelectedLoginRole(role);
    setPublicSection('auth');
    setAuthError(null);
    setSignedInMismatchUser(null);
    const targetPath = role ? `/login/${role}` : '/login';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  const authenticateFirebaseUserForRole = useCallback(
    async (fbUser: FirebaseUser, targetRole: UserRole | null) => {
      const profile = await ensureUserProfileInFirestore({
        uid: fbUser.uid,
        displayName: fbUser.displayName,
        email: fbUser.email,
      });

      if (targetRole && profile.role !== 'admin' && profile.role !== targetRole) {
        const targetLabel = ROLE_LOGIN_CONFIGS[targetRole].title.replace(' Login', '');
        const assignedLabel = ROLE_LOGIN_CONFIGS[profile.role].title.replace(' Login', '');
        setCurrentUser(null);
        setSignedInMismatchUser(profile);
        setPublicSection('auth');
        selectedLoginRoleRef.current = targetRole;
        setSelectedLoginRole(targetRole);
        setAuthError(
          `Access denied for ${targetLabel} Portal: your Google account (${fbUser.email || profile.displayName}) currently has ${assignedLabel} permissions. Ask a Platform Administrator to assign the ${targetLabel} role, or sign in with an authorized account.`,
        );
        return;
      }

      const resolvedWorkspaceRole = targetRole || profile.role;
      setSignedInMismatchUser(null);
      setAuthError(null);
      setCurrentUser(profile);
      setActiveWorkspaceRole(resolvedWorkspaceRole);
      requestedLoginRoleRef.current = null;
      if (window.location.pathname.startsWith('/login')) {
        window.history.replaceState({}, '', '/');
      }

      const [fsNotifs, fsUsers, fsLogs] = await Promise.all([
        fetchNotificationsForUser(fbUser.uid),
        profile.role === 'admin' ? fetchUsersAdmin() : Promise.resolve([]),
        profile.role === 'admin' || profile.role === 'official'
          ? fetchAuditLogsAdmin()
          : Promise.resolve([]),
      ]);
      if (fsNotifs.length > 0) setNotifications(fsNotifs);
      if (fsUsers.length > 0) setUsersList(fsUsers);
      if (fsLogs.length > 0) setAuditLogs(fsLogs);
    },
    [],
  );

  // Subscribe to Firebase Auth changes
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (popupInFlightRef.current) {
        setAuthReady(true);
        return;
      }
      if (fbUser) {
        try {
          const targetRole = requestedLoginRoleRef.current ?? selectedLoginRoleRef.current;
          await authenticateFirebaseUserForRole(fbUser, targetRole);
        } catch (err) {
          console.error('Failed to sync user profile:', err);
          setAuthError(formatFirebaseAuthError(err));
        }
      } else {
        setCurrentUser(null);
        setSignedInMismatchUser(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [authenticateFirebaseUserForRole]);

  // Real-time Server-Sent Events stream
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('report_update', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data);
        if (parsed?.payload?.title) {
          pushToast(parsed.payload.title, parsed.payload.message);
        }
      } catch {
        // ignore malformed event
      }
    });
    return () => es.close();
  }, [pushToast]);

  const handleSignInForRole = async (role: UserRole) => {
    popupInFlightRef.current = true;
    requestedLoginRoleRef.current = role;
    selectedLoginRoleRef.current = role;
    setSelectedLoginRole(role);
    setAuthLoading(true);
    setAuthError(null);
    setSignedInMismatchUser(null);
    try {
      const cred = await signInWithGoogle();
      setFirebaseUser(cred.user);
      await authenticateFirebaseUserForRole(cred.user, role);
    } catch (err: unknown) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      popupInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setAuthError(null);
    setSignedInMismatchUser(null);
    if (auth.currentUser) {
      await logOutFirebase();
    }
  };

  const handleOpenAssignedPortal = () => {
    if (!signedInMismatchUser) return;
    const assigned = signedInMismatchUser;
    setCurrentUser(assigned);
    setActiveWorkspaceRole(assigned.role);
    setSignedInMismatchUser(null);
    setAuthError(null);
    requestedLoginRoleRef.current = null;
    if (window.location.pathname.startsWith('/login')) {
      window.history.replaceState({}, '', '/');
    }
  };

  const handleSignOut = async () => {
    requestedLoginRoleRef.current = null;
    selectedLoginRoleRef.current = null;
    setSelectedLoginRole(null);
    setSignedInMismatchUser(null);
    setAuthError(null);
    if (firebaseUser) {
      await logOutFirebase();
    }
    setCurrentUser(null);
    setPublicSection('home');
    if (window.location.pathname.startsWith('/login')) {
      window.history.replaceState({}, '', '/');
    }
  };

  const handleOpenReportDetails = async (report: RoadReport) => {
    setSelectedReport(report);
    if (firebaseUser && !report.isSimulated) {
      try {
        const fsHist = await fetchReportHistoryFromFirestore(report.id);
        setSelectedHistory(fsHist.length > 0 ? fsHist : historyMap[report.id] || []);
        return;
      } catch {
        // Fallback to local history
      }
    }
    setSelectedHistory(historyMap[report.id] || []);
  };

  const broadcastEvent = async (title: string, message: string, severity = 'MEDIUM', reportId?: string) => {
    try {
      await fetch('/api/events/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType: 'report_update', title, message, severity, reportId }),
      });
    } catch {
      // Non-blocking
    }
  };

  const handleSubmitNewReport = async (
    payload: Omit<RoadReport, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<RoadReport> => {
    const nowIso = new Date().toISOString();
    let newId = `rpt_${Date.now()}`;

    if (firebaseUser) {
      newId = await createRoadReportInFirestore(payload);
      await createAuditLogInFirestore({
        actorUid: payload.createdByUid,
        actorName: payload.reporterAlias,
        action: 'CREATE_ROAD_REPORT',
        targetId: payload.complaintId,
        details: `Submitted ${payload.damageType} in ${payload.ward} (Priority ${payload.priorityScore}).`,
      });
    }

    const created: RoadReport = {
      ...payload,
      id: newId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setReports((prev) => [created, ...prev]);
    setHistoryMap((prev) => ({
      ...prev,
      [newId]: [
        {
          id: `h_${Date.now()}`,
          previousStatus: 'None',
          newStatus: created.status,
          changedByUid: created.createdByUid,
          changedByName: created.reporterAlias,
          remarks: 'Submitted with AI computer vision analysis & geospatial priority scoring.',
          createdAt: nowIso,
        },
      ],
    }));

    setNotifications((prev) => [
      {
        id: `n_${Date.now()}`,
        userId: payload.createdByUid,
        title: 'Complaint Registered',
        message: `${payload.complaintId} (${payload.ward}) classified as ${payload.severity}.`,
        reportId: newId,
        isRead: false,
        createdAt: nowIso,
      },
      ...prev,
    ]);

    await broadcastEvent(
      `New ${payload.severity} Road Report`,
      `${payload.complaintId}: ${payload.damageType} in ${payload.ward} (Priority ${payload.priorityScore}/100).`,
      payload.severity,
      newId,
    );

    return created;
  };

  const handleConfirmDamage = async (report: RoadReport) => {
    const actorUid = currentUser?.uid || 'anon_citizen';
    const actorName = currentUser?.displayName || 'Citizen';
    if (firebaseUser && !report.isSimulated) {
      await confirmReportInFirestore(report, actorUid, actorName);
    }

    const updatedPriority = Math.min(100, report.priorityScore + 3);
    const nowIso = new Date().toISOString();

    setReports((prev) =>
      prev.map((r) =>
        r.id === report.id
          ? { ...r, confirmationsCount: r.confirmationsCount + 1, priorityScore: updatedPriority, updatedAt: nowIso }
          : r,
      ),
    );
    if (selectedReport?.id === report.id) {
      setSelectedReport((prev) =>
        prev ? { ...prev, confirmationsCount: prev.confirmationsCount + 1, priorityScore: updatedPriority } : prev,
      );
    }
    pushToast('Confirmation Recorded', `Priority boosted for ${report.complaintId} (${updatedPriority}/100).`);
  };

  const handleOfficialUpdate = async (
    report: RoadReport,
    updates: Partial<RoadReport> & { humanVerified?: boolean },
    remarks: string,
  ) => {
    const nowIso = new Date().toISOString();
    const { humanVerified, ...reportPatch } = updates;
    const updatedAi = report.aiAnalysis
      ? {
          ...report.aiAnalysis,
          humanVerified: humanVerified ?? report.aiAnalysis.humanVerified,
          verifiedBy: currentUser?.displayName,
        }
      : undefined;

    if (firebaseUser && !report.isSimulated) {
      await updateRoadReportInFirestore(report.id, reportPatch, {
        previousStatus: report.status,
        newStatus: updates.status || report.status,
        changedByUid: currentUser!.uid,
        changedByName: currentUser!.displayName,
        remarks,
      });
    }

    const merged: RoadReport = {
      ...report,
      ...reportPatch,
      aiAnalysis: updatedAi,
      updatedAt: nowIso,
    };

    invalidateRegionValidationCache(report.id);

    if (reportPatch.afterImageUrl || reportPatch.beforeImageUrl || reportPatch.status) {
      fetch('/api/road-evidence/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: report.id,
          lat: report.latitude,
          lng: report.longitude,
          roadName: report.address,
          locality: report.ward,
        }),
      }).catch(() => {});
    }

    if (firebaseUser) {
      if (reportPatch.beforeImageUrl) {
        saveRoadImageEvidenceToFirestore({
          road_report_id: report.id,
          image_url: reportPatch.beforeImageUrl,
          image_source: 'Maintenance Crew Upload',
          image_type: 'BEFORE_REPAIR',
          latitude: report.latitude,
          longitude: report.longitude,
          captured_at: nowIso,
          license: 'Municipal Record',
          attribution: `${currentUser?.displayName || 'Crew'} · Before Repair Photo`,
          verification_status: 'VERIFIED',
          uploaded_by: currentUser?.uid || firebaseUser.uid,
        }).catch(() => {});
      }
      if (reportPatch.afterImageUrl) {
        saveRoadImageEvidenceToFirestore({
          road_report_id: report.id,
          image_url: reportPatch.afterImageUrl,
          image_source: 'Maintenance Crew Verification Upload',
          image_type: 'AFTER_REPAIR',
          latitude: report.latitude,
          longitude: report.longitude,
          captured_at: nowIso,
          license: 'Municipal Record',
          attribution: `${currentUser?.displayName || 'Crew'} · Post-Repair Completion Photo`,
          verification_status:
            reportPatch.repairVerificationStatus === 'VERIFIED_REPAIRED' ? 'VERIFIED' : 'PENDING',
          uploaded_by: currentUser?.uid || firebaseUser.uid,
        }).catch(() => {});
      }
    }

    setReports((prev) => prev.map((r) => (r.id === report.id ? merged : r)));
    if (selectedReport?.id === report.id) {
      setSelectedReport(merged);
      const entry: ReportHistoryEntry = {
        id: `h_${Date.now()}`,
        previousStatus: report.status,
        newStatus: merged.status,
        changedByUid: currentUser?.uid || 'official',
        changedByName: currentUser?.displayName || 'Official',
        remarks,
        createdAt: nowIso,
      };
      setSelectedHistory((prev) => [...prev, entry]);
      setHistoryMap((prev) => ({ ...prev, [report.id]: [...(prev[report.id] || []), entry] }));
    }

    setAuditLogs((prev) => [
      {
        id: `log_${Date.now()}`,
        actorUid: currentUser?.uid || 'official',
        actorName: currentUser?.displayName || 'Official',
        action: 'UPDATE_COMPLAINT_STATUS',
        targetId: report.complaintId,
        details: remarks,
        createdAt: nowIso,
      },
      ...prev,
    ]);

    pushToast('Dispatch Updated', `${report.complaintId} updated to ${merged.status}.`);
  };

  const handleCitizenVerifyRepair = async (report: RoadReport, accepted: boolean, feedback: string) => {
    const newStatus: ComplaintStatus = accepted ? 'Closed' : 'Repair In Progress';
    await handleOfficialUpdate(
      report,
      { status: newStatus, citizenFeedback: feedback },
      accepted ? `Citizen verified repair: ${feedback}` : `Citizen flagged incomplete repair: ${feedback}`,
    );
  };

  const handleRunEscalationSweep = async (): Promise<number> => {
    const nowMs = Date.now();
    const slaMs = systemConfig.escalationSlaHours * 3600 * 1000;
    let escalatedCount = 0;

    const nextReports = reports.map((r) => {
      const open = !['Resolved', 'Citizen Verification Pending', 'Closed', 'Rejected'].includes(r.status);
      const ageMs = nowMs - new Date(r.createdAt).getTime();
      if (open && r.severity === 'CRITICAL' && !r.escalated && ageMs >= slaMs) {
        escalatedCount += 1;
        return {
          ...r,
          escalated: true,
          escalationReason: `Auto-escalated: Critical issue open beyond ${systemConfig.escalationSlaHours}h SLA.`,
          updatedAt: new Date().toISOString(),
        };
      }
      return r;
    });

    if (escalatedCount > 0) {
      setReports(nextReports);
      await broadcastEvent(
        'SLA Auto-Escalation Triggered',
        `${escalatedCount} critical complaint(s) exceeded ${systemConfig.escalationSlaHours}h SLA and were escalated.`,
        'CRITICAL',
      );
    }
    return escalatedCount;
  };

  const handleUpdateTeamAvailability = async (teamId: string, availability: MaintenanceTeam['availability']) => {
    setTeams((prev) =>
      prev.map((t) => (t.id === teamId ? { ...t, availability, updatedAt: new Date().toISOString() } : t)),
    );
    pushToast('Crew Status Updated', `Team availability set to ${availability}.`);
  };

  const handleSeedFirestore = async () => {
    if (!firebaseUser) return;
    await seedBengaluruDatasetToFirestore(firebaseUser.uid);
    const fsReports = await fetchAllRoadReportsFromFirestore();
    if (fsReports.length > 0) setReports(fsReports);
    pushToast('Cloud Database Seeded', 'Bengaluru municipal dataset synced to Cloud Firestore.');
  };

  const handleApproveStreetForRepair = async (street: MonitoredStreetRecord) => {
    const alreadyQueued = reports.some(
      (r) =>
        Math.abs(r.latitude - street.lat) < 0.0003 &&
        Math.abs(r.longitude - street.lng) < 0.0003 &&
        !['Closed', 'Rejected'].includes(r.status),
    );
    if (alreadyQueued) {
      pushToast('Approved for Repair', `${street.streetName} is already active in the repair queue.`);
      return;
    }
    const sev = street.dangerLevel;
    const priorityMap: Record<MonitoredStreetRecord['dangerLevel'], number> = {
      CRITICAL: 90,
      HIGH: 76,
      MEDIUM: 58,
      LOW: 40,
    };
    const damageLabel =
      street.damageType === 'waterlogging'
        ? 'Waterlogging'
        : street.damageType === 'crack'
          ? 'Road cracks'
          : street.damageType === 'excavation'
            ? 'Surface deterioration'
            : 'Pothole';

    const dept = departments[0];
    await handleSubmitNewReport({
      complaintId: `RVA-MON-${String(Date.now()).slice(-5)}`,
      createdByUid: currentUser?.uid || 'official_monitor',
      reporterAlias: currentUser?.displayName || 'Bengaluru Monitor Official',
      damageType: damageLabel,
      description: `Verified from Bengaluru Road Condition Monitor (${street.zone} Zone): ${street.dangerReason}`,
      latitude: street.lat,
      longitude: street.lng,
      address: `${street.streetName}, ${street.area}, Bengaluru`,
      ward: street.ward || street.area,
      severity: sev,
      priorityScore: priorityMap[sev] ?? 72,
      status: 'Verified',
      departmentId: dept?.id,
      departmentName: dept?.departmentName || 'BBMP Road Infrastructure Division',
      mediaUrls: [street.beforeCapture?.imageUrl || street.primaryImageUrl].filter(Boolean),
      beforeImageUrl: street.beforeCapture?.imageUrl || street.primaryImageUrl,
      isBlockingTraffic: sev === 'CRITICAL' || sev === 'HIGH',
      isSafetyHazard: sev !== 'LOW',
      confirmationsCount: 1,
      escalated: sev === 'CRITICAL',
    });
    pushToast('Approved for Repairing Process', `${street.streetName} added to the municipal repair workflow.`);
  };

  // Top-level Public Navigation Shell when user is not inside a role portal
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#FDFDFD] text-[#030303] flex flex-col">
        {/* Sticky 65px Paper-white Technical Mint Top Bar */}
        <header className="no-print sticky top-0 z-30 h-[65px] bg-[#FDFDFD]/85 backdrop-blur-[4px] border-b border-black/15">
          <div className="max-w-[1280px] mx-auto px-6 h-full flex items-center justify-between gap-8">
            <button
              type="button"
              onClick={() => navigatePublicSection('home')}
              className="inline-flex items-center gap-2.5 text-base font-display font-semibold tracking-tight text-[#030303] whitespace-nowrap shrink-0"
            >
              <span className="w-6 h-6 rounded-[6px] bg-[#72E3AD] border border-[#0A844E]/40 flex items-center justify-center shrink-0">
                <span className="w-2.5 h-2.5 bg-[#030303] rotate-45 block" />
              </span>
              <span>RoadVision AI</span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-[14px] font-display font-medium text-[#464646]">
              {[
                { id: 'about', label: 'Platform' },
                { id: 'how-it-works', label: 'How It Works' },
                { id: 'map', label: 'Road Map' },
                { id: 'road-monitor', label: 'Condition Monitor' },
                { id: 'stats', label: 'Statistics' },
              ].map((link) => {
                const isActive = publicSection === link.id;
                return (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => navigatePublicSection(link.id as PublicSection)}
                    className={`relative py-1 transition-colors whitespace-nowrap shrink-0 hover:text-[#0A844E] ${
                      isActive ? 'text-[#030303]' : ''
                    }`}
                  >
                    {link.label}
                    {isActive && (
                      <motion.span
                        layoutId="rv-public-nav-indicator"
                        transition={{ duration: 0.22, ease: RV_EASE }}
                        className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#3FCF8E]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleSelectLoginRole(null)}
                className="px-2.5 h-[34px] text-[13px] font-display font-medium text-[#030303] rounded-[6px] hover:text-[#0A844E] transition-colors whitespace-nowrap shrink-0"
              >
                {authReady ? 'Sign in' : 'Loading...'}
              </button>
              <button
                type="button"
                onClick={() => handleSelectLoginRole('citizen')}
                className="rv-btn-mint px-3 h-[30px] text-[13px] font-display font-semibold inline-flex items-center justify-center whitespace-nowrap shrink-0"
              >
                Report Issue
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-[1280px] w-full mx-auto px-6 pt-10">
          <AnimatePresence mode="wait">
            <motion.div
              key={publicSection}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: RV_EASE }}
            >
              <PublicPortal
                activeSection={publicSection}
                onNavigate={navigatePublicSection}
                reports={reports}
                teams={teams}
                roadHealth={roadHealth}
                onSelectReport={handleOpenReportDetails}
                selectedLoginRole={selectedLoginRole}
                onSelectLoginRole={handleSelectLoginRole}
                onSignInForRole={handleSignInForRole}
                onSwitchAccount={handleSwitchAccount}
                onOpenAssignedPortal={handleOpenAssignedPortal}
                signedInMismatchUser={signedInMismatchUser}
                authLoading={authLoading}
                authError={authError}
              />
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="no-print border-t border-black/15 bg-[#FDFDFD] pt-14 pb-24 px-6 text-[13px] text-[#696969]">
          <div className="max-w-[1280px] mx-auto space-y-12">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
              <div className="md:col-span-4 space-y-4">
                <button
                  type="button"
                  onClick={() => navigatePublicSection('home')}
                  className="inline-flex items-center gap-2.5 text-base font-display font-semibold tracking-tight text-[#030303]"
                >
                  <span className="w-6 h-6 rounded-[6px] bg-[#72E3AD] border border-[#0A844E]/40 flex items-center justify-center shrink-0">
                    <span className="w-2.5 h-2.5 bg-[#030303] rotate-45 block" />
                  </span>
                  <span>RoadVision AI</span>
                </button>
                <p className="text-[13px] text-[#696969] leading-relaxed max-w-xs">
                  Paper-white civic telemetry for Bengaluru road inspection, computer vision defect triage, and verified municipal resurfacing.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const input = form.elements.namedItem('civicEmail') as HTMLInputElement | null;
                    if (input && input.value.trim()) {
                      pushToast('Ward Digest Registered', `Alerts enabled for ${input.value.trim()}.`);
                      input.value = '';
                    }
                  }}
                  className="flex items-center gap-2 max-w-xs pt-1"
                >
                  <input
                    name="civicEmail"
                    type="email"
                    required
                    placeholder="Your email"
                    className="flex-1 h-[32px] px-3 text-xs text-[#030303] bg-white border border-black/15 rounded-[6px] focus:outline-none focus:border-[#0A844E]"
                  />
                  <button
                    type="submit"
                    className="rv-btn-mint h-[32px] px-3 text-xs font-display font-semibold shrink-0"
                  >
                    Subscribe
                  </button>
                </form>
              </div>

              <div className="md:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-8">
                <div className="space-y-3">
                  <p className="text-xs font-display font-semibold text-[#030303]">Platform</p>
                  <ul className="space-y-2">
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('about')} className="hover:text-[#0A844E] transition-colors">
                        Architecture
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('how-it-works')} className="hover:text-[#0A844E] transition-colors">
                        Vision Pipeline
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('map')} className="hover:text-[#0A844E] transition-colors">
                        GIS Explorer
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('road-monitor')} className="hover:text-[#0A844E] transition-colors">
                        Condition Monitor
                      </button>
                    </li>
                  </ul>
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-display font-semibold text-[#030303]">Telemetry</p>
                  <ul className="space-y-2">
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('stats')} className="hover:text-[#0A844E] transition-colors">
                        Ward Statistics
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('road-monitor')} className="hover:text-[#0A844E] transition-colors">
                        Before &amp; After Proof
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('map')} className="hover:text-[#0A844E] transition-colors">
                        Corridor Heatmaps
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => navigatePublicSection('how-it-works')} className="hover:text-[#0A844E] transition-colors">
                        Priority Scoring
                      </button>
                    </li>
                  </ul>
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-display font-semibold text-[#030303]">Role Portals</p>
                  <ul className="space-y-2">
                    <li>
                      <button type="button" onClick={() => handleSelectLoginRole('citizen')} className="hover:text-[#0A844E] transition-colors">
                        Citizen Login
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => handleSelectLoginRole('official')} className="hover:text-[#0A844E] transition-colors">
                        Government Official
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => handleSelectLoginRole('maintenance')} className="hover:text-[#0A844E] transition-colors">
                        Maintenance Crew
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => handleSelectLoginRole('admin')} className="hover:text-[#0A844E] transition-colors">
                        System Admin
                      </button>
                    </li>
                  </ul>
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-display font-semibold text-[#030303]">Jurisdiction</p>
                  <ul className="space-y-2 text-[#696969]">
                    <li>Greater Bengaluru Grid</li>
                    <li>BBMP Engineering Zones</li>
                    <li className="font-mono text-xs text-[#464646]">{reports.length} Tracked Reports</li>
                    <li className="font-mono text-xs text-[#0A844E]">Public Verification Open</li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="pt-6 border-t border-black/10 flex flex-wrap items-center justify-between gap-4 text-xs text-[#696969]">
              <span>© 2026 RoadVision AI · Intelligent Urban Road Infrastructure Platform</span>
              <span className="font-mono">Bengaluru Municipal Grid · Public Transparency Portal</span>
            </div>
          </div>
        </footer>

        <AnimatePresence>
          {selectedReport && (
            <ComplaintDetailModal
              key={selectedReport.id}
              report={selectedReport}
              history={selectedHistory}
              currentUser={null}
              departments={departments}
              teams={teams}
              onClose={() => setSelectedReport(null)}
              onConfirmDamage={handleConfirmDamage}
              onOfficialUpdate={handleOfficialUpdate}
              onCitizenVerifyRepair={handleCitizenVerifyRepair}
            />
          )}
        </AnimatePresence>

        {/* Floating Public MagnificationDock */}
        {!selectedReport && (
          <div className="no-print fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-40 pointer-events-auto">
            <MagnificationDock
              items={[
                {
                  icon: <Home size={18} />,
                  label: 'Home',
                  active: publicSection === 'home',
                  onClick: () => navigatePublicSection('home'),
                },
                {
                  icon: <Layers size={18} />,
                  label: 'Platform',
                  active: publicSection === 'about',
                  onClick: () => navigatePublicSection('about'),
                },
                {
                  icon: <Sparkles size={18} />,
                  label: 'How It Works',
                  active: publicSection === 'how-it-works',
                  onClick: () => navigatePublicSection('how-it-works'),
                },
                {
                  icon: <MapIcon size={18} />,
                  label: 'Road Map',
                  active: publicSection === 'map',
                  onClick: () => navigatePublicSection('map'),
                },
                {
                  icon: <Activity size={18} />,
                  label: 'Condition Monitor',
                  active: publicSection === 'road-monitor',
                  onClick: () => navigatePublicSection('road-monitor'),
                },
                {
                  icon: <BarChart3 size={18} />,
                  label: 'Statistics',
                  active: publicSection === 'stats',
                  onClick: () => navigatePublicSection('stats'),
                },
                {
                  icon: <ShieldCheck size={18} />,
                  label: 'Role Portals',
                  active: publicSection === 'auth',
                  onClick: () => handleSelectLoginRole(null),
                },
              ]}
              panelHeight={56}
              baseItemSize={40}
              magnification={58}
              distance={170}
              ariaLabel="Public site navigation dock"
            />
          </div>
        )}

        {/* Public Toast Notifications */}
        <div className="no-print fixed bottom-24 right-5 z-50 space-y-2 max-w-sm w-full pointer-events-none">
          <AnimatePresence initial={false}>
            {toasts.map((t) => (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, x: 24, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 24, scale: 0.96 }}
                transition={{ duration: 0.2, ease: RV_EASE }}
                className="pointer-events-auto bg-[#030303] text-white border border-black rounded-[8px] p-3.5 flex items-start justify-between gap-3 shadow-lg"
              >
                <div>
                  <p className="text-xs font-display font-semibold text-[#72E3AD]">{t.title}</p>
                  <p className="text-xs text-neutral-300 mt-0.5">{t.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                  aria-label="Dismiss notification"
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    );
  }

  // Authenticated Top-Navigation Workspace Layout (no left sidebar; Profile icon menu holds details & Sign Out)
  const effectiveRole = currentUser.role === 'admin' ? activeWorkspaceRole : currentUser.role;
  const userEmail = firebaseUser?.email || currentUser.email || 'Verified Google Account';
  const userInitials = (currentUser.displayName || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;
  const myComplaintsCount = reports.filter((r) => r.createdByUid === currentUser.uid).length;
  const openGovComplaintsCount = reports.filter((r) =>
    ['Submitted', 'AI Analysis Pending', 'Under Verification', 'Verified'].includes(r.status),
  ).length;
  const activeMaintenanceCount = reports.filter((r) =>
    ['Assigned', 'Repair In Progress'].includes(r.status),
  ).length;

  const openPublicMapFromWorkspace = () => {
    setProfileMenuOpen(false);
    setCurrentUser(null);
    setShowMonitorInWorkspace(false);
    setPublicSection('map');
  };

  const authDockItems: DockItemData[] =
    currentUser.role === 'admin'
      ? [
          {
            icon: <User size={18} />,
            label: 'Citizen Workspace',
            active: !showMonitorInWorkspace && effectiveRole === 'citizen',
            onClick: () => {
              setShowMonitorInWorkspace(false);
              setActiveWorkspaceRole('citizen');
            },
          },
          {
            icon: <Building2 size={18} />,
            label: 'Official Command',
            active: !showMonitorInWorkspace && effectiveRole === 'official',
            badgeCount: openGovComplaintsCount,
            onClick: () => {
              setShowMonitorInWorkspace(false);
              setActiveWorkspaceRole('official');
            },
          },
          {
            icon: <Wrench size={18} />,
            label: 'Maintenance Field',
            active: !showMonitorInWorkspace && effectiveRole === 'maintenance',
            badgeCount: activeMaintenanceCount,
            onClick: () => {
              setShowMonitorInWorkspace(false);
              setActiveWorkspaceRole('maintenance');
            },
          },
          {
            icon: <Shield size={18} />,
            label: 'Admin Console',
            active: !showMonitorInWorkspace && effectiveRole === 'admin',
            onClick: () => {
              setShowMonitorInWorkspace(false);
              setActiveWorkspaceRole('admin');
            },
          },
          {
            icon: <Activity size={18} />,
            label: 'Bengaluru Monitor',
            active: showMonitorInWorkspace,
            onClick: () => setShowMonitorInWorkspace(true),
          },
          {
            icon: <MapIcon size={18} />,
            label: 'Public Map',
            onClick: openPublicMapFromWorkspace,
          },
        ]
      : effectiveRole === 'citizen'
        ? [
            {
              icon: <LayoutDashboard size={18} />,
              label: 'Dashboard',
              active: !showMonitorInWorkspace && citizenTab === 'overview',
              onClick: () => {
                setShowMonitorInWorkspace(false);
                setCitizenTab('overview');
              },
            },
            {
              icon: <PlusCircle size={18} />,
              label: 'Report Issue',
              active: !showMonitorInWorkspace && citizenTab === 'submit',
              onClick: () => {
                setShowMonitorInWorkspace(false);
                setCitizenTab('submit');
              },
            },
            {
              icon: <ClipboardList size={18} />,
              label: 'My Complaints',
              active: !showMonitorInWorkspace && citizenTab === 'my-complaints',
              badgeCount: myComplaintsCount,
              onClick: () => {
                setShowMonitorInWorkspace(false);
                setCitizenTab('my-complaints');
              },
            },
            {
              icon: <MapPin size={18} />,
              label: 'Nearby Conditions',
              active: !showMonitorInWorkspace && citizenTab === 'nearby',
              onClick: () => {
                setShowMonitorInWorkspace(false);
                setCitizenTab('nearby');
              },
            },
            {
              icon: <Bell size={18} />,
              label: 'Notifications',
              active: !showMonitorInWorkspace && citizenTab === 'notifications',
              badgeCount: unreadNotifications,
              onClick: () => {
                setShowMonitorInWorkspace(false);
                setCitizenTab('notifications');
              },
            },
            {
              icon: <Activity size={18} />,
              label: 'Bengaluru Monitor',
              active: showMonitorInWorkspace,
              onClick: () => setShowMonitorInWorkspace(true),
            },
            {
              icon: <MapIcon size={18} />,
              label: 'Public Map',
              onClick: openPublicMapFromWorkspace,
            },
          ]
        : effectiveRole === 'official'
          ? [
              {
                icon: <LayoutDashboard size={18} />,
                label: 'Command Overview',
                active: !showMonitorInWorkspace && govTab === 'overview',
                onClick: () => {
                  setShowMonitorInWorkspace(false);
                  setGovTab('overview');
                },
              },
              {
                icon: <ClipboardList size={18} />,
                label: 'Complaints Queue',
                active: !showMonitorInWorkspace && govTab === 'complaints',
                badgeCount: openGovComplaintsCount,
                onClick: () => {
                  setShowMonitorInWorkspace(false);
                  setGovTab('complaints');
                },
              },
              {
                icon: <Route size={18} />,
                label: 'GIS & Routes',
                active: !showMonitorInWorkspace && govTab === 'gis-routes',
                onClick: () => {
                  setShowMonitorInWorkspace(false);
                  setGovTab('gis-routes');
                },
              },
              {
                icon: <Sparkles size={18} />,
                label: 'AI Analysis Center',
                active: !showMonitorInWorkspace && govTab === 'ai-center',
                onClick: () => {
                  setShowMonitorInWorkspace(false);
                  setGovTab('ai-center');
                },
              },
              {
                icon: <CloudRain size={18} />,
                label: 'Weather & Risk',
                active: !showMonitorInWorkspace && govTab === 'predictive',
                onClick: () => {
                  setShowMonitorInWorkspace(false);
                  setGovTab('predictive');
                },
              },
              {
                icon: <Activity size={18} />,
                label: 'Bengaluru Monitor',
                active: showMonitorInWorkspace,
                onClick: () => setShowMonitorInWorkspace(true),
              },
              {
                icon: <MapIcon size={18} />,
                label: 'Public Map',
                onClick: openPublicMapFromWorkspace,
              },
            ]
          : [
              {
                icon: <Wrench size={18} />,
                label: 'Field Tasks',
                active: !showMonitorInWorkspace,
                badgeCount: activeMaintenanceCount,
                onClick: () => setShowMonitorInWorkspace(false),
              },
              {
                icon: <Activity size={18} />,
                label: 'Bengaluru Monitor',
                active: showMonitorInWorkspace,
                onClick: () => setShowMonitorInWorkspace(true),
              },
              {
                icon: <MapIcon size={18} />,
                label: 'Public Map',
                onClick: openPublicMapFromWorkspace,
              },
            ];

  return (
    <div className="min-h-screen bg-[#FDFDFD] text-[#030303] flex flex-col">
      {/* Sticky 65px Top Header Bar */}
      <header className="no-print sticky top-0 z-30 h-[65px] bg-[#FDFDFD]/85 backdrop-blur-[4px] border-b border-black/15">
        <div className="max-w-[1280px] mx-auto px-6 h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setShowMonitorInWorkspace(false)}
              className="inline-flex items-center gap-2.5 text-base font-display font-semibold tracking-tight text-[#030303] whitespace-nowrap shrink-0"
            >
              <span className="w-6 h-6 rounded-[6px] bg-[#72E3AD] border border-[#0A844E]/40 flex items-center justify-center shrink-0">
                <span className="w-2.5 h-2.5 bg-[#030303] rotate-45 block" />
              </span>
              <span>RoadVision AI</span>
            </button>
            <span className="hidden sm:inline-block h-4 w-px bg-black/15" />
            <span className="hidden sm:inline-block text-xs font-display font-medium text-[#696969] truncate">
              {showMonitorInWorkspace
                ? 'Bengaluru Road Condition Monitor'
                : effectiveRole === 'citizen'
                  ? 'Citizen Portal'
                  : effectiveRole === 'official'
                    ? 'Government Authority'
                    : effectiveRole === 'maintenance'
                      ? 'Field Maintenance'
                      : 'System Administration'}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-[14px] font-display font-medium text-[#464646]">
            <button
              type="button"
              onClick={() => setShowMonitorInWorkspace(false)}
              className={`relative py-1 transition-colors whitespace-nowrap shrink-0 hover:text-[#0A844E] ${
                !showMonitorInWorkspace ? 'text-[#030303]' : ''
              }`}
            >
              {effectiveRole === 'citizen'
                ? 'Citizen Workspace'
                : effectiveRole === 'official'
                  ? 'Command Center'
                  : effectiveRole === 'maintenance'
                    ? 'Field Tasks'
                    : 'Admin Console'}
              {!showMonitorInWorkspace && (
                <motion.span
                  layoutId="rv-auth-nav-indicator"
                  transition={{ duration: 0.22, ease: RV_EASE }}
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#3FCF8E]"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowMonitorInWorkspace(true)}
              className={`relative py-1 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 hover:text-[#0A844E] ${
                showMonitorInWorkspace ? 'text-[#030303]' : ''
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>Bengaluru Monitor</span>
              {showMonitorInWorkspace && (
                <motion.span
                  layoutId="rv-auth-nav-indicator"
                  transition={{ duration: 0.22, ease: RV_EASE }}
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#3FCF8E]"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setProfileMenuOpen(false);
                setCurrentUser(null);
                setShowMonitorInWorkspace(false);
                setPublicSection('map');
              }}
              className="relative py-1 inline-flex items-center gap-1.5 hover:text-[#0A844E] transition-colors whitespace-nowrap shrink-0"
            >
              <MapIcon className="w-4 h-4" />
              <span>Public Portal &amp; Map</span>
            </button>
          </nav>

          {/* Profile Icon & Account Details Popover */}
          <div className="relative shrink-0" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((prev) => !prev)}
              aria-label="Open account profile"
              aria-expanded={profileMenuOpen}
              className="inline-flex items-center gap-2 p-1 pr-2.5 rounded-full border border-black/15 bg-white hover:border-black/35 transition-colors"
            >
              {firebaseUser?.photoURL ? (
                <img
                  src={firebaseUser.photoURL}
                  alt={currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-black/15"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#030303] text-[#72E3AD] flex items-center justify-center text-xs font-display font-semibold">
                  {userInitials || <User className="w-4 h-4" />}
                </div>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#696969] transition-transform duration-200 ${
                  profileMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <AnimatePresence>
              {profileMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={{ duration: 0.16, ease: RV_EASE }}
                  className="origin-top-right absolute right-0 mt-2 w-80 bg-white border border-black/20 rounded-[12px] z-50 overflow-hidden shadow-lg"
                >
                {/* Person Details */}
                <div className="p-4 bg-[#030303] text-white flex items-start gap-3">
                  {firebaseUser?.photoURL ? (
                    <img
                      src={firebaseUser.photoURL}
                      alt={currentUser.displayName}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-full object-cover border border-white/20 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-full bg-[#72E3AD] text-[#030303] flex items-center justify-center text-sm font-display font-semibold shrink-0">
                      {userInitials || <User className="w-5 h-5" />}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-display font-semibold text-white truncate">{currentUser.displayName}</p>
                    <p className="text-xs text-neutral-300 flex items-center gap-1.5 truncate">
                      <Mail className="w-3 h-3 shrink-0 text-neutral-400" />
                      <span className="truncate">{userEmail}</span>
                    </p>
                    <p className="text-[11px] font-mono text-[#72E3AD] uppercase tracking-wide pt-0.5">
                      {currentUser.role} account
                    </p>
                  </div>
                </div>

                {/* Account Metadata */}
                <div className="px-4 py-3 border-b border-black/10 grid grid-cols-2 gap-2.5 text-xs bg-[#FDFDFD]">
                  <div className="flex items-center gap-1.5 text-[#464646]">
                    <MapPin className="w-3.5 h-3.5 text-[#696969] shrink-0" />
                    <span className="truncate">{currentUser.ward || 'Bengaluru'}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[#030303] justify-end">
                    <Award className="w-3.5 h-3.5 text-[#0A844E] shrink-0" />
                    <span className="font-mono tabular-nums">{currentUser.points} pts</span>
                  </div>
                </div>

                {/* Mobile / Quick Navigation Links */}
                <div className="p-2 border-b border-black/10 md:hidden space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMonitorInWorkspace(false);
                      setProfileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-[6px] ${
                      !showMonitorInWorkspace ? 'bg-[#72E3AD]/30 text-[#030303]' : 'text-[#464646] hover:bg-black/5'
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>Workspace</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMonitorInWorkspace(true);
                      setProfileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-[6px] ${
                      showMonitorInWorkspace ? 'bg-[#72E3AD]/30 text-[#030303]' : 'text-[#464646] hover:bg-black/5'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Bengaluru Monitor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setCurrentUser(null);
                      setShowMonitorInWorkspace(false);
                      setPublicSection('map');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#464646] hover:bg-black/5 rounded-[6px]"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>Public Portal &amp; Map</span>
                  </button>
                </div>

                {/* Admin Role Workspace Switcher */}
                {currentUser.role === 'admin' && (
                  <div className="p-3 border-b border-black/10 space-y-1.5">
                    <p className="text-[11px] font-display font-semibold text-[#696969] uppercase tracking-wider px-1">
                      Switch Portal Workspace
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { role: 'citizen' as UserRole, label: 'Citizen', icon: User },
                        { role: 'official' as UserRole, label: 'Official', icon: Building2 },
                        { role: 'maintenance' as UserRole, label: 'Maintenance', icon: Wrench },
                        { role: 'admin' as UserRole, label: 'Admin', icon: Shield },
                      ].map((item) => {
                        const Icon = item.icon;
                        const active = !showMonitorInWorkspace && effectiveRole === item.role;
                        return (
                          <button
                            key={item.role}
                            type="button"
                            onClick={() => {
                              setShowMonitorInWorkspace(false);
                              setActiveWorkspaceRole(item.role);
                              setProfileMenuOpen(false);
                            }}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
                              active
                                ? 'bg-[#72E3AD] text-[#030303] border border-[#0A844E]/40'
                                : 'bg-[#FDFDFD] text-[#464646] border border-black/10 hover:border-black/25'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sign Out */}
                <div className="p-2">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      handleSignOut();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 rounded-[6px] transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      {/* Workspace Context Sub-Bar */}
      <div className="no-print bg-white border-b border-black/15">
        <div className="max-w-[1280px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-[#696969]">
              RoadVision AI /{' '}
              {showMonitorInWorkspace
                ? 'Bengaluru Road Condition Monitor'
                : effectiveRole === 'citizen'
                  ? 'Citizen Portal'
                  : effectiveRole === 'official'
                    ? 'Government Authority'
                    : effectiveRole === 'maintenance'
                      ? 'Field Maintenance'
                      : 'Platform Administration'}
            </p>
            <h1 className="text-lg font-display font-semibold text-[#030303]">
              {showMonitorInWorkspace
                ? 'Verified Street-Level Condition & Repair Monitor'
                : effectiveRole === 'citizen'
                  ? 'Citizen Road Reporting & Transparency'
                  : effectiveRole === 'official'
                    ? 'Municipal Road Monitoring & Dispatch Center'
                    : effectiveRole === 'maintenance'
                      ? 'Field Maintenance & Evidence Operations'
                      : 'System Administration & Governance'}
            </h1>
          </div>

          <div className="text-xs text-[#464646] font-mono tabular-nums">
            Bengaluru Network · {reports.length} Active Records
          </div>
        </div>
      </div>

      <main className="flex-1 p-6 pb-24 max-w-[1280px] w-full mx-auto">
        <AnimatePresence mode="wait">
          <motion.div
            key={showMonitorInWorkspace ? 'monitor' : effectiveRole}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
          >
            {showMonitorInWorkspace ? (
              <BengaluruConditionMonitor
                currentUser={{ ...currentUser, role: effectiveRole }}
                userRole={effectiveRole}
                onApproveStreetForRepair={handleApproveStreetForRepair}
              />
            ) : (
              <>
                {effectiveRole === 'citizen' && (
            <CitizenPortal
              currentUser={currentUser}
              reports={reports}
              notifications={notifications}
              roadHealth={roadHealth}
              duplicateRadiusMeters={systemConfig.duplicateRadiusMeters}
              activeTab={citizenTab}
              onTabChange={setCitizenTab}
              onSelectReport={handleOpenReportDetails}
              onSubmitReport={handleSubmitNewReport}
              onConfirmDamage={handleConfirmDamage}
              onMarkNotificationRead={async (id) => {
                setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
                if (firebaseUser) {
                  await markNotificationReadInFirestore(id);
                }
              }}
              onUpdateProfileWard={async (ward) => {
                setCurrentUser((prev) => (prev ? { ...prev, ward } : prev));
                pushToast('Profile Updated', `Home ward set to ${ward}.`);
              }}
            />
          )}

          {effectiveRole === 'official' && (
            <GovernmentPortal
              reports={reports}
              departments={departments}
              teams={teams}
              roadHealth={roadHealth}
              slaHours={systemConfig.escalationSlaHours}
              activeTab={govTab}
              onTabChange={setGovTab}
              onSelectReport={handleOpenReportDetails}
              onRunEscalationSweep={handleRunEscalationSweep}
              onQuickAssignTeam={async (report, teamId) => {
                const team = teams.find((t) => t.id === teamId);
                if (!team) return;
                await handleOfficialUpdate(
                  report,
                  {
                    status: 'Assigned',
                    assignedTeamId: team.id,
                    assignedTeamName: team.teamName,
                  },
                  `Dispatched ${team.teamName} to ${report.ward}.`,
                );
              }}
              onHumanVerifyAI={async (report) => {
                await handleOfficialUpdate(
                  report,
                  { status: 'Verified', humanVerified: true },
                  'Authorized engineer verified AI computer vision classification.',
                );
              }}
            />
          )}

          {effectiveRole === 'maintenance' && (
            <MaintenancePortal
              currentUser={currentUser}
              reports={reports}
              teams={teams}
              onSelectReport={handleOpenReportDetails}
              onUpdateRepairProgress={async (report, updates, remarks) => {
                await handleOfficialUpdate(report, updates, remarks);
              }}
              onUpdateTeamAvailability={handleUpdateTeamAvailability}
            />
          )}

          {effectiveRole === 'admin' && (
            <AdminPortal
              users={usersList}
              departments={departments}
              teams={teams}
              reports={reports}
              auditLogs={auditLogs}
              config={systemConfig}
              isFirebaseSignedIn={Boolean(firebaseUser)}
              onUpdateUserRole={async (uid, role) => {
                if (firebaseUser) {
                  await updateUserRoleInFirestore(uid, role);
                }
                setUsersList((prev) => prev.map((u) => (u.uid === uid ? { ...u, role } : u)));
                pushToast('Role Updated', `User permissions updated to ${role}.`);
              }}
              onAddDepartment={async (dept) => {
                const created: Department = {
                  ...dept,
                  id: `dept_${Date.now()}`,
                  createdAt: new Date().toISOString(),
                };
                setDepartments((prev) => [...prev, created]);
                pushToast('Department Added', `${created.departmentName} registered.`);
              }}
              onSaveSystemConfig={async (cfg) => {
                setSystemConfig(cfg);
                if (firebaseUser) {
                  await updateSystemConfigInFirestore(cfg);
                }
                pushToast('Configuration Updated', 'AI & SLA parameters saved.');
              }}
              onSeedFirestore={handleSeedFirestore}
            />
          )}
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Complaint Detail Modal */}
      <AnimatePresence>
        {selectedReport && (
          <ComplaintDetailModal
            key={selectedReport.id}
            report={selectedReport}
            history={selectedHistory}
            currentUser={{ ...currentUser, role: effectiveRole }}
            departments={departments}
            teams={teams}
            onClose={() => setSelectedReport(null)}
            onConfirmDamage={handleConfirmDamage}
            onOfficialUpdate={handleOfficialUpdate}
            onCitizenVerifyRepair={handleCitizenVerifyRepair}
          />
        )}
      </AnimatePresence>

      {/* Floating Authenticated Workspace MagnificationDock */}
      {!selectedReport && !profileMenuOpen && (
        <div className="no-print fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-40 pointer-events-auto">
          <MagnificationDock
            items={authDockItems}
            panelHeight={56}
            baseItemSize={40}
            magnification={58}
            distance={170}
            ariaLabel="Workspace quick navigation dock"
          />
        </div>
      )}

      {/* Toast Notifications */}
      <div className="no-print fixed bottom-24 right-5 z-50 space-y-2 max-w-sm w-full pointer-events-none">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, x: 24, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.96 }}
              transition={{ duration: 0.2, ease: RV_EASE }}
              className="pointer-events-auto bg-[#030303] text-white border border-black rounded-[8px] p-3.5 flex items-start justify-between gap-3 shadow-lg"
            >
              <div>
                <p className="text-xs font-display font-semibold text-[#72E3AD]">{t.title}</p>
                <p className="text-xs text-neutral-300 mt-0.5">{t.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                aria-label="Dismiss notification"
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <RoadVisionApp />
      </ErrorBoundary>
    </MotionConfig>
  );
}

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  DEFAULT_SYSTEM_CONFIG,
  SEED_AUDIT_LOGS,
  SEED_DEPARTMENTS,
  SEED_HISTORY,
  SEED_ROAD_HEALTH,
  SEED_REPORTS,
  SEED_TEAMS,
} from '../data/bengaluruSeed';
import type {
  AuditLog,
  ComplaintStatus,
  DamageSeverity,
  Department,
  MaintenanceTeam,
  NotificationItem,
  ReportHistoryEntry,
  RoadHealthRecord,
  RoadImageEvidence,
  RoadReport,
  SystemConfig,
  UserProfile,
  UserRole,
} from '../types/roadvision';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function sanitizeForFirestore<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      out[k] = sanitizeForFirestore(v);
    }
    return out as T;
  }
  return value;
}

function clampString(val: unknown, maxLen: number, fallback?: string): string | undefined {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeRoadReportFields<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
  const cleaned = sanitizeForFirestore({ ...input }) as Record<string, unknown>;

  if ('complaintId' in cleaned) {
    cleaned.complaintId = clampString(cleaned.complaintId, 40, 'RV-BLR-2026-0000');
  }
  if ('reporterAlias' in cleaned) {
    cleaned.reporterAlias = clampString(cleaned.reporterAlias, 80, 'Civic Reporter');
  }
  if ('damageType' in cleaned) {
    cleaned.damageType = clampString(cleaned.damageType, 64, 'Road Damage');
  }
  if ('description' in cleaned) {
    cleaned.description = typeof cleaned.description === 'string' ? cleaned.description.trim().slice(0, 1500) : '';
  }
  if ('address' in cleaned) {
    const addr = clampString(cleaned.address, 240, 'Bengaluru');
    cleaned.address = addr && addr.length >= 2 ? addr : 'Bengaluru';
  }
  if ('ward' in cleaned) {
    const ward = clampString(cleaned.ward, 80, 'Bengaluru');
    cleaned.ward = ward && ward.length >= 2 ? ward : 'Bengaluru';
  }
  if ('landmark' in cleaned) {
    const lm = clampString(cleaned.landmark, 140);
    if (lm) cleaned.landmark = lm;
    else delete cleaned.landmark;
  }
  if ('priorityScore' in cleaned) {
    const n = Number(cleaned.priorityScore);
    cleaned.priorityScore = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 50;
  }
  if ('confirmationsCount' in cleaned) {
    const n = Number(cleaned.confirmationsCount);
    cleaned.confirmationsCount = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 1;
  }
  if ('priorityOverrideReason' in cleaned) {
    const v = clampString(cleaned.priorityOverrideReason, 300);
    if (v) cleaned.priorityOverrideReason = v;
    else delete cleaned.priorityOverrideReason;
  }
  if ('departmentId' in cleaned) {
    const v = clampString(cleaned.departmentId, 128);
    if (v) cleaned.departmentId = v;
    else delete cleaned.departmentId;
  }
  if ('departmentName' in cleaned) {
    const v = clampString(cleaned.departmentName, 120);
    if (v) cleaned.departmentName = v;
    else delete cleaned.departmentName;
  }
  if ('assignedTeamId' in cleaned) {
    const v = clampString(cleaned.assignedTeamId, 128);
    if (v) cleaned.assignedTeamId = v;
    else delete cleaned.assignedTeamId;
  }
  if ('assignedTeamName' in cleaned) {
    const v = clampString(cleaned.assignedTeamName, 120);
    if (v) cleaned.assignedTeamName = v;
    else delete cleaned.assignedTeamName;
  }
  if ('mediaUrls' in cleaned && Array.isArray(cleaned.mediaUrls)) {
    cleaned.mediaUrls = cleaned.mediaUrls
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .slice(0, 5)
      .map((u) => u.trim().slice(0, 500));
  }
  if ('beforeImageUrl' in cleaned) {
    const v = clampString(cleaned.beforeImageUrl, 500);
    if (v) cleaned.beforeImageUrl = v;
    else delete cleaned.beforeImageUrl;
  }
  if ('afterImageUrl' in cleaned) {
    const v = clampString(cleaned.afterImageUrl, 500);
    if (v) cleaned.afterImageUrl = v;
    else delete cleaned.afterImageUrl;
  }
  if ('repairVerificationStatus' in cleaned) {
    const v = clampString(cleaned.repairVerificationStatus, 40);
    if (v) cleaned.repairVerificationStatus = v;
    else delete cleaned.repairVerificationStatus;
  }
  if ('repairNotes' in cleaned) {
    const v = clampString(cleaned.repairNotes, 1000);
    if (v) cleaned.repairNotes = v;
    else delete cleaned.repairNotes;
  }
  if ('escalationReason' in cleaned) {
    const v = clampString(cleaned.escalationReason, 300);
    if (v) cleaned.escalationReason = v;
    else delete cleaned.escalationReason;
  }
  if ('citizenFeedback' in cleaned) {
    const v = clampString(cleaned.citizenFeedback, 500);
    if (v) cleaned.citizenFeedback = v;
    else delete cleaned.citizenFeedback;
  }
  if ('aiAnalysis' in cleaned && (!cleaned.aiAnalysis || !isPlainObject(cleaned.aiAnalysis))) {
    delete cleaned.aiAnalysis;
  }
  return cleaned;
}

export async function ensureUserProfileInFirestore(firebaseUser: {
  uid: string;
  displayName: string | null;
  email: string | null;
}): Promise<UserProfile> {
  const userRef = doc(db, 'users', firebaseUser.uid);
  const isOwnerAdmin = firebaseUser.email === 'dhruvaprj4@gmail.com';
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: data.uid,
        displayName: data.displayName,
        email: firebaseUser.email ?? undefined,
        role: isOwnerAdmin ? 'admin' : (data.role as UserRole),
        departmentId: data.departmentId,
        ward: data.ward,
        reportsSubmitted: Number(data.reportsSubmitted ?? 0),
        confirmationsGiven: Number(data.confirmationsGiven ?? 0),
        points: Number(data.points ?? 0),
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      };
    }

    const newProfile = {
      uid: firebaseUser.uid,
      displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Civic User').slice(0, 100),
      role: isOwnerAdmin ? 'admin' : 'citizen',
      ward: 'Whitefield',
      reportsSubmitted: 0,
      confirmationsGiven: 0,
      points: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(userRef, newProfile);
    await setDoc(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
      uid: firebaseUser.uid,
      email: firebaseUser.email || 'user@roadvision.local',
      updatedAt: serverTimestamp(),
    });

    return {
      uid: firebaseUser.uid,
      displayName: newProfile.displayName,
      email: firebaseUser.email ?? undefined,
      role: newProfile.role as UserRole,
      ward: 'Whitefield',
      reportsSubmitted: 0,
      confirmationsGiven: 0,
      points: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
  }
}

export async function fetchAllRoadReportsFromFirestore(): Promise<RoadReport[]> {
  try {
    const q = query(collection(db, 'road_reports'), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
        resolvedAt: data.resolvedAt ? tsToIso(data.resolvedAt) : undefined,
      } as RoadReport;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'road_reports');
  }
}

export async function fetchDepartmentsFromFirestore(): Promise<Department[]> {
  try {
    const snap = await getDocs(query(collection(db, 'departments'), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        createdAt: tsToIso(data.createdAt),
      } as Department;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'departments');
  }
}

export async function fetchTeamsFromFirestore(): Promise<MaintenanceTeam[]> {
  try {
    const snap = await getDocs(query(collection(db, 'maintenance_teams'), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        updatedAt: tsToIso(data.updatedAt),
      } as MaintenanceTeam;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'maintenance_teams');
  }
}

export async function fetchRoadHealthFromFirestore(): Promise<RoadHealthRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'road_health_records'), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        segmentId: d.id,
        updatedAt: tsToIso(data.updatedAt),
      } as RoadHealthRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'road_health_records');
  }
}

export async function fetchNotificationsForUser(uid: string): Promise<NotificationItem[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          ...data,
          id: d.id,
          createdAt: tsToIso(data.createdAt),
        } as NotificationItem;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function fetchReportHistoryFromFirestore(reportId: string): Promise<ReportHistoryEntry[]> {
  try {
    const q = query(collection(db, 'road_reports', reportId, 'history'), orderBy('createdAt', 'asc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        createdAt: tsToIso(data.createdAt),
      } as ReportHistoryEntry;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `road_reports/${reportId}/history`);
  }
}

export async function seedBengaluruDatasetToFirestore(actorUid: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const dept of SEED_DEPARTMENTS) {
      batch.set(
        doc(db, 'departments', dept.id),
        sanitizeForFirestore({
          ...dept,
          createdAt: serverTimestamp(),
        }),
      );
    }
    for (const team of SEED_TEAMS) {
      batch.set(
        doc(db, 'maintenance_teams', team.id),
        sanitizeForFirestore({
          ...team,
          updatedAt: serverTimestamp(),
        }),
      );
    }
    for (const rec of SEED_ROAD_HEALTH) {
      batch.set(
        doc(db, 'road_health_records', rec.segmentId),
        sanitizeForFirestore({
          ...rec,
          updatedAt: serverTimestamp(),
        }),
      );
    }
    for (const rpt of SEED_REPORTS) {
      const { id, resolvedAt, ...rest } = rpt;
      const payload = sanitizeRoadReportFields({
        ...rest,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (resolvedAt) {
        payload.resolvedAt = serverTimestamp();
      }
      batch.set(doc(db, 'road_reports', id), payload);
    }
    batch.set(
      doc(db, 'system_config', 'default'),
      sanitizeForFirestore({
        ...DEFAULT_SYSTEM_CONFIG,
        updatedAt: serverTimestamp(),
      }),
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seed_bengaluru_dataset');
  }
}

export async function createRoadReportInFirestore(report: Omit<RoadReport, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const reportId = `rpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const docRef = doc(db, 'road_reports', reportId);
  try {
    const sanitizedReport = sanitizeRoadReportFields({
      ...report,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(docRef, sanitizedReport);
    const histId = `h_${Date.now()}`;
    await setDoc(doc(db, 'road_reports', reportId, 'history', histId), {
      previousStatus: 'None',
      newStatus: String(sanitizedReport.status || 'Submitted').slice(0, 64),
      changedByUid: report.createdByUid,
      changedByName: clampString(report.reporterAlias, 100, 'Civic Reporter'),
      remarks: 'Citizen submitted road damage report with AI telemetry.',
      createdAt: serverTimestamp(),
    });
    const notifId = `n_${Date.now()}`;
    await setDoc(doc(db, 'notifications', notifId), {
      userId: report.createdByUid,
      title: 'Complaint Registered',
      message: `Report ${String(sanitizedReport.complaintId)} (${String(sanitizedReport.ward)}) has been submitted.`.slice(0, 400),
      reportId,
      isRead: false,
      createdAt: serverTimestamp(),
    });
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `road_reports/${reportId}`);
  }
}

export async function updateRoadReportInFirestore(
  reportId: string,
  updates: Partial<RoadReport>,
  historyMeta?: {
    previousStatus: string;
    newStatus: string;
    changedByUid: string;
    changedByName: string;
    remarks: string;
  },
): Promise<void> {
  const docRef = doc(db, 'road_reports', reportId);
  try {
    const cleanUpdates = sanitizeRoadReportFields({
      ...updates,
      updatedAt: serverTimestamp(),
    });
    if (updates.status === 'Resolved' || updates.status === 'Citizen Verification Pending' || updates.status === 'Closed') {
      cleanUpdates.resolvedAt = serverTimestamp();
    }
    await updateDoc(docRef, cleanUpdates);
    if (historyMeta) {
      const histId = `h_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      await setDoc(doc(db, 'road_reports', reportId, 'history', histId), {
        previousStatus: historyMeta.previousStatus.slice(0, 64),
        newStatus: historyMeta.newStatus.slice(0, 64),
        changedByUid: historyMeta.changedByUid,
        changedByName: historyMeta.changedByName.slice(0, 100),
        remarks: historyMeta.remarks.slice(0, 400),
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `road_reports/${reportId}`);
  }
}

export async function confirmReportInFirestore(report: RoadReport, uid: string, userName: string): Promise<void> {
  try {
    const confRef = doc(db, 'road_reports', report.id, 'confirmations', uid);
    await setDoc(confRef, {
      uid,
      confirmationType: 'confirm_damage',
      createdAt: serverTimestamp(),
    });
    const newPriority = Math.min(100, report.priorityScore + 3);
    await updateDoc(doc(db, 'road_reports', report.id), {
      confirmationsCount: report.confirmationsCount + 1,
      priorityScore: newPriority,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'road_reports', report.id, 'history', `h_${Date.now()}`), {
      previousStatus: report.status,
      newStatus: report.status,
      changedByUid: uid,
      changedByName: (userName || 'Civic Reporter').slice(0, 100),
      remarks: 'Citizen confirmed active road damage on-site (+3 priority weight).',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `road_reports/${report.id}/confirmations/${uid}`);
  }
}

export async function markNotificationReadInFirestore(notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notifId), { isRead: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notifId}`);
  }
}

export async function updateSystemConfigInFirestore(cfg: SystemConfig): Promise<void> {
  try {
    await setDoc(
      doc(db, 'system_config', 'default'),
      sanitizeForFirestore({
        ...cfg,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'system_config/default');
  }
}

export async function fetchUsersAdmin(): Promise<UserProfile[]> {
  if (!auth.currentUser) return [];
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        uid: d.id,
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      } as UserProfile;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function updateUserRoleInFirestore(uid: string, role: UserRole): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function fetchAuditLogsAdmin(): Promise<AuditLog[]> {
  try {
    const snap = await getDocs(query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(60)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        createdAt: tsToIso(data.createdAt),
      } as AuditLog;
    });
  } catch {
    return SEED_AUDIT_LOGS;
  }
}

export async function createAuditLogInFirestore(entry: Omit<AuditLog, 'id' | 'createdAt'>): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(
      doc(db, 'audit_logs', id),
      sanitizeForFirestore({
        actorUid: entry.actorUid,
        actorName: String(entry.actorName || 'Civic User').slice(0, 100),
        action: String(entry.action || 'ACTION').slice(0, 120),
        targetId: String(entry.targetId || 'unknown').slice(0, 128),
        details: String(entry.details || '').slice(0, 400),
        createdAt: serverTimestamp(),
      }),
    );
  } catch {
    // Non-blocking audit logging
  }
}

export async function fetchRoadImageEvidenceFromFirestore(
  roadReportId: string,
): Promise<RoadImageEvidence[]> {
  try {
    const q = query(
      collection(db, 'road_image_evidence'),
      where('road_report_id', '==', roadReportId),
      limit(25),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: d.id,
        created_at: tsToIso(data.created_at),
      } as RoadImageEvidence;
    });
  } catch {
    return [];
  }
}

export async function saveRoadImageEvidenceToFirestore(
  evidence: Omit<RoadImageEvidence, 'id' | 'created_at'>,
): Promise<string | null> {
  if (!auth.currentUser) return null;
  const safeId = `ev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  try {
    const payload: Record<string, unknown> = {
      id: safeId,
      road_report_id: evidence.road_report_id.slice(0, 128),
      image_url: evidence.image_url.slice(0, 800),
      image_source: evidence.image_source.slice(0, 120),
      image_type: evidence.image_type,
      latitude: Number(evidence.latitude),
      longitude: Number(evidence.longitude),
      captured_at: evidence.captured_at.slice(0, 64),
      license: evidence.license.slice(0, 80),
      attribution: evidence.attribution.slice(0, 240),
      verification_status: evidence.verification_status,
      uploaded_by: auth.currentUser.uid,
      created_at: serverTimestamp(),
    };
    if (evidence.road_segment_id) {
      payload.road_segment_id = evidence.road_segment_id.slice(0, 128);
    }
    await setDoc(doc(db, 'road_image_evidence', safeId), payload);
    return safeId;
  } catch {
    return null;
  }
}

export function getInitialCivicDataset() {
  return {
    reports: SEED_REPORTS,
    departments: SEED_DEPARTMENTS,
    teams: SEED_TEAMS,
    roadHealth: SEED_ROAD_HEALTH,
    notifications: [] as NotificationItem[],
    historyByReport: SEED_HISTORY,
    auditLogs: SEED_AUDIT_LOGS,
    config: DEFAULT_SYSTEM_CONFIG,
    users: [] as UserProfile[],
  };
}

export function getSeverityWeight(sev: DamageSeverity): number {
  switch (sev) {
    case 'CRITICAL':
      return 4;
    case 'HIGH':
      return 3;
    case 'MEDIUM':
      return 2;
    case 'LOW':
      return 1;
  }
}

export const ALL_STATUSES: ComplaintStatus[] = [
  'Submitted',
  'AI Analysis Pending',
  'Under Verification',
  'Verified',
  'Assigned',
  'Repair In Progress',
  'Resolved',
  'Citizen Verification Pending',
  'Closed',
  'Rejected',
];

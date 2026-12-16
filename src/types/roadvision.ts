export type UserRole = 'citizen' | 'official' | 'maintenance' | 'admin';

export type DamageSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ComplaintStatus =
  | 'Submitted'
  | 'AI Analysis Pending'
  | 'Under Verification'
  | 'Verified'
  | 'Assigned'
  | 'Repair In Progress'
  | 'Resolved'
  | 'Citizen Verification Pending'
  | 'Closed'
  | 'Rejected';

export type DamageCategory =
  | 'Pothole'
  | 'Road cracks'
  | 'Surface deterioration'
  | 'Broken road edges'
  | 'Waterlogging'
  | 'Road subsidence'
  | 'Damaged manholes'
  | 'Missing road signs'
  | 'Damaged streetlights'
  | 'Other hazards';

export interface BoundingBoxDetection {
  label: string;
  confidence: number;
  severity: DamageSeverity;
  ymin: number; // 0..1000 normalized
  xmin: number; // 0..1000 normalized
  ymax: number; // 0..1000 normalized
  xmax: number; // 0..1000 normalized
}

export interface AIAnalysisOutput {
  detectedDamageType: string;
  damageCategories: string[];
  boundingBoxes: BoundingBoxDetection[];
  confidenceScore: number;
  severity: DamageSeverity;
  defectCount: number;
  aiDescription: string;
  recommendedAction: string;
  recommendedDepartment: string;
  estimatedRepairCostInr: number;
  modelName: string;
  isDemoSample?: boolean;
  humanVerified?: boolean;
  verifiedBy?: string;
  analyzedAt: string;
}

export interface RepairVerificationResult {
  verificationStatus: 'VERIFIED_REPAIRED' | 'PARTIAL_REPAIR' | 'NOT_REPAIRED';
  confidenceScore: number;
  surfaceQualityScore: number;
  summary: string;
  recommendations: string;
  analyzedAt: string;
}

export interface PriorityFactor {
  label: string;
  points: number;
  detail: string;
}

export interface PriorityCalculationResult {
  totalScore: number;
  priorityLevel: DamageSeverity;
  factors: PriorityFactor[];
}

export interface RoadReport {
  id: string;
  complaintId: string;
  createdByUid: string;
  reporterAlias: string;
  damageType: string;
  description: string;
  latitude: number;
  longitude: number;
  address: string;
  ward: string;
  landmark?: string;
  severity: DamageSeverity;
  priorityScore: number;
  priorityOverrideReason?: string;
  status: ComplaintStatus;
  departmentId?: string;
  departmentName?: string;
  assignedTeamId?: string;
  assignedTeamName?: string;
  mediaUrls: string[];
  aiAnalysis?: AIAnalysisOutput;
  beforeImageUrl?: string;
  afterImageUrl?: string;
  repairVerificationStatus?: string;
  repairCostInr?: number;
  repairNotes?: string;
  isBlockingTraffic: boolean;
  isSafetyHazard: boolean;
  confirmationsCount: number;
  escalated: boolean;
  escalationReason?: string;
  citizenFeedback?: string;
  isSimulated?: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  workStartedAt?: string;
  expectedCompletionAt?: string;
  progressPercent?: number;
  rejectionReason?: string;
}

export interface ReportHistoryEntry {
  id: string;
  previousStatus: string;
  newStatus: string;
  changedByUid: string;
  changedByName: string;
  remarks: string;
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  phone?: string;
  role: UserRole;
  departmentId?: string;
  ward?: string;
  reportsSubmitted: number;
  confirmationsGiven: number;
  points: number;
  createdAt: string;
  updatedAt: string;
}

export interface Department {
  id: string;
  departmentName: string;
  jurisdiction: string;
  contactEmail: string;
  slaHours: number;
  createdAt: string;
}

export interface MaintenanceTeam {
  id: string;
  teamName: string;
  departmentId: string;
  ward: string;
  availability: 'Available' | 'On Task' | 'En Route' | 'Off Duty';
  currentLat: number;
  currentLng: number;
  activeTaskCount: number;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  reportId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface RoadHealthRecord {
  segmentId: string;
  roadName: string;
  ward: string;
  latitude: number;
  longitude: number;
  healthScore: number;
  safetyScore: number;
  deteriorationRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';
  recommendedInspectionDate: string;
  recommendedAction: string;
  isPrediction: boolean;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorName: string;
  action: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export interface SystemConfig {
  confidenceThreshold: number;
  escalationSlaHours: number;
  duplicateRadiusMeters: number;
  autoAnalyzeUploads: boolean;
  updatedAt: string;
}

export interface WeatherWardRisk {
  ward: string;
  latitude: number;
  longitude: number;
  rainfallMm: number;
  precipProbability: number;
  waterloggingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  advisory: string;
}

export interface WeatherMonitorResponse {
  city: string;
  temperatureC: number;
  precipitationMm: number;
  windSpeedKmh: number;
  conditionLabel: string;
  isLiveApi: boolean;
  fetchedAt: string;
  wardRisks: WeatherWardRisk[];
}

export interface OptimizedRouteStop {
  order: number;
  reportId: string;
  complaintId: string;
  address: string;
  ward: string;
  severity: DamageSeverity;
  priorityScore: number;
  latitude: number;
  longitude: number;
  legDistanceKm: number;
  estimatedEtaMinutes: number;
}

export interface OptimizedRouteResponse {
  totalDistanceKm: number;
  estimatedTotalMinutes: number;
  stops: OptimizedRouteStop[];
  polyline: [number, number][];
}

export interface BengaluruOsmStreet {
  id: number;
  zone: string;
  name: string;
  highway: string;
  surface: string;
  lat: number;
  lng: number;
  coords: [number, number][];
}

export interface SearchedCityRoadSegment {
  name: string;
  highway: string;
  surface: string;
  coords: [number, number][];
}

export interface CityRoadConditionResult {
  query: string;
  displayName: string;
  cityName: string;
  lat: number;
  lng: number;
  zoom: number;
  temperatureC: number;
  precipitationMm: number;
  precipProbability: number;
  windSpeedKmh: number;
  surfaceCondition: string;
  waterloggingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  advisory: string;
  isLiveWeather: boolean;
  isLiveGeocode: boolean;
  roadSegments: SearchedCityRoadSegment[];
  fetchedAt: string;
}

export type MonitorDamageType = 'pothole' | 'crack' | 'waterlogging' | 'excavation' | 'none';

export type MonitorRoadStatus = 'NOT_FIXED' | 'FIXED' | 'IN_PROGRESS' | 'UNVERIFIED';

export type MonitorDangerLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type BengaluruZone = 'North' | 'South' | 'East' | 'West' | 'Central';

export type RegionEvidenceStatus = 'reported' | 'in_progress' | 'fixed' | 'unverified';

export type RoadImageType =
  | 'BEFORE_REPAIR'
  | 'AFTER_REPAIR'
  | 'IN_PROGRESS'
  | 'HISTORICAL_STREET_VIEW'
  | 'ILLUSTRATIVE';

export type EvidenceVerificationStatus = 'VERIFIED' | 'UNVERIFIED' | 'PENDING' | 'REJECTED';

export interface RoadImageEvidence {
  id: string;
  road_report_id: string;
  image_url: string;
  image_source: string;
  image_type: RoadImageType;
  latitude: number;
  longitude: number;
  road_segment_id?: string;
  captured_at: string;
  license: string;
  attribution: string;
  verification_status: EvidenceVerificationStatus;
  uploaded_by: string;
  created_at: string;
  retrieved_at?: string;
  distance_m?: number;
  match_score?: number;
  image_hash?: string;
  source_url?: string;
  is_illustrative?: boolean;
  is_road_surface?: boolean;
  scene_confidence?: number;
  has_visible_damage?: boolean;
  damage_type?: MonitorDamageType;
}

export interface ValidatedRoadImage {
  id?: string;
  url: string;
  captured_at: string;
  source: string;
  license: string;
  author: string;
  distance_m: number;
  image_type?: RoadImageType;
  attribution?: string;
  match_score?: number;
  retrieved_at?: string;
  is_illustrative?: boolean;
  image_hash?: string;
  verification_status?: EvidenceVerificationStatus;
  is_road_surface?: boolean;
  scene_confidence?: number;
  has_visible_damage?: boolean;
  damage_type?: MonitorDamageType;
  heading_deg?: number | null;
  source_url?: string;
}

export type RoadDisplayCase =
  | 'CASE_1_COMPLETED'
  | 'CASE_2_NOT_FIXED'
  | 'CASE_3_IN_PROGRESS'
  | 'AWAITING_REPAIR_EVIDENCE'
  | 'WORK_PHOTO_PENDING'
  | 'REJECTED'
  | 'AWAITING_VERIFICATION'
  | 'STATUS_UNCONFIRMED';

export interface DisplayCaseResolution {
  caseType: RoadDisplayCase;
  leftTitle: string;
  leftBadgeText: string;
  leftBadgeTone: 'red' | 'amber' | 'slate' | 'blue' | 'green';
  leftImages: ValidatedRoadImage[];
  leftEmptyMessage: string;
  rightTitle: string;
  rightBadgeText: string;
  rightBadgeTone: 'green' | 'red' | 'orange' | 'amber' | 'slate' | 'blue';
  rightImages: ValidatedRoadImage[];
  rightEmptyMessage: string;
  statusMessage: string;
  metadataRows: Array<{ label: string; value: string }>;
}

export interface RoadRegionReport {
  id: string;
  region_name: string;
  latitude: number;
  longitude: number;
  status: RegionEvidenceStatus;
  before_image: ValidatedRoadImage | null;
  progress_image: ValidatedRoadImage | null;
  after_image: ValidatedRoadImage | null;
  damage_type: string;
  severity: MonitorDangerLevel | DamageSeverity;
  updated_at: string;
  area?: string;
  ward?: string;
  zone?: BengaluruZone;
  city?: string;
  locality?: string;
  road_segment_id?: string;
  danger_reason?: string;
  confidence?: number;
  capture_count?: number;
  uploaded_media?: string[];
  street_captures?: StreetCaptureRecord[];
  gba_report_url?: string;
  complaint_status?: string;
  repair_status?:
    | 'NOT_STARTED'
    | 'PENDING'
    | 'VERIFIED_PENDING_ASSIGNMENT'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'REJECTED'
    | 'UNVERIFIED'
    | 'CONFLICTING';
  verification_status?: EvidenceVerificationStatus;
  repair_verification_status?: string;
  department_name?: string;
  assigned_team_name?: string;
  submitted_at?: string;
  days_unresolved?: number;
  priority_level?: string;
  priority_score?: number;
  work_started_at?: string;
  expected_completion_at?: string;
  completed_at?: string;
  progress_percent?: number;
  rejection_reason?: string;
  evidence_records?: RoadImageEvidence[];
  illustrative_images?: ValidatedRoadImage[];
}

export interface StreetCaptureRecord {
  id: string;
  imageUrl: string;
  capturedAt: string;
  lat: number;
  lng: number;
  source: string;
  licence: string;
  attribution: string;
  author?: string;
  distanceMeters?: number;
  headingDeg?: number | null;
  sourceUrl?: string;
  isRoadSurface?: boolean;
  sceneConfidence?: number;
  hasVisibleDamage?: boolean;
  damageType: MonitorDamageType;
  roadStatusGuess: 'NOT_FIXED' | 'FIXED' | 'IN_PROGRESS';
  dangerLevel: MonitorDangerLevel;
  dangerReason: string;
  confidence: number;
  aiEstimate: true;
}

export interface MonitoredStreetRecord {
  id: string;
  streetName: string;
  area: string;
  ward: string;
  zone: BengaluruZone;
  lat: number;
  lng: number;
  roadStatus: MonitorRoadStatus;
  dangerLevel: MonitorDangerLevel;
  dangerReason: string;
  damageType: MonitorDamageType;
  confidence: number;
  aiEstimate: true;
  latestCapturedAt: string;
  oldestCapturedAt: string;
  captureCount: number;
  primaryImageUrl: string;
  beforeCapture: StreetCaptureRecord | null;
  progressCapture?: StreetCaptureRecord | null;
  afterCapture: StreetCaptureRecord | null;
  captures: StreetCaptureRecord[];
  source: string;
  licence: string;
  attribution: string;
  gbaReportUrl: string;
  verificationDecision?: 'PENDING' | 'APPROVED_FOR_REPAIR' | 'REMOVED' | 'WORK_ACCEPTED';
  verifiedBy?: string;
  verifiedAt?: string;
  workAccepted?: boolean;
  workAcceptedBy?: string;
  workAcceptedAt?: string;
}

export interface WorkFeedbackComment {
  id: string;
  authorName: string;
  authorRole: string;
  text: string;
  createdAt: string;
}

export interface WorkFeedbackSummary {
  targetId: string;
  likesCount: number;
  dislikesCount: number;
  userReaction: 'like' | 'dislike' | null;
  comments: WorkFeedbackComment[];
}

export interface MonitorSourceStatus {
  source: 'Mapillary' | 'KartaView' | 'Panoramax' | 'Civic Feed';
  configured: boolean;
  ok: boolean;
  fetchedCount: number;
  acceptedCount: number;
  message: string;
}

export interface BengaluruMonitorSnapshot {
  streets: MonitoredStreetRecord[];
  totalVerifiedStreets: number;
  targetRange: { min: number; max: number };
  dateWindow: { start: string; end: string };
  windowNote?: string;
  lastRefreshedAt: string | null;
  nextRefreshAt: string | null;
  isRefreshing: boolean;
  sourcesStatus: MonitorSourceStatus[];
}



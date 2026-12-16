import { GoogleGenAI, ThinkingLevel, Type, type ContentListUnion } from '@google/genai';
import type {
  AIAnalysisOutput,
  MonitorDamageType,
  MonitorDangerLevel,
  RepairVerificationResult,
} from '../types/roadvision.ts';

export class AiServiceError extends Error {
  statusCode: number;
  code: 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'UPSTREAM_ERROR';

  constructor(
    statusCode: number,
    code: 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'UPSTREAM_ERROR',
    message: string,
  ) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const modelCooldownUntilMs: Record<string, number> = {};

function extractReadableApiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const startIdx = raw.indexOf('{');
    if (startIdx >= 0) {
      const parsed = JSON.parse(raw.slice(startIdx)) as { error?: { message?: string } };
      if (parsed?.error?.message) {
        return parsed.error.message.split('\n')[0].trim();
      }
    }
  } catch {
    // Fallback to raw string cleanup below
  }
  return raw.length > 220 ? `${raw.slice(0, 220)}...` : raw;
}

function parseRetryCooldownMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  const isDailyLimit =
    msg.includes('PerDay') ||
    msg.includes('per day') ||
    /retry in\s+\d+h/i.test(msg);

  const match = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (match && match[1]) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return isDailyLimit
        ? Math.min(60 * 60 * 1000, Math.max(5 * 60 * 1000, secs * 1000))
        : Math.min(60 * 1000, Math.max(10 * 1000, secs * 1000));
    }
  }
  return isDailyLimit ? 15 * 60 * 1000 : 20 * 1000;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota');
}

function isTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toLowerCase().includes('timed out');
}

export function isAllVisionModelsInCooldown(): boolean {
  const now = Date.now();
  return (
    (modelCooldownUntilMs['gemini-4-hydrogen'] || 0) > now &&
    (modelCooldownUntilMs['gemini-3.5-flash-lite'] || 0) > now
  );
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      503,
      'UPSTREAM_ERROR',
      'GEMINI_API_KEY is not configured in environment secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateJsonWithModelFallback(params: {
  ai: GoogleGenAI;
  contents: ContentListUnion;
  schema: Record<string, unknown>;
  models?: string[];
  timeoutMsByModel?: Record<string, number>;
}): Promise<{ text: string; model: string }> {
  const models = params.models ?? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  const now = Date.now();
  const activeModels = models.filter((m) => (modelCooldownUntilMs[m] || 0) <= now);

  if (activeModels.length === 0) {
    throw new AiServiceError(
      429,
      'QUOTA_EXCEEDED',
      'AI analysis quota temporarily reached across available models. Please try again shortly or configure a billing-enabled Gemini API key.',
    );
  }

  let sawQuota = false;
  let sawTimeout = false;
  let sawUnavailable = false;
  let lastError: unknown = null;

  for (const model of activeModels) {
    const timeoutMs =
      params.timeoutMsByModel?.[model] ?? (model === 'gemini-3.5-flash-lite' ? 65000 : 45000);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const config: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: params.schema,
        };
        if (model === 'gemini-4-hydrogen') {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        const resp = await withTimeout(
          params.ai.models.generateContent({
            model,
            contents: params.contents,
            config,
          }),
          timeoutMs,
          `Vision model ${model}`,
        );
        return { text: (resp.text ?? '').trim(), model };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isQuotaError(err)) {
          sawQuota = true;
          modelCooldownUntilMs[model] = Date.now() + parseRetryCooldownMs(err);
          break;
        }
        if (isTimeoutError(err)) {
          sawTimeout = true;
          break;
        }
        if (msg.includes('503') || msg.includes('UNAVAILABLE')) {
          sawUnavailable = true;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        throw new AiServiceError(502, 'UPSTREAM_ERROR', extractReadableApiError(err));
      }
    }
  }

  if (sawQuota && !sawTimeout && !sawUnavailable) {
    throw new AiServiceError(
      429,
      'QUOTA_EXCEEDED',
      'AI analysis quota reached on free-tier Gemini models. Please retry shortly or select a billing-enabled API key.',
    );
  }
  if (sawTimeout) {
    throw new AiServiceError(
      504,
      'TIMEOUT',
      'Vision model request timed out. Please retry with a smaller or clearer image.',
    );
  }
  if (sawUnavailable) {
    throw new AiServiceError(
      503,
      'UPSTREAM_ERROR',
      'Vision model is temporarily experiencing high demand. Please retry in a few seconds.',
    );
  }
  throw new AiServiceError(
    502,
    'UPSTREAM_ERROR',
    lastError ? extractReadableApiError(lastError) : 'All AI model attempts failed.',
  );
}

export async function analyzeRoadDamageImage(params: {
  base64Data: string;
  mimeType: string;
  userContext?: string;
}): Promise<AIAnalysisOutput> {
  const ai = getAiClient();

  const promptText = `You are a civil infrastructure computer vision inspection model for RoadVision AI in Bengaluru, India.
Analyze the uploaded road surface photograph and perform road damage object detection, classification, and severity assessment.
Return bounding boxes in normalized 0 to 1000 coordinates [ymin, xmin, ymax, xmax] covering each visible defect.
Categories to consider: Potholes, Longitudinal cracks, Transverse cracks, Alligator cracking, Surface wear, Road deformation, Waterlogging, Broken road edges, Damaged manholes, Damaged streetlights.
Severity criteria:
- LOW: Minor surface cracks or small cosmetic wear.
- MEDIUM: Moderate potholes or visible surface deterioration needing scheduled patching.
- HIGH: Large potholes, extensive alligator cracking, or hazardous edge collapse.
- CRITICAL: Severe road collapse, deep crater, submerged hazard, or immediate safety risk to traffic.
${params.userContext ? `Citizen context: ${params.userContext}` : ''}`;

  const { text: rawText, model: usedModel } = await generateJsonWithModelFallback({
    ai,
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Data,
          },
        },
        { text: promptText },
      ],
    },
    schema: {
      type: Type.OBJECT,
      properties: {
        detectedDamageType: { type: Type.STRING },
        damageCategories: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        boundingBoxes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
              severity: { type: Type.STRING },
              ymin: { type: Type.INTEGER },
              xmin: { type: Type.INTEGER },
              ymax: { type: Type.INTEGER },
              xmax: { type: Type.INTEGER },
            },
            required: ['label', 'confidence', 'severity', 'ymin', 'xmin', 'ymax', 'xmax'],
          },
        },
        confidenceScore: { type: Type.NUMBER },
        severity: { type: Type.STRING },
        defectCount: { type: Type.INTEGER },
        aiDescription: { type: Type.STRING },
        recommendedAction: { type: Type.STRING },
        recommendedDepartment: { type: Type.STRING },
        estimatedRepairCostInr: { type: Type.NUMBER },
      },
      required: [
        'detectedDamageType',
        'damageCategories',
        'boundingBoxes',
        'confidenceScore',
        'severity',
        'defectCount',
        'aiDescription',
        'recommendedAction',
        'recommendedDepartment',
        'estimatedRepairCostInr',
      ],
    },
  });

  if (!rawText) {
    throw new AiServiceError(502, 'UPSTREAM_ERROR', 'Empty response returned by road damage vision model.');
  }
  const parsed = JSON.parse(rawText);

  const normalizeSeverity = (val: string): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' => {
    const up = (val || '').toUpperCase();
    if (up === 'CRITICAL' || up === 'HIGH' || up === 'MEDIUM' || up === 'LOW') return up;
    return 'MEDIUM';
  };

  const normalizePercentScore = (raw: unknown, fallback: number): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    const scaled = n <= 1 ? n * 100 : n;
    return Math.min(100, Math.max(0, Math.round(scaled)));
  };

  return {
    detectedDamageType: parsed.detectedDamageType || 'Potholes',
    damageCategories: Array.isArray(parsed.damageCategories) ? parsed.damageCategories : ['Potholes'],
    boundingBoxes: Array.isArray(parsed.boundingBoxes)
      ? parsed.boundingBoxes.slice(0, 12).map((b: Record<string, unknown>) => ({
          label: String(b.label || 'Road Defect'),
          confidence: normalizePercentScore(b.confidence, 85),
          severity: normalizeSeverity(String(b.severity || 'MEDIUM')),
          ymin: Math.min(1000, Math.max(0, Math.round(Number(b.ymin || 200)))),
          xmin: Math.min(1000, Math.max(0, Math.round(Number(b.xmin || 200)))),
          ymax: Math.min(1000, Math.max(0, Math.round(Number(b.ymax || 700)))),
          xmax: Math.min(1000, Math.max(0, Math.round(Number(b.xmax || 700)))),
        }))
      : [],
    confidenceScore: normalizePercentScore(parsed.confidenceScore, 88),
    severity: normalizeSeverity(parsed.severity),
    defectCount: Math.max(1, Number(parsed.defectCount || 1)),
    aiDescription: parsed.aiDescription || 'Detected surface distress requiring municipal inspection.',
    recommendedAction: parsed.recommendedAction || 'Dispatch cold-mix or hot-mix asphalt patching crew.',
    recommendedDepartment: parsed.recommendedDepartment || 'BBMP Road Infrastructure Division',
    estimatedRepairCostInr: Math.max(1500, Number(parsed.estimatedRepairCostInr || 12500)),
    modelName: `${usedModel} (Vision Pipeline)`,
    isDemoSample: false,
    humanVerified: false,
    analyzedAt: new Date().toISOString(),
  };
}

export async function verifyRepairImages(params: {
  beforeBase64: string;
  beforeMime: string;
  afterBase64: string;
  afterMime: string;
  notes?: string;
}): Promise<RepairVerificationResult> {
  const ai = getAiClient();

  const { text: rawText } = await generateJsonWithModelFallback({
    ai,
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    contents: {
      parts: [
        { text: 'BEFORE REPAIR IMAGE:' },
        { inlineData: { mimeType: params.beforeMime, data: params.beforeBase64 } },
        { text: 'AFTER REPAIR IMAGE:' },
        { inlineData: { mimeType: params.afterMime, data: params.afterBase64 } },
        {
          text: `Compare the BEFORE and AFTER road repair photographs as a civil infrastructure quality auditor.
Determine if the visible road damage has been properly repaired (VERIFIED_REPAIRED, PARTIAL_REPAIR, or NOT_REPAIRED), assign a confidenceScore (0-100) and surfaceQualityScore (0-100), and provide concise engineering notes. ${params.notes ? `Maintenance crew notes: ${params.notes}` : ''}`,
        },
      ],
    },
    schema: {
      type: Type.OBJECT,
      properties: {
        verificationStatus: { type: Type.STRING },
        confidenceScore: { type: Type.NUMBER },
        surfaceQualityScore: { type: Type.NUMBER },
        summary: { type: Type.STRING },
        recommendations: { type: Type.STRING },
      },
      required: ['verificationStatus', 'confidenceScore', 'surfaceQualityScore', 'summary', 'recommendations'],
    },
  });

  const parsed = JSON.parse(rawText || '{}');
  const status =
    parsed.verificationStatus === 'VERIFIED_REPAIRED' ||
    parsed.verificationStatus === 'PARTIAL_REPAIR' ||
    parsed.verificationStatus === 'NOT_REPAIRED'
      ? parsed.verificationStatus
      : 'VERIFIED_REPAIRED';

  const normalizePercentScore = (raw: unknown, fallback: number): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    const scaled = n <= 1 ? n * 100 : n;
    return Math.min(100, Math.max(0, Math.round(scaled)));
  };

  return {
    verificationStatus: status,
    confidenceScore: normalizePercentScore(parsed.confidenceScore, 90),
    surfaceQualityScore: normalizePercentScore(parsed.surfaceQualityScore, 88),
    summary: parsed.summary || 'Surface patch alignment and compaction verified.',
    recommendations: parsed.recommendations || 'Proceed to citizen verification.',
    analyzedAt: new Date().toISOString(),
  };
}

export async function parseVoiceReportTranscript(transcript: string): Promise<{
  damageType: string;
  ward: string;
  landmark: string;
  description: string;
  isBlockingTraffic: boolean;
  isSafetyHazard: boolean;
  detectedLanguage: string;
}> {
  const ai = getAiClient();

  const { text: rawText } = await generateJsonWithModelFallback({
    ai,
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    contents: `Extract structured road damage report fields from this citizen voice input (which may be in English, Hindi, Kannada, or mixed).
Map damageType strictly to one of: Pothole, Road cracks, Surface deterioration, Broken road edges, Waterlogging, Road subsidence, Damaged manholes, Missing road signs, Damaged streetlights, Other hazards.
Map Bengaluru ward if mentioned (Whitefield, Marathahalli, Bellandur, Indiranagar, MG Road / Central, Koramangala, Jayanagar, JP Nagar, Silk Board / BTM, Electronic City, Begur / NICE Road, Hebbal, Yelahanka, Mysore Road, Malleswaram).
Voice transcript: "${transcript}"`,
    schema: {
      type: Type.OBJECT,
      properties: {
        damageType: { type: Type.STRING },
        ward: { type: Type.STRING },
        landmark: { type: Type.STRING },
        description: { type: Type.STRING },
        isBlockingTraffic: { type: Type.BOOLEAN },
        isSafetyHazard: { type: Type.BOOLEAN },
        detectedLanguage: { type: Type.STRING },
      },
      required: ['damageType', 'ward', 'landmark', 'description', 'isBlockingTraffic', 'isSafetyHazard', 'detectedLanguage'],
    },
  });

  return JSON.parse(rawText || '{}');
}

export type StreetSceneCategory =
  | 'road_surface'
  | 'indoor'
  | 'menu_document'
  | 'food'
  | 'person_closeup'
  | 'sky_ceiling'
  | 'shopfront_no_road'
  | 'unrelated_object';

export interface StreetMonitorVisionResult {
  is_road_surface: boolean;
  scene_confidence: number;
  scene_category: StreetSceneCategory;
  has_visible_damage: boolean;
  damage_type: MonitorDamageType;
  road_status: 'NOT_FIXED' | 'FIXED' | 'IN_PROGRESS';
  danger_level: MonitorDangerLevel;
  danger_reason: string;
  confidence: number;
}

function isSafePublicImageUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '0.0.0.0' ||
      host === '::1'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchSafeImageInlinePart(imageUrl: string): Promise<{ mimeType: string; data: string }> {
  if (!isSafePublicImageUrl(imageUrl)) {
    throw new Error('Rejected non-HTTPS or private image URL for vision analysis.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const imgResp = await fetch(imageUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'RoadVisionAI/1.0' },
    });
    if (!imgResp.ok) {
      throw new Error(`Image fetch returned HTTP ${imgResp.status}`);
    }
    const ct = (imgResp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(ct)) {
      throw new Error(`Unsupported image content-type: ${ct || 'unknown'}`);
    }
    const mimeType = ct === 'image/jpg' ? 'image/jpeg' : ct;
    const buf = Buffer.from(await imgResp.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 8 * 1024 * 1024) {
      throw new Error('Image byte length out of allowed range (1B - 8MB).');
    }
    return { mimeType, data: buf.toString('base64') };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeVisionItem(raw: Record<string, unknown>): StreetMonitorVisionResult {
  let sceneConf = Number(raw.scene_confidence ?? raw.confidence ?? 0);
  if (Number.isNaN(sceneConf)) sceneConf = 0;
  if (sceneConf > 1) sceneConf = sceneConf / 100;
  sceneConf = Number(Math.min(1, Math.max(0, sceneConf)).toFixed(2));

  const allowedCategories: StreetSceneCategory[] = [
    'road_surface',
    'indoor',
    'menu_document',
    'food',
    'person_closeup',
    'sky_ceiling',
    'shopfront_no_road',
    'unrelated_object',
  ];
  const rawCat = String(raw.scene_category || 'unrelated_object').toLowerCase() as StreetSceneCategory;
  const scene_category: StreetSceneCategory = allowedCategories.includes(rawCat)
    ? rawCat
    : 'unrelated_object';

  const is_road_surface =
    raw.is_road_surface === true &&
    scene_category === 'road_surface' &&
    sceneConf >= 0.7;

  const rawDamage = String(raw.damage_type || 'none').toLowerCase();
  let damage_type: MonitorDamageType =
    rawDamage === 'pothole' ||
    rawDamage === 'crack' ||
    rawDamage === 'waterlogging' ||
    rawDamage === 'excavation' ||
    rawDamage === 'none'
      ? rawDamage
      : 'none';

  const has_visible_damage =
    is_road_surface &&
    damage_type !== 'none' &&
    (raw.has_visible_damage === undefined ? true : raw.has_visible_damage === true);

  if (!has_visible_damage) {
    damage_type = 'none';
  }

  const rawStatus = String(raw.road_status || 'NOT_FIXED').toUpperCase();
  const road_status: 'NOT_FIXED' | 'FIXED' | 'IN_PROGRESS' =
    rawStatus === 'FIXED' || rawStatus === 'IN_PROGRESS' || rawStatus === 'NOT_FIXED'
      ? rawStatus
      : damage_type === 'none'
        ? 'FIXED'
        : 'NOT_FIXED';

  const rawDanger = String(raw.danger_level || 'LOW').toUpperCase();
  const danger_level: MonitorDangerLevel =
    rawDanger === 'CRITICAL' || rawDanger === 'HIGH' || rawDanger === 'MEDIUM' || rawDanger === 'LOW'
      ? rawDanger
      : 'LOW';

  let conf = Number(raw.confidence ?? sceneConf ?? 0.75);
  if (Number.isNaN(conf)) conf = 0.75;
  if (conf > 1) conf = conf / 100;
  conf = Number(Math.min(1, Math.max(0, conf)).toFixed(2));

  const danger_reason =
    String(raw.danger_reason || '').trim() ||
    (is_road_surface
      ? 'Visual assessment of visible pavement surface, drainage, and traffic exposure.'
      : 'Rejected non-road image during outdoor street-surface scene validation.');

  return {
    is_road_surface,
    scene_confidence: sceneConf,
    scene_category,
    has_visible_damage,
    damage_type,
    road_status,
    danger_level,
    danger_reason,
    confidence: conf,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithVisionFallback(
  ai: GoogleGenAI,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  schema: Record<string, unknown>,
): Promise<string> {
  // Prefer gemini-3.5-flash-lite first for high-volume monitor batches so gemini-4-hydrogen stays available for user uploads
  const { text } = await generateJsonWithModelFallback({
    ai,
    models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    contents: { parts },
    schema,
    timeoutMsByModel: {
      'gemini-3.5-flash-lite': 65000,
      'gemini-4-hydrogen': 45000,
    },
  });
  return text;
}

export async function analyzeStreetMonitorImage(params: {
  imageUrl: string;
  streetName: string;
  area: string;
  zone: string;
}): Promise<StreetMonitorVisionResult> {
  const inlineData = await fetchSafeImageInlinePart(params.imageUrl);
  const ai = getAiClient();
  const promptText = `Inspect this candidate image near ${params.streetName}, ${params.area} (${params.zone} Bengaluru, India).
STEP 1 - SCENE CHECK:
Answer: "Is this an outdoor photo of a road/street surface?"
- Set is_road_surface=true ONLY if outdoor street/road pavement/asphalt/concrete carriageway is clearly visible as a primary subject.
- Set is_road_surface=false for indoor scenes, restaurant menus, printed documents, food/beverages, close-ups of people, shop interiors, signs/posters without road surface, or sky/ceiling shots.
- Set scene_category to one of: "road_surface", "indoor", "menu_document", "food", "person_closeup", "sky_ceiling", "shopfront_no_road", "unrelated_object".
- Set scene_confidence (0 to 1) for how certain you are that this is an outdoor road/street surface photo.

STEP 2 - DAMAGE CHECK (only if is_road_surface=true, otherwise damage_type="none" and has_visible_damage=false):
- has_visible_damage: boolean (true ONLY if visible road damage such as pothole, crack, broken surface, waterlogging, or active road excavation is present).
- damage_type: "pothole" | "crack" | "waterlogging" | "excavation" | "none"
- road_status:
  - "NOT_FIXED" if unpatched potholes, severe cracking, or open surface hazards remain
  - "IN_PROGRESS" if barricades, fresh excavation, roadwork machinery, or patching crew is visible
  - "FIXED" if asphalt surface appears freshly paved or intact without active distress
- danger_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" weighing pothole size & depth, count, standing water, traffic road type, visibility, and lane blockage.
- danger_reason: one concise sentence explaining the primary observed scene or risk factors.
- confidence: number between 0 and 1.`;

  const rawText = await generateWithVisionFallback(
    ai,
    [{ inlineData }, { text: promptText }],
    {
      type: Type.OBJECT,
      properties: {
        is_road_surface: { type: Type.BOOLEAN },
        scene_confidence: { type: Type.NUMBER },
        scene_category: { type: Type.STRING },
        has_visible_damage: { type: Type.BOOLEAN },
        damage_type: { type: Type.STRING },
        road_status: { type: Type.STRING },
        danger_level: { type: Type.STRING },
        danger_reason: { type: Type.STRING },
        confidence: { type: Type.NUMBER },
      },
      required: [
        'is_road_surface',
        'scene_confidence',
        'scene_category',
        'has_visible_damage',
        'damage_type',
        'road_status',
        'danger_level',
        'danger_reason',
        'confidence',
      ],
    },
  );

  const parsed = JSON.parse(rawText || '{}') as Record<string, unknown>;
  return normalizeVisionItem(parsed);
}

export async function analyzeStreetMonitorBatch(
  items: Array<{ imageUrl: string; visionImageUrl?: string; streetName: string; area: string; zone: string }>,
): Promise<Map<string, StreetMonitorVisionResult>> {
  const resultMap = new Map<string, StreetMonitorVisionResult>();
  if (items.length === 0) return resultMap;

  const fetched = await Promise.all(
    items.map(async (item, index) => {
      try {
        const inlineData = await fetchSafeImageInlinePart(item.visionImageUrl || item.imageUrl);
        return { index, item, inlineData };
      } catch {
        return null;
      }
    }),
  );

  const valid = fetched.filter((x): x is NonNullable<typeof x> => x !== null);
  if (valid.length === 0) return resultMap;

  const ai = getAiClient();
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  for (const entry of valid) {
    parts.push({
      text: `Image index ${entry.index}: ${entry.item.streetName}, ${entry.item.area} (${entry.item.zone} Bengaluru, India)`,
    });
    parts.push({ inlineData: entry.inlineData });
  }

  parts.push({
    text: `Evaluate each numbered candidate image independently and return a JSON array with one object per image index.
For EVERY image, first perform a STRICT SCENE CHECK:
- Ask: "Is this an outdoor photo of a road/street surface?"
- is_road_surface: true ONLY if outdoor street/road pavement/asphalt is clearly visible. Set false for indoor scenes, restaurant menus, printed documents, food/drinks, people close-ups, shopfront interiors without road surface, unrelated objects, or sky/ceiling shots.
- scene_category: "road_surface" | "indoor" | "menu_document" | "food" | "person_closeup" | "sky_ceiling" | "shopfront_no_road" | "unrelated_object"
- scene_confidence: 0 to 1 certainty that the image is an outdoor road/street surface photo.

Then perform DAMAGE CHECK (if not a road surface, set has_visible_damage=false, damage_type="none"):
- index: integer matching the Image index label
- has_visible_damage: boolean (true ONLY if visible road damage such as pothole, crack, broken surface, waterlogging, or excavation is present)
- damage_type: "pothole" | "crack" | "waterlogging" | "excavation" | "none"
- road_status: "NOT_FIXED" (unpatched potholes/cracks/hazards) | "IN_PROGRESS" (barricades/excavation/roadwork) | "FIXED" (intact/fresh asphalt)
- danger_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" weighing pothole size & depth, count, standing water, traffic road type, lighting, and lane blockage
- danger_reason: one concise sentence explaining the primary observed scene or risk factors
- confidence: number between 0 and 1`,
  });

  const rawText = await generateWithVisionFallback(ai, parts, {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        index: { type: Type.INTEGER },
        is_road_surface: { type: Type.BOOLEAN },
        scene_confidence: { type: Type.NUMBER },
        scene_category: { type: Type.STRING },
        has_visible_damage: { type: Type.BOOLEAN },
        damage_type: { type: Type.STRING },
        road_status: { type: Type.STRING },
        danger_level: { type: Type.STRING },
        danger_reason: { type: Type.STRING },
        confidence: { type: Type.NUMBER },
      },
      required: [
        'index',
        'is_road_surface',
        'scene_confidence',
        'scene_category',
        'has_visible_damage',
        'damage_type',
        'road_status',
        'danger_level',
        'danger_reason',
        'confidence',
      ],
    },
  });

  const parsedArr = JSON.parse(rawText || '[]') as Array<Record<string, unknown>>;
  if (Array.isArray(parsedArr)) {
    for (const row of parsedArr) {
      const idx = Number(row.index);
      const matched = valid.find((v) => v.index === idx);
      if (matched) {
        resultMap.set(matched.item.imageUrl, normalizeVisionItem(row));
      }
    }
  }

  return resultMap;
}

export async function verifySameSpotImages(params: {
  beforeImageUrl: string;
  afterImageUrl: string;
  streetName: string;
}): Promise<{ same_spot: boolean; confidence: number; reason: string }> {
  try {
    const [beforePart, afterPart] = await Promise.all([
      fetchSafeImageInlinePart(params.beforeImageUrl),
      fetchSafeImageInlinePart(params.afterImageUrl),
    ]);
    const ai = getAiClient();
    const rawText = await generateWithVisionFallback(
      ai,
      [
        { text: `OLDER CANDIDATE BEFORE PHOTO (${params.streetName}):` },
        { inlineData: beforePart },
        { text: `NEWER CANDIDATE AFTER PHOTO (${params.streetName}):` },
        { inlineData: afterPart },
        {
          text: `Compare these two outdoor road photographs. Do they show the same road corridor / same approximate outdoor street spot (considering different lighting, vehicles, camera angles, or freshly paved surface), and does the newer photo depict an intact/repaired road without active potholes? Return strict JSON.`,
        },
      ],
      {
        type: Type.OBJECT,
        properties: {
          same_spot: { type: Type.BOOLEAN },
          confidence: { type: Type.NUMBER },
          reason: { type: Type.STRING },
        },
        required: ['same_spot', 'confidence', 'reason'],
      },
    );
    const parsed = JSON.parse(rawText || '{}') as Record<string, unknown>;
    let conf = Number(parsed.confidence ?? 0.5);
    if (conf > 1) conf = conf / 100;
    return {
      same_spot: parsed.same_spot === true && conf >= 0.6,
      confidence: Number(Math.min(1, Math.max(0, conf)).toFixed(2)),
      reason: String(parsed.reason || 'Visual corridor and surface continuity comparison.'),
    };
  } catch (err) {
    return {
      same_spot: false,
      confidence: 0,
      reason: err instanceof Error ? err.message : 'Same-spot verification failed.',
    };
  }
}



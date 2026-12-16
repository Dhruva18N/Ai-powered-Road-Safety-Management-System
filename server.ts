import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { verifyBearerToken } from './src/lib/firebase-admin.ts';
import {
  AiServiceError,
  analyzeRoadDamageImage,
  parseVoiceReportTranscript,
  verifyRepairImages,
} from './src/server/ai-service.ts';
import {
  calculatePriorityScore,
  findNearbyDuplicates,
  getBengaluruWeatherRisk,
  optimizeInspectionRoute,
  searchCityRoadConditions,
} from './src/server/domain-engines.ts';
import {
  applyMonitorStreetAction,
  getMonitorSnapshot,
  startDailyMonitorScheduler,
  startMonitorRefresh,
  validateImagesForCoordinates,
  type MonitorStreetActionType,
} from './src/server/road-monitor-service.ts';
import {
  getRetrievalFailureLogs,
  invalidateRoadEvidenceCacheForLocation,
  retrieveLocationAwareRoadEvidence,
} from './src/server/road-image-retrieval.ts';
import type {
  DamageSeverity,
  MonitoredStreetRecord,
  RoadReport,
  WorkFeedbackComment,
  WorkFeedbackSummary,
} from './src/types/roadvision.ts';

const WORK_FEEDBACK_FILE = path.resolve(process.cwd(), 'data', 'work-feedback.json');

interface StoredWorkFeedbackRecord {
  reactions: Record<string, 'like' | 'dislike'>;
  comments: WorkFeedbackComment[];
}

function readWorkFeedbackStore(): Record<string, StoredWorkFeedbackRecord> {
  try {
    if (!fs.existsSync(WORK_FEEDBACK_FILE)) return {};
    return JSON.parse(fs.readFileSync(WORK_FEEDBACK_FILE, 'utf-8')) as Record<string, StoredWorkFeedbackRecord>;
  } catch {
    return {};
  }
}

function writeWorkFeedbackStore(store: Record<string, StoredWorkFeedbackRecord>): void {
  const dir = path.dirname(WORK_FEEDBACK_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(WORK_FEEDBACK_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function toWorkFeedbackSummary(targetId: string, visitorId: string, rec?: StoredWorkFeedbackRecord): WorkFeedbackSummary {
  const reactions = rec?.reactions || {};
  let likesCount = 0;
  let dislikesCount = 0;
  for (const val of Object.values(reactions)) {
    if (val === 'like') likesCount += 1;
    else if (val === 'dislike') dislikesCount += 1;
  }
  const userReaction = visitorId && reactions[visitorId] ? reactions[visitorId] : null;
  const comments = Array.isArray(rec?.comments) ? [...rec.comments].reverse() : [];
  return {
    targetId,
    likesCount,
    dislikesCount,
    userReaction,
    comments,
  };
}

const PORT = 3000;
const ROOT_DIR = path.resolve(process.cwd());
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');
const ASSETS_IMAGES_DIR = path.resolve(ROOT_DIR, 'src', 'assets', 'images');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME_TYPES[file.mimetype] || '.bin';
    const safeName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported media format. Allowed: JPEG, PNG, WEBP, MP4, WEBM.'));
    }
  },
});

function resolveConfinedMediaPath(urlPath: string): { fullPath: string; mimeType: string } | null {
  if (typeof urlPath !== 'string' || !urlPath.startsWith('/')) return null;

  let baseDir: string | null = null;
  let relPart = '';

  if (urlPath.startsWith('/uploads/')) {
    baseDir = UPLOADS_DIR;
    relPart = urlPath.slice('/uploads/'.length);
  } else if (urlPath.startsWith('/src/assets/images/')) {
    baseDir = ASSETS_IMAGES_DIR;
    relPart = urlPath.slice('/src/assets/images/'.length);
  } else {
    return null;
  }

  if (!relPart || relPart.includes('\0')) return null;
  const resolved = path.resolve(baseDir, relPart);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;

  const ext = path.extname(resolved).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };
  const mimeType = mimeMap[ext];
  if (!mimeType) return null;

  return { fullPath: resolved, mimeType };
}

function sanitizeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  const trimmed = str.trimStart();
  const escaped = /^[=+\-@\t\r]/.test(trimmed) ? `'${str}` : str;
  return `"${escaped.replace(/"/g, '""')}"`;
}

// Connected SSE clients for real-time smart-city event updates
const sseClients = new Set<Response>();

function broadcastRealtimeEvent(eventType: string, payload: Record<string, unknown>) {
  const data = JSON.stringify({ eventType, payload, timestamp: new Date().toISOString() });
  for (const client of sseClients) {
    client.write(`event: ${eventType}\ndata: ${data}\n\n`);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '12mb' }));

  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 160,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many API requests, please wait a moment.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI inference rate limit reached. Please retry in 60 seconds.' },
  });

  app.use('/api', generalLimiter);
  app.use('/api/ai', aiLimiter);

  // Serve confined uploaded media safely
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      dotfiles: 'deny',
      index: false,
      maxAge: '1h',
    }),
  );

  // Health & API documentation
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'RoadVision AI API',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/docs', (_req: Request, res: Response) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'RoadVision AI Municipal Infrastructure API',
        version: '1.0.0',
      },
      endpoints: [
        { method: 'GET', path: '/api/health', description: 'Service & AI pipeline readiness check' },
        { method: 'POST', path: '/api/uploads', description: 'Multipart road damage image/video upload (max 15MB, 5 files)' },
        { method: 'POST', path: '/api/ai/analyze', description: 'Gemini Vision road damage detection & bounding boxes' },
        { method: 'POST', path: '/api/ai/verify-repair', description: 'Before/After repair visual comparison verification' },
        { method: 'POST', path: '/api/ai/parse-voice', description: 'Multilingual voice transcript extraction to complaint fields' },
        { method: 'POST', path: '/api/priority/calculate', description: '0-100 Smart Priority Scoring Engine with Bengaluru POI weights' },
        { method: 'POST', path: '/api/reports/check-duplicate', description: 'Geospatial & category duplicate report detector' },
        { method: 'POST', path: '/api/routes/optimize', description: 'Priority-weighted inspection route optimizer' },
        { method: 'GET', path: '/api/weather/bengaluru', description: 'Live Open-Meteo rainfall & ward waterlogging risk' },
        { method: 'GET', path: '/api/cities/search', description: 'Live multi-city geocoding, arterial OSM roads & surface condition check' },
        { method: 'GET', path: '/api/monitor/streets', description: 'Bengaluru Road Condition Monitor cached verified streets snapshot' },
        { method: 'POST', path: '/api/monitor/refresh', description: 'Fetch & analyze live Mapillary/KartaView/Civic feeds for Bengaluru' },
        { method: 'POST', path: '/api/monitor/street-action', description: 'Verify damaged street for repair, remove non-damaged street, or accept completed work' },
        { method: 'GET', path: '/api/work-feedback', description: 'Get citizen like/dislike counts and comments for a road/repair item' },
        { method: 'POST', path: '/api/work-feedback/react', description: 'Toggle citizen like/dislike reaction on repair work' },
        { method: 'POST', path: '/api/work-feedback/comment', description: 'Submit a citizen comment about repair work' },
        { method: 'GET', path: '/api/monitor/validate-images', description: 'Validate street-level before/progress/after images near exact coordinates' },
        { method: 'GET', path: '/api/road-evidence', description: 'Retrieve location-aware open-source road image evidence with match scoring' },
        { method: 'POST', path: '/api/road-evidence/refresh', description: 'Invalidate & refresh cached road image evidence for a location or report' },
        { method: 'GET', path: '/api/road-evidence/logs', description: 'View recent failed open-source image retrieval logs' },
        { method: 'POST', path: '/api/monitor/export-csv', description: 'Formula-safe CSV export of verified Bengaluru street condition records' },
        { method: 'POST', path: '/api/analytics/export-csv', description: 'Formula-safe CSV dataset export' },
        { method: 'GET', path: '/api/events', description: 'Real-time Server-Sent Events stream for live operational updates' },
      ],
    });
  });

  // Optional auth identity extraction for server logs / rate verification
  app.get('/api/auth/me', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req.headers.authorization);
    if (!decoded) {
      res.status(401).json({ error: 'No valid Firebase Bearer token provided.' });
      return;
    }
    res.json({
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: decoded.email_verified ?? false,
    });
  });

  // Media Uploads
  app.post('/api/uploads', (req: Request, res: Response) => {
    upload.array('files', 5)(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'File upload validation failed.';
        res.status(400).json({ error: message });
        return;
      }
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Please attach at least one valid image or video file.' });
        return;
      }
      const uploaded = files.map((f) => ({
        url: `/uploads/${f.filename}`,
        mimeType: f.mimetype,
        sizeBytes: f.size,
        originalName: f.originalname.slice(0, 120),
      }));
      res.json({ files: uploaded });
    });
  });

  // AI Computer Vision Road Damage Detection
  app.post('/api/ai/analyze', async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType, imageUrl, userContext } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        imageUrl?: string;
        userContext?: string;
      };

      let resolvedBase64 = '';
      let resolvedMime = 'image/jpeg';

      if (typeof imageBase64 === 'string' && imageBase64.length > 0) {
        const cleanB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
        if (cleanB64.length > 10 * 1024 * 1024) {
          res.status(400).json({ error: 'Image payload exceeds maximum size.' });
          return;
        }
        resolvedBase64 = cleanB64;
        resolvedMime = mimeType && ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) ? mimeType : 'image/jpeg';
      } else if (typeof imageUrl === 'string' && imageUrl.length > 0) {
        const confined = resolveConfinedMediaPath(imageUrl);
        if (!confined) {
          res.status(400).json({ error: 'Invalid or unsupported local media path for vision analysis.' });
          return;
        }
        resolvedBase64 = fs.readFileSync(confined.fullPath).toString('base64');
        resolvedMime = confined.mimeType;
      } else {
        res.status(400).json({ error: 'Provide either imageBase64 or a valid uploaded imageUrl.' });
        return;
      }

      const analysis = await analyzeRoadDamageImage({
        base64Data: resolvedBase64,
        mimeType: resolvedMime,
        userContext: typeof userContext === 'string' ? userContext.slice(0, 500) : undefined,
      });

      res.json({ analysis });
    } catch (error: unknown) {
      if (error instanceof AiServiceError) {
        console.info(`AI analysis fallback notice (${error.code}): ${error.message}`);
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'AI vision analysis failed.';
      console.info('AI analysis notice:', message);
      res.status(502).json({ error: 'AI vision analysis is temporarily unavailable. Please try again shortly.' });
    }
  });

  // AI Before-and-After Repair Verification
  app.post('/api/ai/verify-repair', async (req: Request, res: Response) => {
    try {
      const { beforeUrl, afterUrl, beforeBase64, beforeMime, afterBase64, afterMime, notes } = req.body as {
        beforeUrl?: string;
        afterUrl?: string;
        beforeBase64?: string;
        beforeMime?: string;
        afterBase64?: string;
        afterMime?: string;
        notes?: string;
      };

      const resolveSource = (b64?: string, mime?: string, url?: string) => {
        if (b64 && b64.length > 0) {
          return {
            base64: b64.includes(',') ? b64.split(',')[1] : b64,
            mime: mime && ['image/jpeg', 'image/png', 'image/webp'].includes(mime) ? mime : 'image/jpeg',
          };
        }
        if (url) {
          const confined = resolveConfinedMediaPath(url);
          if (confined) {
            return {
              base64: fs.readFileSync(confined.fullPath).toString('base64'),
              mime: confined.mimeType,
            };
          }
        }
        return null;
      };

      const beforeSrc = resolveSource(beforeBase64, beforeMime, beforeUrl);
      const afterSrc = resolveSource(afterBase64, afterMime, afterUrl);

      if (!beforeSrc || !afterSrc) {
        res.status(400).json({ error: 'Both valid before and after repair images are required.' });
        return;
      }

      const verification = await verifyRepairImages({
        beforeBase64: beforeSrc.base64,
        beforeMime: beforeSrc.mime,
        afterBase64: afterSrc.base64,
        afterMime: afterSrc.mime,
        notes: typeof notes === 'string' ? notes.slice(0, 500) : undefined,
      });

      res.json({ verification });
    } catch (error: unknown) {
      if (error instanceof AiServiceError) {
        console.info(`AI verify repair fallback notice (${error.code}): ${error.message}`);
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'Repair verification AI call failed.';
      console.info('AI verify repair notice:', message);
      res.status(502).json({ error: 'Repair verification AI service is temporarily unavailable.' });
    }
  });

  // AI Voice Transcript Extraction
  app.post('/api/ai/parse-voice', async (req: Request, res: Response) => {
    try {
      const { transcript } = req.body as { transcript?: string };
      if (!transcript || typeof transcript !== 'string' || transcript.trim().length < 4) {
        res.status(400).json({ error: 'Voice transcript text is required.' });
        return;
      }
      const extracted = await parseVoiceReportTranscript(transcript.trim().slice(0, 1000));
      res.json({ extracted });
    } catch (error: unknown) {
      if (error instanceof AiServiceError) {
        console.info(`AI voice parse fallback notice (${error.code}): ${error.message}`);
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'Voice parsing failed.';
      console.info('AI voice parse notice:', message);
      res.status(502).json({ error: 'Voice parsing AI service is temporarily unavailable.' });
    }
  });

  // Smart Priority Scoring Engine
  app.post('/api/priority/calculate', (req: Request, res: Response) => {
    const body = req.body as {
      severity?: DamageSeverity;
      latitude?: number;
      longitude?: number;
      ward?: string;
      confirmationsCount?: number;
      ageHours?: number;
      isBlockingTraffic?: boolean;
      isSafetyHazard?: boolean;
      rainfallMm?: number;
    };

    const result = calculatePriorityScore({
      severity: body.severity || 'MEDIUM',
      latitude: Number(body.latitude ?? 12.9716),
      longitude: Number(body.longitude ?? 77.5946),
      ward: String(body.ward || 'Whitefield'),
      confirmationsCount: Number(body.confirmationsCount ?? 1),
      ageHours: Number(body.ageHours ?? 1),
      isBlockingTraffic: Boolean(body.isBlockingTraffic),
      isSafetyHazard: Boolean(body.isSafetyHazard),
      rainfallMm: Number(body.rainfallMm ?? 0),
    });

    res.json(result);
  });

  // Geospatial Duplicate Complaint Detection
  app.post('/api/reports/check-duplicate', (req: Request, res: Response) => {
    const { latitude, longitude, damageType, existingReports, radiusMeters } = req.body as {
      latitude?: number;
      longitude?: number;
      damageType?: string;
      existingReports?: RoadReport[];
      radiusMeters?: number;
    };

    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      res.status(400).json({ error: 'Valid latitude and longitude are required.' });
      return;
    }

    const matches = findNearbyDuplicates(
      {
        latitude,
        longitude,
        damageType: String(damageType || 'Pothole'),
      },
      Array.isArray(existingReports) ? existingReports : [],
      typeof radiusMeters === 'number' ? radiusMeters : 180,
    );

    res.json({ matches });
  });

  // Smart Inspection Route Optimization
  app.post('/api/routes/optimize', (req: Request, res: Response) => {
    const { startLat, startLng, reports } = req.body as {
      startLat?: number;
      startLng?: number;
      reports?: RoadReport[];
    };

    if (!Array.isArray(reports) || reports.length === 0) {
      res.status(400).json({ error: 'At least one report is required to optimize an inspection route.' });
      return;
    }

    const route = optimizeInspectionRoute({
      startLat: typeof startLat === 'number' ? startLat : 12.9716,
      startLng: typeof startLng === 'number' ? startLng : 77.5946,
      reports: reports.slice(0, 25),
    });

    res.json(route);
  });

  // Weather-Aware Road Monitoring (Open-Meteo live API + Bengaluru ward waterlogging index)
  app.get('/api/weather/bengaluru', async (_req: Request, res: Response) => {
    const weather = await getBengaluruWeatherRisk();
    res.json(weather);
  });

  // Multi-City Road Condition Search (Nominatim + Open-Meteo + Overpass)
  app.get('/api/cities/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2 || q.length > 120) {
      res.status(400).json({ error: 'Provide a city or street name (2-120 characters).' });
      return;
    }
    try {
      const result = await searchCityRoadConditions(q);
      res.json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'City road search failed.';
      res.status(502).json({ error: message });
    }
  });

  // Formula-safe CSV Export
  app.post('/api/analytics/export-csv', (req: Request, res: Response) => {
    const { reports } = req.body as { reports?: RoadReport[] };
    if (!Array.isArray(reports)) {
      res.status(400).json({ error: 'Reports array is required for CSV export.' });
      return;
    }

    const headers = [
      'Complaint ID',
      'Damage Type',
      'Severity',
      'Priority Score',
      'Status',
      'Ward',
      'Address',
      'Latitude',
      'Longitude',
      'Department',
      'Assigned Team',
      'Confirmations',
      'Escalated',
      'Repair Cost (INR)',
      'Created At',
    ];

    const rows = reports.map((r) =>
      [
        r.complaintId,
        r.damageType,
        r.severity,
        r.priorityScore,
        r.status,
        r.ward,
        r.address,
        r.latitude,
        r.longitude,
        r.departmentName || 'Unassigned',
        r.assignedTeamName || 'Unassigned',
        r.confirmationsCount,
        r.escalated ? 'Yes' : 'No',
        r.repairCostInr ?? 0,
        r.createdAt,
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const csv = [headers.map(sanitizeCsvCell).join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="roadvision-bengaluru-reports.csv"');
    res.send(csv);
  });

  // Bengaluru Road Condition Monitor (Mapillary / KartaView / Civic Feeds + Nominatim + Gemini Vision)
  app.get('/api/monitor/streets', (_req: Request, res: Response) => {
    res.json(getMonitorSnapshot());
  });

  app.post('/api/monitor/refresh', (_req: Request, res: Response) => {
    try {
      const snapshot = startMonitorRefresh();
      res.status(202).json(snapshot);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Monitor feed refresh failed.';
      console.error('Monitor refresh error:', error);
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/monitor/street-action', (req: Request, res: Response) => {
    const body = req.body as {
      streetId?: string;
      action?: string;
      actorName?: string;
      actorRole?: string;
      notes?: string;
    };
    const streetId = typeof body.streetId === 'string' ? body.streetId.trim().slice(0, 128) : '';
    const validActions: MonitorStreetActionType[] = ['approve_repair', 'remove', 'accept_work'];
    if (!streetId || !body.action || !validActions.includes(body.action as MonitorStreetActionType)) {
      res.status(400).json({ error: 'Valid streetId and action (approve_repair | remove | accept_work) are required.' });
      return;
    }
    const actorRole = typeof body.actorRole === 'string' ? body.actorRole.trim().toLowerCase() : '';
    if (actorRole && !['official', 'admin'].includes(actorRole)) {
      res.status(403).json({ error: 'Only Admin or Official roles can perform street verification actions.' });
      return;
    }
    const updatedSnapshot = applyMonitorStreetAction({
      streetId,
      action: body.action as MonitorStreetActionType,
      actorName: typeof body.actorName === 'string' ? body.actorName.slice(0, 80) : 'Authorized Official',
      actorRole: actorRole || 'official',
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 240) : undefined,
    });
    res.json(updatedSnapshot);
  });

  app.get('/api/work-feedback', (req: Request, res: Response) => {
    const targetId = typeof req.query.targetId === 'string' ? req.query.targetId.trim().slice(0, 128) : '';
    const visitorId = typeof req.query.visitorId === 'string' ? req.query.visitorId.trim().slice(0, 128) : '';
    if (!targetId) {
      res.status(400).json({ error: 'targetId query parameter is required.' });
      return;
    }
    const store = readWorkFeedbackStore();
    res.json(toWorkFeedbackSummary(targetId, visitorId, store[targetId]));
  });

  app.post('/api/work-feedback/react', (req: Request, res: Response) => {
    const body = req.body as {
      targetId?: string;
      visitorId?: string;
      reaction?: string;
    };
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim().slice(0, 128) : '';
    const visitorId = typeof body.visitorId === 'string' ? body.visitorId.trim().slice(0, 128) : '';
    const reaction = body.reaction;
    if (!targetId || !visitorId || (reaction !== 'like' && reaction !== 'dislike')) {
      res.status(400).json({ error: 'Valid targetId, visitorId, and reaction (like | dislike) are required.' });
      return;
    }
    const store = readWorkFeedbackStore();
    const rec: StoredWorkFeedbackRecord = store[targetId] || { reactions: {}, comments: [] };
    if (rec.reactions[visitorId] === reaction) {
      delete rec.reactions[visitorId];
    } else {
      rec.reactions[visitorId] = reaction;
    }
    store[targetId] = rec;
    writeWorkFeedbackStore(store);
    res.json(toWorkFeedbackSummary(targetId, visitorId, rec));
  });

  app.post('/api/work-feedback/comment', (req: Request, res: Response) => {
    const body = req.body as {
      targetId?: string;
      visitorId?: string;
      authorName?: string;
      authorRole?: string;
      text?: string;
    };
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim().slice(0, 128) : '';
    const visitorId = typeof body.visitorId === 'string' ? body.visitorId.trim().slice(0, 128) : '';
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
    if (!targetId || text.length < 2) {
      res.status(400).json({ error: 'Valid targetId and a non-empty comment (at least 2 characters) are required.' });
      return;
    }
    const store = readWorkFeedbackStore();
    const rec: StoredWorkFeedbackRecord = store[targetId] || { reactions: {}, comments: [] };
    rec.comments.push({
      id: `cmt_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
      authorName: (typeof body.authorName === 'string' && body.authorName.trim().slice(0, 60)) || 'Citizen',
      authorRole: (typeof body.authorRole === 'string' && body.authorRole.trim().slice(0, 30)) || 'citizen',
      text,
      createdAt: new Date().toISOString(),
    });
    store[targetId] = rec;
    writeWorkFeedbackStore(store);
    res.json(toWorkFeedbackSummary(targetId, visitorId, rec));
  });

  app.get('/api/monitor/validate-images', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const regionName = typeof req.query.regionName === 'string' ? req.query.regionName.slice(0, 120) : undefined;

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid finite lat and lng query parameters are required.' });
      return;
    }

    try {
      const result = await validateImagesForCoordinates({ lat, lng, status, regionName });
      res.json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Image validation failed.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/road-evidence', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid finite lat and lng query parameters are required.' });
      return;
    }
    const roadReportId = String(req.query.reportId || 'loc').slice(0, 128);
    const roadName = typeof req.query.roadName === 'string' ? req.query.roadName.slice(0, 140) : undefined;
    const locality = typeof req.query.locality === 'string' ? req.query.locality.slice(0, 100) : undefined;
    const repairStatus = typeof req.query.repairStatus === 'string' ? req.query.repairStatus.slice(0, 40) : undefined;
    const includeIllustrative = req.query.includeIllustrative === 'true';
    const forceRefresh = req.query.forceRefresh === 'true';

    try {
      const bundle = await retrieveLocationAwareRoadEvidence({
        roadReportId,
        lat,
        lng,
        roadName,
        locality,
        repairStatus,
        includeIllustrative,
        forceRefresh,
      });
      res.json(bundle);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Road evidence retrieval failed.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/road-evidence/refresh', async (req: Request, res: Response) => {
    const body = req.body as {
      reportId?: string;
      lat?: number;
      lng?: number;
      roadName?: string;
      locality?: string;
      repairStatus?: string;
      includeIllustrative?: boolean;
    };
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid finite lat and lng are required.' });
      return;
    }
    invalidateRoadEvidenceCacheForLocation(lat, lng);
    try {
      const bundle = await retrieveLocationAwareRoadEvidence({
        roadReportId: String(body.reportId || 'loc').slice(0, 128),
        lat,
        lng,
        roadName: typeof body.roadName === 'string' ? body.roadName.slice(0, 140) : undefined,
        locality: typeof body.locality === 'string' ? body.locality.slice(0, 100) : undefined,
        repairStatus: typeof body.repairStatus === 'string' ? body.repairStatus.slice(0, 40) : undefined,
        includeIllustrative: Boolean(body.includeIllustrative),
        forceRefresh: true,
      });
      res.json(bundle);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Road evidence refresh failed.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/road-evidence/logs', (_req: Request, res: Response) => {
    res.json({ logs: getRetrievalFailureLogs(50) });
  });

  app.post('/api/monitor/export-csv', (req: Request, res: Response) => {
    const { streets } = req.body as { streets?: MonitoredStreetRecord[] };
    if (!Array.isArray(streets)) {
      res.status(400).json({ error: 'Streets array is required for CSV export.' });
      return;
    }

    const headers = [
      'Street Name',
      'Area',
      'Ward',
      'Zone',
      'Road Status',
      'Danger Level',
      'Danger Basis',
      'AI Confidence',
      'Damage Type',
      'Danger Reason',
      'Latitude',
      'Longitude',
      'Oldest Capture',
      'Latest Capture',
      'Capture Count',
      'Source',
      'Licence',
      'Attribution',
      'Image URL',
      'GBA Portal Link',
    ];

    const rows = streets.map((s) =>
      [
        s.streetName,
        s.area,
        s.ward,
        s.zone,
        s.roadStatus,
        s.dangerLevel,
        'AI estimate',
        s.confidence,
        s.damageType,
        s.dangerReason,
        s.lat,
        s.lng,
        s.oldestCapturedAt,
        s.latestCapturedAt,
        s.captureCount,
        s.source,
        s.licence,
        s.attribution,
        s.primaryImageUrl,
        s.gbaReportUrl,
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const csv = [headers.map(sanitizeCsvCell).join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bengaluru-road-condition-monitor.csv"');
    res.send(csv);
  });

  // Real-time Server-Sent Events
  app.get('/api/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected' })}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.post('/api/events/broadcast', (req: Request, res: Response) => {
    const { eventType, title, message, severity, reportId } = req.body as {
      eventType?: string;
      title?: string;
      message?: string;
      severity?: string;
      reportId?: string;
    };
    broadcastRealtimeEvent(String(eventType || 'report_update'), {
      title: String(title || 'RoadVision Update'),
      message: String(message || 'Infrastructure status updated.'),
      severity: String(severity || 'MEDIUM'),
      reportId: reportId ? String(reportId) : undefined,
    });
    res.json({ ok: true, connectedClients: sseClients.size });
  });

  // Vite or production static serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use('/src/assets/images', express.static(ASSETS_IMAGES_DIR));
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RoadVision AI server running on http://0.0.0.0:${PORT}`);
    startDailyMonitorScheduler();
  });
}

startServer().catch((err) => {
  console.error('Failed to start RoadVision AI server:', err);
  process.exit(1);
});

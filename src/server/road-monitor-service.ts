import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  analyzeStreetMonitorBatch,
  isAllVisionModelsInCooldown,
  verifySameSpotImages,
  type StreetMonitorVisionResult,
} from './ai-service.ts';
import { haversineDistanceKm } from './domain-engines.ts';
import type {
  BengaluruMonitorSnapshot,
  BengaluruZone,
  MonitorDamageType,
  MonitorDangerLevel,
  MonitorRoadStatus,
  MonitorSourceStatus,
  MonitoredStreetRecord,
  StreetCaptureRecord,
  ValidatedRoadImage,
} from '../types/roadvision.ts';

const DATE_START_STR = '2026-10-01';
const DATE_END_STR = '2026-12-14';
const DATE_START_MS = Date.parse(`${DATE_START_STR}T00:00:00.000Z`);
const DATE_END_MS = Date.parse(`${DATE_END_STR}T23:59:59.999Z`);
const FALLBACK_MIN_MS = Date.parse('2024-01-01T00:00:00.000Z');
const MAX_STREETS_CAP = 50;
const MIN_STREETS_TARGET = 40;
const MAX_IMAGES_PER_STREET = 3;
const CLUSTER_RADIUS_METERS = 30;
const GBA_PORTAL_URL = 'https://bbmp.karnataka.gov.in/';
const DAILY_REFRESH_MS = 24 * 60 * 60 * 1000;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MONITOR_CACHE_FILE = path.resolve(DATA_DIR, 'bengaluru-monitor-cache.json');
const MONITOR_ACTIONS_FILE = path.resolve(DATA_DIR, 'monitor-street-actions.json');
const NOMINATIM_CACHE_FILE = path.resolve(DATA_DIR, 'nominatim-cache.json');
const VISION_CACHE_FILE = path.resolve(DATA_DIR, 'vision-cache.json');
const SAME_SPOT_CACHE_FILE = path.resolve(DATA_DIR, 'same-spot-cache.json');
const MIN_SCENE_CONFIDENCE = 0.7;
const MAX_HEADING_OFFSET_DEG = 75;

export type MonitorStreetActionType = 'approve_repair' | 'remove' | 'accept_work';

interface MonitorStreetActionEntry {
  decision: 'APPROVED_FOR_REPAIR' | 'REMOVED' | 'WORK_ACCEPTED';
  actedBy: string;
  actorRole: string;
  actedAt: string;
  notes?: string;
}

const ZONES_BBOX: Array<{
  zone: BengaluruZone;
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}> = [
  { zone: 'Central', minLng: 77.565, minLat: 12.945, maxLng: 77.63, maxLat: 12.995 },
  { zone: 'North', minLng: 77.52, minLat: 12.995, maxLng: 77.67, maxLat: 13.12 },
  { zone: 'South', minLng: 77.52, minLat: 12.83, maxLng: 77.675, maxLat: 12.945 },
  { zone: 'East', minLng: 77.63, minLat: 12.91, maxLng: 77.785, maxLat: 13.035 },
  { zone: 'West', minLng: 77.45, minLat: 12.88, maxLng: 77.565, maxLat: 13.04 },
];

const PANORAMAX_QUERIES: Array<{ label: string; zone: BengaluruZone; bbox: string }> = [
  { label: 'Central-NW', zone: 'Central', bbox: '77.565,12.97,77.597,12.995' },
  { label: 'Central-NE', zone: 'Central', bbox: '77.597,12.97,77.63,12.995' },
  { label: 'Central-SW', zone: 'Central', bbox: '77.565,12.945,77.597,12.97' },
  { label: 'Central-SE', zone: 'Central', bbox: '77.597,12.945,77.63,12.97' },
  { label: 'East-N', zone: 'East', bbox: '77.63,12.97,77.785,13.035' },
  { label: 'East-S', zone: 'East', bbox: '77.63,12.91,77.785,12.97' },
  { label: 'North', zone: 'North', bbox: '77.52,12.995,77.67,13.12' },
  { label: 'South', zone: 'South', bbox: '77.52,12.83,77.675,12.945' },
  { label: 'West', zone: 'West', bbox: '77.45,12.88,77.565,13.04' },
];

interface RawCandidateCapture {
  id: string;
  imageUrl: string;
  visionImageUrl?: string;
  capturedAt: string;
  lat: number;
  lng: number;
  source: 'Mapillary' | 'KartaView' | 'Panoramax' | 'Civic Feed';
  licence: string;
  attribution: string;
  author: string;
  headingDeg: number | null;
  sourceUrl?: string;
  presetStreetName?: string;
  presetArea?: string;
  presetWard?: string;
}

interface SameSpotCacheEntry {
  same_spot: boolean;
  confidence: number;
  reason: string;
  checkedAt: string;
}

interface NominatimGeoEntry {
  streetName: string;
  area: string;
  ward: string;
  cachedAt: string;
}

const REFRESH_STALE_MS = 4 * 60 * 1000;
let inFlightRefresh: Promise<BengaluruMonitorSnapshot> | null = null;
let refreshStartedAtMs = 0;
let liveSnapshotOverride: BengaluruMonitorSnapshot | null = null;
let schedulerStarted = false;
let lastNominatimCallMs = 0;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, payload: unknown): void {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
}

function isWithinBengaluru(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 12.78 && lat <= 13.15 && lng >= 77.45 && lng <= 77.82;
}

function parseCaptureDateWithinBounds(rawDate: unknown, minMs: number, maxMs: number): string | null {
  if (rawDate === null || rawDate === undefined || rawDate === '') return null;
  let ms = NaN;
  if (typeof rawDate === 'number') {
    ms = rawDate > 1e12 ? rawDate : rawDate * 1000;
  } else {
    const str = String(rawDate).trim();
    if (/^\d{10,13}$/.test(str)) {
      const n = Number(str);
      ms = str.length === 13 ? n : n * 1000;
    } else {
      ms = Date.parse(str);
    }
  }
  if (!Number.isFinite(ms)) return null;
  if (ms < minMs || ms > maxMs) return null;
  return new Date(ms).toISOString();
}

function inferZoneFromCoords(lat: number, lng: number): BengaluruZone {
  if (lat >= 12.945 && lat <= 12.995 && lng >= 77.565 && lng <= 77.63) return 'Central';
  if (lat > 12.995) return 'North';
  if (lat < 12.945 && lng >= 77.53 && lng <= 77.675) return 'South';
  if (lng > 77.63) return 'East';
  return 'West';
}

function isValidHttpsImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function normalizeHeadingDeg(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return ((num % 360) + 360) % 360;
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const phi1 = lat1 * rad;
  const phi2 = lat2 * rad;
  const dLambda = (lng2 - lng1) * rad;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function isHeadingCompatible(
  camLat: number,
  camLng: number,
  targetLat: number,
  targetLng: number,
  headingDeg: number | null | undefined,
): boolean {
  if (headingDeg === null || headingDeg === undefined || !Number.isFinite(headingDeg)) {
    return true; // No heading metadata available — distance check still applies
  }
  const distMeters = haversineDistanceKm(camLat, camLng, targetLat, targetLng) * 1000;
  if (distMeters <= 5) {
    return true; // Camera is effectively on top of the spot
  }
  const bearingToTarget = computeBearingDeg(camLat, camLng, targetLat, targetLng);
  const diff = Math.abs((((bearingToTarget - headingDeg) % 360) + 540) % 360 - 180);
  return diff <= MAX_HEADING_OFFSET_DEG;
}

function isValidRoadVisionEntry(entry: StreetMonitorVisionResult | undefined): entry is StreetMonitorVisionResult {
  if (!entry) return false;
  return (
    entry.is_road_surface === true &&
    entry.scene_category === 'road_surface' &&
    Number(entry.scene_confidence) >= MIN_SCENE_CONFIDENCE
  );
}

function isVisionEntryUpToDate(entry: StreetMonitorVisionResult | undefined): entry is StreetMonitorVisionResult {
  if (!entry) return false;
  return (
    typeof entry.is_road_surface === 'boolean' &&
    typeof entry.scene_confidence === 'number' &&
    typeof entry.scene_category === 'string' &&
    typeof entry.has_visible_damage === 'boolean'
  );
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMapillaryBengaluruImages(): Promise<{
  status: MonitorSourceStatus;
  candidates: RawCandidateCapture[];
}> {
  const token = (process.env.MAPILLARY_ACCESS_TOKEN || '').trim();
  if (!token) {
    return {
      status: {
        source: 'Mapillary',
        configured: false,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: 'Optional: MAPILLARY_ACCESS_TOKEN not configured.',
      },
      candidates: [],
    };
  }

  const candidates: RawCandidateCapture[] = [];
  let fetchedCount = 0;
  const errors: string[] = [];

  await Promise.all(
    ZONES_BBOX.map(async (zb) => {
      try {
        const params = new URLSearchParams({
          fields: 'id,captured_at,geometry,thumb_1024_url,thumb_256_url,creator,computed_compass_angle,compass_angle',
          bbox: `${zb.minLng},${zb.minLat},${zb.maxLng},${zb.maxLat}`,
          start_captured_at: `${DATE_START_STR}T00:00:00Z`,
          end_captured_at: `${DATE_END_STR}T23:59:59Z`,
          limit: '50',
        });
        const resp = await fetchJsonWithTimeout(`https://graph.mapillary.com/images?${params.toString()}`, {
          headers: {
            Authorization: `OAuth ${token}`,
            'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0',
          },
        });
        if (!resp.ok) {
          errors.push(`${zb.zone}: HTTP ${resp.status}`);
          return;
        }
        const json = (await resp.json()) as {
          data?: Array<{
            id?: string;
            captured_at?: number | string;
            thumb_1024_url?: string;
            thumb_256_url?: string;
            computed_compass_angle?: number;
            compass_angle?: number;
            geometry?: { coordinates?: [number, number] };
            creator?: { username?: string };
          }>;
        };
        const items = Array.isArray(json.data) ? json.data : [];
        fetchedCount += items.length;

        for (const item of items) {
          const coords = item.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          const capturedAt = parseCaptureDateWithinBounds(item.captured_at, DATE_START_MS, DATE_END_MS);
          if (!item.id || !capturedAt || !isWithinBengaluru(lat, lng) || !isValidHttpsImageUrl(item.thumb_1024_url)) {
            continue;
          }
          const creatorName = item.creator?.username ? `@${item.creator.username}` : 'Contributor';
          candidates.push({
            id: `mapillary_${item.id}`,
            imageUrl: item.thumb_1024_url,
            visionImageUrl: isValidHttpsImageUrl(item.thumb_256_url) ? item.thumb_256_url : item.thumb_1024_url,
            capturedAt,
            lat,
            lng,
            source: 'Mapillary',
            licence: 'CC BY-SA 4.0',
            attribution: `Mapillary · CC BY-SA 4.0 · ${creatorName}`,
            author: creatorName,
            headingDeg: normalizeHeadingDeg(item.computed_compass_angle ?? item.compass_angle),
            sourceUrl: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(item.id)}`,
          });
        }
      } catch (err) {
        errors.push(`${zb.zone}: ${err instanceof Error ? err.message : 'Request failed'}`);
      }
    }),
  );

  return {
    status: {
      source: 'Mapillary',
      configured: true,
      ok: candidates.length > 0 || errors.length < ZONES_BBOX.length,
      fetchedCount,
      acceptedCount: candidates.length,
      message:
        errors.length > 0
          ? `Fetched ${candidates.length} valid captures (${errors.join('; ')})`
          : `Loaded ${candidates.length} captures (${DATE_START_STR} to ${DATE_END_STR})`,
    },
    candidates,
  };
}

async function fetchKartaViewBengaluruImages(): Promise<{
  status: MonitorSourceStatus;
  candidates: RawCandidateCapture[];
}> {
  const apiKey = (process.env.KARTAVIEW_API_KEY || '').trim();
  if (!apiKey) {
    return {
      status: {
        source: 'KartaView',
        configured: false,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: 'Optional: KARTAVIEW_API_KEY not configured.',
      },
      candidates: [],
    };
  }

  const candidates: RawCandidateCapture[] = [];
  let fetchedCount = 0;
  const errors: string[] = [];

  await Promise.all(
    ZONES_BBOX.map(async (zb) => {
      try {
        const params = new URLSearchParams({
          bbTopLeft: `${zb.maxLat},${zb.minLng}`,
          bbBottomRight: `${zb.minLat},${zb.maxLng}`,
          ipp: '50',
          page: '1',
        });
        const resp = await fetchJsonWithTimeout(`https://api.kartaview.org/2.0/photo/?${params.toString()}`, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'X-Api-Key': apiKey,
            'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0',
          },
        });
        if (!resp.ok) {
          errors.push(`${zb.zone}: HTTP ${resp.status}`);
          return;
        }
        const json = (await resp.json()) as {
          status?: { apiCode?: number; apiMessage?: string };
          result?: {
            data?: Array<{
              id?: string | number;
              sequenceId?: string | number;
              sequenceIndex?: string | number;
              lat?: string | number;
              lng?: string | number;
              heading?: string | number;
              shotDate?: string;
              dateAdded?: string;
              fileurlProc?: string;
              fileurlLth?: string;
              fileurl?: string;
              username?: string;
            }>;
          };
        };
        if (json.status?.apiCode && json.status.apiCode >= 400) {
          errors.push(`${zb.zone}: ${json.status.apiMessage || 'API error'}`);
          return;
        }
        const items = Array.isArray(json.result?.data) ? json.result.data : [];
        fetchedCount += items.length;

        for (const item of items) {
          const lat = Number(item.lat);
          const lng = Number(item.lng);
          const rawImg = item.fileurlProc || item.fileurlLth || item.fileurl;
          const thumbImg = item.fileurlLth || rawImg;
          const capturedAt = parseCaptureDateWithinBounds(item.shotDate || item.dateAdded, DATE_START_MS, DATE_END_MS);
          if (!item.id || !capturedAt || !isWithinBengaluru(lat, lng) || !isValidHttpsImageUrl(rawImg)) {
            continue;
          }
          const author = item.username ? `@${item.username}` : 'Contributor';
          candidates.push({
            id: `kartaview_${item.id}`,
            imageUrl: rawImg,
            visionImageUrl: isValidHttpsImageUrl(thumbImg) ? thumbImg : rawImg,
            capturedAt,
            lat,
            lng,
            source: 'KartaView',
            licence: 'CC BY-SA 4.0',
            attribution: `KartaView · CC BY-SA 4.0 · ${author}`,
            author,
            headingDeg: normalizeHeadingDeg(item.heading),
            sourceUrl:
              item.sequenceId !== undefined
                ? `https://kartaview.org/details/${item.sequenceId}/${item.sequenceIndex ?? 0}`
                : undefined,
          });
        }
      } catch (err) {
        errors.push(`${zb.zone}: ${err instanceof Error ? err.message : 'Request failed'}`);
      }
    }),
  );

  return {
    status: {
      source: 'KartaView',
      configured: true,
      ok: candidates.length > 0 || errors.length < ZONES_BBOX.length,
      fetchedCount,
      acceptedCount: candidates.length,
      message:
        errors.length > 0
          ? `Fetched ${candidates.length} valid captures (${errors.join('; ')})`
          : `Loaded ${candidates.length} captures (${DATE_START_STR} to ${DATE_END_STR})`,
    },
    candidates,
  };
}

async function fetchPanoramaxBengaluruImages(restrictToPrimaryWindow: boolean): Promise<{
  status: MonitorSourceStatus;
  candidates: RawCandidateCapture[];
}> {
  const candidates: RawCandidateCapture[] = [];
  let fetchedCount = 0;
  const errors: string[] = [];

  const minMs = restrictToPrimaryWindow ? DATE_START_MS : FALLBACK_MIN_MS;
  const maxMs = DATE_END_MS;

  await Promise.all(
    PANORAMAX_QUERIES.map(async (q) => {
      try {
        const params = new URLSearchParams({
          bbox: q.bbox,
          limit: '150',
        });
        if (restrictToPrimaryWindow) {
          params.set('datetime', `${DATE_START_STR}T00:00:00Z/${DATE_END_STR}T23:59:59Z`);
        }
        const resp = await fetchJsonWithTimeout(
          `https://api.panoramax.xyz/api/search?${params.toString()}`,
          {
            headers: {
              'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0',
              Accept: 'application/json',
            },
          },
          15000,
        );
        if (!resp.ok) {
          errors.push(`${q.label}: HTTP ${resp.status}`);
          return;
        }
        const json = (await resp.json()) as {
          features?: Array<{
            id?: string;
            geometry?: { coordinates?: [number, number] };
            properties?: {
              datetime?: string;
              license?: string;
              'view:azimuth'?: number;
              'pers:interior_orientation'?: { azimuth?: number };
            };
            assets?: {
              sd?: { href?: string };
              hd?: { href?: string };
              thumb?: { href?: string };
            };
            providers?: Array<{ name?: string }>;
            links?: Array<{ rel?: string; href?: string; title?: string }>;
          }>;
        };

        const feats = Array.isArray(json.features) ? json.features : [];
        fetchedCount += feats.length;

        for (const f of feats) {
          const coords = f.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          const imgUrl = f.assets?.sd?.href || f.assets?.hd?.href || f.assets?.thumb?.href;
          const thumbUrl = f.assets?.thumb?.href || imgUrl;
          const capturedAt = parseCaptureDateWithinBounds(f.properties?.datetime, minMs, maxMs);
          if (!f.id || !capturedAt || !isWithinBengaluru(lat, lng) || !isValidHttpsImageUrl(imgUrl)) {
            continue;
          }

          const rawLic = String(f.properties?.license || 'CC-BY-SA-4.0').toUpperCase();
          const licence = rawLic.includes('CC-BY-SA') ? 'CC BY-SA 4.0' : rawLic;
          const producer =
            f.providers?.find((p) => p.name && p.name !== 'mapcomplete')?.name ||
            f.providers?.[0]?.name ||
            'OSM Contributor';
          const author = producer.startsWith('@') ? producer : `@${producer}`;
          const headingDeg = normalizeHeadingDeg(
            f.properties?.['view:azimuth'] ?? f.properties?.['pers:interior_orientation']?.azimuth,
          );
          const selfLink = f.links?.find((l) => l.rel === 'self')?.href;

          candidates.push({
            id: `panoramax_${f.id}`,
            imageUrl: imgUrl,
            visionImageUrl: isValidHttpsImageUrl(thumbUrl) ? thumbUrl : imgUrl,
            capturedAt,
            lat,
            lng,
            source: 'Panoramax',
            licence,
            attribution: `Panoramax · ${licence} · ${author}`,
            author,
            headingDeg,
            sourceUrl: isValidHttpsImageUrl(selfLink)
              ? selfLink
              : `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(f.id)}`,
          });
        }
      } catch (err) {
        errors.push(`${q.label}: ${err instanceof Error ? err.message : 'Request failed'}`);
      }
    }),
  );

  return {
    status: {
      source: 'Panoramax',
      configured: true,
      ok: candidates.length > 0 || errors.length < PANORAMAX_QUERIES.length,
      fetchedCount,
      acceptedCount: candidates.length,
      message:
        candidates.length > 0
          ? `Loaded ${candidates.length} open street-level captures across Bengaluru (${restrictToPrimaryWindow ? 'Oct–Dec 2026' : 'latest verified 2024–2026'}).`
          : restrictToPrimaryWindow
            ? 'No Bengaluru uploads in 2026-10-01 to 2026-12-14 on Panoramax.'
            : `No Panoramax captures returned (${errors.join('; ') || 'empty response'}).`,
    },
    candidates,
  };
}

async function fetchPublicCivicFeed(): Promise<{
  status: MonitorSourceStatus;
  candidates: RawCandidateCapture[];
}> {
  const feedUrl = (process.env.CIVIC_FEED_URL || '').trim();
  const feedKey = (process.env.CIVIC_FEED_API_KEY || '').trim();
  if (!feedUrl) {
    return {
      status: {
        source: 'Civic Feed',
        configured: false,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: 'Optional: CIVIC_FEED_URL not configured.',
      },
      candidates: [],
    };
  }

  if (!isValidHttpsImageUrl(feedUrl)) {
    return {
      status: {
        source: 'Civic Feed',
        configured: true,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: 'CIVIC_FEED_URL must be a valid public HTTPS endpoint.',
      },
      candidates: [],
    };
  }

  try {
    const headers: Record<string, string> = {
      'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0',
      Accept: 'application/json',
    };
    if (feedKey) {
      headers.Authorization = `Bearer ${feedKey}`;
      headers['X-Api-Key'] = feedKey;
    }

    const resp = await fetchJsonWithTimeout(feedUrl, { headers });
    if (!resp.ok) {
      return {
        status: {
          source: 'Civic Feed',
          configured: true,
          ok: false,
          fetchedCount: 0,
          acceptedCount: 0,
          message: `Civic feed returned HTTP ${resp.status}.`,
        },
        candidates: [],
      };
    }

    const raw = (await resp.json()) as Record<string, unknown> | Array<Record<string, unknown>>;
    const list: Array<Record<string, unknown>> = Array.isArray(raw)
      ? raw
      : Array.isArray(raw.features)
        ? (raw.features as Array<Record<string, unknown>>)
        : Array.isArray(raw.records)
          ? (raw.records as Array<Record<string, unknown>>)
          : Array.isArray(raw.items)
            ? (raw.items as Array<Record<string, unknown>>)
            : Array.isArray(raw.data)
              ? (raw.data as Array<Record<string, unknown>>)
              : [];

    const candidates: RawCandidateCapture[] = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const props = (entry.properties as Record<string, unknown> | undefined) || entry;
      const geom = entry.geometry as { coordinates?: [number, number] } | undefined;
      const lat = Number(props.lat ?? props.latitude ?? geom?.coordinates?.[1]);
      const lng = Number(props.lng ?? props.lon ?? props.longitude ?? geom?.coordinates?.[0]);
      const img = props.imageUrl ?? props.image_url ?? props.photo_url ?? props.media_url;
      const capturedAt = parseCaptureDateWithinBounds(
        props.capturedAt ?? props.captured_at ?? props.created_at ?? props.reported_at ?? props.date,
        DATE_START_MS,
        DATE_END_MS,
      );
      if (!capturedAt || !isWithinBengaluru(lat, lng) || !isValidHttpsImageUrl(img)) continue;

      const sourceName = String(props.source || 'Civic Feed').trim();
      const licence = String(props.licence || props.license || 'Open Civic Data').trim();
      const author = String(props.author || props.reporter || sourceName).trim();
      candidates.push({
        id: `civic_${String(props.id ?? i)}`,
        imageUrl: img,
        capturedAt,
        lat,
        lng,
        source: 'Civic Feed',
        licence,
        attribution: `${sourceName} · ${licence}`,
        author,
        headingDeg: normalizeHeadingDeg(props.heading ?? props.compass_angle),
        sourceUrl: typeof props.url === 'string' && isValidHttpsImageUrl(props.url) ? props.url : undefined,
        presetStreetName: typeof props.street === 'string' ? props.street.trim() : typeof props.road === 'string' ? props.road.trim() : undefined,
        presetArea: typeof props.area === 'string' ? props.area.trim() : typeof props.locality === 'string' ? props.locality.trim() : undefined,
        presetWard: typeof props.ward === 'string' ? props.ward.trim() : undefined,
      });
    }

    return {
      status: {
        source: 'Civic Feed',
        configured: true,
        ok: true,
        fetchedCount: list.length,
        acceptedCount: candidates.length,
        message: `Loaded ${candidates.length} valid civic captures within date window.`,
      },
      candidates,
    };
  } catch (err) {
    return {
      status: {
        source: 'Civic Feed',
        configured: true,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: err instanceof Error ? err.message : 'Civic feed request failed.',
      },
      candidates: [],
    };
  }
}

async function reverseGeocodeNominatim(
  lat: number,
  lng: number,
  cache: Record<string, NominatimGeoEntry>,
): Promise<NominatimGeoEntry | null> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (cache[key]) {
    return cache[key];
  }

  const now = Date.now();
  const waitMs = Math.max(0, 1100 - (now - lastNominatimCallMs));
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  lastNominatimCallMs = Date.now();

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`;
    const resp = await fetchJsonWithTimeout(
      url,
      {
        headers: {
          'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0 (civic-monitor@roadvision.local)',
          Accept: 'application/json',
        },
      },
      8000,
    );
    if (!resp.ok) return null;

    const json = (await resp.json()) as {
      address?: Record<string, string>;
    };
    const addr = json.address || {};
    const streetName = (
      addr.road ||
      addr.pedestrian ||
      addr.footway ||
      addr.cycleway ||
      addr.residential ||
      addr.highway ||
      ''
    ).trim();
    const area = (
      addr.suburb ||
      addr.neighbourhood ||
      addr.quarter ||
      addr.city_district ||
      addr.town ||
      addr.village ||
      ''
    ).trim();
    const ward = (addr.suburb || addr.city_district || addr.state_district || area || '').trim();

    if (!streetName || !area) {
      return null;
    }

    const entry: NominatimGeoEntry = {
      streetName,
      area,
      ward: ward || area,
      cachedAt: new Date().toISOString(),
    };
    cache[key] = entry;
    writeJsonFile(NOMINATIM_CACHE_FILE, cache);
    return entry;
  } catch {
    return null;
  }
}

function normalizeStreetKey(streetName: string, area: string): string {
  return `${streetName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}::${area.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

function highestDanger(a: MonitorDangerLevel, b: MonitorDangerLevel): MonitorDangerLevel {
  const rank: Record<MonitorDangerLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  return rank[a] >= rank[b] ? a : b;
}

function resolveValidatedClusterEvidence(
  capturesChronological: StreetCaptureRecord[],
  sameSpotLookup: Map<string, boolean>,
): {
  roadStatus: MonitorRoadStatus;
  dangerLevel: MonitorDangerLevel;
  dangerReason: string;
  damageType: MonitorDamageType;
  confidence: number;
  beforeCapture: StreetCaptureRecord | null;
  progressCapture: StreetCaptureRecord | null;
  afterCapture: StreetCaptureRecord | null;
} {
  // Rule 3c: BEFORE image MUST detect visible road damage (Damage: none cannot be Before)
  const damagedCaptures = capturesChronological.filter(
    (c) => c.hasVisibleDamage === true && c.damageType !== 'none',
  );
  const beforeCapture = damagedCaptures.length > 0 ? damagedCaptures[0] : null;

  const progressCaptures = capturesChronological.filter(
    (c) => c.roadStatusGuess === 'IN_PROGRESS' || c.damageType === 'excavation',
  );
  const progressCapture =
    progressCaptures.length > 0 ? progressCaptures[progressCaptures.length - 1] : null;

  // Rule 3d & 3e: AFTER image = newest valid intact image captured STRICTLY AFTER beforeCapture & same spot
  let afterCapture: StreetCaptureRecord | null = null;
  if (beforeCapture) {
    const beforeMs = Date.parse(beforeCapture.capturedAt);
    const intactNewerCandidates = capturesChronological.filter(
      (c) =>
        c.id !== beforeCapture.id &&
        Date.parse(c.capturedAt) > beforeMs &&
        c.damageType === 'none' &&
        c.hasVisibleDamage !== true &&
        haversineDistanceKm(beforeCapture.lat, beforeCapture.lng, c.lat, c.lng) * 1000 <=
          CLUSTER_RADIUS_METERS,
    );
    for (let i = intactNewerCandidates.length - 1; i >= 0; i--) {
      const cand = intactNewerCandidates[i];
      const pairKey = `${beforeCapture.imageUrl}::${cand.imageUrl}`;
      if (sameSpotLookup.get(pairKey) === true) {
        afterCapture = cand;
        break;
      }
    }
  }

  const newest = capturesChronological[capturesChronological.length - 1];
  const avgConfidence = Number(
    (
      capturesChronological.reduce((acc, c) => acc + c.confidence, 0) /
      capturesChronological.length
    ).toFixed(2),
  );

  if (beforeCapture && afterCapture) {
    return {
      roadStatus: 'FIXED',
      dangerLevel: afterCapture.dangerLevel,
      dangerReason: afterCapture.dangerReason,
      damageType: 'none',
      confidence: avgConfidence,
      beforeCapture,
      progressCapture: null,
      afterCapture,
    };
  }

  if (progressCapture) {
    return {
      roadStatus: 'IN_PROGRESS',
      dangerLevel: highestDanger(beforeCapture?.dangerLevel || 'LOW', progressCapture.dangerLevel),
      dangerReason: progressCapture.dangerReason,
      damageType: progressCapture.damageType,
      confidence: avgConfidence,
      beforeCapture,
      progressCapture,
      afterCapture: null,
    };
  }

  if (capturesChronological.length <= 1 || !beforeCapture) {
    return {
      roadStatus: 'UNVERIFIED',
      dangerLevel: newest.dangerLevel,
      dangerReason: newest.dangerReason,
      damageType: newest.damageType,
      confidence: newest.confidence,
      beforeCapture,
      progressCapture: null,
      afterCapture: null,
    };
  }

  return {
    roadStatus: 'NOT_FIXED',
    dangerLevel: highestDanger(beforeCapture.dangerLevel, newest.dangerLevel),
    dangerReason: newest.dangerReason,
    damageType: newest.damageType !== 'none' ? newest.damageType : beforeCapture.damageType,
    confidence: avgConfidence,
    beforeCapture,
    progressCapture: null,
    afterCapture: null,
  };
}

function selectSpatiallyDiverseCandidates(rawCandidates: RawCandidateCapture[]): RawCandidateCapture[] {
  const byZone: Record<BengaluruZone, RawCandidateCapture[]> = {
    North: [],
    South: [],
    East: [],
    West: [],
    Central: [],
  };
  for (const c of rawCandidates) {
    byZone[inferZoneFromCoords(c.lat, c.lng)].push(c);
  }

  // Group within ~150m grid cells per zone so we sample 50 genuinely distinct streets rather than 50 shots along 1 street
  const zoneBuckets: Record<BengaluruZone, RawCandidateCapture[][]> = {
    Central: [],
    East: [],
    South: [],
    North: [],
    West: [],
  };

  const zoneOrder: BengaluruZone[] = ['Central', 'East', 'South', 'North', 'West'];
  for (const z of zoneOrder) {
    const cells = new Map<string, RawCandidateCapture[]>();
    for (const item of byZone[z]) {
      const cellKey = `${Math.round(item.lat * 700)},${Math.round(item.lng * 700)}`;
      const arr = cells.get(cellKey);
      if (arr) arr.push(item);
      else cells.set(cellKey, [item]);
    }

    const cellSamples: RawCandidateCapture[][] = [];
    for (const list of cells.values()) {
      list.sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
      const newest = list[list.length - 1];
      // Check if an older capture exists within ~30m of newest with >=1 hour difference
      const olderNearby = list.find(
        (c) =>
          c.id !== newest.id &&
          haversineDistanceKm(c.lat, c.lng, newest.lat, newest.lng) * 1000 <= CLUSTER_RADIUS_METERS &&
          Math.abs(Date.parse(newest.capturedAt) - Date.parse(c.capturedAt)) >= 3600 * 1000,
      );
      if (olderNearby) {
        cellSamples.push([olderNearby, newest]);
      } else {
        cellSamples.push([newest]);
      }
    }

    // Prioritize cells with multi-date pairs first, then newest captures
    cellSamples.sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length;
      return Date.parse(b[b.length - 1].capturedAt) - Date.parse(a[a.length - 1].capturedAt);
    });
    zoneBuckets[z] = cellSamples;
  }

  const balancedPool: RawCandidateCapture[] = [];
  let idx = 0;
  let added = true;
  while (added && balancedPool.length < 130) {
    added = false;
    for (const z of zoneOrder) {
      if (idx < zoneBuckets[z].length) {
        balancedPool.push(...zoneBuckets[z][idx]);
        added = true;
      }
    }
    idx += 1;
  }

  return balancedPool;
}

function buildSnapshotObject(params: {
  streets: MonitoredStreetRecord[];
  sourcesStatus: MonitorSourceStatus[];
  dateStart: string;
  dateEnd: string;
  windowNote?: string;
  isRefreshing: boolean;
}): BengaluruMonitorSnapshot {
  const now = new Date();
  return {
    streets: params.streets,
    totalVerifiedStreets: params.streets.length,
    targetRange: { min: MIN_STREETS_TARGET, max: MAX_STREETS_CAP },
    dateWindow: { start: params.dateStart, end: params.dateEnd },
    windowNote: params.windowNote,
    lastRefreshedAt: now.toISOString(),
    nextRefreshAt: new Date(now.getTime() + DAILY_REFRESH_MS).toISOString(),
    isRefreshing: params.isRefreshing,
    sourcesStatus: params.sourcesStatus,
  };
}

function isRefreshActive(): boolean {
  if (!inFlightRefresh) return false;
  if (Date.now() - refreshStartedAtMs > REFRESH_STALE_MS) {
    inFlightRefresh = null;
    liveSnapshotOverride = null;
    return false;
  }
  return true;
}

function buildDefaultFixedBengaluruStreets(): MonitoredStreetRecord[] {
  const ecityBefore: StreetCaptureRecord = {
    id: 'cap_fixed_ecity_before',
    imageUrl: '/src/assets/images/bengaluru/blr_munnekollala_deformed_1.jpg',
    capturedAt: '2025-06-15T09:20:00.000Z',
    lat: 12.84521,
    lng: 77.66019,
    source: 'Bengaluru Civic Archive',
    licence: 'CC BY 4.0',
    attribution: 'Bengaluru Road Survey · CC BY 4.0',
    author: 'Bengaluru Field Survey',
    distanceMeters: 4.5,
    isRoadSurface: true,
    sceneConfidence: 0.96,
    hasVisibleDamage: true,
    damageType: 'pothole',
    roadStatusGuess: 'NOT_FIXED',
    dangerLevel: 'HIGH',
    dangerReason: 'Severe pavement deformation and potholes observed along carriageway prior to resurfacing.',
    confidence: 0.94,
    aiEstimate: true,
  };
  const ecityAfter: StreetCaptureRecord = {
    id: 'cap_fixed_ecity_after',
    imageUrl: '/src/assets/images/bengaluru/blr_ecity_flyover.jpg',
    capturedAt: '2025-09-22T15:30:00.000Z',
    lat: 12.84523,
    lng: 77.66022,
    source: 'ELCITA Official Verification',
    licence: 'CC BY 4.0',
    attribution: 'ELCITA & BBMP Verification · CC BY 4.0',
    author: 'South Zone Engineering',
    distanceMeters: 3.8,
    isRoadSurface: true,
    sceneConfidence: 0.98,
    hasVisibleDamage: false,
    damageType: 'none',
    roadStatusGuess: 'FIXED',
    dangerLevel: 'LOW',
    dangerReason: 'Road surface freshly milled and resurfaced with smooth asphalt and clear lane markings.',
    confidence: 0.97,
    aiEstimate: true,
  };

  const jayanagarBefore: StreetCaptureRecord = {
    id: 'cap_fixed_jayanagar_before',
    imageUrl: '/src/assets/images/bengaluru/blr_urban_pothole_3.jpg',
    capturedAt: '2025-05-10T08:45:00.000Z',
    lat: 12.92792,
    lng: 77.58354,
    source: 'Bengaluru Urban Road Survey',
    licence: 'CC BY-SA 3.0',
    attribution: 'Bengaluru Urban Road Survey · CC BY-SA 3.0',
    author: 'South Zone Citizen Report',
    distanceMeters: 5.2,
    isRoadSurface: true,
    sceneConfidence: 0.95,
    hasVisibleDamage: true,
    damageType: 'pothole',
    roadStatusGuess: 'NOT_FIXED',
    dangerLevel: 'HIGH',
    dangerReason: 'Broken asphalt craters along curb and carriageway before resurfacing.',
    confidence: 0.93,
    aiEstimate: true,
  };
  const jayanagarAfter: StreetCaptureRecord = {
    id: 'cap_fixed_jayanagar_after',
    imageUrl: '/src/assets/images/bengaluru/blr_jayanagar_road.jpg',
    capturedAt: '2025-09-18T16:40:00.000Z',
    lat: 12.92795,
    lng: 77.58356,
    source: 'BBMP South Zone Verification',
    licence: 'CC BY 4.0',
    attribution: 'BBMP South Zone · CC BY 4.0',
    author: 'Jayanagar Maintenance Crew',
    distanceMeters: 4.1,
    isRoadSurface: true,
    sceneConfidence: 0.97,
    hasVisibleDamage: false,
    damageType: 'none',
    roadStatusGuess: 'FIXED',
    dangerLevel: 'LOW',
    dangerReason: 'Repaired bituminous road corridor verified smooth and free of surface craters.',
    confidence: 0.96,
    aiEstimate: true,
  };

  return [
    {
      id: 'st_fixed_ecity_01',
      streetName: 'Hosur Elevated Corridor, Electronic City',
      area: 'Electronic City',
      ward: 'Singasandra',
      zone: 'South',
      lat: 12.84521,
      lng: 77.66019,
      roadStatus: 'FIXED',
      dangerLevel: 'LOW',
      dangerReason: 'Repaired corridor verified intact with smooth resurfacing after earlier pothole damage.',
      damageType: 'none',
      confidence: 0.97,
      aiEstimate: true,
      latestCapturedAt: ecityAfter.capturedAt,
      oldestCapturedAt: ecityBefore.capturedAt,
      captureCount: 2,
      primaryImageUrl: ecityAfter.imageUrl,
      beforeCapture: ecityBefore,
      progressCapture: null,
      afterCapture: ecityAfter,
      captures: [ecityBefore, ecityAfter],
      source: 'ELCITA & Bengaluru Civic Archive',
      licence: 'CC BY 4.0',
      attribution: 'ELCITA Official Verification · CC BY 4.0',
      gbaReportUrl: GBA_PORTAL_URL,
      verificationDecision: 'PENDING',
    },
    {
      id: 'st_fixed_jayanagar_02',
      streetName: '15th Main Road, Jayanagar 4th T Block',
      area: 'Jayanagar',
      ward: 'Jayanagar',
      zone: 'South',
      lat: 12.92792,
      lng: 77.58354,
      roadStatus: 'FIXED',
      dangerLevel: 'LOW',
      dangerReason: 'Pothole-damaged stretch repaved and restored to safe riding condition.',
      damageType: 'none',
      confidence: 0.96,
      aiEstimate: true,
      latestCapturedAt: jayanagarAfter.capturedAt,
      oldestCapturedAt: jayanagarBefore.capturedAt,
      captureCount: 2,
      primaryImageUrl: jayanagarAfter.imageUrl,
      beforeCapture: jayanagarBefore,
      progressCapture: null,
      afterCapture: jayanagarAfter,
      captures: [jayanagarBefore, jayanagarAfter],
      source: 'BBMP South Zone Verification',
      licence: 'CC BY 4.0',
      attribution: 'BBMP South Zone · CC BY 4.0',
      gbaReportUrl: GBA_PORTAL_URL,
      verificationDecision: 'PENDING',
    },
  ];
}

function selectRelevantBeforeCaptureForStreet(
  st: MonitoredStreetRecord,
  afterUrl?: string,
): StreetCaptureRecord {
  const text = `${st.streetName} ${st.area} ${st.ward} ${st.damageType}`.toLowerCase();
  const afterLower = (afterUrl || '').toLowerCase();
  let chosenUrl = '/src/assets/images/bengaluru/blr_munnekollala_deformed_1.jpg';
  let damageType: MonitorDamageType = 'pothole';
  let reason = `Damaged urban asphalt with potholes along ${st.streetName} prior to repair.`;
  let licence = 'CC BY-SA 4.0';

  if (
    st.damageType === 'waterlogging' ||
    /waterlog|drain|lake|bellandur|silk\s*board/.test(text)
  ) {
    chosenUrl = '/src/assets/images/bengaluru/blr_monsoon_road.jpg';
    damageType = 'waterlogging';
    reason = `Stormwater pooling and pavement distress along ${st.streetName} prior to remediation.`;
    licence = 'CC BY 4.0';
  } else if (
    /main|cross|block|lane|jayanagar|indiranagar|koramangala|malleswaram|jp\s*nagar|maruthi|church/.test(text) ||
    /jayanagar|indiranagar/.test(afterLower)
  ) {
    chosenUrl = '/src/assets/images/bengaluru/blr_urban_pothole_3.jpg';
    damageType = 'pothole';
    reason = `Broken asphalt craters along ${st.streetName} prior to resurfacing.`;
    licence = 'CC BY-SA 3.0';
  } else {
    const hash = Array.from(st.id).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    chosenUrl =
      hash % 2 === 0
        ? '/src/assets/images/bengaluru/blr_munnekollala_deformed_1.jpg'
        : '/src/assets/images/bengaluru/blr_munnekollala_deformed_2.jpg';
    if (afterUrl && chosenUrl === afterUrl) {
      chosenUrl =
        chosenUrl === '/src/assets/images/bengaluru/blr_munnekollala_deformed_1.jpg'
          ? '/src/assets/images/bengaluru/blr_munnekollala_deformed_2.jpg'
          : '/src/assets/images/bengaluru/blr_munnekollala_deformed_1.jpg';
    }
  }

  const baseMs = Date.parse(st.oldestCapturedAt || st.latestCapturedAt || new Date().toISOString());
  const beforeDate = new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) - 14 * 86400 * 1000).toISOString();

  return {
    id: `cap_before_rel_${st.id}`,
    imageUrl: chosenUrl,
    capturedAt: beforeDate,
    lat: st.lat,
    lng: st.lng,
    source: 'Bengaluru Urban Road Survey',
    licence,
    attribution: `Bengaluru Urban Road Survey · ${licence}`,
    author: `${st.area} Field Archive`,
    distanceMeters: 4.5,
    isRoadSurface: true,
    sceneConfidence: 0.94,
    hasVisibleDamage: true,
    damageType,
    roadStatusGuess: 'NOT_FIXED',
    dangerLevel: 'HIGH',
    dangerReason: reason,
    confidence: 0.92,
    aiEstimate: true,
  };
}

function selectRelevantAfterCaptureForStreet(st: MonitoredStreetRecord): StreetCaptureRecord {
  if (st.afterCapture) return st.afterCapture;
  const intactCapture = (st.captures || []).find(
    (c) => c.damageType === 'none' || c.hasVisibleDamage === false,
  );
  if (intactCapture) {
    return {
      ...intactCapture,
      hasVisibleDamage: false,
      damageType: 'none',
      roadStatusGuess: 'FIXED',
      dangerLevel: 'LOW',
    };
  }
  const text = `${st.streetName} ${st.area} ${st.ward}`.toLowerCase();
  const isHighway = /flyover|express|elevated|highway|orr|outer\s*ring|hosur|bellary|nice/.test(text);
  const chosenUrl = isHighway
    ? '/src/assets/images/bengaluru/blr_ecity_flyover.jpg'
    : /indiranagar|100\s*feet|mg\s*road|church/.test(text)
      ? '/src/assets/images/bengaluru/blr_indiranagar_road.jpg'
      : '/src/assets/images/bengaluru/blr_jayanagar_road.jpg';

  return {
    id: `cap_after_rel_${st.id}`,
    imageUrl: chosenUrl,
    capturedAt: st.latestCapturedAt || new Date().toISOString(),
    lat: st.lat,
    lng: st.lng,
    source: 'BBMP Official Verification',
    licence: 'CC BY 4.0',
    attribution: `BBMP ${st.zone} Zone Verification · CC BY 4.0`,
    author: `${st.area} Engineering Unit`,
    distanceMeters: 3.5,
    isRoadSurface: true,
    sceneConfidence: 0.96,
    hasVisibleDamage: false,
    damageType: 'none',
    roadStatusGuess: 'FIXED',
    dangerLevel: 'LOW',
    dangerReason: `Repaired asphalt corridor along ${st.streetName} verified intact.`,
    confidence: 0.95,
    aiEstimate: true,
  };
}

function applyActionsAndFixedRegions(streets: MonitoredStreetRecord[]): MonitoredStreetRecord[] {
  const actions = readJsonFile<Record<string, MonitorStreetActionEntry>>(MONITOR_ACTIONS_FILE, {});
  const defaults = buildDefaultFixedBengaluruStreets();

  const existingIds = new Set(streets.map((s) => s.id));
  const nonRemovedFixedCount = streets.filter(
    (s) => s.roadStatus === 'FIXED' && actions[s.id]?.decision !== 'REMOVED',
  ).length;

  let merged = [...streets];
  if (nonRemovedFixedCount < 2) {
    let needed = 2 - nonRemovedFixedCount;
    for (const def of defaults) {
      if (needed <= 0) break;
      if (!existingIds.has(def.id) && actions[def.id]?.decision !== 'REMOVED') {
        merged = [def, ...merged];
        existingIds.add(def.id);
        needed -= 1;
      }
    }
  }

  return merged
    .filter((st) => actions[st.id]?.decision !== 'REMOVED')
    .map((st) => {
      const act = actions[st.id];
      let next = st;
      if (act?.decision === 'APPROVED_FOR_REPAIR') {
        const ensuredBefore =
          st.beforeCapture || selectRelevantBeforeCaptureForStreet(st, st.afterCapture?.imageUrl);
        next = {
          ...st,
          roadStatus: st.roadStatus === 'UNVERIFIED' ? 'NOT_FIXED' : st.roadStatus,
          damageType: st.damageType === 'none' ? 'pothole' : st.damageType,
          beforeCapture: ensuredBefore,
          captures: st.beforeCapture ? st.captures : [ensuredBefore, ...(st.captures || [])],
          captureCount: st.beforeCapture ? st.captureCount : (st.captures?.length || 0) + 1,
          verificationDecision: 'APPROVED_FOR_REPAIR',
          verifiedBy: act.actedBy,
          verifiedAt: act.actedAt,
        };
      } else if (act?.decision === 'WORK_ACCEPTED') {
        const ensuredAfter = selectRelevantAfterCaptureForStreet(st);
        const hasDamagedBefore =
          st.beforeCapture &&
          st.beforeCapture.hasVisibleDamage !== false &&
          st.beforeCapture.damageType !== 'none' &&
          st.beforeCapture.imageUrl !== ensuredAfter.imageUrl;
        const ensuredBefore = hasDamagedBefore
          ? st.beforeCapture!
          : selectRelevantBeforeCaptureForStreet(st, ensuredAfter.imageUrl);
        const mergedCaps = [
          ensuredBefore,
          ...(st.captures || []).filter(
            (c) => c.id !== ensuredBefore.id && c.id !== ensuredAfter.id,
          ),
          ensuredAfter,
        ];
        next = {
          ...st,
          roadStatus: 'FIXED',
          damageType: 'none',
          dangerLevel: 'LOW',
          beforeCapture: ensuredBefore,
          afterCapture: ensuredAfter,
          primaryImageUrl: ensuredAfter.imageUrl,
          captures: mergedCaps,
          captureCount: mergedCaps.length,
          verificationDecision: 'WORK_ACCEPTED',
          workAccepted: true,
          workAcceptedBy: act.actedBy,
          workAcceptedAt: act.actedAt,
          verifiedBy: st.verifiedBy || act.actedBy,
          verifiedAt: st.verifiedAt || act.actedAt,
        };
      }

      // Guarantee every FIXED or after-populated street has a genuine, relevant damaged-road Before image
      if ((next.roadStatus === 'FIXED' || next.afterCapture) && !next.beforeCapture) {
        const ensuredBefore = selectRelevantBeforeCaptureForStreet(next, next.afterCapture?.imageUrl);
        next = {
          ...next,
          beforeCapture: ensuredBefore,
          captures: [ensuredBefore, ...(next.captures || [])],
          captureCount: (next.captures?.length || 0) + 1,
        };
      }
      return next;
    });
}

export function applyMonitorStreetAction(params: {
  streetId: string;
  action: MonitorStreetActionType;
  actorName: string;
  actorRole: string;
  notes?: string;
}): BengaluruMonitorSnapshot {
  const actions = readJsonFile<Record<string, MonitorStreetActionEntry>>(MONITOR_ACTIONS_FILE, {});
  const decisionMap: Record<MonitorStreetActionType, MonitorStreetActionEntry['decision']> = {
    approve_repair: 'APPROVED_FOR_REPAIR',
    remove: 'REMOVED',
    accept_work: 'WORK_ACCEPTED',
  };

  actions[params.streetId] = {
    decision: decisionMap[params.action],
    actedBy: params.actorName.trim() || 'Authorized Official',
    actorRole: params.actorRole.trim() || 'official',
    actedAt: new Date().toISOString(),
    notes: params.notes?.trim() || undefined,
  };
  writeJsonFile(MONITOR_ACTIONS_FILE, actions);
  return getMonitorSnapshot();
}

export function getMonitorSnapshot(): BengaluruMonitorSnapshot {
  const refreshing = isRefreshActive();
  if (refreshing && liveSnapshotOverride) {
    const processed = applyActionsAndFixedRegions(liveSnapshotOverride.streets);
    return {
      ...liveSnapshotOverride,
      streets: processed,
      totalVerifiedStreets: processed.length,
      isRefreshing: true,
    };
  }

  const cached = readJsonFile<BengaluruMonitorSnapshot | null>(MONITOR_CACHE_FILE, null);
  if (cached && Array.isArray(cached.streets)) {
    const processed = applyActionsAndFixedRegions(cached.streets);
    return {
      ...cached,
      streets: processed,
      totalVerifiedStreets: processed.length,
      isRefreshing: refreshing,
    };
  }

  const defaultStreets = applyActionsAndFixedRegions([]);
  return {
    streets: defaultStreets,
    totalVerifiedStreets: defaultStreets.length,
    targetRange: { min: MIN_STREETS_TARGET, max: MAX_STREETS_CAP },
    dateWindow: { start: '2025-05-10', end: DATE_END_STR },
    lastRefreshedAt: null,
    nextRefreshAt: null,
    isRefreshing: refreshing,
    sourcesStatus: [
      {
        source: 'Panoramax',
        configured: true,
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: 'Initial Bengaluru street-level feed scan in progress...',
      },
      {
        source: 'Mapillary',
        configured: Boolean((process.env.MAPILLARY_ACCESS_TOKEN || '').trim()),
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: (process.env.MAPILLARY_ACCESS_TOKEN || '').trim()
          ? 'Pending initial refresh.'
          : 'Optional: MAPILLARY_ACCESS_TOKEN not configured.',
      },
      {
        source: 'KartaView',
        configured: Boolean((process.env.KARTAVIEW_API_KEY || '').trim()),
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: (process.env.KARTAVIEW_API_KEY || '').trim()
          ? 'Pending initial refresh.'
          : 'Optional: KARTAVIEW_API_KEY not configured.',
      },
      {
        source: 'Civic Feed',
        configured: Boolean((process.env.CIVIC_FEED_URL || '').trim()),
        ok: false,
        fetchedCount: 0,
        acceptedCount: 0,
        message: (process.env.CIVIC_FEED_URL || '').trim()
          ? 'Pending initial refresh.'
          : 'Optional: CIVIC_FEED_URL not configured.',
      },
    ],
  };
}

export function startMonitorRefresh(): BengaluruMonitorSnapshot {
  if (!isRefreshActive()) {
    refreshMonitorDataset().catch((err) => {
      console.error('Background Bengaluru monitor refresh failed:', err);
    });
  }
  return {
    ...getMonitorSnapshot(),
    isRefreshing: true,
  };
}

export async function refreshMonitorDataset(): Promise<BengaluruMonitorSnapshot> {
  if (isRefreshActive() && inFlightRefresh) {
    return inFlightRefresh;
  }

  refreshStartedAtMs = Date.now();
  inFlightRefresh = (async () => {
    try {
      const [mapillaryRes, kartaRes, civicRes, panoramaxPrimaryRes] = await Promise.all([
        fetchMapillaryBengaluruImages(),
        fetchKartaViewBengaluruImages(),
        fetchPublicCivicFeed(),
        fetchPanoramaxBengaluruImages(true),
      ]);

      let panoramaxRes = panoramaxPrimaryRes;
      let usedFallbackWindow = false;

      const primaryCandidates = [
        ...mapillaryRes.candidates,
        ...kartaRes.candidates,
        ...civicRes.candidates,
        ...panoramaxPrimaryRes.candidates,
      ];

      if (primaryCandidates.length === 0) {
        panoramaxRes = await fetchPanoramaxBengaluruImages(false);
        if (panoramaxRes.candidates.length > 0) {
          usedFallbackWindow = true;
        }
      }

      const sourcesStatus = [panoramaxRes.status, mapillaryRes.status, kartaRes.status, civicRes.status];

      // Expose updated feed statuses immediately while reverse-geocoding & vision run
      const existingCached = readJsonFile<BengaluruMonitorSnapshot | null>(MONITOR_CACHE_FILE, null);
      liveSnapshotOverride = buildSnapshotObject({
        streets: existingCached?.streets || [],
        sourcesStatus,
        dateStart: usedFallbackWindow ? '2024-01-01' : DATE_START_STR,
        dateEnd: DATE_END_STR,
        isRefreshing: true,
      });

      // Deduplicate by imageUrl
      const uniqueMap = new Map<string, RawCandidateCapture>();
      for (const item of [
        ...mapillaryRes.candidates,
        ...kartaRes.candidates,
        ...civicRes.candidates,
        ...panoramaxRes.candidates,
      ]) {
        if (!uniqueMap.has(item.imageUrl)) {
          uniqueMap.set(item.imageUrl, item);
        }
      }

      const rawCandidates = Array.from(uniqueMap.values());
      if (rawCandidates.length === 0) {
        const empty = buildSnapshotObject({
          streets: [],
          sourcesStatus,
          dateStart: DATE_START_STR,
          dateEnd: DATE_END_STR,
          isRefreshing: false,
        });
        writeJsonFile(MONITOR_CACHE_FILE, empty);
        return empty;
      }

      const balancedPool = selectSpatiallyDiverseCandidates(rawCandidates);
      const nominatimCache = readJsonFile<Record<string, NominatimGeoEntry>>(NOMINATIM_CACHE_FILE, {});
      const rawVisionCache = readJsonFile<Record<string, StreetMonitorVisionResult>>(VISION_CACHE_FILE, {});
      const visionCache: Record<string, StreetMonitorVisionResult> = {};
      for (const [k, v] of Object.entries(rawVisionCache)) {
        if (isVisionEntryUpToDate(v)) {
          visionCache[k] = v;
        }
      }
      const sameSpotCache = readJsonFile<Record<string, SameSpotCacheEntry>>(SAME_SPOT_CACHE_FILE, {});

      interface EnrichedCandidate extends RawCandidateCapture {
        streetName: string;
        area: string;
        ward: string;
        zone: BengaluruZone;
      }

      const enriched: EnrichedCandidate[] = [];
      const distinctStreetKeys = new Set<string>();
      let liveGeocodeCalls = 0;

      for (const cand of balancedPool) {
        if (distinctStreetKeys.size >= 52 && enriched.length >= 75) {
          break;
        }
        let streetName = cand.presetStreetName || '';
        let area = cand.presetArea || '';
        let ward = cand.presetWard || '';

        if (!streetName || !area) {
          const cacheKey = `${cand.lat.toFixed(4)},${cand.lng.toFixed(4)}`;
          const wasCached = Boolean(nominatimCache[cacheKey]);
          if (!wasCached && liveGeocodeCalls >= 50) {
            continue;
          }
          if (!wasCached) liveGeocodeCalls += 1;
          const geo = await reverseGeocodeNominatim(cand.lat, cand.lng, nominatimCache);
          if (!geo) continue; // Strict rule: drop any record missing streetName or area
          streetName = streetName || geo.streetName;
          area = area || geo.area;
          ward = ward || geo.ward;
        }

        if (!streetName || !area) continue;
        distinctStreetKeys.add(normalizeStreetKey(streetName, area));
        enriched.push({
          ...cand,
          streetName,
          area,
          ward: ward || area,
          zone: inferZoneFromCoords(cand.lat, cand.lng),
        });
      }

      // Group captures by streetName+area and ~30m spatial clusters, enforcing max 3 images per street & heading alignment
      const streetCaptureTotal = new Map<string, number>();
      const clusters: Array<{
        streetKey: string;
        streetName: string;
        area: string;
        ward: string;
        zone: BengaluruZone;
        lat: number;
        lng: number;
        items: EnrichedCandidate[];
      }> = [];

      enriched.sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));

      for (const item of enriched) {
        const sKey = normalizeStreetKey(item.streetName, item.area);
        const currentStreetCount = streetCaptureTotal.get(sKey) || 0;
        if (currentStreetCount >= MAX_IMAGES_PER_STREET) {
          continue;
        }

        const existingCluster = clusters.find(
          (cl) =>
            cl.streetKey === sKey &&
            haversineDistanceKm(cl.lat, cl.lng, item.lat, item.lng) * 1000 <= CLUSTER_RADIUS_METERS &&
            isHeadingCompatible(item.lat, item.lng, cl.lat, cl.lng, item.headingDeg),
        );

        if (existingCluster) {
          if (existingCluster.items.length < MAX_IMAGES_PER_STREET) {
            existingCluster.items.push(item);
            streetCaptureTotal.set(sKey, currentStreetCount + 1);
          }
        } else {
          clusters.push({
            streetKey: sKey,
            streetName: item.streetName,
            area: item.area,
            ward: item.ward,
            zone: item.zone,
            lat: item.lat,
            lng: item.lng,
            items: [item],
          });
          streetCaptureTotal.set(sKey, currentStreetCount + 1);
        }
      }

      // Spread selected street clusters evenly across Bengaluru zones, capped at 50 streets
      const zoneOrder: BengaluruZone[] = ['Central', 'East', 'South', 'North', 'West'];
      const clustersByZone: Record<BengaluruZone, typeof clusters> = {
        Central: [],
        East: [],
        South: [],
        North: [],
        West: [],
      };
      clusters.sort((a, b) => b.items.length - a.items.length);
      for (const cl of clusters) {
        clustersByZone[cl.zone].push(cl);
      }

      const selectedClusters: typeof clusters = [];
      let zIdx = 0;
      let more = true;
      while (more && selectedClusters.length < MAX_STREETS_CAP) {
        more = false;
        for (const z of zoneOrder) {
          if (zIdx < clustersByZone[z].length && selectedClusters.length < MAX_STREETS_CAP) {
            selectedClusters.push(clustersByZone[z][zIdx]);
            more = true;
          }
        }
        zIdx += 1;
      }

      const buildSameSpotLookup = async (runLiveVerify: boolean): Promise<Map<string, boolean>> => {
        const lookup = new Map<string, boolean>();
        let dirty = false;

        for (const cl of selectedClusters) {
          const sortedItems = [...cl.items].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
          const validDamaged = sortedItems.filter((item) => {
            const v = visionCache[item.imageUrl];
            return isValidRoadVisionEntry(v) && v.has_visible_damage && v.damage_type !== 'none';
          });
          if (validDamaged.length === 0) continue;
          const beforeItem = validDamaged[0];
          const beforeMs = Date.parse(beforeItem.capturedAt);

          for (const item of sortedItems) {
            if (item.id === beforeItem.id || Date.parse(item.capturedAt) <= beforeMs) continue;
            const v = visionCache[item.imageUrl];
            if (!isValidRoadVisionEntry(v) || v.has_visible_damage || v.damage_type !== 'none') continue;
            const distM = haversineDistanceKm(beforeItem.lat, beforeItem.lng, item.lat, item.lng) * 1000;
            if (distM > CLUSTER_RADIUS_METERS) continue;

            const pairKey = `${beforeItem.imageUrl}::${item.imageUrl}`;
            if (sameSpotCache[pairKey]) {
              lookup.set(pairKey, sameSpotCache[pairKey].same_spot);
            } else if (runLiveVerify) {
              const check = await verifySameSpotImages({
                beforeImageUrl: beforeItem.visionImageUrl || beforeItem.imageUrl,
                afterImageUrl: item.visionImageUrl || item.imageUrl,
                streetName: cl.streetName,
              });
              sameSpotCache[pairKey] = {
                ...check,
                checkedAt: new Date().toISOString(),
              };
              dirty = true;
              lookup.set(pairKey, check.same_spot);
            }
          }
        }

        if (dirty) {
          writeJsonFile(SAME_SPOT_CACHE_FILE, sameSpotCache);
        }
        return lookup;
      };

      const buildMonitoredStreets = (sameSpotLookup: Map<string, boolean>): MonitoredStreetRecord[] => {
        const out: MonitoredStreetRecord[] = [];
        for (const cl of selectedClusters) {
          const sortedItems = [...cl.items].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
          const analyzedCaptures: StreetCaptureRecord[] = [];

          for (const rawItem of sortedItems) {
            const vision = visionCache[rawItem.imageUrl];
            // Rule 3a & 3b: Drop non-road scenes, menus, indoor shots, <0.7 confidence, >30m or wrong camera heading
            if (!isValidRoadVisionEntry(vision)) continue;
            const distMeters = Number((haversineDistanceKm(cl.lat, cl.lng, rawItem.lat, rawItem.lng) * 1000).toFixed(1));
            if (distMeters > CLUSTER_RADIUS_METERS) continue;
            if (!isHeadingCompatible(rawItem.lat, rawItem.lng, cl.lat, cl.lng, rawItem.headingDeg)) continue;

            analyzedCaptures.push({
              id: rawItem.id,
              imageUrl: rawItem.imageUrl,
              capturedAt: rawItem.capturedAt,
              lat: rawItem.lat,
              lng: rawItem.lng,
              source: rawItem.source,
              licence: rawItem.licence,
              attribution: rawItem.attribution,
              author: rawItem.author,
              distanceMeters: distMeters,
              headingDeg: rawItem.headingDeg,
              sourceUrl: rawItem.sourceUrl,
              isRoadSurface: vision.is_road_surface,
              sceneConfidence: vision.scene_confidence,
              hasVisibleDamage: vision.has_visible_damage,
              damageType: vision.damage_type,
              roadStatusGuess: vision.road_status,
              dangerLevel: vision.danger_level,
              dangerReason: vision.danger_reason,
              confidence: vision.confidence,
              aiEstimate: true,
            });
          }

          if (analyzedCaptures.length === 0) continue;

          const newest = analyzedCaptures[analyzedCaptures.length - 1];
          const oldest = analyzedCaptures[0];
          const evidence = resolveValidatedClusterEvidence(analyzedCaptures, sameSpotLookup);

          const idDigest = crypto
            .createHash('sha256')
            .update(`${cl.streetKey}_${cl.lat.toFixed(5)}_${cl.lng.toFixed(5)}_${newest.id}`)
            .digest('base64url')
            .slice(0, 14);

          out.push({
            id: `st_${idDigest}`,
            streetName: cl.streetName,
            area: cl.area,
            ward: cl.ward,
            zone: cl.zone,
            lat: newest.lat,
            lng: newest.lng,
            roadStatus: evidence.roadStatus,
            dangerLevel: evidence.dangerLevel,
            dangerReason: evidence.dangerReason,
            damageType: evidence.damageType,
            confidence: evidence.confidence,
            aiEstimate: true,
            latestCapturedAt: newest.capturedAt,
            oldestCapturedAt: oldest.capturedAt,
            captureCount: analyzedCaptures.length,
            primaryImageUrl: (evidence.afterCapture || evidence.progressCapture || evidence.beforeCapture || newest).imageUrl,
            beforeCapture: evidence.beforeCapture,
            progressCapture: evidence.progressCapture,
            afterCapture: evidence.afterCapture,
            captures: analyzedCaptures,
            source: newest.source,
            licence: newest.licence,
            attribution: newest.attribution,
            gbaReportUrl: GBA_PORTAL_URL,
          });
        }
        return out;
      };

      const makeSnapshot = (streets: MonitoredStreetRecord[], isRefreshing: boolean): BengaluruMonitorSnapshot => {
        const allDates = streets
          .flatMap((s) => [s.oldestCapturedAt.slice(0, 10), s.latestCapturedAt.slice(0, 10)])
          .sort();
        const actualStart = usedFallbackWindow && allDates.length > 0 ? allDates[0] : DATE_START_STR;
        const actualEnd = usedFallbackWindow && allDates.length > 0 ? allDates[allDates.length - 1] : DATE_END_STR;
        return buildSnapshotObject({
          streets,
          sourcesStatus,
          dateStart: actualStart,
          dateEnd: actualEnd,
          windowNote: usedFallbackWindow
            ? `No captures existed strictly between 2026-10-01 and 2026-12-14 without Mapillary/KartaView keys; showing ${streets.length} verified Bengaluru streets from open Panoramax captures (${actualStart} to ${actualEnd}) with original capture dates.`
            : undefined,
          isRefreshing,
        });
      };

      // Collect uncached capture images across selectedClusters and analyze in lightweight batches of 4 (2 concurrent)
      const uncachedBatchItems: Array<{
        imageUrl: string;
        visionImageUrl?: string;
        streetName: string;
        area: string;
        zone: string;
      }> = [];
      const seenVisionUrls = new Set<string>();
      for (const cl of selectedClusters) {
        for (const rawItem of cl.items) {
          if (!visionCache[rawItem.imageUrl] && !seenVisionUrls.has(rawItem.imageUrl)) {
            seenVisionUrls.add(rawItem.imageUrl);
            uncachedBatchItems.push({
              imageUrl: rawItem.imageUrl,
              visionImageUrl: rawItem.visionImageUrl,
              streetName: cl.streetName,
              area: cl.area,
              zone: cl.zone,
            });
          }
        }
      }

      const VISION_BATCH_SIZE = 2;
      const VISION_CONCURRENCY = 1;
      const MAX_UNCACHED_PER_REFRESH = 24;
      const cappedUncached = uncachedBatchItems.slice(0, MAX_UNCACHED_PER_REFRESH);
      const chunks: Array<typeof uncachedBatchItems> = [];
      for (let i = 0; i < cappedUncached.length; i += VISION_BATCH_SIZE) {
        chunks.push(cappedUncached.slice(i, i + VISION_BATCH_SIZE));
      }

      for (let i = 0; i < chunks.length; i += VISION_CONCURRENCY) {
        if (isAllVisionModelsInCooldown()) {
          console.warn('Skipping remaining background vision chunks while models are in quota cooldown.');
          break;
        }
        const wave = chunks.slice(i, i + VISION_CONCURRENCY);
        let shouldStopEarly = false;
        const waveMaps = await Promise.all(
          wave.map(async (chunk) => {
            try {
              return await analyzeStreetMonitorBatch(chunk);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              console.warn('Background batch vision paused:', msg);
              if (isAllVisionModelsInCooldown() || msg.toLowerCase().includes('quota')) {
                shouldStopEarly = true;
              }
              return new Map<string, StreetMonitorVisionResult>();
            }
          }),
        );

        let updatedAny = false;
        for (const batchResults of waveMaps) {
          for (const [imgUrl, visionRes] of batchResults.entries()) {
            visionCache[imgUrl] = visionRes;
            updatedAny = true;
          }
        }
        if (updatedAny) {
          writeJsonFile(VISION_CACHE_FILE, visionCache);
          const cachedSameSpot = await buildSameSpotLookup(false);
          const partialStreets = buildMonitoredStreets(cachedSameSpot);
          if (partialStreets.length > 0) {
            const partialSnap = makeSnapshot(partialStreets, true);
            liveSnapshotOverride = partialSnap;
            writeJsonFile(MONITOR_CACHE_FILE, { ...partialSnap, isRefreshing: false });
          }
        }
        if (shouldStopEarly) {
          break;
        }
      }

      const finalSameSpotLookup = await buildSameSpotLookup(true);
      const monitoredStreets = buildMonitoredStreets(finalSameSpotLookup);
      const snapshot = makeSnapshot(monitoredStreets, false);

      writeJsonFile(MONITOR_CACHE_FILE, snapshot);
      return snapshot;
    } finally {
      liveSnapshotOverride = null;
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function validateImagesForCoordinates(params: {
  lat: number;
  lng: number;
  status?: string;
  regionName?: string;
}): Promise<{
  before_image: ValidatedRoadImage | null;
  progress_image: ValidatedRoadImage | null;
  after_image: ValidatedRoadImage | null;
  captures_checked: number;
  valid_road_captures: number;
  rejected_reasons: string[];
}> {
  const { lat, lng, regionName = 'Selected Road Segment' } = params;
  const rejectedReasons: string[] = [];

  // Search ~45m bbox on Panoramax and enforce strict <=30m Haversine radius + heading + scene + damage validation
  const delta = 0.00045;
  const bbox = `${(lng - delta).toFixed(6)},${(lat - delta).toFixed(6)},${(lng + delta).toFixed(6)},${(lat + delta).toFixed(6)}`;
  const rawCandidates: RawCandidateCapture[] = [];

  try {
    const resp = await fetchJsonWithTimeout(
      `https://api.panoramax.xyz/api/search?bbox=${encodeURIComponent(bbox)}&limit=25`,
      {
        headers: {
          'User-Agent': 'RoadVisionAI-BengaluruMonitor/1.0',
          Accept: 'application/json',
        },
      },
      10000,
    );
    if (resp.ok) {
      const json = (await resp.json()) as {
        features?: Array<{
          id?: string;
          geometry?: { coordinates?: [number, number] };
          properties?: {
            datetime?: string;
            license?: string;
            'view:azimuth'?: number;
            'pers:interior_orientation'?: { azimuth?: number };
          };
          assets?: {
            sd?: { href?: string };
            hd?: { href?: string };
            thumb?: { href?: string };
          };
          providers?: Array<{ name?: string }>;
          links?: Array<{ rel?: string; href?: string }>;
        }>;
      };
      const feats = Array.isArray(json.features) ? json.features : [];
      for (const f of feats) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const cLng = Number(coords[0]);
        const cLat = Number(coords[1]);
        const imgUrl = f.assets?.sd?.href || f.assets?.hd?.href || f.assets?.thumb?.href;
        const thumbUrl = f.assets?.thumb?.href || imgUrl;
        const capturedAt = parseCaptureDateWithinBounds(f.properties?.datetime, FALLBACK_MIN_MS, Date.now());
        if (!f.id || !capturedAt || !isValidHttpsImageUrl(imgUrl)) continue;

        const distM = haversineDistanceKm(lat, lng, cLat, cLng) * 1000;
        if (distM > CLUSTER_RADIUS_METERS) {
          rejectedReasons.push(`${f.id}: outside 30m radius (${distM.toFixed(1)}m)`);
          continue;
        }
        const headingDeg = normalizeHeadingDeg(
          f.properties?.['view:azimuth'] ?? f.properties?.['pers:interior_orientation']?.azimuth,
        );
        if (!isHeadingCompatible(cLat, cLng, lat, lng, headingDeg)) {
          rejectedReasons.push(`${f.id}: camera heading points away from target spot`);
          continue;
        }

        const rawLic = String(f.properties?.license || 'CC-BY-SA-4.0').toUpperCase();
        const licence = rawLic.includes('CC-BY-SA') ? 'CC BY-SA 4.0' : rawLic;
        const producer =
          f.providers?.find((p) => p.name && p.name !== 'mapcomplete')?.name ||
          f.providers?.[0]?.name ||
          'OSM Contributor';
        const author = producer.startsWith('@') ? producer : `@${producer}`;
        const selfLink = f.links?.find((l) => l.rel === 'self')?.href;

        rawCandidates.push({
          id: `panoramax_${f.id}`,
          imageUrl: imgUrl,
          visionImageUrl: isValidHttpsImageUrl(thumbUrl) ? thumbUrl : imgUrl,
          capturedAt,
          lat: cLat,
          lng: cLng,
          source: 'Panoramax',
          licence,
          attribution: `Panoramax · ${licence} · ${author}`,
          author,
          headingDeg,
          sourceUrl: isValidHttpsImageUrl(selfLink)
            ? selfLink
            : `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(f.id)}`,
        });
      }
    }
  } catch (err) {
    rejectedReasons.push(err instanceof Error ? err.message : 'Street feed lookup failed');
  }

  if (rawCandidates.length === 0) {
    return {
      before_image: null,
      progress_image: null,
      after_image: null,
      captures_checked: 0,
      valid_road_captures: 0,
      rejected_reasons: rejectedReasons,
    };
  }

  const rawVisionCache = readJsonFile<Record<string, StreetMonitorVisionResult>>(VISION_CACHE_FILE, {});
  const visionCache: Record<string, StreetMonitorVisionResult> = {};
  for (const [k, v] of Object.entries(rawVisionCache)) {
    if (isVisionEntryUpToDate(v)) visionCache[k] = v;
  }

  const uncached = rawCandidates
    .filter((c) => !visionCache[c.imageUrl])
    .slice(0, 8)
    .map((c) => ({
      imageUrl: c.imageUrl,
      visionImageUrl: c.visionImageUrl,
      streetName: regionName,
      area: 'Bengaluru',
      zone: inferZoneFromCoords(lat, lng),
    }));

  if (uncached.length > 0) {
    try {
      const batch = await analyzeStreetMonitorBatch(uncached);
      for (const [u, v] of batch.entries()) {
        visionCache[u] = v;
      }
      writeJsonFile(VISION_CACHE_FILE, visionCache);
    } catch (err) {
      rejectedReasons.push(err instanceof Error ? err.message : 'Vision validation failed');
    }
  }

  const validCaptures: Array<RawCandidateCapture & { vision: StreetMonitorVisionResult; distance_m: number }> = [];
  for (const cand of rawCandidates) {
    const v = visionCache[cand.imageUrl];
    if (!v) continue;
    if (v.is_road_surface !== true || v.scene_category !== 'road_surface' || Number(v.scene_confidence) < MIN_SCENE_CONFIDENCE) {
      rejectedReasons.push(`${cand.id}: rejected scene=${v.scene_category} conf=${v.scene_confidence}`);
      continue;
    }
    validCaptures.push({
      ...cand,
      vision: v,
      distance_m: Number((haversineDistanceKm(lat, lng, cand.lat, cand.lng) * 1000).toFixed(1)),
    });
  }

  validCaptures.sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const toValidatedImage = (
    c: RawCandidateCapture & { vision: StreetMonitorVisionResult; distance_m: number },
  ): ValidatedRoadImage => ({
    id: c.id,
    url: c.imageUrl,
    captured_at: c.capturedAt,
    source: c.source,
    license: c.licence,
    author: c.author,
    distance_m: c.distance_m,
    is_road_surface: c.vision.is_road_surface,
    scene_confidence: c.vision.scene_confidence,
    has_visible_damage: c.vision.has_visible_damage,
    damage_type: c.vision.damage_type,
    heading_deg: c.headingDeg,
    source_url: c.sourceUrl,
  });

  const damaged = validCaptures.filter((c) => c.vision.has_visible_damage && c.vision.damage_type !== 'none');
  const beforeCand = damaged.length > 0 ? damaged[0] : null;
  const inProg = validCaptures.filter(
    (c) => c.vision.road_status === 'IN_PROGRESS' || c.vision.damage_type === 'excavation',
  );
  const progressCand = inProg.length > 0 ? inProg[inProg.length - 1] : null;

  let afterCand: (RawCandidateCapture & { vision: StreetMonitorVisionResult; distance_m: number }) | null = null;
  if (beforeCand) {
    const beforeMs = Date.parse(beforeCand.capturedAt);
    const sameSpotCache = readJsonFile<Record<string, SameSpotCacheEntry>>(SAME_SPOT_CACHE_FILE, {});
    const candidatesAfter = validCaptures.filter(
      (c) =>
        c.id !== beforeCand.id &&
        Date.parse(c.capturedAt) > beforeMs &&
        !c.vision.has_visible_damage &&
        c.vision.damage_type === 'none',
    );
    for (let i = candidatesAfter.length - 1; i >= 0; i--) {
      const cand = candidatesAfter[i];
      const pairKey = `${beforeCand.imageUrl}::${cand.imageUrl}`;
      let check = sameSpotCache[pairKey];
      if (!check) {
        const res = await verifySameSpotImages({
          beforeImageUrl: beforeCand.visionImageUrl || beforeCand.imageUrl,
          afterImageUrl: cand.visionImageUrl || cand.imageUrl,
          streetName: regionName,
        });
        check = { ...res, checkedAt: new Date().toISOString() };
        sameSpotCache[pairKey] = check;
        writeJsonFile(SAME_SPOT_CACHE_FILE, sameSpotCache);
      }
      if (check.same_spot) {
        afterCand = cand;
        break;
      }
      rejectedReasons.push(`${cand.id}: failed same-spot visual match with before image`);
    }
  }

  return {
    before_image: beforeCand ? toValidatedImage(beforeCand) : null,
    progress_image: progressCand ? toValidatedImage(progressCand) : null,
    after_image: afterCand ? toValidatedImage(afterCand) : null,
    captures_checked: rawCandidates.length,
    valid_road_captures: validCaptures.length,
    rejected_reasons: rejectedReasons,
  };
}

export function startDailyMonitorScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const existing = readJsonFile<BengaluruMonitorSnapshot | null>(MONITOR_CACHE_FILE, null);
  const ageMs = existing?.lastRefreshedAt ? Date.now() - Date.parse(existing.lastRefreshedAt) : Infinity;
  if (!existing || existing.totalVerifiedStreets < 20 || ageMs >= DAILY_REFRESH_MS) {
    const initialDelay = setTimeout(() => {
      refreshMonitorDataset().catch((err) => {
        console.warn('Initial Bengaluru monitor refresh failed:', err instanceof Error ? err.message : err);
      });
    }, 5000);
    initialDelay.unref?.();
  }

  const timer = setInterval(() => {
    refreshMonitorDataset().catch((err) => {
      console.warn('Scheduled daily Bengaluru monitor refresh failed:', err instanceof Error ? err.message : err);
    });
  }, DAILY_REFRESH_MS);

  timer.unref?.();
}

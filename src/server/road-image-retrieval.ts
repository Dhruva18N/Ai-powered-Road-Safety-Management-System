import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  analyzeStreetMonitorBatch,
  type StreetMonitorVisionResult,
} from './ai-service.ts';
import { haversineDistanceKm } from './domain-engines.ts';
import type {
  EvidenceVerificationStatus,
  RoadImageEvidence,
  RoadImageType,
} from '../types/roadvision.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const EVIDENCE_CACHE_FILE = path.resolve(DATA_DIR, 'road-evidence-cache.json');
const FAILURE_LOG_FILE = path.resolve(DATA_DIR, 'image-retrieval-failures.json');
const VISION_CACHE_FILE = path.resolve(DATA_DIR, 'vision-cache.json');

const EVIDENCE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_SCENE_CONFIDENCE = 0.7;
const MAX_HEADING_OFFSET_DEG = 75;
const FALLBACK_MIN_MS = Date.parse('2023-01-01T00:00:00.000Z');

// Simple in-memory per-source cooldown/rate-limit protection
const sourceLastCallMs: Record<string, number> = {};
const sourceBackoffUntilMs: Record<string, number> = {};

interface RetrievalFailureLog {
  timestamp: string;
  source: string;
  lat: number;
  lng: number;
  road_report_id: string;
  reason: string;
}

interface CachedEvidenceBundle {
  key: string;
  retrieved_at: string;
  expires_at: number;
  records: RoadImageEvidence[];
  illustrative: RoadImageEvidence[];
  sources_queried: string[];
}

interface RawRetrievedCandidate {
  id: string;
  imageUrl: string;
  visionImageUrl?: string;
  capturedAt: string;
  lat: number;
  lng: number;
  source: string;
  license: string;
  attribution: string;
  author: string;
  headingDeg: number | null;
  sourceUrl?: string;
  titleHint?: string;
  isIllustrative?: boolean;
  preferredType?: RoadImageType;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, payload: unknown): void {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
}

function logRetrievalFailure(entry: Omit<RetrievalFailureLog, 'timestamp'>): void {
  const existing = readJson<RetrievalFailureLog[]>(FAILURE_LOG_FILE, []);
  existing.unshift({
    timestamp: new Date().toISOString(),
    ...entry,
  });
  writeJson(FAILURE_LOG_FILE, existing.slice(0, 200));
}

export function getRetrievalFailureLogs(limitCount = 50): RetrievalFailureLog[] {
  return readJson<RetrievalFailureLog[]>(FAILURE_LOG_FILE, []).slice(0, limitCount);
}

function canCallSource(source: string, minIntervalMs = 400): boolean {
  const now = Date.now();
  if ((sourceBackoffUntilMs[source] || 0) > now) {
    return false;
  }
  if (now - (sourceLastCallMs[source] || 0) < minIntervalMs) {
    return true;
  }
  sourceLastCallMs[source] = now;
  return true;
}

function recordSourceBackoff(source: string, status: number): void {
  if (status === 429 || status >= 500) {
    sourceBackoffUntilMs[source] = Date.now() + 60 * 1000;
  }
}

function isValidHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function parseIsoDate(raw: unknown, minMs = FALLBACK_MIN_MS): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  let ms = NaN;
  if (typeof raw === 'number') {
    ms = raw > 1e12 ? raw : raw * 1000;
  } else {
    const str = String(raw).trim();
    ms = /^\d{10,13}$/.test(str) ? (str.length === 13 ? Number(str) : Number(str) * 1000) : Date.parse(str);
  }
  if (!Number.isFinite(ms) || ms < minMs || ms > Date.now() + 365 * 86400 * 1000) {
    return null;
  }
  return new Date(ms).toISOString();
}

function normalizeHeading(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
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
  headingDeg: number | null,
): boolean {
  if (headingDeg === null || !Number.isFinite(headingDeg)) return true;
  const distM = haversineDistanceKm(camLat, camLng, targetLat, targetLng) * 1000;
  if (distM <= 8) return true;
  const bearing = computeBearingDeg(camLat, camLng, targetLat, targetLng);
  const diff = Math.abs((((bearing - headingDeg) % 360) + 540) % 360 - 180);
  return diff <= MAX_HEADING_OFFSET_DEG;
}

function computeUrlHash(imageUrl: string): string {
  const normalized = imageUrl.trim().split('?')[0].toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function computeGeoMatchScore(params: {
  distanceM: number;
  maxRadiusM: number;
  roadName?: string;
  locality?: string;
  titleHint?: string;
  headingAligned: boolean;
  sceneConfidence: number;
}): number {
  const distScore = Math.max(0, 50 * (1 - params.distanceM / Math.max(30, params.maxRadiusM)));
  const headingScore = params.headingAligned ? 15 : 0;
  const sceneScore = Math.min(20, Math.round(params.sceneConfidence * 20));
  let textScore = 0;
  if (params.titleHint && (params.roadName || params.locality)) {
    const hint = params.titleHint.toLowerCase();
    const tokens = `${params.roadName || ''} ${params.locality || ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4);
    const matches = tokens.filter((t) => hint.includes(t)).length;
    textScore = Math.min(15, matches * 5);
  }
  return Math.min(100, Math.round(distScore + headingScore + sceneScore + textScore));
}

async function fetchJsonTimed(url: string, init: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPanoramaxNear(lat: number, lng: number, radiusM: number, roadReportId: string): Promise<RawRetrievedCandidate[]> {
  if (!canCallSource('Panoramax')) return [];
  const degDelta = radiusM / 111000;
  const bbox = `${(lng - degDelta).toFixed(6)},${(lat - degDelta).toFixed(6)},${(lng + degDelta).toFixed(6)},${(lat + degDelta).toFixed(6)}`;
  try {
    const resp = await fetchJsonTimed(
      `https://api.panoramax.xyz/api/search?bbox=${encodeURIComponent(bbox)}&limit=25`,
      { headers: { 'User-Agent': 'RoadVisionAI/1.0', Accept: 'application/json' } },
    );
    if (!resp.ok) {
      recordSourceBackoff('Panoramax', resp.status);
      logRetrievalFailure({ source: 'Panoramax', lat, lng, road_report_id: roadReportId, reason: `HTTP ${resp.status}` });
      return [];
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
        assets?: { sd?: { href?: string }; hd?: { href?: string }; thumb?: { href?: string } };
        providers?: Array<{ name?: string }>;
        links?: Array<{ rel?: string; href?: string }>;
      }>;
    };
    const out: RawRetrievedCandidate[] = [];
    for (const f of json.features || []) {
      const coords = f.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const cLng = Number(coords[0]);
      const cLat = Number(coords[1]);
      const imgUrl = f.assets?.sd?.href || f.assets?.hd?.href || f.assets?.thumb?.href;
      const thumbUrl = f.assets?.thumb?.href || imgUrl;
      const capturedAt = parseIsoDate(f.properties?.datetime);
      if (!f.id || !capturedAt || !isValidHttpsUrl(imgUrl)) continue;
      const distM = haversineDistanceKm(lat, lng, cLat, cLng) * 1000;
      if (distM > radiusM) continue;
      const heading = normalizeHeading(f.properties?.['view:azimuth'] ?? f.properties?.['pers:interior_orientation']?.azimuth);
      if (!isHeadingCompatible(cLat, cLng, lat, lng, heading)) continue;
      const lic = String(f.properties?.license || 'CC-BY-SA-4.0').toUpperCase().includes('CC-BY-SA')
        ? 'CC BY-SA 4.0'
        : String(f.properties?.license || 'CC BY-SA 4.0');
      const producer = f.providers?.find((p) => p.name && p.name !== 'mapcomplete')?.name || f.providers?.[0]?.name || 'OSM Contributor';
      const author = producer.startsWith('@') ? producer : `@${producer}`;
      const selfLink = f.links?.find((l) => l.rel === 'self')?.href;
      out.push({
        id: `panoramax_${f.id}`,
        imageUrl: imgUrl,
        visionImageUrl: isValidHttpsUrl(thumbUrl) ? thumbUrl : imgUrl,
        capturedAt,
        lat: cLat,
        lng: cLng,
        source: 'Panoramax',
        license: lic,
        attribution: `Panoramax · ${lic} · ${author}`,
        author,
        headingDeg: heading,
        sourceUrl: isValidHttpsUrl(selfLink) ? selfLink : `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(f.id)}`,
      });
    }
    return out;
  } catch (err) {
    logRetrievalFailure({
      source: 'Panoramax',
      lat,
      lng,
      road_report_id: roadReportId,
      reason: err instanceof Error ? err.message : 'Request failed',
    });
    return [];
  }
}

async function fetchMapillaryNear(lat: number, lng: number, radiusM: number, roadReportId: string): Promise<RawRetrievedCandidate[]> {
  const token = (process.env.MAPILLARY_ACCESS_TOKEN || '').trim();
  if (!token || !canCallSource('Mapillary')) return [];
  const degDelta = radiusM / 111000;
  const params = new URLSearchParams({
    fields: 'id,captured_at,geometry,thumb_1024_url,thumb_256_url,creator,computed_compass_angle,compass_angle',
    bbox: `${(lng - degDelta).toFixed(6)},${(lat - degDelta).toFixed(6)},${(lng + degDelta).toFixed(6)},${(lat + degDelta).toFixed(6)}`,
    limit: '15',
  });
  try {
    const resp = await fetchJsonTimed(`https://graph.mapillary.com/images?${params.toString()}`, {
      headers: { Authorization: `OAuth ${token}`, 'User-Agent': 'RoadVisionAI/1.0' },
    });
    if (!resp.ok) {
      recordSourceBackoff('Mapillary', resp.status);
      logRetrievalFailure({ source: 'Mapillary', lat, lng, road_report_id: roadReportId, reason: `HTTP ${resp.status}` });
      return [];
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
    const out: RawRetrievedCandidate[] = [];
    for (const item of json.data || []) {
      const coords = item.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const cLng = Number(coords[0]);
      const cLat = Number(coords[1]);
      const capturedAt = parseIsoDate(item.captured_at);
      if (!item.id || !capturedAt || !isValidHttpsUrl(item.thumb_1024_url)) continue;
      const distM = haversineDistanceKm(lat, lng, cLat, cLng) * 1000;
      if (distM > radiusM) continue;
      const heading = normalizeHeading(item.computed_compass_angle ?? item.compass_angle);
      if (!isHeadingCompatible(cLat, cLng, lat, lng, heading)) continue;
      const author = item.creator?.username ? `@${item.creator.username}` : 'Contributor';
      out.push({
        id: `mapillary_${item.id}`,
        imageUrl: item.thumb_1024_url,
        visionImageUrl: isValidHttpsUrl(item.thumb_256_url) ? item.thumb_256_url : item.thumb_1024_url,
        capturedAt,
        lat: cLat,
        lng: cLng,
        source: 'Mapillary',
        license: 'CC BY-SA 4.0',
        attribution: `Mapillary · CC BY-SA 4.0 · ${author}`,
        author,
        headingDeg: heading,
        sourceUrl: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(item.id)}`,
      });
    }
    return out;
  } catch (err) {
    logRetrievalFailure({
      source: 'Mapillary',
      lat,
      lng,
      road_report_id: roadReportId,
      reason: err instanceof Error ? err.message : 'Request failed',
    });
    return [];
  }
}

async function fetchKartaViewNear(lat: number, lng: number, radiusM: number, roadReportId: string): Promise<RawRetrievedCandidate[]> {
  const apiKey = (process.env.KARTAVIEW_API_KEY || '').trim();
  if (!apiKey || !canCallSource('KartaView')) return [];
  const degDelta = radiusM / 111000;
  const params = new URLSearchParams({
    bbTopLeft: `${(lat + degDelta).toFixed(6)},${(lng - degDelta).toFixed(6)}`,
    bbBottomRight: `${(lat - degDelta).toFixed(6)},${(lng + degDelta).toFixed(6)}`,
    ipp: '15',
    page: '1',
  });
  try {
    const resp = await fetchJsonTimed(`https://api.kartaview.org/2.0/photo/?${params.toString()}`, {
      headers: { Authorization: `Bearer ${apiKey}`, 'X-Api-Key': apiKey, 'User-Agent': 'RoadVisionAI/1.0' },
    });
    if (!resp.ok) {
      recordSourceBackoff('KartaView', resp.status);
      logRetrievalFailure({ source: 'KartaView', lat, lng, road_report_id: roadReportId, reason: `HTTP ${resp.status}` });
      return [];
    }
    const json = (await resp.json()) as {
      status?: { apiCode?: number; apiMessage?: string };
      result?: {
        data?: Array<{
          id?: string | number;
          lat?: string | number;
          lng?: string | number;
          heading?: string | number;
          shotDate?: string;
          dateAdded?: string;
          fileurlProc?: string;
          fileurlLth?: string;
          fileurl?: string;
          username?: string;
          sequenceId?: string | number;
          sequenceIndex?: string | number;
        }>;
      };
    };
    if (json.status?.apiCode && json.status.apiCode >= 400) {
      logRetrievalFailure({ source: 'KartaView', lat, lng, road_report_id: roadReportId, reason: json.status.apiMessage || 'API error' });
      return [];
    }
    const out: RawRetrievedCandidate[] = [];
    for (const item of json.result?.data || []) {
      const cLat = Number(item.lat);
      const cLng = Number(item.lng);
      const imgUrl = item.fileurlProc || item.fileurlLth || item.fileurl;
      const thumbUrl = item.fileurlLth || imgUrl;
      const capturedAt = parseIsoDate(item.shotDate || item.dateAdded);
      if (!item.id || !capturedAt || !isValidHttpsUrl(imgUrl)) continue;
      const distM = haversineDistanceKm(lat, lng, cLat, cLng) * 1000;
      if (distM > radiusM) continue;
      const heading = normalizeHeading(item.heading);
      if (!isHeadingCompatible(cLat, cLng, lat, lng, heading)) continue;
      const author = item.username ? `@${item.username}` : 'Contributor';
      out.push({
        id: `kartaview_${item.id}`,
        imageUrl: imgUrl,
        visionImageUrl: isValidHttpsUrl(thumbUrl) ? thumbUrl : imgUrl,
        capturedAt,
        lat: cLat,
        lng: cLng,
        source: 'KartaView',
        license: 'CC BY-SA 4.0',
        attribution: `KartaView · CC BY-SA 4.0 · ${author}`,
        author,
        headingDeg: heading,
        sourceUrl:
          item.sequenceId !== undefined
            ? `https://kartaview.org/details/${item.sequenceId}/${item.sequenceIndex ?? 0}`
            : undefined,
      });
    }
    return out;
  } catch (err) {
    logRetrievalFailure({
      source: 'KartaView',
      lat,
      lng,
      road_report_id: roadReportId,
      reason: err instanceof Error ? err.message : 'Request failed',
    });
    return [];
  }
}

async function fetchWikimediaCommonsGeosearch(lat: number, lng: number, radiusM: number, roadReportId: string): Promise<RawRetrievedCandidate[]> {
  if (!canCallSource('WikimediaGeo', 600)) return [];
  try {
    const params = new URLSearchParams({
      action: 'query',
      generator: 'geosearch',
      ggsprimary: 'all',
      ggsnamespace: '6',
      ggscoord: `${lat.toFixed(6)}|${lng.toFixed(6)}`,
      ggsradius: String(Math.min(500, Math.max(50, Math.round(radiusM)))),
      ggslimit: '8',
      prop: 'imageinfo|coordinates',
      iiprop: 'url|extmetadata|timestamp|mime',
      iiurlwidth: '1024',
      format: 'json',
      origin: '*',
    });
    const resp = await fetchJsonTimed(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      headers: { 'User-Agent': 'RoadVisionAI/1.0 (civic-monitor@roadvision.local)' },
    });
    if (!resp.ok) {
      logRetrievalFailure({ source: 'WikimediaGeo', lat, lng, road_report_id: roadReportId, reason: `HTTP ${resp.status}` });
      return [];
    }
    const json = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            coordinates?: Array<{ lat?: number; lon?: number }>;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              timestamp?: string;
              mime?: string;
              extmetadata?: {
                Artist?: { value?: string };
                LicenseShortName?: { value?: string };
              };
            }>;
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages || {});
    const out: RawRetrievedCandidate[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const mime = (info?.mime || '').toLowerCase();
      if (!info || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
      const imgUrl = info.thumburl || info.url;
      if (!isValidHttpsUrl(imgUrl)) continue;
      const cLat = Number(p.coordinates?.[0]?.lat ?? lat);
      const cLng = Number(p.coordinates?.[0]?.lon ?? lng);
      const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value || 'CC BY-SA');
      const author = stripHtmlTags(info.extmetadata?.Artist?.value || 'Wikimedia Commons Contributor').slice(0, 60);
      out.push({
        id: `wikimedia_geo_${p.pageid}`,
        imageUrl: imgUrl,
        visionImageUrl: info.thumburl || imgUrl,
        capturedAt: parseIsoDate(info.timestamp) || new Date().toISOString(),
        lat: cLat,
        lng: cLng,
        source: 'Wikimedia Commons',
        license: license || 'CC BY-SA',
        attribution: `Wikimedia Commons · ${license || 'CC BY-SA'} · ${author}`,
        author,
        headingDeg: null,
        sourceUrl: info.descriptionurl,
        titleHint: p.title,
      });
    }
    return out;
  } catch (err) {
    logRetrievalFailure({
      source: 'WikimediaGeo',
      lat,
      lng,
      road_report_id: roadReportId,
      reason: err instanceof Error ? err.message : 'Request failed',
    });
    return [];
  }
}

async function fetchWikimediaIllustrativeRoads(params: {
  queryHint: string;
  preferredType: RoadImageType;
  lat: number;
  lng: number;
  roadReportId: string;
}): Promise<RoadImageEvidence[]> {
  if (!canCallSource('WikimediaIllustrative', 600)) return [];
  try {
    const searchQuery =
      params.preferredType === 'IN_PROGRESS'
        ? 'road repair asphalt construction worker India filetype:bitmap'
        : params.preferredType === 'AFTER_REPAIR'
          ? 'paved asphalt street Bangalore India filetype:bitmap'
          : 'road pothole damage asphalt India filetype:bitmap';

    const urlParams = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: searchQuery,
      gsrnamespace: '6',
      gsrlimit: '5',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|timestamp|mime',
      iiurlwidth: '800',
      format: 'json',
      origin: '*',
    });
    const resp = await fetchJsonTimed(`https://commons.wikimedia.org/w/api.php?${urlParams.toString()}`, {
      headers: { 'User-Agent': 'RoadVisionAI/1.0 (civic-monitor@roadvision.local)' },
    });
    if (!resp.ok) {
      logRetrievalFailure({
        source: 'WikimediaIllustrative',
        lat: params.lat,
        lng: params.lng,
        road_report_id: params.roadReportId,
        reason: `HTTP ${resp.status}`,
      });
      return [];
    }
    const json = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              timestamp?: string;
              mime?: string;
              extmetadata?: {
                Artist?: { value?: string };
                LicenseShortName?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const nowIso = new Date().toISOString();
    const out: RoadImageEvidence[] = [];
    for (const p of Object.values(json.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      const mime = (info?.mime || '').toLowerCase();
      if (!info || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
      const imgUrl = info.thumburl || info.url;
      if (!isValidHttpsUrl(imgUrl)) continue;
      const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value || 'CC BY-SA');
      const author = stripHtmlTags(info.extmetadata?.Artist?.value || 'Wikimedia Commons Contributor').slice(0, 60);
      out.push({
        id: `wikimedia_illus_${p.pageid}`,
        road_report_id: params.roadReportId,
        image_url: imgUrl,
        image_source: 'Wikimedia Commons (Illustrative Open License)',
        image_type: 'ILLUSTRATIVE',
        latitude: params.lat,
        longitude: params.lng,
        captured_at: parseIsoDate(info.timestamp) || nowIso,
        license: license || 'CC BY-SA',
        attribution: `ILLUSTRATIVE IMAGE – NOT ACTUAL LOCATION · Wikimedia Commons · ${license || 'CC BY-SA'} · ${author}`,
        verification_status: 'UNVERIFIED',
        uploaded_by: 'wikimedia_commons',
        created_at: nowIso,
        retrieved_at: nowIso,
        distance_m: 0,
        match_score: 25,
        image_hash: computeUrlHash(imgUrl),
        source_url: info.descriptionurl,
        is_illustrative: true,
        is_road_surface: true,
        scene_confidence: 0.85,
        has_visible_damage: params.preferredType === 'BEFORE_REPAIR',
        damage_type: params.preferredType === 'BEFORE_REPAIR' ? 'pothole' : 'none',
      });
      if (out.length >= 2) break;
    }
    return out;
  } catch (err) {
    logRetrievalFailure({
      source: 'WikimediaIllustrative',
      lat: params.lat,
      lng: params.lng,
      road_report_id: params.roadReportId,
      reason: err instanceof Error ? err.message : 'Request failed',
    });
    return [];
  }
}

export async function retrieveLocationAwareRoadEvidence(params: {
  roadReportId: string;
  lat: number;
  lng: number;
  roadName?: string;
  locality?: string;
  repairStatus?: string;
  includeIllustrative?: boolean;
  forceRefresh?: boolean;
}): Promise<{
  records: RoadImageEvidence[];
  illustrative: RoadImageEvidence[];
  cache_hit: boolean;
  retrieved_at: string;
  sources_queried: string[];
  failed_logs_count: number;
}> {
  const cacheKey = `${params.roadReportId || 'loc'}:${params.lat.toFixed(4)},${params.lng.toFixed(4)}:${params.repairStatus || 'ANY'}`;
  const allCache = readJson<Record<string, CachedEvidenceBundle>>(EVIDENCE_CACHE_FILE, {});
  const existing = allCache[cacheKey];
  if (!params.forceRefresh && existing && existing.expires_at > Date.now()) {
    return {
      records: existing.records,
      illustrative: existing.illustrative,
      cache_hit: true,
      retrieved_at: existing.retrieved_at,
      sources_queried: existing.sources_queried,
      failed_logs_count: getRetrievalFailureLogs(50).length,
    };
  }

  const sourcesQueried = ['Panoramax'];
  if ((process.env.MAPILLARY_ACCESS_TOKEN || '').trim()) sourcesQueried.push('Mapillary');
  if ((process.env.KARTAVIEW_API_KEY || '').trim()) sourcesQueried.push('KartaView');
  sourcesQueried.push('Wikimedia Commons');

  // Progressive radius search: 35m exact spot -> 90m street segment -> 220m corridor
  const radii = [35, 90, 220];
  let collected: RawRetrievedCandidate[] = [];
  let matchedRadius = 35;

  for (const r of radii) {
    const [pano, mapillary, karta, wikiGeo] = await Promise.all([
      fetchPanoramaxNear(params.lat, params.lng, r, params.roadReportId),
      fetchMapillaryNear(params.lat, params.lng, r, params.roadReportId),
      fetchKartaViewNear(params.lat, params.lng, r, params.roadReportId),
      r >= 90 ? fetchWikimediaCommonsGeosearch(params.lat, params.lng, r, params.roadReportId) : Promise.resolve([]),
    ]);
    collected = [...pano, ...mapillary, ...karta, ...wikiGeo];
    matchedRadius = r;
    if (collected.length > 0) break;
  }

  // Deduplicate by normalized URL hash
  const deduped = new Map<string, RawRetrievedCandidate>();
  for (const cand of collected) {
    const hash = computeUrlHash(cand.imageUrl);
    if (!deduped.has(hash)) {
      deduped.set(hash, cand);
    }
  }
  const uniqueCandidates = Array.from(deduped.values()).slice(0, 10);

  // Scene & damage verification via vision cache + batch AI
  const visionCache = readJson<Record<string, StreetMonitorVisionResult>>(VISION_CACHE_FILE, {});
  const uncached = uniqueCandidates
    .filter((c) => !visionCache[c.imageUrl])
    .slice(0, 6)
    .map((c) => ({
      imageUrl: c.imageUrl,
      visionImageUrl: c.visionImageUrl,
      streetName: params.roadName || 'Road Corridor',
      area: params.locality || 'Bengaluru',
      zone: 'Central',
    }));

  if (uncached.length > 0) {
    try {
      const batch = await analyzeStreetMonitorBatch(uncached);
      for (const [u, v] of batch.entries()) {
        visionCache[u] = v;
      }
      writeJson(VISION_CACHE_FILE, visionCache);
    } catch (err) {
      logRetrievalFailure({
        source: 'VisionVerification',
        lat: params.lat,
        lng: params.lng,
        road_report_id: params.roadReportId,
        reason: err instanceof Error ? err.message : 'Vision verification error',
      });
    }
  }

  const nowIso = new Date().toISOString();
  const records: RoadImageEvidence[] = [];

  for (const cand of uniqueCandidates) {
    const v = visionCache[cand.imageUrl];
    if (!v || v.is_road_surface !== true || v.scene_category !== 'road_surface' || Number(v.scene_confidence) < MIN_SCENE_CONFIDENCE) {
      continue;
    }
    const distanceM = Number((haversineDistanceKm(params.lat, params.lng, cand.lat, cand.lng) * 1000).toFixed(1));
    const headingAligned = isHeadingCompatible(cand.lat, cand.lng, params.lat, params.lng, cand.headingDeg);
    const matchScore = computeGeoMatchScore({
      distanceM,
      maxRadiusM: matchedRadius,
      roadName: params.roadName,
      locality: params.locality,
      titleHint: cand.titleHint,
      headingAligned,
      sceneConfidence: v.scene_confidence,
    });

    let imageType: RoadImageType = 'HISTORICAL_STREET_VIEW';
    if (v.road_status === 'IN_PROGRESS' || v.damage_type === 'excavation') {
      imageType = 'IN_PROGRESS';
    } else if (v.has_visible_damage && v.damage_type !== 'none') {
      imageType = 'BEFORE_REPAIR';
    }

    const verificationStatus: EvidenceVerificationStatus =
      distanceM <= 35 && v.scene_confidence >= 0.75 ? 'VERIFIED' : 'UNVERIFIED';

    records.push({
      id: cand.id,
      road_report_id: params.roadReportId,
      image_url: cand.imageUrl,
      image_source: cand.source,
      image_type: imageType,
      latitude: cand.lat,
      longitude: cand.lng,
      road_segment_id: params.roadName ? params.roadName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64) : undefined,
      captured_at: cand.capturedAt,
      license: cand.license,
      attribution: cand.attribution,
      verification_status: verificationStatus,
      uploaded_by: cand.author,
      created_at: nowIso,
      retrieved_at: nowIso,
      distance_m: distanceM,
      match_score: matchScore,
      image_hash: computeUrlHash(cand.imageUrl),
      source_url: cand.sourceUrl,
      is_illustrative: false,
      is_road_surface: true,
      scene_confidence: v.scene_confidence,
      has_visible_damage: v.has_visible_damage,
      damage_type: v.damage_type,
    });
  }

  records.sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0));

  let illustrative: RoadImageEvidence[] = [];
  const hasBeforeInRecords = records.some((r) => r.image_type === 'BEFORE_REPAIR' || r.has_visible_damage);
  if (params.includeIllustrative && (records.length === 0 || (params.repairStatus === 'COMPLETED' && !hasBeforeInRecords))) {
    const preferredType: RoadImageType =
      records.length > 0 && params.repairStatus === 'COMPLETED' && !hasBeforeInRecords
        ? 'BEFORE_REPAIR'
        : params.repairStatus === 'IN_PROGRESS'
          ? 'IN_PROGRESS'
          : params.repairStatus === 'COMPLETED'
            ? 'AFTER_REPAIR'
            : 'BEFORE_REPAIR';
    illustrative = await fetchWikimediaIllustrativeRoads({
      queryHint: params.roadName || params.locality || 'Bengaluru road',
      preferredType,
      lat: params.lat,
      lng: params.lng,
      roadReportId: params.roadReportId,
    });
    if (records.length === 0 && params.repairStatus === 'COMPLETED') {
      const beforeRef = await fetchWikimediaIllustrativeRoads({
        queryHint: params.roadName || params.locality || 'Bengaluru road',
        preferredType: 'BEFORE_REPAIR',
        lat: params.lat,
        lng: params.lng,
        roadReportId: params.roadReportId,
      });
      illustrative = [...illustrative, ...beforeRef];
    }
  }

  allCache[cacheKey] = {
    key: cacheKey,
    retrieved_at: nowIso,
    expires_at: Date.now() + EVIDENCE_CACHE_TTL_MS,
    records,
    illustrative,
    sources_queried: sourcesQueried,
  };
  writeJson(EVIDENCE_CACHE_FILE, allCache);

  return {
    records,
    illustrative,
    cache_hit: false,
    retrieved_at: nowIso,
    sources_queried: sourcesQueried,
    failed_logs_count: getRetrievalFailureLogs(50).length,
  };
}

export function invalidateRoadEvidenceCacheForLocation(lat: number, lng: number): void {
  const allCache = readJson<Record<string, CachedEvidenceBundle>>(EVIDENCE_CACHE_FILE, {});
  const prefix = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  let changed = false;
  for (const key of Object.keys(allCache)) {
    if (key.includes(prefix)) {
      delete allCache[key];
      changed = true;
    }
  }
  if (changed) {
    writeJson(EVIDENCE_CACHE_FILE, allCache);
  }
}

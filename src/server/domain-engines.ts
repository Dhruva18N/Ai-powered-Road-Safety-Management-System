import type {
  DamageSeverity,
  OptimizedRouteResponse,
  OptimizedRouteStop,
  PriorityCalculationResult,
  PriorityFactor,
  RoadReport,
  WeatherMonitorResponse,
  WeatherWardRisk,
} from '../types/roadvision.ts';

export function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const CRITICAL_FACILITIES = [
  { name: 'Manipal Hospital Whitefield', type: 'Hospital', lat: 12.9592, lng: 77.7276 },
  { name: 'St. Johns Medical College Hospital Koramangala', type: 'Hospital', lat: 12.9293, lng: 77.6203 },
  { name: 'Narayana Health City Electronic City', type: 'Hospital', lat: 12.8118, lng: 77.6946 },
  { name: 'Aster CMI & Baptist Hospital Hebbal', type: 'Hospital', lat: 13.0542, lng: 77.5916 },
  { name: 'Jayadeva Cardiology Jayanagar / JP Nagar', type: 'Hospital', lat: 12.9178, lng: 77.5998 },
  { name: 'CMH Hospital Indiranagar', type: 'Hospital', lat: 12.9781, lng: 77.6408 },
  { name: 'St. Marthas & Bowring Hospital Central', type: 'Hospital', lat: 12.9685, lng: 77.5892 },
  { name: 'Manipal Hospital Malleswaram', type: 'Hospital', lat: 13.0091, lng: 77.5624 },
  { name: 'Victoria Hospital & KIMS Mysore Rd', type: 'Hospital', lat: 12.9632, lng: 77.5738 },
  { name: 'Sakra World Hospital Bellandur', type: 'Hospital', lat: 12.9255, lng: 77.6844 },
  { name: 'Delhi Public School East', type: 'School', lat: 12.9116, lng: 77.7219 },
  { name: 'National Public School Indiranagar', type: 'School', lat: 12.9664, lng: 77.6382 },
  { name: 'Outer Ring Road Emergency Corridor', type: 'Emergency', lat: 12.9569, lng: 77.7011 },
];

const HIGH_TRAFFIC_WARDS = new Set([
  'Whitefield',
  'Marathahalli',
  'Bellandur',
  'Electronic City',
  'Koramangala',
  'Hebbal',
  'Silk Board / BTM',
  'MG Road / Central',
  'Mysore Road',
]);

export function calculatePriorityScore(input: {
  severity: DamageSeverity;
  latitude: number;
  longitude: number;
  ward: string;
  confirmationsCount: number;
  ageHours: number;
  isBlockingTraffic: boolean;
  isSafetyHazard: boolean;
  rainfallMm?: number;
}): PriorityCalculationResult {
  const factors: PriorityFactor[] = [];

  const severityMap: Record<DamageSeverity, number> = {
    CRITICAL: 38,
    HIGH: 28,
    MEDIUM: 17,
    LOW: 8,
  };
  const sevPts = severityMap[input.severity] ?? 17;
  factors.push({
    label: 'AI Severity Classification',
    points: sevPts,
    detail: `Base weight for ${input.severity} pavement distress`,
  });

  const isHighTraffic = HIGH_TRAFFIC_WARDS.has(input.ward);
  const trafficPts = isHighTraffic ? 14 : 8;
  factors.push({
    label: 'Corridor Traffic Volume',
    points: trafficPts,
    detail: isHighTraffic ? `High-density arterial corridor (${input.ward})` : `Standard urban ward (${input.ward})`,
  });

  let nearestFacility = CRITICAL_FACILITIES[0];
  let minKm = Infinity;
  for (const fac of CRITICAL_FACILITIES) {
    const d = haversineDistanceKm(input.latitude, input.longitude, fac.lat, fac.lng);
    if (d < minKm) {
      minKm = d;
      nearestFacility = fac;
    }
  }
  const proxPts = minKm <= 1.2 ? 15 : minKm <= 2.5 ? 10 : minKm <= 5 ? 5 : 2;
  factors.push({
    label: 'Hospital / School / Emergency Proximity',
    points: proxPts,
    detail: `${minKm.toFixed(2)} km from ${nearestFacility.name}`,
  });

  const confirmPts = Math.min(12, Math.max(0, input.confirmationsCount * 2));
  if (confirmPts > 0) {
    factors.push({
      label: 'Community Confirmations',
      points: confirmPts,
      detail: `${input.confirmationsCount} citizen verification(s)`,
    });
  }

  const agePts = Math.min(8, Math.floor(Math.max(0, input.ageHours) / 24) * 2);
  if (agePts > 0) {
    factors.push({
      label: 'Unresolved Complaint Age',
      points: agePts,
      detail: `${Math.round(input.ageHours)} hours open`,
    });
  }

  const hazardPts = (input.isBlockingTraffic ? 5 : 0) + (input.isSafetyHazard ? 5 : 0);
  if (hazardPts > 0) {
    factors.push({
      label: 'Traffic & Safety Risk',
      points: hazardPts,
      detail: [
        input.isBlockingTraffic ? 'Blocks active lane' : null,
        input.isSafetyHazard ? 'Immediate safety hazard' : null,
      ]
        .filter(Boolean)
        .join(' + '),
    });
  }

  const rain = input.rainfallMm ?? 0;
  const weatherPts = rain >= 10 ? 5 : rain >= 2 ? 3 : 0;
  if (weatherPts > 0) {
    factors.push({
      label: 'Monsoon Weather Amplification',
      points: weatherPts,
      detail: `${rain.toFixed(1)} mm rainfall increases subgrade erosion`,
    });
  }

  const totalScore = Math.min(
    100,
    Math.max(
      0,
      factors.reduce((sum, f) => sum + f.points, 0),
    ),
  );

  let priorityLevel: DamageSeverity = 'LOW';
  if (totalScore >= 80) priorityLevel = 'CRITICAL';
  else if (totalScore >= 60) priorityLevel = 'HIGH';
  else if (totalScore >= 35) priorityLevel = 'MEDIUM';

  return { totalScore, priorityLevel, factors };
}

export function findNearbyDuplicates(
  candidate: { latitude: number; longitude: number; damageType: string },
  existingReports: RoadReport[],
  radiusMeters = 180,
) {
  return existingReports
    .filter((r) => !['Closed', 'Rejected', 'Resolved'].includes(r.status))
    .map((r) => {
      const distanceMeters = Math.round(
        haversineDistanceKm(candidate.latitude, candidate.longitude, r.latitude, r.longitude) * 1000,
      );
      const sameCategory =
        r.damageType.toLowerCase().includes(candidate.damageType.toLowerCase()) ||
        candidate.damageType.toLowerCase().includes(r.damageType.toLowerCase());
      return { report: r, distanceMeters, sameCategory };
    })
    .filter((item) => item.distanceMeters <= radiusMeters && (item.sameCategory || item.distanceMeters <= 80))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export function optimizeInspectionRoute(params: {
  startLat: number;
  startLng: number;
  reports: RoadReport[];
}): OptimizedRouteResponse {
  const remaining = [...params.reports];
  const stops: OptimizedRouteStop[] = [];
  const polyline: [number, number][] = [[params.startLat, params.startLng]];

  let curLat = params.startLat;
  let curLng = params.startLng;
  let totalDistanceKm = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestCost = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const r = remaining[i];
      const dist = haversineDistanceKm(curLat, curLng, r.latitude, r.longitude);
      // Priority-weighted cost: critical high-priority stops pull closer in dispatch sequence
      const priorityWeight = Math.max(0.35, 1.35 - r.priorityScore / 100);
      const cost = dist * priorityWeight;
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    const legDistanceKm = Number(haversineDistanceKm(curLat, curLng, chosen.latitude, chosen.longitude).toFixed(2));
    totalDistanceKm += legDistanceKm;
    const etaMin = Math.max(4, Math.round((legDistanceKm / 22) * 60) + 12); // ~22km/h urban avg + 12m inspection

    stops.push({
      order: stops.length + 1,
      reportId: chosen.id,
      complaintId: chosen.complaintId,
      address: chosen.address,
      ward: chosen.ward,
      severity: chosen.severity,
      priorityScore: chosen.priorityScore,
      latitude: chosen.latitude,
      longitude: chosen.longitude,
      legDistanceKm,
      estimatedEtaMinutes: etaMin,
    });

    polyline.push([chosen.latitude, chosen.longitude]);
    curLat = chosen.latitude;
    curLng = chosen.longitude;
  }

  const estimatedTotalMinutes = stops.reduce((acc, s) => acc + s.estimatedEtaMinutes, 0);
  return {
    totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
    estimatedTotalMinutes,
    stops,
    polyline,
  };
}

const BENGALURU_WARDS = [
  { ward: 'Whitefield', latitude: 12.9698, longitude: 77.7500, drainageFactor: 1.25 },
  { ward: 'Marathahalli', latitude: 12.9568, longitude: 77.7012, drainageFactor: 1.4 },
  { ward: 'Bellandur', latitude: 12.9279, longitude: 77.6762, drainageFactor: 1.5 },
  { ward: 'Indiranagar', latitude: 12.9784, longitude: 77.6408, drainageFactor: 0.95 },
  { ward: 'MG Road / Central', latitude: 12.9756, longitude: 77.6066, drainageFactor: 0.9 },
  { ward: 'Koramangala', latitude: 12.9352, longitude: 77.6245, drainageFactor: 1.35 },
  { ward: 'Jayanagar', latitude: 12.9308, longitude: 77.5838, drainageFactor: 0.85 },
  { ward: 'JP Nagar', latitude: 12.9063, longitude: 77.5857, drainageFactor: 1.1 },
  { ward: 'Silk Board / BTM', latitude: 12.9177, longitude: 77.6238, drainageFactor: 1.45 },
  { ward: 'Electronic City', latitude: 12.8452, longitude: 77.6632, drainageFactor: 1.15 },
  { ward: 'Begur / NICE Road', latitude: 12.8780, longitude: 77.6242, drainageFactor: 1.1 },
  { ward: 'Hebbal', latitude: 13.0358, longitude: 77.5970, drainageFactor: 1.3 },
  { ward: 'Yelahanka', latitude: 13.1007, longitude: 77.5963, drainageFactor: 1.05 },
  { ward: 'Mysore Road', latitude: 12.9422, longitude: 77.5150, drainageFactor: 1.2 },
  { ward: 'Malleswaram', latitude: 13.0055, longitude: 77.5692, drainageFactor: 0.95 },
];

export async function getBengaluruWeatherRisk(): Promise<WeatherMonitorResponse> {
  const url =
    'https://api.open-meteo.com/v1/forecast?latitude=12.9716&longitude=77.5946&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&hourly=precipitation_probability,precipitation&forecast_days=1&timezone=Asia%2FKolkata';

  let temperatureC = 26.4;
  let precipitationMm = 2.4;
  let windSpeedKmh = 14.2;
  let precipProbMax = 45;
  let isLiveApi = false;
  let conditionLabel = 'Partly Cloudy (Bengaluru Telemetry)';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as {
        current?: {
          temperature_2m?: number;
          precipitation?: number;
          rain?: number;
          wind_speed_10m?: number;
          weather_code?: number;
        };
        hourly?: {
          precipitation_probability?: number[];
        };
      };
      isLiveApi = true;
      temperatureC = Number(json.current?.temperature_2m ?? 26);
      precipitationMm = Number(json.current?.precipitation ?? json.current?.rain ?? 0);
      windSpeedKmh = Number(json.current?.wind_speed_10m ?? 12);
      const probs = json.hourly?.precipitation_probability ?? [25];
      precipProbMax = Math.max(...probs.slice(0, 12));
      const code = Number(json.current?.weather_code ?? 1);
      if (precipitationMm > 5 || code >= 61) conditionLabel = 'Active Monsoon Rain';
      else if (precipitationMm > 0 || code >= 51) conditionLabel = 'Light Drizzle & Wet Pavement';
      else if (code >= 2) conditionLabel = 'Overcast Urban Sky';
      else conditionLabel = 'Clear Dry Pavement';
    }
  } catch {
    isLiveApi = false;
  }

  const wardRisks: WeatherWardRisk[] = BENGALURU_WARDS.map((w) => {
    const effectiveRain = Number((Math.max(0.4, precipitationMm + precipProbMax / 30) * w.drainageFactor).toFixed(1));
    let waterloggingRisk: WeatherWardRisk['waterloggingRisk'] = 'LOW';
    let advisory = 'Routine surface patrol sufficient.';
    if (effectiveRain >= 8) {
      waterloggingRisk = 'CRITICAL';
      advisory = 'High waterlogging probability near underpasses and ORR drains; deploy pump & pothole crew.';
    } else if (effectiveRain >= 4.5) {
      waterloggingRisk = 'HIGH';
      advisory = 'Clear storm grate inlets and pre-inspect high-severity pothole clusters.';
    } else if (effectiveRain >= 2.2) {
      waterloggingRisk = 'MODERATE';
      advisory = 'Monitor asphalt stripping on heavy-bus corridors.';
    }
    return {
      ward: w.ward,
      latitude: w.latitude,
      longitude: w.longitude,
      rainfallMm: effectiveRain,
      precipProbability: Math.min(100, Math.round(precipProbMax * (w.drainageFactor > 1.1 ? 1.1 : 0.9))),
      waterloggingRisk,
      advisory,
    };
  });

  return {
    city: 'Bengaluru, Karnataka',
    temperatureC,
    precipitationMm,
    windSpeedKmh,
    conditionLabel,
    isLiveApi,
    fetchedAt: new Date().toISOString(),
    wardRisks,
  };
}

const MAJOR_CITY_FALLBACKS: Array<{
  keys: string[];
  displayName: string;
  cityName: string;
  lat: number;
  lng: number;
}> = [
  { keys: ['bengaluru', 'bangalore', 'blr'], displayName: 'Bengaluru, Karnataka, India', cityName: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { keys: ['mumbai', 'bombay'], displayName: 'Mumbai, Maharashtra, India', cityName: 'Mumbai', lat: 19.076, lng: 72.8777 },
  { keys: ['delhi', 'new delhi', 'ncr'], displayName: 'New Delhi, Delhi, India', cityName: 'New Delhi', lat: 28.6139, lng: 77.209 },
  { keys: ['chennai', 'madras'], displayName: 'Chennai, Tamil Nadu, India', cityName: 'Chennai', lat: 13.0827, lng: 80.2707 },
  { keys: ['hyderabad', 'hyd'], displayName: 'Hyderabad, Telangana, India', cityName: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  { keys: ['pune'], displayName: 'Pune, Maharashtra, India', cityName: 'Pune', lat: 18.5204, lng: 73.8567 },
  { keys: ['mysuru', 'mysore'], displayName: 'Mysuru, Karnataka, India', cityName: 'Mysuru', lat: 12.2958, lng: 76.6394 },
  { keys: ['kolkata', 'calcutta'], displayName: 'Kolkata, West Bengal, India', cityName: 'Kolkata', lat: 22.5726, lng: 88.3639 },
  { keys: ['ahmedabad'], displayName: 'Ahmedabad, Gujarat, India', cityName: 'Ahmedabad', lat: 23.0225, lng: 72.5714 },
  { keys: ['jaipur'], displayName: 'Jaipur, Rajasthan, India', cityName: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  { keys: ['kochi', 'cochin'], displayName: 'Kochi, Kerala, India', cityName: 'Kochi', lat: 9.9312, lng: 76.2673 },
  { keys: ['hubballi', 'hubli', 'dharwad'], displayName: 'Hubballi, Karnataka, India', cityName: 'Hubballi', lat: 15.3647, lng: 75.124 },
];

export async function searchCityRoadConditions(query: string) {
  const cleaned = query.trim();
  const lower = cleaned.toLowerCase();

  let lat = 12.9716;
  let lng = 77.5946;
  let displayName = 'Bengaluru, Karnataka, India';
  let cityName = 'Bengaluru';
  let isLiveGeocode = false;
  let zoom = 12;

  const fallback = MAJOR_CITY_FALLBACKS.find((c) => c.keys.some((k) => lower.includes(k)));
  if (fallback) {
    lat = fallback.lat;
    lng = fallback.lng;
    displayName = fallback.displayName;
    cityName = fallback.cityName;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=${encodeURIComponent(cleaned)}`;
    const resp = await fetch(nomUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'RoadVisionAI/1.0 (civic-monitor@roadvision.local)' },
    });
    clearTimeout(timer);
    if (resp.ok) {
      const items = (await resp.json()) as Array<{
        lat: string;
        lon: string;
        display_name: string;
        type?: string;
        class?: string;
        address?: Record<string, string>;
      }>;
      if (items.length > 0) {
        lat = Number(items[0].lat);
        lng = Number(items[0].lon);
        displayName = items[0].display_name;
        cityName =
          items[0].address?.city ||
          items[0].address?.town ||
          items[0].address?.suburb ||
          items[0].address?.state_district ||
          cleaned;
        isLiveGeocode = true;
        if (items[0].class === 'highway' || items[0].type === 'residential' || items[0].address?.road) {
          zoom = 15;
        } else if (items[0].address?.suburb || items[0].address?.neighbourhood) {
          zoom = 14;
        }
      }
    }
  } catch {
    // Keep matched fallback or Bengaluru center
  }

  let temperatureC = 27.0;
  let precipitationMm = 0;
  let windSpeedKmh = 11.5;
  let precipProbability = 20;
  let isLiveWeather = false;
  const roadSegments: Array<{ name: string; highway: string; surface: string; coords: [number, number][] }> = [];

  const weatherPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_days=1&timezone=auto`;
      const wResp = await fetch(weatherUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (wResp.ok) {
        const wJson = (await wResp.json()) as {
          current?: {
            temperature_2m?: number;
            precipitation?: number;
            rain?: number;
            wind_speed_10m?: number;
            weather_code?: number;
          };
          hourly?: { precipitation_probability?: number[] };
        };
        isLiveWeather = true;
        temperatureC = Number(wJson.current?.temperature_2m ?? 26);
        precipitationMm = Number(wJson.current?.precipitation ?? wJson.current?.rain ?? 0);
        windSpeedKmh = Number(wJson.current?.wind_speed_10m ?? 12);
        const probs = wJson.hourly?.precipitation_probability ?? [15];
        precipProbability = Math.max(...probs.slice(0, 12));
      }
    } catch {
      isLiveWeather = false;
    }
  })();

  const overpassPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const s = (lat - 0.015).toFixed(4);
      const w = (lng - 0.015).toFixed(4);
      const n = (lat + 0.015).toFixed(4);
      const e = (lng + 0.015).toFixed(4);
      const ovQ = `[out:json][timeout:3];way["highway"~"trunk|primary|secondary"]["name"](${s},${w},${n},${e});out geom 18;`;
      const ovResp = await fetch('https://maps.mail.ru/osm/tools/overpass/api/interpreter', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'RoadVisionAI/1.0',
        },
        body: `data=${encodeURIComponent(ovQ)}`,
      });
      clearTimeout(timer);
      if (ovResp.ok) {
        const ovJson = (await ovResp.json()) as {
          elements?: Array<{
            tags?: Record<string, string>;
            geometry?: Array<{ lat: number; lon: number }>;
          }>;
        };
        const seenNames = new Set<string>();
        for (const el of ovJson.elements || []) {
          const name = el.tags?.name?.trim();
          const geom = el.geometry || [];
          if (!name || seenNames.has(name) || geom.length < 2) continue;
          seenNames.add(name);
          const step = maxStep(geom.length);
          const coords: [number, number][] = geom
            .filter((_, idx) => idx % step === 0 || idx === geom.length - 1)
            .map((p) => [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5))]);
          roadSegments.push({
            name,
            highway: el.tags?.highway || 'primary',
            surface: el.tags?.surface || 'asphalt',
            coords,
          });
        }
      }
    } catch {
      // Non-blocking fallback
    }
  })();

  function maxStep(len: number) {
    return Math.max(1, Math.floor(len / 8));
  }

  await Promise.all([weatherPromise, overpassPromise]);

  let surfaceCondition = 'Dry Asphalt — Normal Traction';
  let waterloggingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' = 'LOW';
  let advisory = 'Dry surface conditions detected. Suitable for routine bituminous patching and lane striping.';

  if (precipitationMm >= 8 || precipProbability >= 80) {
    surfaceCondition = 'Heavy Rain & Active Waterlogging Risk';
    waterloggingRisk = 'CRITICAL';
    advisory = 'High stormwater accumulation risk at underpasses and low-grade arterial roads; pause hot-mix paving and deploy drainage pumps.';
  } else if (precipitationMm >= 2 || precipProbability >= 55) {
    surfaceCondition = 'Wet Pavement & Subgrade Moisture Stress';
    waterloggingRisk = 'HIGH';
    advisory = 'Elevated stripping risk around existing cracks and potholes; prioritize cold-patch emergency fills and storm grate clearing.';
  } else if (precipitationMm > 0 || precipProbability >= 30) {
    surfaceCondition = 'Damp Surface — Intermittent Drizzle Watch';
    waterloggingRisk = 'MODERATE';
    advisory = 'Monitor braking zones and low-lying service lanes for pothole expansion.';
  } else if (temperatureC >= 37) {
    surfaceCondition = 'Dry High-Heat Surface — Rutting Watch';
    waterloggingRisk = 'LOW';
    advisory = 'High ambient heat increases heavy-truck bitumen rutting on arterial highways.';
  }

  return {
    query: cleaned,
    displayName,
    cityName,
    lat,
    lng,
    zoom,
    temperatureC,
    precipitationMm,
    precipProbability,
    windSpeedKmh,
    surfaceCondition,
    waterloggingRisk,
    advisory,
    isLiveWeather,
    isLiveGeocode,
    roadSegments,
    fetchedAt: new Date().toISOString(),
  };
}


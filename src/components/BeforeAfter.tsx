import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CameraOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  HardHat,
  HelpCircle,
  MapPin,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { RV_EASE, SmoothImage } from './MotionPrimitives';
import {
  determineRoadDisplayCase,
  getValidatedImages,
  invalidateRegionValidationCache,
  selectRelevantBeforeDamagedRoadImage,
  streetCaptureToCandidate,
  type ValidatedImagesResult,
} from '../services/roadImageValidation';
import { fetchRoadImageEvidenceFromFirestore } from '../services/dataStore';
import type {
  DisplayCaseResolution,
  RoadRegionReport,
  ValidatedRoadImage,
} from '../types/roadvision';

interface BeforeAfterProps {
  report: RoadRegionReport;
  enableRemoteLookup?: boolean;
}

function formatCaptureDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toISOString().slice(0, 10);
}

const BADGE_CLASSES: Record<
  DisplayCaseResolution['rightBadgeTone'],
  string
> = {
  green: 'bg-green-50 text-green-800 border-green-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  orange: 'bg-orange-50 text-orange-800 border-orange-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-300',
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
};

function BadgeIcon({ tone }: { tone: DisplayCaseResolution['rightBadgeTone'] }) {
  if (tone === 'green') return <CheckCircle2 className="w-3 h-3 shrink-0" />;
  if (tone === 'red') return <AlertCircle className="w-3 h-3 shrink-0" />;
  if (tone === 'orange') return <HardHat className="w-3 h-3 shrink-0" />;
  if (tone === 'amber') return <Clock className="w-3 h-3 shrink-0" />;
  if (tone === 'slate') return <XCircle className="w-3 h-3 shrink-0" />;
  return <MapPin className="w-3 h-3 shrink-0" />;
}

function EmptyEvidenceBox({
  tone,
  message,
  badgeText,
}: {
  tone: DisplayCaseResolution['rightBadgeTone'];
  message: string;
  badgeText?: string;
}) {
  const IconComp =
    tone === 'orange'
      ? HardHat
      : tone === 'amber'
        ? HelpCircle
        : tone === 'red'
          ? AlertCircle
          : tone === 'slate'
            ? XCircle
            : CameraOff;

  return (
    <div className="aspect-[16/10] w-full bg-[#FDFDFD] border border-dashed border-black/25 rounded-[8px] flex flex-col items-center justify-center p-5 text-center gap-2">
      <IconComp className="w-6 h-6 text-[#696969] shrink-0" />
      {badgeText && (
        <span className="text-[11px] font-mono font-semibold uppercase tracking-wide text-[#030303]">
          {badgeText}
        </span>
      )}
      <p className="text-xs text-[#696969] max-w-xs leading-relaxed">{message}</p>
    </div>
  );
}

function SkeletonEvidenceBox() {
  return (
    <div className="aspect-[16/10] w-full rv-shimmer rounded-[8px] flex items-center justify-center border border-black/15">
      <span className="text-xs font-mono text-[#696969] bg-white/80 px-2.5 py-1 rounded-[4px]">
        Loading verified road imagery...
      </span>
    </div>
  );
}

function EvidenceSlotCard({
  title,
  badgeText,
  badgeTone,
  images,
  fallbackImages,
  emptyMessage,
  validating,
  regionName,
  latitude,
  longitude,
  defaultAssessment,
  onOpenZoom,
}: {
  title: string;
  badgeText: string;
  badgeTone: DisplayCaseResolution['rightBadgeTone'];
  images: ValidatedRoadImage[];
  fallbackImages?: ValidatedRoadImage[];
  emptyMessage: string;
  validating: boolean;
  regionName: string;
  latitude: number;
  longitude: number;
  defaultAssessment: string;
  onOpenZoom: (gallery: ValidatedRoadImage[], idx: number, panelTitle: string) => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setActiveIdx(0);
    setBrokenUrls({});
  }, [images, regionName]);

  const usableImages = useMemo(() => {
    const primary = images.filter((img) => img.url && !brokenUrls[img.url]);
    if (primary.length > 0) return primary;
    return (fallbackImages || []).filter((img) => img.url && !brokenUrls[img.url]);
  }, [images, fallbackImages, brokenUrls]);
  const safeIdx = usableImages.length > 0 ? Math.min(activeIdx, usableImages.length - 1) : 0;
  const currentImg = usableImages[safeIdx] || null;

  return (
    <div className="rv-card-interactive border border-black/15 rounded-[12px] overflow-hidden bg-white flex flex-col">
      <div className="px-3.5 py-2.5 bg-[#FDFDFD] border-b border-black/12 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-[#030303] truncate">{title}</span>
          <motion.span
            key={`${badgeText}-${badgeTone}`}
            initial={{ opacity: 0.65, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold rounded-[4px] border shrink-0 ${BADGE_CLASSES[badgeTone]}`}
          >
            <BadgeIcon tone={badgeTone} />
            {badgeText}
          </motion.span>
        </div>
        <span className="font-mono text-[11px] text-[#696969] shrink-0">
          {currentImg ? formatCaptureDate(currentImg.captured_at) : 'Unavailable'}
        </span>
      </div>

      {validating ? (
        <div className="p-3">
          <SkeletonEvidenceBox />
        </div>
      ) : currentImg ? (
        <>
          <div className="aspect-[16/10] w-full rv-shimmer overflow-hidden relative group">
            <SmoothImage
              key={currentImg.url}
              src={currentImg.url}
              alt={`${title} — ${regionName}`}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() =>
                setBrokenUrls((prev) => ({
                  ...prev,
                  [currentImg.url]: true,
                }))
              }
              onClick={() => onOpenZoom(usableImages, safeIdx, title)}
              className="w-full h-full object-cover cursor-zoom-in group-hover:scale-[1.015] transition-transform duration-200"
            />

            {currentImg.is_illustrative && (
              <div className="absolute top-2.5 left-2.5 right-12 px-2.5 py-1 bg-[#030303]/90 text-[#FDE68A] text-[10px] font-mono font-semibold rounded-[4px] border border-[#F59E0B]/50">
                ILLUSTRATIVE IMAGE – NOT ACTUAL LOCATION
              </div>
            )}

            <button
              type="button"
              onClick={() => onOpenZoom(usableImages, safeIdx, title)}
              aria-label={`Zoom ${title}`}
              className="absolute top-2.5 right-2.5 p-1.5 rounded-[6px] bg-[#030303]/75 text-white hover:bg-[#030303] transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            {usableImages.length > 1 && (
              <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between pointer-events-none">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveIdx((prev) => (prev - 1 + usableImages.length) % usableImages.length);
                  }}
                  aria-label="Previous road image"
                  className="pointer-events-auto p-1.5 rounded-full bg-[#030303]/80 text-white hover:bg-[#030303] transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#030303]/80 text-white text-[10px] font-mono tabular-nums">
                  {safeIdx + 1} / {usableImages.length}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveIdx((prev) => (prev + 1) % usableImages.length);
                  }}
                  aria-label="Next road image"
                  className="pointer-events-auto p-1.5 rounded-full bg-[#030303]/80 text-white hover:bg-[#030303] transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="p-3 text-[11px] text-[#464646] space-y-1 bg-white border-t border-black/12">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[#030303] truncate">
                {currentImg.attribution || `${currentImg.source} · ${currentImg.license} · ${currentImg.author}`}
              </span>
              <span className="font-mono text-[#696969] shrink-0">
                {formatCaptureDate(currentImg.captured_at)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#696969]">
              <span>
                {currentImg.is_illustrative
                  ? 'Illustrative Wikimedia Commons Reference'
                  : defaultAssessment}
                {!currentImg.is_illustrative && typeof currentImg.distance_m === 'number'
                  ? ` · ${currentImg.distance_m.toFixed(1)}m from spot`
                  : ''}
                {!currentImg.is_illustrative && typeof currentImg.match_score === 'number'
                  ? ` · Match ${currentImg.match_score}%`
                  : ''}
              </span>
              {currentImg.source_url && (
                <a
                  href={currentImg.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#0A844E] hover:underline font-medium"
                >
                  Source
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <div className="text-[10px] font-mono text-[#696969]">
              Location: {regionName} ({latitude.toFixed(5)}, {longitude.toFixed(5)})
            </div>
          </div>
        </>
      ) : (
        <div className="p-3 flex-1 flex flex-col justify-center">
          <EmptyEvidenceBox tone={badgeTone} badgeText={badgeText} message={emptyMessage} />
        </div>
      )}
    </div>
  );
}

export function BeforeAfter({ report, enableRemoteLookup = false }: BeforeAfterProps) {
  const [validating, setValidating] = useState(true);
  const [resolvedImages, setResolvedImages] = useState<ValidatedImagesResult | undefined>(undefined);
  const [refreshTick, setRefreshTick] = useState(0);
  const [lightbox, setLightbox] = useState<{
    images: ValidatedRoadImage[];
    index: number;
    title: string;
  } | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const touchStartRef = useRef<{ x: number; y: number; dist: number; time: number } | null>(null);

  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    setZoomScale(1);
  }, [lightbox?.index, lightbox?.title]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightbox(null);
      } else if (e.key === 'ArrowLeft' && lightbox.images.length > 1) {
        e.stopPropagation();
        setLightbox((prev) =>
          prev ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length } : null,
        );
      } else if (e.key === 'ArrowRight' && lightbox.images.length > 1) {
        e.stopPropagation();
        setLightbox((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightbox]);

  const regionSignature = `${report.id}::${report.latitude}::${report.longitude}::${report.status}::${report.repair_status || ''}::${report.complaint_status || ''}::${report.updated_at}::${report.after_image?.url || ''}::${report.progress_image?.url || ''}`;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const current = reportRef.current;

    // Clear stale evidence immediately when selection or status changes
    setValidating(true);
    setResolvedImages(undefined);
    setLightbox(null);

    const run = async () => {
      const candidates = (current.street_captures || []).map(streetCaptureToCandidate);
      const firestoreEvidence =
        enableRemoteLookup && current.id
          ? await fetchRoadImageEvidenceFromFirestore(current.id).catch(() => [])
          : current.evidence_records || [];

      const res = await getValidatedImages(current.latitude, current.longitude, current.status, {
        reportId: current.id,
        regionName: current.region_name,
        locality: current.locality || current.ward || current.area,
        repairStatus: current.repair_status,
        uploadedImages: {
          before: current.before_image,
          progress: current.progress_image,
          after: current.after_image,
        },
        candidates,
        existingEvidence: firestoreEvidence,
        fetchRemote: enableRemoteLookup,
        includeIllustrativeFallback: enableRemoteLookup,
        forceRefresh: refreshTick > 0,
        signal: controller.signal,
      });

      if (!cancelled) {
        setResolvedImages(res);
        setValidating(false);
      }
    };

    run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [regionSignature, enableRemoteLookup, refreshTick]);

  const caseResolution = useMemo(
    () => determineRoadDisplayCase(report, resolvedImages),
    [report, resolvedImages],
  );

  const fallbackLeftImages = useMemo(
    () =>
      caseResolution.rightImages.length > 0 ||
      caseResolution.caseType === 'CASE_1_COMPLETED' ||
      caseResolution.caseType === 'CASE_3_IN_PROGRESS'
        ? [selectRelevantBeforeDamagedRoadImage(report)]
        : undefined,
    [caseResolution.rightImages.length, caseResolution.caseType, report],
  );

  const handleManualEvidenceRefresh = async () => {
    invalidateRegionValidationCache(report.id);
    if (enableRemoteLookup) {
      try {
        await fetch('/api/road-evidence/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reportId: report.id,
            lat: report.latitude,
            lng: report.longitude,
            roadName: report.region_name,
            locality: report.locality || report.ward || report.area,
            repairStatus: report.repair_status,
            includeIllustrative: true,
          }),
        });
      } catch {
        // Non-blocking cache invalidation
      }
    }
    setRefreshTick((t) => t + 1);
  };

  return (
    <motion.div
      key={regionSignature}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.22, ease: RV_EASE }}
      className="space-y-3"
    >
      {/* Status Banner + Metadata Bar */}
      <div className="p-3 bg-[#FDFDFD] border border-black/15 rounded-[12px] flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#030303]">
            <ShieldAlert className="w-4 h-4 text-[#0A844E] shrink-0" />
            <span className="font-medium">{caseResolution.statusMessage}</span>
          </div>
          {enableRemoteLookup && (
            <button
              type="button"
              onClick={handleManualEvidenceRefresh}
              disabled={validating}
              className="rv-btn-outline inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium disabled:opacity-60"
            >
              <RefreshCw className={`w-3 h-3 ${validating ? 'animate-spin' : ''}`} />
              Refresh Road Imagery
            </button>
          )}
        </div>

        {caseResolution.metadataRows.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#696969] pt-1 border-t border-black/10">
            {caseResolution.metadataRows.map((row) => (
              <span key={`${row.label}_${row.value}`}>
                <span className="text-[#696969]">{row.label}:</span>{' '}
                <span className="font-medium text-[#030303] font-mono">{row.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Side-by-Side Comparison Panels */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <EvidenceSlotCard
          title={caseResolution.leftTitle}
          badgeText={caseResolution.leftBadgeText}
          badgeTone={caseResolution.leftBadgeTone}
          images={caseResolution.leftImages}
          fallbackImages={fallbackLeftImages}
          emptyMessage={caseResolution.leftEmptyMessage}
          validating={validating}
          regionName={report.region_name}
          latitude={report.latitude}
          longitude={report.longitude}
          defaultAssessment={`Reported condition (${report.damage_type})`}
          onOpenZoom={(gallery, index, title) => setLightbox({ images: gallery, index, title })}
        />

        <EvidenceSlotCard
          title={caseResolution.rightTitle}
          badgeText={caseResolution.rightBadgeText}
          badgeTone={caseResolution.rightBadgeTone}
          images={caseResolution.rightImages}
          emptyMessage={caseResolution.rightEmptyMessage}
          validating={validating}
          regionName={report.region_name}
          latitude={report.latitude}
          longitude={report.longitude}
          defaultAssessment={
            caseResolution.caseType === 'CASE_1_COMPLETED'
              ? 'Post-repair verified surface'
              : caseResolution.caseType === 'CASE_3_IN_PROGRESS'
                ? 'Active field maintenance work'
                : `Current street surface (${report.damage_type})`
          }
          onOpenZoom={(gallery, index, title) => setLightbox({ images: gallery, index, title })}
        />
      </div>

      {/* Image Zoom Lightbox Modal */}
      <AnimatePresence>
        {lightbox && lightbox.images[lightbox.index] && (
          <motion.div
            key="before-after-lightbox"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="fixed inset-0 z-[70] bg-[#030303]/85 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setLightbox(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={{ duration: 0.2, ease: RV_EASE }}
              className="bg-white rounded-[12px] max-w-4xl w-full overflow-hidden border border-black/25"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-[#030303] text-white flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium truncate">
                    {lightbox.title} — {report.region_name}
                    {zoomScale > 1 ? ` · ${zoomScale.toFixed(1)}x` : ''}
                  </p>
                  <p className="text-[11px] text-[#A3A3A3] font-mono truncate">
                    {lightbox.images[lightbox.index].attribution ||
                      `${lightbox.images[lightbox.index].source} · ${lightbox.images[lightbox.index].license}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="Close image zoom"
                  className="p-1.5 rounded-[6px] text-[#A3A3A3] hover:text-white hover:bg-white/10"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div
                className="relative bg-[#030303] flex items-center justify-center max-h-[72vh] overflow-hidden select-none"
                onDoubleClick={() => setZoomScale((z) => (z > 1 ? 1 : 2))}
                onTouchStart={(e) => {
                  if (e.touches.length === 2) {
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    touchStartRef.current = {
                      x: 0,
                      y: 0,
                      dist: Math.hypot(dx, dy),
                      time: Date.now(),
                    };
                  } else if (e.touches.length === 1) {
                    const now = Date.now();
                    if (
                      touchStartRef.current &&
                      now - touchStartRef.current.time < 280 &&
                      touchStartRef.current.dist === 0
                    ) {
                      setZoomScale((z) => (z > 1 ? 1 : 2));
                    }
                    touchStartRef.current = {
                      x: e.touches[0].clientX,
                      y: e.touches[0].clientY,
                      dist: 0,
                      time: now,
                    };
                  }
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 2 && touchStartRef.current && touchStartRef.current.dist > 0) {
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    const dist = Math.hypot(dx, dy);
                    const ratio = dist / touchStartRef.current.dist;
                    setZoomScale((prev) => Math.max(1, Math.min(2.5, Number((prev * ratio).toFixed(2)))));
                    touchStartRef.current.dist = dist;
                  }
                }}
                onTouchEnd={(e) => {
                  if (
                    zoomScale <= 1.05 &&
                    lightbox.images.length > 1 &&
                    touchStartRef.current &&
                    touchStartRef.current.dist === 0 &&
                    e.changedTouches.length === 1
                  ) {
                    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
                    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
                    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                      setLightbox((prev) =>
                        prev
                          ? {
                              ...prev,
                              index:
                                dx > 0
                                  ? (prev.index - 1 + prev.images.length) % prev.images.length
                                  : (prev.index + 1) % prev.images.length,
                            }
                          : null,
                      );
                    }
                  }
                }}
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={lightbox.images[lightbox.index].url}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, scale: zoomScale }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: RV_EASE }}
                    className="flex items-center justify-center origin-center"
                  >
                    <SmoothImage
                      src={lightbox.images[lightbox.index].url}
                      alt={`${lightbox.title} full resolution`}
                      referrerPolicy="no-referrer"
                      className="max-h-[70vh] w-auto object-contain"
                    />
                  </motion.div>
                </AnimatePresence>
                {lightbox.images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev
                            ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length }
                            : null,
                        )
                      }
                      aria-label="Previous image"
                      className="absolute left-3 p-2 rounded-full bg-[#030303]/80 text-white hover:bg-[#030303]"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null,
                        )
                      }
                      aria-label="Next image"
                      className="absolute right-3 p-2 rounded-full bg-[#030303]/80 text-white hover:bg-[#030303]"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>

              <div className="px-4 py-2.5 bg-[#FDFDFD] border-t border-black/12 flex flex-wrap items-center justify-between gap-2 text-xs text-[#464646]">
                <span>
                  Captured: <span className="font-mono">{formatCaptureDate(lightbox.images[lightbox.index].captured_at)}</span>
                  {lightbox.images[lightbox.index].is_illustrative && (
                    <span className="ml-2 px-1.5 py-0.5 rounded-[4px] bg-[#FEF3C7] text-[#92400E] font-mono text-[10px] font-semibold">
                      ILLUSTRATIVE IMAGE – NOT ACTUAL LOCATION
                    </span>
                  )}
                </span>
                {lightbox.images[lightbox.index].source_url && (
                  <a
                    href={lightbox.images[lightbox.index].source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#0A844E] hover:underline font-medium"
                  >
                    Open Original Source
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

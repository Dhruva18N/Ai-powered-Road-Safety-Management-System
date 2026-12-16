import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  Sparkles,
  ThumbsUp,
  Upload,
} from 'lucide-react';
import { AIBoundingBoxViewer } from './AIBoundingBoxViewer';
import { InteractiveGISMap } from './InteractiveGISMap';
import { CountUpNumber, RV_EASE, SmoothImage } from './MotionPrimitives';
import {
  BENGALURU_WARD_PRESETS,
  IMG_ALLIGATOR,
  IMG_DRIVING_POTHOLES,
  IMG_POTHOLE_WF,
  IMG_WATERLOG,
} from '../data/bengaluruSeed';
import type {
  AIAnalysisOutput,
  DamageCategory,
  DamageSeverity,
  PriorityCalculationResult,
  RoadReport,
  UserProfile,
} from '../types/roadvision';

interface ReportSubmissionWizardProps {
  currentUser: UserProfile;
  existingReports: RoadReport[];
  duplicateRadiusMeters: number;
  onCancel: () => void;
  onSubmitReport: (
    payload: Omit<RoadReport, 'id' | 'createdAt' | 'updatedAt'>,
  ) => Promise<RoadReport>;
  onConfirmExisting: (report: RoadReport) => Promise<void>;
}

const DAMAGE_TYPES: DamageCategory[] = [
  'Pothole',
  'Road cracks',
  'Surface deterioration',
  'Broken road edges',
  'Waterlogging',
  'Road subsidence',
  'Damaged manholes',
  'Missing road signs',
  'Damaged streetlights',
  'Other hazards',
];

async function extractVideoKeyframe(file: File): Promise<{ base64: string; mimeType: string } | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    const objUrl = URL.createObjectURL(file);
    video.src = objUrl;
    video.onloadeddata = () => {
      video.currentTime = Math.min(1, video.duration / 2 || 0.2);
    };
    video.onseeked = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(960, video.videoWidth || 640);
      canvas.height = Math.round((canvas.width / (video.videoWidth || 640)) * (video.videoHeight || 480));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(objUrl);
        resolve(null);
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      URL.revokeObjectURL(objUrl);
      resolve({ base64: dataUrl, mimeType: 'image/jpeg' });
    };
    video.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function ReportSubmissionWizard({
  currentUser,
  existingReports,
  duplicateRadiusMeters,
  onCancel,
  onSubmitReport,
  onConfirmExisting,
}: ReportSubmissionWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  // Step 1: Media
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [analysisSource, setAnalysisSource] = useState<{
    imageUrl?: string;
    imageBase64?: string;
    mimeType?: string;
    isVideoFrame?: boolean;
  } | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Step 2: Damage Type & Voice
  const [damageType, setDamageType] = useState<DamageCategory>('Pothole');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [parsingVoice, setParsingVoice] = useState(false);

  // Step 3: Location & Duplicate check
  const [ward, setWard] = useState<string>(currentUser.ward && BENGALURU_WARD_PRESETS[currentUser.ward] ? currentUser.ward : 'Whitefield');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: BENGALURU_WARD_PRESETS.Whitefield.lat,
    lng: BENGALURU_WARD_PRESETS.Whitefield.lng,
  });
  const [address, setAddress] = useState<string>(BENGALURU_WARD_PRESETS.Whitefield.address);
  const [landmark, setLandmark] = useState<string>('');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<Array<{ report: RoadReport; distanceMeters: number }>>([]);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Step 4: Details
  const [description, setDescription] = useState<string>('');
  const [approxSize, setApproxSize] = useState<'Small (<30cm)' | 'Medium (30-80cm)' | 'Large (>80cm)'>('Medium (30-80cm)');
  const [isBlockingTraffic, setIsBlockingTraffic] = useState<boolean>(false);
  const [isSafetyHazard, setIsSafetyHazard] = useState<boolean>(true);

  // Step 5: Submission & AI Result
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [submittedReport, setSubmittedReport] = useState<RoadReport | null>(null);
  const [priorityBreakdown, setPriorityBreakdown] = useState<PriorityCalculationResult | null>(null);

  // Check duplicates whenever coords or damageType changes on Step 3
  useEffect(() => {
    if (step !== 3) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/reports/check-duplicate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            latitude: coords.lat,
            longitude: coords.lng,
            damageType,
            existingReports,
            radiusMeters: duplicateRadiusMeters,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            matches: Array<{ report: RoadReport; distanceMeters: number }>;
          };
          setDuplicateMatches(data.matches || []);
        }
      } catch {
        // Ignore network transient errors during typing
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [step, coords, damageType, existingReports, duplicateRadiusMeters]);

  useEffect(() => {
    if (!uploadingMedia) {
      setUploadProgress(0);
      return;
    }
    setUploadProgress(18);
    const timer = setInterval(() => {
      setUploadProgress((prev) => (prev >= 88 ? prev : Math.min(88, prev + 14)));
    }, 180);
    return () => clearInterval(timer);
  }, [uploadingMedia]);

  const processUploadFiles = async (files: File[]) => {
    if (files.length === 0 || uploadingMedia) return;
    setUploadError(null);

    for (const f of files) {
      if (f.size > 15 * 1024 * 1024) {
        setUploadError(`File "${f.name}" exceeds the 15 MB limit.`);
        return;
      }
      if (!['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'].includes(f.type)) {
        setUploadError(`Unsupported format for "${f.name}". Use JPEG, PNG, WEBP, MP4, or WEBM.`);
        return;
      }
    }

    setUploadingMedia(true);
    try {
      const formData = new FormData();
      files.slice(0, 5).forEach((f) => formData.append('files', f));
      const resp = await fetch('/api/uploads', { method: 'POST', body: formData });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || 'Upload failed');
      }

      const urls: string[] = json.files.map((item: { url: string }) => item.url);
      setMediaUrls((prev) => [...prev, ...urls].slice(0, 5));

      const firstFile = files[0];
      if (firstFile.type.startsWith('video/')) {
        const frame = await extractVideoKeyframe(firstFile);
        if (frame) {
          setAnalysisSource({
            imageBase64: frame.base64,
            mimeType: frame.mimeType,
            isVideoFrame: true,
          });
        }
      } else {
        const b64 = await fileToBase64(firstFile);
        setAnalysisSource({
          imageUrl: urls[0],
          imageBase64: b64,
          mimeType: firstFile.type,
        });
      }
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload media.');
    } finally {
      setUploadProgress(100);
      setUploadingMedia(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    await processUploadFiles(files);
    e.target.value = '';
  };

  const handleUseSampleImage = (url: string, suggestedType: DamageCategory) => {
    setMediaUrls([url]);
    setAnalysisSource({ imageUrl: url });
    setDamageType(suggestedType);
    setUploadError(null);
  };

  const handleStartVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceTranscript(
        'Large deep pothole blocking left lane near Manipal Hospital Whitefield main gate, hazardous for two-wheelers.',
      );
      return;
    }

    const rec = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    })();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript || '';
      setVoiceTranscript(text);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  const handleParseVoiceWithAI = async () => {
    if (!voiceTranscript.trim() || parsingVoice) return;
    setParsingVoice(true);
    try {
      const res = await fetch('/api/ai/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: voiceTranscript }),
      });
      if (res.ok) {
        const { extracted } = await res.json();
        if (extracted.damageType && DAMAGE_TYPES.includes(extracted.damageType)) {
          setDamageType(extracted.damageType);
        }
        if (extracted.ward && BENGALURU_WARD_PRESETS[extracted.ward]) {
          const preset = BENGALURU_WARD_PRESETS[extracted.ward];
          setWard(extracted.ward);
          setCoords({ lat: preset.lat, lng: preset.lng });
          setAddress(preset.address);
        }
        if (extracted.landmark) setLandmark(extracted.landmark);
        if (extracted.description) setDescription(extracted.description);
        setIsBlockingTraffic(Boolean(extracted.isBlockingTraffic));
        setIsSafetyHazard(Boolean(extracted.isSafetyHazard));
      }
    } finally {
      setParsingVoice(false);
    }
  };

  const handleCaptureGPS = () => {
    if (!navigator.geolocation) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setGpsLoading(false);
      },
      () => {
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  const handleFinalSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setAiNotice(null);
    try {
      let aiResult: AIAnalysisOutput | undefined;
      if (analysisSource) {
        const aiRes = await fetch('/api/ai/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: analysisSource.imageBase64,
            mimeType: analysisSource.mimeType,
            imageUrl: analysisSource.imageUrl,
            userContext: `${damageType} in ${ward}. Size: ${approxSize}. ${description}`,
          }),
        });
        const aiJson = await aiRes.json();
        if (aiRes.ok && aiJson.analysis) {
          aiResult = aiJson.analysis as AIAnalysisOutput;
        } else {
          setAiNotice(
            aiJson.error ||
              'Automated AI pre-scan is currently busy. Your report was registered as AI Analysis Pending for official review.',
          );
        }
      }

      const severity: DamageSeverity =
        aiResult?.severity || (isSafetyHazard && isBlockingTraffic ? 'HIGH' : 'MEDIUM');

      // Calculate Smart Priority Score
      const prioRes = await fetch('/api/priority/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          severity,
          latitude: coords.lat,
          longitude: coords.lng,
          ward,
          confirmationsCount: 1,
          ageHours: 0,
          isBlockingTraffic,
          isSafetyHazard,
          rainfallMm: 2.4,
        }),
      });
      const prioJson = (await prioRes.json()) as PriorityCalculationResult;
      setPriorityBreakdown(prioJson);

      const complaintId = `RV-BLR-2026-${String(Math.floor(1000 + Math.random() * 9000))}`;
      const preset = BENGALURU_WARD_PRESETS[ward] || BENGALURU_WARD_PRESETS.Whitefield;

      const created = await onSubmitReport({
        complaintId,
        createdByUid: currentUser.uid,
        reporterAlias: currentUser.displayName,
        damageType: aiResult?.detectedDamageType || damageType,
        description:
          description.trim() ||
          aiResult?.aiDescription ||
          `${damageType} reported at ${address} (${approxSize}).`,
        latitude: coords.lat,
        longitude: coords.lng,
        address: address.trim() || `${ward}, Bengaluru`,
        ward,
        ...(landmark.trim() ? { landmark: landmark.trim() } : {}),
        severity,
        priorityScore: prioJson.totalScore,
        status: aiResult ? 'Under Verification' : analysisSource ? 'AI Analysis Pending' : 'Submitted',
        departmentId: preset.departmentId,
        departmentName: preset.departmentName,
        mediaUrls,
        ...(aiResult ? { aiAnalysis: aiResult } : {}),
        ...(mediaUrls[0] ? { beforeImageUrl: mediaUrls[0] } : {}),
        isBlockingTraffic,
        isSafetyHazard,
        confirmationsCount: 1,
        escalated: false,
      });

      setSubmittedReport(created);
      setStep(5);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-white border border-black/15 rounded-[12px] p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-black/12">
        <div>
          <h2 className="font-display text-xl font-medium tracking-[-0.015em] text-[#030303]">
            Report a Road Damage Issue
          </h2>
          <p className="text-sm text-[#696969] mt-0.5">
            Step {step} of 5 · Automated computer vision &amp; smart priority scoring
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rv-btn-outline px-3 py-1.5 text-xs font-medium"
        >
          Back to Dashboard
        </button>
      </div>

      {/* Step Indicator */}
      <div className="grid grid-cols-5 gap-2">
        {[
          { num: 1, label: 'Upload Media' },
          { num: 2, label: 'Damage Type' },
          { num: 3, label: 'Location' },
          { num: 4, label: 'Details' },
          { num: 5, label: 'AI Results' },
        ].map((item) => (
          <div
            key={item.num}
            className={`px-3 py-2 rounded-[6px] border text-xs font-medium transition-colors ${
              step === item.num
                ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                : step > item.num
                  ? 'bg-[#72E3AD]/20 text-[#0A844E] border-[#0A844E]/30'
                  : 'bg-[#FDFDFD] text-[#696969] border-black/15'
            }`}
          >
            <span className="font-mono mr-1.5">0{item.num}</span>
            <span className="hidden sm:inline">{item.label}</span>
          </div>
        ))}
      </div>

      <AnimatePresence mode="wait">
        {/* STEP 1: UPLOAD MEDIA */}
        {step === 1 && (
          <motion.div
            key="wizard-step-1"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="space-y-5"
          >
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const dropped = Array.from(e.dataTransfer.files || []);
                void processUploadFiles(dropped);
              }}
              className={`border border-dashed rounded-[12px] p-6 text-center transition-colors ${
                isDraggingFile
                  ? 'border-[#0A844E] bg-[#72E3AD]/12'
                  : 'border-black/25 bg-[#FDFDFD]'
              }`}
            >
              <Upload className="w-8 h-8 text-[#0A844E] mx-auto mb-2" />
              <h3 className="font-display text-sm font-medium text-[#030303]">
                Upload Road Photos or Short Inspection Video
              </h3>
              <p className="text-xs text-[#696969] mt-1">
                Supports JPEG, PNG, WEBP, MP4, or WEBM (up to 5 files, 15 MB each). Video keyframes are automatically extracted for AI detection.
              </p>
              <label
                className={`rv-btn-mint mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium ${
                  uploadingMedia ? 'opacity-70 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                {uploadingMedia ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                {uploadingMedia ? 'Uploading Media...' : 'Choose Photos / Video'}
                <input
                  type="file"
                  multiple
                  disabled={uploadingMedia}
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              {uploadingMedia && (
                <div className="max-w-xs mx-auto mt-3 space-y-1">
                  <div className="w-full h-1.5 bg-black/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0A844E] transition-all duration-200 ease-out"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <AnimatePresence>
              {uploadError && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: RV_EASE }}
                  className="p-3 bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] text-xs text-[#991B1B]"
                >
                  {uploadError}
                </motion.div>
              )}
            </AnimatePresence>

            {mediaUrls.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {mediaUrls.map((url, idx) => (
                  <div
                    key={url + idx}
                    className="aspect-[4/3] rounded-[8px] overflow-hidden border border-black/15 rv-shimmer"
                  >
                    {url.endsWith('.mp4') || url.endsWith('.webm') ? (
                      <video src={url} controls className="w-full h-full object-cover" />
                    ) : (
                      <SmoothImage src={url} alt={`Upload preview ${idx + 1}`} className="w-full h-full object-cover" />
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-black/12">
              <p className="text-xs font-medium text-[#464646] mb-2.5">
                Quick Test: Pick a real Bengaluru field photograph for live Gemini Vision analysis
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { url: IMG_POTHOLE_WF, label: 'Munnekollala Pothole', type: 'Pothole' as DamageCategory },
                  { url: IMG_ALLIGATOR, label: 'Submerged Crater', type: 'Pothole' as DamageCategory },
                  { url: IMG_DRIVING_POTHOLES, label: 'Traffic Pothole Hazard', type: 'Road cracks' as DamageCategory },
                  { url: IMG_WATERLOG, label: 'Bengaluru Monsoon Flood', type: 'Waterlogging' as DamageCategory },
                ].map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => handleUseSampleImage(s.url, s.type)}
                    className={`rv-card-interactive flex items-center gap-3 p-2.5 rounded-[8px] border text-left ${
                      mediaUrls[0] === s.url
                        ? 'border-[#0A844E] bg-[#72E3AD]/15'
                        : 'border-black/15 bg-[#FDFDFD] hover:border-black/35'
                    }`}
                  >
                    <SmoothImage src={s.url} alt={s.label} className="w-14 h-12 object-cover rounded-[6px] shrink-0" />
                    <div>
                      <p className="text-xs font-medium text-[#030303]">{s.label}</p>
                      <p className="text-[11px] font-mono text-[#696969]">{s.type}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rv-btn-mint inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium"
              >
                Continue to Damage Type
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 2: DAMAGE TYPE + VOICE INPUT */}
        {step === 2 && (
          <motion.div
            key="wizard-step-2"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="space-y-6"
          >
            <div>
              <label className="block text-sm font-medium text-[#030303] mb-3">
                Select Primary Road Damage Category
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {DAMAGE_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setDamageType(type)}
                    className={`px-3 py-2.5 text-xs font-medium rounded-[6px] border text-left transition-colors ${
                      damageType === type
                        ? 'bg-[#030303] text-[#72E3AD] border-[#030303]'
                        : 'bg-[#FDFDFD] text-[#464646] border-black/15 hover:border-black/35 hover:text-[#030303]'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>

            {/* Voice-Based Road Reporting */}
            <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[12px] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-medium text-[#030303]">Voice-Based Multilingual Reporting</h3>
                  <p className="text-xs text-[#696969]">
                    Speak or dictate road conditions in English, Hindi, or Kannada to auto-fill category, ward, and hazard details.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleStartVoiceInput}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border ${
                    listening
                      ? 'bg-[#DC2626] text-white border-[#DC2626] rv-mic-pulse'
                      : 'rv-btn-outline'
                  }`}
                >
                  {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {listening ? 'Listening...' : 'Dictate via Mic'}
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={voiceTranscript}
                  onChange={(e) => setVoiceTranscript(e.target.value)}
                  placeholder="e.g., Deep pothole blocking lane near Sony World Signal Koramangala..."
                  className="flex-1 px-3 py-2 text-sm bg-white border border-black/16 rounded-[8px] text-[#030303] placeholder:text-[#696969]"
                />
                <button
                  type="button"
                  onClick={handleParseVoiceWithAI}
                  disabled={parsingVoice || !voiceTranscript.trim()}
                  className="rv-btn-mint inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  {parsingVoice ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  Extract Fields with AI
                </button>
              </div>
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rv-btn-outline inline-flex items-center gap-2 px-4 py-2 text-sm font-medium"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rv-btn-mint inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium"
              >
                Continue to Location
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 3: LOCATION & DUPLICATE DETECTION */}
        {step === 3 && (
          <motion.div
            key="wizard-step-3"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="space-y-5"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Bengaluru Ward / Zone
                </label>
                <select
                  value={ward}
                  onChange={(e) => {
                    const w = e.target.value;
                    setWard(w);
                    const preset = BENGALURU_WARD_PRESETS[w];
                    if (preset) {
                      setCoords({ lat: preset.lat, lng: preset.lng });
                      setAddress(preset.address);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                >
                  {Object.keys(BENGALURU_WARD_PRESETS).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Street / Corridor Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Nearby Landmark
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    placeholder="Metro gate, hospital, bus stop"
                    className="flex-1 px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                  />
                  <button
                    type="button"
                    disabled={gpsLoading}
                    onClick={handleCaptureGPS}
                    className="rv-btn-outline inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium whitespace-nowrap disabled:opacity-60"
                  >
                    {gpsLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0A844E]" />
                    ) : (
                      <Navigation className="w-3.5 h-3.5 text-[#0A844E]" />
                    )}
                    {gpsLoading ? 'Locating...' : 'Use GPS'}
                  </button>
                </div>
              </div>
            </div>

            <div className="text-xs text-[#464646] font-mono tabular-nums flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-[#0A844E]" />
              Selected Coordinates: {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)}
            </div>

            <InteractiveGISMap
              reports={existingReports}
              pickerMode={true}
              pickedCoords={coords}
              onPickCoords={(lat, lng) => setCoords({ lat, lng })}
              heightClass="h-[340px]"
              showControls={false}
            />

            {/* Duplicate Complaint Detection Banner */}
            <AnimatePresence>
              {duplicateMatches.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: RV_EASE }}
                  className="p-4 bg-[#FFFBEB] border border-[#D97706]/30 rounded-[12px] space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-sm font-medium text-[#030303]">
                        Nearby Existing Report Detected Within {duplicateRadiusMeters}m
                      </h4>
                      <p className="text-xs text-[#464646] mt-0.5">
                        To avoid duplicate tickets and boost repair priority faster, consider confirming an existing report below.
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {duplicateMatches.slice(0, 2).map((m) => (
                      <div
                        key={m.report.id}
                        className="flex flex-wrap items-center justify-between gap-3 bg-white border border-black/15 rounded-[8px] p-3"
                      >
                        <div className="text-xs">
                          <p className="font-medium text-[#030303]">
                            <span className="font-mono">{m.report.complaintId}</span> · {m.report.damageType} ({m.distanceMeters}m away)
                          </p>
                          <p className="text-[#696969]">{m.report.address} · {m.report.confirmationsCount} confirmations</p>
                        </div>
                        <button
                          type="button"
                          disabled={confirmingId === m.report.id}
                          onClick={async () => {
                            if (confirmingId) return;
                            setConfirmingId(m.report.id);
                            try {
                              await onConfirmExisting(m.report);
                              onCancel();
                            } finally {
                              setConfirmingId(null);
                            }
                          }}
                          className="rv-btn-mint inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                        >
                          {confirmingId === m.report.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ThumbsUp className="w-3.5 h-3.5" />
                          )}
                          {confirmingId === m.report.id ? 'Confirming...' : 'Confirm Existing Issue'}
                        </button>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rv-btn-outline inline-flex items-center gap-2 px-4 py-2 text-sm font-medium"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="rv-btn-mint inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium"
              >
                Continue to Details
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 4: ADDITIONAL INFO */}
        {step === 4 && (
          <motion.div
            key="wizard-step-4"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="space-y-5"
          >
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                Damage Description &amp; Traffic Impact Notes
              </label>
              <textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe crater depth, water accumulation, commuter risk, or lane obstruction..."
                className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.04em] text-[#696969] mb-1">
                  Approximate Size
                </label>
                <select
                  value={approxSize}
                  onChange={(e) => setApproxSize(e.target.value as typeof approxSize)}
                  className="w-full px-3 py-2 text-sm bg-[#FDFDFD] border border-black/16 rounded-[8px] text-[#030303]"
                >
                  <option value="Small (<30cm)">Small (&lt;30cm)</option>
                  <option value="Medium (30-80cm)">Medium (30–80cm)</option>
                  <option value="Large (>80cm)">Large (&gt;80cm)</option>
                </select>
              </div>

              <label className="flex items-center gap-3 p-3 border border-black/15 rounded-[8px] cursor-pointer bg-[#FDFDFD] hover:border-black/30 transition-colors">
                <input
                  type="checkbox"
                  checked={isBlockingTraffic}
                  onChange={(e) => setIsBlockingTraffic(e.target.checked)}
                  className="w-4 h-4 accent-[#0A844E]"
                />
                <span className="text-xs font-medium text-[#030303]">Actively blocking traffic lane</span>
              </label>

              <label className="flex items-center gap-3 p-3 border border-black/15 rounded-[8px] cursor-pointer bg-[#FDFDFD] hover:border-black/30 transition-colors">
                <input
                  type="checkbox"
                  checked={isSafetyHazard}
                  onChange={(e) => setIsSafetyHazard(e.target.checked)}
                  className="w-4 h-4 accent-[#0A844E]"
                />
                <span className="text-xs font-medium text-[#030303]">Creates immediate safety hazard</span>
              </label>
            </div>

            <AnimatePresence>
              {submitError && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: RV_EASE }}
                  className="p-3 bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] text-xs text-[#991B1B]"
                >
                  {submitError}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(3)}
                disabled={submitting}
                className="rv-btn-outline inline-flex items-center gap-2 px-4 py-2 text-sm font-medium disabled:opacity-60"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={handleFinalSubmit}
                disabled={submitting}
                className="rv-btn-mint inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Running AI Vision &amp; Submitting...
                  </>
                ) : (
                  <>
                    Submit Report &amp; Analyze with AI
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 5: AI RESULTS & CONFIRMATION */}
        {step === 5 && submittedReport && (
          <motion.div
            key="wizard-step-5"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: RV_EASE }}
            className="space-y-6"
          >
            <div className="p-4 bg-[#72E3AD]/15 border border-[#0A844E]/30 rounded-[12px] flex items-start gap-3">
              <motion.div
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.26, ease: RV_EASE }}
              >
                <CheckCircle2 className="w-5 h-5 text-[#0A844E] shrink-0 mt-0.5" />
              </motion.div>
              <div>
                <h3 className="text-sm font-medium text-[#030303]">
                  Report Registered: <span className="font-mono">{submittedReport.complaintId}</span>
                </h3>
                <p className="text-xs text-[#464646] mt-0.5">
                  Dispatched to {submittedReport.departmentName}. Authorities have been notified.
                </p>
              </div>
            </div>

            {aiNotice && (
              <div className="p-3.5 bg-[#FFFBEB] border border-[#D97706]/30 rounded-[8px] text-xs text-[#92400E]">
                {aiNotice}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <h4 className="font-display text-sm font-medium text-[#030303] mb-2">AI Computer Vision Detection</h4>
                <AIBoundingBoxViewer
                  imageUrl={submittedReport.mediaUrls[0]}
                  boxes={submittedReport.aiAnalysis?.boundingBoxes || []}
                  alt={submittedReport.damageType}
                />
              </div>

              <div className="space-y-4">
                {submittedReport.aiAnalysis && (
                  <div className="p-4 bg-[#FDFDFD] border border-black/15 rounded-[12px] space-y-2 text-xs">
                    <div className="flex justify-between font-medium text-[#030303]">
                      <span>Detected: {submittedReport.aiAnalysis.detectedDamageType}</span>
                      <span className="font-mono text-[#0A844E]">
                        {Math.round(submittedReport.aiAnalysis.confidenceScore)}% confidence
                      </span>
                    </div>
                    <p className="text-[#464646]">{submittedReport.aiAnalysis.aiDescription}</p>
                    <p className="text-[#464646]">
                      <span className="font-medium text-[#030303]">Recommended Action:</span>{' '}
                      {submittedReport.aiAnalysis.recommendedAction}
                    </p>
                  </div>
                )}

                {priorityBreakdown && (
                  <div className="p-4 bg-white border border-black/15 rounded-[12px] space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="font-display text-sm font-medium text-[#030303]">Smart Priority Breakdown</h4>
                      <span className="text-sm font-mono font-semibold text-[#0A844E] tabular-nums">
                        <CountUpNumber value={priorityBreakdown.totalScore} /> / 100 ({priorityBreakdown.priorityLevel})
                      </span>
                    </div>
                    <div className="divide-y divide-black/10 text-xs">
                      {priorityBreakdown.factors.map((f) => (
                        <div key={f.label} className="py-1.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-[#030303]">{f.label}</p>
                            <p className="text-[#696969]">{f.detail}</p>
                          </div>
                          <span className="font-mono font-semibold text-[#030303] tabular-nums">+{f.points}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="rv-btn-mint px-5 py-2.5 text-sm font-medium"
              >
                Return to Citizen Dashboard
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

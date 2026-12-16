import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CameraOff, Eye, EyeOff } from 'lucide-react';
import { RV_EASE, SmoothImage } from './MotionPrimitives';
import type { BoundingBoxDetection } from '../types/roadvision';

interface AIBoundingBoxViewerProps {
  imageUrl?: string;
  boxes?: BoundingBoxDetection[];
  alt?: string;
  aspectClass?: string;
}

const BOX_COLORS: Record<string, string> = {
  CRITICAL: '#DC2626',
  HIGH: '#EA580C',
  MEDIUM: '#D97706',
  LOW: '#16A34A',
};

export function AIBoundingBoxViewer({
  imageUrl,
  boxes = [],
  alt = 'Road surface inspection photo',
  aspectClass = 'aspect-[4/3]',
}: AIBoundingBoxViewerProps) {
  const [showOverlay, setShowOverlay] = useState(true);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  return (
    <div className="space-y-2">
      <div
        className={`relative w-full ${aspectClass} ${
          imageUrl && !imgFailed
            ? 'bg-[#030303] border border-black/15'
            : 'bg-[#FDFDFD] border border-dashed border-black/25'
        } rounded-[8px] overflow-hidden`}
      >
        {imageUrl && !imgFailed ? (
          <>
            <div className="absolute inset-0 bg-[#141414] animate-pulse opacity-35 pointer-events-none" />
            <SmoothImage
              src={imageUrl}
              alt={alt}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="relative w-full h-full object-cover"
            />
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-[#696969] p-6 text-center gap-2">
            <CameraOff className="w-6 h-6 text-[#696969]" />
            <p className="text-xs font-medium text-[#464646] max-w-xs">
              No valid road photo available for this location
            </p>
          </div>
        )}

        <AnimatePresence>
          {showOverlay && boxes.length > 0 && (
            <motion.svg
              key="detection-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: RV_EASE }}
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {boxes.map((box, idx) => {
                const x = Math.max(0, Math.min(980, box.xmin));
                const y = Math.max(0, Math.min(980, box.ymin));
                const w = Math.max(30, Math.min(1000 - x, box.xmax - box.xmin));
                const h = Math.max(30, Math.min(1000 - y, box.ymax - box.ymin));
                const stroke = BOX_COLORS[box.severity] || '#0A844E';
                const labelY = y > 70 ? y - 10 : y + 32;

                return (
                  <motion.g
                    key={`${box.label}-${idx}`}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.22, delay: Math.min(idx * 0.05, 0.25), ease: RV_EASE }}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill={`${stroke}22`}
                      stroke={stroke}
                      strokeWidth="6"
                      rx="6"
                    />
                    <rect
                      x={x}
                      y={Math.max(4, labelY - 26)}
                      width={Math.min(480, Math.max(180, box.label.length * 14 + 85))}
                      height="32"
                      fill={stroke}
                      rx="4"
                    />
                    <text
                      x={x + 10}
                      y={Math.max(25, labelY - 4)}
                      fill="#FFFFFF"
                      fontSize="22"
                      fontWeight="600"
                      fontFamily="Source Code Pro, monospace"
                    >
                      {box.label} ({Math.round(box.confidence)}%)
                    </text>
                  </motion.g>
                );
              })}
            </motion.svg>
          )}
        </AnimatePresence>

        {boxes.length > 0 && (
          <button
            type="button"
            onClick={() => setShowOverlay((prev) => !prev)}
            aria-pressed={showOverlay}
            className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#030303]/88 text-white rounded-[6px] border border-white/20 hover:bg-[#030303] transition-colors"
          >
            {showOverlay ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showOverlay ? 'Hide Detections' : 'Show Detections'}
          </button>
        )}
      </div>
    </div>
  );
}
